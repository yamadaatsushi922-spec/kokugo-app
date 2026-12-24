// =============================================================
//  プレイ時間のお知らせ（制限なし）
//   ・画面を開いて見えている時間を数え、5分ごとに「5分経ちました」と知らせるだけ
//   ・ロックや上限はない。遊ぶのを止めるかどうかは本人が決める
// =============================================================
(function () {
  'use strict';
  var NOTE_EVERY_MS = 5 * 60 * 1000;
  var elapsed = 0, lastTick = Date.now(), nextNoteAt = NOTE_EVERY_MS;

  var hud = document.createElement('div'); hud.id = 'limitHud';
  var toast = document.createElement('div'); toast.id = 'limitToast'; toast.style.display = 'none';
  document.body.insertBefore(hud, document.body.firstChild); document.body.appendChild(toast);

  function fmt(ms) { var s = Math.floor(ms / 1000), m = Math.floor(s / 60), x = s % 60; return String(m).padStart(2, '0') + ':' + String(x).padStart(2, '0'); }
  function show(msg) {
    toast.textContent = msg; toast.style.display = 'block';
    clearTimeout(show._t); show._t = setTimeout(function () { toast.style.display = 'none'; }, 6000);
  }

  function tick() {
    var real = Date.now(), dt = Math.min(2000, Math.max(0, real - lastTick)); lastTick = real;
    if (document.visibilityState === 'visible') elapsed += dt;
    if (elapsed >= nextNoteAt) { show('⏱ ' + Math.round(nextNoteAt / 60000) + '分経ちました'); nextNoteAt += NOTE_EVERY_MS; }
    hud.textContent = '⏱ 遊んだ時間 ' + fmt(elapsed);
  }
  document.addEventListener('visibilitychange', function () { lastTick = Date.now(); });
  tick(); setInterval(tick, 1000);
})();
