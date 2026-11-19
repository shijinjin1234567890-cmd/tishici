/* 单窗口守卫 + 窗口心跳
   1) 同一时间只留一个窗口：重复打开的那一个会自己关掉，并把老窗口叫到前面
   2) 每 30 秒告诉本地服务「我还开着」，全部窗口关掉 10 分钟后服务自己退出 */
(function () {
  var WID = Math.random().toString(36).slice(2, 10);
  var CREATED = Date.now();
  var bc = null;

  // window.name 在同一窗口的刷新/站内跳转里会保留，新开的窗口则是空的。
  // 靠它区分「我自己重开了一次」和「又开了一个新窗口」，避免刷新时把自己杀掉。
  var fresh = false;
  try {
    if (window.name !== 'po-win') { window.name = 'po-win'; fresh = true; }
  } catch (e) { fresh = true; }

  try { bc = new BroadcastChannel('po-window:' + (location.port || '80')); } catch (e) { bc = null; }

  function isEarlier(a, b) {
    if (a.created !== b.created) return a.created < b.created;
    return String(a.id) < String(b.id);
  }

  var self = { id: WID, created: CREATED };
  var closing = false;

  if (bc) {
    bc.onmessage = function (ev) {
      var d = ev.data || {};
      if (!d || !d.t || d.id === WID) return;
      if (d.t === 'probe') {
        // 我比它早 → 我是正主，应一声，并把自己叫到前面
        if (isEarlier(self, d)) {
          try { bc.postMessage({ t: 'alive', id: WID, created: CREATED }); } catch (e) { /* ignore */ }
          try { window.focus(); } catch (e) { /* ignore */ }
        }
      } else if (d.t === 'alive') {
        // 有比我更早的窗口 → 我是多余的
        if (isEarlier(d, self)) selfClose();
      }
    };
    if (fresh) {
      try { bc.postMessage({ t: 'probe', id: WID, created: CREATED }); } catch (e) { /* ignore */ }
    }
  }

  function note(text) {
    if (document.getElementById('poDup')) return null;
    var box = document.createElement('div');
    box.id = 'poDup';
    box.style.cssText = [
      'position:fixed', 'inset:0', 'z-index:2147483647',
      'display:flex', 'align-items:center', 'justify-content:center',
      'background:rgba(12,14,20,.9)', 'backdrop-filter:blur(3px)',
      'font:15px/1.7 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif', 'color:#fff',
      'text-align:center', 'padding:24px'
    ].join(';');
    box.innerHTML = '<div style="max-width:340px">' + text + '</div>';
    (document.body || document.documentElement).appendChild(box);
    return box;
  }

  function selfClose() {
    if (closing) return;
    closing = true;
    note('已经开着一个了。<br><span style="opacity:.65;font-size:13px">这个窗口会自动关掉，用另一个就好。</span>');
    setTimeout(function () {
      try { window.close(); } catch (e) { /* ignore */ }
      setTimeout(function () {
        // 浏览器不让脚本关（比如在普通标签页里打开的）→ 退出守卫，改成让用户自己关
        try { if (bc) bc.close(); } catch (e) { /* ignore */ }
        var box = document.getElementById('poDup');
        if (box) {
          box.innerHTML = '<div style="max-width:360px">已经开着一个了。<br>' +
            '<span style="opacity:.75;font-size:13px">这个窗口浏览器不让自动关，请手动关掉它，用另一个。</span></div>';
        }
      }, 700);
    }, 1300);
  }

  window.addEventListener('pagehide', function () {
    try { if (bc) bc.close(); } catch (e) { /* ignore */ }
    beacon('/api/bye');
  });

  function beacon(url) {
    try {
      if (navigator.sendBeacon) {
        navigator.sendBeacon(url, new Blob([JSON.stringify({ id: WID })], { type: 'application/json' }));
      }
    } catch (e) { /* ignore */ }
  }

  // 心跳：让服务知道自己还有人用；窗口全关 10 分钟后服务自动退出
  beacon('/api/ping');
  var beat = setInterval(function () { beacon('/api/ping'); }, 30000);
  window.addEventListener('pagehide', function () { clearInterval(beat); });
})();
