// =============================================================
//  PIT WALL 26 — シミュレーション本体
// =============================================================
'use strict';
const $ = s => document.querySelector(s);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rnd = (a = 0, b = 1) => a + Math.random() * (b - a);
const pick = a => a[Math.floor(Math.random() * a.length)];
function gauss() { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
const fmtT = t => { if (!isFinite(t)) return '-'; const m = Math.floor(t / 60); const s = (t - m * 60).toFixed(3).padStart(6, '0'); return `${m}:${s}`; };
const POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];
const PIT_F = 0.052; // ピットレーンの入口〜出口の長さ（ゴールラインの前後、周回に対する割合）
const SPEEDS = [1, 2, 5, 10, 25, 50, 100, 250, 500];

// ---------- 保存 ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem('pw26_' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('pw26_' + k, JSON.stringify(v)); } catch (e) {} },
};
const zeroPoints = () => Object.fromEntries(Object.keys(STRENGTH_POINTS).map(k => [k, 0]));
let champ = store.get('champ26b', null) || zeroPoints();
let roundIdx = store.get('round', 0);

const ALL_DRIVERS = [];
TEAMS.forEach(t => t.drivers.forEach(d => { d.team = t; ALL_DRIVERS.push(d); }));

// 2026年の実データ（平均グリッド位置・ランキング・リタイア率）からマシンとドライバーの強さを算出
function computePace() {
  const tg = TEAMS.map(t => t.drivers.reduce((s, d) => s + (AVG_GRID[d.code] || 15), 0) / t.drivers.length);
  const gmin = Math.min(...tg), gmax = Math.max(...tg);
  const pmax = Math.max(...Object.values(STRENGTH_POINTS), 1);
  TEAMS.forEach((t, i) => {
    t.pace = 1 - (tg[i] - gmin) / (gmax - gmin) * 0.5;
    t.points = t.drivers.reduce((s, d) => s + (champ[d.code] || 0), 0);
    t.reliability = (DNF_RATE_2026[t.realId] ?? 0.12) * 0.2;
    t.crashMul = 0.6 + (1 - t.pace) * 1.8; // クラッシュしやすさ：最強チーム0.6倍〜最下位チーム1.5倍
    const [a, b] = t.drivers;
    t.drivers.forEach(d => {
      const mate = d === a ? b : a;
      const delta = (AVG_GRID[mate.code] || 15) - (AVG_GRID[d.code] || 15);
      d.skill = clamp(0.93 + clamp(delta * 0.008, -0.05, 0.05) + (STRENGTH_POINTS[d.code] || 0) / pmax * 0.04, 0.8, 0.995);
    });
  });
}
computePace();

// =============================================================
//  コース形状（Catmull-Rom スプライン → 弧長テーブル）
// =============================================================
function buildTrack(shape) {
  // 1) 元データを等間隔に再サンプリング → 2) ガウス平滑化でカクつきを除去 → 3) Catmull-Rom で補間
  const n0 = shape.length, seg = [0];
  for (let i = 1; i <= n0; i++) { const p = shape[i - 1], q = shape[i % n0]; seg.push(seg[i - 1] + Math.hypot(q[0] - p[0], q[1] - p[1])); }
  const per0 = seg[n0], M = 720, rs = [];
  for (let k = 0, j = 0; k < M; k++) {
    const t = k / M * per0; while (seg[j + 1] < t) j++;
    const p = shape[j], q = shape[(j + 1) % n0], u = (t - seg[j]) / ((seg[j + 1] - seg[j]) || 1);
    rs.push([p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u]);
  }
  const W = [1, 4, 8, 11, 12, 11, 8, 4, 1], wsum = W.reduce((a, b) => a + b, 0), sm = [];
  for (let i = 0; i < M; i++) { let x = 0, y = 0; W.forEach((w, k) => { const p = rs[(i + k - 4 + M) % M]; x += p[0] * w; y += p[1] * w; }); sm.push([x / wsum, y / wsum]); }
  const pts = [];
  const n = sm.length;
  for (let i = 0; i < n; i++) {
    const p0 = sm[(i - 1 + n) % n], p1 = sm[i], p2 = sm[(i + 1) % n], p3 = sm[(i + 2) % n];
    const per = 4;
    for (let k = 0; k < per; k++) { const t = k / per;
      const t2 = t * t, t3 = t2 * t;
      const f = (a, b, c, d) => 0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      pts.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  const cum = [0];
  for (let i = 1; i <= pts.length; i++) {
    const a = pts[i - 1], b = pts[i % pts.length];
    cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const total = cum[cum.length - 1];
  return {
    pts, cum, total,
    at(frac) { // frac 0..1 → [x,y,angle]
      frac = ((frac % 1) + 1) % 1;
      const target = frac * total;
      let lo = 0, hi = cum.length - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] < target) lo = m; else hi = m; }
      const a = pts[lo % pts.length], b = pts[(lo + 1) % pts.length];
      const seg = cum[lo + 1] - cum[lo] || 1;
      const u = (target - cum[lo]) / seg;
      return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, Math.atan2(b[1] - a[1], b[0] - a[0])];
    },
  };
}

// 速度プロファイル：曲率からコーナーの限界速度を出し、加速・ブレーキ限界で前後に伝播
// （実車同様、コーナーで減速しストレートで加速する）。戻り値 vAt(frac) は m/s、T0 は1周の基準時間
function makeProfile(track, L) {
  const K = 2400, ds = L / K, ang = [], v = new Float32Array(K);
  for (let i = 0; i < K; i++) ang.push(track.at(i / K)[2]);
  const kap = new Float32Array(K), kapS = new Float32Array(K);
  for (let i = 0; i < K; i++) { let d = ang[(i + 1) % K] - ang[i]; d = Math.atan2(Math.sin(d), Math.cos(d)); kap[i] = Math.abs(d) / ds; kapS[i] = d / ds; }
  const ks = new Float32Array(K), sks = new Float32Array(K);
  for (let i = 0; i < K; i++) { let t = 0, u = 0; for (let k = -6; k <= 6; k++) { t += kap[(i + k + K) % K]; u += kapS[(i + k + K) % K]; } ks[i] = t / 13; sks[i] = u / 13; }
  const VMAX = 94, ALAT = 36;
  for (let i = 0; i < K; i++) v[i] = Math.min(VMAX, Math.sqrt(ALAT / Math.max(ks[i], 1e-5)));
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 1; i <= K; i++) { const a = v[(i - 1) % K], acc = 3 + 12 * (1 - a / VMAX); const lim = Math.sqrt(a * a + 2 * acc * ds); if (v[i % K] > lim) v[i % K] = lim; }
    for (let i = K - 1; i >= 0; i--) { const b = v[(i + 1) % K], lim = Math.sqrt(b * b + 2 * 42 * ds); if (v[i] > lim) v[i] = lim; }
  }
  let T0 = 0; for (let i = 0; i < K; i++) T0 += ds / v[i];
  // 符号付き曲率 g（+ = 右コーナー）→ 理想のライン（アウト・イン・アウト）。pref は -1(左端)〜+1(右端)
  const g = new Float32Array(K), pref = new Float32Array(K);
  for (let i = 0; i < K; i++) g[i] = clamp(sks[i] / 0.012, -1, 1);
  const ah = Math.round(100 / ds), bh = Math.round(70 / ds);
  for (let i = 0; i < K; i++) { const gi = g[i], k = 1 - Math.abs(gi); pref[i] = clamp(0.8 * gi - 0.5 * g[(i + ah) % K] * k - 0.35 * g[(i - bh + K) % K] * k, -1, 1); }
  // ブレーキングゾーン（強い減速区間の始点）。side = インサイド側（+右 / -左）
  const ev = [];
  for (let i = 0; i < K; i++) {
    const v0 = v[i], v1 = v[(i + 1) % K], vp = v[(i - 1 + K) % K];
    if (v1 < v0 - 0.01 && !(v0 < vp - 0.01)) {
      let j = i; while (j < i + K / 2 && v[(j + 1) % K] < v[j % K] - 0.005) j++;
      const jm = j % K, vmin = v[jm];
      if (v0 - vmin > Math.max(12, v0 * 0.22)) ev.push({ i, side: Math.sign(sks[jm]) || (Math.random() < 0.5 ? 1 : -1), vmin, id: ev.length });
    }
  }
  const at = (arr, frac) => { const f = (((frac % 1) + 1) % 1) * K, i = Math.floor(f), u = f - i; return arr[i] * (1 - u) + arr[(i + 1) % K] * u; };
  // クラッシュしやすい場所の重み：ブレーキングゾーン・コーナー・低速区間（直線は低い）
  const inBrake = new Uint8Array(K);
  for (const e of ev) for (let j = 0; j < Math.round(170 / ds); j++) inBrake[(e.i + j) % K] = 1;
  const cum = new Float32Array(K + 1);
  for (let i = 0; i < K; i++) cum[i + 1] = cum[i] + 0.35 + 3.2 * Math.abs(g[i]) + (inBrake[i] ? 2.4 : 0) + (v[i] < 0.5 * VMAX ? 0.8 : 0);
  // ストレート（アクティブエアロのストレートモード区間）と検出ポイント（オーバーテイクモード判定）
  const zones = [];
  {
    let vmx = 0; for (let i = 0; i < K; i++) vmx = Math.max(vmx, v[i]);
    const straight = i => Math.abs(g[i]) < 0.14 && v[i] > 0.6 * vmx;
    let st0 = -1; for (let i = 0; i < K; i++) if (!straight(i)) { st0 = i; break; }
    const runs = [];
    if (st0 >= 0) { let run = null; for (let n = 1; n <= K; n++) { const idx = (st0 + n) % K; if (straight(idx)) { if (!run) run = { s: idx, e: idx }; run.e = idx; } else if (run) { run.len = (((run.e - run.s + K) % K) + 1) * ds; runs.push(run); run = null; } } }
    runs.sort((a, b) => b.len - a.len);
    const pick = runs.filter(r => r.len >= 300).slice(0, 3); if (!pick.length && runs.length) pick.push(runs[0]);
    pick.sort((a, b) => a.s - b.s);
    pick.forEach((r, n) => {
      const a0 = (r.s + Math.round(25 / ds)) % K, a1 = (r.e - Math.round(70 / ds) + K) % K, det = (a0 - Math.round(160 / ds) + K) % K;
      zones.push({ n, a0, a1, det, len: r.len });
    });
  }
  const inRange = (i, a, b) => a <= b ? (i >= a && i <= b) : (i >= a || i <= b);
  const crossed = (idx, f0, f1) => { const i0 = Math.floor((((f0 % 1) + 1) % 1) * K), i1 = Math.floor((((f1 % 1) + 1) % 1) * K); if (i0 === i1) return false; const d = (i1 - i0 + K) % K; return ((idx - i0 + K) % K) > 0 && ((idx - i0 + K) % K) <= d; };
  return {
    T0, v, ds,
    vAt(frac) { const f = (((frac % 1) + 1) % 1) * K, i = Math.floor(f), u = f - i; return v[i] * (1 - u) + v[(i + 1) % K] * u; },
    gAt: frac => at(g, frac), prefAt: frac => at(pref, frac), K, zones, nEv: ev.length,
    pickCrashFrac() { const r = Math.random() * cum[K]; let lo = 0, hi = K; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] < r) lo = m; else hi = m; } return lo / K; },
    inBrakeAt: frac => inBrake[Math.floor((((frac % 1) + 1) % 1) * K)] === 1,
    zoneAt(frac) { const i = Math.floor((((frac % 1) + 1) % 1) * K); for (const z of zones) if (inRange(i, z.a0, z.a1)) return z.n; return -1; },
    detCross(f0, f1) { for (const z of zones) if (crossed(z.det, f0, f1)) return z.n; return -1; },
    brakeCross(f0, f1) { for (const e of ev) if (crossed(e.i, f0, f1)) return e; return null; },
    nextBrake(frac, maxD) { // 前方 maxD(m) 以内の最初のブレーキングゾーン
      const idx = (((frac % 1) + 1) % 1) * K; let best = null;
      for (const e of ev) { const d = ((e.i - idx + K) % K) * ds; if (d > 0 && d <= maxD && (!best || d < best.d)) best = { d, side: e.side, id: e.id, vmin: e.vmin }; }
      return best;
    },
  };
}

// 地形（木・建物・観客席）を決定論的に生成
function seeded(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }
function terrainFeatures(c) {
  let h = 0; for (const ch of c.id) h = h * 31 + ch.charCodeAt(0);
  const r = seeded(h + 7);
  const f = [];
  for (let i = 0; i < 70; i++) f.push({ type: r() < 0.7 ? 'tree' : 'bldg', x: r() * 100, y: r() * 100, s: 1 + r() * 2.5 });
  return f;
}

function drawTrack(ctx, w, h, c, track, opts = {}) {
  const k = Math.min(w, h) * 0.88 / 100, ox = (w - 100 * k) / 2, oy = (h - 100 * k) / 2;
  const sx = x => ox + x * k;
  const sy = y => oy + y * k;
  const night = c.night;
  // 地面
  ctx.fillStyle = night ? shade(c.terrain, -0.55) : c.terrain;
  ctx.fillRect(0, 0, w, h);
  if (c.water) { ctx.fillStyle = night ? '#0b1f33' : '#2a6fa8'; ctx.beginPath(); ctx.ellipse(w * 0.5, h * 0.5, w * 0.18, h * 0.14, 0.3, 0, Math.PI * 2); ctx.fill(); }
  for (const f of (c._feat || (c._feat = terrainFeatures(c)))) {
    if (f.type === 'tree') { ctx.fillStyle = night ? 'rgba(0,30,0,.5)' : 'rgba(20,60,20,.55)'; ctx.beginPath(); ctx.arc(sx(f.x), sy(f.y), f.s * w / 220, 0, 7); ctx.fill(); }
    else { ctx.fillStyle = night ? 'rgba(255,220,140,.25)' : 'rgba(120,120,120,.5)'; ctx.fillRect(sx(f.x), sy(f.y), f.s * w / 120, f.s * w / 160); }
  }
  const path = () => { ctx.beginPath(); track.pts.forEach((p, i) => i ? ctx.lineTo(sx(p[0]), sy(p[1])) : ctx.moveTo(sx(p[0]), sy(p[1]))); ctx.closePath(); };
  const tw = Math.max(opts.mini ? 3 : 5, Math.min(w, h) / (opts.mini ? 40 : 60));
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  path(); ctx.strokeStyle = night ? '#3a3f2a' : '#9aa37a'; ctx.lineWidth = tw * 2.4; ctx.stroke(); // ランオフ
  path(); ctx.strokeStyle = '#e8e8e8'; ctx.lineWidth = tw + 3; ctx.stroke();               // 白線
  path(); ctx.strokeStyle = '#d11'; ctx.setLineDash([tw * 0.6, tw * 0.6]); ctx.lineWidth = tw + 3; ctx.stroke(); ctx.setLineDash([]);
  path(); ctx.strokeStyle = opts.wet ? mix('#3b3e45', '#1d2836', opts.wet) : '#3b3e45'; ctx.lineWidth = tw; ctx.stroke();
  if (night) { path(); ctx.strokeStyle = 'rgba(255,240,200,.12)'; ctx.lineWidth = tw * 3.2; ctx.stroke(); }
  // ピットレーン
  const pl = [];
  for (let f = -0.035; f <= 0.035; f += 0.005) { const [x, y, a] = track.at(f); pl.push([sx(x) + Math.sin(a) * tw * 1.4, sy(y) - Math.cos(a) * tw * 1.4]); }
  ctx.beginPath(); pl.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]));
  ctx.strokeStyle = '#555'; ctx.lineWidth = tw * 0.6; ctx.stroke();
  // ピットガレージ
  ctx.fillStyle = '#ccc';
  for (let i = 0; i < 11; i++) { const [x, y, a] = track.at(-0.03 + i * 0.006); ctx.save(); ctx.translate(sx(x) + Math.sin(a) * tw * 2.2, sy(y) - Math.cos(a) * tw * 2.2); ctx.rotate(a); ctx.fillStyle = TEAMS[i].color; ctx.fillRect(-tw * 0.4, -tw * 0.3, tw * 0.8, tw * 0.6); ctx.restore(); }
  // スタートライン
  const [x0, y0, a0] = track.at(0);
  ctx.save(); ctx.translate(sx(x0), sy(y0)); ctx.rotate(a0);
  for (let i = -3; i < 3; i++) for (let j = 0; j < 2; j++) { ctx.fillStyle = (i + j) % 2 ? '#000' : '#fff'; ctx.fillRect(j * tw / 6, i * tw / 6, tw / 6, tw / 6); }
  ctx.restore();
  return { sx, sy, tw };
}
function shade(hex, k) { const n = parseInt(hex.slice(1), 16); let r = n >> 16, g = (n >> 8) & 255, b = n & 255; const f = v => clamp(Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k), 0, 255); return `rgb(${f(r)},${f(g)},${f(b)})`; }
function mix(a, b, t) { const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16); const c = s => Math.round(((pa >> s) & 255) * (1 - t) + ((pb >> s) & 255) * t); return `rgb(${c(16)},${c(8)},${c(0)})`; }

// =============================================================
//  セットアップ画面
// =============================================================
// 選んだ選択肢（グランプリ・チーム・スタートタイヤ・オプション・倍速・カメラ）を保存して次回も復元
const prefs = store.get('prefs', {});
let seasonLog = store.get('season26', []);
if (!Array.isArray(seasonLog)) seasonLog = [];   // 古い保存データ（記録の空きがある等）でも壊れないように、使う側で null を除く
let clinched = store.get('clinch26', { drv: null, con: null });
const savePrefs = () => store.set('prefs', prefs);
const setup = {
  circuit: CIRCUITS[Math.min(roundIdx, CIRCUITS.length - 1)],
  team: TEAMS.find(t => t.id === prefs.team) || TEAMS[0],
  tyres: Array.isArray(prefs.tyres) ? prefs.tyres.slice(0, 2) : ['M', 'M'], weather: null,
};
if ('autoSlow' in prefs) $('#optAutoSlow').checked = prefs.autoSlow;
$('#optAutoSlow').onchange = () => { prefs.autoSlow = $('#optAutoSlow').checked; savePrefs(); };
function chooseWeather(c) { return pick(c.weather); }

