// =============================================================
//  プレイ時間の制限（自分用の歯止め）
//   ・1回のプレイは10分まで。10分遊んだら、1時間は使えなくなる
//   ・1日に遊べるのは2回、合計20分まで。2回目を使い切ったら翌日0:00までロック
//   ・時間切れになっても、レース中は止めない。レースが終わって（結果・ハイライトを見終えて）
//     セットアップ画面に戻る、または再読み込みした時点でロックする
//  遊んだ時間は、この画面を開いて見えている間だけ数えます。保存先はこの端末のブラウザです。
// =============================================================
(function () {
  'use strict';
  var cfg = window.__LIMIT_CFG || {};
  var SESSION_MS = cfg.session || 10 * 60 * 1000;  // 1回のプレイ上限（10分）
  var LOCK_MS_DEFAULT = 60 * 60 * 1000;
  var DAY_MS = cfg.day || 20 * 60 * 1000;          // 1日の上限（10分×2回＝20分）
  var LOCK_MS = cfg.lock || LOCK_MS_DEFAULT;       // 1回遊んだあとのロック時間（1時間）
  var KEY = 'pw26_limit_v2';   // v2：今日のロックをリセット（今日は、もう1回10分だけ遊べる状態から始める）

  var mem = null;
  function load() { try { var v = localStorage.getItem(KEY); if (v) return JSON.parse(v); } catch (e) {} return mem; }
  function save(s) { mem = s; try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {} }
  function dayKey(t) { var d = new Date(t); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }
  function nextMidnight(t) { var d = new Date(t); d.setHours(24, 0, 0, 0); return d.getTime(); }
  function fmt(ms) { var s = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; var p = function (n) { return String(n).padStart(2, '0'); }; return (h ? h + ':' : '') + p(m) + ':' + p(x); }
  function clock(t) { var d = new Date(t); return d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0'); }

  // 初回（この版で初めて開いたとき）：今日の1回目は使い終わった扱いにして、残りは「もう1回10分」だけにする
  var st = load() || { day: dayKey(Date.now()), used: Math.max(0, DAY_MS - SESSION_MS), session: 0, lockUntil: 0, lockKind: '', lastSeen: 0 };
  // 時計を戻して回避されないよう、最後に見た時刻より前には戻さない
  function nowEff() { var n = Date.now(); if (n < st.lastSeen) n = st.lastSeen; return n; }

  var hud = document.createElement('div'); hud.id = 'limitHud';
  var lock = document.createElement('div'); lock.id = 'limitLock'; lock.style.display = 'none';
  lock.innerHTML = '<div class="inner"><div class="big">🔒</div><h1 id="lkTitle"></h1><p id="lkMsg"></p><div class="cd" id="lkCd"></div><p class="sub" id="lkSub"></p></div>';
  document.body.insertBefore(hud, document.body.firstChild); document.body.appendChild(lock);

  var pausedByLock = false;
  function setLocked(on) {
    lock.style.display = on ? 'flex' : 'none';
    try {
      if (on) { if (window.speechSynthesis) speechSynthesis.cancel(); if (typeof R !== 'undefined' && R && !R.paused && !R.finished) { R.paused = true; pausedByLock = true; } }
      else if (pausedByLock) { if (typeof R !== 'undefined' && R) R.paused = false; pausedByLock = false; }
    } catch (e) {}
  }

  // レース中（グリッド〜フィニッシュ、結果・ハイライト表示を含む）か
  function inRace() {
    try {
      if (typeof R === 'undefined' || !R) return false;
      var onRace = document.getElementById('race').classList.contains('active');
      var onPodium = document.getElementById('podium').classList.contains('active');
      return (onRace && !R.finished) || (R.finished && (onPodium || onRace));
    } catch (e) { return false; }
  }
  var last = Date.now();
  function tick() {
    var real = Date.now(), dt = Math.min(2000, Math.max(0, real - last)); last = real;
    var now = nowEff(); st.lastSeen = now;
    var today = dayKey(now);
    if (st.day !== today) { st.day = today; st.used = 0; st.session = 0; if (st.lockKind === 'day') st.lockUntil = 0; }
    var locked = st.lockUntil > now;
    if (!locked && st.lockUntil) { st.lockUntil = 0; st.lockKind = ''; st.session = 0; }
    var pending = false;
    if (!locked && document.visibilityState === 'visible') { st.used += dt; st.session += dt; }
    if (!locked && (st.used >= DAY_MS || st.session >= SESSION_MS)) {
      if (inRace()) pending = true;   // レース中は止めない。終わってからロック
      else if (st.used >= DAY_MS) { st.lockUntil = nextMidnight(now); st.lockKind = 'day'; }
      else { st.lockUntil = now + LOCK_MS; st.lockKind = 'hour'; st.session = 0; }
      locked = st.lockUntil > now;
    }
    save(st);
    if (locked) {
      var left = st.lockUntil - now;
      document.getElementById('lkTitle').textContent = st.lockKind === 'day' ? '今日はここまで' : '1時間お休み';
      document.getElementById('lkMsg').textContent = st.lockKind === 'day' ? '今日の20分（10分×2回）を使い切りました。明日の0:00から遊べます。' : '10分遊んだので、1時間は使えません。';
      document.getElementById('lkCd').textContent = 'あと ' + fmt(left);
      document.getElementById('lkSub').textContent = '解除：' + clock(st.lockUntil) + '　／　今日の残り：' + fmt(Math.max(0, DAY_MS - st.used));
      hud.textContent = '🔒 ロック中　あと ' + fmt(left);
    } else {
      hud.textContent = pending ? '⏱ 時間切れ：このレースが終わるとロックします' : '⏱ 今回 あと ' + fmt(SESSION_MS - st.session) + '　／　今日 あと ' + fmt(DAY_MS - st.used);
    }
    hud.classList.toggle('warn', !locked && (pending || SESSION_MS - st.session < 60000));
    setLocked(locked);
  }
  tick(); setInterval(tick, 1000);
  document.addEventListener('visibilitychange', function () { last = Date.now(); });
})();
