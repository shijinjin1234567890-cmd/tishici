(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var LS_MODEL = 'po:simple:model';   // 和极简版共用同一份配置

  var state = {
    model: null, legacy: null,
    wild: 2, round: 0, seed: '',
    picked: {},      // key -> {text, lens, round, mix, own, edited}
    order: [],       // 墙上顺序（key 数组）
    marks: [],       // 待焊接的两个
    slot: null,      // 老虎机 {w:[3], lock:[3], used, text, spinning, mounted}
    result: null,    // 上次合成的提示词，刷新后还在
    migrated: false, // 墙上那批是从旧版（擂台 / 问卷）搬过来的
    wheels: null,    // 为当前起点造好的三个轮子（null = 还在用通用库）
    wheelsSeed: '',  // 造这批轮子时对应的起点；起点变了要重造
    brief: '',       // 「这句话里那个名字」到底是什么：模型只准照这句理解，不准自己编
    briefSeed: '',   // 这条解释是为哪句起点写的
    briefSrc: '',    // 这句是哪来的：'web' 联网查的（可能不准）/ 'user' 用户亲口说的（算数）
    guess: '',       // 模型读完起点后写下的「我当它是……」，用来让用户一眼看出它有没有认错
    nameSkip: '',    // 用户点了「按字面来」的那句起点：问过一次就别再拦他
    mode: 'slot',    // 这一局玩哪台机器：'slot' 老虎机 / 'auct' 举牌 / 'part' 反转
    auct: null,      // 举牌 {items, done, phase, exp, loading, mounted}
    part: null,      // 反转 {pairs[{t,rev,on}], result, stage, loading, mounted}
    // 三台机器共用的原料。默认是「用户写的那句话」；
    // 但墙上任何一条都能被拎上来当起点——反的是它、不是原句，这才是三台互补的地方。
    focus: null,     // {key, text}：当前这台机器吃的是墙上哪一条；null = 回到原句
    busy: false
  };
  var editingKey = null;   // 墙上正在编辑的那一条

  // 三个轮子：接上模型后，会照着你那句话现造；没接模型就用通用库兜底
  function blankSlot() {
    return {
      w: [rndIdx(0), rndIdx(1), rndIdx(2)],
      lock: [false, false, false],
      used: 0,
      text: '',        // 当前这句；模型改写过就是改后的
      spinning: false,
      mounted: false
    };
  }
  function rndIdx(i) {
    var n = (WHEELS[i] && WHEELS[i].bank.length) || 1;
    return Math.floor(Math.random() * n);
  }
  /* ---------- 语音输入：浏览器自带识别，不花钱、不用 Key ---------- */
  // 起点那句话往往是最难想的，所以这里也给一个麦克风：想到什么直接说，比打字省事。
  // 只用浏览器自带那条路（Edge 走微软、Chrome 走谷歌），不走录音上传，不花额度。
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition || null;
  var SPEECH_MAX = 60;
  var sp = { rec: null, ta: null, btn: null, info: null, base: '', at: 0, text: '', t0: 0, tid: null, stopping: false, errored: false, restarts: 0 };

  function micInfo(btn, info, html) {
    if (!info) return;
    if (!html) { info.hidden = true; info.innerHTML = ''; return; }
    info.hidden = false;
    info.innerHTML = html;
  }

  // 边识别边写进输入框：说之前的光标位置之前的字留着，识别结果实时替换中间那段
  function speechPaint() {
    var ta = sp.ta;
    if (!ta || sp.base == null) return;
    var head = sp.base.slice(0, sp.at);
    var tail = sp.base.slice(sp.at);
    var said = String(sp.text || '').trim();
    var s1 = said && head && !/[\s\n]$/.test(head) ? ' ' : '';
    var mid = said ? s1 + said : '';
    ta.value = head + mid + tail;
    var pos = (head + mid).length;
    try { ta.setSelectionRange(pos, pos); } catch (e) { /* ignore */ }
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function speechTick() {
    var s = Math.floor((Date.now() - sp.t0) / 1000);
    micInfo(sp.btn, sp.info, '<span class="dotr"></span><b>' + Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2) + '</b>' +
      (s >= SPEECH_MAX - 5 ? '快说完了' : '说话中，点一下结束'));
    if (s >= SPEECH_MAX) speechStop();
  }

  function speechStart(btn, info, ta) {
    var rec;
    try { rec = new SR(); } catch (e) { return toast('语音识别起不来：' + ((e && e.message) || e)); }

    sp.rec = rec;
    sp.ta = ta; sp.btn = btn; sp.info = info;
    sp.base = ta.value;
    sp.at = (document.activeElement === ta && ta.selectionStart != null) ? ta.selectionStart : ta.value.length;
    sp.text = ''; sp.t0 = Date.now(); sp.stopping = false; sp.errored = false; sp.restarts = 0;

    rec.lang = 'zh-CN';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onresult = function (e) {
      var all = '';
      for (var i = 0; i < e.results.length; i++) {
        var r = e.results[i];
        if (r && r[0]) all += r[0].transcript;
      }
      sp.text = all;
      speechPaint();
    };

    rec.onerror = function (e) {
      var code = (e && e.error) || '';
      sp.errored = true;
      sp.stopping = true;
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        speechFail('麦克风被拦了：点地址栏左边的小锁，允许麦克风');
      } else if (code === 'no-speech') {
        speechFail('没听到声音，再说一次');
      } else if (code === 'audio-capture') {
        speechFail('没找到麦克风，插一个或检查系统设置');
      } else if (code === 'network') {
        speechFail('自带识别连不上服务器（Chrome 在国内基本不行）。换 Edge 打开就能用');
      } else if (code === 'aborted') {
        micInfo(sp.btn, sp.info, '');
      } else {
        speechFail('识别出错：' + code);
      }
    };

    rec.onend = function () {
      if (!sp.stopping && sp.rec && Date.now() - sp.t0 < SPEECH_MAX * 1000 && sp.restarts < 10) {
        sp.restarts++;
        try { rec.start(); return; } catch (e) { /* 起不来就收尾 */ }
      }
      speechFinish();
    };

    try { rec.start(); } catch (e) {
      sp.rec = null;
      return toast('语音识别起不来：' + ((e && e.message) || e));
    }

    btn.classList.add('rec');
    micInfo(btn, info, '<span class="dotr"></span><b>0:00</b>说话中，点一下结束');
    sp.tid = setInterval(speechTick, 300);
  }

  function speechStop() {
    if (!sp.rec) return;
    sp.stopping = true;
    if (sp.tid) { clearInterval(sp.tid); sp.tid = null; }
    if (sp.btn) sp.btn.classList.remove('rec');
    try { sp.rec.stop(); } catch (e) { speechFinish(); }
  }

  function speechFail(msg) {
    sp.errored = true;
    sp.stopping = true;
    if (sp.tid) { clearInterval(sp.tid); sp.tid = null; }
    if (sp.btn) sp.btn.classList.remove('rec');
    micInfo(sp.btn, sp.info, '');
    toast(msg);
  }

  function speechFinish() {
    if (sp.tid) { clearInterval(sp.tid); sp.tid = null; }
    var btn = sp.btn, info = sp.info, ta = sp.ta;
    var said = String(sp.text || '').trim();
    var errored = sp.errored;
    sp.rec = null; sp.text = ''; sp.base = null;
    if (btn) { btn.classList.remove('rec'); btn.disabled = false; }
    if (ta) { try { ta.focus(); } catch (e) { /* ignore */ } }
    if (said) {
      micInfo(btn, info, '已填进去了');
      setTimeout(function () { micInfo(btn, info, ''); }, 1600);
    } else {
      micInfo(btn, info, '');
      if (!errored) toast('没听清，再说一遍？');
    }
  }

  function micToggle(btn, info, ta) {
    if (sp.rec) return speechStop();
    if (!SR) return toast('这个浏览器没有语音识别（Chrome / Edge 才有）。用 Edge 打开就能免费用');
    speechStart(btn, info, ta);
  }

  /* ---------- utils ---------- */
  var toastTimer = null;
  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('on'); }, 2600);
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // 从粘贴的一整段文字里提取真正的 API Key（记事本复制常带上「XX的API：」之类前缀，剥掉只留 Key）
  function extractKey(text) {
    // 先去掉首尾的各种空白：半角/全角空格、换行、零宽字符（复制时最容易混入这些）
    var t = String(text || '').replace(/^[\s​‌‍⁠﻿\u200b-\u200f\ufeff]+|[\s​‌‍⁠﻿\u200b-\u200f\ufeff]+$/g, '');
    if (!t) return t;
    // 本身就是干净的 Key（纯字母数字点线、无空格无中文）→ 原样用
    if (/^[A-Za-z0-9._\-]{10,}$/.test(t)) return t;
    // 常见 Key 特征：sk-/pk- 开头、火山 AKLT、JWT 风格、智谱「ID.密钥」
    var m = t.match(/sk-[A-Za-z0-9]{8,}|pk-[A-Za-z0-9]{8,}|AKLT[A-Za-z0-9]{6,}|eyJ[A-Za-z0-9_\-]{10,}|[A-Za-z0-9]{10,}\.[A-Za-z0-9]{10,}/);
    return m ? m[0] : t;
  }
  function clipboard(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    return new Promise(function (resolve, reject) {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      ok ? resolve() : reject(new Error('copy failed'));
    });
  }

  /* ---------- 存住这一局 ---------- */
  // 整份 state 落到 localStorage：墙、三个轮子停在哪、这一局摇了几次、上次合成的成品。
  // v3 = 老虎机版；v2（擂台）和 v1（问卷）只把「墙」和起点搬过来，旧题目不再兼容。
  var LS_STATE = 'po:brainstorm:v3';
  var LS_OLD = ['po:brainstorm:v2', 'po:brainstorm:v1'];
  var saveTimer = null;

  function snapshot() {
    var s = state.slot || blankSlot();
    var a = state.auct;
    var p = state.part;
    return {
      v: 3, at: Date.now(),
      wild: state.wild, seed: state.seed, round: state.round,
      picked: state.picked, order: state.order, result: state.result,
      slot: { w: s.w, lock: s.lock, used: s.used, text: s.text },
      wheels: state.wheels, wheelsSeed: state.wheelsSeed,
      brief: state.brief, briefSeed: state.briefSeed, briefSrc: state.briefSrc, guess: state.guess,
      nameSkip: state.nameSkip,
      mode: state.mode,
      focus: state.focus ? { key: state.focus.key, text: state.focus.text } : null,
      auct: a ? { items: a.items, done: a.done,
                  phase: a.phase, exp: a.exp } : null,
      part: p ? { pairs: p.pairs, result: p.result, stage: p.stage } : null
    };
  }
  function saveNow() {
    clearTimeout(saveTimer); saveTimer = null;
    try { localStorage.setItem(LS_STATE, JSON.stringify(snapshot())); } catch (e) { /* 存不下也不能卡住页面 */ }
  }
  function save() {
    // 摇一次、改一个字都会写盘，攒 400ms 再写，别每次都序列化
    if (saveTimer) return;
    saveTimer = setTimeout(saveNow, 400);
  }

  function readRaw(key) {
    try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { return null; }
  }

  function restore() {
    var raw = readRaw(LS_STATE);
    if (!raw || raw.v !== 3) {
      raw = null;
      for (var i = 0; i < LS_OLD.length && !raw; i++) {
        var old = readRaw(LS_OLD[i]);
        if (old && (old.v === 1 || old.v === 2)) { raw = old; state.migrated = true; }
      }
      if (!raw) return false;
    }

    state.wild = WILD[raw.wild] ? +raw.wild : 2;
    state.seed = typeof raw.seed === 'string' ? raw.seed : '';

    // 「这个名词是什么」：只为当前这句起点认账，起点一换就作废
    state.brief = typeof raw.brief === 'string' ? raw.brief.slice(0, 120) : '';
    state.briefSeed = typeof raw.briefSeed === 'string' ? raw.briefSeed : '';
    state.briefSrc = raw.briefSrc === 'user' || raw.briefSrc === 'web' ? raw.briefSrc : '';
    if (state.briefSeed !== state.seed) { state.brief = ''; state.briefSrc = ''; }
    state.guess = typeof raw.guess === 'string' ? raw.guess.slice(0, 60) : '';
    state.nameSkip = (typeof raw.nameSkip === 'string' && raw.nameSkip === state.seed) ? raw.nameSkip : '';

    // 逐条挑，坏数据直接丢，宁可少恢复一条也不要整页崩
    var p = (raw.picked && typeof raw.picked === 'object') ? raw.picked : {};
    state.picked = {};
    Object.keys(p).forEach(function (k) {
      var s = p[k];
      if (!s || typeof s.text !== 'string' || !s.text) return;
      state.picked[k] = {
        text: s.text,
        lens: typeof s.lens === 'string' ? s.lens : '',
        round: +s.round || 1,
        mix: !!s.mix, own: !!s.own, edited: !!s.edited
      };
    });
    state.order = (Array.isArray(raw.order) ? raw.order : []).filter(function (k) { return state.picked[k]; });

    state.round = Math.max(0, Math.floor(+raw.round) || (state.order.length ? 1 : 0));
    state.marks = [];

    // 「这台机器现在吃的是墙上哪一条」：那条被删了就作废，不能拿着幽灵文本开工
    state.focus = null;
    if (raw.focus && typeof raw.focus === 'object' &&
        typeof raw.focus.text === 'string' && raw.focus.text.trim()) {
      var fk = typeof raw.focus.key === 'string' ? raw.focus.key : '';
      if (!fk || state.picked[fk]) {
        state.focus = { key: fk, text: String(raw.focus.text).replace(/\s+/g, ' ').trim().slice(0, 140) };
      }
    }

    // 先恢复轮子：有保存的就用保存的，没有就用通用库（起点变了下面 ensureWheels 会重造）
    state.wheels = null; state.wheelsSeed = '';
    var sv = normalizeWheels(raw.wheels);
    if (sv && typeof raw.wheelsSeed === 'string' && raw.wheelsSeed === activeSeed()) {
      WHEELS = sv; state.wheels = sv; state.wheelsSeed = raw.wheelsSeed;
    } else {
      WHEELS = GENERIC_WHEELS;
    }

    // 轮子停在哪：逐个校验，越界就重新摇一个
    state.slot = blankSlot();
    var sl = raw.slot;
    if (sl && Array.isArray(sl.w) && sl.w.length === 3) {
      for (var j = 0; j < 3; j++) {
        var v = Math.floor(+sl.w[j]);
        state.slot.w[j] = (v >= 0 && v < WHEELS[j].bank.length) ? v : rndIdx(j);
      }
      state.slot.lock = [0, 1, 2].map(function (i) { return !!(sl.lock && sl.lock[i]); });
      state.slot.used = Math.max(0, Math.floor(+sl.used) || 0);   // 只记次数，不再卡上限
      state.slot.text = typeof sl.text === 'string' ? sl.text.slice(0, 90) : '';
    }

    // 恢复选中的机器和桌上还剩的点子
    state.mode = normMode(raw.mode);
    state.auct = blankAuct();
    var au = raw.auct;
    if (au && typeof au === 'object') {
      var dn = Math.floor(+au.done);
      state.auct.done = isFinite(dn) ? Math.max(0, dn) : 0;
      state.auct.items = (Array.isArray(au.items) ? au.items : []).filter(function (x) {
        return x && typeof x.id === 'string' && typeof x.text === 'string' && x.text;
      }).slice(0, AUC.lots).map(function (x) {
        return { id: x.id, text: String(x.text).slice(0, 60) };
      });
      // 上次停在展开台上：能接着挑就接着挑
      var ex = au.exp;
      if (au.phase === 'expand' && ex && typeof ex.src === 'string' && ex.src) {
        var op = (Array.isArray(ex.opts) ? ex.opts : []).filter(function (t) {
          return typeof t === 'string' && t;
        }).slice(0, 3);
        state.auct.phase = 'expand';
        state.auct.exp = { src: String(ex.src).slice(0, 80), opts: op, loading: false };
      }
    }

    // 反转：五组「默认 / 翻成」+ 翻过的结果 + 走到哪一步
    state.part = blankPart();
    var pt = raw.part;
    if (pt && typeof pt === 'object') {
      state.part.pairs = (Array.isArray(pt.pairs) ? pt.pairs : []).filter(function (x) {
        return x && typeof x.t === 'string' && x.t.trim() && typeof x.rev === 'string' && x.rev.trim();
      }).slice(0, REV_MIN).map(function (x) {
        return { t: String(x.t).slice(0, 40), rev: String(x.rev).slice(0, 40), on: !!x.on };
      });
      state.part.result = typeof pt.result === 'string' ? pt.result.slice(0, 160) : '';
      state.part.stage = (pt.stage === 'pairs' || pt.stage === 'result') ? pt.stage : 'idle';
    }

    state.result = (raw.result && typeof raw.result.text === 'string' && raw.result.text)
      ? { text: raw.result.text, n: +raw.result.n || state.order.length, at: +raw.result.at || 0 }
      : null;
    return true;
  }

  function resetSession() {
    // 只清「这一次发散」：起点和野度留着，改天再跑还能接着用
    state.picked = {}; state.order = []; state.marks = [];
    state.round = 0; state.slot = blankSlot();
    state.auct = blankAuct(); state.part = blankPart();
    state.migrated = false; state.result = null;
    state.wheels = null; state.wheelsSeed = '';   // 新起点，轮子得重造
    state.brief = ''; state.briefSeed = ''; state.briefSrc = ''; state.guess = '';   // 换题目了，旧解释作废
    state.nameSkip = '';                                        // 「按字面来」也只对那一句算数
    state.focus = null;                                         // 新的一次发散，没有「翻的是哪条」了
    WHEELS = GENERIC_WHEELS;
    editingKey = null;
    $('qwrap').innerHTML = '';
    $('resultWrap').hidden = true;
    $('resultWrap').innerHTML = '';
    if ($('makeSec')) $('makeSec').hidden = true;   // 换题目了，上一题的成品不能留着冒充这一题的
    lastOut = '';
    renderWall();
    saveNow();
  }
  /* ---------- model config (shared with simple.html) ---------- */
  var PROVIDERS = [
    { id: 'zhipu', name: '智谱 GLM（免费，推荐）', base: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4.7-flash', url: 'https://bigmodel.cn/usercenter/proj-mgmt/apikeys', free: true, note: 'GLM-4.7-Flash 是免费文本模型，使用限制以智谱开放平台为准。' },
    { id: 'deepseek', name: 'DeepSeek（便宜，想法野）', base: 'https://api.deepseek.com', model: 'deepseek-v4-flash', url: 'https://platform.deepseek.com/api_keys', free: false, note: '默认使用 DeepSeek V4 Flash，按用量计费。' },
    { id: 'siliconflow', name: '硅基流动', base: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen3.5-4B', url: 'https://cloud.siliconflow.cn/account/ak', free: false, note: '一个 Key 可调用有权限的模型，价格以模型广场为准。' },
    { id: 'dashscope', name: '阿里通义千问', base: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen3.8-flash', url: 'https://bailian.console.aliyun.com/', free: false, note: '新用户每个模型送 100 万 tokens，90 天内有效。' },
    { id: 'moonshot', name: '月之暗面 Kimi', base: 'https://api.moonshot.cn/v1', model: 'kimi-k3', url: 'https://platform.moonshot.cn/console/api-keys', free: false, note: '新用户送 15 元，长文档处理强。' },
    { id: 'openai', name: 'OpenAI', base: 'https://api.openai.com/v1', model: 'gpt-4o-mini', url: 'https://platform.openai.com/api-keys', free: false, note: '需要外币卡，国内不好充值。' },
    { id: 'custom', name: '其它（OpenAI 兼容接口）', base: '', model: '', url: '', free: false, note: '任何兼容 /v1/chat/completions 的接口都行。' }
  ];
  var BASE_MAP = {};
  PROVIDERS.forEach(function (p) { if (p.base) BASE_MAP[p.id] = p.base; });

  function idbGet(dbName, store, key) {
    return new Promise(function (resolve) {
      var settled = false;
      function fin(v) { if (!settled) { settled = true; resolve(v); } }
      if (!window.indexedDB || !indexedDB.databases) return fin(null);
      indexedDB.databases().then(function (list) {
        var hit = (list || []).some(function (d) { return d.name === dbName; });
        if (!hit) return fin(null);
        var req;
        try { req = indexedDB.open(dbName); } catch (e) { return fin(null); }
        req.onerror = function () { fin(null); };
        req.onsuccess = function () {
          var db = req.result;
          try {
            if (!db.objectStoreNames.contains(store)) { db.close(); return fin(null); }
            var g = db.transaction(store, 'readonly').objectStore(store).get(key);
            g.onsuccess = function () {
              var r = g.result;
              try { db.close(); } catch (e) { /* ignore */ }
              fin(r ? r.value : null);
            };
            g.onerror = function () { try { db.close(); } catch (e) { /* ignore */ } fin(null); };
          } catch (e) {
            try { db.close(); } catch (_) { /* ignore */ }
            fin(null);
          }
        };
      }).catch(function () { fin(null); });
      setTimeout(function () { fin(null); }, 2500);
    });
  }

  function pickModel(rawJson) {
    if (!rawJson) return null;
    var parsed;
    try { parsed = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson; } catch (e) { return null; }
    var arr = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.models) ? parsed.models : []);
    var fallback = null;
    for (var i = 0; i < arr.length; i++) {
      var m = arr[i];
      if (!m || m.enabled === false) continue;
      var cc = m.connectionConfig || {};
      if (!cc.apiKey) continue;
      var base = cc.baseURL || BASE_MAP[m.providerId] || '';
      if (!base) continue;
      var cand = {
        baseURL: String(base).replace(/\/+$/, ''),
        apiKey: cc.apiKey,
        model: m.modelId || (m.modelMeta && m.modelMeta.id) || m.id,
        label: m.name || m.modelId || '完整版已配置',
        fromFull: true
      };
      if (!cand.model) continue;
      if (m.enabled === true) return cand;
      if (!fallback) fallback = cand;
    }
    return fallback;
  }

  function readOwn() {
    try {
      var ov = JSON.parse(localStorage.getItem(LS_MODEL) || 'null');
      if (ov && ov.apiKey && ov.baseURL && ov.model) return ov;
    } catch (e) { /* ignore */ }
    return null;
  }

  function discoverFromFull() {
    return idbGet('PromptOptimizerDB', 'storage', 'models').then(function (v) {
      return pickModel(v) || pickModel(localStorage.getItem('models'));
    });
  }

  function paintModelPill() {
    var m = state.model;
    $('modelName').textContent = m ? (m.label || m.model) : '未配置模型';
    $('dot').className = 'dot' + (m ? '' : ' off');
    $('modelBtn').title = m ? ('当前：' + m.model + '（点击更换）') : '点这里配置模型';
  }

  function loadModel() {
    var own = readOwn();
    if (own) { state.model = own; paintModelPill(); return Promise.resolve(); }
    return discoverFromFull().then(function (m) {
      state.legacy = m;
      state.model = m;
      paintModelPill();
    });
  }

  function cleanKey(v) {
    return String(v || '').replace(/[\s\u200b-\u200f\ufeff]+/g, '');
  }
  function looksMasked(k) { return /\.{2,}|…/.test(k); }

  function syncProviderFields() {
    var p = PROVIDERS.filter(function (x) { return x.id === $('prov').value; })[0];
    if (!p) return;
    $('baseField').hidden = p.id !== 'custom';
    if (p.id !== 'custom') $('base').value = p.base;
    $('mdl').value = p.model;
    $('mdl').placeholder = p.model || 'model-name';
    $('keyHint').innerHTML = p.url
      ? (p.id === 'zhipu'
        ? '去 <a href="' + p.url + '" target="_blank" rel="noopener">智谱控制台</a> 点「新建 API Key」，建完<b>当场复制</b>。完整 Key 形如 <code>ID.密钥</code>（中间有个英文点号），只在创建那一刻显示一次；列表页那列是打码值，粘那个一定失败。'
        : '去 <a href="' + p.url + '" target="_blank" rel="noopener">' + p.url + '</a> 注册后创建 Key')
      : '填服务商给的接口地址和模型名';
    var note = $('provNote');
    if (note) {
      note.className = 'note ' + (p.free ? 'free' : 'paid');
      note.textContent = p.note || '';
    }
  }

  function openModelModal() {
    $('prov').innerHTML = PROVIDERS.map(function (p) {
      return '<option value="' + p.id + '">' + esc(p.name) + '</option>';
    }).join('');
    var preferred = (state.model && state.model.provider) || 'zhipu';
    $('prov').value = preferred;
    if (!$('prov').value) $('prov').value = 'zhipu';
    syncProviderFields();
    $('alt').value = (state.model && state.model.provider === $('prov').value && state.model.alts)
      ? state.model.alts.join(', ') : '';
    $('key').value = '';
    if (state.legacy) {
      $('detected').hidden = false;
      $('detected').innerHTML = '已检测到你在完整版里配过模型：<b>' + esc(state.legacy.label) +
        '</b>，直接点保存就能用，不用重新填 Key。';
    } else {
      $('detected').hidden = true;
    }
    $('modelMask').classList.add('on');
    setTimeout(function () { $('key').focus(); }, 60);
  }

  function readForm() {
    var p = PROVIDERS.filter(function (x) { return x.id === $('prov').value; })[0];
    return {
      p: p,
      key: cleanKey($('key').value),
      base: $('base').value.trim().replace(/\/+$/, '') || (p && p.base) || '',
      model: $('mdl').value.trim(),
      alts: ($('alt') ? $('alt').value : '').split(/[,，、\s]+/).filter(function (x) { return !!x; })
    };
  }

  function testConnection() {
    var f = readForm();
    if (!f.key) return toast('先填 API Key');
    if (looksMasked(f.key)) return toast('这串是打码后的显示值，不是完整 Key');
    if (!f.model) return toast('先填模型名');
    if (!f.base) return toast('先填接口地址');
    var btn = $('mTest');
    btn.disabled = true;
    btn.textContent = '测试中…';
    fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        baseURL: f.base, apiKey: f.key, model: f.model,
        messages: [{ role: 'user', content: 'ping' }],
        stream: false, max_tokens: 4, temperature: 0
      })
    }).then(function (res) {
      return res.text().then(function (t) {
        if (!res.ok) throw new Error(upstreamMsg(res.status, t, { provider: f.p && f.p.id, baseURL: f.base }));
        $('keyHint').innerHTML = '<b style="color:var(--oktx)">✓ 连接正常，可以点保存了</b>';
        toast('连接正常');
      });
    }).catch(function (e) {
      $('keyHint').innerHTML = '<b style="color:#c02b2b">✗ 失败了</b><br>' + esc(e.message).replace(/\n/g, '<br>');
      toast('连接失败，看 Key 下面那行说明');
    }).then(function () {
      btn.disabled = false;
      btn.textContent = '测试连接';
    });
  }

  function saveModel() {
    var f = readForm();
    if (!f.key && state.legacy) {
      state.model = state.legacy;
      $('modelMask').classList.remove('on');
      paintModelPill();
      toast('已沿用完整版里的模型');
      return;
    }
    if (!f.key) return toast('请先填 API Key');
    if (looksMasked(f.key)) { toast('这串中间有「...」，是打码后的样子'); $('key').focus(); return; }
    if (!f.model) return toast('请填模型名');
    if (!f.base) return toast('请填接口地址');
    state.model = {
      baseURL: f.base, apiKey: f.key, model: f.model,
      label: f.p.name.split('（')[0], provider: f.p.id,
      alts: f.alts.filter(function (x) { return x !== f.model; }).slice(0, 3)
    };
    try { localStorage.setItem(LS_MODEL, JSON.stringify(state.model)); } catch (e) { /* ignore */ }
    $('modelMask').classList.remove('on');
    paintModelPill();
    toast('模型已保存');
  }

  /* ---------- transport ---------- */
  function upstreamMsg(status, t, ctx) {
    var msg = t;
    try {
      var j = JSON.parse(t);
      if (j && j.error) msg = typeof j.error === 'string' ? j.error : (j.error.message || JSON.stringify(j.error));
      else if (j && j.message) msg = j.message;
      else if (j && j.detail) msg = j.detail;
    } catch (e) { /* keep raw */ }
    msg = String(msg).slice(0, 240);
    var mine = ctx || state.model || {};
    var tip = '';
    if (status === 401 || status === 403) {
      var zhipu = mine.provider === 'zhipu' || /bigmodel/i.test(mine.baseURL || '');
      tip = zhipu
        ? '\n\n智谱的 Key 是「API Key ID + . + secret」一长串，只在创建那一刻显示一次。列表里那列是打码值（像 5418...oNNE），复制到的都用不了。点右上「新建 API Key」，建完当场复制。'
        : '\n\n提示：Key 填错了或已失效，点「重新填 Key」换一个。';
    } else if (status === 404) tip = '\n\n提示：模型名或接口地址不对。';
    else if (status === 402 || status === 429) tip = '\n\n提示：额度用完了或请求太频繁，等一会儿再试。';
    else if (status >= 500) tip = '\n\n提示：对方服务器临时故障，稍等再试。';
    return '模型返回 ' + status + '：' + msg + tip;
  }

  // 换家的时候只在控制台留一句，界面上不弹 —— 兜底本来就该是安静的
  function noteSwitch(err, i, total, t, wait) {
    console.warn('[兜底] ' + t.model + ' 不行（' + (err.status || err.kind || '?') + '），'
      + (i + 1 < total ? '换下一家' : '后面没了') + '，冷却 ' + Math.round(wait / 1000) + ' 秒');
  }

  // 判一段回答能不能用：能用就别折腾，不能用就让兜底层换一家再试
  function usable(min) {
    return function (text) {
      var t = String(text == null ? '' : text).trim();
      if (t.length < (min || 4)) return false;
      if (/^(抱歉|对不起|很抱歉|无法|我不能|作为一个)/.test(t)) return false;   // 拒答等于没干活
      return true;
    };
  }

  /* ---------- 全局打断：点「停止」立刻掐断所有在途的模型请求 ---------- */
  var activeAbort = null;   // 当前这一批请求共用的 AbortController
  function beginRun() {
    if (activeAbort) { try { activeAbort.abort(); } catch (e) { /* ignore */ } }
    activeAbort = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    return activeAbort;
  }
  function stopRun() {
    if (activeAbort) { try { activeAbort.abort(); } catch (e) { /* ignore */ } }
    activeAbort = null;
  }
  function endRun(ac) {
    if (activeAbort === ac) activeAbort = null;
  }
  function isStopped(ac) {
    return !!(ac && ac.signal && ac.signal.aborted);
  }

  function once(messages, opt) {
    opt = opt || {};
    var ac = opt._ac || beginRun();
    return FA.run(FA.chain(state.model), function (t) {
      return FA.post({
        baseURL: t.baseURL,
        apiKey: t.apiKey,
        model: t.model,
        messages: messages,
        stream: false,
        temperature: typeof opt.t === 'number' ? opt.t : 0.9,
        max_tokens: opt.max_tokens || 1800
      }, { timeout: opt.timeout, signal: ac && ac.signal }).then(function (res) {
        return FA.readText(res, 60000);
      }).then(function (txt) {
        var j = JSON.parse(txt);
        var c = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
        return String(c || '');
      }).catch(function (e) {
        if (e && e.status) e.message = upstreamMsg(e.status, e.raw != null ? e.raw : e.message, t);
        else if (e && e.name === 'SyntaxError') throw FA.shapeFail('返回的不是 JSON');
        throw e;
      });
    }, { ok: opt.ok, onSwitch: opt.onSwitch || noteSwitch }).finally(function () {
      endRun(ac);
    });
  }

  function stream(messages, onDelta, opt) {
    opt = opt || {};
    var ac = opt._ac || beginRun();
    var spoke = false;   // 已经吐出去半个字了，就不能再换家，否则用户会看见重复的两段
    function delta(full) { spoke = true; onDelta(full); }
    return FA.run(FA.chain(state.model), function (t) {
      return FA.post({
        baseURL: t.baseURL,
        apiKey: t.apiKey,
        model: t.model,
        messages: messages,
        stream: true,
        temperature: typeof opt.t === 'number' ? opt.t : 0.8,
        max_tokens: opt.max_tokens || 1400
      }, { timeout: opt.timeout, signal: ac && ac.signal }).then(function (res) {
        return FA.readStream(res, delta);
      }).catch(function (e) {
        if (e && e.kind === 'abort') throw e;   // 用户停止：原样上抛，别包成「传输中断」
        if (e && e.status) e.message = upstreamMsg(e.status, e.raw != null ? e.raw : e.message, t);
        if (spoke && e.kind !== 'cut') throw FA.cutFail(e && e.message);
        throw e;
      });
    }, { onSwitch: opt.onSwitch || noteSwitch }).finally(function () {
      endRun(ac);
    });
  }

  /* ---------- 三个轮子 ---------- */
  // 轮子的固定名号（量级/规矩/歪招）永不改，改的只是每一格里的词条。
  // 词条分两套：GENERIC_WHEELS 是通用兜底（没接模型时也能摇，但跟你的话题无关）；
  // 接了模型之后，会照你起点那句话现造一套塞进 WHEELS，让每一格都贴着你的话题。
  var WHEEL_META = [
    { k: '量级', n: '极端镜' },
    { k: '规矩', n: '限制镜' },
    { k: '歪招', n: '荒谬镜' }
  ];

  var GENERIC_WHEELS = [
    {
      k: '量级', n: '极端镜', bank: [
        { t: '只做三十份，卖完就收' },
        { t: '一个巴掌那么大' },
        { t: '大到占满整条街' },
        { t: '十年不换，每天都一模一样' },
        { t: '一个人三小时做完' },
        { t: '只做一件事，其余全砍' },
        { t: '一句话就能说完' },
        { t: '做一年才做得出来' },
        { t: '每天只开两小时' },
        { t: '全部白送，一分不收' },
        { t: '小到能装进口袋' },
        { t: '一次只放一个人进去' }
      ]
    },
    {
      k: '规矩', n: '限制镜', bank: [
        { t: '得先讲价才卖给你' },
        { t: '得排四十分钟才轮到' },
        { t: '只收现金，还得自己找零' },
        { t: '不许写名字，只能看图猜' },
        { t: '进门先交一样东西' },
        { t: '必须带一个陌生人来' },
        { t: '只能用手势点单' },
        { t: '得先答对一道题' },
        { t: '走之前要留一句话' },
        { t: '每次只能待十分钟' },
        { t: '不许重复上一次的做法' },
        { t: '让最后来的人决定什么时候关门' }
      ]
    },
    {
      k: '歪招', n: '荒谬镜', bank: [
        { t: '价格由你能夸到什么程度决定' },
        { t: '上场之前先讲一个故事' },
        { t: '所有人投票选出今天最好的一个' },
        { t: '自己打分，低了就重做' },
        { t: '每次来都要换一种说法' },
        { t: '由进来的人决定明天做什么' },
        { t: '最后一个走的人负责关灯' },
        { t: '给每样东西编一个假来历' },
        { t: '全程不许说话' },
        { t: '做的人要先蒙上眼睛' },
        { t: '全程录下来，剪成三十秒' },
        { t: '每天抽一个人免单，理由全靠编' }
      ]
    }
  ];

  // 当前生效的轮子。接上模型、造好之后会被「照你这句话造」的那套替换掉。
  var WHEELS = GENERIC_WHEELS;

  // 造轮子过程中别重入
  var wheelsBusy = false;

  // 校验/清洗一组轮子：必须是 3 个，每个至少 5 条有效短句，否则返回 null
  function normalizeWheels(arr) {
    if (!Array.isArray(arr) || arr.length !== 3) return null;
    var out = [];
    for (var i = 0; i < 3; i++) {
      var g = arr[i];
      var bank = [];
      var src = (g && Array.isArray(g.bank)) ? g.bank : (Array.isArray(g) ? g : null);
      if (!src) return null;
      for (var j = 0; j < src.length; j++) {
        var item = src[j];
        var t = (item && typeof item.t === 'string') ? item.t : (typeof item === 'string' ? item : '');
        t = String(t).replace(/\s+/g, ' ').trim().replace(/^["'「『]+|["'」』]+$/g, '');
        if (t.length >= 2 && t.length <= 26) bank.push({ t: t });
      }
      if (bank.length < 5) return null;
      out.push({ k: WHEEL_META[i].k, n: WHEEL_META[i].n, bank: bank });
    }
    return out;
  }

  // 把模型吐回来的字拆成三组词条（先试 JSON，再按「量级/规矩/歪招」标题拆）
  function parseWheels(text) {
    var t = String(text || '');
    try {
      var j = JSON.parse(t);
      if (Array.isArray(j) && j.length === 3) {
        var w = normalizeWheels(j.map(function (g) { return g; }));
        if (w) return w;
      }
    } catch (e) { /* 不是 JSON，按行拆 */ }
    var groups = { '量级': [], '规矩': [], '歪招': [] };
    var cur = null;
    t.split(/\r?\n/).forEach(function (line) {
      var m = line.match(/^(量级|规矩|歪招)\s*[:：]\s*$/);
      if (m) { cur = m[1]; return; }
      if (!cur) return;
      var item = line.replace(/^\s*(?:[-•·*]|\d+[.、)）])\s*/, '').trim();
      if (item.length >= 2 && item.length <= 26) groups[cur].push(item);
    });
    return normalizeWheels(['量级', '规矩', '歪招'].map(function (name) {
      return { bank: groups[name] };
    }));
  }

  // 起点里经常有模型不认识的名字（游戏、动漫、牌子、某个地方的玩法）。
  // 这里给所有生成立一条规矩：只认用户写得出的字面信息 + 用户自己补的说明，缺了就说不知道，不许编。
  var NO_INVENT = '用户提到的具体作品 / 品牌 / 人名 / 地名（某个游戏、动漫、产品、店铺），如果你只认得这个名字、并不知道它里面的角色、关卡、玩法、画面、剧情，'
    + '就绝不许编造这些细节，只把它当成「一类东西」来处理，用用户写出来的字面意思和下面给的说明来想。编错比说不知道更糟。'
    + '也不许把名字拆成单字当素材：名字叫「萌猫公园」，不代表每条都得写猫和公园——那是凑字，不是出点子。';

  // 给模型看的背景：起点 + 用户对那个名字的说明（有的话，它就是唯一可信的事实来源）
  // 三台机器真正吃进去的那句话：有聚焦就用墙上那条，没有才用原句
  function activeSeed() {
    return (state.focus && state.focus.text) ? state.focus.text : state.seed;
  }

  // 机器头上那行「这次吃的是哪句」：拎了墙上某条就明说，并留一个退回原句的叉
  function seedHead() {
    var f = state.focus;
    if (f) {
      return '<span class="sseed focus" title="' + esc(f.text) + '">' +
        '<em>' + (state.mode === 'part' ? '翻的是' : '起点') + '</em>' +
        '<span class="stxt">' + esc(f.text) + '</span>' +
        '<button type="button" class="sback" data-unfocus="1" title="回到原来那句话">×</button>' +
        '</span>';
    }
    return '<span class="sseed">' + (state.seed ? esc(state.seed) : '还没写题目') + '</span>';
  }

  function seedCtx(seed) {
    var s = (typeof seed === 'string' && seed) ? seed : activeSeed();
    var out = ['用户这句话：' + s];
    var b = briefVal();
    // 拆的是墙上另一条时：这份「这个名字是什么」是给原句写的。
    // 这一条自己没提到那个名字，就别硬塞——会平白把模型拽回原句的语境里。
    if (b && state.focus) {
      var nm = extractName(state.seed);
      if (!nm || s.indexOf(nm) < 0) b = '';
    }
    if (b) {
      out.push('');
      if (state.briefSrc === 'web') {
        // 查来的，不是用户说的：宁可让它将信将疑，也别让它把错的当圣旨
        out.push('下面这句是页面刚联网查到的公开资料，用来告诉你那个名字指的是什么。它比凭空猜可靠，但可能不完整：' + b);
        out.push('关于它的具体内容以这句为准，这句没说的（具体角色名、关卡名、剧情细节）不要自己编。');
      } else {
        out.push('用户自己说明过这句话里那个东西是什么（这是唯一可信的事实来源，关于它的具体内容只准用这一句）：' + b);
      }
    }
    return out.join('\n');
  }

  function wheelsPrompt(seed) {
    return [
      '你是一台灵感老虎机的造轮工。用户给了一句话，你要把它拆成三个「轮子」，每个轮子 10 条短句，用来随机拼点子。',
      '',
      seedCtx(seed),
      '',
      '第一行先写你对这句话的理解，格式就一种：',
      '理解：＜你判断这件事要做的是什么，20 字以内＞',
      '如果这句话里有你不认识的名字（某个游戏、动漫、品牌、地方），就照实写：',
      '理解：不知道「那个名字」是什么',
      '拿不准就写不知道，认错比说不知道更糟。',
      '',
      '三个轮子的含义（固定，别改名）：',
      '1. 量级——把这件事的规模、数量、时长、尺寸往极端里推，每条是一个具体设定。',
      '2. 规矩——给这件事加一条别扭、但具体、可执行的规则或门槛。',
      '3. 歪招——一个不该成立、但仔细一想居然成立的荒谬玩法。',
      '',
      '硬性要求：',
      '1. 每条都必须死死贴着这件事本身：是游戏就写游戏里的操作和场面，是文案就写文案里的字，绝不许跑题到别的事。',
      '2. 不许拿题目里的一个字来凑数（题目里有「猫」，就十条全是猫；有「公园」，就十条全是公园）。每条都得是一个独立的设定或场面，换个字照样成立的不算。',
      '3. 每条不超过 16 个字，口语、有画面、读得见。',
      '4. 三个轮子之间不许有重复。',
      '5. ' + NO_INVENT,
      '6. 除了第一行的「理解：」，其余只输出下面的格式，一个多余的字都别写：',
      '',
      '量级：',
      '1. ……',
      '2. ……',
      '（共 10 条）',
      '',
      '规矩：',
      '1. ……',
      '（共 10 条）',
      '',
      '歪招：',
      '1. ……',
      '（共 10 条）'
    ].join('\n');
  }

  // 模型交回来的第一行「理解：……」，用来让用户一眼看到它有没有认错
  function parseGuess(text) {
    var m = String(text || '').match(/^[\s>*「]*理解\s*[:：]\s*(.+)$/m);
    if (!m) return '';
    return m[1].replace(/[\s。；;，,]+$/, '').replace(/^[「『"]|[」』"]$/g, '').trim().slice(0, 40);
  }

  function genWheels(seed) {
    if (!state.model) return Promise.resolve(null);
    return once([
      { role: 'system', content: '你只输出符合要求的列表，不解释、不寒暄、不加任何前后缀。' },
      { role: 'user', content: wheelsPrompt(seed) }
    ], { t: 0.9, max_tokens: 1800, ok: function (x) { return !!parseWheels(x); } }).then(function (text) {
      var banks = parseWheels(text);
      return banks ? { banks: banks, guess: parseGuess(text) } : null;
    }).catch(function (e) {
      console.warn('造轮子失败', e);
      return null;
    });
  }

  function applyWheels(banks, seed) {
    var w = normalizeWheels(banks);
    if (!w) return false;
    WHEELS = w;
    state.wheels = w;
    state.wheelsSeed = seed || state.seed || '';
    return true;
  }

  function setWheelStatus(html) {
    var el = $('wheelstat');
    if (!el) return;
    if (!html) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    el.innerHTML = html;
  }

  /* ---------- 「这句里那个名字是什么」 ---------- */
  // 用户写「类似某某公园的游戏」，模型可能根本不知道那个东西是什么，就会抓住「猫」这个字硬凑。
  // 所以：① 模型先写一句「我当它是……」，认错了用户一眼看见；② 用户可以补一句它到底是什么，
  // 这句说明从此就是唯一可信的事实。补完，三台机器一起照新理解重造。
  /* ---------- 起点里的名字：本地先认出来，不等模型自省 ---------- */
  // 用户的切肤之痛：写「想做一个类似萌猫公园的游戏」，模型没听过这个名字，就抓住「猫」「公园」
  // 两个字硬凑十条（猫咪生病了、猫咪会打篮球…），看着条条贴题，其实全是在蹭题面的字。
  // 等模型自己说「我不知道」不可靠——它更愿意装作懂。所以在**开工之前**先把名字抠出来问一句。
  // 名字的尽头：出了这些词，就不是名字了
  var NAME_STOP = '的|那种|那样|这种|这样|之类|那些|这些|差不多|类似|一样|相同|，|。|、|；|！|？|但|而且|然后|不过|要是|如果|\\s|$';
  // 这些是通用词，不是名字。问「抽奖是什么」纯属打扰
  var NAME_BAD = ['游戏', '活动', '东西', '玩法', '方式', '感觉', '样子', '风格', '效果', '项目', '事情',
    '产品', '作品', '地方', '节目', '电影', '动画', '广告', '海报', '网页', '软件', '工具', '视频',
    '计划', '方案', '设计', '抽奖', '打卡', '签到', '拼团', '直播', '短视频', '同事', '客户', '老师'];

  // 统一收口：不合格的名字一律当没认出（宁可少问一句，也别问一句废话）
  function nameOK(n) {
    n = String(n || '').trim()
      .replace(/^(?:一下|一个|一款|几款|几种|那种|这种)\s*/, '')
      .replace(/[的地得]\s*$/, '')
      .trim();
    if (n.length < 2 || n.length > 12) return '';
    if (/^[的地得是和与跟像比把给做搞想]/.test(n)) return '';
    if (NAME_BAD.indexOf(n) >= 0) return '';
    return n;
  }

  function extractName(seed) {
    var s = String(seed || '').replace(/\s+/g, ' ').trim();
    if (!s) return '';
    // ① 书名号、引号里的，最可靠
    var m = s.match(/[《「『“"]([^》」』”"]{2,20})[》」』”"]/);
    if (m && nameOK(m[1])) return nameOK(m[1]);
    // ①.5 英文名常带空格：BABA IS YOU / PICO PARK / DON'T STARVE
    // 下面的中文规则不认空格，会把 BABA IS YOU 截成 BABA，然后去查一个根本不存在的「BABA」
    var en = s.match(/(?:类似|有点儿像|有点像|好像是|像是|像|仿|参考|参照|照着|照搬|山寨)\s*([A-Za-z][A-Za-z0-9'’&.\- ]{1,28}?)(?=\s*(?:的|那种|那样|这类|这种|这个|玩|做|，|。|、|；|$))/);
    if (en && nameOK(en[1])) return nameOK(en[1]);
    // ② 「类似 / 像 / 参考 X 的……」：名字截到分隔词为止
    var re = new RegExp('(?:类似|有点儿像|有点像|好像是|像是|像|仿|参考|参照|照着|照搬|山寨)' +
      '\\s*([\\u4e00-\\u9fa5A-Za-z0-9·]{2,14}?)(?=' + NAME_STOP + ')');
    m = s.match(re);
    if (m && nameOK(m[1])) return nameOK(m[1]);
    return extractName2(s);
  }

  // ③ 「和 X 差不多的……」：「差不多 / 类似 / 一样」是很硬的信号，单独认一条
  function extractName2(seed) {
    var m = String(seed || '').match(
      new RegExp('(?:和|跟|与)\\s*([\\u4e00-\\u9fa5A-Za-z0-9·]{2,14}?)\\s*(?:差不多|类似|一样|相同|很像)'));
    return m ? nameOK(m[1]) : '';
  }

  // 还没说清、又没点「按字面来」，就先别开工
  function pendingName() {
    if (state.focus) return '';       // 拆的是墙上已成型的那条，不用再替原句解释名字
    if (briefVal()) return '';
    if (!state.seed) return '';
    if (state.nameSkip && state.nameSkip === state.seed) return '';
    return extractName(state.seed);
  }

  // ---- 不认识的名字自己去查，别让用户替模型补课 ----
  // 用户凭什么解释「萌猫公园」是什么？他自己也只是听说。查回来才是本分。
  var lookupBusy = false;
  var lookupNote = '';         // '' | 'loading' | 'ok' | 'fail'
  var lookupWhy = '';          // 上次没查到的原因：'' | 'network' | 'parse' | 'noresult'
  var lookupTried = '';        // 查过的名字：失败后不再自动重试，免得一直卡人

  // 名字词典：查过的、你纠正过的都留着，换题目、重启都不用再查一遍
  var NAMEBOOK_KEY = 'po_namebook_v1';
  var lookupCache = (function () {
    try {
      var raw = JSON.parse(localStorage.getItem(NAMEBOOK_KEY) || '{}');
      return (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
    } catch (e) { return {}; }
  })();
  function writeNamebook() {
    try {
      var keys = Object.keys(lookupCache);
      while (keys.length > 60) { delete lookupCache[keys.shift()]; }   // 最多留 60 个名字
      localStorage.setItem(NAMEBOOK_KEY, JSON.stringify(lookupCache));
    } catch (e) { /* 存不下就只留在内存里 */ }
  }
  function rememberName(name, brief) {
    if (!name || !brief) return;
    lookupCache[name] = brief;
    writeNamebook();
  }
  function forgetName(name) {
    delete lookupCache[name];
    writeNamebook();
  }

  function lookupName(name, cb) {
    if (lookupCache[name]) return cb(lookupCache[name], '');
    var done = false;
    function fin(v, why) { if (done) return; done = true; cb(v || '', why || ''); }
    var ac = null;
    try { ac = new AbortController(); } catch (e) { /* 老浏览器就不超时了 */ }
    var timer = setTimeout(function () { if (ac) { try { ac.abort(); } catch (e) {} } fin('', 'network'); }, 9000);
    var opt = ac ? { signal: ac.signal } : undefined;
    fetch('/api/lookup?q=' + encodeURIComponent(name), opt)
      .then(function (r) { return r.json(); })
      .then(function (d) {
        clearTimeout(timer);
        var v = (d && d.ok && d.brief) ? String(d.brief).trim() : '';
        if (v) { rememberName(name, v); fin(v, ''); }
        else fin('', (d && d.why) || 'noresult');   // 没查到要说清是哪一种没查到
      })
      .catch(function () { clearTimeout(timer); fin('', 'network'); });
  }

  // 查不到时的话不该只有一句「没搜到」：断网、搜索站改版、真没这东西，是三种事，
  // 用户能做的事也不一样（等网 / 自己补一句 / 换个名字）
  function failTip(nm, why) {
    if (why === 'parse') return '查名的服务这会儿读不懂搜索结果（搜索站多半改版了）。「' + nm + '」是什么，你说一句我照办。';
    if (why === 'blocked') return '搜索站把查名的请求挡下来了（要人机验证）。「' + nm + '」是什么，你说一句我照办。';
    if (why === 'network') return '连不上搜索站，查不了「' + nm + '」。你说一句它是什么，或者点「按字面来」直接开工。';
    return '没搜到「' + nm + '」。你说一句它是什么，或者点「按字面来」直接开工。';
  }

  // 查到了就直接当成「它是什么」用：用户不用打字，但条上随时能改
  function tryLookup(name) {
    var nm = name || pendingName();
    if (!nm || lookupBusy) return false;
    lookupBusy = true;
    lookupNote = 'loading';
    renderBrief();
    setWheelStatus('正在查「' + nm + '」是什么…不用你解释');
    lookupName(nm, function (brief, why) {
      lookupBusy = false;
      lookupTried = nm;
      if (brief) {
        lookupNote = 'ok';
        var cut = brief.length > 120 ? brief.slice(0, 120).replace(/[^。；;！!？?，,、]*$/, '') || brief.slice(0, 118) : brief;
        state.brief = cut;   // 截断要落在标点边界上，别在一句中间砍断
        state.briefSeed = state.seed;
        state.briefSrc = 'web';       // 联网查的，不是用户说的
        state.guess = '';
        briefEditing = false;
        renderBrief();
        save();
        toast('查到「' + nm + '」是什么了，照这个开工');
        resumeMachine();
      } else {
        lookupNote = 'fail';
        lookupWhy = why || '';
        renderBrief();
        setWheelStatus(failTip(nm, why));
      }
    });
    return false;
  }

  // 开工前的闸口：名字没搞清就先查，查不到才轮到问人
  function nameGate() {
    var nm = pendingName();
    if (!nm) return true;                 // 没名字、已说清、或点了「按字面来」
    if (lookupBusy) return false;
    // 查过的名字：查到了就用缓存里的，别再拦一道。
    // 只有「查过但什么都没查到」才请他补一句——否则换个题目再换回来，会被判成没搜到。
    if (lookupTried === nm && !lookupCache[nm]) {
      lookupNote = 'fail';
      renderBrief();
      setWheelStatus(failTip(nm, lookupWhy));
      return false;
    }
    tryLookup(nm);
    return false;
  }

  var briefEditing = false;
  function briefVal() {
    var b = String(state.brief || '').trim();
    if (!b) return '';
    // 说明只对写它时那句话有效，换了题目自动作废（存档恢复时也走这一道）
    if (state.briefSeed && state.briefSeed !== state.seed) return '';
    return b;
  }

  // 模型那句「理解：xxx」只是在复述原话，还是真的说清了一件事？
  // 复述的话不值得摆出来，更不该配一个「认错了」的按钮。
  function echoOf(g, seed) {
    var norm = function (x) {
      return String(x || '').replace(/[^\u4e00-\u9fa5a-zA-Z0-9]/g, '').toLowerCase();
    };
    var a = norm(g), b = norm(seed);
    if (!a || !b) return false;
    if (a === b) return true;
    if (b.length >= 4 && a.indexOf(b) >= 0) return true;    // 原话被整段装进去了
    if (a.length >= 4 && b.indexOf(a) >= 0) return true;    // 只说出了原话的一部分
    // 原话的碎片：字都在，只是被拆开重组了（「写一份失物招领」← 「给食堂写一份没人想看的失物招领」）
    if (a.length >= 5) {
      var pool = {}, hit = 0;
      for (var i = 0; i < b.length; i++) pool[b[i]] = (pool[b[i]] || 0) + 1;
      for (var j = 0; j < a.length; j++) {
        if (pool[a[j]]) { pool[a[j]]--; hit++; }
      }
      if (hit / a.length >= 0.8) return true;
    }
    return false;
  }

  function renderBrief() {
    var el = $('briefBar');
    if (!el) return;
    if (!state.seed) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;

    if (briefEditing) {
      var pnEdit = pendingName();
      el.className = pnEdit ? 'briefbar warn' : 'briefbar';
      el.innerHTML = '<span class="bk">' + (pnEdit ? '「' + esc(pnEdit) + '」是什么' : '它是什么') + '</span>' +
        '<input id="briefInput" maxlength="120" value="' + esc(briefVal()) + '" ' +
        'placeholder="一句话说清，比如：一个只有猫、没有人的小岛经营游戏">' +
        '<button type="button" class="bs" id="briefSave">就这么定</button>' +
        (pnEdit
          ? '<button type="button" class="bc" id="briefSkip">按字面来</button>'
          : '<button type="button" class="bc" id="briefCancel">算了</button>');
      var inp = $('briefInput');
      if (inp) { inp.focus(); try { inp.setSelectionRange(inp.value.length, inp.value.length); } catch (e) {} }
      return;
    }

    var b = briefVal();
    var g = String(state.guess || '').trim();
    var unknown = /不知道|不确定|没听过|不认识|无法确认|不太清楚/.test(g);
    var pn = pendingName();

    if (b) {
      // 查回来的句子多半以「是一款…」开头，前面直接接上名字，比「说的是是一款」顺
      var nmB = String(extractName(state.seed) || '').replace(/^[《「『“‘]+|[》」』”’]+$/g, '');
      var join = nmB && /^[是为]/.test(b);
      el.className = 'briefbar';
      el.innerHTML = '<span class="bk">' + (join ? '「' + esc(nmB) + '」' : '说的是') + '</span>' +
        '<span class="bv clamp" title="' + esc(b) + '">' + esc(b) + '</span>' +
        '<button type="button" class="bl" id="briefEdit">改</button>';
    } else if (pn && lookupBusy) {
      el.className = 'briefbar';
      el.innerHTML = '<span class="bk">正在查</span><span class="bv">「' + esc(pn) + '」是什么…</span>' +
        '<span class="bx">联网查一下，不用你解释</span>';
    } else if (pn) {
      // 查过了没查到，才需要麻烦他说一句。
      // 三种原因给三种说法：搜索站改版不是「没这东西」，别让人以为是自己记错了名字
      var why = lookupWhy;
      var bk = why === 'parse' ? '查名不通' : (why === 'network' ? '连不上网' : (why === 'blocked' ? '查名被挡' : '没搜到'));
      var bx = why === 'parse'
        ? '联网查名这会儿读不懂搜索结果，写一句最快'
        : '不写也行，点「按字面来」直接开工';
      el.className = 'briefbar warn';
      el.innerHTML = '<span class="bk">' + bk + '</span><span class="bv">「' + esc(pn) + '」是什么？</span>' +
        '<button type="button" class="bl" id="briefEdit">我来说</button>' +
        '<button type="button" class="bl" id="briefRetry">再查一次</button>' +
        '<button type="button" class="bc" id="briefSkip">按字面来</button>' +
        '<span class="bx">' + bx + '</span>';
    } else if (g && unknown) {
      var m = g.match(/「([^」]{1,20})」/);
      el.className = 'briefbar warn';
      el.innerHTML = '<span class="bk">这句里</span><span class="bv">' +
        (m ? '「' + esc(m[1]) + '」我不一定知道是什么' : '有个名字我不一定知道是什么') +
        '</span><button type="button" class="bl" id="briefEdit">补一句，它其实是什么</button>';
    } else if (g && !echoOf(g, state.seed)) {
      // 模型只把原句复述了一遍（「理解：给食堂写一份失物招领」），那就不是「猜」，
      // 显示「我当它是 原句」再加个「认错了」，看着就像出错了
      el.className = 'briefbar';
      el.innerHTML = '<span class="bk">我当它是</span><span class="bv">' + esc(g) + '</span>' +
        '<button type="button" class="bl" id="briefEdit">认错了，我来说</button>';
    } else {
      el.className = 'briefbar';
      el.innerHTML = '<span class="bk">这句里</span>' +
        '<span class="bv bw">要是有我不认识的名字（游戏、动漫、牌子、某个地方），点右边告诉我它是什么，点子才不跑偏</span>' +
        '<button type="button" class="bl" id="briefEdit">补一句</button>';
    }
  }

  // 名字说完（或点了「按字面来」）：该造的这时候才造
  function resumeMachine() {
    if (!state.seed) return;
    if (state.mode === 'auct') {
      var a = state.auct || (state.auct = blankAuct());
      if (!a.items.length && !a.loading) dealAuct();
      else renderAuction();
    } else if (state.mode === 'part') {
      renderPart();          // 反转是用户自己点「找出五个默认」，这里只把状态刷一遍
    } else {
      ensureWheels();
      renderSlot();
    }
  }

  // 「按字面来」：问过一次就够，别把人堵在门口。拼出来像不像，他自己看得见
  function skipName() {
    state.nameSkip = state.seed;
    briefEditing = false;
    state.guess = '';
    renderBrief();
    save();
    resumeMachine();
    toast('那就按字面来。词条跑了偏，点上面「补一句」还能救');
  }

  function setBrief(text) {
    var v = String(text || '').trim().slice(0, 120);
    state.brief = v;
    state.briefSeed = state.seed;
    state.briefSrc = 'user';         // 用户亲口说的，比查来的更算数
    state.guess = '';            // 用户说了算，模型那句猜的就不用了
    briefEditing = false;
    if (!v) { state.nameSkip = state.seed; }   // 空着提交也算「按字面来」
    renderBrief();
    save();
    if (!v) { resumeMachine(); return; }
    // 你亲口纠正过的比网上查的算数：存进词典，下次直接用你这句
    var nmU = String(extractName(state.seed) || '').replace(/^[《「『“‘]+|[》」』”’]+$/g, '');
    if (nmU) rememberName(nmU, v);
    // 没有模型就重造不了（兜底词库跟这句话无关），别把已经有的东西清掉，
    // 只把说明存住，等接上模型再照它重造。
    if (!state.model) {
      setWheelStatus('说明存住了。接上模型后，三台机器会照这句说明重造。');
      return;
    }
    // 说明变了，之前照旧理解造出来的东西全部作废，重造当前这一台
    if (state.mode === 'auct') {
      state.auct = blankAuct();
      renderAuction();
      dealAuct();
    } else if (state.mode === 'part') {
      state.part = blankPart();
      renderPart();
    } else {
      state.wheels = null; state.wheelsSeed = '';
      state.slot = blankSlot();
      if (state.seed) buildWheels(activeSeed());
      else renderSlot();
    }
    toast('按你说的重造了');
  }

  function onBriefClick(e) {
    var t = e.target;
    var id = t && t.id;
    if (id === 'briefEdit') { briefEditing = true; renderBrief(); return; }
    if (id === 'briefCancel') { briefEditing = false; renderBrief(); return; }
    if (id === 'briefSkip') { skipName(); return; }
    if (id === 'briefRetry') {
      var nm = pendingName();
      if (!nm) return;
      forgetName(nm);
      lookupTried = '';
      lookupNote = '';
      lookupWhy = '';
      tryLookup(nm);
      return;
    }
    if (id === 'briefSave') {
      var i = $('briefInput');
      return setBrief(i ? i.value : '');
    }
  }
  function onBriefKey(e) {
    if (e.target && e.target.id === 'briefInput') {
      if (e.key === 'Enter') { e.preventDefault(); var i = $('briefInput'); setBrief(i ? i.value : ''); }
      else if (e.key === 'Escape') { briefEditing = false; renderBrief(); }
    }
  }

  function buildWheels(seed) {
    if (wheelsBusy) return;
    wheelsBusy = true;
    setWheelStatus('正在照你这句话造三个轮子…（几秒钟）');
    genWheels(seed).then(function (res) {
      wheelsBusy = false;
      if (activeSeed() !== seed) return;   // 中途改了起点，这批作废
      if (res && applyWheels(res.banks, seed)) {
        state.guess = res.guess || '';
        state.slot = blankSlot();
        renderSlot();
        renderBrief();
        setWheelStatus('');
        save();
        if (!briefVal() && /不知道|不确定|没听过|不认识/.test(state.guess)) {
          toast('这个名字我没把握——点上面那行补一句它是什么，点子才不会跑偏');
        } else {
          toast('轮子照你的话造好了，开摇');
        }
      } else if (!state.model) {
        setWheelStatus('还没接模型——轮子暂时是通用库。接上模型，它才会照你这句话造三个轮子。');
      } else {
        setWheelStatus('轮子没造出来，先用通用库顶上；点「重造轮子」再试一次。');
      }
    });
  }

  // 确保当前轮子跟起点对得上：对不上就重造（或提示去接模型）
  function ensureWheels() {
    if (!state.seed) return;
    if (state.wheels && state.wheelsSeed === activeSeed()) { WHEELS = state.wheels; return; }
    var pn = pendingName();
    if (!nameGate()) {        // 名字不认识：先自己去查，查不到才问他
      if (pn && !lookupBusy) setWheelStatus(failTip(pn, lookupWhy));
      return;
    }
    state.wheels = null; state.wheelsSeed = '';
    WHEELS = GENERIC_WHEELS;
    if (state.model) buildWheels(activeSeed());
    else setWheelStatus('还没接模型——轮子暂时是通用库。接上模型，它才会照你这句话造三个轮子。');
  }

  function regenWheels() {
    if (state.slot && state.slot.spinning) return;
    if (!state.model) { openModelModal(); return toast('先接一个模型，它才能照你的话造轮子'); }
    if (!state.seed) return toast('先写一句你想做的事');
    state.wheels = null; state.wheelsSeed = '';
    WHEELS = GENERIC_WHEELS;
    state.slot = blankSlot();
    renderSlot();
    buildWheels(activeSeed());
  }

  if (!state.slot) state.slot = blankSlot();

  /* ---------- 举牌：八条上桌，选中的点子展开成三个做法 ---------- */
  var AUC = { lots: 8 };

  function blankAuct() {
    return { items: [], done: 0,
             loading: false, mounted: false, phase: 'lots', exp: null };
  }

  function auctPrompt(seed) {
    return [
      '你是一台点子拍卖会的供货人。',
      '',
      seedCtx(seed),
      '',
      '请给 8 条「能直接动手做」的完整点子，每条一句话，20-34 个字。',
      '',
      '硬性要求：',
      '1. 每条都必须死死贴着这件事：出现具体的角色、对象、动作，绝不许写「这个产品」「这个东西」「它」。',
      '2. 8 条必须走在完全不同的路上：有的改规模，有的加一道门槛，有的把前提故意写反，有的换服务对象。',
      '3. 不许出现「提升体验」「增强互动」这类空话，每条都得是一个能拍出来的具体场面。',
      '4. 不许拿题目里的一个字反复凑数，八条要能看出八种不同的做法。',
      '5. ' + NO_INVENT,
      '6. 只输出 8 行，写成「1. ……」「2. ……」，别写标题、别解释、别分点说明。'
    ].join('\n');
  }

  function parseLots(text) {
    var out = [];
    String(text || '').split(/\r?\n/).forEach(function (line) {
      var t = line.replace(/^\s*(?:[-•·*]|\d+[.、)）])\s*/, '').trim()
        .replace(/^[\"'「『]+|[\"'」』]+$/g, '')
        .replace(/[。；;]$/, '');
      if (t.length >= 8 && t.length <= 46 && out.indexOf(t) < 0) out.push(t);
    });
    return out.length >= AUC.lots ? out.slice(0, AUC.lots) : null;
  }

  // 没接模型时的兜底：拿当前三个轮子随机拼句子（跟老虎机同源，至少贴题）
  function fallbackLots() {
    var src = (WHEELS && WHEELS.length === 3) ? WHEELS : GENERIC_WHEELS;
    var out = [], guard = 0;
    while (out.length < AUC.lots && guard++ < 120) {
      var s = src.map(function (W) {
        var b = W.bank;
        return b[Math.floor(Math.random() * b.length)].t;
      }).join('；') + '。';
      if (out.indexOf(s) < 0) out.push(s);
    }
    return out;
  }

  function fetchLots() {
    if (!state.model) return Promise.resolve(fallbackLots());
    return once([
      { role: 'system', content: '你只输出符合要求的列表，不解释、不寒暄、不加前后缀。' },
      { role: 'user', content: auctPrompt(activeSeed()) }
    ], { t: 0.95, max_tokens: 780, ok: function (x) { return !!parseLots(x); } }).then(function (text) {
      var list = parseLots(text);
      if (!list) throw new Error('这批货没挑好');
      return list;
    }).catch(function () { return fallbackLots(); });
  }

  /* --- 举牌之后：把一条点子推到三个方向 --- */
  function expandPrompt(src) {
    return [
      '刚才摆上桌的一条点子，被人举牌拿下了：',
      '「' + src + '」',
      '',
      '现在请把它往前推一步，给出 3 个「具体怎么做」的版本。',
      '',
      '要求：',
      '1. 三条方向必须完全不同：',
      '   一条往小了做（一个人、一天之内就能做完的规模），',
      '   一条往怪里做（做法本身就让人想不到，但仍然做得出来），',
      '   一条往实了做（真能写成一份流程交给别人执行）。',
      '2. 每条 18-32 个字，必须出现具体的动作、物件或场面。',
      '3. 不许写「优化」「提升」「完善」「打造」这类词。',
      '4. 三条都要能一眼看出是「' + String(src).slice(0, 16) + '……」这条延伸出来的，不是另起一个题目。',
      '5. ' + NO_INVENT,
      '6. 只输出 3 行，写成「1. ……」「2. ……」「3. ……」，别写标题、别解释、别分点说明。'
    ].join('\n');
  }

  function parseOpts(text) {
    var out = [];
    String(text || '').split(/\r?\n/).forEach(function (line) {
      var t = line.replace(/^\s*(?:[-•·*]|\d+[.、)）])\s*/, '').trim()
        .replace(/^[\"'「『]+|[\"'」』]+$/g, '')
        .replace(/[。；;]$/, '');
      if (t.length >= 8 && t.length <= 56 && out.indexOf(t) < 0) out.push(t);
    });
    return out.length >= 3 ? out.slice(0, 3) : null;
  }

  function fetchOpts(src) {
    // 没接模型就推不动。宁可给个空列表让界面直说「推不出来」，也不假装推了三条
    if (!state.model) return Promise.resolve([]);
    return once([
      { role: 'system', content: '你只输出符合要求的列表，不解释、不寒暄、不加前后缀。' },
      { role: 'user', content: expandPrompt(src) }
    ], { t: 0.95, max_tokens: 420, ok: function (x) { return !!parseOpts(x); } }).then(function (text) {
      return parseOpts(text) || [];
    }).catch(function () { return []; });
  }

  function dealAuct() {
    var a = state.auct || (state.auct = blankAuct());
    if (a.loading) return;
    if (!nameGate()) {        // 名字不认识：先查清它是什么，别拿八条空话糊弄
      a.loading = false;
      renderAuction();
      return;
    }
    a.loading = true;
    a.phase = 'lots';
    a.exp = null;
    renderAuction();
    var seed = activeSeed();
    fetchLots().then(function (list) {
      if (activeSeed() !== seed) return;        // 中途改了起点，这批作废
      a.loading = false;
      a.items = list.slice(0, AUC.lots).map(function (t, i) {
        return { id: 'L' + Date.now().toString(36) + i, text: t };
      });
      renderAuction();
      save();
    });
  }

  function renderAuction() {
    if (state.mode !== 'auct') return;
    if (!state.auct) state.auct = blankAuct();
    $('rnum').textContent = '第 ' + (state.round || 1) + ' 局';
    if (!state.auct.mounted || !$('aucPanel')) mountAuction();
    updateAuctUI();
  }

  function mountAuction() {
    var h = [];
    h.push('<div class="panel slot auct" id="aucPanel">');
    h.push('<div class="marquee" aria-hidden="true"></div>');
    h.push('<div class="shd"><span class="sbadge">点子拍卖会</span>' +
      seedHead() +
      '<span class="sleft" id="aleft"></span></div>');
    h.push('<div class="lots" id="lots"></div>');
    h.push('<div class="aucfoot">' +
      '<button type="button" class="sbt" id="redealBtn">换一批</button>' +
      '<button type="button" class="sbt" id="newAuctBtn">开新的一场</button>' +
      '<button type="button" class="sbt" id="asfxBtn">音效 ' + (SFX.on ? '开' : '关') + '</button>' +
      '<span class="hint" id="aucHint"></span>' +
      '</div>');
    h.push('</div>');
    $('qwrap').innerHTML = h.join('');
    state.auct.mounted = true;
    updateAuctUI();
  }

  function lotHtml(it, i) {
    return '<div class="lot">' +
      '<span class="lnum">' + (i + 1) + '</span>' +
      '<div class="ltxt">' + esc(it.text) + '</div>' +
      '<button type="button" class="sbt" data-continue="' + it.id + '">用这个方案</button>' +
      '<button type="button" class="lbid" data-bid="' + it.id + '">举牌</button>' +
      '</div>';
  }

  function expHtml(a) {
    var e = a.exp;
    if (!e) return '';
    var h = ['<div class="expbox">'];
    h.push('<div class="expsrc"><span class="exlab">你举的这条</span>' + esc(e.src) + '</div>');
    if (e.loading) {
      h.push('<div class="aucmsg">正在把它往三个方向推…（几秒钟）</div>');
    } else if (!e.opts.length) {
      h.push('<div class="aucmsg">这台机器推不动——要接上模型才能展开成三个做法。' +
        '这条你可以直接用原句钉上去。</div>');
      h.push('<div class="expfoot"><button type="button" class="sbt" data-takesrc="1">就用原句</button></div>');
    } else {
      h.push('<div class="exphint">挑一种做法加入想法墙。</div>');
      e.opts.forEach(function (t, k) {
        h.push('<div class="expopt">' +
          '<span class="onum">' + (k + 1) + '</span>' +
          '<div class="otxt">' + esc(t) + '</div>' +
          '<button type="button" class="ogo" data-opt="' + k + '">要这条</button>' +
          '</div>');
      });
    }
    h.push('</div>');
    return h.join('');
  }

  function updateAuctUI() {
    var a = state.auct;
    if (!a || !$('lots')) return;
    var ph = a.phase;

    $('aleft').textContent = a.loading ? '正在上货…'
      : (a.done ? ('已经钉了 ' + a.done + ' 条') : '还没举牌');

    var h = [];
    if (a.loading) {
      h.push('<div class="aucmsg">正在照你这句话挑货…（几秒钟）</div>');
    } else if (ph === 'expand') {
      h.push(expHtml(a));
    } else if (!a.items.length) {
      h.push('<div class="aucmsg">这批点子挑完了，换一批继续。</div>');
    } else {
      a.items.forEach(function (it, i) { h.push(lotHtml(it, i)); });
    }
    $('lots').innerHTML = h.join('');

    var rd = $('redealBtn');
    if (rd) rd.disabled = a.loading || ph !== 'lots';
    var na = $('newAuctBtn');
    if (na) na.disabled = a.loading;
    var hint = $('aucHint');
    if (hint) {
      hint.textContent = ph === 'expand'
        ? '选中的做法会加入想法墙，可以回到桌面继续挑'
        : '选一条点子，看看它可以怎么做';
    }
  }

  $('customFlow').onclick = function () { continueIdea('', $('seed').value.trim()); };
  function continueIdea(choice, task) {
    try {
      sessionStorage.setItem('po:flow:incoming', JSON.stringify({task: task ?? state.seed, choice: choice}));
      location.href = '/#conversation';
    } catch (_) { toast('浏览器无法保存这个方案，请复制后带到竞技台。'); }
  }
  function bidLot(id) {
    var a = state.auct;
    if (!a || a.loading || a.phase !== 'lots') return;
    var i = -1;
    a.items.forEach(function (x, k) { if (x.id === id) i = k; });
    if (i < 0) return;
    var it = a.items[i];
    a.items.splice(i, 1);            // 举中的从桌上撤下来，进到展开台
    var exp = { src: it.text, opts: [], loading: true };
    a.exp = exp;
    a.phase = 'expand';
    SFX.sold();
    updateAuctUI();
    save();
    var seed = activeSeed();
    fetchOpts(it.text).then(function (list) {
      if (state.auct !== a || a.exp !== exp || activeSeed() !== seed) return;
      exp.loading = false;
      exp.opts = list || [];
      updateAuctUI();
      save();
    });
  }

  // 挑定一条：上墙。这是唯一真正的产出动作
  function takeOpt(k) {
    var a = state.auct;
    if (!a || !a.exp || a.exp.loading) return;
    var t = a.exp.opts[k];
    if (!t) return;
    var ok = addToWall(t, '拍卖会');
    a.done += 1;
    a.exp = null;
    a.phase = 'lots';
    SFX.keep();
    updateAuctUI();
    save();
    toast(ok ? '钉到墙上了' : '这一条墙上已经有了');
  }

  // 推不动的时候：原来那句也是能用的，也可以直接加入想法墙
  function takeSrc() {
    var a = state.auct;
    if (!a || !a.exp) return;
    var ok = addToWall(a.exp.src, '拍卖会');
    a.done += 1;
    a.exp = null;
    a.phase = 'lots';
    SFX.keep();
    updateAuctUI();
    save();
    toast(ok ? '钉到墙上了' : '这一条墙上已经有了');
  }

  function newAuction() {
    var a = state.auct;
    if (!a || a.loading) return;
    state.auct = blankAuct();
    renderAuction();
    dealAuct();
    toast('已开始新一场');
  }

  /* ---------- 反转：把「这件事的五个默认设定」一条条翻过来 ---------- */
  // 原来是「点一下＝扔掉」，问题是扔完没有回声：你点掉门槛，拼出来的句子
  // 好不好你归不了因，玩三次就会发现随便扔都一样。
  // 现在是「点一下＝翻转」：每条默认都带着一个具体的反面，翻完你能预期结果往哪偏。
  var REV_MIN = 5;

  function blankPart() {
    return { pairs: [], result: '', stage: 'idle', loading: false, mounted: false, fallback: false };
  }

  function splitPrompt(seed) {
    return [
      '你是一台「反转」机器的拆解工。',
      '',
      seedCtx(seed),
      '',
      '大多数人做这件事，都默认了五件事。请把这五个默认找出来，',
      '每一条都要同时写清楚两半：默认是什么、翻过来是什么。',
      '',
      '五条分别管：给谁用 / 做成什么形式 / 开始之前要先做什么 / 谁来做 / 做到什么程度就算完。',
      '',
      '硬性要求：',
      '1. 每一行必须写成「默认 ||| 反过来」（中间用三个竖线隔开），两半都是具体的说法。',
      '2. 「反过来」必须同样具体、同样能直接做，不许只是加一个「不」字。',
      '   例：默认「只给本校学生用」→ 反过来「给校门外路过的人用」；',
      '   绝不许写「不给本校学生用」这种只是否定的东西。',
      '3. 两半都要死死贴着这件事，出现具体的对象和动作，不许写「这个产品」「这个东西」。',
      '4. 默认那一半要平凡到人看一眼就点头——它不值钱，值钱的是翻过来那半。',
      '5. 五条之间不许互相重复，翻过来的那一半尤其不许彼此撞车。',
      '6. ' + NO_INVENT,
      '7. 只输出 5 行，别写标题、别解释、别分点说明。'
    ].join('\n');
  }

  function cleanHalf(s) {
    return String(s || '')
      .replace(/^[\s「『"'（(]+|[\s」』"'）)]+$/g, '')
      .replace(/^(?:默认|原来是|现在)?\s*[:：]\s*/, '')
      .replace(/^(?:默认|原来|现在)\s*(?:是|改成|变成)?\s*/, '')
      .replace(/^(?:反过来|翻过来|改成|变成)\s*(?:是|成)?\s*[:：]?\s*/, '')
      .replace(/[。；;，,]$/, '')
      .trim();
  }

  var PAIR_SEP = /\s*(?:\|\|\||\|\||→|⇒|=>|->|\s\/\s|／)\s*/;

  function parsePairs(text) {
    var out = [];
    String(text || '').split(/\r?\n/).forEach(function (line) {
      var raw = String(line || '').trim();
      if (!raw) return;
      raw = raw.replace(/^\s*(?:[-•·*]|\d+[.、)）])\s*/, '');
      var parts = raw.split(PAIR_SEP);
      if (parts.length < 2) {                     // 模型没听话：退一步按「，但是」这类转折切
        var m = raw.match(/^(.{4,40}?)\s*(?:但是|不过|其实|而是|改成|换成|反过来说)\s*(.{4,40})$/);
        if (!m) return;
        parts = [m[1], m[2]];
      }
      var a = cleanHalf(parts[0]);
      var b = cleanHalf(parts.slice(1).join(' '));
      if (!a || !b || a === b) return;
      if (a.length < 3 || a.length > 34 || b.length < 3 || b.length > 34) return;
      var dup = false;
      out.forEach(function (x) { if (x.t === a || x.rev === b) dup = true; });
      if (dup) return;
      out.push({ t: a, rev: b, on: false });
    });
    return out.length >= REV_MIN ? out.slice(0, REV_MIN) : null;
  }

  // 没接模型时的兜底：五条通用默认，至少是「人真会这么干」的那五件
  function fallbackPairs() {
    var s = String(activeSeed() || '').replace(/[；;，,。！!？?].*$/, '').slice(0, 12);
    return [
      { t: '给第一次听说「' + s + '」的人', rev: '只给已经被这件事烦透的人', on: false },
      { t: '做成一个手机里能用的小东西', rev: '做成一张能贴在墙上的纸', on: false },
      { t: '要先报名、先登记才能参与', rev: '路过就能上手，不登记', on: false },
      { t: '由一个固定的人负责张罗', rev: '谁先到谁管，没有负责人', on: false },
      { t: '做到凑够人数就收工', rev: '不设结束，一直挂在那儿', on: false }
    ];
  }

  function fetchPairs() {
    if (!state.model) return Promise.resolve(fallbackPairs());
    return once([
      { role: 'system', content: '你只输出符合要求的列表，不解释、不寒暄、不加前后缀。' },
      { role: 'user', content: splitPrompt(activeSeed()) }
    ], { t: 0.8, max_tokens: 600, ok: function (x) { return !!parsePairs(x); } }).then(function (text) {
      var list = parsePairs(text);
      if (!list) throw new Error('拆得不成形');
      return list;
    }).catch(function () { return fallbackPairs(); });
  }

  function mixPrompt(pairs, prev) {
    var on = pairs.filter(function (x) { return x.on; });
    var off = pairs.filter(function (x) { return !x.on; });
    var lines = [
      seedCtx(),
      '',
      '这件事有五个默认设定，其中 ' + on.length + ' 个已经被翻掉了：'
    ];
    if (on.length) {
      lines.push(on.map(function (x, i) {
        return (i + 1) + '. 原来默认「' + x.t + '」，现在改成「' + x.rev + '」';
      }).join('\n'));
    } else {
      lines.push('（一个都没翻）');
    }
    lines.push('');
    if (off.length) {
      lines.push('仍然按默认来的：');
      lines.push(off.map(function (x, i) { return (i + 1) + '. ' + x.t; }).join('\n'));
      lines.push('');
    }
    lines.push(
      '请按「现在改成」的那几条，把这件事重新做一遍，一句话，20-45 个字。',
      '硬性要求：',
      '1. 翻掉的那几条必须真的改掉，不许偷偷把它改回默认。',
      '2. 没翻的那几条照旧，不要自己乱动。',
      '3. 不许照抄上面任何一条的原话，必须出现新的动作和场面。',
      '4. 不许写「提升体验」「增强互动」这类空话，要是一个能拍出来的具体场面。',
      prev ? '5. 上一版是：「' + prev + '」。这一版必须明显不一样，别改几个字交差。' : '',
      NO_INVENT,
      '不解释，只输出这一句。'
    );
    return lines.filter(function (x) { return x !== ''; }).join('\n');
  }

  function parseMix(text) {
    var t = String(text || '').split(/\r?\n/).map(function (x) { return x.trim(); })
      .filter(function (x) { return x; }).join(' ')
      .replace(/^["'「『]+|["'」』]+$/g, '')
      .replace(/^\s*(?:[-•·*]|\d+[.、)）])\s*/, '')
      .replace(/\s+/g, ' ')
      .trim();
    return t.length >= 8 && t.length <= 90 ? t : null;
  }

  function fetchMix(pairs, prev) {
    var local = pairs.filter(function (x) { return x.on; }).map(function (x) { return x.rev; }).join('，') + '。';
    if (!state.model) return Promise.resolve(local);
    return once([
      { role: 'system', content: '你只输出一句话，不解释、不寒暄、不加前后缀。' },
      { role: 'user', content: mixPrompt(pairs, prev) }
    ], { t: 1.05, max_tokens: 220, ok: function (x) { return !!parseMix(x); } }).then(function (text) {
      return parseMix(text) || local;
    }).catch(function () { return local; });
  }

  function splitPairs() {
    var p = state.part || (state.part = blankPart());
    if (p.loading) return;
    if (!activeSeed()) return toast('先写一句你想做的事');
    if (!nameGate()) {        // 不知道它是什么，五个默认会拆成一堆废话
      p.loading = false;
      renderPart();
      return;
    }
    p.loading = true;
    p.stage = 'pairs';
    p.result = '';
    p.pairs = [];
    p.fallback = !state.model;
    renderPart();
    SFX.pull();
    var seed = activeSeed();
    fetchPairs().then(function (list) {
      if (activeSeed() !== seed) return;    // 中途换了起点，这批作废
      p.loading = false;
      p.pairs = list.slice(0, REV_MIN);
      p.stage = 'pairs';
      renderPart();
      save();
    });
  }

  function flipPair(i) {
    var p = state.part;
    if (!p || p.loading || !p.pairs[i]) return;
    p.pairs[i].on = !p.pairs[i].on;
    p.result = '';          // 约束变了，上一版的结果已经不算数了
    p.stage = 'pairs';
    SFX.lock();
    updatePartUI();
    save();
  }

  function revCount() {
    var p = state.part;
    if (!p) return 0;
    return p.pairs.filter(function (x) { return x.on; }).length;
  }

  function resetReverse() {
    var p = state.part;
    if (!p || p.loading || !p.pairs.length) return;
    if (!revCount()) return;
    p.pairs.forEach(function (x) { x.on = false; });
    p.result = '';
    p.stage = 'pairs';
    SFX.pass();
    updatePartUI();
    save();
    toast('都翻回去了，回到老办法');
  }

  function mixParts() {
    var p = state.part;
    if (!p || p.loading || !p.pairs.length) return;
    var n = revCount();
    if (!n) return toast('一条都没翻，拼出来就是老办法。先翻一个。');
    var prev = p.result || '';
    p.loading = true;
    p.result = '';
    updatePartUI();
    var seed = activeSeed();
    fetchMix(p.pairs, prev).then(function (text) {
      if (activeSeed() !== seed) return;
      p.loading = false;
      p.result = text;
      p.stage = 'result';
      renderPart();
      SFX.win();
      save();
    });
  }

  function partMain() {
    var p = state.part;
    if (!p || p.loading) return;
    if (!p.pairs.length) return splitPairs();
    return mixParts();
  }

  function keepPart() {
    var p = state.part;
    if (!p || !p.result) return;
    var ok = addToWall(p.result, '反转');
    SFX.keep();
    flash($('pline'), 'kept', 420);
    toast(ok ? '钉到右边墙上了' : '这一条已经在墙上了');
  }

  function renderPart() {
    if (state.mode !== 'part') return;
    if (!state.part) state.part = blankPart();
    $('rnum').textContent = '第 ' + (state.round || 1) + ' 局';
    if (!state.part.mounted || !$('partPanel')) mountPart();
    updatePartUI();
  }

  function mountPart() {
    var h = [];
    h.push('<div class="panel slot part" id="partPanel">');
    h.push('<div class="marquee" aria-hidden="true"></div>');
    h.push('<div class="shd"><span class="sbadge">反转</span>' +
      seedHead() +
      '<span class="sleft" id="pleft"></span></div>');
    h.push('<div class="pintro" id="pintro"></div>');
    h.push('<div class="pparts" id="pparts"></div>');
    h.push('<div class="sline empty" id="pline"></div>');
    h.push('<div class="sacts">' +
      '<div class="sactl">' +
      '<button type="button" class="sbt" id="presetBtn">重新拆</button>' +
      '<button type="button" class="sbt" id="resetRevBtn">全部翻回去</button>' +
      '<button type="button" class="sbt" id="psfxBtn">音效 ' + (SFX.on ? '开' : '关') + '</button>' +
      '<span class="hint" id="phint"></span>' +
      '</div>' +
      '<div class="sactr">' +
      '<button type="button" class="keep" id="pkeepBtn" title="留下来">留下来</button>' +
      '<button type="button" class="psplit" id="pmainBtn">找出五个默认</button>' +
      '</div>' +
      '</div>');
    h.push('</div>');
    $('qwrap').innerHTML = h.join('');
    state.part.mounted = true;
    updatePartUI();
  }

  function pairHtml(x, i) {
    return '<button type="button" class="ppair" data-i="' + i + '" data-on="' + (x.on ? '1' : '0') + '">' +
      '<span class="pnum">' + (i + 1) + '</span>' +
      '<span class="pbody">' +
      '<span class="prow pdef"><i>默认</i>' + esc(x.t) + '</span>' +
      '<span class="prow prev"><i>翻成</i>' + esc(x.rev) + '</span>' +
      '</span>' +
      '</button>';
  }

  // 五格刻度：翻了几条，一眼看得出来，不用数
  function revScale(n) {
    var s = '';
    for (var i = 0; i < REV_MIN; i++) s += '<i' + (i < n ? ' class="on"' : '') + '></i>';
    return '<span class="revscale">' + s + '</span>';
  }

  function updatePartUI() {
    var p = state.part;
    if (!p || !$('pparts')) return;
    var n = revCount();
    var total = p.pairs.length;

    $('pleft').innerHTML = p.loading ? '正在找默认…'
      : (total ? ('翻了 ' + n + ' / ' + total + ' 条' + revScale(n)) : '还没找');

    var intro = $('pintro');
    if (intro) {
      if (!total && !p.loading) {
        intro.innerHTML = '点<b>「找出五个默认」</b>，我把「这件事的五个默认」摆出来——' +
          '给谁用、做成什么、要先做什么、谁来做、做到什么程度算完。' +
          '每条都带着一个<b>具体的反面</b>，点一下就翻过去。';
      } else if (p.stage === 'result') {
        intro.innerHTML = '这是翻掉 <b>' + n + '</b> 条之后的版本。不满意就<b>再拼一次</b>' +
          '（设定不变），或者继续翻别的默认。';
      } else {
        intro.innerHTML = '点一条＝<b>翻过去</b>，再点一次＝翻回来。' +
          '翻得越多越不像老办法。' +
          (n ? '现在可以<b>按翻过的重拼</b>。' : '<b>至少翻一条</b>再重拼，不然拼出来就是老办法。');
      }
    }

    var box = $('pparts');
    if (box) {
      var h = [];
      if (p.loading) {
        h.push('<div class="aucmsg">正在把这件事的五个默认找出来…（几秒钟）</div>');
      } else if (!total) {
        h.push('<div class="aucmsg">还没找。点下面「找出五个默认」。</div>');
      } else {
        p.pairs.forEach(function (x, i) { h.push(pairHtml(x, i)); });
      }
      box.innerHTML = h.join('');
    }

    var main = $('pmainBtn');
    if (main) {
      main.textContent = p.loading ? '…'
        : (!total ? '找出五个默认' : (p.stage === 'result' ? '再拼一次' : '按翻过的重拼'));
      main.disabled = p.loading || (total > 0 && n === 0);
    }
    var keep = $('pkeepBtn');
    if (keep) keep.disabled = p.loading || !p.result;
    var rs = $('presetBtn');
    if (rs) rs.disabled = p.loading || !total;
    var rr = $('resetRevBtn');
    if (rr) rr.disabled = p.loading || !n;
    var line = $('pline');
    if (line) {
      if (p.result) {
        line.className = 'sline';
        line.textContent = p.result;
      } else {
        line.className = 'sline empty';
        line.textContent = p.loading ? '拆着呢…' : '翻过之后重拼出来的那句话会出现在这里';
      }
    }
    var hint = $('phint');
    if (hint) {
      hint.textContent = (p.fallback && total)
        ? '还没接模型：这五条是通用默认，接上模型才会真照你那句话找'
        : '翻得越多越偏离老办法';
    }
  }

  // 机器切换：机箱上方的换台条
  var MODE_SUB = {
    slot: '摇到你笑出来，就留下它',
    auct: '八条点子，选中后展开三种做法',
    part: '把这件事的五个默认一条条翻过来'
  };
  function normMode(m) { return MODE_SUB[m] ? m : 'slot'; }

  function applyModeUI() {
    var m = normMode(state.mode);
    var box = $('modes');
    if (box) {
      Array.prototype.forEach.call(box.querySelectorAll('button'), function (b) {
        b.setAttribute('aria-pressed', String(b.dataset.mode === m));
      });
    }
    var sub = $('rsub');
    if (sub) sub.textContent = MODE_SUB[m];
    var foot = $('roundFoot');
    if (foot) foot.style.display = m === 'slot' ? '' : 'none';
  }

  function setMode(m) {
    m = normMode(m);
    state.mode = m;
    if (state.auct) state.auct.mounted = false;
    if (state.part) state.part.mounted = false;
    state.slot.mounted = false;
    $('qwrap').innerHTML = '';
    applyModeUI();
    if (m === 'auct') {
      if (!state.auct) state.auct = blankAuct();
      renderAuction();
      if (!state.auct.items.length && !state.auct.loading && state.auct.phase === 'lots') dealAuct();
    } else if (m === 'part') {
      if (!state.part) state.part = blankPart();
      renderPart();
    } else {
      renderSlot();
      ensureWheels();
    }
    save();
  }

  var WILD = {
    1: { t: 0.75, label: '稳一点', desc: '落得了地，明天就能动手' },
    2: { t: 0.92, label: '正常', desc: '有点想法，但仍然做得出来' },
    3: { t: 1.08, label: '野到没边', desc: '越离谱越好，离谱到笑出来，但仔细一想居然成立' }
  };

  // 完全没想法时，随机丢一个「怪任务」给他
  var SEEDS = [
    '给食堂写一份没人想看的失物招领',
    '说服室友十点后关灯',
    '给一门只有三个人选的选修课做宣传',
    '把高等数学讲给小学生听',
    '为你家猫写一份求职简历',
    '设计一个只有三个人会用的 App',
    '给毕业十年的自己录一段语音',
    '把校运会写成一篇武侠小说',
    '帮宿管阿姨设计一套查寝话术',
    '给图书馆的占座现象想一个解决办法',
    '做一个能让人放下手机的东西',
    '把一门课的知识点做成一副扑克牌',
    '给学校的湖写一份旅游宣传册',
    '为一次失败的比赛做复盘海报',
    '设计一个没人愿意参加但很有意义的社团活动',
    '给校园里的流浪猫写一份族谱',
    '把一次吵架改写成一份合同',
    '给老师写一封「我这次没考好」的说明信'
  ];
  /* ---------- spark wall ---------- */
  function sparkCount() { return state.order.length; }

  function renderWall() {
    var body = $('wbody');
    $('wcnt').textContent = String(sparkCount());
    var mc = $('mobcnt');
    if (mc) mc.textContent = '想法墙 ' + sparkCount();
    $('compose').disabled = sparkCount() === 0 || state.busy;
    if ($('wallMake')) $('wallMake').disabled = sparkCount() === 0 || state.busy || busyMake;
    $('mix').disabled = state.marks.length !== 2 || state.busy;
    $('clearMarks').hidden = state.marks.length === 0;

    if (!sparkCount()) {
      body.innerHTML =
        '<div class="wempty">' +
          '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' +
            '<path d="M9 18h6M10 22h4M12 2a6 6 0 0 0-3.5 10.9c.4.3.5.7.5 1.2V15h6v-.9c0-.5.1-.9.5-1.2A6 6 0 0 0 12 2z"/>' +
          '</svg>' +
          '挑中的想法会钉在这里。<br>攒到 3 个以上，最后那条提示词才像你自己的。' +
        '</div>';
      $('whint').textContent = '点两个想法，我能把它们强行焊在一起';
      save();
      return;
    }

    body.innerHTML = state.order.map(function (k, idx) {
      var s = state.picked[k];
      if (!s) return '';
      var mi = state.marks.indexOf(k);
      var editing = editingKey === k;
      return '<div class="spark' + (s.mix ? ' mix' : '') + '" data-key="' + esc(k) + '"' +
        ' data-mark="' + (mi >= 0 ? '1' : '0') + '" data-n="' + (mi + 1) + '">' +
        (editing
          ? '<textarea class="sedit" spellcheck="false">' + esc(s.text) + '</textarea>' +
            '<div class="sedithint">回车保存 · Esc 取消</div>'
          : '<div class="stext">' + esc(s.text) + '</div>') +
        (s.lens ? '<span class="stag">' + esc(s.lens) + ' · 第 ' + (s.round || 1) + ' 局</span>' : '') +
        '<div class="sacts">' +
          '<span class="sact sdrag" draggable="true" title="按住拖，或用 ↑ ↓ 调顺序">⠿</span>' +
          '<button type="button" class="sact" data-act="up" title="上移"' + (idx === 0 ? ' disabled' : '') + '>↑</button>' +
          '<button type="button" class="sact" data-act="down" title="下移"' + (idx === state.order.length - 1 ? ' disabled' : '') + '>↓</button>' +
          '<button type="button" class="sact" data-act="edit" title="改一下措辞">改</button>' +
          '<button type="button" class="sact' + (state.focus && state.focus.key === k ? ' on' : '') +
            '" data-act="focus" title="把它当成起点，翻的是这一条">翻这条</button>' +
          '<button type="button" class="sact" data-act="continue">用这个方案</button>' +
          '<button type="button" class="sact" data-act="arena" title="交给三个模型各写一版，并排比谁写得好">比稿</button>' +
          '<button type="button" class="sact" data-act="del" title="从墙上删掉">×</button>' +
          '<button type="button" class="sgo" data-use="1" title="把这条带到首页，接着写成能直接用的提示词">' +
            '去写成提示词<b>→</b></button>' +
        '</div>' +
        '</div>';
    }).join('');

    $('whint').textContent = state.marks.length === 2
      ? '两个都选好了，点上面那个按钮'
      : (state.marks.length === 1 ? '再选一个就能焊' : '点两个想法，我能把它们强行焊在一起');
    save();
  }

  function dropPick(key) {
    delete state.picked[key];
    state.order = state.order.filter(function (x) { return x !== key; });
    state.marks = state.marks.filter(function (x) { return x !== key; });
    if (editingKey === key) editingKey = null;
  }

  // 挪一格。只动 state.order，DOM 让 renderWall 重画——
  // 拖动、点箭头、刷新恢复都落在同一份数据上，不会各说各话。
  function moveSpark(key, dir) {
    var i = state.order.indexOf(key);
    var j = i + dir;
    if (i < 0 || j < 0 || j >= state.order.length) return;
    state.order.splice(i, 1);
    state.order.splice(j, 0, key);
    renderWall();
    var card = $('wbody').querySelector('.spark[data-key="' + key + '"]');
    if (card && card.scrollIntoView) card.scrollIntoView({ block: 'nearest' });
  }

  function removeSpark(key) {
    var wasFocus = state.focus && state.focus.key === key;
    dropPick(key);
    renderWall();
    // 删的正是机器正在拆的那条：起点没了，退回原句，别让它继续拆一段幽灵文本
    if (wasFocus) { exitFocus(); return; }
    toast('从墙上删掉了');
  }

  function startEdit(key) {
    if (!state.picked[key]) return;
    editingKey = key;
    state.marks = [];            // 编辑时先取消选中，免得点字被当成要焊接
    renderWall();
    var card = $('wbody').querySelector('.spark[data-key="' + key + '"]');
    var ta = card && card.querySelector('.sedit');
    if (!ta) return;
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }

  function commitEdit(ta) {
    var key = editingKey;
    if (!key || !state.picked[key]) { editingKey = null; return renderWall(); }
    var v = String(ta.value || '').replace(/\s+/g, ' ').trim();
    if (!v) { toast('不能改成空的；想删就点那个 ×'); ta.focus(); return; }
    var changed = v !== state.picked[key].text;
    if (changed) {
      state.picked[key].text = v;
      state.picked[key].edited = true;   // 标一下，导出时能看出这条是手改过的
      // 改的正好是机器正在拆的那条：零件已经照旧话拆出来了，得作废重拆
      if (state.focus && state.focus.key === key) {
        state.focus.text = v;
        state.part = blankPart();
        state.wheels = null; state.wheelsSeed = '';
        state.auct = blankAuct();
      }
    }
    editingKey = null;
    // 就地换掉编辑框，不重画整面墙——重画会把用户正要点的按钮抽走，点击就落空了
    var card = ta.closest ? ta.closest('.spark') : null;
    if (card && document.body.contains(ta)) {
      var box = document.createElement('div');
      box.className = 'stext';
      box.textContent = v;
      card.replaceChild(box, ta);
      var hint = card.querySelector('.sedithint');
      if (hint && hint.parentNode) hint.parentNode.removeChild(hint);
    }
    save();
    if (changed && state.focus && state.focus.key === key) {
      // 机器头上那行字也得跟着改，不然显示的还是旧话
      if (state.mode === 'part') { if (state.part) state.part.mounted = false; renderPart(); }
      else if (state.mode === 'auct') { if (state.auct) state.auct.mounted = false; renderAuction(); }
      else { if (state.slot) state.slot.mounted = false; renderSlot(); }
      return toast('改好了，这条现在不是原来那句了，点「找出五个默认」重找');
    }
    if (changed) toast('改好了，合成时用新的说法');
  }

  /* ---------- 让模型把三个格子写成一句人话 ---------- */
  // 摇杆用本地词条拼，快、不要钱、不等；模型只在你想留的时候出手一次，
  // 把它改写成一句有画面的话——值钱的是这一句，不是那三个格子。
  function polishSystem() {
    return [
      '你是创意写手，手上只有一件事：把三个设定写成一句具体、有画面感的中文。',
      '',
      '硬性要求：',
      '1. 只写一句，30-45 字，不分点、不解释、不加引号、不加「这个点子」。',
      '2. 三个设定一个都不能丢，可以调顺序、可以换说法，但不许弱化、不许合并成一句空话。',
      '3. 必须让人读得见画面。禁止「更有创意」「提升体验」「结合多种元素」这类空词。',
      '4. 口语，别端着。不许出现「用户」「场景」「赋能」。',
      '5. 只输出这句话本身。'
    ].join('\n');
  }

  function polishIdea() {
    if (!state.model) { openModelModal(); return toast('这一段要模型；先用三个格子凑合也行'); }
    var s = state.slot;
    if (!s || s.spinning) return;

    var edited = (s.text || '').replace(/\s+/g, ' ').trim();
    var sys, userMsg;
    if (edited) {
      // 用户已经上手改过字（比如把 90% 改成 80%），按他的意思润色，数字一个字都不许动
      sys = [
        '你是创意写手，把下面这句话改写得更有画面感、更像一句人话。',
        '',
        '硬性要求：',
        '1. 只输出改写后的一句话，30-45 字，不分点、不解释、不加引号。',
        '2. 保持原意不变；里面出现的数字、百分比、时间、数量是精确要求，一个字都不许改。',
        '3. 禁止「更有创意」「提升体验」「结合多种元素」这类空词。',
        '4. 口语，别端着。不许出现「用户」「场景」「赋能」。'
      ].join('\n');
      userMsg = '用户在琢磨这件事：' + state.seed +
        (briefVal() ? '\n（他自己说明过这是什么：' + briefVal() + '，只准用这个事实，别编）' : '') + '\n\n' +
        '他摇出来、又自己改过的这句话：\n' + edited + '\n\n' +
        '把它改写得更有画面感。' +
        (state.wild === 3 ? '可以更野一点。' : (state.wild === 1 ? '要落地，别飘。' : ''));
    } else {
      var three = WHEELS.map(function (W, i) {
        return (i + 1) + '. ' + W.k + '：' + W.bank[s.w[i]].t;
      }).join('\n');
      sys = polishSystem();
      userMsg = '用户在琢磨这件事：' + state.seed +
        (briefVal() ? '\n（他自己说明过这是什么：' + briefVal() + '，只准用这个事实，别编）' : '') + '\n\n' +
        '三个设定：\n' + three + '\n\n' +
        '把这三个设定写成一句具体的话。' +
        (state.wild === 3 ? '可以更野一点。' : (state.wild === 1 ? '要落地，别飘。' : ''));
    }

    var btn = $('polishBtn');
    if (btn) { btn.disabled = true; btn.textContent = '正在写…'; }

    once([
      { role: 'system', content: sys },
      { role: 'user', content: userMsg }
    ], { t: WILD[state.wild].t, max_tokens: 200, ok: usable(8) }).then(function (text) {
      var t = String(text).trim()
        .replace(/^["「『（(]+|["」』）)]+$/g, '')
        .split('\n').filter(Boolean)[0] || '';
      if (!t) throw new Error('空话');
      t = t.replace(/^[\d]+[.、]\s*/, '').slice(0, 90);
      state.slot.text = t;
      updateSlotUI();
      save();
      SFX.keep();
    }).catch(function (e) {
      toast('模型没写成：' + String(e.message).slice(0, 36));
    }).then(function () {
      if (btn) { btn.disabled = false; btn.textContent = '让模型写成一句'; }
    });
  }
  /* ---------- 老虎机：把三个轮子画出来 ---------- */
  var ITEM_H = 48;
  var LAND = 10;          // 轮子转 10 格后停下，够长，看起来像真的在转

  function composed() {
    var s = state.slot;
    if (!s) return '';
    return [
      WHEELS[0].bank[s.w[0]].t,
      WHEELS[1].bank[s.w[1]].t,
      WHEELS[2].bank[s.w[2]].t
    ].join('；') + '。';
  }

  // 没摇过就是空的（别让人以为白捡了一条）；摇过之后显示拼出来的那条
  function shownText() {
    var s = state.slot;
    if (!s) return '';
    if (s.text) return s.text;
    return s.used > 0 ? composed() : '';
  }

  function reelPad(win) { return Math.max(0, (win.clientHeight - ITEM_H) / 2); }

  function fillStrip(strip, i, target, landAt) {
    var bank = WHEELS[i].bank, html = '', used = {};
    used[target] = 1;
    for (var k = 0; k <= landAt + 1; k++) {
      var idx = target;
      if (k !== landAt) {
        idx = Math.floor(Math.random() * bank.length);
        var guard = 0;
        while (used[idx] && guard++ < 60) idx = Math.floor(Math.random() * bank.length);
      }
      used[idx] = 1;
      html += '<div class="ritem">' + esc(bank[idx].t) + '</div>';
    }
    strip.innerHTML = html;
  }

  function settleReels() {
    var wins = $('qwrap').querySelectorAll('.rwin');
    var strips = $('qwrap').querySelectorAll('.rstrip');
    for (var i = 0; i < strips.length && i < 3; i++) {
      var pad = reelPad(wins[i]);
      wins[i].style.setProperty('--pad', pad + 'px');
      fillStrip(strips[i], i, state.slot.w[i], 3);
      strips[i].style.transition = 'none';
      strips[i].style.transform = 'translateY(' + (pad - 3 * ITEM_H) + 'px)';
    }
  }

  function flash(el, cls, ms) {
    if (!el) return;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
    setTimeout(function () { el.classList.remove(cls); }, ms || 350);
  }

  function mountSlot() {
    var h = [];
    h.push('<div class="panel slot" id="slotPanel">');
    h.push('<div class="marquee" aria-hidden="true"></div>');
    h.push('<div class="shd"><span class="sbadge">灵感老虎机</span>' +
      seedHead() +
      '<span class="sleft" id="sleft"></span></div>');
    h.push('<div class="wheelstat" id="wheelstat" hidden></div>');
    h.push('<div class="mach">');
    WHEELS.forEach(function (W, i) {
      h.push('<div class="reel" data-i="' + i + '" data-lock="0">' +
        '<div class="rtop"><b>' + esc(W.k) + '</b><span class="rln">' + esc(W.n) + '</span>' +
        '<span class="rtools">' +
        '<button type="button" class="lk one" data-one="' + i + '" hidden ' +
        'title="只把这一格现在这条钉到墙上，不带上另外两格">留这条</button>' +
        '<button type="button" class="lk" data-lock="' + i + '" aria-pressed="false" ' +
        'title="锁住这一格：接着摇的时候它不动">锁</button></span></div>' +
        '<div class="rwin"><div class="rstrip"></div></div></div>');
    });
    h.push('</div>');
    h.push('<div class="sline empty" id="sline" contenteditable="true" role="textbox" spellcheck="false" ' +
      'title="点一下，直接改这句话（改数字、换词都行）"></div>');
    h.push('<div class="sacts">' +
      '<div class="sactl">' +
      '<button type="button" class="sbt" id="polishBtn">让模型写成一句</button>' +
      '<button type="button" class="sbt" id="sfxBtn">音效 ' + (SFX.on ? '开' : '关') + '</button>' +
      '<span class="hint" id="slotHint">空格也能摇 · 整句都要就点「留下来」；只要某一格，锁住它再点「留这条」 · 中间那句点一下能改字</span>' +
      '</div>' +
      '<div class="sactr">' +
      '<button type="button" class="keep" id="keepBtn" title="把三格拼成的这一整句留下来">留下来</button>' +
      '<button type="button" class="lever" id="lever" title="拉杆"><span class="lball"></span><span class="lstick"></span><span class="ltxt">摇一次</span></button>' +
      '</div>' +
      '</div>');
    h.push('</div>');
    $('qwrap').innerHTML = h.join('');
    settleReels();
    state.slot.mounted = true;
    bindLineEdit();
    // 面板刚插进 DOM 时有时还量不到高度（pad 会算成 0），居中框就跑到最上面去了。
    // 下一帧重量一次，保证「绿框里的那条」就是真正被记下的那条。
    requestAnimationFrame(function () {
      if ($('qwrap').querySelector('.rstrip')) settleReels();
    });
  }

  // 摇出来的那行字可以直接改：点一下，改数字、换词都行。改完会自动存进这一局，
  // 「留下来」和「让模型写成一句」拿到的就是你改过的那句。
  function bindLineEdit() {
    var line = $('sline');
    if (!line || line.__bound) return;
    line.__bound = true;

    function read() {
      return (line.innerText || '').replace(/\u00a0/g, ' ')
        .replace(/\n+/g, ' ').replace(/[ \t]{2,}/g, ' ').trim();
    }

    line.addEventListener('input', function () {
      var s = state.slot;
      if (!s || s.spinning) return;
      var t = read();
      s.text = t;
      line.classList.toggle('empty', !t);
      var kb = $('keepBtn'); if (kb) kb.disabled = s.spinning || !t;
      save();
    });

    line.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); line.blur(); }   // 单行，回车 = 改完了
    });

    line.addEventListener('blur', function () {
      var s = state.slot;
      if (!s || s.spinning) return;
      var t = read();
      s.text = t;                        // 空就回落成原始拼句，下次 updateSlotUI 会补回来
      updateSlotUI();
      save();
    });
  }

  function updateSlotUI() {
    var s = state.slot;
    if (!s || !$('sline')) return;
    var idle = !state.seed;      // 还没写起点：轮子摆着看，摇杆不通电

    for (var i = 0; i < 3; i++) {
      var reel = $('qwrap').querySelector('.reel[data-i="' + i + '"]');
      if (!reel) continue;
      reel.dataset.lock = s.lock[i] ? '1' : '0';
      var lk = reel.querySelector('button[data-lock]');
      if (lk) {
        lk.setAttribute('aria-pressed', s.lock[i] ? 'true' : 'false');
        lk.textContent = s.lock[i] ? '锁住' : '锁';
      }
      // 锁着这一格，才把它那条「留这条」露出来：锁 = 我要这条，别摇跑
      var one = reel.querySelector('[data-one]');
      if (one) one.hidden = !s.lock[i];
    }

    var line = $('sline');
    if (!s.spinning) {
      var txt = shownText();
      line.textContent = idle
        ? '先在上面写一句你想做的事，摇杆才通得上电'
        : (txt || '按下摇杆，三个轮子会转出一条点子');
      line.classList.toggle('empty', idle || !txt);
      line.classList.remove('spinning');
    }

    // 有内容、没在摇，才允许点进去改字；空着/在摇/还没写起点时关掉，别让人往占位字上打字
    var editable = !idle && !s.spinning && !!shownText();
    line.contentEditable = editable ? 'true' : 'false';
    line.setAttribute('aria-readonly', editable ? 'false' : 'true');

    var txt2 = shownText();
    // 次数只当「这局摇了几下」的记账，不拦人——看到想要的却摇不动，那才是真难受
    $('sleft').textContent = idle ? '还没开始'
      : (s.used ? ('这一局摇了 ' + s.used + ' 次') : '想摇多少下都行');
    $('lever').disabled = idle || s.spinning;
    $('keepBtn').disabled = idle || s.spinning || !txt2;
    $('polishBtn').disabled = idle || s.spinning;
  }

  function renderSlot() {
    if (state.mode === 'auct') { renderAuction(); return; }
    if (state.mode === 'part') { renderPart(); return; }
    if (!state.slot) state.slot = blankSlot();
    $('rnum').textContent = '第 ' + (state.round || 1) + ' 局';
    if (!state.slot.mounted || !$('sline')) mountSlot();
    updateSlotUI();
  }

  function spinReel(i, target, dur, cb) {
    var win = $('qwrap').querySelectorAll('.rwin')[i];
    var st = $('qwrap').querySelectorAll('.rstrip')[i];
    if (!win || !st) return;
    fillStrip(st, i, target, LAND);
    var pad = reelPad(win);
    win.style.setProperty('--pad', pad + 'px');
    st.style.transition = 'none';
    st.style.transform = 'translateY(' + pad + 'px)';
    void st.offsetHeight;                       // 强制回流，不然下一帧不会动
    st.style.transition = 'transform ' + dur + 'ms cubic-bezier(.15,.86,.18,1)';
    st.style.transform = 'translateY(' + (pad - LAND * ITEM_H) + 'px)';

    // 齿轮声：一开始密，快停下时越来越稀
    var t = 0, step = 42;
    while (t < dur - 110) {
      (function (tt) { setTimeout(function () { SFX.tick(); }, tt); })(t);
      t += step;
      step *= 1.14;
    }
    setTimeout(cb, dur);
  }

  function spin() {
    SFX.unlock();
    var s = state.slot;
    if (!s || s.spinning) return;
    if (!state.seed) return toast('先写一句你想做的事，哪怕五个字');
    if (s.lock[0] && s.lock[1] && s.lock[2]) return toast('三个都锁住了，解开一个再摇');

    s.spinning = true;
    s.used += 1;
    s.text = '';
    SFX.pull();
    var panel = $('slotPanel'); if (panel) panel.classList.add('spinning');

    var plan = [];
    for (var i = 0; i < 3; i++) {
      if (s.lock[i]) continue;
      var bank = WHEELS[i].bank, k = s.w[i];
      if (bank.length > 1) { var guard = 0; while (k === s.w[i] && guard++ < 30) k = Math.floor(Math.random() * bank.length); }
      plan.push({ i: i, k: k });
    }

    var line = $('sline');
    line.classList.remove('empty');
    line.classList.add('spinning');
    line.textContent = '···';
    $('lever').disabled = true;
    $('keepBtn').disabled = true;
    $('sleft').textContent = '摇着呢…';

    var done = 0, total = plan.length;
    plan.forEach(function (p, n) {
      var dur = 820 + n * 220 + Math.random() * 90;
      setTimeout(function () {
        spinReel(p.i, p.k, dur, function () {
          s.w[p.i] = p.k;
          SFX.land(p.i);
          flash($('qwrap').querySelector('.reel[data-i="' + p.i + '"]'), 'flash', 360);
          done += 1;
          if (done === total) finishSpin();
        });
      }, n * 110);
    });
  }

  function finishSpin() {
    var s = state.slot;
    s.spinning = false;
    var panel = $('slotPanel'); if (panel) panel.classList.remove('spinning');
    updateSlotUI();
    save();
    if (!s.lock[0] && !s.lock[1] && !s.lock[2]) SFX.win();
    flash($('sline'), 'win', 520);
  }

  /* ---------- 音效：全部现场合成，不引外部文件，离线也能响 ---------- */
  var SFX = (function () {
    var ctx = null, master = null, on = true, buf = null;
    var K = 'po:brainstorm:sfx';

    function ac() {
      if (ctx) return ctx;
      var C = window.AudioContext || window.webkitAudioContext;
      if (!C) return null;
      try { ctx = new C(); } catch (e) { return null; }
      master = ctx.createGain();
      master.gain.value = 0.5;
      master.connect(ctx.destination);
      return ctx;
    }
    function noiseBuf(c) {
      if (buf && buf.sampleRate === c.sampleRate) return buf;
      var n = Math.floor(c.sampleRate * 0.2);
      buf = c.createBuffer(1, n, c.sampleRate);
      var d = buf.getChannelData(0);
      for (var i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
      return buf;
    }
    function noise(dur, peak, freq, q) {
      if (!on) return;
      var c = ac(); if (!c) return;
      var s = c.createBufferSource(); s.buffer = noiseBuf(c);
      var f = c.createBiquadFilter(); f.type = 'bandpass';
      f.frequency.value = freq || 1200; f.Q.value = q || 1.2;
      var g = c.createGain(); var t = c.currentTime;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      s.connect(f); f.connect(g); g.connect(master);
      s.start(t); s.stop(t + dur + 0.02);
    }
    function tone(freq, dur, type, peak, to) {
      if (!on) return;
      var c = ac(); if (!c) return;
      var o = c.createOscillator(); o.type = type || 'sine';
      var t = c.currentTime;
      o.frequency.setValueAtTime(freq, t);
      if (to) o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur);
      var g = c.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak || 0.16, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(master);
      o.start(t); o.stop(t + dur + 0.03);
    }
    return {
      get on() { return on; },
      init: function () { try { on = localStorage.getItem(K) !== '0'; } catch (e) { /* 隐私模式下读不到就算了 */ } },
      set: function (v) { on = !!v; try { localStorage.setItem(K, on ? '1' : '0'); } catch (e) { } },
      unlock: function () { var c = ac(); if (c && c.state === 'suspended') c.resume(); },
      pull: function () { tone(150, 0.2, 'sawtooth', 0.11, 55); tone(520, 0.04, 'square', 0.05, 280); noise(0.09, 0.08, 800, 0.9); },
      tick: function () {
        // 更脆：高频「咔」打头 + 齿尖金属音快速下坠，低音只留一丁点机械底
        noise(0.012, 0.08, 4600, 10);
        tone(2400 + Math.random() * 900, 0.015, 'square', 0.055, 1000);
        tone(150, 0.02, 'square', 0.045, 95);
      },
      land: function (i) {
        var f = 340 - i * 46;
        tone(f, 0.09, 'square', 0.13, f * 0.4);    // 更尖的金属「当」
        tone(90, 0.09, 'sine', 0.13, 55);          // 落位低轰收短收轻
        noise(0.05, 0.07, 900, 0.7);               // 更脆的撞击
      },
      keep: function () { tone(520, 0.08, 'sine', 0.11, 700); setTimeout(function () { tone(780, 0.12, 'sine', 0.09); }, 90); },
      lock: function () {
        tone(240, 0.04, 'square', 0.09, 110);      // 机械扣紧
        setTimeout(function () { tone(150, 0.05, 'square', 0.06, 80); }, 45);
      },
      win: function () {
        [523, 659, 988].forEach(function (f, i) {
          setTimeout(function () { tone(f, 0.16, 'sine', 0.11); }, i * 80);
        });
      },
      // 落槌：木槌敲一下 + 低音闷响 + 一声亮的「成交」
      sold: function () {
        noise(0.02, 0.12, 1800, 3);
        tone(220, 0.05, 'square', 0.12, 90);
        setTimeout(function () { tone(120, 0.14, 'sine', 0.14, 60); noise(0.06, 0.07, 700, 1.2); }, 60);
        setTimeout(function () { tone(660, 0.1, 'sine', 0.07, 900); }, 170);
      },
      // 流拍：短促的「唰」
      pass: function () { noise(0.05, 0.05, 900, 2); tone(300, 0.05, 'square', 0.05, 170); }
    };
  })();

  function showSeedArea(open) {
    $('seedPanel').hidden = !open;
    $('seedCtl').hidden = !open;
    $('wildHint').hidden = !open;
    $('seedbar').hidden = open;
    if (!open) $('seedText').textContent = state.seed;
  }
  /* ---------- flow ---------- */
  // 刷新后把页面摆回上次的样子：墙、三个轮子停在哪、摇到第几次，都还在。
  // 还没写起点时也把机器摆出来。空着一半屏幕像页面坏了，而且看不见轮子就不知道下一步干嘛
  function mountIdle() {
    if (!state.slot) state.slot = blankSlot();
    $('main2').hidden = false;
    renderSlot();
  }

  function bootRestore() {
    if (!restore()) { renderWall(); mountIdle(); return false; }   // 第一次来：先把空墙的空状态画上
    document.querySelectorAll('.wild button').forEach(function (b) {
      b.setAttribute('aria-pressed', String(+b.dataset.w === state.wild));
    });
    if (state.seed) $('seed').value = state.seed;
    renderWall();
    if (!state.seed) { mountIdle(); return false; }

    $('main2').hidden = false;
    showSeedArea(false);
    applyModeUI();
    renderBrief();
    renderSlot();
    // 拍卖会这时先别真上货：模型是异步加载的，此刻 state.model 还没就位，
    // 一dealAuct 就会走兜底拼句，配了模型也白配。先挂个「正在挑货」，等 loadModel 完成再挑。
    if (state.mode === 'auct' && !state.auct.items.length) {
      state.auct.loading = true;
      renderAuction();
    }
    if (state.result) showResult(state.result.n, state.result.text);
    return true;
  }

  function startGame() {
    state.round = 1;
    $('main2').hidden = false;
    showSeedArea(false);
    state.slot = blankSlot();
    state.auct = blankAuct();          // 新起点：拍卖会也重新开一场
    state.part = blankPart();          // 反转同理，换起点就从「还没找」开始
    applyModeUI();
    renderBrief();                     // 名字不认识的，下面就自己去查了，不打断他
    if (state.mode === 'auct') {
      renderAuction();
      dealAuct();
    } else if (state.mode === 'part') {
      renderPart();
    } else {
      renderSlot();          // 先把机器摆出来（含状态条），下面 ensureWheels 才好往里写提示
      ensureWheels();        // 再定用哪套轮子（要造就异步造，完成后再刷）
    }
    renderWall();
    save();
    setTimeout(function () { $('main2').scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 80);
  }

  function nextRound() {
    if (!state.slot || state.slot.spinning) return;
    state.round = (state.round || 1) + 1;
    state.slot = blankSlot();
    if (state.mode === 'auct') {
      state.auct = blankAuct();
      renderAuction();
      dealAuct();
      save();
      toast('第 ' + state.round + ' 场，重新上了 ¥100 的货');
    } else {
      renderSlot();
      save();
      toast('第 ' + state.round + ' 局，轮子重新洗过');
    }
    $('main2').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  /* ---------- compose ---------- */
  function composePrompt() {
    if (!state.model) { openModelModal(); return; }
    if (!sparkCount()) return toast('先在墙上挑几个想法');

    var list = state.order.map(function (k) { return state.picked[k].text; });
    var corpus =
      seedCtx() + '\n\n' +
      '他在机器上摇出来 / 拍下来、决定留住的设定，每一条都必须原样写进提示词，一个字都不许改：\n' +
      list.map(function (t, i) { return (i + 1) + '. ' + t; }).join('\n');

    var sys = [
      '你是提示词工程师。用户把自己挑中的想法交给你，你要把它们组装成一条能直接复制给 AI 用的提示词。',
      '',
      '硬性规则：',
      '1. 每一条设定都必须出现，不许合并、不许弱化、不许替换成近义词、不许擅自删减。',
      '2. 用户没提到的具体信息（人名、数字、地点、日期、专有名词），一律写成 {{占位符}}，绝不许编造。',
      '3. ' + NO_INVENT,
      '4. 结构：第一段说清任务和角色；中间分条列出硬性要求；最后一句话写清交付格式。',
      '5. 300-600 字，中文。',
      '6. 只输出提示词本身。不要解释、不要前言、不要「以下是」、不要 Markdown 代码块。'
    ].join('\n');

    showResult(list.length);
    var out = $('out');
    var got = '';
    $('rstat').textContent = '拼装中…';
    $('resultWrap').scrollIntoView({ behavior: 'smooth', block: 'start' });

    stream([
      { role: 'system', content: sys },
      { role: 'user', content: corpus }
    ], function (full) {
      got = full;
      out.innerHTML = esc(full) + '<span class="caret"></span>';
      $('rcount').textContent = full.length + ' 字';
    }, { t: 0.7 }).then(function (full) {
      got = full;
      out.textContent = full;
      $('rstat').textContent = '好了';
      $('rcount').textContent = full.length + ' 字';
      window.__lastPrompt = full;
      // 成品也存住：刷新回来还能复制，不至于又得花一次额度
      state.result = { text: full, n: list.length, at: Date.now() };
      saveNow();
    }).catch(function (e) {
      out.textContent = '';
      $('rstat').textContent = '出错了';
      var eb = $('errbox');
      var needKey = /401|403|令牌|验证不正确|invalid.*key/i.test(e.message);
      eb.innerHTML = '<div class="err">' + esc(e.message) +
        (needKey ? '<br><button class="fix" id="errFixKey">重新填 Key</button>' : '') + '</div>';
      var b = $('errFixKey');
      if (b) b.addEventListener('click', function () { openModelModal(); });
    });
  }

  function fmtTime(ts) {
    if (!ts) return '';
    var d = new Date(ts);
    var p2 = function (x) { return (x < 10 ? '0' : '') + x; };
    return (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日 ' + p2(d.getHours()) + ':' + p2(d.getMinutes());
  }

  function showResult(n, text) {
    var w = $('resultWrap');
    w.hidden = false;
    w.innerHTML =
      '<div class="panel result">' +
        '<div class="rhead">' +
          '<span class="badge">提示词</span>' +
          '<span id="rstat">准备中…</span>' +
          '<span style="flex:1"></span>' +
          '<span id="rcount"></span>' +
        '</div>' +
        '<div class="rbody"><div id="out"></div></div>' +
        '<div id="errbox"></div>' +
        '<div class="rfoot">' +
          '<button class="btn primary" id="makeBtn">直接写出来</button>' +
          '<button class="btn ghost" id="copyBtn">复制提示词</button>' +
          '<button class="btn ghost" id="reBtn">换个组织方式</button>' +
          '<button class="btn ghost" id="exportBtn">导出想法清单</button>' +
          '<button class="btn ghost" id="againBtn">继续发散</button>' +
          '<span class="hint" style="margin-left:auto">用了你选的 ' + n + ' 个想法</span>' +
        '</div>' +
      '</div>';
    // 传了 text 就是恢复上次的成品，不是正在写
    if (text) {
      $('out').textContent = text;
      $('rstat').textContent = '上次合成的' + (state.result && state.result.at ? ' · ' + fmtTime(state.result.at) : '');
      $('rcount').textContent = text.length + ' 字';
      window.__lastPrompt = text;
    }
    $('copyBtn').addEventListener('click', function () {
      clipboard(window.__lastPrompt || $('out').textContent || '').then(function () {
        toast('复制好了，去粘给 AI 吧');
      }).catch(function () { toast('复制失败，手动选一下吧'); });
    });
    $('reBtn').addEventListener('click', function () {
      if (state.busy) return;
      composePrompt();
    });
    $('exportBtn').addEventListener('click', exportSparks);
    $('makeBtn').addEventListener('click', function () { makeIt(false); });
    $('againBtn').addEventListener('click', function () {
      $('main2').scrollIntoView({ behavior: 'smooth', block: 'start' });
      nextRound();
    });
  }

  /* ---------- 就地出成品：不用再跳首页走七问 ---------- */
  // 成品只放内存，不写 localStorage —— 一局几千字，塞进存档会把整份存档撑爆
  var lastOut = '';
  var busyMake = false;

  var MAKE_SYS = '你是执行者。下面这段是给 AI 的指令，你直接照做，交出成品本身。'
    + '不要说「好的」「以下是」，不要复述要求，不要解释你做了什么，结尾也不要总结或客套。'
    + '指令要求分点、表格或代码块，就用对应格式；没要求的写连续自然段。';

  var MAKE_SYS_IDEA = '你能直接把一个人的想法做成能拿出去用的东西。'
    + '下面是他想做的那件事，和他在头脑风暴里挑中、决定要留的几条设定。'
    + '你直接交付一件成品：不要评价这个想法，不要追问，不要列一堆选项让他自己挑，不要说「你可以……」然后收尾。'
    + '按点子的性质判断该做成什么——是一句要发出去的话，就写成能直接发的文案；'
    + '是一件要办的事，就写成一份能照着做的方案；是一个产品或活动，就写成简介加关键设定。'
    + '要求：具体、有细节、现场就能用；不写「可根据需要调整」这类空话；不要标题党；400-800 字，中文。'
    + '只用换行、序号和短横线，不要出现 # 号标题，不要代码块。';

  // 够用的迷你 markdown。首页那份是同一套，改一处记得改两处。
  function mdLite(src) {
    var lines = String(src || '').split(/\r?\n/);
    var out = [], para = [], inCode = false;

    function flush() {
      if (!para.length) return;
      out.push('<p>' + para.join('<br>') + '</p>');
      para = [];
    }
    function inline(t) {
      return esc(t)
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
    }

    for (var i = 0; i < lines.length; i++) {
      var ln = lines[i];
      if (/^\s*```/.test(ln)) {
        if (!inCode) { flush(); inCode = true; out.push('<pre><code>'); }
        else { inCode = false; out.push('</code></pre>'); }
        continue;
      }
      if (inCode) { out.push(esc(ln) + '\n'); continue; }
      var h = ln.match(/^(#{1,4})\s+(.+)$/);
      if (h) {
        flush();
        var lv = Math.min(h[1].length + 2, 5);
        out.push('<h' + lv + '>' + inline(h[2]) + '</h' + lv + '>');
        continue;
      }
      if (/^\s*([-*+]|\d+[.)])\s+/.test(ln)) {
        flush();
        out.push('<div class="li">' + inline(ln.replace(/^\s*([-*+]|\d+[.)])\s+/, '')) + '</div>');
        continue;
      }
      if (!ln.trim()) { flush(); continue; }
      para.push(inline(ln));
    }
    if (inCode) out.push('</code></pre>');
    flush();
    return out.join('');
  }

  function renderMake(full, done) {
    var body = $('mkBody');
    if (!body) return;
    body.innerHTML = mdLite(full) + (done ? '' : '<span class="caret"></span>');
  }

  // 有合成好的提示词，就拿它当指令；没有，就拿墙上的点子现拼一个。
  // 后者是这个页面存在的理由：很多人摇完就想直接看见东西，不想先读一段提示词。
  function makeSrc() {
    var p = String(window.__lastPrompt || (state.result && state.result.text) || '').trim();
    if (p) return { sys: MAKE_SYS, user: p };
    if (!sparkCount()) return null;

    var list = state.order.map(function (k) {
      var s = state.picked[k];
      return '· ' + s.text + (s.lens ? '（' + s.lens + '）' : '');
    }).join('\n');

    return {
      sys: MAKE_SYS_IDEA,
      user: '我想做的是：' + (state.seed || '（还没写起点，看下面的点子）') + '\n'
        + (briefVal() ? '这东西是：' + briefVal() + '\n' : '')
        + '\n我挑中、决定要留的设定：\n' + list
        + '\n\n请直接做出来。'
    };
  }

  function makeIt(again, hint) {
    if (busyMake) return;
    if (!state.model) { openModelModal(); return; }
    var src = makeSrc();
    if (!src) return toast('先在墙上留几条，或者先合成一条提示词');
    if (again && !lastOut) again = false;

    var sec = $('makeSec'), body = $('mkBody');
    var msgs = [
      { role: 'system', content: src.sys },
      { role: 'user', content: src.user }
    ];
    if (again) {
      msgs.push({ role: 'assistant', content: lastOut });
      msgs.push({ role: 'user', content: hint || '这一版不行，换个写法重来。要求和上面完全一样。' });
    }

    busyMake = true;
    sec.hidden = false;
    $('mkStat').textContent = again ? '重写中…' : '正在写…';
    body.innerHTML = '<span class="caret"></span>';
    $('mkCopy').disabled = true;
    $('mkAgain').disabled = true;
    var mb = $('makeBtn'); if (mb) mb.disabled = true;
    try { sec.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) { /* ignore */ }

    stream(msgs, function (full) { renderMake(full, false); }, { t: 0.85, max_tokens: 2200 })
      .then(function (full) {
        var txt = String(full || '').trim();
        if (!txt) throw new Error('模型没返回内容，可能 Key 没权限或模型名不对');
        lastOut = txt;
        renderMake(txt, true);
        $('mkStat').textContent = '写好了 · ' + txt.length + ' 字';
      })
      .catch(function (e) {
        if (e.partial) {
          lastOut = e.partial;
          renderMake(e.partial, true);
          $('mkStat').textContent = '回答未完成 · 可复制或重试';
          return;
        }
        $('mkStat').textContent = '没写成';
        body.innerHTML = '<div class="mkerr">' + esc((e && e.message) || '出错了') + '</div>';
      })
      .then(function () {
        busyMake = false;
        if (mb) mb.disabled = false;
        $('mkCopy').disabled = !lastOut;
        $('mkAgain').disabled = !lastOut;
      });
  }

  $('mkCopy').addEventListener('click', function () {
    if (!lastOut) return toast('还没有成品');
    clipboard(lastOut).then(function () { toast('成品已复制'); },
      function () { toast('复制失败，请手动选中'); });
  });
  $('mkAgain').addEventListener('click', function () { makeIt(true); });
  Array.prototype.forEach.call(document.querySelectorAll('#makeSec [data-mk]'), function (el) {
    el.addEventListener('click', function () {
      if (busyMake || !lastOut) return;
      makeIt(true, el.dataset.mk);
    });
  });
  EXPORT.attach($('mkExport'), {
    getText: function () { return lastOut; },
    getTitle: function () { return state.seed || '想法'; },
    onEmpty: function () { toast('还没有成品，先点「直接写出来」'); },
    toast: toast
  });

  function exportSparks() {
    var list = state.order.map(function (k) { return state.picked[k]; });
    var txt = '# 我想做：' + state.seed + '\n' +
      (briefVal() ? '（它是什么：' + briefVal() + '）\n' : '') + '\n' +
      '## 摇出来并留下的设定（' + list.length + ' 条）\n' +
      list.map(function (s, i) {
        return (i + 1) + '. ' + s.text + (s.lens ? '  〔' + s.lens + '〕' : '');
      }).join('\n');
    clipboard(txt).then(function () { toast('想法清单已复制'); })
      .catch(function () { toast('复制失败'); });
  }

  /* ---------- mix two sparks ---------- */
  function mixSparks() {
    if (state.marks.length !== 2) return;
    if (!state.model) { openModelModal(); return; }
    var a = state.picked[state.marks[0]].text;
    var b = state.picked[state.marks[1]].text;
    $('mix').disabled = true;
    $('mix').textContent = '正在焊…';

    once([
      { role: 'system', content: '你是一个专门把不相干的东西焊在一起的创意搭档。' },
      {
        role: 'user', content:
          '把这两个毫不相干的点子强行焊在一起，给出一个具体的方案：\nA：' + a + '\nB：' + b + '\n\n' +
          '要求：\n1. 只输出一句话，30 字以内。\n2. 必须是一个具体的做法，能想象出画面。\n' +
          '3. 不要解释、不要分点、不要引号、不要说「这个组合」。'
      }
    ], { t: 1.05, max_tokens: 240, ok: usable(8) }).then(function (text) {
      var t = String(text).trim().replace(/^["「『]|["」』]$/g, '').split('\n')[0].slice(0, 60);
      if (!t) throw new Error('empty');
      addSpark(t, '杂交', true);
      state.marks = [];
      renderWall();
      toast('焊好了，就在墙上');
    }).catch(function (e) {
      toast('焊不动：' + String(e.message).slice(0, 40));
    }).then(function () {
      $('mix').disabled = state.marks.length !== 2;
      $('mix').textContent = '把选中的两个焊在一起';
    });
  }

  function addSpark(text, lens, mix) {
    var key = 'm' + Date.now() + Math.floor(Math.random() * 1000);
    state.picked[key] = { text: text, lens: lens || '', round: state.round || 1, mix: !!mix };
    state.order.push(key);
    renderWall();
    var body = $('wbody');
    body.scrollTop = body.scrollHeight;
  }

  /* ---------- 摇杆那一块 ---------- */
  function toggleLock(i) {
    var s = state.slot;
    if (!s || s.spinning) return;
    if (!s.lock[i] && s.lock.filter(Boolean).length >= 2) {
      return toast('最多锁两个，不然就没得摇了');
    }
    s.lock[i] = !s.lock[i];
    SFX.lock();
    updateSlotUI();
    save();
  }

  function toggleSfx() {
    SFX.set(!SFX.on);
    var b = $('sfxBtn');
    if (b) b.textContent = '音效 ' + (SFX.on ? '开' : '关');
    var b2 = $('asfxBtn');
    if (b2) b2.textContent = '音效 ' + (SFX.on ? '开' : '关');
    var b3 = $('psfxBtn');
    if (b3) b3.textContent = '音效 ' + (SFX.on ? '开' : '关');
    if (SFX.on) SFX.lock();
  }

  // 往墙上钉一条（老虎机和拍卖会共用）。重复的不再钉第二遍。
  function addToWall(text, lens) {
    var t = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    if (!t) return false;
    var dup = state.order.some(function (k) { return state.picked[k] && state.picked[k].text === t; });
    if (dup) return false;
    var key = 's' + Date.now() + Math.floor(Math.random() * 1000);
    state.picked[key] = { text: t, lens: lens || '', round: state.round || 1 };
    state.order.push(key);
    renderWall();
    save();
    return true;
  }

  // 墙上的一条 → 首页的起点。阶段 0 只传这一句话，不动任何存档结构。
  function sendToHome(k) {
    var s = state.picked[k];
    if (!s) return;
    var t = String(s.text || '').replace(/\s+/g, ' ').trim();
    if (!t) return;
    save();                                   // 先把墙存住，再跳
    location.href = '/?seed=' + encodeURIComponent(t);
  }

  // 墙上的一条 → 竞技台。同一句话交给三个模型各写一版，并排看谁写得好。
  function sendToArena(k) {
    var s = state.picked[k];
    if (!s) return;
    var t = String(s.text || '').replace(/\s+/g, ' ').trim();
    if (!t) return;
    save();
    location.href = '/arena?seed=' + encodeURIComponent(t);
  }

  /* ---------- 把墙上一条拎回机器：三台吃的都是 activeSeed() ---------- */
  // 三台机器原来只吃用户写的那一句原话。你在拍卖会上刚拍下一条最稳的点子，
  // 想拆它的零件，却只能从原句重来——那是另一件事的常规做法，不是这一条的。
  // 所以：墙上任何一条都能挂上去当起点，拆的就是它。
  function focusOnSpark(k) {
    var s = state.picked[k];
    if (!s) return;
    var t = String(s.text || '').replace(/\s+/g, ' ').trim();
    if (!t) return;
    var again = !!(state.focus && state.focus.key === k);
    state.focus = { key: k, text: t };
    state.wheels = null; state.wheelsSeed = '';   // 起点换了，轮子得照它重造
    state.auct = blankAuct();
    state.part = blankPart();
    state.slot = blankSlot();
    setMode('part');                              // 反转是唯一会「读」这条的机器，直接送过去
    renderWall();                                 // 墙上那颗「翻这条」要变成按下态，不然看不出在翻哪条
    splitPairs();
    save();
    $('main2').scrollIntoView({ behavior: 'smooth', block: 'start' });
    toast(again ? '换个角度再翻一次' : '现在翻的是这条，不是原来那句话');
  }

  // 退回原句：机器上的 × ，或者点机器条上那颗小叉
  function exitFocus() {
    if (!state.focus) return;
    state.focus = null;
    state.wheels = null; state.wheelsSeed = '';
    state.auct = blankAuct();
    state.part = blankPart();
    state.slot = blankSlot();
    setMode(state.mode);
    renderWall();                 // 墙上那颗「拆这条」要松开，不然还亮着
    toast('回到原来那句话');
  }

  function keepIdea() {
    var t = shownText();
    if (!t) return;
    if (!addToWall(t, WHEELS.map(function (W) { return W.k; }).join('·'))) return toast('这一条已经在墙上了');
    SFX.keep();
    flash($('sline'), 'kept', 420);
    toast('钉到右边墙上了');
  }
  // 只要某一格里的这一条：锁住它，点「留这条」。
  // 「留下来」留的是三格拼成的一整句；很多人只想要其中一个，不该逼他连另外两个一起收。
  function keepOne(i) {
    var s = state.slot;
    if (!s) return;
    var W = WHEELS[i];
    var item = W && W.bank[s.w[i]];
    var t = item ? String(item.t || '').replace(/\s+/g, ' ').trim() : '';
    if (!t) return toast('这一格还没定下来，先摇一下');
    if (!addToWall(t, W.k)) return toast('这条已经在墙上了');
    SFX.keep();
    var reel = $('qwrap').querySelector('.reel[data-i="' + i + '"]');
    flash(reel, 'kept', 420);
    toast('只把「' + t.slice(0, 14) + (t.length > 14 ? '…' : '') + '」钉上去了');
  }

  /* ---------- events ---------- */
  // 窗口大小一变，轮子高度也变，居中框得跟着重新量，不然它会对着错的那条
  var resizeTm = null;
  window.addEventListener('resize', function () {
    if (resizeTm) clearTimeout(resizeTm);
    resizeTm = setTimeout(function () {
      if (state.slot && state.slot.mounted && !state.slot.spinning &&
          $('qwrap') && $('qwrap').querySelector('.rstrip')) settleReels();
    }, 200);
  });
  $('modelBtn').addEventListener('click', openModelModal);
  // 阻止浏览器密码管理器把 Key 框当登录密码：默认 readonly，点进去才允许编辑
  $('key').addEventListener('focus', function () { this.removeAttribute('readonly'); });
  $('key').addEventListener('blur', function () { this.setAttribute('readonly', 'readonly'); });
  // 粘贴时自动剥掉「XX的API：」之类的说明前缀和首尾空格，只留干净的 Key 本体
  $('key').addEventListener('paste', function (e) {
    var raw = (e.clipboardData || window.clipboardData).getData('text') || '';
    var k = extractKey(raw);
    if (k && k !== raw) {
      e.preventDefault();
      this.value = k;
      toast('已自动忽略说明文字和空格，只保留 Key');
    }
  });
  $('mCancel').addEventListener('click', function () { $('modelMask').classList.remove('on'); });
  $('mSave').addEventListener('click', saveModel);
  $('mTest').addEventListener('click', testConnection);
  $('prov').addEventListener('change', function () {
    syncProviderFields();
    if ($('alt')) $('alt').value = '';   // 换了服务商，上一家的备用模型名不再适用
  });
  $('modelMask').addEventListener('click', function (e) {
    if (e.target === $('modelMask')) $('modelMask').classList.remove('on');
  });

  document.querySelectorAll('.wild button').forEach(function (b) {
    b.addEventListener('click', function () {
      state.wild = +b.dataset.w;
      document.querySelectorAll('.wild button').forEach(function (x) {
        x.setAttribute('aria-pressed', String(x === b));
      });
      save();
    });
  });

  $('randSeed').addEventListener('click', pickSeed);
  $('randSeed2').addEventListener('click', pickSeed);
  function pickSeed() {
    var s = SEEDS[Math.floor(Math.random() * SEEDS.length)];
    $('seed').value = s;
    $('seed').focus();
    toast('不喜欢就再点一次');
  }

  $('go').addEventListener('click', function () {
    var s = $('seed').value.trim();
    if (!s) return toast('先写一句你想做的事，哪怕只有五个字');
    // 墙能存住了，所以「重开一次」必须先问一句，别让人攒的东西凭空消失
    if (state.order.length &&
        !window.confirm('这会开始新的一次发散：墙上 ' + state.order.length + ' 条会清掉。\n\n' +
          '想接着用同一句话摇，就别点这个，直接在上面接着摇「换一局」。\n\n继续吗？')) return;
    var keepBrief = (s === state.seed) ? state.brief : '';   // 同一句话重开，别让人白写一遍说明
    var keepSrc = (s === state.seed) ? state.briefSrc : '';
    var keepSkip = (s === state.seed) ? state.nameSkip : '';
    resetSession();
    state.seed = s;
    if (keepBrief) { state.brief = keepBrief; state.briefSeed = s; state.briefSrc = keepSrc; }
    if (keepSkip) state.nameSkip = keepSkip;
    startGame();
  });

  $('seed').addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      $('go').click();
    }
  });

  $('more').addEventListener('click', nextRound);
  $('regenBtn').addEventListener('click', regenWheels);

  // 「这句里那个名字是什么」：点「补一句 / 认错了」就地变成输入框，回车就生效
  $('briefBar').addEventListener('click', onBriefClick);
  $('briefBar').addEventListener('keydown', onBriefKey);

  function toSeed() {
    $('main2').hidden = true;
    showSeedArea(true);
    if (state.seed) $('seed').value = state.seed;
    $('seedStep').scrollIntoView({ behavior: 'smooth', block: 'center' });
    $('seed').focus();
  }
  $('backSeed').addEventListener('click', function () {
    toSeed();
    toast('想法墙上的东西会留着');
  });
  $('editSeed').addEventListener('click', toSeed);
  $('mobcnt').addEventListener('click', function () {
    $('wall').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  // 摇杆：锁、摇、留、编辑和音效；举牌：选点子、换批和上墙
  $('qwrap').addEventListener('click', function (e) {
    var t = e.target;
    var closest = function (sel) { return t.closest ? t.closest(sel) : null; };

    var chosen = closest('[data-continue]');
    if (chosen) {
      var item = state.auct.items.find(function (x) { return String(x.id) === chosen.dataset.continue; });
      if (item) continueIdea(item.text);
      return;
    }
    var bid = closest('[data-bid]');
    if (bid) return bidLot(bid.getAttribute('data-bid'));
    var op = closest('[data-opt]');
    if (op) return takeOpt(+op.getAttribute('data-opt'));
    if (closest('[data-takesrc]')) return takeSrc();

    var pp = closest('.ppair');
    if (pp) return flipPair(+pp.getAttribute('data-i'));

    var one = closest('[data-one]');
    if (one && state.slot) return keepOne(+one.getAttribute('data-one'));

    var lk = closest('[data-lock]');
    if (lk && state.slot) return toggleLock(+lk.dataset.lock);

    var bt = closest('button');
    var id = bt && bt.id;
    if (id === 'lever') return spin();
    if (id === 'keepBtn') return keepIdea();
    if (id === 'polishBtn') return polishIdea();
    if (id === 'sfxBtn') return toggleSfx();
    if (id === 'redealBtn') return dealAuct();
    if (id === 'newAuctBtn') return newAuction();
    if (id === 'asfxBtn') return toggleSfx();
    if (id === 'pmainBtn') return partMain();
    if (id === 'pkeepBtn') return keepPart();
    if (id === 'presetBtn') return splitPairs();
    if (id === 'resetRevBtn') return resetReverse();
    if (id === 'psfxBtn') return toggleSfx();
  });

  // 机器条上的 ×：不再拆墙上那条，退回用户原来写的那句话
  $('qwrap').addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('[data-unfocus]') : null;
    if (!b) return;
    e.preventDefault();
    exitFocus();
  });

  // 换机器：老虎机 / 拍卖会
  $('modes').addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('button[data-mode]') : null;
    if (!b) return;
    var m = b.getAttribute('data-mode');
    if (m === state.mode) return;
    if (state.slot && state.slot.spinning) return toast('等轮子停下来再换');
    setMode(m);
    toast(m === 'auct' ? '换到举牌：选一条点子，展开做法'
      : m === 'part' ? '换到反转：五个默认，一条条翻过来'
      : '换回老虎机：一直摇，摇到满意就留');
  });

  // 键盘：空格摇一次（在输入框、按钮上打字/操作时不算，免得抢掉按钮自己的空格）
  document.addEventListener('keydown', function (e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if ($('main2').hidden) return;
    if (state.mode !== 'slot') return;      // 只有老虎机有「摇」，别的机器空格不抢
    var t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(t.tagName))) return;
    if (e.key === ' ' || e.code === 'Space') {
      if (!state.slot || state.slot.spinning) return;
      e.preventDefault();
      spin();
    }
  });

  // 想法墙：动作（改/删/挪）优先，剩下的点击才是「选中待焊」
  $('wbody').addEventListener('click', function (e) {
    var card = e.target.closest ? e.target.closest('.spark') : null;
    if (!card) return;
    var k = card.dataset.key;
    if (e.target.closest('.sgo')) { e.preventDefault(); sendToHome(k); return; }
    var act = e.target.closest('.sact');
    if (act) {
      e.preventDefault();
      var a = act.dataset.act;
      if (a === 'continue') continueIdea(state.picked[k].text);
      else if (a === 'arena') sendToArena(k);
      else if (a === 'del') removeSpark(k);
      else if (a === 'up') moveSpark(k, -1);
      else if (a === 'down') moveSpark(k, 1);
      else if (a === 'edit') startEdit(k);
      else if (a === 'focus') focusOnSpark(k);
      return;                       // 拖动手柄没有 data-act，点它什么也不做
    }
    if (editingKey === k) return;    // 正在改这条，点字不是要选中
    var i = state.marks.indexOf(k);
    if (i >= 0) state.marks.splice(i, 1);
    else {
      state.marks.push(k);
      if (state.marks.length > 2) state.marks.shift();
    }
    renderWall();
  });

  // 编辑框：回车存、Esc 撤、点别处也存（commitEdit 只换这一条，不重画墙，所以点击不会落空）
  $('wbody').addEventListener('keydown', function (e) {
    var ta = e.target.closest ? e.target.closest('.sedit') : null;
    if (!ta) return;
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); commitEdit(ta); }
    else if (e.key === 'Escape') { e.preventDefault(); editingKey = null; renderWall(); }
  });
  $('wbody').addEventListener('focusout', function (e) {
    var ta = e.target.closest ? e.target.closest('.sedit') : null;
    if (!ta || !editingKey) return;
    commitEdit(ta);   // 点别处就存，不弹确认
  });

  /* 拖拽排序：HTML5 拖放在手机浏览器不认，手机用上面那两个箭头；
     两条路最后都改 state.order，然后统一重画 */
  var dragKey = null;
  $('wbody').addEventListener('dragstart', function (e) {
    var h = e.target.closest ? e.target.closest('.sdrag') : null;
    if (!h) return;
    var card = h.closest('.spark');
    if (!card) { e.preventDefault(); return; }
    dragKey = card.dataset.key;
    card.classList.add('dragging');
    try {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', dragKey);
      e.dataTransfer.setDragImage(card, 16, 12);
    } catch (_) { /* 没有 setDragImage 也能拖，只是拖影小一点 */ }
  });
  $('wbody').addEventListener('dragover', function (e) {
    if (!dragKey) return;
    e.preventDefault();
    var el = $('wbody').querySelector('.spark.dragging');
    var over = e.target.closest ? e.target.closest('.spark') : null;
    if (!el || !over || over === el) return;
    var r = over.getBoundingClientRect();
    // 超过另一半高度就插到后面，这样上下拖都有反馈
    over.parentNode.insertBefore(el, (e.clientY > r.top + r.height / 2) ? over.nextSibling : over);
  });
  function endDrag() {
    if (!dragKey) return;
    dragKey = null;
    var keys = Array.prototype.map.call($('wbody').querySelectorAll('.spark'), function (el) {
      return el.dataset.key;
    });
    var clean = keys.filter(function (k) { return state.picked[k]; });
    if (clean.length === state.order.length) state.order = clean;   // 数量对不上就放弃这次拖动，别把顺序弄乱
    renderWall();
  }
  $('wbody').addEventListener('dragend', endDrag);
  $('wbody').addEventListener('drop', function (e) { e.preventDefault(); endDrag(); });

  $('clearMarks').addEventListener('click', function () {
    state.marks = [];
    renderWall();
  });

  $('wclear').addEventListener('click', function () {
    if (!state.order.length) return toast('墙本来就是空的');
    if (!window.confirm('清空想法墙？这一步退不回去。')) return;
    resetSession();
    toSeed();
    toast('清空了，起点还留着');
  });

  $('micSeed').addEventListener('click', function () { micToggle(this, $('micSeedInfo'), $('seed')); });
  $('compose').addEventListener('click', composePrompt);
  $('wallMake').addEventListener('click', function () { makeIt(false); });
  $('mix').addEventListener('click', mixSparks);

  /* ---------- boot ---------- */
  // 先把上次的东西摆回去，再处理模型；顺序反了会闪一下空墙
  SFX.init();
  bootRestore();
  var fromTask = location.hash === '#from-task';
  if (fromTask) {
    var incomingTask;
    try { incomingTask = JSON.parse(sessionStorage.getItem('po:arena:conversation')); } catch (_) {}
    if (incomingTask && incomingTask.flowTask) {
      toSeed();
      $('seed').value = incomingTask.flowTask;
    }
  }
  window.addEventListener('beforeunload', saveNow);
  document.addEventListener('visibilitychange', function () { if (document.hidden) saveNow(); });

  loadModel().then(function () {
    if (fromTask) return;
    // 拍卖会：模型就位后再照题目挑货（恢复时挂的占位 loading 在这里清掉）
    if (state.mode === 'auct' && !state.auct.items.length) {
      state.auct.loading = false;
      dealAuct();
    }
    // 模型这时才就位：如果进来时有起点、但轮子还没照这句话造过，现在补造。
    // 举牌和反转都不摇轮子，别在那儿白花一次调用
    if (state.mode === 'slot' && state.seed && !(state.wheels && state.wheelsSeed === activeSeed())) ensureWheels();
    if (state.migrated) setTimeout(function () { toast('墙上的想法都搬过来了，现在可以摇轮子'); }, 900);
    if (!state.model) setTimeout(function () {
      toast(state.mode === 'auct'
        ? '拍卖会现在上的是通用货；接上模型，举牌后的三个做法才推得动'
        : state.mode === 'part'
          ? '反转没接模型，翻出来的是五条通用默认；接上模型才会真照你那句话找'
          : '摇杆不用模型也能用；想让句子更好读，点右上角接一个');
    }, 800);
  });
})();