function renderSetup() {
  // レースは選べない。カレンダー順（第1戦→第23戦）に固定で進む
  setup.circuit = CIRCUITS[Math.min(roundIdx, CIRCUITS.length - 1)];
  $('#roundHdr').innerHTML = `<small>第 ${Math.min(roundIdx + 1, CIRCUITS.length)} 戦 / 全 ${CIRCUITS.length} 戦</small><b>${setup.circuit.name}</b><span>${setup.circuit.track}</span>`;
  setup.weather = chooseWeather(setup.circuit);
  renderCircuitInfo();
  renderTeams();
  renderClinchBar();
}
// スタート時の天候だけを分かりやすく表示（その後の天候変化は伏せておく）
function startWeather(wx) {
  const r = wx.rain.find(r => r.s <= 0.02);
  if (!r) return { icon: '☀️', label: '晴れ', road: 'ドライ', tip: 'スリックタイヤ（ソフト／ミディアム／ハード）', cls: 'dry' };
  if (r.i < 0.35) return { icon: '🌦️', label: '小雨', road: 'ダンプ〜ウェット', tip: 'インターミディエイト推奨', cls: 'damp' };
  if (r.i < 0.7) return { icon: '🌧️', label: '雨', road: 'ウェット', tip: 'インター／ウェット', cls: 'wet' };
  return { icon: '⛈️', label: '豪雨', road: 'ヘビーウェット', tip: 'ウェットタイヤ推奨', cls: 'wet' };
}
function forecastText(wx) {
  if (!wx.rain.length) return '☀️ ドライ予報';
  if (wx.rain.some(r => r.s <= 0.02)) return '🌧️ スタート時から雨';
  return '🌦️ レース中に雨の可能性あり';
}
function renderCircuitInfo() {
  const c = setup.circuit;
  $('#circuitInfo').innerHTML = `<b>${c.track}</b>　${c.laps}周 / 1周 ${c.len.toFixed(3)} km / 総距離 ${(c.laps * c.len).toFixed(3)} km<br>
    持ち込み: <b>${c.comp}</b>（H/M/S）　ピットロス 約${c.pitLoss}秒　タイヤ攻撃性 ${'●'.repeat(Math.round(c.deg * 3))}　抜きにくさ ${'●'.repeat(Math.round(c.ovt * 5))}<br>
    天候: 過去の本番の天候からランダムに選ばれます<br>
    グリッド: <b>${REAL_GRIDS[c.id] ? '2026年の実際の決勝スターティンググリッド' : '未開催のため予選シミュレーション'}</b>`;
  const sw = startWeather(setup.weather);
  $('#wxCard').className = 'wxcard ' + sw.cls;
  $('#wxCard').innerHTML = `<div class="ico">${sw.icon}</div><div><small>スタート時の天候</small><b>${sw.label}</b><span>路面：${sw.road}　／　${sw.tip}</span></div>`;
  const cv = $('#previewCanvas'); const ctx = cv.getContext('2d');
  c._track = c._track || buildTrack(c.shape);
  drawTrack(ctx, cv.width, cv.height, c, c._track);
  renderTyreSetup();
}
function renderTeams() {
  const sorted = [...TEAMS].sort((a, b) => b.pace - a.pace);
  $('#teamGrid').innerHTML = sorted.map(t => `<div class="team-card ${t === setup.team ? 'sel' : ''}" data-id="${t.id}">
    <div class="stripe" style="background:${t.color}"></div>
    <div class="tn">${t.name}</div><div class="td">${t.drivers.map(d => d.code).join(' / ')} · 今季 ${t.points}pt</div>
    <div class="pace"><i style="width:${Math.round((t.pace - 0.5) * 200)}%"></i></div></div>`).join('');
  document.querySelectorAll('.team-card').forEach(el => el.onclick = () => { setup.team = TEAMS.find(t => t.id === el.dataset.id); prefs.team = setup.team.id; savePrefs(); renderTeams(); renderTyreSetup(); });
}
function tyreBtn(k, sel, extra = '') { const c = COMPOUNDS[k]; return `<button class="tbtn ${sel ? 'sel' : ''}" data-k="${k}" ${extra} style="border-color:${c.color};color:${c.color}">${k}</button>`; }
function renderTyreSetup() {
  $('#tyreSetup').innerHTML = setup.team.drivers.map((d, i) => `<div class="tyre-row" data-i="${i}">
    <div class="dn">#${d.num} ${d.name}<small>${d.quirk}</small></div>
    ${['S', 'M', 'H', 'I', 'W'].map(k => tyreBtn(k, setup.tyres[i] === k)).join('')}</div>`).join('');
  document.querySelectorAll('#tyreSetup .tyre-row').forEach(row => row.querySelectorAll('.tbtn').forEach(b => b.onclick = () => { setup.tyres[+row.dataset.i] = b.dataset.k; prefs.tyres = setup.tyres; savePrefs(); renderTyreSetup(); }));
}

// =============================================================
//  レースシミュレーション
// =============================================================
let R = null; // race state

function qualifying(c) {
  const real = REAL_GRIDS[c.id];
  if (real) return real.map(code => ALL_DRIVERS.find(d => d.code === code)).filter(Boolean);
  // 予選：マシン速さ＋ドライバー一発の速さ＋ばらつき
  return ALL_DRIVERS.map(d => ({ d, t: (1 - d.team.pace) * 3.0 + (1 - d.skill) * 1.6 + gauss() * 0.18 + (setup.weather.rain.some(r => r.s <= 0.02) ? (1 - d.wet) * 2 : 0) }))
    .sort((a, b) => a.t - b.t).map(x => x.d);
}

function startRace() {
  const c = setup.circuit;
  c._track = c._track || buildTrack(c.shape);
  const grid = qualifying(c);
  const L = c.len * 1000;
  const prof = makeProfile(c._track, L);
  const Wd = (c.width || 14) / 2 - 1.6; // 走行可能な横位置の範囲（車幅2mぶん内側）
  const wetStart = setup.weather.rain.find(r => r.s <= 0.02);
  R = {
    c, L, prof, track: c._track, W: c.width || 14, Wd, wx: setup.weather, time: 0, leaderLap: 0, checkered: false, finished: false,
    sc: null, scCar: 0, wet: wetStart ? wetStart.i * 0.9 : 0, rainNow: 0, target: 1, slowUntil: 0, paused: false,
    autoSlow: $('#optAutoSlow').checked, finishOrder: [], yellow: 0, log: [],
    cars: grid.map((d, i) => {
      const player = d.team === setup.team;
      const pIdx = player ? d.team.drivers.indexOf(d) : -1;
      let tyre = player ? setup.tyres[pIdx] : aiStartTyre(c, d, i, wetStart);
      return {
        d, team: d.team, player, pIdx, grid: i + 1, dist: -i * 8 - 4, lap: 0, lapStart: 0, lastLap: NaN, bestLap: Infinity,
        tyre, wear: 0, age: 0, used: new Set([tyre]), mode: 'std', energy: 100, ovMode: false, box: null, nextTyre: player ? 'H' : null,
        pitTimer: 0, pitTotal: 0, pitStationary: 0, out: false, reason: '', stops: 0, finished: false, finishTime: 0,
        curLT: 0, cooldown: 0, gapAhead: 99, stuck: 0, mismatchLaps: 0,
        pitAt: Math.round(rnd(62, 78)), radioCD: 0, damage: 0, posPrev: i + 1, penalty: 0,
        lat: (i % 2 ? 1 : -1) * Math.min(3.2, Wd * 0.6), latV: 0, bat: null, def: null, tow: 0, dirty: 0, gapM: 999, nbA: null, yieldUntil: 0,
        aero: 0, armed: false, inZone: false, lock: null, flat: 0, plan: null, outAt: 0, crashDesc: '', crashSide: 1,
      };
    }),
  };
  R.cars.forEach(car => car.curLT = lapTime(car));
  showScreen('race');
  buildRaceUI();
  R.is3d = false;
  if (window.THREE) { try { V3.init($('#view3d'), R); R.is3d = true; if (prefs.cam) V3.setMode(prefs.cam); } catch (e) { console.warn('3D init failed', e); } }
  $('#trackWrap').classList.toggle('is3d', R.is3d);
  $('#camBar').style.display = R.is3d ? '' : 'none';
  resizeCanvas(); if (R.is3d) V3.resize();
  addLog(`<b>${c.name}</b> スタート！ 天候データ: ${R.wx.year}年`);
  // ライツアウトの演出はなし：レース開始と同時にスタート。開始時の倍速は常に1倍（その後は自由に変更可）
  R.events = []; R.snaps = []; R._lastSnap = -9;
  R.phase = 'race';
  planRealCrashes();
  assignReactions();
  { const sw = startWeather(R.wx); addLog(`${sw.icon} スタート時の天候：<b>${sw.label}</b>（路面 ${sw.road}）`); event(`${sw.icon} ${sw.label} / 路面 ${sw.road}`, '#2f7dff'); }
  rec('start', 'スタート', R.cars.slice(0, 3).map(c => c.d.code), 6);
  lastFrame = performance.now();
  requestAnimationFrame(loop);
}

function aiStartTyre(c, d, gridPos, wetStart) {
  if (wetStart) return wetStart.i > 0.6 ? 'W' : 'I';
  // トップ10はミディアム中心、後方はハード/ソフトのギャンブルも
  const r = Math.random();
  if (c.deg > 1.2) return r < 0.7 ? 'M' : 'H';
  if (gridPos >= 10 && r < 0.35) return 'H';
  if (c.ovt > 0.7 && r < 0.3) return 'S';
  return r < 0.15 ? 'S' : 'M';
}

function rainAt(frac) {
  let v = 0;
  for (const r of R.wx.rain) {
    const ramp = 0.02;
    if (frac >= r.s - ramp && frac <= r.e + ramp) {
      const k = Math.min(1, (frac - (r.s - ramp)) / ramp, ((r.e + ramp) - frac) / ramp);
      v = Math.max(v, r.i * clamp(k, 0, 1));
    }
  }
  return v;
}

function idealTyre(wet) { return wet < 0.13 ? 'dry' : wet < 0.55 ? 'I' : 'W'; }
const isDry = t => t === 'S' || t === 'M' || t === 'H';

// 許容帯は重なりを持たせる（インターは幅広く使える）
function tyreMismatch(car) {
  const w = R.wet;
  if (isDry(car.tyre)) return w < 0.15 ? 0 : w < 0.55 ? 2 : 3;
  if (car.tyre === 'I') return w >= 0.08 && w <= 0.72 ? 0 : 1;
  return w >= 0.48 ? 0 : w >= 0.12 ? 1 : 2;
}

function lapTime(car) {
  const c = R.c, d = car.d, s = c.baseLap / 90, comp = COMPOUNDS[car.tyre], w = R.wet;
  if (R.sc && R.sc.type === 'SC') return c.baseLap * 1.48;
  let lt = c.baseLap;
  lt += (1 - car.team.pace) * 4.2 * s;
  lt += (1 - d.skill) * 3.0 * s;
  lt += car.damage * s + (car.flat || 0) * s;
  const equivLaps = car.wear * comp.life / 100;
  if (isDry(car.tyre)) {
    lt += comp.offset * s + comp.deg * equivLaps * s * c.deg;
    lt += Math.max(0, w - 0.12) * 48 * s;
  } else if (car.tyre === 'I') {
    lt += comp.deg * equivLaps * s * 0.6;
    lt += w < 0.15 ? (0.15 - w) * 16 * s + 1.2 * s : w > 0.6 ? (w - 0.6) * 20 * s : 0;
  } else {
    lt += comp.deg * equivLaps * s * 0.5;
    lt += w < 0.55 ? (0.55 - w) * 12 * s + 1.0 * s : 0;
  }
  if (car.wear > 72) lt += Math.pow((car.wear - 72) / 10, 2) * 0.45 * s; // タイヤの崖
  lt += w * 11 * s + w * (1 - d.wet) * 5 * s;              // 雨そのもの＋ウェット適性
  lt += (1 - Math.max(0, car.lap) / c.laps) * 2.7 * s;       // 燃料搭載量
  lt += car.mode === 'push' ? -0.32 * s : car.mode === 'save' ? 0.5 * s : 0;
  lt += car.ovMode ? -0.22 * s : 0;
  lt += gauss() * (0.1 + (1 - d.cons) * 0.55) * s;
  if (R.sc && R.sc.type === 'VSC') lt = Math.max(lt, c.baseLap * 1.36);
  return lt;
}

function wearPerLap(car) {
  const c = R.c, d = car.d, comp = COMPOUNDS[car.tyre];
  let k = (100 / comp.life) * (isDry(car.tyre) ? c.deg : 0.9);
  k *= 1.25 - d.tyre * 0.45;
  k *= 1 + (d.aggr - 0.6) * 0.25;
  k *= car.mode === 'push' ? 1.35 : car.mode === 'save' ? 0.72 : 1;
  if (car.tyre === 'I' && R.wet < 0.12) k *= 2.4;
  if (car.tyre === 'W' && R.wet < 0.4) k *= 2.8;
  if (isDry(car.tyre) && R.wet > 0.2) k *= 0.6;
  if (car.stuck > 0) k *= 1.12; // ダーティエア
  if (R.sc) k *= R.sc.type === 'SC' ? 0.3 : 0.45;
  return k;
}

// ---------- メインループ ----------
let lastFrame = 0;
function effectiveSpeed() { return performance.now() < R.slowUntil ? 1 : R.target; }

// ---- スタートの反応速度：全員の平均値ではなく、そのレースごとにドライバーごとにランダムに引く ----
function assignReactions() {
  R.cars.forEach(c => {
    const d = c.d, mean = 0.17 + (1 - d.skill) * 0.4 + (1 - d.cons) * 0.12;                 // ドライバーごとの目安（秒）
    const pool = [mean - 0.05, mean - 0.03, mean - 0.01, mean, mean + 0.02, mean + 0.04, mean + 0.07, mean + 0.11];
    let r = pool[Math.floor(Math.random() * pool.length)] + (Math.random() - 0.5) * 0.03;
    const x = Math.random();
    if (x < 0.015) r += rnd(0.9, 1.8);        // エンジンストール寸前の大出遅れ
    else if (x < 0.07) r += rnd(0.2, 0.5);    // 出遅れ
    c.react = clamp(r, 0.12, 2.6); c.startV = 0;
  });
  const arr = [...R.cars].sort((a, b) => a.react - b.react), best = arr[0], worst = arr[arr.length - 1];
  const mine = R.cars.filter(c => c.player).map(c => `${c.d.code} ${c.react.toFixed(2)}秒`).join(' / ');
  addLog(`🚦 スタート反応：最速 <b>${best.d.code}</b> ${best.react.toFixed(2)}秒 ／ 最遅 <b>${worst.d.code}</b> ${worst.react.toFixed(2)}秒　（自分: ${mine}）`);
}
function loop(now) {
  if (!R || R.finished) return;
  const realDt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  if (!R.paused) {
    let simDt = realDt * effectiveSpeed();
    const step = 0.2;
    let guard = 0;
    while (simDt > 0 && !R.finished && guard++ < 4000) { const dt = Math.min(step, simDt); tick(dt); simDt -= dt; }
  }
  drawRace();
  updateUI();
  if (!R.finished) requestAnimationFrame(loop);
}

// そのマシンの現在地での速度（m/s）：コーナーで遅く、ストレートで速い
// ハイライト用イベント記録（リプレイ集で使う）
function rec(type, title, codes, score, frac) { if (R && R.events) R.events.push({ t: R.time, type, title, codes: codes || [], score, lap: R.leaderLap, frac }); }

function spAt(car) { return R.prof.vAt(car.dist / R.L) * R.prof.T0 / car.curLT; }

function running() { return R.cars.filter(c => !c.out && !c.finished); }
function order() {
  return [...R.cars].sort((a, b) => {
    if (a.out !== b.out) return a.out ? 1 : -1;
    if (a.out && b.out) return b.dist - a.dist;
    // 完走済みは「ゴール時の周回数」、走行中は現在の走行距離で比較（周回遅れの車がリードラップの車より前に来ない）
    const ka = a.finished ? a.lap * R.L : a.dist, kb = b.finished ? b.lap * R.L : b.dist;
    if (ka !== kb) return kb - ka;
    if (a.finished && b.finished) return a.finishRank - b.finishRank;
    if (a.finished !== b.finished) return a.finished ? -1 : 1;
    return 0;
  });
}

