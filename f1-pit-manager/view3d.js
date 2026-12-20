// =============================================================
//  PIT WALL 26 — 3D ビュー（three.js r128）
// =============================================================
'use strict';
const V3 = (() => {
  // サーキットごとの高低差（m）の目安
  const ELEV = { AUS: 3, CHN: 6, JPN: 30, BHR: 10, SAU: 4, MIA: 3, CAN: 4, MON: 28, ESP: 22, AUT: 45, GBR: 9, BEL: 48, HUN: 22, NED: 18, ITA: 6, MAD: 12, AZE: 20, SIN: 3, USA: 32, MEX: 6, BRA: 30, LVG: 2, QAT: 4, ABU: 4 };
  const N = 2400;           // コースのサンプル数
  let TRACK_W = 14;         // コース幅 (m)。サーキットごとに init() で設定
  let PIT_FAST = 23, PIT_WORK = 28.5; // ファストレーン／ワーキングレーン中心のオフセット(m)。init() でコース幅から設定
  const smooth01 = t => t * t * (3 - 2 * t);
  let S = null;             // 現在のシーン状態
  let S_exitLight = null;

  const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  function hashStr(s) { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); }
  function rng(seed) { let s = seed % 2147483647 || 1; return () => (s = (s * 16807) % 2147483647) / 2147483647; }

  function canvasTex(w, h, draw, repeat) {
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    draw(cv.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(cv);
    if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
    t.anisotropy = 4;
    return t;
  }

  // ---------------- コース幾何 ----------------
  function makeGeo(c, track, L) {
    const scale = L / track.total;
    const r = rng(hashStr(c.id));
    const ph = [r() * 6.28, r() * 6.28, r() * 6.28];
    const amp = ELEV[c.id] ?? 8;
    const baseElev = f => amp * 0.5 * (Math.sin(2 * Math.PI * f + ph[0]) + 0.5 * Math.sin(4 * Math.PI * f + ph[1]) + 0.25 * Math.sin(6 * Math.PI * f + ph[2])) / 1.75;
    // 立体交差（鈴鹿のクロスオーバーなど）：コースが自分自身と交差する場所を探し、後から通る側を橋として持ち上げる
    const bridges = [];
    {
      const K = 900, pp = []; for (let i = 0; i < K; i++) { const q = track.at(i / K); pp.push([q[0], q[1]]); }
      for (let i = 0; i < K; i++) for (let j = i + 25; j < K; j++) {
        if (i === 0 && j > K - 25) continue;
        const [x1, y1] = pp[i], [x2, y2] = pp[(i + 1) % K], [x3, y3] = pp[j], [x4, y4] = pp[(j + 1) % K];
        const d = (x2 - x1) * (y4 - y3) - (y2 - y1) * (x4 - x3); if (Math.abs(d) < 1e-9) continue;
        const t = ((x3 - x1) * (y4 - y3) - (y3 - y1) * (x4 - x3)) / d, u = ((x3 - x1) * (y2 - y1) - (y3 - y1) * (x2 - x1)) / d;
        if (t < 0 || t >= 1 || u < 0 || u >= 1) continue;
        const cosA = Math.abs(((x2 - x1) * (x4 - x3) + (y2 - y1) * (y4 - y3)) / (Math.hypot(x2 - x1, y2 - y1) * Math.hypot(x4 - x3, y4 - y3) || 1));
        if (cosA > 0.87) continue; // 浅い角度の接近は交差とみなさない
        bridges.push({ f: (j + u) / K, f0: (i + t) / K });
      }
    }
    const BRIDGE_H = 9, BRIDGE_W = 0.016;
    const bump = f => { let h = 0; for (const b of bridges) { let d = Math.abs(f - b.f); d = Math.min(d, 1 - d); if (d < BRIDGE_W) h = Math.max(h, 0.5 * (1 + Math.cos(Math.PI * d / BRIDGE_W))); } return h; };
    const elev = f => { f = ((f % 1) + 1) % 1; let h = baseElev(f); for (const b of bridges) { const ref = baseElev(b.f0); /* 下を通る道との差を確保 */ h += 0; } return h + BRIDGE_H * bump(f); };
    const pos = f => { const [x, y, a] = track.at(f); return { x: (x - 50) * scale, z: (y - 50) * scale, a, y: elev(((f % 1) + 1) % 1) }; };
    return { scale, elev, pos, amp, bridges, bump, BRIDGE_H };
  }

  function ribbon(G, fromF, toF, steps, offIn, offOut, y, colorFn) {
    const P = [], C = [], UV = [], I = [];
    let len = 0, prev = null;
    for (let i = 0; i <= steps; i++) {
      const f = fromF + (toF - fromF) * i / steps;
      const p = G.pos(f);
      const nx = -Math.sin(p.a), nz = Math.cos(p.a);
      if (prev) len += Math.hypot(p.x - prev.x, p.z - prev.z);
      prev = p;
      P.push(p.x + nx * offIn, p.y + y, p.z + nz * offIn, p.x + nx * offOut, p.y + y, p.z + nz * offOut);
      UV.push(0, len / 12, 1, len / 12);
      if (colorFn) { const col = colorFn(len); C.push(...col, ...col); }
      if (i < steps) { const k = i * 2; I.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
    if (colorFn) g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
    g.setIndex(I); g.computeVertexNormals();
    return g;
  }

  // 中心線のオフセットが場所によって変わる帯（ピットの入口・出口のつなぎ道路用）
  function ribbonVar(G, fromF, toF, steps, offFn, hw, y) {
    const P = [], UV = [], I = []; let len = 0, prev = null;
    for (let i = 0; i <= steps; i++) {
      const f = fromF + (toF - fromF) * i / steps, p = G.pos(f), c = offFn(f);
      const nx = -Math.sin(p.a), nz = Math.cos(p.a);
      const x = p.x + nx * c, z = p.z + nz * c;
      if (prev) len += Math.hypot(x - prev[0], z - prev[1]); prev = [x, z];
      P.push(p.x + nx * (c - hw), p.y + y, p.z + nz * (c - hw), p.x + nx * (c + hw), p.y + y, p.z + nz * (c + hw));
      UV.push(0, len / 12, 1, len / 12);
      if (i < steps) { const k = i * 2; I.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
    g.setIndex(I); g.computeVertexNormals(); return g;
  }

  // ---------------- マシン（2026年規定風） ----------------
  // 形状をまとめて描画回数を減らすためのジオメトリ結合
  function mergeParts(parts) {
    const P = [], Nn = [], U = [];
    parts.forEach(([geo, m]) => {
      let g = geo.index ? geo.toNonIndexed() : geo.clone();
      g.applyMatrix4(m);
      const p = g.attributes.position.array, n = g.attributes.normal.array, uv = g.attributes.uv ? g.attributes.uv.array : null;
      for (let i = 0; i < p.length; i++) { P.push(p[i]); Nn.push(n[i]); }
      for (let i = 0; i < p.length / 3; i++) { U.push(uv ? uv[i * 2] : 0, uv ? uv[i * 2 + 1] : 0); }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(Nn, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
    return g;
  }
  const M4 = (x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
  const CAR_X0 = -2.65, CAR_X1 = 2.95, CAR_Y1 = 1.1;

  // 側面プロファイルを押し出し、前後方向に絞り込んだ形状（UVは側面図に対応）
  function profileBody(pts, width, taper) {
    const sh = new THREE.Shape(); pts.forEach(([x, y], i) => i ? sh.lineTo(x, y) : sh.moveTo(x, y));
    const g = new THREE.ExtrudeGeometry(sh, { depth: width, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.03, bevelSegments: 2, curveSegments: 4 });
    g.translate(0, 0, -width / 2);
    const p = g.attributes.position; const uv = [];
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i);
      p.setZ(i, p.getZ(i) * taper(x));
      uv.push((x - CAR_X0) / (CAR_X1 - CAR_X0), y / CAR_Y1);
    }
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.computeVertexNormals();
    return g;
  }
  const lerp = (a, b, t) => a + (b - a) * Math.max(0, Math.min(1, t));
  const chassisTaper = x => x > 0.9 ? lerp(1, 0.32, (x - 0.9) / 2.0) : x < -1.3 ? lerp(1, 0.6, (-1.3 - x) / 1.2) : 1;
  const podTaper = x => x < -0.3 ? lerp(1, 0.42, (-0.3 - x) / 1.6) : x > 0.45 ? lerp(1, 0.85, (x - 0.45) / 0.3) : 1;
  const CHASSIS = [[2.95, 0.2], [2.95, 0.3], [2.1, 0.44], [1.15, 0.6], [0.75, 0.66], [0.35, 0.66], [0.0, 0.72], [-0.2, 1.02], [-0.55, 1.02], [-0.9, 0.86], [-1.7, 0.68], [-2.35, 0.5], [-2.45, 0.32], [-2.3, 0.14], [-0.6, 0.1], [1.2, 0.16], [2.6, 0.18]];
  const POD = [[0.75, 0.58], [0.72, 0.3], [0.2, 0.18], [-1.8, 0.18], [-2.05, 0.3], [-1.2, 0.5], [-0.3, 0.62], [0.55, 0.64]];
  const POD_W = 1.5, CH_W = 0.66;

  const liveryCache = new Map();
  function lum(hex) { const c = new THREE.Color(hex); return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b; }
  function paintLivery(team) {
    if (liveryCache.has(team.id)) return liveryCache.get(team.id);
    const t = canvasTex(1024, 256, (x, w, h) => {
      const body = team.body || team.color, c2 = team.color2, c3 = team.color3;
      x.fillStyle = body; x.fillRect(0, 0, w, h);
      const X = gx => (gx - CAR_X0) / (CAR_X1 - CAR_X0) * w, Y = gy => (1 - gy / CAR_Y1) * h;
      if (team.livery === 'split') {
        x.fillStyle = c2; x.beginPath(); x.moveTo(0, Y(0.42)); x.lineTo(X(2.95), Y(0.3)); x.lineTo(w, h); x.lineTo(0, h); x.fill();
        x.beginPath(); x.moveTo(0, 0); x.lineTo(X(-1.1), 0); x.lineTo(X(-0.4), Y(0.5)); x.lineTo(0, Y(0.42)); x.fill();
        x.strokeStyle = c3; x.lineWidth = 6; x.beginPath(); x.moveTo(X(-1.1), 0); x.lineTo(X(-0.4), Y(0.5)); x.lineTo(X(2.95), Y(0.33)); x.stroke();
      } else if (team.livery === 'bull') {
        x.fillStyle = c3; x.beginPath(); x.moveTo(X(1.9), 0); x.lineTo(w, 0); x.lineTo(w, h); x.lineTo(X(2.3), h); x.fill();
        // 抽象的なスウッシュ（ロゴではない）
        x.fillStyle = c3; x.beginPath(); x.arc(X(-0.75), Y(0.85), 34, 0, 7); x.fill();
        x.fillStyle = c2; for (let i = 0; i < 3; i++) { x.beginPath(); x.ellipse(X(-1.2 + i * 0.35), Y(0.72 - i * 0.04), 70 - i * 10, 16, -0.2, 0, 7); x.fill(); }
        x.fillStyle = c2; x.fillRect(X(-0.2), Y(0.36), X(0.6) - X(-0.2), 10);
      } else if (team.livery === 'fade') {
        const g = x.createLinearGradient(X(-2.6), 0, X(1.2), 0); g.addColorStop(0, c2); g.addColorStop(1, body);
        x.fillStyle = g; x.fillRect(0, 0, w, h);
        x.fillStyle = c3; x.fillRect(0, Y(0.4), w, 7); x.fillRect(X(1.0), Y(0.58), X(2.95) - X(1.0), 5);
      } else {
        x.fillStyle = c2; x.beginPath(); x.moveTo(X(-2.4), Y(0.75)); x.lineTo(X(2.95), Y(0.36)); x.lineTo(X(2.95), Y(0.26)); x.lineTo(X(-2.4), Y(0.55)); x.fill();
        x.fillStyle = c3; x.fillRect(0, Y(0.2), w, 6);
      }
      // パネルライン
      x.strokeStyle = 'rgba(0,0,0,.25)'; x.lineWidth = 2; [X(-0.2), X(0.75), X(-1.7)].forEach(px => { x.beginPath(); x.moveTo(px, 0); x.lineTo(px, h); x.stroke(); });
    });
    liveryCache.set(team.id, t);
    return t;
  }
  function textTex(text, color, bg, w = 512, h = 128, font = 'italic 900 78px sans-serif') {
    return canvasTex(w, h, (x) => { if (bg) { x.fillStyle = bg; x.fillRect(0, 0, w, h); } x.fillStyle = color; x.font = font; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, w / 2, h / 2 + 4); });
  }

  // ---------------- 2026年F1マシン（曲面ロフト＋細部。見た目最優先）----------------
  // 断面（超楕円）を並べて滑らかな車体を作る。sec = {x, w(半幅), y0(下), y1(上), n(角の丸さ), zc(横ずらし)}
  function superRing(w, y0, y1, n, zc, N) {
    const pts = [], yc = (y0 + y1) / 2, hh = (y1 - y0) / 2;
    for (let k = 0; k < N; k++) { const th = k / N * Math.PI * 2, c = Math.cos(th), s = Math.sin(th); pts.push([zc + w * Math.sign(c) * Math.pow(Math.abs(c), 2 / n), yc + hh * Math.sign(s) * Math.pow(Math.abs(s), 2 / n)]); }
    return pts;
  }
  function loft(secs, N) {
    N = N || 22; const P = [], UV = [], I = [];
    secs.forEach(sc => superRing(sc.w, sc.y0, sc.y1, sc.n || 2.5, sc.zc || 0, N).forEach(([z, y]) => { P.push(sc.x, y, z); UV.push((sc.x - CAR_X0) / (CAR_X1 - CAR_X0), y / CAR_Y1); }));
    for (let i = 0; i < secs.length - 1; i++) for (let k = 0; k < N; k++) { const a = i * N + k, b = i * N + (k + 1) % N, c = (i + 1) * N + k, d = (i + 1) * N + (k + 1) % N; I.push(a, c, b, b, c, d); }
    [0, secs.length - 1].forEach(si => { // 端面
      const ci = P.length / 3, sc = secs[si]; P.push(sc.x, (sc.y0 + sc.y1) / 2, sc.zc || 0); UV.push((sc.x - CAR_X0) / (CAR_X1 - CAR_X0), (sc.y0 + sc.y1) / 2 / CAR_Y1);
      for (let k = 0; k < N; k++) { const a = si * N + k, b = si * N + (k + 1) % N; si === 0 ? I.push(ci, a, b) : I.push(ci, b, a); }
    });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2)); g.setIndex(I); g.computeVertexNormals(); return g;
  }
  // 2点間の細い棒（サスペンションアーム等）
  function barGeo(a, b, r) {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), len = A.distanceTo(B), g = new THREE.CylinderGeometry(r, r, len, 6);
    const m = new THREE.Matrix4().compose(A.clone().add(B).multiplyScalar(0.5), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize()), new THREE.Vector3(1, 1, 1));
    g.applyMatrix4(m); return g;
  }
  // 側面図の多角形を板にする（翼端板など）。pts は x-y、厚みは z 方向
  function plateGeo(pts, thick, zc) {
    const sh = new THREE.Shape(); pts.forEach(([x, y], i) => i ? sh.lineTo(x, y) : sh.moveTo(x, y));
    const g = new THREE.ExtrudeGeometry(sh, { depth: thick, bevelEnabled: false }); g.translate(0, 0, zc - thick / 2); return g;
  }

  const livery2Cache = new Map();
  function paintLivery2(team) {
    if (livery2Cache.has(team.id)) return livery2Cache.get(team.id);
    const t = canvasTex(2048, 512, (x, w, h) => {
      const body = team.body || team.color, c2 = team.color2, c3 = team.color3;
      const X = gx => (gx - CAR_X0) / (CAR_X1 - CAR_X0) * w, Y = gy => (1 - gy / CAR_Y1) * h;
      x.fillStyle = body; x.fillRect(0, 0, w, h);
      // 艶のグラデーション（上が明るく、下が暗い）
      const gl = x.createLinearGradient(0, 0, 0, h); gl.addColorStop(0, 'rgba(255,255,255,.16)'); gl.addColorStop(0.5, 'rgba(255,255,255,0)'); gl.addColorStop(1, 'rgba(0,0,0,.28)'); x.fillStyle = gl; x.fillRect(0, 0, w, h);
      const L = team.livery;
      if (L === 'split') { // 上下2色（フェラーリ/マクラーレン系）
        x.fillStyle = c2; x.beginPath(); x.moveTo(0, Y(0.44)); x.bezierCurveTo(X(0.6), Y(0.36), X(1.8), Y(0.3), w, Y(0.26)); x.lineTo(w, h); x.lineTo(0, h); x.fill();
        x.beginPath(); x.moveTo(0, 0); x.lineTo(X(-1.15), 0); x.bezierCurveTo(X(-0.9), Y(0.4), X(-0.6), Y(0.52), 0, Y(0.44)); x.fill();
        x.strokeStyle = c3; x.lineWidth = 10; x.beginPath(); x.moveTo(X(-1.15), 0); x.bezierCurveTo(X(-0.9), Y(0.4), X(-0.6), Y(0.52), X(0.4), Y(0.42)); x.stroke();
      } else if (L === 'bull') { // 濃色＋赤＋黄（レッドブル系）
        x.fillStyle = c3; x.beginPath(); x.moveTo(X(1.7), 0); x.lineTo(w, 0); x.lineTo(w, h); x.lineTo(X(2.4), h); x.bezierCurveTo(X(2.1), h * 0.6, X(1.9), h * 0.3, X(1.7), 0); x.fill();
        x.fillStyle = c2; x.beginPath(); x.moveTo(X(-1.6), Y(0.86)); x.bezierCurveTo(X(-1.0), Y(1.0), X(-0.5), Y(0.98), X(-0.2), Y(0.7)); x.bezierCurveTo(X(-0.7), Y(0.78), X(-1.1), Y(0.76), X(-1.6), Y(0.86)); x.fill();
        x.fillRect(X(0.1), Y(0.38), X(1.6) - X(0.1), 12); x.fillStyle = c3; x.fillRect(X(-1.9), Y(0.55), X(-0.8) - X(-1.9), 8);
      } else if (L === 'fade') { // グラデーション（メルセデス/ウィリアムズ/アウディ系）
        const g = x.createLinearGradient(X(-2.6), 0, X(1.6), 0); g.addColorStop(0, c2); g.addColorStop(0.55, body); g.addColorStop(1, body);
        x.fillStyle = g; x.fillRect(0, 0, w, h); x.fillStyle = c3; x.fillRect(0, Y(0.42), w, 9); x.fillRect(X(0.6), Y(0.62), X(2.95) - X(0.6), 6);
      } else { // 斜めストライプ（アストン/アルピーヌ/キャデラック系）
        x.fillStyle = c2; x.beginPath(); x.moveTo(X(-2.45), Y(0.8)); x.lineTo(X(2.95), Y(0.4)); x.lineTo(X(2.95), Y(0.27)); x.lineTo(X(-2.45), Y(0.55)); x.fill();
        x.fillStyle = c3; x.fillRect(0, Y(0.2), w, 8); x.beginPath(); x.moveTo(X(-0.3), Y(1.0)); x.lineTo(X(0.5), Y(1.0)); x.lineTo(X(-0.1), Y(0.7)); x.lineTo(X(-0.9), Y(0.7)); x.fill();
      }
      // 下面（フロア周り）はカーボン
      const gc = x.createLinearGradient(0, Y(0.2), 0, h); gc.addColorStop(0, 'rgba(10,10,12,0)'); gc.addColorStop(0.5, 'rgba(10,10,12,.85)'); gc.addColorStop(1, '#0c0c0e'); x.fillStyle = gc; x.fillRect(0, Y(0.2), w, h - Y(0.2));
      // ノーズ先端とコックピット周りの色分け・パネルライン・ゼッケン枠
      x.strokeStyle = 'rgba(0,0,0,.35)'; x.lineWidth = 3;
      [X(-1.9), X(-1.2), X(-0.4), X(0.1), X(0.75), X(1.35), X(2.0)].forEach(px => { x.beginPath(); x.moveTo(px, Y(0.9)); x.lineTo(px + 8, Y(0.2)); x.stroke(); });
      x.fillStyle = 'rgba(255,255,255,.22)'; for (let i = 0; i < 26; i++) { x.fillRect(X(-2.3) + i * 38, Y(0.5) + (i % 2) * 6, 22, 3); }
    });
    livery2Cache.set(team.id, t); return t;
  }

  function makeCar(car) {
    const team = car.team, body = team.body || team.color;
    const g = new THREE.Group();
    const livery = new THREE.MeshStandardMaterial({ map: paintLivery2(team), roughness: 0.28, metalness: 0.25, side: THREE.DoubleSide });
    const carbon = new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.45, metalness: 0.25 });
    const carbonGloss = new THREE.MeshStandardMaterial({ color: 0x0b0c0f, roughness: 0.25, metalness: 0.45 });
    const acc = new THREE.MeshStandardMaterial({ color: lum(body) < 0.2 ? team.color2 : body, roughness: 0.3, metalness: 0.25 });
    const parts = { carbon: [], gloss: [], acc: [], liv: [] };
    // --- 車体（ノーズ〜モノコック〜エンジンカバー）---
    parts.liv.push([loft([
      { x: 2.95, w: 0.03, y0: 0.17, y1: 0.24, n: 2.2 }, { x: 2.78, w: 0.075, y0: 0.17, y1: 0.27, n: 2.3 }, { x: 2.4, w: 0.12, y0: 0.16, y1: 0.33, n: 2.4 },
      { x: 1.9, w: 0.17, y0: 0.17, y1: 0.4, n: 2.5 }, { x: 1.4, w: 0.24, y0: 0.19, y1: 0.48, n: 2.6 }, { x: 0.95, w: 0.32, y0: 0.21, y1: 0.56, n: 2.7 },
      { x: 0.55, w: 0.36, y0: 0.23, y1: 0.64, n: 2.7 }, { x: 0.15, w: 0.38, y0: 0.24, y1: 0.7, n: 2.8 }, { x: -0.25, w: 0.36, y0: 0.24, y1: 0.86, n: 2.6 },
      { x: -0.7, w: 0.31, y0: 0.25, y1: 0.9, n: 2.5 }, { x: -1.2, w: 0.26, y0: 0.26, y1: 0.84, n: 2.5 }, { x: -1.7, w: 0.2, y0: 0.28, y1: 0.72, n: 2.4 },
      { x: -2.1, w: 0.15, y0: 0.3, y1: 0.58, n: 2.3 }, { x: -2.45, w: 0.09, y0: 0.31, y1: 0.48, n: 2.2 }]), new THREE.Matrix4()]);
    // --- サイドポッド（アンダーカット付き、後ろで絞る）---
    [1, -1].forEach(s => {
      const pod = loft([
        { x: 0.95, zc: 0.5 * s, w: 0.13, y0: 0.2, y1: 0.46, n: 2.6 }, { x: 0.7, zc: 0.55 * s, w: 0.22, y0: 0.17, y1: 0.54, n: 2.7 }, { x: 0.25, zc: 0.58 * s, w: 0.28, y0: 0.15, y1: 0.6, n: 2.8 },
        { x: -0.35, zc: 0.56 * s, w: 0.29, y0: 0.14, y1: 0.55, n: 2.7 }, { x: -0.95, zc: 0.5 * s, w: 0.26, y0: 0.14, y1: 0.45, n: 2.6 }, { x: -1.5, zc: 0.4 * s, w: 0.19, y0: 0.14, y1: 0.36, n: 2.5 },
        { x: -1.95, zc: 0.27 * s, w: 0.11, y0: 0.15, y1: 0.28, n: 2.3 }], 16);
      parts.liv.push([pod, new THREE.Matrix4()]);
      parts.gloss.push([new THREE.BoxGeometry(0.05, 0.22, 0.22), M4(0.93, 0.34, 0.5 * s)]);                                  // サイドポッド入口（暗い開口）
      [[1.12, 0.62], [1.3, 0.7], [1.48, 0.78]].forEach(([x, z], i) => parts.carbon.push([plateGeo([[0, 0.1], [0.34, 0.1], [0.3, 0.27 + i * 0.03], [0, 0.22 + i * 0.03]], 0.012, z * s), M4(x - 0.16, 0, 0, 0, 0.16 * s, 0)])); // バージボード
      parts.carbon.push([new THREE.BoxGeometry(2.7, 0.025, 0.06), M4(-0.5, 0.115, 0.79 * s)]);                             // フロアエッジ
      [[-0.2, 0.72], [-0.7, 0.68], [-1.2, 0.62]].forEach(([x, z]) => parts.carbon.push([plateGeo([[0, 0.1], [0.5, 0.1], [0.45, 0.2], [0.05, 0.22]], 0.01, z * s), M4(x - 0.25, 0, 0)])); // フロアのフィン
    });
    // --- フロア・ディフューザー ---
    parts.carbon.push([new THREE.BoxGeometry(3.4, 0.03, 1.5), M4(-0.35, 0.1, 0)]);
    parts.carbon.push([new THREE.BoxGeometry(0.9, 0.03, 1.1), M4(-2.3, 0.16, 0, 0, 0, 0.28)]);
    [-0.35, -0.12, 0.12, 0.35].forEach(z => parts.carbon.push([plateGeo([[0, 0.12], [0.8, 0.12], [0.8, 0.3], [0.1, 0.2]], 0.01, z), M4(-2.7, 0, 0)])); // ディフューザーのストレーキ
    // --- エアボックス・ショルダー・シャークフィン ---
    parts.liv.push([loft([{ x: 0.2, w: 0.14, y0: 0.62, y1: 0.98, n: 2.6 }, { x: -0.1, w: 0.17, y0: 0.64, y1: 1.04, n: 2.7 }, { x: -0.55, w: 0.16, y0: 0.7, y1: 1.0, n: 2.6 }, { x: -1.1, w: 0.1, y0: 0.74, y1: 0.9, n: 2.4 }], 14), new THREE.Matrix4()]);
    parts.gloss.push([new THREE.BoxGeometry(0.04, 0.26, 0.2), M4(0.2, 0.82, 0)]);                                             // 吸気口
    parts.liv.push([plateGeo([[0, 0], [1.5, 0], [1.55, 0.12], [0.2, 0.42], [0.0, 0.38]], 0.025, 0), M4(-2.15, 0.62, 0)]);       // シャークフィン
    // --- コックピット：開口・ヘッドレスト・ヘイロー ---
    parts.gloss.push([new THREE.BoxGeometry(0.5, 0.03, 0.34), M4(0.32, 0.71, 0)]);
    parts.carbon.push([new THREE.BoxGeometry(0.16, 0.16, 0.3), M4(-0.02, 0.78, 0)]);                                         // ヘッドレスト
    const halo = new THREE.CatmullRomCurve3([new THREE.Vector3(-0.12, 0.72, 0.36), new THREE.Vector3(0.1, 0.94, 0.33), new THREE.Vector3(0.62, 0.9, 0.12), new THREE.Vector3(0.72, 0.84, 0), new THREE.Vector3(0.62, 0.9, -0.12), new THREE.Vector3(0.1, 0.94, -0.33), new THREE.Vector3(-0.12, 0.72, -0.36)]);
    parts.carbon.push([new THREE.TubeGeometry(halo, 40, 0.032, 8, false), new THREE.Matrix4()]);
    parts.carbon.push([barGeo([0.74, 0.8, 0], [0.8, 0.66, 0], 0.03), new THREE.Matrix4()]);                                   // 中央支柱
    // --- フロントウイング（3段＋大きな翼端板＋ノーズへのパイロン）---
    [[2.92, 0.075, 0.34, 0.0, 'acc'], [2.78, 0.125, 0.26, 0.2, 'carbon'], [2.66, 0.175, 0.2, 0.36, 'acc']].forEach(([x, y, ch, rot, m], i) => { if (i === 2) return; parts[m].push([new THREE.BoxGeometry(ch, 0.028, 1.9), M4(x, y, 0, 0, 0, rot)]); });
    [1, -1].forEach(s => {
      parts.carbon.push([plateGeo([[0, 0], [0.82, 0], [0.82, 0.2], [0.5, 0.36], [0.08, 0.3], [0, 0.18]], 0.022, 0.96 * s), M4(2.5, 0.02, 0)]);   // 翼端板
      parts.acc.push([new THREE.BoxGeometry(0.5, 0.018, 0.1), M4(3.0, 0.3, 0.96 * s)]);                                                 // 翼端板上のフラップ
      parts.carbon.push([barGeo([2.55, 0.13, 0.12 * s], [2.4, 0.3, 0.07 * s], 0.025), new THREE.Matrix4()]);                            // パイロン
    });
    // --- リアウイング（2段＋巨大な翼端板＋ビームウイング＋支柱）---
    parts.acc.push([new THREE.BoxGeometry(0.46, 0.03, 1.0), M4(-2.5, 0.9, 0, 0, 0, -0.1)]);
    parts.carbon.push([new THREE.BoxGeometry(0.4, 0.025, 0.86), M4(-2.58, 0.46, 0, 0, 0, -0.05)]);
    parts.carbon.push([new THREE.BoxGeometry(0.34, 0.022, 0.86), M4(-2.4, 0.4, 0, 0, 0, 0.08)]);
    [1, -1].forEach(s => parts.liv.push([plateGeo([[0, 0], [0.95, 0], [0.9, 0.62], [0.55, 0.72], [0.12, 0.66], [0, 0.3]], 0.022, 0.5 * s), M4(-3.0, 0.32, 0)]));
    parts.carbon.push([new THREE.BoxGeometry(0.2, 0.46, 0.05), M4(-2.4, 0.66, 0)]);
    parts.carbon.push([barGeo([-2.35, 0.5, 0], [-2.2, 0.56, 0], 0.03), new THREE.Matrix4()]);
    // --- サスペンション（上下ウィッシュボーン＋プッシュロッド/プルロッド）---
    [[1.7, 0.36, 0.84, 'f'], [-1.62, 0.36, 0.86, 'r']].forEach(([wx, wy, wz, k]) => [1, -1].forEach(s => {
      const hub = [wx, wy, wz * s * 0.82];
      [[wx + 0.3, 0.32, 0.22], [wx - 0.28, 0.3, 0.2]].forEach(([ix, iy, iz]) => parts.carbon.push([barGeo([ix, iy, iz * s], hub, 0.016), new THREE.Matrix4()]));   // 下側
      [[wx + 0.2, 0.46, 0.2], [wx - 0.2, 0.5, 0.2]].forEach(([ix, iy, iz]) => parts.carbon.push([barGeo([ix, iy, iz * s], [wx, wy + 0.16, wz * s * 0.82], 0.014), new THREE.Matrix4()])); // 上側
      parts.carbon.push([barGeo([wx + (k === 'f' ? 0.05 : -0.05), 0.55, 0.14 * s], [wx, wy - 0.06, wz * s * 0.82], 0.012), new THREE.Matrix4()]);                                // ロッド
      parts.carbon.push([barGeo([wx - 0.12, 0.3, 0.2 * s], [wx - 0.12, 0.18, wz * s * 0.82], 0.01), new THREE.Matrix4()]);
    }));
    // --- ミラー・Tカメラ周り・排気管・クラッシュ構造 ---
    [1, -1].forEach(s => { parts.carbon.push([barGeo([0.75, 0.66, 0.34 * s], [0.78, 0.8, 0.5 * s], 0.012), new THREE.Matrix4()]); parts.carbon.push([new THREE.BoxGeometry(0.14, 0.07, 0.1), M4(0.78, 0.82, 0.55 * s, 0, 0.2 * s, 0)]); });
    parts.gloss.push([new THREE.CylinderGeometry(0.045, 0.06, 0.3, 10), M4(-2.52, 0.5, 0, 0, 0, Math.PI / 2)]);
    parts.carbon.push([new THREE.BoxGeometry(0.26, 0.2, 0.3), M4(-2.4, 0.4, 0)]);
    Object.entries({ liv: livery, carbon, gloss: carbonGloss, acc }).forEach(([k, mat]) => { if (parts[k].length) g.add(new THREE.Mesh(mergeParts(parts[k]), mat)); });
    // --- 可動ウイング（2026年アクティブエアロ）：ストレートモードで前後のフラップが開く ---
    const rearFlap = new THREE.Group(); rearFlap.position.set(-2.3, 1.03, 0);
    const rfm = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.026, 1.0), acc); rfm.position.x = -0.17; rearFlap.add(rfm); g.add(rearFlap);
    const frontFlap = new THREE.Group(); frontFlap.position.set(2.54, 0.2, 0);
    const ffm = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.024, 1.84), acc); ffm.position.x = 0.1; frontFlap.add(ffm); g.add(frontFlap);
    // --- レインライト ---
    const rainLight = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.1, 0.18), new THREE.MeshBasicMaterial({ color: 0x300000 })); rainLight.position.set(-2.5, 0.42, 0); g.add(rainLight);
    // --- ヘルメット・Tカメラ（1台目=黒、2台目=蛍光イエロー）---
    const first = car.d === team.drivers[0];
    const helmetMat = new THREE.MeshStandardMaterial({ color: first ? team.color2 : team.color3, roughness: 0.2, metalness: 0.3 });
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.155, 16, 12), helmetMat); helmet.position.set(0.16, 0.86, 0); helmet.scale.set(1.15, 1, 0.95); g.add(helmet);
    const stripe = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.012, 6, 20, Math.PI), new THREE.MeshStandardMaterial({ color: first ? team.color3 : team.color2 })); stripe.position.set(0.16, 0.86, 0); stripe.rotation.y = Math.PI / 2; g.add(stripe);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.05, 0.24), new THREE.MeshStandardMaterial({ color: 0x0a0a0c, metalness: 0.9, roughness: 0.08 })); visor.position.set(0.3, 0.87, 0); g.add(visor);
    const tcam = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.06, 0.1), new THREE.MeshBasicMaterial({ color: first ? 0x111111 : 0xe8ff00 })); tcam.position.set(-0.4, 1.06, 0); g.add(tcam);
    // --- デカール：サイドポッドのチーム名、ゼッケン ---
    const dark = lum(body) < 0.45;
    const txtCol = dark ? '#ffffff' : '#111111';
    const nameMat = new THREE.MeshBasicMaterial({ map: textTex(team.name.toUpperCase(), txtCol, null, 512, 128, `italic 900 ${team.name.length > 11 ? 46 : team.name.length > 8 ? 60 : 78}px sans-serif`), transparent: true });
    [1, -1].forEach(s => { const d = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 0.28), nameMat); d.position.set(-0.4, 0.37, 0.868 * s); d.rotation.y = s > 0 ? 0 : Math.PI; g.add(d); });
    const numMat = new THREE.MeshBasicMaterial({ map: textTex(String(car.d.num), txtCol, null, 128, 128, '900 96px sans-serif'), transparent: true });
    const nose = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.3), numMat); nose.position.set(2.0, 0.405, 0); nose.rotation.set(-Math.PI / 2, 0, -Math.PI / 2); g.add(nose);
    [1, -1].forEach(s => { const d = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.4), numMat); d.position.set(-2.5, 0.72, 0.53 * s); d.rotation.y = s > 0 ? 0 : Math.PI; g.add(d); const n2 = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.26), numMat); n2.position.set(-0.7, 0.98, 0.175 * s); n2.rotation.y = s > 0 ? 0 : Math.PI; g.add(n2); });
    // --- タイヤ（18インチ：前輪は細く、後輪は太い）: 旋回面の丸いタイヤ＋ホイールカバー＋ブレーキダクト ---
    const wheels = [];
    const tyreMat = new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.88 });
    const coverMat = new THREE.MeshStandardMaterial({ color: 0x1f2126, roughness: 0.4, metalness: 0.6 });
    const bandMat = new THREE.MeshBasicMaterial({ color: 0xffd400 });
    const tyreGeo = k => { const R0 = k === 'f' ? 0.352 : 0.362, w = k === 'f' ? 0.305 : 0.385, hw = w / 2; const pts = [[0.24, -hw], [R0 - 0.035, -hw], [R0 - 0.008, -hw + 0.03], [R0, -hw + 0.07], [R0, hw - 0.07], [R0 - 0.008, hw - 0.03], [R0 - 0.035, hw], [0.24, hw]].map(([r, y]) => new THREE.Vector2(r, y)); const lg = new THREE.LatheGeometry(pts, 36); lg.rotateX(Math.PI / 2); return lg; };
    const tg = { f: tyreGeo('f'), r: tyreGeo('r') };
    [[1.7, 0.84, 'f'], [-1.62, 0.86, 'r']].forEach(([x, z, k]) => [1, -1].forEach(s => {
      const wg = new THREE.Group(); wg.position.set(x, 0.36, z * s);
      const w = k === 'f' ? 0.305 : 0.385;
      wg.add(new THREE.Mesh(tg[k], tyreMat));
      const cover = new THREE.Mesh(new THREE.CylinderGeometry(0.245, 0.245, w + 0.012, 32), coverMat); cover.rotation.x = Math.PI / 2; wg.add(cover);
      for (let i = 0; i < 5; i++) { const sp = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.035, 0.012), carbon); sp.position.z = (w / 2 + 0.008) * s; sp.rotation.z = i * Math.PI * 2 / 5; sp.position.x = Math.cos(i * Math.PI * 2 / 5) * 0.11; sp.position.y = Math.sin(i * Math.PI * 2 / 5) * 0.11; wg.add(sp); }
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.014, 4, 32), bandMat); band.position.z = (w / 2 + 0.004) * s; wg.add(band);
      const ring2 = new THREE.Mesh(new THREE.TorusGeometry(0.325, 0.008, 4, 32), new THREE.MeshBasicMaterial({ color: 0xcfcfcf })); ring2.position.z = (w / 2 - 0.02) * s; wg.add(ring2);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, w + 0.035, 10), carbonGloss); hub.rotation.x = Math.PI / 2; wg.add(hub);
      g.add(wg); wheels.push(wg);
      // ブレーキダクト（ホイールの内側に固定。回転しない）
      const duct = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.2, 0.12), carbon); duct.position.set(x + (k === 'f' ? 0.0 : 0.02), 0.36, (z - w / 2 - 0.06) * s); g.add(duct);
    }));
    g.userData = { wheels, bandMat, lat: 0, rearFlap, frontFlap, rainLight };
    return g;
  }

  // ---------------- セーフティカー（GTクーペ型）----------------
  function makeSafetyCar() {
    const g = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xdadde3, roughness: 0.35, metalness: 0.2 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x1b2430, roughness: 0.2, metalness: 0.3 });
    const black = new THREE.MeshStandardMaterial({ color: 0x101113, roughness: 0.6 });
    const green = new THREE.MeshStandardMaterial({ color: 0x00a86b, roughness: 0.35, metalness: 0.4 });
    const GT = [[2.45, 0.4], [2.42, 0.6], [1.75, 0.74], [0.95, 0.86], [0.5, 0.9], [-0.9, 0.92], [-1.75, 0.9], [-2.28, 0.84], [-2.42, 0.6], [-2.36, 0.32], [-1.9, 0.27], [1.9, 0.27]];
    const lower = new THREE.Mesh(profileBody(GT, 1.95, x => x > 1.5 ? lerp(1, 0.8, (x - 1.5) / 1.0) : x < -1.8 ? lerp(1, 0.86, (-1.8 - x) / 0.6) : 1), bodyMat); g.add(lower);
    const CAB = [[0.55, 0.88], [0.1, 1.2], [-0.8, 1.26], [-1.4, 1.05], [-1.65, 0.9]];
    const cabin = new THREE.Mesh(profileBody(CAB, 1.62, x => 1 - Math.abs(x + 0.5) * 0.06), glass); g.add(cabin);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.05, 1.45), bodyMat); roof.position.set(-0.6, 1.28, 0); g.add(roof);
    [1, -1].forEach(sd => { const st = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.1, 0.02), green); st.position.set(-0.1, 0.62, 0.99 * sd * 0.985); g.add(st); });
    const grille = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.22, 1.1), black); grille.position.set(2.37, 0.5, 0); g.add(grille);
    [1, -1].forEach(sd => { const hl = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.1, 0.38), new THREE.MeshBasicMaterial({ color: 0xfff6d8 })); hl.position.set(2.3, 0.66, 0.62 * sd); g.add(hl); const tl = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.1, 0.45), new THREE.MeshBasicMaterial({ color: 0xff2020 })); tl.position.set(-2.4, 0.7, 0.6 * sd); g.add(tl); });
    // 屋根の発光バー（アンバー）：交互に点滅
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.1, 1.25), black); bar.position.set(-0.6, 1.36, 0); g.add(bar);
    const lights = [1, -1].map(sd => { const l = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.11, 0.5), new THREE.MeshBasicMaterial({ color: 0xffb000 })); l.position.set(-0.6, 1.42, 0.3 * sd); g.add(l); return l; });
    // 車体の文字
    const nm = new THREE.MeshBasicMaterial({ map: textTex('SAFETY CAR', '#0b3b2a', null, 512, 96, '800 64px sans-serif'), transparent: true });
    [1, -1].forEach(sd => { const d = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.3), nm); d.position.set(0.1, 0.8, 0.99 * sd); d.rotation.y = sd > 0 ? 0 : Math.PI; g.add(d); });
    const rear = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 0.25), nm); rear.position.set(-2.44, 0.55, 0); rear.rotation.y = -Math.PI / 2; g.add(rear);
    const tyre = new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.9 }), rim = new THREE.MeshStandardMaterial({ color: 0xc8ccd4, metalness: 0.3, roughness: 0.4 });
    const wheels = [];
    [[1.5, 0.9], [-1.45, 0.92]].forEach(([x, z]) => [1, -1].forEach(sd => { const wg = new THREE.Group(); wg.position.set(x, 0.4, z * sd); const t = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.32, 20), tyre); t.rotation.x = Math.PI / 2; wg.add(t); const r = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.27, 0.33, 12), rim); r.rotation.x = Math.PI / 2; wg.add(r); g.add(wg); wheels.push(wg); }));
    g.userData = { lights, wheels };
    return g;
  }
  // 回収車（クレーン付き）
  function makeTruck() {
    const g = new THREE.Group(), yellow = new THREE.MeshStandardMaterial({ color: 0xf2c200, roughness: 0.6 }), dk = new THREE.MeshStandardMaterial({ color: 0x222428 });
    const bed = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.5, 2.3), dk); bed.position.set(-0.5, 0.95, 0); g.add(bed);
    const cab = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.7, 2.3), yellow); cab.position.set(2.7, 1.55, 0); g.add(cab);
    const win = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.8, 1.9), new THREE.MeshStandardMaterial({ color: 0x0b1017, metalness: 0.9 })); win.position.set(3.62, 1.9, 0); g.add(win);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.22, 0.22), yellow); arm.position.set(-1.6, 2.7, 0); arm.rotation.z = 0.5; g.add(arm);
    const mast = new THREE.Mesh(new THREE.BoxGeometry(0.3, 1.8, 0.3), yellow); mast.position.set(0.4, 1.9, 0); g.add(mast);
    const beacon = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.2, 0.5), new THREE.MeshBasicMaterial({ color: 0xff8a00 })); beacon.position.set(2.7, 2.5, 0); g.add(beacon);
    [[2.7, 1], [-2.2, 1]].forEach(([x]) => [1, -1].forEach(sd => { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.4, 14), new THREE.MeshStandardMaterial({ color: 0x151515 })); w.rotation.x = Math.PI / 2; w.position.set(x, 0.5, 1.2 * sd); g.add(w); }));
    g.userData = { beacon }; return g;
  }

  function makePerson(color) {
    const g = new THREE.Group();
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.7 });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.2, 1.1, 8), m); body.position.y = 0.95; g.add(body);
    const legs = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.14, 0.6, 8), new THREE.MeshStandardMaterial({ color: 0x222222 })); legs.position.y = 0.3; g.add(legs);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 10, 8), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3 })); head.position.y = 1.68; g.add(head);
    const armL = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.7, 6), m); armL.position.set(0, 1.2, 0.3); g.add(armL);
    const armR = armL.clone(); armR.position.z = -0.3; g.add(armR);
    g.userData = { armL, armR };
    return g;
  }

  // ---------------- シーン構築 ----------------
  function init(container, R) {
    dispose();
    const c = R.c;
    TRACK_W = c.width || 14;
    PIT_FAST = TRACK_W / 2 + 9; PIT_WORK = TRACK_W / 2 + 14.5;
    const G = makeGeo(c, R.track, R.L);
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(1.75, window.devicePixelRatio || 1));
    container.innerHTML = ''; container.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const night = !!c.night;
    const skyCol = new THREE.Color(night ? 0x060a18 : 0x8cc4f0);
    scene.background = skyCol.clone();
    scene.fog = new THREE.Fog(skyCol.clone(), 2500, 9000);
    const camera = new THREE.PerspectiveCamera(50, 4 / 3, 0.5, 9000);

    const hemi = new THREE.HemisphereLight(night ? 0x8090c0 : 0xdfefff, night ? 0x202018 : 0x4a5a30, night ? 0.75 : 0.9);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(night ? 0xfff2d8 : 0xffffff, night ? 0.6 : 1.0);
    sun.position.set(400, 800, 300); scene.add(sun);

    // 範囲
    const samples = [];
    let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    for (let i = 0; i < 420; i++) { const p = G.pos(i / 420); samples.push(p); minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
    const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2, ext = Math.max(maxX - minX, maxZ - minZ);
    const r = rng(hashStr(c.id) + 3);
    const noise = (x, z) => Math.sin(x * 0.004 + 1.3) * Math.cos(z * 0.005 + 0.7) + 0.5 * Math.sin(x * 0.011 + z * 0.009);
    const nearest = (x, z) => { let bd = 1e12, bh = 0; for (const p of samples) { const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < bd) { bd = d; bh = p.y; } } return [Math.sqrt(bd), bh]; };
    const heightAt = (x, z) => { const [d, h] = nearest(x, z); const base = h - 1 + noise(x, z) * (G.amp * 0.25 + 2) * smooth(60, 400, d); return Math.min(h - 0.6, base) * (d < 70 ? 1 : 0) + (d < 70 ? 0 : base) + (d > 450 ? (d - 450) * 0.04 : 0); };

    // 地形
    const size = ext * 2.4, seg = 170;
    const tg = new THREE.PlaneGeometry(size, size, seg, seg); tg.rotateX(-Math.PI / 2);
    const tp = tg.attributes.position; const cols = [];
    const base = new THREE.Color(c.terrain); base.multiplyScalar(night ? 0.45 : 0.72);
    for (let i = 0; i < tp.count; i++) {
      const x = tp.getX(i) + cx, z = tp.getZ(i) + cz;
      tp.setX(i, x); tp.setZ(i, z); tp.setY(i, heightAt(x, z));
      const v = 0.85 + noise(x * 3, z * 3) * 0.1 + r() * 0.06;
      cols.push(base.r * v, base.g * v, base.b * v);
    }
    tg.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3)); tg.computeVertexNormals();
    scene.add(new THREE.Mesh(tg, new THREE.MeshLambertMaterial({ vertexColors: true })));

    // 水面
    if (c.water) {
      const w = new THREE.Mesh(new THREE.CircleGeometry(ext * 0.16, 40), new THREE.MeshStandardMaterial({ color: night ? 0x0a1a30 : 0x2f6fa8, roughness: 0.15, metalness: 0.4 }));
      w.rotation.x = -Math.PI / 2; w.scale.set(1, 0.7, 1);
      // コースから離れた場所を探す
      let best = [cx, cz], bd = 0;
      for (let k = 0; k < 60; k++) { const x = cx + (r() - 0.5) * ext * 0.9, z = cz + (r() - 0.5) * ext * 0.9; const [d] = nearest(x, z); if (d > bd) { bd = d; best = [x, z]; } }
      w.scale.multiplyScalar(Math.min(1, bd / (ext * 0.16)));
      w.position.set(best[0], heightAt(best[0], best[1]) + 0.6, best[1]); scene.add(w);
    }

    // ランオフ・縁石・アスファルト
    const asphaltTex = canvasTex(128, 128, (x, w, h) => { x.fillStyle = '#4a4d52'; x.fillRect(0, 0, w, h); for (let i = 0; i < 2500; i++) { const v = 60 + Math.random() * 40; x.fillStyle = `rgb(${v},${v},${v + 4})`; x.fillRect(Math.random() * w, Math.random() * h, 1.5, 1.5); } x.fillStyle = '#ddd'; x.fillRect(2, 0, 3, h); x.fillRect(w - 5, 0, 3, h); }, true);
    const asphalt = new THREE.MeshStandardMaterial({ map: asphaltTex, roughness: 0.92, metalness: 0.0, color: night ? 0x9a9a9a : 0xffffff });
    const runoffCol = new THREE.Color(night ? 0x3a3a2a : 0xb9b08a);
    scene.add(new THREE.Mesh(ribbon(G, 0, 1, N, -TRACK_W / 2 - 14, TRACK_W / 2 + 14, 0.02, () => [runoffCol.r, runoffCol.g, runoffCol.b]), new THREE.MeshLambertMaterial({ vertexColors: true })));
    const kerb = (len) => Math.floor(len / 4) % 2 ? [0.85, 0.05, 0.05] : [0.95, 0.95, 0.95];
    const kmat = new THREE.MeshLambertMaterial({ vertexColors: true });
    scene.add(new THREE.Mesh(ribbon(G, 0, 1, N * 2, TRACK_W / 2, TRACK_W / 2 + 1.4, 0.09, kerb), kmat));
    scene.add(new THREE.Mesh(ribbon(G, 0, 1, N * 2, -TRACK_W / 2 - 1.4, -TRACK_W / 2, 0.09, kerb), kmat));
    const road = new THREE.Mesh(ribbon(G, 0, 1, N, -TRACK_W / 2, TRACK_W / 2, 0.1), asphalt);
    scene.add(road);

    // 立体交差の橋脚と欄干
    {
      const pierMat = new THREE.MeshStandardMaterial({ color: 0xb9bcc2, roughness: 0.85 });
      G.bridges.forEach(b => {
        for (let k = -8; k <= 8; k += 2) {
          const f = b.f + k / 8 * 0.016 * 0.92, p = G.pos(f), hh = G.BRIDGE_H * G.bump(f);
          if (hh < 1.2) continue;
          [1, -1].forEach(sd => {
            const pier = new THREE.Mesh(new THREE.BoxGeometry(2, hh, 2), pierMat);
            pier.position.set(p.x - Math.sin(p.a) * (TRACK_W / 2 - 1) * sd, p.y - hh / 2, p.z + Math.cos(p.a) * (TRACK_W / 2 - 1) * sd);
            pier.rotation.y = -p.a; scene.add(pier);
          });
        }
      });
    }
    // スタートライン
    const chk = canvasTex(64, 16, (x, w, h) => { for (let i = 0; i < 16; i++) for (let j = 0; j < 4; j++) { x.fillStyle = (i + j) % 2 ? '#000' : '#fff'; x.fillRect(i * 4, j * 4, 4, 4); } });
    const p0 = G.pos(0);
    const line = new THREE.Mesh(new THREE.PlaneGeometry(TRACK_W, 1.6), new THREE.MeshBasicMaterial({ map: chk }));
    line.rotation.set(-Math.PI / 2, 0, -p0.a + Math.PI / 2); line.position.set(p0.x, p0.y + 0.13, p0.z); scene.add(line);
    // グリッドの白線
    for (let i = 0; i < 22; i++) {
      const f = -(i * 8 + 4) / R.L, p = G.pos(f), side = i % 2 ? 1 : -1;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 0.3), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      m.rotation.set(-Math.PI / 2, 0, -p.a + Math.PI / 2);
      m.position.set(p.x - Math.sin(p.a) * side * 3, p.y + 0.13, p.z + Math.cos(p.a) * side * 3); scene.add(m);
    }

    // ===== ピットレーン =====
    // 構成：サーキット本線 →（入口の連絡路）→ ファストレーン → ワーキングレーン（ボックス前）→（出口の連絡路）→ 本線
    // 本線とピットの間にピットウォール、ワーキングレーンの後ろに各チームのガレージ、その上にピットビル
    const PF = PIT_F, edgeOff = TRACK_W / 2 - 3;
    const laneOff = f => {
      if (f < -PF + 0.018) return edgeOff + (PIT_FAST - edgeOff) * smooth01(Math.max(0, (f + PF) / 0.018));
      if (f > PF - 0.018) return edgeOff + (PIT_FAST - edgeOff) * smooth01(Math.max(0, (PF - f) / 0.018));
      return PIT_FAST;
    };
    const concrete = new THREE.MeshLambertMaterial({ vertexColors: true });
    const solid = col => () => [col[0], col[1], col[2]];
    scene.add(new THREE.Mesh(ribbonVar(G, -PF, PF, 300, laneOff, 3.2, 0.1), asphalt));                               // ファストレーン＋連絡路
    scene.add(new THREE.Mesh(ribbon(G, -PF + 0.02, PF - 0.02, 240, PIT_WORK - 3.7, PIT_WORK + 3.7, 0.1, solid([0.6, 0.6, 0.62])), concrete)); // ワーキングレーン
    scene.add(new THREE.Mesh(ribbon(G, -PF + 0.022, PF - 0.022, 240, (PIT_FAST + PIT_WORK) / 2 - 0.1, (PIT_FAST + PIT_WORK) / 2 + 0.1, 0.12, solid([1, 1, 1])), concrete)); // 白線（速度制限ライン）
    scene.add(new THREE.Mesh(ribbonVar(G, -PF, PF, 300, f => laneOff(f) - 3.1, 0.1, 0.12), new THREE.MeshBasicMaterial({ color: 0xf2f2f2 }))); // 連絡路・ファストレーン外側の白線
    const boxF = TEAMS.map((t, i) => -0.028 + i * 0.0052);
    const boxLen = R.L * 0.0052;
    const garageMat = new THREE.MeshStandardMaterial({ color: night ? 0x555a66 : 0xdadde3, roughness: 0.6 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x1a1c20, roughness: 0.9 });
    const GAR_C = PIT_WORK + 3.7 + 6.6;
    const place = (f, off, y, ry) => { const p = G.pos(f); return { x: p.x - Math.sin(p.a) * off, z: p.z + Math.cos(p.a) * off, y: p.y + y, a: p.a }; };
    TEAMS.forEach((t, i) => {
      t.body = t.body || t.color;
      const f = boxF[i], p = G.pos(f);
      const at = (off, y) => place(f, off, y);
      // ボックス枠（チームカラーの線）とピットストップ位置の印
      const q = at(PIT_WORK, 0.13);
      const lineMat = new THREE.MeshBasicMaterial({ color: t.color });
      [[-boxLen * 0.44, 0.35, 7.4], [boxLen * 0.44, 0.35, 7.4]].forEach(([dx, w, d]) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), lineMat); m.rotation.set(-Math.PI / 2, 0, -p.a + Math.PI / 2); m.position.set(q.x + Math.cos(p.a) * dx, q.y, q.z + Math.sin(p.a) * dx); scene.add(m); });
      // ガレージ（奥壁・側壁・屋根・前面のチーム看板）
      const g0 = at(GAR_C, 0), gl = boxLen * 0.94;
      const addBox = (w, h, d, off, y, dx, mat) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); const pp = at(off, y); m.position.set(pp.x + Math.cos(p.a) * dx, pp.y, pp.z + Math.sin(p.a) * dx); m.rotation.y = -p.a; scene.add(m); return m; };
      addBox(gl, 7.2, 0.5, PIT_WORK + 3.7 + 13, 3.6, 0, garageMat);                       // 奥壁
      addBox(0.4, 7.2, 13, GAR_C, 3.6, -gl / 2, garageMat); addBox(0.4, 7.2, 13, GAR_C, 3.6, gl / 2, garageMat); // 側壁
      addBox(gl, 0.5, 13.4, GAR_C, 7.4, 0, new THREE.MeshStandardMaterial({ color: 0x30343c, roughness: 0.7 }));   // 屋根
      addBox(gl - 0.6, 0.12, 12.8, GAR_C, 0.05, 0, new THREE.MeshStandardMaterial({ color: new THREE.Color(t.color).multiplyScalar(0.35), roughness: 0.5 })); // 床（チーム色）
      const sg = textTex ? textTex(t.name.toUpperCase(), '#ffffff', t.color, 512, 96, '800 52px sans-serif') : null;
      const sgn = new THREE.Mesh(new THREE.PlaneGeometry(gl * 0.9, 1.7), new THREE.MeshBasicMaterial({ map: sg })); const sp = at(PIT_WORK + 3.7 + 0.15, 6.4); sgn.position.set(sp.x, sp.y, sp.z); sgn.rotation.y = -p.a + Math.PI; scene.add(sgn);
      // ピットウォールのチーム席（モニターとヘッドセット用デスク）
      const wd = addBox(5, 1.1, 1.2, TRACK_W / 2 + 4.9, 0.55, 0, new THREE.MeshStandardMaterial({ color: 0x2a2d33 }));
      addBox(5, 0.12, 1.3, TRACK_W / 2 + 4.9, 1.15, 0, new THREE.MeshBasicMaterial({ color: t.color }));
    });
    // ピットウォール（本線との間の低い壁）
    {
      const P = [], I = []; let k = 0; const steps = 240, off = TRACK_W / 2 + 4.2;
      for (let i = 0; i <= steps; i++) { const f = -PF + 0.02 + (2 * PF - 0.04) * i / steps, p = G.pos(f); const x = p.x - Math.sin(p.a) * off, z = p.z + Math.cos(p.a) * off; P.push(x, p.y, z, x, p.y + 1.0, z); if (i < steps) { I.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); } k += 2; }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setIndex(I); g.computeVertexNormals();
      scene.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xcfd2d8, side: THREE.DoubleSide, roughness: 0.8 })));
    }
    // ピットビル（ガレージの上のコントロール・ホスピタリティ階）
    {
      const f0 = (boxF[0] + boxF[boxF.length - 1]) / 2, p = G.pos(f0), pp = place(f0, GAR_C, 11.2);
      const win = canvasTex(256, 64, (x, w, h) => { x.fillStyle = '#16202e'; x.fillRect(0, 0, w, h); for (let i = 0; i < 24; i++) { x.fillStyle = night ? '#ffd98a' : '#7fb3dc'; x.fillRect(4 + i * 10.5, 14, 7, 28); } }, true);
      win.repeat.set(Math.max(2, Math.round(boxLen * TEAMS.length / 60)), 1);
      const bld = new THREE.Mesh(new THREE.BoxGeometry(boxLen * (TEAMS.length + 0.4), 7, 15), new THREE.MeshStandardMaterial({ map: win, roughness: 0.5, metalness: 0.2 }));
      bld.position.set(pp.x, pp.y, pp.z); bld.rotation.y = -p.a; scene.add(bld);
      const rf = new THREE.Mesh(new THREE.BoxGeometry(boxLen * (TEAMS.length + 0.6), 0.6, 16), new THREE.MeshStandardMaterial({ color: 0x30343c })); rf.position.set(pp.x, pp.y + 3.8, pp.z); rf.rotation.y = -p.a; scene.add(rf);
    }
    // ピット入口・出口の標識と、出口の信号（赤/緑）
    {
      const signs = [['PIT IN', -PF + 0.004, '#1d6fe0'], ['PIT OUT', PF - 0.02, '#1d6fe0']];
      signs.forEach(([txt, f, col]) => { const p = G.pos(f), pp = place(f, TRACK_W / 2 + 2, 2.6); const m = new THREE.Mesh(new THREE.PlaneGeometry(4, 1.2), new THREE.MeshBasicMaterial({ map: textTex(txt, '#fff', col, 256, 80, '800 44px sans-serif') })); m.position.set(pp.x, pp.y, pp.z); m.rotation.y = -p.a + Math.PI / 2 * 0 + Math.PI; scene.add(m); const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 2.6, 6), darkMat); pole.position.set(pp.x, pp.y - 1.3, pp.z); scene.add(pole); });
      const lim = place(-PF + 0.02, PIT_FAST - 3.8, 2.4), pl = G.pos(-PF + 0.02);
      const limM = new THREE.Mesh(new THREE.CircleGeometry(0.9, 24), new THREE.MeshBasicMaterial({ map: canvasTex(128, 128, (x, w, h) => { x.fillStyle = '#fff'; x.beginPath(); x.arc(64, 64, 62, 0, 7); x.fill(); x.strokeStyle = '#d00'; x.lineWidth = 14; x.beginPath(); x.arc(64, 64, 52, 0, 7); x.stroke(); x.fillStyle = '#111'; x.font = '900 56px sans-serif'; x.textAlign = 'center'; x.fillText('80', 64, 84); }) }));
      limM.position.set(lim.x, lim.y, lim.z); limM.rotation.y = -pl.a + Math.PI; scene.add(limM);
      const ex = place(PF - 0.022, PIT_FAST + 3.6, 3.4), pe = G.pos(PF - 0.022);
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 3.4, 6), darkMat); post.position.set(ex.x, ex.y - 1.7, ex.z); scene.add(post);
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.3, 0.5), darkMat); head.position.set(ex.x, ex.y + 0.3, ex.z); head.rotation.y = -pe.a; scene.add(head);
      S_exitLight = new THREE.Mesh(new THREE.CircleGeometry(0.22, 12), new THREE.MeshBasicMaterial({ color: 0x00d040 })); S_exitLight.position.set(ex.x - Math.sin(pe.a) * 0.01, ex.y + 0.6, ex.z); S_exitLight.rotation.y = -pe.a + Math.PI / 2 * 0; scene.add(S_exitLight);
    }

    // ===== アクティベーションゾーンと検出ポイント（2026年：ストレートモード／オーバーテイクモード）=====
    R.prof.zones.forEach(z => {
      const mk = (idx, col, hex, label, boardOff) => {
        const f = idx / R.prof.K, p = G.pos(f);
        const line = new THREE.Mesh(new THREE.PlaneGeometry(TRACK_W, 0.55), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.8 }));
        line.rotation.set(-Math.PI / 2, 0, -p.a + Math.PI / 2); line.position.set(p.x, p.y + 0.14, p.z); scene.add(line);
        if (label) {
          const bp = place(f, boardOff, 3.4);
          const board = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 1.2), new THREE.MeshBasicMaterial({ map: textTex(label, '#ffffff', hex, 320, 90, '800 44px sans-serif'), side: THREE.DoubleSide }));
          board.position.set(bp.x, bp.y, bp.z); board.rotation.y = -p.a - Math.PI / 2; scene.add(board);
          const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 3.4, 6), darkMat); pole.position.set(bp.x, bp.y - 1.7, bp.z); scene.add(pole);
        }
      };
      mk(z.det, 0x2a7fff, '#1f6fe0', `検出ポイント ${z.n + 1}`, -(TRACK_W / 2 + 3.5));
      mk(z.a0, 0x18c060, '#10a050', `ACTIVATION ${z.n + 1}`, -(TRACK_W / 2 + 3.5));
      mk(z.a1, 0xe02020, '#c01818', null, 0);
    });

    // グランドスタンド（観客）
    const crowdTex = canvasTex(256, 64, (x, w, h) => { x.fillStyle = '#333'; x.fillRect(0, 0, w, h); for (let i = 0; i < 1400; i++) { x.fillStyle = `hsl(${Math.random() * 360},60%,${40 + Math.random() * 30}%)`; x.fillRect(Math.random() * w, Math.random() * h, 2, 2); } }, true);
    const standMat = new THREE.MeshStandardMaterial({ map: crowdTex, roughness: 0.9 });
    const standF = [-0.02, 0, 0.02, 0.25, 0.5, 0.75];
    standF.forEach(f => {
      const p = G.pos(f), side = f === 0 || Math.abs(f) < 0.03 ? 1 : (r() < 0.5 ? 1 : -1);
      const off = TRACK_W / 2 + 26;
      const st = new THREE.Mesh(new THREE.BoxGeometry(60, 10, 12), standMat);
      st.position.set(p.x - Math.sin(p.a) * off * side, p.y + 5, p.z + Math.cos(p.a) * off * side);
      st.rotation.y = -p.a; st.rotation.x = side * 0.35; scene.add(st);
    });

    const mtx = new THREE.Matrix4();

    // ---- バリア・市街地 ----
    const STREET = ['MON', 'SIN', 'AZE', 'LVG', 'MIA', 'MAD'];
    const isStreet = STREET.includes(c.id);
    const wallTex = canvasTex(256, 32, (x, w, h) => { x.fillStyle = '#d9d9d9'; x.fillRect(0, 0, w, h); for (let i = 0; i < 8; i++) { x.fillStyle = i % 2 ? '#c00' : '#ddd'; } x.fillStyle = TEAMS[0].color; x.fillRect(0, h - 6, w, 6); x.fillStyle = '#333'; x.font = 'bold 18px sans-serif'; x.fillText('PIT WALL 26', 20, 20); x.fillText('FORMULA', 150, 20); }, true);
    const wallMat = new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.8, side: THREE.DoubleSide });
    const fenceMat = new THREE.MeshBasicMaterial({ color: 0x9aa0a8, transparent: true, opacity: 0.22, side: THREE.DoubleSide });
    function wall(off, h, y0, mat, skipPit) {
      const P = [], UV = [], I = []; let len = 0, prev = null, k = 0;
      const segs = [];
      if (skipPit) { segs.push([0.045, 0.955]); } else segs.push([0, 1]);
      segs.forEach(([f0, f1]) => {
        const steps = Math.round(N * (f1 - f0));
        for (let i = 0; i <= steps; i++) {
          const f = f0 + (f1 - f0) * i / steps, p = G.pos(f);
          const x = p.x - Math.sin(p.a) * off, z = p.z + Math.cos(p.a) * off;
          if (prev) len += Math.hypot(x - prev[0], z - prev[1]); prev = [x, z];
          P.push(x, p.y + y0, z, x, p.y + y0 + h, z); UV.push(len / 30, 0, len / 30, 1);
          if (i < steps) I.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
          k += 2;
        }
        prev = null;
      });
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2)); g.setIndex(I); g.computeVertexNormals();
      scene.add(new THREE.Mesh(g, mat));
    }
    const wOff = isStreet ? TRACK_W / 2 + 4 : TRACK_W / 2 + 26;
    wall(wOff, 1.1, 0, wallMat, false);
    wall(-wOff, 1.1, 0, wallMat, true);
    wall(wOff, 3.5, 1.1, fenceMat, false);
    wall(-wOff, 3.5, 1.1, fenceMat, true);
    if (isStreet) {
      const bTex = canvasTex(64, 128, (x, w, h) => { x.fillStyle = night ? '#1a1c24' : '#b8b4aa'; x.fillRect(0, 0, w, h); for (let yy = 6; yy < h; yy += 12) for (let xx = 4; xx < w; xx += 10) { x.fillStyle = night ? (Math.random() < 0.55 ? '#ffd98a' : '#2a2c34') : (Math.random() < 0.5 ? '#6f8fa8' : '#58708a'); x.fillRect(xx, yy, 6, 7); } }, true);
      const bMat = new THREE.MeshStandardMaterial({ map: bTex, roughness: 0.7 });
      const nB = 420, bld = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), bMat, nB); let nb = 0;
      for (let k = 0; k < nB * 5 && nb < nB; k++) {
        const x = cx + (r() - 0.5) * size * 0.8, z = cz + (r() - 0.5) * size * 0.8;
        const [d] = nearest(x, z); if (d < 30 || d > 600) continue;
        const bw = 15 + r() * 30, bh = 10 + r() * (c.id === 'MON' ? 45 : c.id === 'LVG' || c.id === 'SIN' ? 110 : 40);
        mtx.compose(new THREE.Vector3(x, heightAt(x, z) + bh / 2, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, r() * 3, 0)), new THREE.Vector3(bw, bh, 15 + r() * 25));
        bld.setMatrixAt(nb++, mtx);
      }
      bld.count = nb; scene.add(bld);
    }

    // 木
    const treeCount = 700;
    const trees = new THREE.InstancedMesh(new THREE.ConeGeometry(3.2, 11, 6), new THREE.MeshLambertMaterial({ color: night ? 0x0f2a12 : 0x2c5a26 }), treeCount);
    const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.4, 0.5, 3, 5), new THREE.MeshLambertMaterial({ color: 0x4a3420 }), treeCount);
    let placed = 0;
    for (let k = 0; k < treeCount * 4 && placed < treeCount; k++) {
      const x = cx + (r() - 0.5) * size * 0.9, z = cz + (r() - 0.5) * size * 0.9;
      const [d] = nearest(x, z); if (d < 45 || (isStreet && d < 600 && r() < 0.85)) continue;
      const s = 0.7 + r() * 0.9, y = heightAt(x, z);
      mtx.makeScale(s, s, s); mtx.setPosition(x, y + 6.5 * s, z); trees.setMatrixAt(placed, mtx);
      mtx.makeScale(s, s, s); mtx.setPosition(x, y + 1.5 * s, z); trunks.setMatrixAt(placed, mtx);
      placed++;
    }
    trees.count = trunks.count = placed; scene.add(trees, trunks);

    // ナイトレースの照明柱
    if (night) {
      const poleMat = new THREE.MeshBasicMaterial({ color: 0xfff6d0 });
      for (let i = 0; i < 70; i++) {
        const p = G.pos(i / 70), side = i % 2 ? 1 : -1, off = TRACK_W / 2 + 9;
        const pole = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.2, 4), poleMat);
        pole.position.set(p.x - Math.sin(p.a) * off * side, p.y + 14, p.z + Math.cos(p.a) * off * side); pole.rotation.y = -p.a; scene.add(pole);
      }
    }

    // マシン
    const cars = new Map();
    R.cars.forEach(car => { const m = makeCar(car); scene.add(m); cars.set(car, m); });
    // セーフティカー
    const sc = makeSafetyCar(); sc.visible = false; scene.add(sc);

    // ピットクルー（プレイヤーチームのボックス）
    const ti = TEAMS.indexOf(R.cars.find(c => c.player).team);
    // ピットクルー：自チーム用1セット（常にボックスに待機）＋ 他チーム用3セット（ピットストップ中の車に合わせて移動）
    const crewSets = [];
    for (let k = 0; k < 4; k++) {
      const col = k === 0 ? R.cars.find(c => c.player).team.color : TEAMS[k].color;
      const persons = []; for (let i = 0; i < 12; i++) { const p = makePerson(i < 8 ? col : 0xcccccc); p.visible = k === 0; scene.add(p); persons.push(p); }
      crewSets.push({ persons, team: k === 0 ? R.cars.find(c => c.player).team : null, active: false });
    }
    const crew = crewSets[0].persons;

    // 雨
    const rainN = 2500, rp = new Float32Array(rainN * 3);
    for (let i = 0; i < rainN; i++) { rp[i * 3] = (Math.random() - 0.5) * 160; rp[i * 3 + 1] = Math.random() * 60; rp[i * 3 + 2] = (Math.random() - 0.5) * 160; }
    const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.BufferAttribute(rp, 3));
    const rain = new THREE.Points(rg, new THREE.PointsMaterial({ color: 0xaabbdd, size: 0.25, transparent: true, opacity: 0.7 }));
    scene.add(rain);

    // 煙（ロックアップ・クラッシュ）
    const SN = 520, spos = new Float32Array(SN * 3).fill(-9999), scol = new Float32Array(SN * 3), svel = new Float32Array(SN * 3), slife = new Float32Array(SN), smax = new Float32Array(SN);
    const sgeo = new THREE.BufferGeometry(); sgeo.setAttribute('position', new THREE.BufferAttribute(spos, 3)); sgeo.setAttribute('color', new THREE.BufferAttribute(scol, 3));
    const puffTex = canvasTex(64, 64, (x, w, h) => { const gr = x.createRadialGradient(32, 32, 2, 32, 32, 30); gr.addColorStop(0, 'rgba(255,255,255,.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = gr; x.fillRect(0, 0, w, h); });
    const smokePts = new THREE.Points(sgeo, new THREE.PointsMaterial({ size: 3.4, map: puffTex, vertexColors: true, transparent: true, opacity: 0.6, depthWrite: false }));
    smokePts.frustumCulled = false; scene.add(smokePts);
    const smoke = { spos, scol, svel, slife, smax, sgeo, n: 0, last: performance.now() };

    // トラックサイドカメラの位置
    const tvCams = [];
    for (let i = 0; i < 18; i++) { const f = i / 18, p = G.pos(f), side = i % 2 ? 1 : -1, off = TRACK_W / 2 + 30; tvCams.push({ f, x: p.x - Math.sin(p.a) * off * side, y: p.y + 9, z: p.z + Math.cos(p.a) * off * side }); }

    S = { renderer, scene, camera, G, cars, sc, crew, crewSets, smoke, wallOff: wOff, TW: TRACK_W, rain, tvCams, boxF, ti, laneOff, cx, cz, ext, container, mode: 'chase', focus: 'p0', orbit: { a: 0.6, d: 1, drag: null }, camPos: new THREE.Vector3(cx, ext, cz + ext), camLook: new THREE.Vector3(cx, 0, cz), asphalt, skyCol, night, labels: null, lastWet: -1 };
    setupInput(renderer.domElement);
    resize();
    return S;
  }

  function setupInput(el) {
    let last = null;
    el.addEventListener('pointerdown', e => { last = [e.clientX, e.clientY]; el.setPointerCapture(e.pointerId); });
    el.addEventListener('pointermove', e => { if (!last || !S) return; S.orbit.a -= (e.clientX - last[0]) * 0.008; S.orbit.d = Math.max(0.15, Math.min(2.2, S.orbit.d * (1 + (e.clientY - last[1]) * 0.004))); last = [e.clientX, e.clientY]; });
    el.addEventListener('pointerup', () => last = null);
    el.addEventListener('wheel', e => { if (!S) return; e.preventDefault(); S.orbit.d = Math.max(0.15, Math.min(2.2, S.orbit.d * (1 + e.deltaY * 0.001))); }, { passive: false });
  }

  function resize() {
    if (!S) return;
    const w = S.container.clientWidth, h = S.container.clientHeight || w * 0.75;
    S.renderer.setSize(w, h, false);
    S.renderer.domElement.style.width = '100%'; S.renderer.domElement.style.height = '100%';
    S.camera.aspect = w / h; S.camera.updateProjectionMatrix();
  }

  // 車の位置（ピット中はピットレーン上でボックスに停止）
  function carPlace(R, car, idx) {
    const G = S.G;
    if (car.pitTimer > 0) {
      // ピットレーンの経路：入口の連絡路 → ファストレーン → ボックス前（ワーキングレーン）→ ファストレーン → 出口の連絡路
      const fb = S.boxF[TEAMS.indexOf(car.team)];
      const el = car.pitTotal - car.pitTimer, laneT = (car.pitTotal - car.pitStationary) / 2;
      const PF = PIT_F, lo = S.laneOff, apr = 0.008;
      let f, stationary = false, pf = -1;
      const offAt = ff => {
        let o = lo(ff);
        if (ff > fb - apr && ff <= fb) o += (PIT_WORK - o) * smooth01((ff - (fb - apr)) / apr);
        else if (ff > fb && ff < fb + apr) o = PIT_WORK + (o - PIT_WORK) * smooth01((ff - fb) / apr);
        return o;
      };
      if (el < laneT) f = -PF + (fb + PF) * (el / laneT);
      else if (el < laneT + car.pitStationary) { f = fb; stationary = true; pf = (el - laneT) / car.pitStationary; }
      else f = fb + (PF - fb) * ((el - laneT - car.pitStationary) / laneT);
      const o = stationary ? PIT_WORK : offAt(f), f2 = f + 0.0006, o2 = stationary ? PIT_WORK : offAt(f2);
      const p = G.pos(f), q = G.pos(f2);
      const x = p.x - Math.sin(p.a) * o, z = p.z + Math.cos(p.a) * o, x2 = q.x - Math.sin(q.a) * o2, z2 = q.z + Math.cos(q.a) * o2;
      const a = stationary ? p.a : Math.atan2(z2 - z, x2 - x);
      return { x, y: p.y + 0.1, z, a, slope: 0, stationary, pf, near: Math.abs(f - fb) < 0.009 };
    }
    const f = car.dist / R.L;
    const p = G.pos(f), p2 = G.pos(f + 4 / R.L);
    // 横位置はシミュレーション側のライン取り（スリップ・仕掛け・ディフェンス）をそのまま使う
    const lat = car.lat || 0;
    const yaw = (typeof effectiveSpeed === 'function' && effectiveSpeed() > 3) ? 0 : Math.atan2(car.latV || 0, Math.max(10, typeof spAt === 'function' ? spAt(car) : 50)); // 横移動中は車体を少し振る（高倍速では振らない）
    return { x: p.x - Math.sin(p.a) * lat, y: p.y + 0.1, z: p.z + Math.cos(p.a) * lat, a: p.a, yaw, slope: Math.atan2(p2.y - p.y, 4) };
  }

  // 煙のパーティクル
  function emitSmoke(x, y, z, n, dark, spread) {
    const sm = S.smoke;
    for (let k = 0; k < n; k++) {
      const i = sm.n++ % sm.slife.length;
      sm.spos[i * 3] = x + (Math.random() - 0.5) * 0.6; sm.spos[i * 3 + 1] = y; sm.spos[i * 3 + 2] = z + (Math.random() - 0.5) * 0.6;
      sm.svel[i * 3] = (Math.random() - 0.5) * (spread || 1.2); sm.svel[i * 3 + 1] = 0.8 + Math.random() * 1.4; sm.svel[i * 3 + 2] = (Math.random() - 0.5) * (spread || 1.2);
      sm.slife[i] = sm.smax[i] = 1.2 + Math.random() * 1.4;
      const c = dark ? 0.28 : 0.92; sm.scol[i * 3] = sm.scol[i * 3 + 1] = sm.scol[i * 3 + 2] = c;
    }
  }
  function stepSmoke() {
    const sm = S.smoke, now = performance.now(), dt = Math.min(0.1, (now - sm.last) / 1000); sm.last = now;
    for (let i = 0; i < sm.slife.length; i++) {
      if (sm.slife[i] <= 0) { sm.spos[i * 3 + 1] = -9999; continue; }
      sm.slife[i] -= dt; sm.spos[i * 3] += sm.svel[i * 3] * dt; sm.spos[i * 3 + 1] += sm.svel[i * 3 + 1] * dt; sm.spos[i * 3 + 2] += sm.svel[i * 3 + 2] * dt;
      sm.svel[i * 3 + 1] *= 0.985; const f = Math.max(0, sm.slife[i] / sm.smax[i]); const base = sm.scol[i * 3] > 0.5 ? 1 : 0.3; sm.scol[i * 3] = sm.scol[i * 3 + 1] = sm.scol[i * 3 + 2] = base * f;
    }
    sm.sgeo.attributes.position.needsUpdate = true; sm.sgeo.attributes.color.needsUpdate = true;
  }

  // クラッシュ現場：大破した車・散らばる破片・黄旗を振るマーシャル・回収車。時間経過で片付けられる
  function updateWreck(R, car, i, m, carScale) {
    const G = S.G, age = R.time - car.outAt, crash = car.reason === 'クラッシュ';
    if (!car._wreck) {
      const fr = car.crashFrac != null ? car.crashFrac : (((car.dist / R.L) % 1) + 1) % 1, p = G.pos(fr), side = car.crashSide || 1;
      const rr = rng(i * 977 + 13), r1 = rr(), r2 = rr(), r3 = rr();
      const off = side * (crash ? Math.min(S.TW / 2 + 4.5 + r1 * 1.5, S.wallOff - 2.4) : S.TW / 2 + 0.6);
      const px = p.x - Math.sin(p.a) * off, pz = p.z + Math.cos(p.a) * off;
      const flipped = crash && r3 < 0.12;
      const pose = { x: px, y: p.y + (flipped ? 0.75 : 0.05), z: pz, rx: flipped ? Math.PI : 0, ry: -(p.a + side * (crash ? 0.5 + r1 * 1.2 : 0.12)), rz: crash && r2 < 0.3 ? 0.45 * side : 0 };
      const grp = new THREE.Group(); S.scene.add(grp);
      // 破片
      if (crash) {
        const mats = [new THREE.MeshStandardMaterial({ color: car.team.body || car.team.color }), new THREE.MeshStandardMaterial({ color: 0x15161a })];
        for (let k = 0; k < 7; k++) { const sz = 0.15 + rr() * 0.5; const d = new THREE.Mesh(new THREE.BoxGeometry(sz * (1 + rr()), 0.04 + rr() * 0.05, sz), mats[k % 2]); const ang = rr() * 6.28, rad = 1.5 + rr() * 7; d.position.set(px + Math.cos(ang) * rad - Math.sin(p.a) * -off * 0, p.y + 0.05, pz + Math.sin(ang) * rad); d.rotation.y = rr() * 6; grp.add(d); }
        const w = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.35, 14), new THREE.MeshStandardMaterial({ color: 0x141414 })); w.rotation.x = Math.PI / 2; w.position.set(px + Math.cos(p.a) * (4 + rr() * 6), p.y + 0.36, pz + Math.sin(p.a) * (4 + rr() * 6)); grp.add(w);
      }
      // マーシャル（コース外側で黄旗）と上流の黄旗ポスト
      const mkMarshal = (f, offs) => { const q = G.pos(f), mm = makePerson(0xff6a00); mm.position.set(q.x - Math.sin(q.a) * offs, q.y, q.z + Math.cos(q.a) * offs); mm.rotation.y = -q.a + (side > 0 ? -Math.PI / 2 : Math.PI / 2); const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.6, 4), new THREE.MeshStandardMaterial({ color: 0x555555 })); pole.position.set(0.15, 1.9, 0.4); mm.add(pole); const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.55), new THREE.MeshBasicMaterial({ color: 0xffd400, side: THREE.DoubleSide })); flag.position.set(0.15, 2.45, 0.8); mm.add(flag); mm.userData.flag = flag; grp.add(mm); return mm; };
      const marshals = [mkMarshal(fr - 8 / R.L, side * (S.TW / 2 + 6)), mkMarshal(fr + 10 / R.L, side * (S.TW / 2 + 6)), mkMarshal(fr - 140 / R.L, side * (S.TW / 2 + 3.2))];
      const truck = makeTruck(); truck.position.set(px + Math.cos(p.a) * 7 - Math.sin(p.a) * off * 0.1, p.y, pz + Math.sin(p.a) * 7); truck.rotation.y = -p.a + (side > 0 ? 0.25 : -0.25); grp.add(truck);
      car._wreck = { grp, pose, marshals, truck, crash, px, pz, py: p.y, a: p.a };
    }
    const w = car._wreck;
    w.grp.visible = true;
    // 時間経過：0〜38秒は現場、16秒以降は回収車、38秒で車を撤去、55秒で回収車・マーシャルも撤収
    m.visible = age < 38;
    m.position.set(w.pose.x, w.pose.y, w.pose.z); m.rotation.set(w.pose.rx, w.pose.ry, w.pose.rz); m.scale.setScalar(carScale);
    w.truck.visible = age > 16 && age < 55;
    w.marshals.forEach((mm, k) => { mm.visible = age < 58; if (mm.userData.flag) mm.userData.flag.rotation.z = Math.sin(performance.now() / 160 + k) * 0.5; mm.children[mm.children.length - 1].visible = true; });
    w.truck.userData.beacon.material.color.set(Math.floor(performance.now() / 250) % 2 ? 0xff8a00 : 0x5a3000);
    if (w.crash && age < 24 && Math.random() < 0.8) emitSmoke(w.pose.x, w.pose.y + 0.4, w.pose.z, 1, true, 0.8);
    car._p3 = { x: w.pose.x, y: w.pose.y, z: w.pose.z, a: w.a };
  }

  function focusCar(R, ord) {
    if (S.focus === 'leader') return ord.find(c => !c.out) || ord[0];
    if (S.focus.startsWith('code:')) { const c = R.cars.find(x => x.d.code === S.focus.slice(5)); if (c) return c; }
    const pl = R.cars.filter(c => c.player).sort((a, b) => a.pIdx - b.pIdx);
    const c = pl[S.focus === 'p1' ? 1 : 0];
    return c.out ? (ord.find(x => !x.out) || c) : c;
  }

  function render(R, ord, labelCanvas) {
    if (!S) return;
    const { scene, camera, cars } = S;
    const now = performance.now() / 1000;
    // 路面の濡れ具合
    const wq = Math.round(R.wet * 20);
    if (wq !== S.lastWet) {
      S.lastWet = wq;
      S.asphalt.roughness = 0.92 - R.wet * 0.75; S.asphalt.metalness = R.wet * 0.35;
      S.asphalt.color.setScalar((S.night ? 0.6 : 1) * (1 - R.wet * 0.45));
      const sky = S.skyCol.clone().lerp(new THREE.Color(S.night ? 0x05070c : 0x5a6470), Math.min(1, R.rainNow * 1.4));
      scene.background = sky; scene.fog.color = sky;
    }
    const camDist = S.camera.position.distanceTo(S.camLook);
    const carScale = S.mode === 'heli' || S.mode === 'top' ? Math.max(1, Math.min(14, camDist / 70)) : 1;
    ord.forEach((car, i) => {
      const m = cars.get(car);
      if (car.out) { updateWreck(R, car, i, m, carScale); return; }
      if (car._wreck) { car._wreck.grp.visible = false; }
      m.visible = true;
      const p = carPlace(R, car, i);
      m.position.set(p.x, p.y, p.z);
      m.rotation.set(0, -(p.a + (p.yaw || 0)), p.slope);
      m.scale.setScalar(carScale);
      const spin = car.pitTimer > 0 && car._lastPitSpin ? 0 : (R.L / car.curLT) * 0.05;
      m.userData.wheels.forEach(w => w.rotation.z -= spin);
      const showTyre = p.stationary && p.pf > 0.5 ? car.newTyre : car.tyre;
      m.userData.bandMat.color.set(COMPOUNDS[showTyre].color);
      // アクティブエアロ：ストレートモードで前後ウイングのフラップが開く
      m.userData.rearFlap.rotation.z = lerp(-0.45, -0.04, car.aero || 0); m.userData.frontFlap.rotation.z = lerp(0.45, 0.05, car.aero || 0);
      m.userData.rainLight.material.color.set(R.wet > 0.12 ? (Math.floor(now * 3) % 2 ? 0xff1010 : 0x7a0000) : 0x300000);
      // ロックアップ：フロントタイヤから白煙
      if (car.lock && R.time < car.lock.until && Math.random() < 0.9) { const fx = Math.cos(p.a), fz = Math.sin(p.a), nx = -Math.sin(p.a), nz = Math.cos(p.a); [0.82, -0.82].forEach(sd => emitSmoke(p.x + fx * 1.7 + nx * sd, p.y + 0.3, p.z + fz * 1.7 + nz * sd, 2, false, 1.6)); }
      car._p3 = p;
    });
    if (S_exitLight) S_exitLight.material.color.set(R.sc && R.sc.type === 'SC' ? 0xe01010 : 0x00d040); // ピット出口信号
    stepSmoke();
    // SC
    if (R.sc && R.sc.type === 'SC') {
      const lead = ord.find(c => !c.out && !c.finished && c.pitTimer <= 0);
      if (lead) { const p = S.G.pos(lead.dist / R.L + 38 / R.L); S.sc.position.set(p.x, p.y + 0.1, p.z); S.sc.rotation.set(0, -p.a, 0); S.sc.visible = true; S.sc.scale.setScalar(carScale); S.sc.userData.lights.forEach((l, k) => l.material.color.set((Math.floor(now * 5) + k) % 2 ? 0xffb000 : 0x3a2400)); S.sc.userData.wheels.forEach(w => w.rotation.z -= 0.4); }
    } else S.sc.visible = false;

    // ピットクルー（自チームは常に待機、他チームはピットストップ中の車のボックスへ）
    {
      const spots = [];
      [[1.7, 1], [1.7, -1], [-1.65, 1], [-1.65, -1]].forEach(([lx, s]) => { spots.push([lx, s * 1.8]); spots.push([lx + 0.7, s * 2.4]); });
      spots.push([4.2, 0], [-3.6, 0], [0, 3.4], [2.5, -3.2]);
      const scl = S.mode === 'heli' || S.mode === 'top' ? Math.min(carScale, 4) : 1;
      const placeCrew = (set, team, working) => {
        const bp = S.G.pos(S.boxF[TEAMS.indexOf(team)]);
        const ax = -Math.sin(bp.a), az = Math.cos(bp.a), dx = Math.cos(bp.a), dz = Math.sin(bp.a);
        const bx = bp.x + ax * PIT_WORK, bz = bp.z + az * PIT_WORK;
        set.persons.forEach((p, i) => {
          const [lx, lz] = spots[i]; const away = working ? 0 : 1;
          const ox = lx + (lx > 0 ? 1 : -1) * away * 0.5, oz = lz + (lz >= 0 ? 1 : -1) * away * 4 + (lz === 0 ? -away * 6 : 0);
          p.visible = true; p.position.set(bx + dx * ox + ax * oz, bp.y + 0.1, bz + dz * ox + az * oz);
          p.rotation.y = -bp.a + (lz > 0 ? -Math.PI / 2 : lz < 0 ? Math.PI / 2 : 0);
          const k = working ? Math.sin(now * 14 + i) * 0.4 : 0; p.userData.armL.rotation.x = k; p.userData.armR.rotation.x = -k; p.scale.setScalar(scl);
        });
      };
      const pitCars = R.cars.filter(c => c.pitTimer > 0 && c._p3 && c._p3.near);
      const workingTeams = new Set(pitCars.map(c => c.team));
      placeCrew(S.crewSets[0], S.crewSets[0].team, workingTeams.has(S.crewSets[0].team));
      const others = [...workingTeams].filter(t => t !== S.crewSets[0].team).slice(0, 3);
      S.crewSets.slice(1).forEach((set, i) => { const t = others[i]; if (t) { set.team = t; placeCrew(set, t, true); } else { set.persons.forEach(p => p.visible = false); set.team = null; } });
    }

    // カメラ
    const fc = focusCar(R, ord);
    const fp = fc._p3 || fc._parked || { x: S.cx, y: 0, z: S.cz, a: 0 };
    const fwd = new THREE.Vector3(Math.cos(fp.a), 0, Math.sin(fp.a));
    let wantPos, wantLook;
    if (S.mode === 'chase') {
      const d = 13 * S.orbit.d + 3;
      if (fc.pitTimer <= 0 && !fc.out) {
        // コースの中心線に沿って「車の後ろ」と「少し前」を決める（高倍速でも曲がり角でカメラがうねらない）
        const fr = fc.dist / R.L, pb = S.G.pos(fr - d / R.L), pl = S.G.pos(fr + 9 / R.L), lat = (fc.lat || 0);
        wantPos = new THREE.Vector3(pb.x - Math.sin(pb.a) * lat * 0.7, pb.y + 3.2 + d * 0.15, pb.z + Math.cos(pb.a) * lat * 0.7);
        wantLook = new THREE.Vector3(pl.x - Math.sin(pl.a) * lat, pl.y + 1.2, pl.z + Math.cos(pl.a) * lat);
      } else {
        wantPos = new THREE.Vector3(fp.x, fp.y + 3.2 + d * 0.15, fp.z).addScaledVector(fwd, -d);
        wantLook = new THREE.Vector3(fp.x, fp.y + 1.2, fp.z).addScaledVector(fwd, 8);
      }
    } else if (S.mode === 'tv') {
      const f = ((fc.dist / R.L) % 1 + 1) % 1;
      let best = S.tvCams[0], bd = 9;
      for (const cam of S.tvCams) { let d = f - cam.f; if (d < -0.5) d += 1; if (d > 0.5) d -= 1; if (Math.abs(d + 0.012) < bd) { bd = Math.abs(d + 0.012); best = cam; } }
      if (fc.pitTimer > 0) best = { x: fp.x - Math.sin(fp.a) * -20 + Math.cos(fp.a) * 30, y: fp.y + 8, z: fp.z + Math.cos(fp.a) * -20 + Math.sin(fp.a) * 30 };
      wantPos = new THREE.Vector3(best.x, best.y, best.z);
      wantLook = new THREE.Vector3(fp.x, fp.y + 0.8, fp.z);
      camera.fov = Math.max(8, Math.min(50, wantPos.distanceTo(wantLook) * 0.35));
      camera.updateProjectionMatrix();
    } else if (S.mode === 'top') { // 俯瞰（真上からコース全体）
      const H = S.ext * 0.95 * S.orbit.d / Math.tan(25 * Math.PI / 180) * 0.62;
      wantLook = new THREE.Vector3(S.cx, 0, S.cz);
      wantPos = new THREE.Vector3(S.cx, H, S.cz + H * 0.02);
    } else { // heli
      S.orbit.a += 0.0006;
      const R0 = S.ext * 0.85 * S.orbit.d;
      wantLook = new THREE.Vector3(S.cx + (fp.x - S.cx) * 0.3, 0, S.cz + (fp.z - S.cz) * 0.3);
      wantPos = new THREE.Vector3(wantLook.x + Math.cos(S.orbit.a) * R0, R0 * 0.75, wantLook.z + Math.sin(S.orbit.a) * R0);
    }
    if (S.mode !== 'tv' && camera.fov !== 50) { camera.fov = 50; camera.updateProjectionMatrix(); }
    if (S.mode === 'chase' && fc.pitTimer <= 0 && !fc.out) {
      S.camPos.copy(wantPos); S.camLook.copy(wantLook); S.camOff = null;   // 経路上の位置をそのまま使う（遅れ・うねりなし）
    } else if (S.mode === 'chase') {
      // ピット・リタイア時のみ、車に対する相対位置をなめらかに追従
      const carV = new THREE.Vector3(fp.x, fp.y, fp.z);
      const off = wantPos.clone().sub(carV), lo = wantLook.clone().sub(carV);
      if (!S.camOff || S._snap) { S.camOff = off; S.lookOff = lo; }
      S.camOff.lerp(off, 0.12); S.lookOff.lerp(lo, 0.2);
      S.camPos.copy(carV).add(S.camOff); S.camLook.copy(carV).add(S.lookOff);
    } else {
      const k = S.mode === 'tv' ? 1 : 0.15;
      S.camPos.lerp(wantPos, S._snap ? 1 : k); S.camLook.lerp(wantLook, S._snap ? 1 : (S.mode === 'tv' ? 0.5 : 0.25));
    }
    S._snap = false;
    camera.position.copy(S.camPos); camera.lookAt(S.camLook);
    const cd = S.camPos.distanceTo(S.camLook);
    scene.fog.near = 2500 - R.rainNow * 2350 + cd * 0.9; scene.fog.far = 9000 - R.rainNow * 8000 + cd * 1.5;

    // 雨
    S.rain.visible = R.rainNow > 0.02;
    if (S.rain.visible) {
      const a = S.rain.geometry.attributes.position; const n = Math.floor(a.count * Math.min(1, R.rainNow * 1.3));
      for (let i = 0; i < a.count; i++) { let y = a.getY(i) - 1.6; if (y < 0) y += 60; a.setY(i, i < n ? y : -999); }
      a.needsUpdate = true; S.rain.position.set(camera.position.x, camera.position.y - 30, camera.position.z);
    }
    S.renderer.render(scene, camera);

    // ラベル
    if (labelCanvas) {
      const ctx = labelCanvas.getContext('2d');
      const w = labelCanvas.width = labelCanvas.clientWidth * 2, h = labelCanvas.height = labelCanvas.clientHeight * 2;
      ctx.clearRect(0, 0, w, h);
      ctx.font = 'bold 22px sans-serif';
      ord.forEach((car, i) => {
        if (car.out) return;
        if (!(car.player || i < 3 || car === fc)) return;
        const p = car._p3; if (!p) return;
        const v = new THREE.Vector3(p.x, p.y + 2.2 * carScale, p.z).project(camera);
        if (v.z > 1 || Math.abs(v.x) > 1.1 || Math.abs(v.y) > 1.1) return;
        const x = (v.x + 1) / 2 * w, y = (1 - v.y) / 2 * h;
        const label = `${i + 1} ${car.d.code}`;
        const tw = ctx.measureText(label).width + 12;
        ctx.fillStyle = 'rgba(0,0,0,.75)'; ctx.fillRect(x - tw / 2, y - 30, tw, 28);
        ctx.fillStyle = car.team.color; ctx.fillRect(x - tw / 2, y - 30, 5, 28);
        ctx.fillStyle = '#fff'; ctx.fillText(label, x - tw / 2 + 9, y - 9);
      });
    }
  }

  function setMode(m) { if (S) { S.mode = m; S._snap = true; S.orbit.d = 1; } }
  function setFocus(f) { if (S) { S.focus = f; S._snap = true; } }

  function dispose() {
    if (!S) return;
    S.renderer.dispose(); S.scene.traverse(o => { if (o.geometry) o.geometry.dispose(); });
    S.renderer.domElement.remove(); S = null;
  }

  // ---------------- 表彰台の背景（サーキットごとに変わる）----------------
  // sky: [上, 下]、night: 夜景、ground: 地面の色、crowd: 観客席の色、flag: 国旗の配色（上から/左から）、items: 背景の構成要素
  const PODIUM_SCENES = {
    AUS: { sky: ['#4f9fe0', '#d3ecfa'], ground: '#4a6a4a', crowd: '#ffc400', flag: ['#00247d', '#ffffff', '#cc0000'], items: ['lake', 'city:#90a8c0:46', 'palms'] },
    CHN: { sky: ['#8aa0b4', '#e0e6ea'], ground: '#6a6e72', crowd: '#e03030', flag: ['#d92020', '#d92020', '#ffde00'], items: ['city:#9aa4ae:60', 'forest'] },
    JPN: { sky: ['#6fb2e8', '#e4f2fb'], ground: '#4f7a4a', crowd: '#ffffff', flag: ['#ffffff', '#ffffff', '#d40028'], items: ['mountains:#58805e:0', 'forest', 'ferris'] },
    BHR: { sky: ['#74b0e4', '#ece8da'], ground: '#9a8a62', crowd: '#e0a020', flag: ['#cc0001', '#ffffff', '#010066'], items: ['twin', 'forest', 'city:#a8b4be:34'] },
    MIA: { sky: ['#4fb6e8', '#fbd9b8'], ground: '#b8b8b0', crowd: '#ff7ac0', flag: ['#bf0a30', '#ffffff', '#002868'], items: ['harbor', 'palms', 'city:#e0a8cc:50'] },
    CAN: { sky: ['#6aa6dc', '#dce8f4'], ground: '#5a6a5a', crowd: '#e02020', flag: ['#e02020', '#ffffff', '#e02020'], items: ['city:#7e8c9a:70', 'lake', 'forest'] },
    MON: { sky: ['#3f90d8', '#d2e8f6'], ground: '#a8a8a0', crowd: '#e02020', flag: ['#ce1126', '#ffffff', '#ffffff'], items: ['hillbuildings', 'harbor', 'palms'] },
    ESP: { sky: ['#68b0ee', '#f2e0bc'], ground: '#a88e68', crowd: '#ffcc00', flag: ['#c60b1e', '#ffc400', '#c60b1e'], items: ['hills:#b49a6a', 'palms'] },
    AUT: { sky: ['#68b4f4', '#e8f4fc'], ground: '#4f7a4a', crowd: '#ffffff', flag: ['#ed2939', '#ffffff', '#ed2939'], items: ['mountains:#5f829e:1', 'forest'] },
    GBR: { sky: ['#8ea4ba', '#dadde2'], ground: '#4a6a48', crowd: '#cdd5e6', flag: ['#012169', '#ffffff', '#c8102e'], items: ['forest', 'hills:#587a54'] },
    BEL: { sky: ['#869ab0', '#d4dbe0'], ground: '#3a5a3a', crowd: '#ffd000', flag: ['#000000', '#fdda24', '#ef3340'], items: ['forest', 'hills:#2e5a3a'] },
    HUN: { sky: ['#6cb0ea', '#e9eee8'], ground: '#6a7a3a', crowd: '#2f9a3f', flag: ['#ce2939', '#ffffff', '#477050'], items: ['hills:#8a9a4a', 'forest'] },
    NED: { sky: ['#6cb6f0', '#eaf0ea'], ground: '#d4c690', crowd: '#ff7a00', flag: ['#ae1c28', '#ffffff', '#21468b'], items: ['dunes', 'forest'] },
    ITA: { sky: ['#68aeee', '#f0f0e2'], ground: '#4a6a3a', crowd: '#e10600', flag: ['#009246', '#ffffff', '#ce2b37'], items: ['forest', 'hills:#6a8a4a'] },
    MAD: { sky: ['#7ab4ea', '#f2dfc0'], ground: '#b8a888', crowd: '#ff4d4d', flag: ['#c60b1e', '#ffc400', '#c60b1e'], items: ['city:#cbb89c:40', 'hills:#b49a6a'] },
    AZE: { sky: ['#6aa6dc', '#eadcc4'], ground: '#b0a090', crowd: '#00a0d0', flag: ['#00b5e2', '#ef3340', '#509e2f'], items: ['oldwalls', 'flame', 'city:#c8b08a:36', 'harbor'] },
    SIN: { night: true, sky: ['#03051a', '#1c2248'], ground: '#1a1d2a', crowd: '#ff5060', flag: ['#ef3340', '#ffffff', '#ffffff'], items: ['city:#5fa8d8:80', 'sands', 'lights'] },
    USA: { sky: ['#4a9ae4', '#f2dcb8'], ground: '#a89870', crowd: '#c8102e', flag: ['#bf0a30', '#ffffff', '#002868'], items: ['startower', 'hills:#a89060', 'forest'] },
    MEX: { sky: ['#68acea', '#f1e4d0'], ground: '#8a7a5a', crowd: '#00a060', flag: ['#006847', '#ffffff', '#ce1126'], items: ['mountains:#8a6a4a:0', 'city:#c08a60:30'] },
    BRA: { sky: ['#58b2ea', '#e4f0dc'], ground: '#4a7a46', crowd: '#ffdf00', flag: ['#009c3b', '#ffdf00', '#002776'], items: ['hills:#2f7a3f', 'forest', 'city:#a8b4a0:34'] },
    LVG: { night: true, sky: ['#02020c', '#2e1036'], ground: '#1a1620', crowd: '#ff4fd0', flag: ['#bf0a30', '#ffffff', '#002868'], items: ['strip', 'city:#ff5fd0:70', 'lights'] },
    QAT: { night: true, sky: ['#030818', '#1c2c54'], ground: '#9a8860', crowd: '#a01846', flag: ['#8a1538', '#ffffff', '#8a1538'], items: ['desert', 'city:#e6c466:56', 'lights'] },
    ABU: { night: true, sky: ['#0b0e30', '#6a4482'], ground: '#2a2c3a', crowd: '#e8e8f4', flag: ['#00732f', '#ffffff', '#ff0000'], items: ['hotel', 'city:#aab0d0:50', 'harbor', 'lights'] },
  };
  function buildPodiumScenery(scene, c, ctrl) {
    const sc = PODIUM_SCENES[c.id] || PODIUM_SCENES.AUS, night = !!sc.night;
    // 空：縦グラデーション
    const sky = canvasTex(4, 256, (x, w, h) => { const g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, sc.sky[0]); g.addColorStop(1, sc.sky[1]); x.fillStyle = g; x.fillRect(0, 0, w, h); });
    scene.background = sky; scene.fog = new THREE.Fog(new THREE.Color(sc.sky[1]), 45, 170);
    ctrl.hemi.color.set(night ? 0x8a9ae0 : 0xffffff); ctrl.hemi.groundColor.set(night ? 0x201828 : 0x6a6a60); ctrl.hemi.intensity = night ? 0.55 : 0.95;
    ctrl.spots.forEach(sp => sp.intensity = ctrl.base = night ? 1.5 : 0.9);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), new THREE.MeshLambertMaterial({ color: sc.ground })); ground.rotation.x = -Math.PI / 2; ground.position.y = -0.05; scene.add(ground);
    let seed = 0; for (const ch of c.id) seed = seed * 31 + ch.charCodeAt(0); const rnd = rng(seed + 11);
    const lam = col => new THREE.MeshLambertMaterial({ color: col }), basic = col => new THREE.MeshBasicMaterial({ color: col });
    const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); scene.add(m); return m; };
    const winTex = (col, nightMode) => canvasTex(64, 128, (x, w, h) => { x.fillStyle = nightMode ? '#0a0c18' : col; x.fillRect(0, 0, w, h); for (let yy = 6; yy < h; yy += 12) for (let xx = 5; xx < w; xx += 12) { x.fillStyle = nightMode ? (rnd() < 0.6 ? col : '#1a1c30') : (rnd() < 0.5 ? 'rgba(255,255,255,.55)' : 'rgba(30,50,80,.55)'); x.fillRect(xx, yy, 7, 7); } }, true);

    // 観客席（ステージの後ろ）：段になった客席、国旗、横断幕
    {
      const crowd = canvasTex(256, 64, (x, w, h) => { x.fillStyle = '#2a2a30'; x.fillRect(0, 0, w, h); for (let i = 0; i < 700; i++) { const t = rnd(); x.fillStyle = t < 0.6 ? sc.crowd : `hsl(${rnd() * 360},40%,${40 + rnd() * 25}%)`; x.beginPath(); x.arc(rnd() * w, rnd() * h, 2.4, 0, 7); x.fill(); } }, true);
      const cm = new THREE.MeshLambertMaterial({ map: crowd });
      for (let k = 0; k < 4; k++) add(new THREE.BoxGeometry(70, 1.4, 3.2), cm, 0, 1 + k * 1.5, -12 - k * 2.6);
      const VERT = ['ITA', 'MEX', 'BEL', 'CAN'];
      const flagTex = canvasTex(96, 64, (x, w, h) => {
        const [fa, fb, fc] = sc.flag, id = c.id; x.fillStyle = '#fff'; x.fillRect(0, 0, w, h);
        if (id === 'JPN') { x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.fillStyle = '#d40028'; x.beginPath(); x.arc(w / 2, h / 2, 17, 0, 7); x.fill(); }
        else if (id === 'MON' || id === 'SIN') { x.fillStyle = fa; x.fillRect(0, 0, w, h / 2); x.fillStyle = '#fff'; x.fillRect(0, h / 2, w, h / 2); if (id === 'SIN') { x.fillStyle = '#fff'; x.beginPath(); x.arc(18, 16, 8, 0, 7); x.fill(); x.fillStyle = fa; x.beginPath(); x.arc(21, 16, 7, 0, 7); x.fill(); } }
        else if (id === 'CHN') { x.fillStyle = '#de2910'; x.fillRect(0, 0, w, h); x.fillStyle = '#ffde00'; x.font = '900 26px sans-serif'; x.fillText('★', 8, 28); }
        else if (id === 'USA' || id === 'LVG') { for (let i = 0; i < 7; i++) { x.fillStyle = i % 2 ? '#fff' : '#bf0a30'; x.fillRect(0, i * h / 7, w, h / 7 + 1); } x.fillStyle = '#002868'; x.fillRect(0, 0, w * 0.45, h * 4 / 7); }
        else if (id === 'GBR') { x.fillStyle = '#012169'; x.fillRect(0, 0, w, h); x.fillStyle = '#fff'; x.fillRect(w * 0.4, 0, w * 0.2, h); x.fillRect(0, h * 0.38, w, h * 0.24); x.fillStyle = '#c8102e'; x.fillRect(w * 0.44, 0, w * 0.12, h); x.fillRect(0, h * 0.43, w, h * 0.14); }
        else if (id === 'ABU') { x.fillStyle = '#00732f'; x.fillRect(0, 0, w, h / 3); x.fillStyle = '#fff'; x.fillRect(0, h / 3, w, h / 3); x.fillStyle = '#000'; x.fillRect(0, 2 * h / 3, w, h / 3); x.fillStyle = '#ff0000'; x.fillRect(0, 0, w * 0.25, h); }
        else if (id === 'BHR') { for (let i = 0; i < 8; i++) { x.fillStyle = i % 2 ? '#fff' : '#cc0001'; x.fillRect(0, i * h / 8, w, h / 8 + 1); } x.fillStyle = '#010066'; x.fillRect(0, 0, w * 0.5, h * 0.5); x.fillStyle = '#ffcc00'; x.beginPath(); x.arc(w * 0.25, h * 0.25, 8, 0, 7); x.fill(); }
        else if (id === 'BRA') { x.fillStyle = '#009c3b'; x.fillRect(0, 0, w, h); x.fillStyle = '#ffdf00'; x.beginPath(); x.moveTo(w / 2, 4); x.lineTo(w - 8, h / 2); x.lineTo(w / 2, h - 4); x.lineTo(8, h / 2); x.fill(); x.fillStyle = '#002776'; x.beginPath(); x.arc(w / 2, h / 2, 11, 0, 7); x.fill(); }
        else if (id === 'QAT') { x.fillStyle = '#8a1538'; x.fillRect(0, 0, w, h); x.fillStyle = '#fff'; x.beginPath(); x.moveTo(0, 0); x.lineTo(w * 0.3, 0); for (let i = 0; i < 9; i++) x.lineTo(w * (i % 2 ? 0.3 : 0.4), (i + 1) * h / 9); x.lineTo(0, h); x.fill(); }
        else if (VERT.includes(id)) { x.fillStyle = fa; x.fillRect(0, 0, w / 3, h); x.fillStyle = fb; x.fillRect(w / 3, 0, w / 3, h); x.fillStyle = fc; x.fillRect(2 * w / 3, 0, w / 3 + 1, h); }
        else { x.fillStyle = fa; x.fillRect(0, 0, w, h / 3); x.fillStyle = fb; x.fillRect(0, h / 3, w, h / 3); x.fillStyle = fc; x.fillRect(0, 2 * h / 3, w, h / 3 + 1); }
      });
      for (let i = -9; i <= 9; i++) { const fx = i * 3.6; add(new THREE.CylinderGeometry(0.05, 0.05, 6, 5), basic(0xcccccc), fx, 3, -10.2); const fl = add(new THREE.PlaneGeometry(1.9, 1.25), new THREE.MeshBasicMaterial({ map: flagTex, side: THREE.DoubleSide }), fx + 0.95, 5.5, -10.2); fl.userData.wave = i; ctrl.flags.push(fl); }
    }
    const buildings = (color, hmax, zs, spread, count, nightMode) => {
      const classes = [0, 1, 2].map(k => { const t = winTex(color, nightMode); t.repeat.set(2, 1 + k * 1.2); return nightMode ? new THREE.MeshBasicMaterial({ map: t }) : new THREE.MeshLambertMaterial({ map: t }); });
      for (let i = 0; i < count; i++) {
        const k = Math.floor(rnd() * 3), h = hmax * (0.3 + 0.7 * rnd()) * (0.6 + k * 0.25), w = 4 + rnd() * 7, d = 4 + rnd() * 6;
        add(new THREE.BoxGeometry(w, h, d), classes[k], -spread + (2 * spread) * i / count + (rnd() - 0.5) * 3, h / 2, zs - rnd() * 14);
      }
    };
    const mountains = (col, snow, z, count, hmax) => { for (let i = 0; i < count; i++) { const h = hmax * (0.5 + rnd() * 0.5), r = h * (0.7 + rnd() * 0.5); add(new THREE.ConeGeometry(r, h, 6), lam(col), -80 + 160 * i / count + (rnd() - 0.5) * 8, h / 2, z - rnd() * 20); if (snow) add(new THREE.ConeGeometry(r * 0.32, h * 0.3, 6), lam(0xf4f6fa), -80 + 160 * i / count, h * 0.86, z); } };
    const trees = (col, z, count, spreadX) => { const g = new THREE.ConeGeometry(2.2, 8, 6), m = lam(col); for (let i = 0; i < count; i++) { const s = 0.7 + rnd() * 1.1; const t = add(g, m, (rnd() - 0.5) * spreadX, 4 * s, z - rnd() * 40); t.scale.setScalar(s); } };
    const lights = () => { for (let i = 0; i < 40; i++) add(new THREE.SphereGeometry(0.18, 6, 6), basic(i % 3 === 0 ? 0xff5060 : i % 3 === 1 ? 0xffe070 : 0x70d0ff), -30 + i * 1.5, 8 + Math.sin(i * 0.5) * 1.2, -11.5); };
    const water = (col, z, w, d) => add(new THREE.BoxGeometry(w, 0.06, d), new THREE.MeshLambertMaterial({ color: col }), 0, 0.02, z);
    const yachts = (n, z) => { for (let i = 0; i < n; i++) { const x = -34 + i * (68 / n) + rnd() * 4; add(new THREE.BoxGeometry(6, 1.4, 2), lam(0xf4f4f6), x, 1, z - rnd() * 6); add(new THREE.BoxGeometry(3, 1.2, 1.8), lam(0xdadde4), x + 0.5, 2.3, z - rnd() * 0.1 - 3); add(new THREE.CylinderGeometry(0.06, 0.06, 7, 5), lam(0xcccccc), x - 1.4, 5, z - 3); } };
    const palms = () => { for (let i = 0; i < 14; i++) { const x = -34 + i * 5 + rnd() * 2, z = -16 - rnd() * 6, h = 6 + rnd() * 3; add(new THREE.CylinderGeometry(0.2, 0.3, h, 6), lam(0x7a5a3a), x, h / 2, z); for (let k = 0; k < 6; k++) { const lf = add(new THREE.ConeGeometry(0.5, 3.2, 4), lam(0x2e8a3a), x + Math.cos(k * 1.05) * 1.3, h + 0.2, z + Math.sin(k * 1.05) * 1.3); lf.rotation.set(Math.sin(k * 1.05) * 1.2, 0, -Math.cos(k * 1.05) * 1.2); } } };
    sc.items.forEach(it => {
      const [kind, a, b] = it.split(':');
      if (kind === 'city') buildings(a, +b || 40, -24, 48, 26, night);
      else if (kind === 'mountains') mountains(a, +b, -90, 14, 55);
      else if (kind === 'hills') { for (let i = 0; i < 9; i++) { const r = 18 + rnd() * 16; const h = add(new THREE.SphereGeometry(r, 12, 8), lam(a), -70 + i * 18 + rnd() * 6, -r * 0.55, -48 - rnd() * 20); h.scale.y = 0.7; } }
      else if (kind === 'forest') trees(night ? 0x0a2010 : 0x2c5a30, -28, 60, 120);
      else if (kind === 'dunes') { for (let i = 0; i < 8; i++) { const r = 14 + rnd() * 10; const d = add(new THREE.SphereGeometry(r, 12, 8), lam(0xdccb95), -60 + i * 17, -r * 0.6, -34 - rnd() * 14); d.scale.y = 0.55; } trees(0x3a6a3a, -50, 18, 100); }
      else if (kind === 'desert') { for (let i = 0; i < 8; i++) { const r = 16 + rnd() * 10; const d = add(new THREE.SphereGeometry(r, 12, 8), lam(night ? 0x6a5a3a : 0xd8bf88), -60 + i * 17, -r * 0.62, -40 - rnd() * 16); d.scale.y = 0.5; } }
      else if (kind === 'lake') water(night ? 0x0b1f33 : 0x3a7fb8, -22, 90, 22);
      else if (kind === 'harbor') { water(night ? 0x0b1f33 : 0x2f78b0, -24, 90, 20); yachts(9, -24); }
      else if (kind === 'palms') palms();
      else if (kind === 'lights') lights();
      else if (kind === 'ferris') { const R0 = 13, cx = 20, cy = 15, cz = -34; const ring = add(new THREE.TorusGeometry(R0, 0.25, 6, 40), lam(0xf0f0f4), cx, cy, cz); for (let k = 0; k < 14; k++) { const an = k * Math.PI * 2 / 14; add(new THREE.BoxGeometry(0.1, R0 * 2, 0.1), lam(0xe0e0e8), cx, cy, cz).rotation.z = an; add(new THREE.BoxGeometry(1.4, 1.1, 1.1), basic(k % 2 ? 0xff5a5a : 0x5ab0ff), cx + Math.cos(an) * R0, cy + Math.sin(an) * R0, cz); } add(new THREE.CylinderGeometry(0.3, 0.9, cy, 6), lam(0xdadae2), cx, cy / 2, cz); }
      else if (kind === 'flame') { [[-8, 42], [2, 36], [12, 30]].forEach(([x, h]) => { const t = add(new THREE.CylinderGeometry(1.2, 4.2, h, 4), new THREE.MeshBasicMaterial({ map: canvasTex(32, 64, (g, w, hh) => { const gr = g.createLinearGradient(0, hh, 0, 0); gr.addColorStop(0, '#7a1020'); gr.addColorStop(0.6, '#ff6a20'); gr.addColorStop(1, '#ffd060'); g.fillStyle = gr; g.fillRect(0, 0, w, hh); }) }), x * 1.3, h / 2, -40); t.scale.x = 0.7; }); }
      else if (kind === 'twin') { [-6, 6].forEach(x => { add(new THREE.CylinderGeometry(2.6, 3.4, 70, 12), night ? basic(0xd8e4f0) : lam(0xc8d6e4), x * 2.2 + 18, 35, -46); add(new THREE.CylinderGeometry(0.2, 1.4, 10, 8), lam(0xe8eef6), x * 2.2 + 18, 75, -46); }); add(new THREE.BoxGeometry(14, 1.4, 1.6), lam(0xc8d6e4), 18, 42, -46); }
      else if (kind === 'startower') { add(new THREE.CylinderGeometry(0.6, 1.3, 42, 8), lam(0xcfd4dc), -18, 21, -44); const star = add(new THREE.CylinderGeometry(4.2, 4.2, 0.7, 5), basic(0xe8e8ff), -18, 43.5, -44); star.rotation.x = Math.PI / 2; }
      else if (kind === 'hotel') { const dome = add(new THREE.SphereGeometry(16, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshBasicMaterial({ map: canvasTex(64, 64, (g, w, h) => { const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#6a2fd8'); gr.addColorStop(0.5, '#ff3fa0'); gr.addColorStop(1, '#28d0ff'); g.fillStyle = gr; g.fillRect(0, 0, w, h); }) }), 14, 0, -36); dome.scale.y = 0.7; }
      else if (kind === 'sands') { [-10, 0, 10].forEach(x => add(new THREE.BoxGeometry(7, 34, 9), night ? basic(0x9ab4d8) : lam(0xb8c8dc), 18 + x * 1.1, 17, -40)); add(new THREE.BoxGeometry(44, 2.6, 8), night ? basic(0xc8dcf0) : lam(0xd0dce8), 18, 35.5, -40); }
      else if (kind === 'strip') { for (let i = 0; i < 9; i++) { const h = 24 + rnd() * 30; add(new THREE.BoxGeometry(7, h, 7), new THREE.MeshBasicMaterial({ color: new THREE.Color().setHSL(0.75 + rnd() * 0.25, 0.9, 0.5) }), -40 + i * 10, h / 2, -26 - rnd() * 6); } add(new THREE.CylinderGeometry(3.6, 1.4, 20, 8), basic(0x40e0ff), 24, 10, -44); }
      else if (kind === 'hillbuildings') { for (let i = 0; i < 34; i++) { const h = 6 + rnd() * 9, x = -48 + i * 2.9 + rnd(), y0 = rnd() * 10; add(new THREE.BoxGeometry(3 + rnd() * 2, h, 3.5), lam([0xe8d6b8, 0xf0e4cc, 0xd9b99a, 0xf4efe4][i % 4]), x, y0 + h / 2, -30 - y0 * 1.2); } }
      else if (kind === 'oldwalls') { add(new THREE.BoxGeometry(60, 6, 2), lam(0xcdb48a), -8, 3, -20); for (let i = 0; i < 12; i++) add(new THREE.BoxGeometry(1.6, 1.4, 2.4), lam(0xcdb48a), -36 + i * 5.5, 6.7, -20); add(new THREE.CylinderGeometry(2, 2.4, 11, 10), lam(0xd6bf94), 22, 5.5, -22); }
    });
    return sc;
  }

  // ---------------- 表彰台のドライバー（体格・レーシングスーツ・キャップ。実在の人物の顔には似せない）----------------
  function makeDriverFigure(car) {
    const team = car.team, d = car.d, g = new THREE.Group();
    let h = 7; for (const ch of d.code) h = (h * 31 + ch.charCodeAt(0)) | 0; h = Math.abs(h);
    const skin = [0xf1c9a5, 0xe3b08a, 0xc88a64, 0x8d5a3a, 0xf6d6bd][h % 5], hair = [0x1a120c, 0x3a2a1a, 0x6a4a2a, 0xb89a5a, 0x2a2a2a][(h >> 3) % 5];
    const suit = new THREE.MeshStandardMaterial({ color: team.body || team.color, roughness: 0.65 });
    const trim = new THREE.MeshStandardMaterial({ color: team.color2, roughness: 0.5 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.7 });
    const skinM = new THREE.MeshStandardMaterial({ color: skin, roughness: 0.6 });
    const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); g.add(m); return m; };
    [1, -1].forEach(s => {                       // 脚・ブーツ
      add(new THREE.CylinderGeometry(0.095, 0.085, 0.52, 10), suit, 0, 0.5, 0.12 * s);
      add(new THREE.BoxGeometry(0.28, 0.12, 0.13), dark, 0.05, 0.06, 0.12 * s);
      add(new THREE.BoxGeometry(0.02, 0.5, 0.03), trim, 0.09, 0.5, 0.12 * s);
    });
    add(new THREE.CylinderGeometry(0.2, 0.17, 0.3, 12), suit, 0, 0.98, 0);          // 腰
    const torso = add(new THREE.CylinderGeometry(0.21, 0.19, 0.5, 14), suit, 0, 1.3, 0); torso.scale.z = 1.35;
    add(new THREE.BoxGeometry(0.02, 0.5, 0.36), trim, 0.2, 1.3, 0);                 // 胸の配色
    add(new THREE.CylinderGeometry(0.2, 0.2, 0.05, 14), dark, 0, 1.06, 0).scale.z = 1.3; // ベルト
    [1, -1].forEach(s => add(new THREE.SphereGeometry(0.095, 10, 8), suit, 0, 1.5, 0.27 * s));  // 肩
    add(new THREE.CylinderGeometry(0.06, 0.07, 0.1, 8), skinM, 0, 1.58, 0);          // 首
    const head = add(new THREE.SphereGeometry(0.145, 18, 14), skinM, 0.01, 1.74, 0); head.scale.set(0.95, 1.08, 0.92);
    const cap = add(new THREE.SphereGeometry(0.153, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.52), new THREE.MeshStandardMaterial({ color: team.color2, roughness: 0.6 }), 0.01, 1.76, 0); cap.scale.set(0.97, 1.05, 0.94);
    add(new THREE.BoxGeometry(0.18, 0.02, 0.2), new THREE.MeshStandardMaterial({ color: team.color2, roughness: 0.6 }), 0.14, 1.77, 0);   // キャップのつば
    add(new THREE.SphereGeometry(0.155, 14, 8, 0, Math.PI * 2, Math.PI * 0.52, Math.PI * 0.2), new THREE.MeshStandardMaterial({ color: hair, roughness: 0.9 }), 0.0, 1.76, 0).scale.set(0.97, 1.05, 0.94); // 髪
    [1, -1].forEach(s => { add(new THREE.SphereGeometry(0.014, 8, 8), dark, 0.13, 1.74, 0.05 * s); add(new THREE.SphereGeometry(0.03, 8, 8), skinM, 0.0, 1.73, 0.145 * s); }); // 目・耳
    add(new THREE.BoxGeometry(0.03, 0.045, 0.03), skinM, 0.145, 1.71, 0);            // 鼻
    // 腕（肩を支点に回転。アニメーションから userData.armL / armR を動かす）
    const mkArm = s => { const arm = new THREE.Group(); arm.position.set(0, 1.5, 0.3 * s);
      const up = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.055, 0.34, 8), suit); up.position.y = -0.17; arm.add(up);
      const lo = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.045, 0.32, 8), suit); lo.position.y = -0.5; arm.add(lo);
      const gl = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 8), dark); gl.position.y = -0.69; arm.add(gl);
      const st = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.6, 0.02), trim); st.position.set(0.055, -0.33, 0); arm.add(st);
      g.add(arm); return arm; };
    g.userData = { armL: mkArm(1), armR: mkArm(-1) };
    return g;
  }

  // ---------------- 表彰式 ----------------
  let P = null;
  function podium(canvas, top, circuit) {
    if (P) { P.stop = true; P.renderer.dispose(); }
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    renderer.setPixelRatio(Math.min(1.75, window.devicePixelRatio || 1));
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 400);
    const hemi = new THREE.HemisphereLight(0x8899ff, 0x221111, 0.6); scene.add(hemi);
    const spots = [];
    [-4, 0, 4].forEach((x, i) => { const s = new THREE.SpotLight(0xfff4e0, 1.6, 40, 0.35, 0.5); s.position.set(x, 14, 8); s.target.position.set(x, 1, 0); scene.add(s, s.target); spots.push(s); });
    // ステージ
    const ctrl = { hemi, spots, flags: [], base: 1.3 };
    buildPodiumScenery(scene, circuit, ctrl);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 22), new THREE.MeshStandardMaterial({ color: 0x1a1d26, roughness: 0.4, metalness: 0.3 }));
    floor.rotation.x = -Math.PI / 2; scene.add(floor);
    const bd = canvasTex(1024, 256, (x, w, h) => { const g = x.createLinearGradient(0, 0, w, 0); g.addColorStop(0, '#2a0008'); g.addColorStop(0.5, '#e10600'); g.addColorStop(1, '#2a0008'); x.fillStyle = g; x.fillRect(0, 0, w, h); x.fillStyle = '#fff'; x.font = 'italic 900 90px sans-serif'; x.textAlign = 'center'; x.fillText(circuit.name, w / 2, 120); x.font = '700 44px sans-serif'; x.fillText('PIT WALL 26 · PODIUM', w / 2, 200); });
    const back = new THREE.Mesh(new THREE.PlaneGeometry(13, 3.3), new THREE.MeshBasicMaterial({ map: bd })); back.position.set(0, 8.2, -8); scene.add(back);
    // 表彰台
    const blocks = [{ i: 1, x: -3.4, h: 1.3 }, { i: 0, x: 0, h: 1.9 }, { i: 2, x: 3.4, h: 0.9 }];
    const people = [];
    blocks.forEach(b => {
      const car = top[b.i]; if (!car) return;
      const numTex = canvasTex(128, 128, (x, w, h) => { x.fillStyle = '#eee'; x.fillRect(0, 0, w, h); x.fillStyle = '#111'; x.font = '900 90px sans-serif'; x.textAlign = 'center'; x.fillText(b.i + 1, w / 2, 100); });
      const mats = [0, 0, 0, 0, 1, 0].map(k => k ? new THREE.MeshStandardMaterial({ map: numTex }) : new THREE.MeshStandardMaterial({ color: 0xe8e8e8 }));
      const box = new THREE.Mesh(new THREE.BoxGeometry(3.2, b.h, 2.4), mats); box.position.set(b.x, b.h / 2, 0); scene.add(box);
      const p = makeDriverFigure(car); p.position.set(b.x, b.h, 0); p.scale.setScalar(1.08); scene.add(p);
      const bottle = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, 0.45, 8), new THREE.MeshStandardMaterial({ color: 0x0f4a1f, metalness: 0.5 }));
      p.add(bottle); bottle.position.set(0.35, 1.6, 0.35);
      if (b.i === 0) { const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.08, 0.6, 12), new THREE.MeshStandardMaterial({ color: 0xffd700, metalness: 0.9, roughness: 0.2 })); tr.position.set(-0.3, 2.1, -0.3); p.add(tr); }
      const nameTex = canvasTex(512, 96, (x, w, h) => { x.fillStyle = car.team.color; x.fillRect(0, 0, 10, h); x.fillStyle = 'rgba(0,0,0,.6)'; x.fillRect(10, 0, w, h); x.fillStyle = '#fff'; x.font = '800 44px sans-serif'; x.fillText(car.d.name, 24, 46); x.fillStyle = '#ccc'; x.font = '500 28px sans-serif'; x.fillText(car.team.name, 24, 82); });
      const name = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.6), new THREE.MeshBasicMaterial({ map: nameTex, transparent: true })); name.position.set(b.x, Math.min(0.45, b.h * 0.3), 1.22); scene.add(name);
      people.push({ p, b, bottle });
    });
    // 紙吹雪・シャンパン
    const CN = 900, cp = new Float32Array(CN * 3), cc = new Float32Array(CN * 3), cv = [];
    for (let i = 0; i < CN; i++) { cp[i * 3] = (Math.random() - 0.5) * 20; cp[i * 3 + 1] = 10 + Math.random() * 20; cp[i * 3 + 2] = (Math.random() - 0.5) * 8; const col = new THREE.Color().setHSL(Math.random(), 0.9, 0.6); cc.set([col.r, col.g, col.b], i * 3); cv.push(0.02 + Math.random() * 0.04); }
    const cg = new THREE.BufferGeometry(); cg.setAttribute('position', new THREE.BufferAttribute(cp, 3)); cg.setAttribute('color', new THREE.BufferAttribute(cc, 3));
    const conf = new THREE.Points(cg, new THREE.PointsMaterial({ size: 0.18, vertexColors: true })); scene.add(conf);
    const SN = 600, sp = new Float32Array(SN * 3).fill(-99), svel = new Float32Array(SN * 3), slife = new Float32Array(SN);
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    const spray = new THREE.Points(sg, new THREE.PointsMaterial({ size: 0.09, color: 0xfff3c0, transparent: true, opacity: 0.85 })); scene.add(spray);
    let si = 0;
    P = { renderer, stop: false };
    const t0 = performance.now();
    const me = P;
    function frame() {
      if (me.stop || !canvas.isConnected || !document.getElementById('podium').classList.contains('active')) return;
      const t = (performance.now() - t0) / 1000;
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (canvas.width !== Math.floor(w * renderer.getPixelRatio())) { renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
      const d = Math.max(11, 24 - t * 2.4) * (camera.aspect < 1.2 ? 1.45 : 1);
      camera.position.set(Math.sin(t * 0.15) * 4, 3.4 + d * 0.13, d); camera.lookAt(0, 4.4, 0);
      spots.forEach((s, i) => s.intensity = ctrl.base + Math.sin(t * 2 + i) * 0.3);
      ctrl.flags.forEach(f => { f.rotation.y = Math.sin(t * 3 + f.userData.wave) * 0.35; });
      people.forEach(({ p, b, bottle }) => {
        const k = t > 1.5 ? Math.sin(t * 5 + b.i) * 0.6 : 0;
        p.userData.armL.rotation.x = Math.PI * 0.85 + k * 0.3; p.userData.armL.position.y = 1.55;
        p.userData.armR.rotation.x = -Math.PI * 0.75 - k * 0.3; p.userData.armR.position.y = 1.55;
        if (t > 3) for (let n = 0; n < 4; n++) {
          const i = si++ % SN; const wp = new THREE.Vector3(); bottle.getWorldPosition(wp);
          sp[i * 3] = wp.x; sp[i * 3 + 1] = wp.y + 0.2; sp[i * 3 + 2] = wp.z;
          svel[i * 3] = (Math.random() - 0.5) * 0.15 + (b.i === 1 ? 0.06 : b.i === 2 ? -0.06 : 0); svel[i * 3 + 1] = 0.12 + Math.random() * 0.12; svel[i * 3 + 2] = (Math.random() - 0.3) * 0.12; slife[i] = 1;
        }
      });
      for (let i = 0; i < SN; i++) { if (slife[i] <= 0) continue; sp[i * 3] += svel[i * 3]; sp[i * 3 + 1] += svel[i * 3 + 1]; sp[i * 3 + 2] += svel[i * 3 + 2]; svel[i * 3 + 1] -= 0.008; slife[i] -= 0.015; if (slife[i] <= 0) sp[i * 3 + 1] = -99; }
      sg.attributes.position.needsUpdate = true;
      if (t > 2.2) { for (let i = 0; i < CN; i++) { cp[i * 3 + 1] -= cv[i]; cp[i * 3] += Math.sin(t * 2 + i) * 0.01; if (cp[i * 3 + 1] < 0) cp[i * 3 + 1] = 18; } cg.attributes.position.needsUpdate = true; }
      renderer.render(scene, camera);
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  return { init, render, resize, dispose, setMode, setFocus, podium, get active() { return !!S; }, get state() { return S; } };
})();
