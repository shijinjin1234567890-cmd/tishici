/* 配色主题：把选中的主题写到 <html data-theme>，把明暗写到 <html data-scheme>
   —— 这个文件必须同步加载在 <head> 里，晚一步就会先闪一下旧配色。
   主题清单和配色在 theme.css 里；这里只管「选哪个」和那个小按钮。 */
(function () {
  var KEY = 'po:theme';
  var LIST = [
    { id: 'cloud', name: '云白', note: '纯白 · 蓝色按钮 · 跟随系统', force: '', sw: ['#ffffff', '#2383e2', '#d9d8d5'] },
    { id: 'wechat', name: '微信绿', note: '浅灰 · 白卡片 · 跟随系统', force: '', sw: ['#ededed', '#07c160', '#ffffff'] },
    { id: 'ios', name: '苹果蓝', note: '淡灰 · 系统蓝 · 圆角柔和', force: '', sw: ['#f2f2f7', '#007aff', '#d1d1d8'] },
    { id: 'cream', name: '米白暖橘', note: '暖米白 · 赭橘 · 看着不累', force: '', sw: ['#f5f4ef', '#d97757', '#d5d2c6'] },
    { id: 'cyanotype', name: '蓝晒', note: '冷白 · 普鲁士蓝 · 理性', force: '', sw: ['#f3f5f8', '#1f4e9c', '#c9d2df'] },
    { id: 'mint', name: '薄荷苏打', note: '淡薄荷 · 藏青 · 胶囊圆角', force: '', sw: ['#eef8f4', '#123f5a', '#49c5b1'] },
    { id: 'graphite', name: '石墨', note: '中性深灰 · 恒深', force: 'dark', sw: ['#212121', '#10a37f', '#4d4d4d'] }
  ];

  var html = document.documentElement;
  var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function byId(id) {
    for (var i = 0; i < LIST.length; i++) if (LIST[i].id === id) return LIST[i];
    return null;
  }

  var cur = LIST[0];
  try {
    var saved = localStorage.getItem(KEY);
    var hit = saved && byId(saved);
    if (hit) cur = hit;
  } catch (e) { /* 隐私模式读不了就用默认 */ }

  function isDark() {
    if (cur.force) return cur.force === 'dark';
    return !!(mq && mq.matches);
  }

  function applyScheme() {
    var dark = isDark();
    html.setAttribute('data-scheme', dark ? 'dark' : 'light');
    // 原生控件（滚动条、输入框光标、日期选择器）也跟着走
    try { html.style.colorScheme = dark ? 'dark' : 'light'; } catch (e) {}
  }

  function apply(id, save) {
    cur = byId(id) || LIST[0];
    html.setAttribute('data-theme', cur.id);
    applyScheme();
    if (save) { try { localStorage.setItem(KEY, cur.id); } catch (e) {} }
    paint();
  }

  // 第一笔就画上，别等 DOM：这一步在 <head> 里执行，能完全避免闪色
  html.setAttribute('data-theme', cur.id);
  applyScheme();

  if (mq) {
    var onScheme = function () { if (!cur.force) applyScheme(); };
    if (mq.addEventListener) mq.addEventListener('change', onScheme);
    else if (mq.addListener) mq.addListener(onScheme);
  }

  /* ---------------- 顶栏那个小按钮 ---------------- */
  var wrap = null, btn = null, pop = null, built = false;

  var ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<circle cx="12" cy="12" r="9"/><circle cx="9" cy="9.6" r="1.15" fill="currentColor" stroke="none"/>' +
    '<circle cx="15" cy="9.6" r="1.15" fill="currentColor" stroke="none"/>' +
    '<circle cx="9.7" cy="14.8" r="1.15" fill="currentColor" stroke="none"/></svg>';
  var CK = '<svg class="thck" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

  function build() {
    if (built) return true;
    var bar = document.querySelector('.bar-in') || document.querySelector('.bar');
    if (!bar) return false;

    wrap = document.createElement('div');
    wrap.className = 'th-wrap';

    btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'thbtn';
    btn.id = 'themeBtn';
    btn.setAttribute('aria-haspopup', 'true');
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-label', '换配色');
    btn.title = '换配色';
    btn.innerHTML = ICON + '<i class="thdot"></i>';

    pop = document.createElement('div');
    pop.className = 'thpop';
    pop.id = 'themePop';
    pop.setAttribute('role', 'group');
    pop.setAttribute('aria-label', '配色');
    pop.hidden = true;

    var head = document.createElement('div');
    head.className = 'thhead';
    head.textContent = '配色';
    pop.appendChild(head);

    LIST.forEach(function (t) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'thitem';
      b.setAttribute('role', 'menuitemradio');
      b.setAttribute('data-th', t.id);
      b.setAttribute('aria-checked', 'false');
      var dots = t.sw.map(function (c) {
        return '<i style="background:' + c + '"></i>';
      }).join('');
      b.innerHTML = '<span class="thsw">' + dots + '</span>' +
        '<span class="thname">' + t.name + '<span class="thnote">' + t.note + '</span></span>' + CK;
      b.addEventListener('click', function () {
        apply(t.id, true);
        close();
        btn.focus();
      });
      pop.appendChild(b);
    });

    wrap.appendChild(btn);
    wrap.appendChild(pop);
    bar.appendChild(wrap);

    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (pop.hidden) open(); else close();
    });
    pop.addEventListener('click', function (e) { e.stopPropagation(); });
    document.addEventListener('click', close);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !pop.hidden) { close(); btn.focus(); }
    });

    built = true;
    paint();
    return true;
  }

  function open() {
    if (!build()) return;
    pop.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    var first = pop.querySelector('[aria-checked="true"]') || pop.querySelector('.thitem');
    if (first) first.focus();
  }

  function close() {
    if (!pop || pop.hidden) return;
    pop.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
  }

  function paint() {
    if (!pop) return;
    var items = pop.querySelectorAll('.thitem');
    for (var i = 0; i < items.length; i++) {
      items[i].setAttribute('aria-checked', items[i].getAttribute('data-th') === cur.id ? 'true' : 'false');
    }
    if (btn) btn.title = '换配色（当前：' + cur.name + '）';
  }

  // 顶栏可能在 DOM 解析完之后才有；两处都试一遍
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', build);
  } else {
    build();
  }

  // 给调试和测试用
  window.POTheme = { list: LIST, get: function () { return cur.id; }, set: function (id) { apply(id, true); } };
})();