function tick(dt) {
  R.time += dt;
  const leader = order()[0];
  const frac = clamp(leader.dist / (R.L * R.c.laps), 0, 1);
  // ---- 天候 ----
  const prevRain = R.rainNow;
  R.rainNow = rainAt(frac);
  if (R.rainNow > R.wet) R.wet += (R.rainNow - R.wet) * dt / 70;
  else R.wet = Math.max(R.rainNow, R.wet - dt / 1100);
  if (prevRain < 0.05 && R.rainNow >= 0.05) { event('雨が降り始めた', '#2f7dff', true); addLog('🌧️ <b>雨</b>が降り始めました'); playerRadio(pick(RADIO.rain).replace('{n}', Math.ceil(rnd(1, 15)))); }
  if (prevRain >= 0.05 && R.rainNow < 0.05) { event('雨が止んだ', '#ffd400', true); addLog('🌤️ 雨が止みました'); }
  if (R.rainNow > 0.6 && prevRain <= 0.6) playerRadio(pick(RADIO.rainHeavy));
  // 雨の強さが変わったら（小雨⇄雨⇄強い雨）等倍に戻す
  const tier = r => r > 0.6 ? 3 : r > 0.25 ? 2 : r >= 0.05 ? 1 : 0;
  const t0 = tier(prevRain), t1 = tier(R.rainNow);
  if (t0 !== t1 && t0 > 0 && t1 > 0) { const nm = ['', '小雨', '雨', '強い雨'][t1]; event(`天候変化: ${nm}`, '#2f7dff', true); addLog(`🌧️ 雨が<b>${nm}</b>に変化`); }
  if (R._wetIdeal !== idealTyre(R.wet)) {
    if (R._wetIdeal) { const t = idealTyre(R.wet); addLog(`路面: <b>${t === 'dry' ? 'スリック' : COMPOUNDS[t].jp}</b>コンディション`); event(`路面: ${t === 'dry' ? 'スリック' : COMPOUNDS[t].jp}コンディション`, '#2fd34a', true); if (t === 'dry') playerRadio(pick(RADIO.drying)); }
    R._wetIdeal = idealTyre(R.wet);
  }

  // ---- 前後関係の事前計算：スリップストリームとダーティエア ----
  const ordAll = order().filter(c => !c.out && !c.finished);
  const scOn = R.sc && R.sc.type === 'SC';
  const runs = ordAll.filter(c => c.pitTimer <= 0);
  runs.forEach((car, i) => {
    car.tow = 0; car.dirty = 0; car.nbA = null; car.gapM = 999;
    if (i === 0) { car.gapAhead = 99; return; }
    const a = runs[i - 1], v = Math.max(5, spAt(car));
    const gapM = a.dist - car.dist;
    if (gapM > R.L * 0.5) { car.gapAhead = 99; return; }
    car.nbA = a; car.gapM = gapM;
    const gT = gapM / v; car.gapAhead = gT;
    const inWake = Math.abs(a.lat - car.lat) < 2.6; // 前車の真後ろ（風よけの中）にいるか
    if (inWake && !R.sc) {
      const vr = Math.min(1, v / 85);
      car.tow = 0.05 * clamp(1 - gT / 1.0, 0, 1) * vr * vr;          // 直線で最大 +5%（約15km/h）
      car.dirty = 0.012 * clamp(1 - gT / 0.8, 0, 1) * (1 - vr * vr); // コーナーではダウンフォースが抜けて遅くなる
    }
    if (inWake && gT < 0.6) car.stuck += dt; else if (gT > 1.2) car.stuck = 0;
    if (car.player && car.stuck > car.curLT * 4 && Math.random() < 0.01) { radio(car, pick(RADIO.blocked).replace('{car}', a.d.code)); car.stuck = 0; }
  });

  // ---- 移動 ----
  for (let i = 0; i < ordAll.length; i++) {
    const car = ordAll[i];
    car.cooldown -= dt;
    if (car.pitTimer > 0) {
      car.pitTimer -= dt;
      if (car.pitTimer <= 0) pitExit(car);
      continue;
    }
    let sp = spAt(car);
    if (scOn && i > 0) { // SC中は隊列を詰める
      const gT = (ordAll[i - 1].dist - car.dist) / sp;
      if (ordAll[i - 1].pitTimer <= 0 && gT > 1.0 && gT < R.c.baseLap * 0.8) sp *= 1.35;
    }
    // 2026年規定：アクティブエアロ（ストレートモード）とオーバーテイクモード
    const prevFrac = car.dist / R.L, zi = R.prof.zoneAt(prevFrac);
    car.inZone = zi >= 0;
    const strOK = !scOn && !R.yellow && R.wet < 0.25 && car.lap >= 1;
    const straightMode = car.inZone && strOK;                      // 前後ウイングのフラップが開いて空気抵抗が減る
    car.aero += ((straightMode ? 1 : 0) - car.aero) * Math.min(1, dt * 6);
    car.ovMode = car.armed && car.inZone && strOK && car.energy > 0; // 検出ポイントで1秒以内なら作動：追加の電力デプロイ
    if (straightMode) sp *= 1.022;
    if (car.ovMode) sp *= 1.04;
    sp *= 1 + car.tow - car.dirty;
    if (car.lock && R.time < car.lock.until) sp *= car.lock.wide ? 0.9 : 0.95;   // ロックアップ（タイヤ煙・減速）
    else if (car.lock) car.lock = null;
    if (car.def && R.time < car.def.until) sp *= 0.992;      // ディフェンスラインは遠回りでロスがある
    if (R.time < car.yieldUntil) sp *= 0.985;                 // 仕掛けられて譲る
    if (car.bat) {
      if (car.bat.mode === 'pass') sp += car.bat.rate;        // 遅らせたブレーキングで並走から前へ
      else if (car.bat.mode === 'abort') sp *= 0.97;
    }
    // 前走車と同じラインにいるときは追突しない（スムーズに車間を保つ）。別ラインなら並走できる
    const a = car.nbA;
    if (a) {
      const spA = Math.max(5, spAt(a)), minGap = (scOn ? 0.55 : 0.2) * spA;
      if (car.gapM < minGap && Math.abs(a.lat - car.lat) < 2.0) sp = Math.min(sp, spA * (0.7 + 0.3 * Math.max(0, car.gapM) / minGap));
    }
    if (car.lap === 0) { if (R.time >= (car.react || 0)) car.startV = (car.startV || 0) + 10 * dt; sp = Math.min(sp, car.startV || 0); } // 反応時間のあと、停止状態から発進加速
    car.dist += sp * dt;
    const nowFrac = car.dist / R.L;
    // ピットレーン入口の通過：AIはここでピットの判断をし、ボックス指示が出ていればピットイン
    {
      const E = (car.lap + 1) * R.L - PIT_F * R.L, prevD = prevFrac * R.L;
      if (prevD < E && car.dist >= E && !car.finished) {
        if (!car.player && !car.box) aiStrategy(car);
        if (car.lap >= R.c.laps - 1 || R.checkered) car.box = null;
        if (car.box) { pitEnter(car); continue; }
      }
    }
    // 検出ポイントの通過：前の車と1秒以内ならオーバーテイクモードが使える
    const dz = R.prof.detCross(prevFrac, nowFrac);
    if (dz >= 0 && car.lap >= 1) {
      car.armed = !scOn && !R.yellow && car.gapAhead < 1.0 && car.energy > 20;
      if (car.armed && car.player) addLog(`🔵 <b>${car.d.code}</b> 検出ポイントで前車まで${car.gapAhead.toFixed(2)}秒 → オーバーテイクモード使用可`);
    }
    if (car.armed && !car.inZone && car._wasZone) car.armed = false;
    car._wasZone = car.inZone;
    // ブレーキングポイント通過：ロックアップ判定（ブレーキングのタイミングで決まる）
    const bk = R.prof.brakeCross(prevFrac, nowFrac);
    if (bk && car.lap >= 1 && !scOn) {
      let extra = (car.bat ? 2.2 : 1) * (car.def && R.time < car.def.until ? 1.6 : 1) * (car.gapM < 25 ? 1.5 : 1);
      if (Math.random() < lockupChance(car, extra)) doLockup(car, bk);
    }
    // クラッシュ・トラブルは、コース上のランダムな場所（ブレーキング・コーナー中心）で起きる
    if (car.plan && car.dist >= car.plan.dist) { car.dist = car.plan.dist; const k = car.plan.kind; car.crashKind = car.plan.ck; car.plan = null; retire(car, k); continue; }
    // エネルギー（自動デプロイ＆回生）
    if (car.ovMode) car.energy = Math.max(0, car.energy - dt * 3.0);
    else car.energy = Math.min(100, car.energy + dt * (car.mode === 'save' ? 0.9 : car.mode === 'push' ? 0.25 : 0.55));
    if (car.dist >= (car.lap + 1) * R.L) onLap(car);
  }

  // ---- ライン取り（横位置）----
  const Wd = R.Wd;
  for (let i = 0; i < runs.length; i++) {
    const car = runs[i];
    if (car.out || car.finished || car.pitTimer > 0) continue;
    const fr = car.dist / R.L, pref = R.prof.prefAt(fr) * Wd;
    let latT = pref;
    if (scOn) latT = pref * 0.35;
    else if (car.bat && car.bat.mode !== 'abort') latT = car.bat.side * Wd;                 // インサイドへ（仕掛け）
    else if (car.def && R.time < car.def.until) latT = car.def.side * Wd;                   // インサイドを閉める（ディフェンス）
    else if (car.nbA && car.gapAhead < 1.2 && Math.abs(R.prof.gAt(fr)) < 0.25) latT = car.nbA.lat * 0.9 + pref * 0.1; // 直線では前走車の風よけに入る
    const rate = (car.bat || car.def) ? 2.6 : 1.4; // 横移動の速さ(m/s)
    let nl = clamp(car.lat + clamp(latT - car.lat, -rate * dt, rate * dt), -Wd, Wd);
    // 横に並んでいる車（隣のライン）には幅寄せしない
    let ok = true;
    for (let k = Math.max(0, i - 3); k <= Math.min(runs.length - 1, i + 3); k++) {
      const o = runs[k]; if (o === car || Math.abs(o.dist - car.dist) > 5.5) continue;
      const d1 = Math.abs(nl - o.lat), d0 = Math.abs(car.lat - o.lat);
      if (d1 < 2.1 && d1 < d0) { ok = false; break; }
    }
    car.latV = ok ? (nl - car.lat) / dt : 0;
    if (ok) car.lat = nl;
  }

  // ---- 仕掛け・ディフェンス・ブレーキング勝負 ----
  if (!R.sc && !R.yellow) {
    runs.forEach(car => {
      const a = car.nbA;
      // 仕掛けるかどうかは、ブレーキングゾーンの手前で1回だけ判断する
      if (!car.bat && a && !a.out && car.cooldown <= 0 && car.gapM > 2 && car.gapM < 32 && car.lap >= 1) {
        const nb = R.prof.nextBrake(car.dist / R.L, 340);
        const key = nb ? nb.id + ':' + car.lap : null;
        if (nb && nb.d > 70 && nb.d < 320 && car._tryKey !== key) {
          car._tryKey = key;
          const s = R.c.baseLap / 90, paceAdv = (a.curLT - car.curLT) / s;
          // ペースで勝っているか、スリップで十分に詰められたときに仕掛ける（毎回は仕掛けない）
          const want = 0.01 + Math.max(0, paceAdv) * 0.3 + car.tow * 3 + (car.d.aggr - 0.5) * 0.15 + (car.ovMode ? 0.05 : 0);
          if (Math.random() < clamp(want, 0.02, 0.9)) startAttack(car, a, nb);
        }
      }
      const bt = car.bat; if (!bt) return;
      const t = bt.t;
      if (car.out || t.out || t.pitTimer > 0 || car.pitTimer > 0 || R.time > bt.tEnd) { car.bat = null; car.cooldown = Math.max(car.cooldown, 2); return; }
      if (bt.mode === 'run') {
        const gapM = t.dist - car.dist;
        if (gapM <= -1) { finishPass(car, t); return; } // 直線で既に前に出た
        if (car.dist >= bt.brakeD) resolveBraking(car, t, gapM);
      } else if (bt.mode === 'pass') {
        if (car.dist > t.dist + 3) finishPass(car, t);
        else if (R.time - bt.tPass > bt.T + 1.5) { car.bat = null; car.cooldown = car.curLT * 0.15; } // 抜ききれず断念
      } else if (bt.mode === 'abort' && R.time > bt.tEnd2) { car.bat = null; car.cooldown = car.curLT * 0.6; } // 失敗後はしばらく様子を見る
    });
  }

  if (R.yellow > 0) R.yellow -= dt;
  if (R.time - R._lastSnap >= 0.4) snapshot();
  if (running().length === 0 && !R.finished) finishRace();
}

// クラッシュ頻度の調整値（1レースにクラッシュ1〜2台が目安。雨・弱いチーム・攻撃的なドライバーで増える）
const CRASH_BASE = 0.42, CONTACT_RETIRE = 0;   // 接触は、ダメージのみ（リタイアは実際のクラッシュ台数の仕組みで決める）

// ---- 仕掛け：スリップストリームで詰め、ブレーキングポイントでインサイドに飛び込む ----
function startAttack(b, a, nb) {
  const side = nb.side;
  b.bat = { t: a, side, mode: 'run', brakeD: b.dist + nb.d, tEnd: R.time + 14 };
  // 前の車のディフェンス判断（ルール上、動くのは1回だけ）：インサイドを閉めに行く
  const pDef = clamp(0.30 + (a.d.aggr - 0.5) * 0.5 + (a.d.ovt - 0.75) * 1.2 + (a.d.cons - 0.8) * 0.3 - b.tow * 2, 0.08, 0.8);
  if (Math.random() < pDef) { a.def = { side, until: R.time + 9 }; if (a.player) addLog(`🛡️ <b>${a.d.code}</b> がインサイドを閉めてディフェンス`); }
  if (a.player || b.player) addLog(`⚔️ <b>${b.d.code}</b> が <b>${a.d.code}</b> にスリップから${side > 0 ? '右' : '左'}インサイドへ仕掛ける`);
}
function resolveBraking(b, a, gapM) {
  const bt = b.bat, sep = Math.abs(a.lat - b.lat);
  const covered = sep < 2.0; // 前の車がインサイドを閉めていて、並ぶ隙間が無い
  if (covered) {
    if (Math.random() < 0.008 + b.d.aggr * 0.014 + R.wet * 0.03) collision(a, b); // 突っ込みすぎ
    else if (Math.random() < 0.08 + R.wet * 0.15) { doLockup(b, { side: bt.side }, true); return; } // 閉められて慌ててブレーキ→ロックアップ
    bt.mode = 'abort'; bt.tEnd2 = R.time + 1.5; bt.tEnd = R.time + 3;
    if (b.player) radio(b, 'ラインを閉められた、抜けない');
    return;
  }
  // ディフェンスする側も、インサイドを閉めて遅らせたブレーキングでロックアップすることがある
  if (a.def && R.time < a.def.until && Math.random() < 0.03 + R.wet * 0.08) { doLockup(a, { side: bt.side }, false); bt.mode = 'pass'; bt.tPass = R.time; bt.T = 4; bt.rate = Math.min(8, (gapM + 7) / bt.T); bt.tEnd = R.time + 12; a.yieldUntil = R.time + bt.T; return; }
  // ブレーキングで「どれだけ詰められるか」と「守りの強さ」で勝負
  const capacity = 5 + (b.d.ovt - 0.5) * 20 + b.d.aggr * 6 + (b.ovMode ? 3 : 0) + b.tow * 60; // m
  const defend = (a.d.ovt - 0.5) * 8 + (a.d.cons - 0.8) * 10;
  let p = clamp((capacity - gapM - defend) / Math.max(6, capacity) + 0.35, 0, 0.95);
  p *= clamp(1.15 - R.c.ovt * 0.55, 0.4, 1.1) * (R.wet > 0.3 ? 0.9 : 1);
  if (Math.random() < p) {
    bt.mode = 'pass'; bt.tPass = R.time; bt.T = 4; bt.rate = Math.min(8, (gapM + 7) / bt.T); bt.tEnd = R.time + 12;
    a.yieldUntil = R.time + bt.T;
    // ブレーキングを遅らせるほどロックアップのリスクが上がる。コース外側へ膨らむと抜けない
    const lk = clamp(0.04 + gapM * 0.003 + (b.d.aggr - 0.5) * 0.2 + R.wet * 0.3 - (b.d.cons - 0.8) * 0.3, 0.02, 0.5);
    if (Math.random() < lk) { doLockup(b, { side: bt.side }); if (b.bat && b.bat.mode === 'abort') return; }
  } else { bt.mode = 'abort'; bt.tEnd2 = R.time + 1.5; bt.tEnd = R.time + 3; }
}
function finishPass(b, a) {
  b.bat = null; b.cooldown = b.curLT * 0.15; a.cooldown = Math.max(a.cooldown, a.curLT * 0.12); a.def = null; b.stuck = 0;
  R.passes = (R.passes || 0) + 1;
  { const pos = order().indexOf(b) + 1; rec('pass', `${b.d.code} が ${a.d.code} をオーバーテイク（P${pos}）`, [b.d.code, a.d.code], pos <= 3 ? 8 : pos <= 10 ? 5 : 2); }
  if (a.player || b.player) addLog(`✅ <b>${b.d.code}</b> が <b>${a.d.code}</b> をオーバーテイク`);
  if (b.player) radio(b, pick(RADIO.pass));
  if (a.player && Math.random() < 0.6) radio(a, pick(RADIO.passed));
}

function onLap(car) {
  car.lap++;
  const over = car._pitCross ? 0 : (car.dist - car.lap * R.L) / spAt(car); // ティック内の超過分を補間
  car._pitCross = false;
  const tNow = R.time - Math.max(0, over);
  const lt = tNow - car.lapStart; car.lapStart = tNow;
  if (car.lap > 1) { car.lastLap = lt; if (lt < car.bestLap) car.bestLap = lt; }
  car.wear = Math.min(100, car.wear + wearPerLap(car));
  car.age++;
  const c = R.c;

  // ゴール判定
  if (R.checkered || (car.lap >= c.laps)) {
    if (!R.checkered) { R.checkered = true; R.leaderLap = c.laps; addLog(`🏁 <b>${car.d.name}</b> がチェッカー！`); event('チェッカーフラッグ', '#fff'); rec('finish', `${car.d.code} がトップでチェッカー（優勝）`, [car.d.code], 12); }
    car.finished = true; car.finishTime = tNow; R.finishOrder.push(car);
    // 同じティック内に複数台がゴールしても、補間した正確なゴール時刻の順に順位をつける
    R.finishOrder.sort((a, b) => a.finishTime - b.finishTime); R.finishOrder.forEach((c, i) => c.finishRank = i);
    return;
  }
  // リーダー周回
  const isLeader = order()[0] === car;
  if (isLeader) {
    R.leaderLap = car.lap;
    if (R.sc && car.lap >= R.sc.until) endSC();
    if (car.lap === c.laps - 1) event('ファイナルラップ', '#fff');
    if (car.lap === c.laps - 10) checkCompoundRule();
    while (R.crashQueue && R.crashQueue.length && R.crashQueue[0] <= car.lap) { R.crashQueue.shift(); fireRealCrash(); }
  }
  // トラブル・クラッシュ判定
  const mm = tyreMismatch(car);
  const pRel = car.team.reliability / c.laps * (1 + R.wet * 0.5);
  // クラッシュの基本頻度は「実際の2026年のクラッシュ」に合わせて、レース単位で決める（fireRealCrash）。
  // ここは、路面に合わないタイヤで走り続ける・タイヤを使い切るといった「操作のミス」で起きる分だけ
  let pCrash = 0;
  if (mm >= 2 || car.wear > 92) { pCrash = (0.03 + (1 - car.d.cons) * 0.13) * CRASH_BASE / c.laps * (1 + R.wet * 0.8) * (mm >= 2 ? 3 * mm : 3); if (R.sc) pCrash *= 0.1; }
  // 当たりが出たら、この周の「どこか」で起きる（スタート/ゴールライン付近に集中しない）
  if (car.lap > 0 && !car.plan && Math.random() < pRel) car.plan = { kind: 'failure', dist: car.lap * R.L + rnd(0.05, 0.95) * R.L };
  if (car.lap > 0 && !car.plan && pCrash > 0 && Math.random() < pCrash) car.plan = { kind: 'crash', dist: car.lap * R.L + R.prof.pickCrashFrac() * R.L, ck: 'accident' };
  if (car.plan && car.lap >= c.laps - 1 && car.plan.dist > c.laps * R.L) car.plan = null;

  // 戦略（AIのピット判断はピットレーン入口で行う）
  if (car.player) playerChecks(car);
  car.curLT = lapTime(car);
}

function playerChecks(car) {
  const mm = tyreMismatch(car);
  if (mm >= 1) { car.mismatchLaps++; if (car.mismatchLaps === 1 || car.mismatchLaps % 3 === 0) { radio(car, mm >= 2 ? pick(RADIO.rainHeavy) : idealTyre(R.wet) === 'dry' ? pick(RADIO.drying) : 'このタイヤじゃ合わない、交換しよう', true); event(`${car.d.code}: タイヤが路面に合っていない`, '#ffd400'); } }
  else car.mismatchLaps = 0;
  if (car.wear > 70 && !car._warned70) { car._warned70 = true; radio(car, pick(RADIO.tyresGone)); event(`${car.d.code}: ピットの検討タイミング（摩耗 ${Math.round(car.wear)}%）`, '#ff8a1f', true); }
  if (car.wear > 85 && !car._warned85) { car._warned85 = true; if (car.d.temper > 0.5) radio(car, pick(RADIO.complainStrat), true); else radio(car, pick(RADIO.tyresGone), true); event(`${car.d.code}: タイヤの崖！`, '#e10600', true); }
  // ドライバーの性格：戦略眼のあるドライバーは自分から提案
  if (car.d.quirk.includes('提案') && car.wear > 60 && Math.random() < 0.2 && !car.box) radio(car, 'そろそろボックスしたほうがいいと思う');
  if (car.d.temper > 0.7 && car.stuck > 0 && Math.random() < 0.08) radio(car, 'アンダーカットを狙おう、早く入れてくれ！');
}

function aiStrategy(car) {
  const c = R.c, left = c.laps - car.lap;
  const ideal = idealTyre(R.wet);
  const mm = tyreMismatch(car);
  if (mm >= 1) { car.mismatchLaps++; if (car.mismatchLaps >= (mm >= 2 ? 1 : 2) + (Math.random() < 0.4 ? 1 : 0) && left > 1) { car.box = ideal === 'dry' ? chooseDry(car, left, true) : ideal; return; } }
  else car.mismatchLaps = 0;
  if (left <= 2) return;
  if (!isDry(car.tyre)) { if (car.wear > car.pitAt + 8 && left > 5) car.box = car.tyre; return; }
  // SC中のチープストップ
  if (R.sc && R.leaderLap <= R._scFreshLap + 1 && car.wear > 28 && left > 6) { car.box = chooseDry(car, left); return; }
  // 2コンパウンドルールのための最終スティント
  const needRule = !R.anyWet && [...car.used].filter(isDry).length < 2;
  if (car.wear >= car.pitAt || (car.wear > 55 && left * wearPerLap(car) > 100 - car.wear + 25 && left < 12) || (needRule && left <= 6)) {
    car.box = chooseDry(car, left);
  }
}
function chooseDry(car, left, fromWet) {
  const lifeLeft = k => COMPOUNDS[k].life * (0.78 / R.c.deg) * (1.25 - car.d.tyre * 0.45) ** -1;
  const usedDry = [...car.used].filter(isDry);
  let opts = ['S', 'M', 'H'];
  if (!R.anyWet && usedDry.length === 1 && !fromWet) opts = opts.filter(k => k !== usedDry[0]);
  let best = opts.find(k => lifeLeft(k) >= left) || 'H';
  if (!opts.includes(best)) best = opts[opts.length - 1];
  return best;
}

function pitEnter(car) {
  const c = R.c;
  const stationary = car.team.pitCrew + Math.abs(gauss()) * 0.35 + (Math.random() < 0.045 ? rnd(2, 9) : 0) + (car.damage ? 6 : 0);
  const loss = c.pitLoss * (R.sc ? (R.sc.type === 'SC' ? 0.55 : 0.62) : 1);
  const lane = c.baseLap * 2 * PIT_F; // ピットレーン入口〜出口を走る時間（ロスはこれを除いた値）
  car.pitStationary = stationary; car.pitTotal = loss + stationary + lane; car.pitTimer = car.pitTotal;
  car.newTyre = car.box; car.box = null; car.stops++; car.bat = null; car.def = null; car.lat = 0; if (!(car.plan && car.plan.real)) car.plan = null; car.armed = false;
  car.dist = (car.lap + 1) * R.L - PIT_F * R.L; // ピットレーン入口
  if (car.player) {
    addLog(`🔧 <b>${car.d.code}</b> ピットイン → ${COMPOUNDS[car.newTyre].jp}`);
    event(`${car.d.code} BOX BOX`, car.team.color, true);
    car._pitAnimStart = R.time;
  }
}
function pitExit(car) {
  car.dist = (car.lap + 1) * R.L + PIT_F * R.L; car._pitCross = true; // ピットレーン出口（ゴールラインを通過）
  if (car.plan && car.plan.dist < car.dist) car.plan.dist = car.dist + 150 + R.prof.pickCrashFrac() * R.L * 0.6; // 予定のクラッシュは、ピットアウト後のどこかで起こす
  car.tyre = car.newTyre; car.used.add(car.tyre); if (!isDry(car.tyre)) R.anyWet = true;
  car.wear = 0; car.age = 0; car.damage = 0; car.flat = 0; car._warned70 = car._warned85 = false; car.mismatchLaps = 0;
  car.curLT = lapTime(car) + (R.c.baseLap / 90) * 1.2; // アウトラップ
  if (car.player) {
    const st = car.pitStationary;
    addLog(`⏱️ <b>${car.d.code}</b> 静止時間 ${st.toFixed(1)}秒`);
    if (st < car.team.pitCrew + 0.15) radio(car, pick(RADIO.pitGood));
    else if (st > car.team.pitCrew + 1.5) radio(car, pick(RADIO.pitBad));
    event(`${car.d.code} ピットアウト P${order().indexOf(car) + 1}`, car.team.color);
  }
}

function collision(a, b) {
  const victim = Math.random() < 0.5 ? a : b;
  addLog(`💥 <b>${a.d.code}</b> と <b>${b.d.code}</b> が接触！`);
  rec('collision', `${a.d.code} と ${b.d.code} が接触`, [a.d.code, b.d.code], 9);
  if (CONTACT_RETIRE > 0 && Math.random() < CONTACT_RETIRE) retire(victim, 'crash');
  else { victim.damage = rnd(0.4, 1.4); if (!victim.player) victim.box = victim.tyre === 'S' ? 'M' : victim.tyre; if (victim.player) { radio(victim, 'フロントウイングが壊れた！', true); event(`${victim.d.code}: ダメージ`, '#e10600'); } }
}

function retire(car, kind) {
  const fr = (((car.dist / R.L) % 1) + 1) % 1, g = R.prof.gAt(fr), braking = R.prof.inBrakeAt(fr);
  let desc;
  if (kind === 'crash') {
    const where = braking ? 'ブレーキング中に' : Math.abs(g) > 0.4 ? 'コーナーで' : '高速区間で';
    const ck = car.crashKind || 'accident';
    desc = ck === 'contact' ? where + 'ほかの車と接触してリタイア' : ck === 'contactdmg' ? where + '接触し、マシンのダメージでリタイア' : ck === 'spun' ? where + 'スピンしてコースオフ' : where + pick(['アクシデント（バリアにヒット）', 'アクシデント（コントロールを失う）']);
    if (R.wet > 0.3 && ck !== 'contact' && ck !== 'contactdmg') desc = pick(['濡れた路面でスピン', 'アクアプレーニングでコースオフ', desc]);
  } else desc = pick(['パワーユニットのトラブル', 'ギアボックスのトラブル', 'ブレーキのトラブル', '油圧系のトラブル']);
  car.out = true; car.outAt = R.time; car.crashDesc = desc; car.crashFrac = fr; car.crashKind = car.plan && car.plan.ck || car.crashKind;
  car.crashSide = g !== 0 ? -Math.sign(g) : (Math.random() < 0.5 ? 1 : -1); // コーナーのアウト側に止まる
  car.reason = kind === 'crash' ? 'クラッシュ' : 'トラブル'; car.ovMode = false; car.armed = false; car.bat = null; car.def = null; car.plan = null;
  addLog(`${kind === 'crash' ? '💥' : '⚙️'} <b>${car.d.name}</b> ${desc}（L${car.lap}）→ リタイア`);
  rec(kind === 'crash' ? 'crash' : 'failure', `${car.d.code} ${desc}`, [car.d.code], kind === 'crash' ? 10 : 6, fr);
  if (car.player) radio(car, pick(kind === 'crash' ? RADIO.crash : RADIO.failure), true);
  event(`${car.d.code} リタイア`, '#e10600');
  // リタイアが出たら必ずセーフティカー
  let type = 'SC';
  if (R.checkered || R.leaderLap >= R.c.laps - 1) type = null;
  if (!type) { R.yellow = R.c.baseLap * 0.5; return; }
  deploySC(type);
}

// ---- ロックアップ：ブレーキングのタイミング・攻め方・路面・タイヤで決まる ----

// ---- 実際の2026年のクラッシュ頻度に合わせた発生処理 ----
// そのレース（第N戦）の本物のクラッシュ台数 N を、そのまま採用する。
// いつ・誰が・どこで、は毎回ランダム（誰が、は本物のドライバー別クラッシュ回数で重み付け。原因の内訳も本物の割合）
function planRealCrashes() {
  const idx = CIRCUITS.indexOf(R.c);
  let n = REAL_CRASHES_BY_ROUND[idx] ?? Math.round(29 / 23);
  const rainStart = R.wx.rain.some(r => r.s <= 0.02 && r.i > 0.35);
  if (rainStart && Math.random() < 0.5) n += 1;        // 雨のレースは少しだけ増やす
  R.crashQueue = [];
  for (let k = 0; k < n; k++) R.crashQueue.push(Math.random() < 0.28 ? 1 + Math.floor(Math.random() * 3) : 1 + Math.floor(Math.random() * Math.max(2, R.c.laps - 4)));   // 4分の1強はスタート直後（1〜3周目）
  R.crashQueue.sort((a, b) => a - b);
  R.crashPlanned = n;
}
function fireRealCrash() {
  const cand = R.cars.filter(c => !c.out && !c.finished && c.pitTimer <= 0 && !c.plan && c.lap < R.c.laps - 1);
  if (!cand.length) return;
  const w = cand.map(c => (REAL_CRASH_BY_DRIVER[c.d.code] || 0) + 0.8);    // 本物のクラッシュ回数が多いドライバーほど選ばれやすい（0回でも少しは起きる）
  let r = Math.random() * w.reduce((a, b) => a + b, 0), car = cand[0]; for (let i = 0; i < cand.length; i++) { r -= w[i]; if (r <= 0) { car = cand[i]; break; } }
  const tot = REAL_CRASH_KINDS.reduce((a, [, v]) => a + v, 0); let x = Math.random() * tot, ck = 'accident'; for (const [k, v] of REAL_CRASH_KINDS) { x -= v; if (x <= 0) { ck = k; break; } }
  car.plan = { kind: 'crash', dist: car.lap * R.L + R.prof.pickCrashFrac() * R.L, ck, real: true };
}

function lockupChance(car, extra = 1) {
  return (0.005 / Math.max(4, R.prof.nEv)) * (1 + (car.d.aggr - 0.5) * 1.2) * (1 + (1 - car.d.cons) * 2) * (1 + R.wet * 3) * (car.mode === 'push' ? 1.4 : car.mode === 'save' ? 0.7 : 1) * (car.wear > 70 ? 1.6 : 1) * extra;
}
function doLockup(car, bk, forceWide) {
  if (car.lock && R.time < car.lock.until) return;
  const wide = forceWide !== undefined ? forceWide : Math.random() < 0.45 + R.wet * 0.3;
  car.lock = { until: R.time + 2.0, wide, side: bk && bk.side ? bk.side : 1 };
  car.flat = (car.flat || 0) + rnd(0.08, 0.3);   // フラットスポット：タイヤが振動して周回タイムが落ちる
  car.wear = Math.min(100, car.wear + rnd(1.5, 3.5));
  if (car.bat) { car.bat.mode = 'abort'; car.bat.tEnd2 = R.time + 1.5; car.bat.tEnd = R.time + 3; }
  addLog(`🌫️ <b>${car.d.code}</b> ブレーキングでロックアップ${wide ? '（ブレーキングでオーバーラン、コースの外側へ）' : ''}`);
  rec('lockup', `${car.d.code} ロックアップ${wide ? '・オーバーラン' : ''}`, [car.d.code], wide ? 5 : 3);
  if (car.player) { radio(car, pick(['ロックアップした！フラットスポットが出たかも', 'ブレーキでロックした、曲がれなかった', 'タイヤから煙が！']), true); event(`${car.d.code}: ロックアップ`, '#ff8a1f'); }
}

function deploySC(type) {
  const c = R.c;
  const laps = type === 'SC' ? Math.max(2, Math.round(c.scLaps + rnd(-1, 2))) : Math.round(rnd(2, 3.4));
  if (R.sc) { R.sc.until = Math.max(R.sc.until, R.leaderLap + laps); if (type === 'SC' && R.sc.type === 'VSC') { R.sc.type = 'SC'; } }
  else R.sc = { type, until: R.leaderLap + laps, fresh: true };
  R.scCar = 0;
  addLog(`🚨 <b>${type === 'SC' ? 'セーフティカー' : 'バーチャル・セーフティカー'}</b>（約${laps}周）`);
  rec('sc', type === 'SC' ? 'セーフティカー導入' : 'VSC導入', [], 6);
  event(type === 'SC' ? 'SAFETY CAR' : 'VIRTUAL SAFETY CAR', '#ffd400', true);
  R.cars.filter(c => c.player && !c.out).forEach(c => { if (Math.random() < 0.6) radio(c, pick(RADIO.sc), true); });
  R.cars.forEach(c => { if (!c.out && !c.finished && c.pitTimer <= 0) c.curLT = lapTime(c); });
  R._scFreshLap = R.leaderLap;
}
function endSC() {
  addLog(`🟢 ${R.sc.type} 終了、グリーンフラッグ`);
  event(R.sc.type === 'SC' ? 'SC IN THIS LAP → GREEN' : 'VSC ENDING → GREEN', '#2fd34a', true);
  R.sc = null;
  R.cars.forEach(c => { if (!c.out && !c.finished && c.pitTimer <= 0) c.curLT = lapTime(c); });
}
function checkCompoundRule() {
  if (R.anyWet) return;
  R.cars.filter(c => c.player && !c.out).forEach(c => {
    if ([...c.used].filter(isDry).length < 2) { radio(c, '2種類目のコンパウンドをまだ使ってないぞ！', true); event(`${c.d.code}: 2コンパウンド義務 未消化`, '#e10600', true); }
  });
}

function finishRace() {
  R.finished = true;
  // 2コンパウンドルール違反は失格
  const res = order();
  res.forEach(c => { if (!c.out && !R.anyWet && [...c.used].filter(isDry).length < 2) { c.dsq = true; } });
  const classified = res.filter(c => !c.out && !c.dsq);
  classified.forEach((c, i) => { c.pos = i + 1; c.pts = POINTS[i] || 0; champ[c.d.code] = (champ[c.d.code] || 0) + c.pts; });
  store.set('champ26b', champ);
  roundIdx = CIRCUITS.indexOf(R.c) + 1; store.set('round', roundIdx);
  // シーズンの記録（結果発表・振り返りで使う）
  const pl = R.cars.filter(c => c.player);
  seasonLog[roundIdx - 1] = { round: roundIdx, id: R.c.id, name: R.c.name, team: setup.team.id,
    results: res.map(c => ({ code: c.d.code, team: c.team.id, pos: c.out || c.dsq ? null : c.pos, pts: c.pts || 0, out: c.out ? (c.reason || 'DNF') : (c.dsq ? 'DSQ' : '') , grid: c.grid, stops: c.stops })),
    passes: R.passes || 0, lockups: R.events.filter(e => e.type === 'lockup').length, scs: R.events.filter(e => e.type === 'sc').length };
  store.set('season26', seasonLog);
  { const ci = clinchInfo(); R.newClinch = {};
    if (ci.drvClinched && !clinched.drv) { clinched.drv = { code: ci.drv.code, round: roundIdx }; R.newClinch.drv = ci.drv; }
    if (ci.conClinched && !clinched.con) { clinched.con = { id: ci.con.id, round: roundIdx }; R.newClinch.con = ci.con; }
    store.set('clinch26', clinched); }
  R.cars.filter(c => c.player).forEach(c => {
    if (c.out || c.dsq) return;
    radio(c, pick(c.pos === 1 ? RADIO.win : c.pos <= 3 ? RADIO.podium : c.pos <= 10 ? RADIO.points : RADIO.noPoints), true);
  });
  computePace();
  setTimeout(() => showPodium(res, classified), 1200);
}

// =============================================================
//  無線・イベント
// =============================================================
// 無線（ドライバーの声・字幕）は廃止。呼び出し側は残してあるが何もしない
function radio() {}
function playerRadio(text) { const c = R.cars.find(c => c.player && !c.out && !c.finished); if (c) radio(c, text); }
function slowDown() { if (R && R.autoSlow && R.target > 1) R.slowUntil = performance.now() + 8000; }
function event(text, color, slow) {
  const b = $('#eventBanner'); if (!b) return;
  b.textContent = text; b.style.display = 'block'; b.style.background = color; b.style.color = ['#fff', '#ffd400', '#2fd34a', '#ff8a1f'].includes(color) || color.startsWith('#e8') ? '#000' : '#fff';
  clearTimeout(event._t); event._t = setTimeout(() => b.style.display = 'none', 2600);
  if (slow) slowDown();
}
function addLog(html) {
  const lap = R ? `L${R.leaderLap}` : '';
  const d = document.createElement('div'); d.innerHTML = `<span style="color:#666">${lap}</span> ${html}`;
  const log = $('#log'); log.prepend(d); while (log.children.length > 80) log.lastChild.remove();
}

// =============================================================
//  レース画面 UI
// =============================================================
function buildRaceUI() {
  $('#speedBar').innerHTML = SPEEDS.map(s => `<button data-s="${s}" class="${s === R.target ? 'sel' : ''}">${s}x</button>`).join('') + '<span class="cur" id="curSpeed"></span>';
  $('#speedBar').querySelectorAll('button').forEach(b => b.onclick = () => { R.target = +b.dataset.s; R.slowUntil = 0; $('#speedBar').querySelectorAll('button').forEach(x => x.classList.toggle('sel', x === b)); });
  const pl = R.cars.filter(c => c.player).sort((a, b) => a.pIdx - b.pIdx);
  const cams = [['top', '俯瞰'], ['heli', 'ヘリ'], ['tv', '中継'], ['chase', '1台追尾']];
  const foc = [['p0', pl[0].d.code], ['p1', pl[1].d.code], ['leader', 'トップ']];
  $('#camBar').innerHTML = cams.map(([k, l]) => `<button data-cam="${k}" class="${k === (prefs.cam || 'chase') ? 'sel' : ''}">${l}</button>`).join('') + '<span class="sep"></span>' +
    foc.map(([k, l]) => `<button data-foc="${k}" class="${k === 'p0' ? 'sel' : ''}">${l}</button>`).join('');
  $('#camBar').querySelectorAll('[data-cam]').forEach(b => b.onclick = () => { V3.setMode(b.dataset.cam); prefs.cam = b.dataset.cam; savePrefs(); $('#camBar').querySelectorAll('[data-cam]').forEach(x => x.classList.toggle('sel', x === b)); });
  $('#camBar').querySelectorAll('[data-foc]').forEach(b => b.onclick = () => setFocus(b.dataset.foc));
  $('#tower').onclick = e => { const row = e.target.closest('.trow'); if (row && R.is3d) setFocus('code:' + row.dataset.code); };
  $('#btnLog').onclick = () => $('#race').classList.toggle('showlog');
  $('#btnPause').onclick = () => { R.paused = !R.paused; $('#btnPause').textContent = R.paused ? '▶' : '⏸'; };
  $('#log').innerHTML = '';
  const cards = R.cars.filter(c => c.player).sort((a, b) => a.pIdx - b.pIdx);
  $('#carCards').innerHTML = cards.map(c => `<div class="card" id="card${c.pIdx}" style="border-color:${c.team.color}">
    <div class="hd"><div class="nm">#${c.d.num} ${c.d.name}<small>${c.d.quirk}</small></div><div class="pos">P-</div></div>
    <div class="stats">
      <div>タイヤ<b class="ty"></b></div><div>摩耗<b class="wr"></b><div class="bar"><i class="wrb"></i></div></div>
      <div>ERS<b class="en"></b><div class="bar"><i class="enb" style="background:#00d2ff"></i></div></div><div>前車差<b class="ga"></b></div>
      <div>前周<b class="ll"></b></div><div>ベスト<b class="bl"></b></div><div>ストップ<b class="st"></b></div><div>モード<b class="ov"></b></div>
    </div>
    <div class="ctl"><span class="lbl">ドライビング指示</span>
      <button class="modebtn" data-m="save">セーブ</button><button class="modebtn" data-m="std">標準</button><button class="modebtn" data-m="push">攻め</button></div>
    <div class="ctl"><span class="lbl">次のタイヤ</span>${['S', 'M', 'H', 'I', 'W'].map(k => tyreBtn(k, c.nextTyre === k)).join('')}</div>
    <div class="ctl"><button class="boxbtn">BOX</button></div>
    <canvas class="pitcanvas" width="400" height="70"></canvas>
    <div class="status"></div></div>`).join('');
  cards.forEach(c => {
    const el = $('#card' + c.pIdx);
    el.querySelectorAll('.modebtn').forEach(b => b.onclick = () => { c.mode = b.dataset.m; });
    el.querySelectorAll('.tbtn').forEach(b => b.onclick = () => { c.nextTyre = b.dataset.k; if (c.box) c.box = c.nextTyre; el.querySelectorAll('.tbtn').forEach(x => x.classList.toggle('sel', x === b)); });
    el.querySelector('.boxbtn').onclick = () => {
      if (c.out || c.finished) return;
      if (c.box) { c.box = null; addLog(`<b>${c.d.code}</b> ボックス取り消し`); }
      else { c.box = c.nextTyre; addLog(`📣 <b>${c.d.code}</b> にボックス指示（${COMPOUNDS[c.box].jp}）`); c.radioCD = -99; radio(c, pick(RADIO.boxConfirm), true); }
    };
  });
  resizeCanvas();
}
function setFocus(f) {
  if (!R.is3d) return;
  V3.setFocus(f); R.focus = f;
  $('#camBar').querySelectorAll('[data-foc]').forEach(x => x.classList.toggle('sel', x.dataset.foc === f));
}
function resizeCanvas() {
  const cv = $('#trackCanvas'); const r = cv.getBoundingClientRect(); const dpr = Math.min(2, window.devicePixelRatio || 1);
  cv.width = Math.round(r.width * dpr); cv.height = Math.round((R && R.is3d ? r.width : r.width * 0.75) * dpr);
  if (R) R._mmKey = null;
}
window.addEventListener('resize', () => { if (R && !R.finished) { resizeCanvas(); if (R.is3d) V3.resize(); } });

let uiTick = 0;
function updateUI() {
  const c = R.c; const ord = order(); const leader = ord[0];
  $('#lapInfo').textContent = `LAP ${Math.min(c.laps, R.leaderLap + 1)}/${c.laps}`;
  const f = $('#flagInfo');
  if (R.checkered && !R.rp) { f.className = 'flag chk'; f.textContent = 'CHEQUERED'; }
  else if (R.sc) { f.className = 'flag ' + R.sc.type.toLowerCase(); f.textContent = R.sc.type; }
  else if (R.yellow > 0) { f.className = 'flag yel'; f.textContent = 'YELLOW'; }
  else { f.className = 'flag green'; f.textContent = 'GREEN'; }
  const wicon = R.rainNow > 0.6 ? '⛈️' : R.rainNow > 0.25 ? '🌧️' : R.rainNow > 0.03 ? '🌦️' : '☀️', wlabel = R.rainNow > 0.6 ? '強い雨' : R.rainNow > 0.25 ? '雨' : R.rainNow > 0.03 ? '小雨' : '晴れ';
  const road = R.wet < 0.05 ? 'ドライ' : R.wet < 0.13 ? 'ダンプ' : R.wet < 0.55 ? 'ウェット' : 'ヘビーウェット';
  $('#weatherInfo').innerHTML = `<span class="wxi">${wicon}</span><span class="wxt"><b>${wlabel}</b><br>路面 ${road}（${Math.round(R.wet * 100)}%）</span>`;
  $('#curSpeed').textContent = `実行 ${effectiveSpeed()}x`;
  if (uiTick++ % 6) return; // 以下は重いので間引き

  const refSp = R.L / c.baseLap;
  // 小さい画面では、上位5台と自分の2台の前後だけ表示（3D画面を隠さない）
  const compactTower = innerWidth < 900, showIdx = new Set([0, 1, 2, 3, 4]);
  ord.forEach((c, i) => { if (c.player) { showIdx.add(i - 1); showIdx.add(i); showIdx.add(i + 1); } });
  let lastShown = -1;
  $('#tower').innerHTML = ord.map((car, i) => {
    if (compactTower && !showIdx.has(i)) return '';
    const sep = compactTower && lastShown >= 0 && i - lastShown > 1 ? '<div class="tsep">⋮</div>' : ''; lastShown = i;
    return sep + (() => {
    let g;
    if (car.out) g = 'DNF';
    else if (car.finished && R.finished && car.dsq) g = 'DSQ';
    else if (i === 0) g = car.finished ? 'WIN' : 'LEADER';
    else {
      const dl = leader.dist - car.dist;
      if (car.finished) g = '+' + fmtGap(car.finishTime - leader.finishTime);
      else if (dl >= R.L && !leader.finished) g = `+${Math.floor(dl / R.L)}L`;
      else g = '+' + fmtGap(dl / refSp);
    }
    if (car.pitTimer > 0) g = 'PIT';
    const t = COMPOUNDS[car.tyre];
    return `<div class="trow ${car.player ? 'me' : ''} ${car.out ? 'out' : ''} ${R.focus === 'code:' + car.d.code ? 'focus' : ''}" data-code="${car.d.code}"><span class="p">${i + 1}</span><span class="c" style="background:${car.team.color}"></span>
      <span class="cd">${car.d.code}</span><span class="g">${g}</span><span class="tdot" style="border-color:${t.color};color:${t.color}">${car.age}</span></div>`;
  })();
  }).join('');

  R.cars.filter(x => x.player).forEach(car => {
    const el = $('#card' + car.pIdx); if (!el) return;
    const pos = ord.indexOf(car) + 1;
    el.querySelector('.pos').textContent = car.out ? 'DNF' : 'P' + pos;
    const t = COMPOUNDS[car.tyre];
    el.querySelector('.ty').innerHTML = `<span style="color:${t.color}">${t.jp}</span> ${car.age}周`;
    el.querySelector('.wr').textContent = Math.round(car.wear) + '%';
    const wb = el.querySelector('.wrb'); wb.style.width = car.wear + '%'; wb.style.background = car.wear > 75 ? '#e10600' : car.wear > 50 ? '#ffd400' : '#2fd34a';
    el.querySelector('.en').textContent = Math.round(car.energy) + '%';
    el.querySelector('.enb').style.width = car.energy + '%';
    el.querySelector('.ga').textContent = car.gapAhead < 50 && pos > 1 ? car.gapAhead.toFixed(1) + 's' : '-';
    el.querySelector('.ll').textContent = isFinite(car.lastLap) ? fmtT(car.lastLap) : '-';
    el.querySelector('.bl').textContent = isFinite(car.bestLap) ? fmtT(car.bestLap) : '-';
    el.querySelector('.st').textContent = car.stops;
    el.querySelector('.ov').innerHTML = car.ovMode ? '<span style="color:#00d2ff">OVERTAKE</span>' : car.aero > 0.5 ? '<span style="color:#3ddc84">STRAIGHT</span>' : { save: 'SAVE', std: 'STD', push: 'PUSH' }[car.mode];
    el.querySelectorAll('.modebtn').forEach(b => b.classList.toggle('sel', b.dataset.m === car.mode));
    const bb = el.querySelector('.boxbtn');
    bb.classList.toggle('on', !!car.box);
    bb.textContent = car.pitTimer > 0 ? 'IN PIT…' : car.box ? `BOX指示中 ${COMPOUNDS[car.box].jp}（取消）` : `BOX → ${COMPOUNDS[car.nextTyre].jp}`;
    const mm = tyreMismatch(car);
    let st = '';
    if (car.out) st = `リタイア：${car.reason}`;
    else if (car.finished) st = '🏁 フィニッシュ';
    else if (mm) st = '⚠️ タイヤが路面コンディションに合っていません';
    else if (!R.anyWet && [...car.used].filter(isDry).length < 2) st = 'ℹ️ 2種類のドライコンパウンド使用義務 未消化';
    if (car.bat) st = car.bat.mode === 'pass' ? '⚔️ オーバーテイク中（並走）' : car.bat.mode === 'abort' ? '↩️ 仕掛け失敗、引く' : `⚔️ ${car.bat.side > 0 ? '右' : '左'}インサイドへライン変更、仕掛け中`;
    else if (car.def && R.time < car.def.until) st = '🛡️ ディフェンス中（インサイドを閉める）';
    else if (car.ovMode) st = '🔵 オーバーテイクモード作動中（追加デプロイ）';
    else if (car.armed) st = '🔵 オーバーテイクモード待機（次のゾーンで使用）';
    else if (car.aero > 0.5) st = '🟢 ストレートモード（ウイングが開いて直線で速い）';
    else if (car.tow > 0.008) st = '💨 スリップストリームで接近中';
    if (car.damage) st += ' 🔧ダメージあり';
    el.querySelector('.status').textContent = st;
  });
}
const fmtGap = s => s >= 60 ? fmtT(s) : s.toFixed(1);

// ピット作業アニメーション（クルー配置）
function drawPitAnim(car) {
  const el = $('#card' + car.pIdx); if (!el) return;
  const cv = el.querySelector('.pitcanvas');
  if (car.pitTimer <= 0) { cv.style.display = 'none'; return; }
  cv.style.display = 'block';
  const ctx = cv.getContext('2d'), w = cv.width, h = cv.height;
  const elapsed = car.pitTotal - car.pitTimer;
  const laneT = (car.pitTotal - car.pitStationary) / 2;
  ctx.fillStyle = '#2a2a2a'; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = car.team.color; ctx.fillRect(0, 0, w, 6);
  ctx.fillStyle = '#ddd'; ctx.font = 'bold 11px sans-serif'; ctx.fillText('PIT LANE 80km/h', 6, 20);
  let carX, phase;
  if (elapsed < laneT) { carX = (elapsed / laneT) * (w / 2); phase = 0; }
  else if (elapsed < laneT + car.pitStationary) { carX = w / 2; phase = (elapsed - laneT) / car.pitStationary; }
  else { carX = w / 2 + ((elapsed - laneT - car.pitStationary) / laneT) * (w / 2); phase = 2; }
  // ボックス枠
  ctx.strokeStyle = '#fff'; ctx.strokeRect(w / 2 - 34, 22, 68, 40);
  // クルー（タイヤガン×4, ジャッキ×2, その他）
  const crew = [[-26, 22], [26, 22], [-26, 62], [26, 62], [-44, 42], [44, 42], [-30, 12], [30, 12]];
  const near = phase > 0 && phase < 1;
  crew.forEach(([dx, dy], i) => {
    const off = near ? 0 : 10;
    ctx.fillStyle = i < 4 ? car.team.color : '#bbb';
    ctx.beginPath(); ctx.arc(w / 2 + dx * (1 + off / 30), dy + (dy < 42 ? -off / 3 : off / 3), 5, 0, 7); ctx.fill();
  });
  // 車
  ctx.save(); ctx.translate(carX, 42);
  ctx.fillStyle = car.team.color; ctx.fillRect(-22, -6, 44, 12); ctx.fillRect(-26, -10, 6, 20); ctx.fillRect(18, -9, 6, 18);
  const tc = phase === 1 || phase === 2 ? COMPOUNDS[car.newTyre].color : COMPOUNDS[car.tyre].color;
  ctx.fillStyle = '#111'; [[-14, -10], [10, -10], [-14, 10], [10, 10]].forEach(([x, y]) => { ctx.fillRect(x - 5, y - 4, 10, 8); ctx.strokeStyle = near && phase > 0.45 ? COMPOUNDS[car.newTyre].color : tc; ctx.strokeRect(x - 5, y - 4, 10, 8); });
  ctx.restore();
  ctx.fillStyle = '#fff'; ctx.font = 'bold 13px sans-serif';
  ctx.fillText(near ? `${(phase * car.pitStationary).toFixed(1)}s` : '', w / 2 + 40, 20);
}

function drawRace() {
  const ord = order();
  if (R.is3d) V3.render(R, ord, $('#labels'));
  const cv = $('#trackCanvas'); const ctx = cv.getContext('2d'); const w = cv.width, h = cv.height;
  const c = R.c;
  const key = `${w}x${h}:${Math.round(R.wet * 10)}`;
  if (R._mmKey !== key) {
    R._mmKey = key; R._mm = document.createElement('canvas'); R._mm.width = w; R._mm.height = h;
    R._mmGeo = drawTrack(R._mm.getContext('2d'), w, h, c, R.track, { wet: R.wet, mini: R.is3d });
    { // アクティベーションゾーン（緑）と検出ポイント（青）を地図に表示
      const mc = R._mm.getContext('2d'), { sx, sy, tw } = R._mmGeo;
      R.prof.zones.forEach(z => {
        mc.beginPath(); const n = 40; let a1 = z.a1; if (a1 < z.a0) a1 += R.prof.K;
        for (let k = 0; k <= n; k++) { const q = R.track.at((z.a0 + (a1 - z.a0) * k / n) / R.prof.K); k ? mc.lineTo(sx(q[0]), sy(q[1])) : mc.moveTo(sx(q[0]), sy(q[1])); }
        mc.strokeStyle = '#2fd34a'; mc.lineWidth = Math.max(2, tw * 0.5); mc.lineCap = 'round'; mc.stroke();
        const d = R.track.at(z.det / R.prof.K); mc.beginPath(); mc.arc(sx(d[0]), sy(d[1]), Math.max(3, tw * 0.55), 0, 7); mc.fillStyle = '#2a7fff'; mc.fill();
      });
    }
  }
  ctx.drawImage(R._mm, 0, 0);
  const { sx, sy, tw } = R._mmGeo;
  // 車
  [...ord].reverse().forEach((car, ri) => {
    if (car.out) return;
    let frac = (car.dist / R.L);
    let [x, y, a] = R.track.at(frac);
    let px = sx(x), py = sy(y);
    if (car.pitTimer > 0) { const pf = (car.pitTotal - car.pitTimer) / car.pitTotal; [x, y, a] = R.track.at(-0.035 + pf * 0.07); px = sx(x) + Math.sin(a) * tw * 1.4; py = sy(y) - Math.cos(a) * tw * 1.4; }
    const r = car.player ? tw * 0.75 : tw * 0.55;
    ctx.beginPath(); ctx.arc(px, py, r, 0, 7); ctx.fillStyle = car.team.color; ctx.fill();
    ctx.lineWidth = car.player ? 3 : 1.5; ctx.strokeStyle = car.player ? '#fff' : car.team.color2; ctx.stroke();
    if (car.ovMode) { ctx.beginPath(); ctx.arc(px, py, r + 3, 0, 7); ctx.strokeStyle = '#00d2ff'; ctx.lineWidth = 2; ctx.stroke(); }
    if (car.player || ord.indexOf(car) < 3) {
      ctx.font = `bold ${Math.round(tw * 0.9)}px sans-serif`; ctx.fillStyle = '#fff'; ctx.strokeStyle = '#000'; ctx.lineWidth = 3;
      const label = `${ord.indexOf(car) + 1} ${car.d.code}`;
      ctx.strokeText(label, px + r + 3, py - r); ctx.fillText(label, px + r + 3, py - r);
    }
  });
  // セーフティカー
  if (R.sc && R.sc.type === 'SC') {
    const lead = ord.find(c => !c.out && !c.finished);
    if (lead) { const [x, y] = R.track.at(lead.dist / R.L + 0.012); ctx.beginPath(); ctx.arc(sx(x), sy(y), tw * 0.6, 0, 7); ctx.fillStyle = '#ffd400'; ctx.fill(); ctx.fillStyle = '#000'; ctx.font = `bold ${Math.round(tw * 0.6)}px sans-serif`; ctx.fillText('SC', sx(x) - tw * 0.4, sy(y) + tw * 0.2); }
  }
  if (R.sc && R.sc.type === 'VSC') { ctx.fillStyle = 'rgba(255,200,0,.12)'; ctx.fillRect(0, 0, w, h); }
  // 雨
  if (R.rainNow > 0.02 && !R.is3d) {
    ctx.strokeStyle = `rgba(180,200,255,${0.25 + R.rainNow * 0.4})`; ctx.lineWidth = 1;
    const n = Math.round(R.rainNow * 260); const t = performance.now() / 4;
    ctx.beginPath();
    for (let i = 0; i < n; i++) { const x = (i * 97.13 + t * 0.6) % w, y = (i * 53.7 + t * 2.2) % h; ctx.moveTo(x, y); ctx.lineTo(x - 3, y + 12); }
    ctx.stroke();
    ctx.fillStyle = `rgba(30,40,60,${R.rainNow * 0.25})`; ctx.fillRect(0, 0, w, h);
  }
  R.cars.filter(c => c.player).forEach(drawPitAnim);
}


// =============================================================
//  リプレイ集（ハイライト）
//  レース中に0.4秒ごとの状態を記録し、見どころ（クラッシュ・接触・オーバーテイク・ロックアップ・
//  SC・スタート・フィニッシュ）を点数で選んで、前後数秒ずつ3Dで再生する
// =============================================================
const TYRE_IDX = ['S', 'M', 'H', 'I', 'W'], SNAP_N = 11;
function snapshot() {
  R._lastSnap = R.time;
  const n = R.cars.length, a = new Float32Array(5 + n * SNAP_N);
  a[0] = R.time; a[1] = R.wet; a[2] = R.rainNow; a[3] = R.sc ? (R.sc.type === 'SC' ? 2 : 1) : 0; a[4] = R.leaderLap;
  R.cars.forEach((c, i) => {
    const o = 5 + i * SNAP_N;
    a[o] = c.dist; a[o + 1] = c.lat || 0; a[o + 2] = c.latV || 0; a[o + 3] = c.pitTimer > 0 ? c.pitTimer : 0; a[o + 4] = c.pitTotal || 0; a[o + 5] = c.pitStationary || 0;
    a[o + 6] = c.out ? 1 : 0; a[o + 7] = TYRE_IDX.indexOf(c.tyre); a[o + 8] = TYRE_IDX.indexOf(c.newTyre || c.tyre); a[o + 9] = c.aero || 0;
    a[o + 10] = c.lock && R.time < c.lock.until ? (c.lock.wide ? 2 : 1) : 0;
  });
  R.snaps.push(a);
}
function buildHighlights() {
  const pool = R.events.filter(e => e.score > 0), chosen = [], typeCount = {};
  while (chosen.length < 10) {
    let best = null, bs = -1;
    for (const e of pool) {
      if (chosen.includes(e) || !chosen.every(c => Math.abs(c.t - e.t) >= 22)) continue;
      const sc = e.score - (typeCount[e.type] || 0) * 1.5; // 同じ種類ばかりにならないよう点数を下げる
      if (sc > bs) { bs = sc; best = e; }
    }
    if (!best || bs < 1) break;
    chosen.push(best); typeCount[best.type] = (typeCount[best.type] || 0) + 1;
  }
  chosen.sort((a, b) => a.t - b.t);
  return chosen.map(e => ({ ...e, start: Math.max(0.4, e.t - 6), end: Math.min(R.time, e.t + 7) }));
}
function applySnap(t) {
  const sn = R.snaps; let lo = 0, hi = sn.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (sn[m][0] <= t) lo = m; else hi = m; }
  const a = sn[lo], b = sn[Math.min(sn.length - 1, lo + 1)], u = b[0] > a[0] ? clamp((t - a[0]) / (b[0] - a[0]), 0, 1) : 0;
  R.time = t; R.wet = a[1] + (b[1] - a[1]) * u; R.rainNow = a[2]; R.sc = a[3] ? { type: a[3] === 2 ? 'SC' : 'VSC', until: 0 } : null; R.leaderLap = a[4];
  R.cars.forEach((c, i) => {
    const o = 5 + i * SNAP_N, f = k => a[o + k] + (b[o + k] - a[o + k]) * u;
    c.dist = f(0); c.lat = f(1); c.latV = f(2); c.pitTimer = a[o + 3]; c.pitTotal = a[o + 4]; c.pitStationary = a[o + 5];
    c.out = a[o + 6] === 1; c.finished = false; c.tyre = TYRE_IDX[a[o + 7]] || c.tyre; c.newTyre = TYRE_IDX[a[o + 8]] || c.tyre; c.aero = f(9);
    c.lock = a[o + 10] ? { until: 1e12, wide: a[o + 10] === 2 } : null; c.age = c.age || 0;
  });
}
function startReplay() {
  const clips = buildHighlights(); if (!clips.length) return;
  R.rp = { clips, i: 0, speed: 1, paused: false, t: 0, active: true, last: performance.now() };
  showScreen('race'); $('#race').classList.add('replaying');
  R.cars.forEach(c => { c.bat = null; c.def = null; c.armed = false; });
  renderReplayBar(); V3.resize(); resizeCanvas(); R._mmKey = null;
  setReplayClip(0);
  requestAnimationFrame(replayLoop);
}
function setReplayClip(i) {
  const rp = R.rp, c = rp.clips[i]; rp.i = i; rp.t = c.start; rp.paused = false; rp.endAt = null;
  const code = c.codes && c.codes[0]; V3.setMode('tv'); setFocus(code ? 'code:' + code : 'leader');
  document.querySelectorAll('#camBar [data-cam]').forEach(x => x.classList.toggle('sel', x.dataset.cam === 'tv'));
  $('#replayTitle').innerHTML = `<small>ハイライト ${i + 1}/${rp.clips.length}　L${c.lap}</small><b>${c.title}</b>`;
  document.querySelectorAll('#replayBar .clips button').forEach((b, k) => b.classList.toggle('sel', k === i));
  $('#btnRpPause').textContent = '⏸';
}
function renderReplayBar() {
  const rp = R.rp;
  $('#replayBar').innerHTML = `<div class="rtitle" id="replayTitle"></div>
    <div class="rctl"><button id="btnRpPrev">⏮</button><button id="btnRpPause">⏸</button><button id="btnRpNext">⏭</button>
    <button data-rs="0.5">0.5x</button><button data-rs="1" class="sel">1x</button><button data-rs="2">2x</button><button id="btnRpClose" class="close">✕ 閉じる</button></div>
    <div class="clips">${rp.clips.map((c, k) => `<button data-k="${k}">${k + 1}. ${c.type === 'crash' ? '💥' : c.type === 'collision' ? '💢' : c.type === 'pass' ? '⚔️' : c.type === 'lockup' ? '🌫️' : c.type === 'sc' ? '🚨' : c.type === 'start' ? '🚦' : c.type === 'finish' ? '🏁' : '⚙️'}</button>`).join('')}</div>`;
  const go = i => (rp.reel ? setReelClip : setReplayClip)(i);
  $('#btnRpPrev').onclick = () => go(Math.max(0, rp.i - 1));
  $('#btnRpNext').onclick = () => go(Math.min(rp.clips.length - 1, rp.i + 1));
  $('#btnRpPause').onclick = () => { rp.paused = !rp.paused; $('#btnRpPause').textContent = rp.paused ? '▶' : '⏸'; };
  $('#replayBar').querySelectorAll('[data-rs]').forEach(b => b.onclick = () => { rp.speed = +b.dataset.rs; $('#replayBar').querySelectorAll('[data-rs]').forEach(x => x.classList.toggle('sel', x === b)); });
  $('#replayBar').querySelectorAll('.clips button').forEach(b => b.onclick = () => go(+b.dataset.k));
  $('#btnRpClose').onclick = stopReplay;
}
function stopReplay() {
  if (!R.rp) return; const wasReel = R.rp.reel ? (R.rp.from === 'history' ? 'history' : 'finale') : false; R.rp.active = false; R.rp = null;
  $('#race').classList.remove('replaying');
  if (wasReel) { if (wasReel === 'history') { openHistory(); } else { startFinale(); finaleEnd(); } return; }   // 見終えたら、元の画面（レース記録／結果発表の最後）へ戻る
  showScreen('podium');
  if (window.THREE && R._top) { try { V3.podium($('#podiumCanvas'), R._top, R.c); } catch (e) { podiumAnim(R._top); } }
}
function replayLoop(now) {
  const rp = R && R.rp; if (!rp || !rp.active) return;
  const dt = Math.min(0.1, (now - rp.last) / 1000); rp.last = now;
  if (rp.loading) { requestAnimationFrame(replayLoop); return; }
  if (rp.endAt && now >= rp.endAt) { stopReplay(); return; }
  const c = rp.clips[rp.i];
  if (!rp.paused) { rp.t += dt * rp.speed; if (rp.t > c.end) { if (rp.i < rp.clips.length - 1) (rp.reel ? setReelClip : setReplayClip)(rp.i + 1); else { rp.t = c.end; rp.paused = true; $('#btnRpPause').textContent = '▶'; if (!rp.endAt) { rp.endAt = performance.now() + 3000; $('#replayTitle').insertAdjacentHTML('beforeend', '<small style="color:#ffd75a">▶ これで最後のシーンです。まもなく元の画面に戻ります</small>'); } } } }
  applySnap(rp.t); drawRace(); updateUI();
  requestAnimationFrame(replayLoop);
}

// =============================================================
//  表彰式
// =============================================================
function showPodium(res, classified) {
  showScreen('podium');
  const top = classified.slice(0, 3);
  const meCodes = R.cars.filter(c => c.player).map(c => c.d.code);
  const nc = R.newClinch || {}, goldBanner = (nc.drv ? `<div class="gold goldbig">👑 ${nc.drv.name} がドライバーズ・ワールドチャンピオンを決めた！</div>` : '') + (nc.con ? `<div class="gold goldbig">👑 ${nc.con.name} がコンストラクターズ・チャンピオンを決めた！</div>` : '');
  $('#resultTable').innerHTML = goldBanner + `<h2 style="margin:6px 0">${R.c.name} 結果　<small style="color:#888">天候: ${R.wx.year}年</small></h2>
    <table><tr><th>POS</th><th>ドライバー</th><th>チーム</th><th>タイム/差</th><th>ストップ</th><th class="num">PTS</th></tr>
    ${res.map(c => {
      const pos = c.out ? 'DNF' : c.dsq ? 'DSQ' : c.pos;
      const gap = c.out ? c.reason : c.dsq ? 'コンパウンド義務違反' : c.pos === 1 ? fmtT(c.finishTime) : (c.lap < R.c.laps ? `+${R.c.laps - c.lap}L` : '+' + (c.finishTime - classified[0].finishTime).toFixed(3));
      return `<tr class="${meCodes.includes(c.d.code) ? 'me' : ''}"><td>${pos}</td><td>${c.d.name}</td><td><span style="color:${c.team.color}">■</span> ${c.team.name}</td><td>${gap}</td><td>${c.stops}</td><td class="num">${c.pts || 0}</td></tr>`;
    }).join('')}</table>`;
  const seasonOver = roundIdx >= CIRCUITS.length;
  $('#btnNext').textContent = seasonOver ? '🏆 シーズン結果発表へ' : '次のグランプリへ ▶';
  $('#btnNext').onclick = () => { if (roundIdx >= CIRCUITS.length) startFinale(); else { showScreen('setup'); renderSetup(); } };
  $('#btnToStandings').onclick = openStandings;
  saveSeasonClips();
  $('#btnReplay').onclick = startReplay;
  $('#btnReplay').style.display = R.is3d && R.snaps.length > 10 ? '' : 'none';
  let ok3d = false;
  R._top = top;
  if (window.THREE) { try { V3.podium($('#podiumCanvas'), top, R.c); ok3d = true; } catch (e) { console.warn(e); } }
  if (!ok3d) podiumAnim(top);
}
function podiumAnim(top) {
  const cv = $('#podiumCanvas');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const resize = () => { cv.width = cv.clientWidth * dpr; cv.height = cv.clientHeight * dpr; };
  resize();
  const parts = [];
  const t0 = performance.now();
  const blocks = [{ i: 1, x: 0.25, hgt: 0.22 }, { i: 0, x: 0.5, hgt: 0.32 }, { i: 2, x: 0.75, hgt: 0.15 }];
  function frame(now) {
    if (!$('#podium').classList.contains('active')) return;
    const t = (now - t0) / 1000, w = cv.width, h = cv.height, ctx = cv.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#0a0f2a'); g.addColorStop(1, '#2a0a12');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    // スポットライト
    for (let k = 0; k < 3; k++) { const x = w * (0.25 + k * 0.25) + Math.sin(t * 0.7 + k) * w * 0.05; const lg = ctx.createRadialGradient(x, h * 0.55, 10, x, h * 0.55, w * 0.25); lg.addColorStop(0, 'rgba(255,255,230,.22)'); lg.addColorStop(1, 'rgba(255,255,230,0)'); ctx.fillStyle = lg; ctx.fillRect(0, 0, w, h); }
    // 観客
    for (let i = 0; i < 120; i++) { ctx.fillStyle = `hsl(${(i * 47) % 360},50%,${30 + (i % 3) * 8}%)`; const x = (i * 37.7) % w; const y = h * 0.82 + ((i * 13) % 30) * dpr + Math.sin(t * 6 + i) * 3 * dpr; ctx.beginPath(); ctx.arc(x, y, 6 * dpr, 0, 7); ctx.fill(); }
    // 表彰台
    ctx.textAlign = 'center';
    blocks.forEach(b => {
      const car = top[b.i]; if (!car) return;
      const rise = clamp((t - 0.3 * (2 - b.i)) / 1.2, 0, 1);
      const bw = w * 0.22, bh = h * b.hgt * rise, bx = w * b.x - bw / 2, by = h * 0.8 - bh;
      ctx.fillStyle = '#e8e8e8'; ctx.fillRect(bx, by, bw, bh);
      ctx.fillStyle = '#111'; ctx.font = `900 ${Math.round(h * 0.07)}px sans-serif`; ctx.fillText(b.i + 1, w * b.x, by + h * 0.08);
      if (rise >= 1) {
        // ドライバー
        const py = by - h * 0.09;
        ctx.fillStyle = car.team.color; ctx.fillRect(w * b.x - h * 0.03, py - h * 0.02, h * 0.06, h * 0.1);
        ctx.beginPath(); ctx.arc(w * b.x, py - h * 0.05, h * 0.035, 0, 7); ctx.fillStyle = '#f0c8a0'; ctx.fill();
        ctx.fillStyle = car.team.color2; ctx.fillRect(w * b.x - h * 0.035, py - h * 0.09, h * 0.07, h * 0.02);
        const arm = Math.sin(t * 4 + b.i) * 0.3;
        ctx.strokeStyle = car.team.color; ctx.lineWidth = h * 0.012;
        ctx.beginPath(); ctx.moveTo(w * b.x - h * 0.03, py); ctx.lineTo(w * b.x - h * 0.06, py - h * (0.07 + arm * 0.05)); ctx.moveTo(w * b.x + h * 0.03, py); ctx.lineTo(w * b.x + h * 0.06, py - h * (0.07 - arm * 0.05)); ctx.stroke();
        // トロフィー
        ctx.fillStyle = '#ffd700'; ctx.fillRect(w * b.x + h * 0.055, py - h * 0.1, h * 0.02, h * 0.04);
        ctx.fillStyle = '#fff'; ctx.font = `800 ${Math.round(h * 0.035)}px sans-serif`;
        ctx.fillText(car.d.name, w * b.x, by + bh * 0.62 + h * 0.03);
        ctx.fillStyle = car.team.color; ctx.font = `600 ${Math.round(h * 0.028)}px sans-serif`;
        ctx.fillText(car.team.name, w * b.x, by + bh * 0.62 + h * 0.07);
        // シャンパン
        if (t > 3.2 && Math.random() < 0.6) for (let k = 0; k < 3; k++) parts.push({ x: w * b.x + h * 0.06, y: py - h * 0.1, vx: rnd(-3, 3) * dpr, vy: rnd(-9, -4) * dpr, life: 1, c: 'rgba(255,240,180,' });
      }
    });
    if (t > 2.5 && Math.random() < 0.9) for (let k = 0; k < 4; k++) parts.push({ x: rnd(0, w), y: -10, vx: rnd(-1, 1) * dpr, vy: rnd(1, 3) * dpr, life: 1.4, c: `hsla(${rnd(0, 360)},90%,60%,`, conf: true });
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i]; p.x += p.vx; p.y += p.vy; p.vy += p.conf ? 0.02 : 0.25 * dpr; p.life -= 0.012;
      if (p.life <= 0 || p.y > h) { parts.splice(i, 1); continue; }
      ctx.fillStyle = p.c + Math.min(1, p.life) + ')';
      if (p.conf) ctx.fillRect(p.x, p.y, 5 * dpr, 3 * dpr); else { ctx.beginPath(); ctx.arc(p.x, p.y, 2.5 * dpr, 0, 7); ctx.fill(); }
    }
    ctx.fillStyle = '#fff'; ctx.font = `900 italic ${Math.round(h * 0.06)}px sans-serif`; ctx.fillText(R.c.name.toUpperCase(), w / 2, h * 0.1);
    ctx.textAlign = 'left';
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

// =============================================================
//  ランキング
// =============================================================
// ---- チャンピオン確定の判定：残りレースで逆転できない点差になったら確定（金表示）----
// 残りレースの最大獲得点：ドライバー 25点 / コンストラクターズ 25+18=43点
function clinchInfo() {
  const remaining = CIRCUITS.length - roundIdx;
  const drv = [...ALL_DRIVERS].sort((a, b) => (champ[b.code] || 0) - (champ[a.code] || 0));
  const tm = TEAMS.map(t => ({ t, p: t.drivers.reduce((s, d) => s + (champ[d.code] || 0), 0) })).sort((a, b) => b.p - a.p);
  const dLead = champ[drv[0].code] || 0, dSec = champ[drv[1].code] || 0, tLead = tm[0].p, tSec = tm[1].p;
  return { remaining, drv: drv[0], con: tm[0].t, drvClinched: roundIdx > 0 && dLead - dSec > remaining * 25, conClinched: roundIdx > 0 && tLead - tSec > remaining * 43, dLead, tLead };
}
function renderClinchBar() {
  const ci = clinchInfo(), bar = $('#clinchBar'); let h = '';
  if (ci.drvClinched) h += `<div class="gold">👑 ドライバーズ・ワールドチャンピオン確定　<b>${ci.drv.name}</b>（${ci.drv.team.name}）</div>`;
  if (ci.conClinched) h += `<div class="gold">👑 コンストラクターズ・チャンピオン確定　<b>${ci.con.name}</b></div>`;
  bar.innerHTML = h;
}

function openStandings() {
  $('#standingsModal').classList.remove('hidden');
  renderStandings('drv');
}
function renderStandings(tab) {
  document.querySelectorAll('.tabs [data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  const me = setup.team, ci = clinchInfo();
  const note = (on, txt) => on ? `<div class="gold goldnote">👑 ${txt}</div>` : '';
  if (tab === 'drv') {
    const rows = [...ALL_DRIVERS].sort((a, b) => (champ[b.code] || 0) - (champ[a.code] || 0));
    $('#standingsBody').innerHTML = note(ci.drvClinched, `ワールドチャンピオン確定：${rows[0].name}`) + `<table><tr><th>#</th><th>ドライバー</th><th>チーム</th><th class="num">PTS</th></tr>${rows.map((d, i) => `<tr class="${d.team === me ? 'me' : ''} ${i === 0 && ci.drvClinched ? 'goldrow' : ''}"><td>${i === 0 && ci.drvClinched ? '👑' : i + 1}</td><td>${d.name}</td><td><span style="color:${d.team.color}">■</span> ${d.team.name}</td><td class="num">${champ[d.code] || 0}</td></tr>`).join('')}</table>`;
  } else {
    const rows = TEAMS.map(t => ({ t, p: t.drivers.reduce((s, d) => s + (champ[d.code] || 0), 0) })).sort((a, b) => b.p - a.p);
    $('#standingsBody').innerHTML = note(ci.conClinched, `コンストラクターズ・チャンピオン確定：${rows[0].t.name}`) + `<table><tr><th>#</th><th>チーム</th><th class="num">PTS</th></tr>${rows.map((r, i) => `<tr class="${r.t === me ? 'me' : ''} ${i === 0 && ci.conClinched ? 'goldrow' : ''}"><td>${i === 0 && ci.conClinched ? '👑' : i + 1}</td><td><span style="color:${r.t.color}">■</span> ${r.t.name}</td><td class="num">${r.p}</td></tr>`).join('')}</table>`;
  }
}
document.querySelectorAll('.tabs [data-tab]').forEach(b => b.onclick = () => renderStandings(b.dataset.tab));
$('#closeStandings').onclick = () => $('#standingsModal').classList.add('hidden');
$('#btnStandings').onclick = openStandings;
$('#btnReset').onclick = () => { const b = $('#btnReset'); if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = 'もう一度タップでリセット'; setTimeout(() => { delete b.dataset.armed; b.textContent = 'シーズンをリセット'; }, 3000); return; } delete b.dataset.armed; b.textContent = 'シーズンをリセット'; { champ = zeroPoints(); roundIdx = 0; seasonLog = []; clinched = { drv: null, con: null }; store.set('season26', seasonLog); store.set('clinch26', clinched); if (typeof clearSeasonClips === 'function') clearSeasonClips(); store.set('champ26b', champ); store.set('round', 0); computePace(); setup.circuit = CIRCUITS[0]; renderSetup(); } };
$('#btnStart').onclick = startRace;
$('#btnFinSkip').onclick = () => { if (FIN) finaleEnd(); };
$('#btnFinSound').onclick = () => { finMuted = !finMuted; $('#btnFinSound').textContent = finMuted ? '🔇' : '🔊'; };
$('#btnFinReel').onclick = startSeasonReel;
$('#btnFinAgain').onclick = () => { startFinale(); };
$('#btnFinNew').onclick = () => { const b = $('#btnFinNew'); if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = 'もう一度タップで新シーズン開始'; setTimeout(() => { delete b.dataset.armed; b.textContent = '🏁 新しいシーズンを始める'; }, 3000); return; } delete b.dataset.armed; b.textContent = '🏁 新しいシーズンを始める'; finaleStop(); champ = zeroPoints(); roundIdx = 0; seasonLog = []; clinched = { drv: null, con: null }; store.set('season26', seasonLog); store.set('clinch26', clinched); store.set('champ26b', champ); store.set('round', 0); clearSeasonClips(); computePace(); window._reelKey = null; showScreen('setup'); renderSetup(); };


// =============================================================
//  シーズンのハイライト保存（全レースの名場面 → 最後に10個選んで再生）
// =============================================================
const hlMem = [];
function idb() { return new Promise((res, rej) => { try { const rq = indexedDB.open('pw26hl', 1); rq.onupgradeneeded = () => rq.result.createObjectStore('clips', { keyPath: 'key' }); rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); } catch (e) { rej(e); } }); }
async function putClips(recs) { try { const db = await idb(); const tx = db.transaction('clips', 'readwrite'); recs.forEach(r => tx.objectStore('clips').put(r)); } catch (e) {} }
async function getAllClips() { try { const db = await idb(); return await new Promise(res => { const rq = db.transaction('clips').objectStore('clips').getAll(); rq.onsuccess = () => res(rq.result || []); rq.onerror = () => res([]); }); } catch (e) { return []; } }
function clearSeasonClips() { hlMem.length = 0; idb().then(db => db.transaction('clips', 'readwrite').objectStore('clips').clear()).catch(() => {}); }
function saveSeasonClips() {
  if (!R || !R.is3d || !R.snaps || R.snaps.length < 10) return;
  const clips = buildHighlights();   // そのレースの見どころ（最大10シーン、時系列）をすべて保存
  const outs = R.cars.map((c, i) => c.out ? { i, outAt: c.outAt, crashFrac: c.crashFrac, crashSide: c.crashSide, reason: c.reason, crashDesc: c.crashDesc } : null).filter(Boolean);
  const recs = clips.map((c, k) => ({ key: `${roundIdx}-${k}`, round: roundIdx, circuit: R.c.id, team: setup.team.id, wx: R.wx, score: c.score, type: c.type, title: c.title, lap: c.lap, codes: c.codes, start: c.start, end: c.end, outs, snaps: R.snaps.filter(a => a[0] >= c.start - 0.5 && a[0] <= c.end + 0.5) }));
  recs.forEach(r => { const i = hlMem.findIndex(x => x.key === r.key); if (i >= 0) hlMem[i] = r; else hlMem.push(r); });
  putClips(recs);
}
function selectReel(all) {
  const chosen = [], perRace = {}, typeCount = {};
  while (chosen.length < 10) {
    let best = null, bs = -1e9;
    for (const c of all) { if (chosen.includes(c) || (perRace[c.round] || 0) >= 2) continue; const sc = c.score - (typeCount[c.type] || 0) * 1.3 + (c.round === CIRCUITS.length ? 2 : 0) + Math.random() * 0.8; if (sc > bs) { bs = sc; best = c; } }
    if (!best) break; chosen.push(best); perRace[best.round] = (perRace[best.round] || 0) + 1; typeCount[best.type] = (typeCount[best.type] || 0) + 1;
  }
  return chosen.sort((a, b) => a.round - b.round);
}
async function startSeasonReel() {
  const all = hlMem.length ? [...hlMem] : await getAllClips();
  const clips = selectReel(all);
  if (!clips.length || !window.THREE) { $('#finaleMsg').textContent = '保存されたハイライトがありません（3D表示が必要です）'; return; }
  finaleStop();
  const rp = { clips, i: 0, speed: 1, paused: false, t: 0, active: true, last: performance.now(), reel: true, loading: true, label: 'シーズンのハイライト', from: 'finale' };
  showLoading(`シーズンのハイライト 1/${clips.length} を読み込み中…`);
  setTimeout(() => { loadReelClip(rp, 0); hideLoading(); requestAnimationFrame(replayLoop); }, 80);
}
function showLoading(t) { $('#reelLoading').textContent = t; $('#reelLoading').style.display = 'flex'; }
function hideLoading() { $('#reelLoading').style.display = 'none'; }
function loadReelClip(rp, i) {
  const c = rp.clips[i]; rp.i = i; rp.endAt = null;
  const prev = window._reelKey;
  if (!R || prev !== c.round || R.c.id !== c.circuit) {
    setup.circuit = CIRCUITS.find(x => x.id === c.circuit); setup.team = TEAMS.find(t => t.id === c.team) || setup.team; setup.weather = c.wx;
    startRace(); R.finished = true; R.paused = true; window._reelKey = c.round;
  }
  R.rp = rp; $('#race').classList.add('replaying'); showScreen('race'); V3.resize(); resizeCanvas(); R._mmKey = null;
  R.cars.forEach(car => { car.out = false; car.bat = null; car.def = null; car.armed = false; car.finished = false; car._wreck && (car._wreck.grp.visible = false); });
  (c.outs || []).forEach(o => { const car = R.cars[o.i]; if (car) { car.outAt = o.outAt; car.crashFrac = o.crashFrac; car.crashSide = o.crashSide; car.reason = o.reason; car.crashDesc = o.crashDesc; } });
  R.snaps = c.snaps; R.events = []; rp.t = c.start; rp.paused = false; rp.loading = false;
  const code = c.codes && c.codes[0]; V3.setMode('tv'); setFocus(code ? 'code:' + code : 'leader');
  renderReplayBar();
  $('#replayTitle').innerHTML = `<small>${rp.label} ${i + 1}/${rp.clips.length}　第${c.round}戦 ${CIRCUITS.find(x => x.id === c.circuit).name}　L${c.lap}</small><b>${c.title}</b>`;
}
function setReelClip(i) {
  const rp = R.rp; if (!rp) return; rp.loading = true; rp.paused = true;
  showLoading(`${rp.label} ${i + 1}/${rp.clips.length} を読み込み中…`);
  setTimeout(() => { loadReelClip(rp, i); hideLoading(); }, 60);
}

// =============================================================
//  シーズン結果発表（第23戦のあと）：超豪華な結果発表ムービー
// =============================================================
let FIN = null, finAudio = null, finMuted = false;
function finaleData() {
  const drv = [...ALL_DRIVERS].sort((a, b) => (champ[b.code] || 0) - (champ[a.code] || 0));
  const tm = TEAMS.map(t => ({ t, p: t.drivers.reduce((s, d) => s + (champ[d.code] || 0), 0) })).sort((a, b) => b.p - a.p);
  const wins = {}, podiums = {}, logs = seasonLog.filter(l => l && l.results);
  const done = Math.min(CIRCUITS.length, Math.max(roundIdx, logs.length));
  const races = []; for (let i = 0; i < done; i++) {
    const l = seasonLog[i];
    if (!l || !l.results) { races.push({ round: i + 1, name: CIRCUITS[i].name, winner: null, best: null, mineOut: 0 }); continue; }   // 記録がない（古い保存データ）レースは、結果なしで表示
    const w = l.results.find(r => r.pos === 1), team = TEAMS.find(t => t.id === l.team);
    l.results.forEach(r => { if (r.pos === 1) wins[r.code] = (wins[r.code] || 0) + 1; if (r.pos && r.pos <= 3) podiums[r.code] = (podiums[r.code] || 0) + 1; });
    const mine = l.results.filter(r => team && team.drivers.some(d => d.code === r.code));
    const best = mine.filter(r => r.pos).sort((a, b) => a.pos - b.pos)[0];
    races.push({ round: l.round, name: l.name, winner: w ? ALL_DRIVERS.find(d => d.code === w.code) : null, best: best ? best.pos : null, mineOut: mine.filter(r => r.out).length });
  }
  const me = setup.team, mineStats = { pts: 0, wins: 0, podiums: 0, dnf: 0, bestPos: 99, points: 0 };
  logs.forEach(l => { const team = TEAMS.find(t => t.id === l.team); if (!team) return; l.results.filter(r => team.drivers.some(d => d.code === r.code)).forEach(r => { mineStats.pts += r.pts; if (r.pos === 1) mineStats.wins++; if (r.pos && r.pos <= 3) mineStats.podiums++; if (r.out) mineStats.dnf++; if (r.pos && r.pos < mineStats.bestPos) mineStats.bestPos = r.pos; if (r.pts > 0) mineStats.points++; }); });
  const myTeamRank = tm.findIndex(x => x.t === me) + 1, passes = logs.reduce((s, l) => s + (l.passes || 0), 0), lockups = logs.reduce((s, l) => s + (l.lockups || 0), 0), scs = logs.reduce((s, l) => s + (l.scs || 0), 0);
  return { drv, tm, wins, podiums, races, me, mineStats, myTeamRank, passes, lockups, scs };
}
const T_TITLE = 4.5, T_RECAP = 20, T_CON = 14, T_DRV = 22, T_ME = 12;
function startFinale() {
  showScreen('finale'); $('#finaleEnd').classList.add('hidden'); $('#finaleMsg').textContent = '';
  let data; try { data = finaleData(); } catch (e) { console.warn('finaleData failed', e); data = null; }
  if (!data) { $('#finaleEnd').classList.remove('hidden'); $('#finaleMsg').textContent = '結果発表のデータを読み込めませんでした。下のボタンから先へ進めます'; FIN = null; return; }
  FIN = { data, t: 0, last: performance.now(), parts: [], active: true, ended: false, fw: [] };
  const cv = $('#finaleCanvas'), dpr = Math.min(2, window.devicePixelRatio || 1);
  cv.width = Math.floor(cv.clientWidth * dpr); cv.height = Math.floor(cv.clientHeight * dpr); FIN.dpr = dpr;
  finaleSound('start');
  requestAnimationFrame(finaleFrame);
}
function finaleStop() { if (FIN) FIN.active = false; }
function finaleEnd() { if (FIN) FIN.t = T_TITLE + T_RECAP + T_CON + T_DRV + T_ME + 0.1; else $('#finaleEnd').classList.remove('hidden'); }
function finaleSound(kind) {
  if (finMuted) return;
  try {
    finAudio = finAudio || new (window.AudioContext || window.webkitAudioContext)();
    const ac = finAudio, now = ac.currentTime, note = (f, t0, d, vol, type) => { const o = ac.createOscillator(), g = ac.createGain(); o.type = type || 'sawtooth'; o.frequency.value = f; o.connect(g); g.connect(ac.destination); g.gain.setValueAtTime(0.0001, now + t0); g.gain.exponentialRampToValueAtTime(vol, now + t0 + 0.05); g.gain.exponentialRampToValueAtTime(0.0001, now + t0 + d); o.start(now + t0); o.stop(now + t0 + d + 0.05); };
    if (kind === 'start') { [[261.6, 0], [329.6, 0.25], [392, 0.5], [523.3, 0.75]].forEach(([f, t]) => note(f, t, 1.4, 0.06)); [130.8, 196].forEach(f => note(f, 0, 3, 0.05, 'triangle')); }
    else if (kind === 'reveal') { [523.3, 659.3, 784, 1046.5].forEach((f, i) => note(f, i * 0.12, 1.8, 0.07)); [261.6, 392].forEach(f => note(f, 0, 2.4, 0.06, 'triangle')); }
    else if (kind === 'tick') note(880, 0, 0.18, 0.03, 'square');
  } catch (e) {}
}
function rr(x, a, b, c, d, r) { x.beginPath(); x.moveTo(a + r, b); x.arcTo(a + c, b, a + c, b + d, r); x.arcTo(a + c, b + d, a, b + d, r); x.arcTo(a, b + d, a, b, r); x.arcTo(a, b, a + c, b, r); x.closePath(); }
function goldGrad(x, a, b, c, d) { const g = x.createLinearGradient(a, b, c, d); g.addColorStop(0, '#8a5a00'); g.addColorStop(0.3, '#ffd75a'); g.addColorStop(0.5, '#fff6c8'); g.addColorStop(0.7, '#ffd75a'); g.addColorStop(1, '#8a5a00'); return g; }
function goldText(x, txt, cx, cy, size, sweep) { x.save(); x.font = `900 ${size}px "Hiragino Sans","Noto Sans JP",system-ui,sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; const w = x.measureText(txt).width; const g = x.createLinearGradient(cx - w / 2, 0, cx + w / 2, 0); const p = Math.min(1, Math.max(0, ((sweep % 1) + 1) % 1)); g.addColorStop(0, '#9a6a00'); g.addColorStop(Math.max(0, p - 0.15), '#ffd75a'); g.addColorStop(p, '#ffffff'); g.addColorStop(Math.min(1, p + 0.15), '#ffd75a'); g.addColorStop(1, '#9a6a00'); x.shadowColor = 'rgba(255,200,60,.8)'; x.shadowBlur = size * 0.4; x.fillStyle = g; x.fillText(txt, cx, cy); x.restore(); }
function finaleFrame(now) {
  if (!FIN || !FIN.active) return;
  const dt = Math.min(0.1, (now - FIN.last) / 1000); FIN.last = now; FIN.t += dt;
  const cv = $('#finaleCanvas'), x = cv.getContext('2d'), W = cv.width, H = cv.height, d = FIN.data, t = FIN.t, u = Math.min(W, H * 0.62) / 390;
  // 背景：深い群青〜黒に、金色の光の筋
  const bg = x.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#0b0b1c'); bg.addColorStop(0.55, '#150f2a'); bg.addColorStop(1, '#05050c'); x.fillStyle = bg; x.fillRect(0, 0, W, H);
  x.save(); x.globalCompositeOperation = 'lighter'; for (let k = 0; k < 7; k++) { const a = t * 0.12 + k * 0.9, g = x.createLinearGradient(W / 2, H * 0.1, W / 2 + Math.cos(a) * W, H * 0.1 + Math.sin(a) * H); g.addColorStop(0, 'rgba(255,205,90,.10)'); g.addColorStop(1, 'rgba(255,205,90,0)'); x.fillStyle = g; x.beginPath(); x.moveTo(W / 2, H * 0.1); x.lineTo(W / 2 + Math.cos(a - 0.06) * W * 1.5, H * 0.1 + Math.sin(a - 0.06) * H * 1.5); x.lineTo(W / 2 + Math.cos(a + 0.06) * W * 1.5, H * 0.1 + Math.sin(a + 0.06) * H * 1.5); x.fill(); } x.restore();
  // 金の粒子
  if (Math.random() < 0.6) FIN.parts.push({ x: Math.random() * W, y: H + 10, vx: (Math.random() - 0.5) * 20 * u, vy: -(30 + Math.random() * 60) * u, life: 4, s: (1 + Math.random() * 2.5) * u });
  FIN.parts = FIN.parts.filter(p => (p.life -= dt) > 0); x.fillStyle = 'rgba(255,215,110,.7)'; FIN.parts.forEach(p => { p.x += p.vx * dt; p.y += p.vy * dt; x.globalAlpha = Math.min(1, p.life / 2); x.beginPath(); x.arc(p.x, p.y, p.s, 0, 7); x.fill(); }); x.globalAlpha = 1;
  // 花火
  FIN.fw = FIN.fw.filter(f => (f.life -= dt) > 0); FIN.fw.forEach(f => { f.p.forEach(q => { q.x += q.vx * dt; q.y += q.vy * dt; q.vy += 60 * u * dt; x.globalAlpha = Math.max(0, f.life / f.max); x.fillStyle = f.col; x.beginPath(); x.arc(q.x, q.y, 2.4 * u, 0, 7); x.fill(); }); }); x.globalAlpha = 1;
  const burst = (cx, cy, col) => { const p = []; for (let i = 0; i < 46; i++) { const a = Math.random() * 6.28, v = (60 + Math.random() * 120) * u; p.push({ x: cx, y: cy, vx: Math.cos(a) * v, vy: Math.sin(a) * v }); } FIN.fw.push({ p, life: 1.8, max: 1.8, col }); };
  const sec = t < T_TITLE ? 0 : t < T_TITLE + T_RECAP ? 1 : t < T_TITLE + T_RECAP + T_CON ? 2 : t < T_TITLE + T_RECAP + T_CON + T_DRV ? 3 : t < T_TITLE + T_RECAP + T_CON + T_DRV + T_ME ? 4 : 5;
  const st = [0, T_TITLE, T_TITLE + T_RECAP, T_TITLE + T_RECAP + T_CON, T_TITLE + T_RECAP + T_CON + T_DRV, T_TITLE + T_RECAP + T_CON + T_DRV + T_ME][sec], lt = t - st;
  if (FIN.sec !== sec) { FIN.sec = sec; FIN.fired = {}; if (sec >= 2 && sec <= 3) finaleSound('start'); }
  x.textAlign = 'center'; x.textBaseline = 'middle';
  const pad = 16 * u, fs = k => Math.round(k * u);
  if (sec === 0) {
    const a = Math.min(1, lt / 1.2); x.globalAlpha = a;
    goldText(x, '2026', W / 2, H * 0.34, fs(96), lt * 0.4); goldText(x, 'FORMULA 1 SEASON', W / 2, H * 0.46, fs(30), lt * 0.4 + 0.3);
    x.fillStyle = '#fff'; x.font = `700 ${fs(15)}px system-ui,sans-serif`; x.fillText('PIT WALL 26 ・ 全 23 戦の記録', W / 2, H * 0.55); x.globalAlpha = 1;
    if (lt > 0.5 && !FIN.fired.t) { FIN.fired.t = 1; burst(W * 0.3, H * 0.3, '#ffd75a'); burst(W * 0.7, H * 0.28, '#fff0b0'); }
  } else if (sec === 1) {
    goldText(x, 'THE SEASON', W / 2, fs(66), fs(26), t * 0.3); x.fillStyle = '#cfc6a8'; x.font = `700 ${fs(12)}px system-ui,sans-serif`; x.fillText('全23戦の優勝者と、自チームの成績', W / 2, fs(92));
    const row = fs(46), n = d.races.length, total = row * n, y0 = H * 0.18 + (1 - Math.min(1, lt / (T_RECAP - 1.5))) * (H * 0.82), scroll = Math.min(1, lt / (T_RECAP - 1)) * (total + H * 0.2);
    x.save(); x.beginPath(); x.rect(0, H * 0.17, W, H * 0.83); x.clip();
    d.races.forEach((r, i) => { const y = H * 0.95 - scroll + i * row; if (y < H * 0.15 || y > H + row) return; const al = Math.min(1, (y - H * 0.15) / (row * 2), (H - y) / (row * 1.5) + 0.6);
      x.globalAlpha = Math.max(0, Math.min(1, al)); rr(x, pad, y - row * 0.42, W - pad * 2, row * 0.84, fs(8)); x.fillStyle = 'rgba(255,255,255,.07)'; x.fill();
      x.fillStyle = '#ffd75a'; x.font = `900 ${fs(13)}px system-ui,sans-serif`; x.textAlign = 'left'; x.fillText('R' + r.round, pad + fs(10), y);
      x.fillStyle = '#fff'; x.font = `700 ${fs(14)}px "Hiragino Sans","Noto Sans JP",sans-serif`; x.fillText(r.name.replace('グランプリ', ''), pad + fs(46), y - fs(7));
      if (!r.winner) { x.fillStyle = '#9a947f'; x.font = `600 ${fs(12)}px system-ui,sans-serif`; x.fillText('記録なし', pad + fs(56), y + fs(12)); }
      if (r.winner) { x.fillStyle = r.winner.team.color; x.fillRect(pad + fs(46), y + fs(5), fs(4), fs(14)); x.fillStyle = '#e8e2cc'; x.font = `600 ${fs(12)}px system-ui,sans-serif`; x.fillText('優勝 ' + r.winner.name, pad + fs(56), y + fs(12)); }
      x.textAlign = 'right'; x.fillStyle = r.best && r.best <= 3 ? '#ffd75a' : '#bdb7a0'; x.font = `800 ${fs(14)}px system-ui,sans-serif`; x.fillText(r.best ? '自 P' + r.best : '自 DNF', W - pad - fs(10), y); x.textAlign = 'center'; x.globalAlpha = 1; });
    x.restore();
  } else if (sec === 2) {
    goldText(x, 'CONSTRUCTORS', W / 2, fs(66), fs(28), t * 0.3); x.fillStyle = '#cfc6a8'; x.font = `700 ${fs(12)}px system-ui,sans-serif`; x.fillText('コンストラクターズ・チャンピオンシップ', W / 2, fs(94));
    const n = d.tm.length, step = 0.95, maxP = Math.max(1, d.tm[0].p), top = fs(120), rowH = Math.min(fs(46), (H - top - fs(40)) / n);
    for (let k = 0; k < n; k++) { const idx = n - 1 - k, r = d.tm[idx], at = 0.6 + k * step, a = Math.max(0, Math.min(1, (lt - at) / 0.6)); if (a <= 0) continue; const y = top + idx * rowH, win = idx === 0 && lt > 0.6 + (n - 1) * step + 0.4;
      x.globalAlpha = a; const slide = (1 - a) * W * 0.4;
      rr(x, pad - slide, y, W - pad * 2, rowH * 0.84, fs(8)); x.fillStyle = win ? goldGrad(x, pad, y, W - pad, y + rowH) : 'rgba(255,255,255,.08)'; x.fill();
      const bw = (W - pad * 2 - fs(120)) * (r.p / maxP) * a; x.fillStyle = win ? 'rgba(80,50,0,.25)' : r.t.color; x.globalAlpha = a * 0.85; x.fillRect(pad + fs(34) - slide, y + rowH * 0.62, Math.max(2, bw), rowH * 0.12); x.globalAlpha = a;
      x.textAlign = 'left'; x.fillStyle = win ? '#2a1a00' : '#fff'; x.font = `900 ${fs(16)}px system-ui,sans-serif`; x.fillText(win ? '👑' : String(idx + 1), pad + fs(8) - slide, y + rowH * 0.4);
      x.font = `800 ${fs(15)}px system-ui,sans-serif`; x.fillText(r.t.name, pad + fs(36) - slide, y + rowH * 0.34); x.textAlign = 'right'; x.fillText(Math.round(r.p * Math.min(1, (lt - at) / 0.9 + 0.2)) + ' pts', W - pad - fs(10) - slide, y + rowH * 0.34); x.textAlign = 'center'; x.globalAlpha = 1;
      if (idx === 0 && win && !FIN.fired.c) { FIN.fired.c = 1; finaleSound('reveal'); burst(W * 0.25, H * 0.5, '#ffd75a'); burst(W * 0.75, H * 0.45, '#ffffff'); burst(W * 0.5, H * 0.3, '#ffd75a'); } }
  } else if (sec === 3) {
    const n = 10, step = 1.05, top = fs(120), rowH = Math.min(fs(40), (H * 0.62 - top) / n), champAt = 0.6 + n * step + 0.8;
    if (lt < champAt + 0.5) {
      goldText(x, 'DRIVERS', W / 2, fs(66), fs(28), t * 0.3); x.fillStyle = '#cfc6a8'; x.font = `700 ${fs(12)}px system-ui,sans-serif`; x.fillText('ドライバーズ・チャンピオンシップ TOP10', W / 2, fs(94));
      for (let k = 0; k < n; k++) { const idx = n - 1 - k, r = d.drv[idx], at = 0.6 + k * step, a = Math.max(0, Math.min(1, (lt - at) / 0.5)); if (a <= 0) continue; const y = top + idx * rowH; x.globalAlpha = a * (lt > champAt ? Math.max(0, 1 - (lt - champAt) * 2) : 1); const slide = (1 - a) * W * 0.4;
        rr(x, pad - slide, y, W - pad * 2, rowH * 0.86, fs(7)); x.fillStyle = 'rgba(255,255,255,.08)'; x.fill(); x.fillStyle = r.team.color; x.fillRect(pad - slide, y, fs(5), rowH * 0.86);
        x.textAlign = 'left'; x.fillStyle = '#ffd75a'; x.font = `900 ${fs(14)}px system-ui,sans-serif`; x.fillText(String(idx + 1), pad + fs(14) - slide, y + rowH * 0.43); x.fillStyle = '#fff'; x.font = `800 ${fs(14)}px system-ui,sans-serif`; x.fillText(r.name, pad + fs(36) - slide, y + rowH * 0.43);
        x.textAlign = 'right'; x.fillText((champ[r.code] || 0) + ' pts', W - pad - fs(10) - slide, y + rowH * 0.43); x.textAlign = 'center'; x.globalAlpha = 1; }
    }
    if (lt >= champAt) {
      const cl = lt - champAt, ch = d.drv[0], a = Math.min(1, cl / 1.0); x.globalAlpha = a;
      if (!FIN.fired.w) { FIN.fired.w = 1; finaleSound('reveal'); [0.2, 0.5, 0.8].forEach((p, i) => setTimeout(() => FIN.active && burst(W * p, H * (0.25 + 0.1 * (i % 2)), i % 2 ? '#ffffff' : '#ffd75a'), i * 350)); }
      if (Math.random() < 0.08) burst(W * (0.15 + Math.random() * 0.7), H * (0.15 + Math.random() * 0.3), Math.random() < 0.5 ? '#ffd75a' : '#ff8ad6');
      goldText(x, 'WORLD CHAMPION', W / 2, H * 0.14, fs(30), cl * 0.5);
      // トロフィー
      const tx = W / 2, ty = H * 0.34, ts = fs(1) * Math.min(1, 0.3 + cl * 0.7); x.save(); x.translate(tx, ty); x.scale(ts, ts); x.shadowColor = 'rgba(255,210,80,.9)'; x.shadowBlur = fs(30); x.fillStyle = goldGrad(x, -60, -80, 60, 60);
      x.beginPath(); x.moveTo(-50, -70); x.lineTo(50, -70); x.bezierCurveTo(50, -10, 25, 20, 8, 28); x.lineTo(8, 52); x.lineTo(30, 62); x.lineTo(30, 80); x.lineTo(-30, 80); x.lineTo(-30, 62); x.lineTo(-8, 52); x.lineTo(-8, 28); x.bezierCurveTo(-25, 20, -50, -10, -50, -70); x.fill();
      x.lineWidth = 9; x.strokeStyle = '#e8b830'; x.beginPath(); x.arc(-54, -38, 22, Math.PI * 0.5, Math.PI * 1.5); x.stroke(); x.beginPath(); x.arc(54, -38, 22, -Math.PI * 0.5, Math.PI * 0.5); x.stroke(); x.restore();
      x.shadowBlur = 0; goldText(x, ch.name, W / 2, H * 0.58, fs(ch.name.length > 15 ? 28 : 32), cl * 0.5); x.fillStyle = ch.team.color; x.fillRect(W / 2 - fs(60), H * 0.635, fs(120), fs(4)); x.fillStyle = '#fff'; x.font = `800 ${fs(18)}px system-ui,sans-serif`; x.fillText(ch.team.name, W / 2, H * 0.67);
      x.fillStyle = '#ffe9a0'; x.font = `700 ${fs(15)}px system-ui,sans-serif`; x.fillText(`${champ[ch.code] || 0} pts　　優勝 ${d.wins[ch.code] || 0} 回　　表彰台 ${d.podiums[ch.code] || 0} 回`, W / 2, H * 0.73);
      const ct = d.tm[0]; x.fillStyle = '#cfc6a8'; x.font = `700 ${fs(12)}px system-ui,sans-serif`; x.fillText('コンストラクターズ・チャンピオン', W / 2, H * 0.80); goldText(x, ct.t.name, W / 2, H * 0.85, fs(22), cl * 0.5 + 0.4); x.globalAlpha = 1;
    }
  } else if (sec === 4 || sec === 5) {
    const m = d.mineStats, a = Math.min(1, lt / 1.0);
    if (sec === 4) {
      x.globalAlpha = a; goldText(x, 'YOUR SEASON', W / 2, fs(56), fs(30), t * 0.3); x.fillStyle = d.me.color; x.fillRect(W / 2 - fs(70), fs(84), fs(140), fs(4)); x.fillStyle = '#fff'; x.font = `800 ${fs(20)}px system-ui,sans-serif`; x.fillText(d.me.name, W / 2, fs(112));
      const items = [['コンストラクターズ順位', d.myTeamRank + ' 位'], ['獲得ポイント', m.pts + ' pts'], ['優勝', m.wins + ' 回'], ['表彰台', m.podiums + ' 回'], ['ポイント獲得', m.points + ' 回'], ['最高位', m.bestPos < 99 ? 'P' + m.bestPos : '—'], ['リタイア', m.dnf + ' 回'], ['シーズン全体：追い抜き', d.passes + ' 回'], ['ロックアップ', d.lockups + ' 回'], ['セーフティカー', d.scs + ' 回']];
      const row = Math.min(fs(44), (H - fs(150) - fs(20)) / items.length);
      items.forEach(([k, v], i) => { const at = 0.8 + i * 0.7, aa = Math.max(0, Math.min(1, (lt - at) / 0.5)); if (aa <= 0) return; const y = fs(150) + i * row; x.globalAlpha = aa; rr(x, pad, y, W - pad * 2, row * 0.84, fs(8)); x.fillStyle = 'rgba(255,255,255,.08)'; x.fill(); x.textAlign = 'left'; x.fillStyle = '#d8d2bc'; x.font = `700 ${fs(13)}px system-ui,sans-serif`; x.fillText(k, pad + fs(12), y + row * 0.42); x.textAlign = 'right'; x.fillStyle = '#ffd75a'; x.font = `900 ${fs(17)}px system-ui,sans-serif`; x.fillText(v, W - pad - fs(12), y + row * 0.42); x.textAlign = 'center'; x.globalAlpha = 1; });
    } else {
      const ch = d.drv[0]; if (Math.random() < 0.05) burst(W * (0.15 + Math.random() * 0.7), H * (0.12 + Math.random() * 0.25), '#ffd75a');
      goldText(x, '2026 SEASON', W / 2, H * 0.14, fs(32), t * 0.3); x.fillStyle = '#cfc6a8'; x.font = `700 ${fs(13)}px system-ui,sans-serif`; x.fillText('ドライバーズ・チャンピオン', W / 2, H * 0.24); goldText(x, ch.name, W / 2, H * 0.31, fs(28), t * 0.3 + 0.2);
      x.fillStyle = '#cfc6a8'; x.fillText('コンストラクターズ・チャンピオン', W / 2, H * 0.40); goldText(x, d.tm[0].t.name, W / 2, H * 0.47, fs(26), t * 0.3 + 0.5);
      if (!FIN.ended) { FIN.ended = true; $('#finaleEnd').classList.remove('hidden'); }
    }
  }
  if (sec < 5 && FIN.t > 1) { x.fillStyle = 'rgba(255,255,255,.16)'; x.fillRect(0, H - fs(3), W * (t / (T_TITLE + T_RECAP + T_CON + T_DRV + T_ME)), fs(3)); }
  requestAnimationFrame(finaleFrame);
}


// =============================================================
//  これまでのレース：結果とハイライトをいつでも見返せる
// =============================================================
async function loadSavedClips() { const arr = await getAllClips(); arr.forEach(r => { if (!hlMem.some(x => x.key === r.key)) hlMem.push(r); }); }
function openHistory() {
  showScreen('history');
  const rows = CIRCUITS.map((c, i) => {
    const l = seasonLog[i];
    if (!l) return `<div class="hrow todo"><div class="hn">第${i + 1}戦</div><div class="hm"><b>${c.name}</b><span>未開催</span></div></div>`;
    const w = l.results.find(r => r.pos === 1), wd = w && ALL_DRIVERS.find(d => d.code === w.code), team = TEAMS.find(t => t.id === l.team);
    const mine = l.results.filter(r => team && team.drivers.some(d => d.code === r.code)), best = mine.filter(r => r.pos).sort((a, b) => a.pos - b.pos)[0];
    const n = hlMem.filter(x => x.round === l.round).length;
    return `<div class="hrow"><div class="hn">第${l.round}戦</div><div class="hm"><b>${l.name.replace('グランプリ', 'GP')}</b><span>優勝 ${wd ? wd.name : '-'}　／　自チーム ${best ? 'P' + best.pos : 'DNF'}</span></div>
      <div class="hb"><button data-res="${l.round}">結果</button><button data-hl="${l.round}" class="gold-btn" ${n ? '' : 'disabled'}>🎬 ${n ? n + '場面' : 'なし'}</button></div></div>`;
  }).join('');
  $('#historyList').innerHTML = rows;
  $('#historyList').querySelectorAll('[data-res]').forEach(b => b.onclick = () => showRaceResult(+b.dataset.res));
  $('#historyList').querySelectorAll('[data-hl]').forEach(b => b.onclick = () => startRaceHighlights(+b.dataset.hl));
}
function showRaceResult(round) {
  const l = seasonLog[round - 1]; if (!l) return;
  const team = TEAMS.find(t => t.id === l.team);
  $('#raceResultBody').innerHTML = `<h3>第${l.round}戦 ${l.name} 結果</h3><table><tr><th>POS</th><th>ドライバー</th><th>チーム</th><th>グリッド</th><th class="num">PTS</th></tr>${l.results.map(r => { const d = ALL_DRIVERS.find(x => x.code === r.code); return `<tr class="${team && team.drivers.some(x => x.code === r.code) ? 'me' : ''}"><td>${r.pos || r.out || 'DNF'}</td><td>${d ? d.name : r.code}</td><td><span style="color:${d ? d.team.color : '#888'}">■</span> ${d ? d.team.name : ''}</td><td>${r.grid || '-'}</td><td class="num">${r.pts}</td></tr>`; }).join('')}</table>`;
  $('#raceResultModal').classList.remove('hidden');
}
async function startRaceHighlights(round) {
  if (!hlMem.some(x => x.round === round)) await loadSavedClips();
  const clips = hlMem.filter(x => x.round === round).sort((a, b) => a.start - b.start);
  if (!clips.length || !window.THREE) return;
  const rp = { clips, i: 0, speed: 1, paused: false, t: 0, active: true, last: performance.now(), reel: true, loading: true, label: `第${round}戦ハイライト`, from: 'history' };
  showLoading(`第${round}戦ハイライト 1/${clips.length} を読み込み中…`);
  window._reelKey = null;
  setTimeout(() => { loadReelClip(rp, 0); hideLoading(); requestAnimationFrame(replayLoop); }, 80);
}
$('#btnHistory').onclick = openHistory;
$('#btnHistBack').onclick = () => { showScreen(roundIdx >= CIRCUITS.length ? 'finale' : 'setup'); if (roundIdx >= CIRCUITS.length) { startFinale(); finaleEnd(); } };
$('#btnFinHistory').onclick = () => { finaleStop(); openHistory(); };
$('#btnPodHistory').onclick = openHistory;
$('#closeRaceResult').onclick = () => $('#raceResultModal').classList.add('hidden');
loadSavedClips();

function showScreen(id) { document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === id)); window.scrollTo(0, 0); }

renderSetup();
if (roundIdx >= CIRCUITS.length) { startFinale(); finaleEnd(); }   // シーズンが終わっている場合は結果発表画面から始める
