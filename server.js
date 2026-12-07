// 提示词急救站 · 独立版
// 零依赖静态服务 + 本地模型转发（避开浏览器 CORS），只服务这一个目录。
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const APP_ROOT = __dirname;
const HOST = '127.0.0.1';
const PORT = Number(process.env.PO_PORT || 4010);
const LOG = path.join(APP_ROOT, 'server.log');

// 最后有人用页面的时间。窗口全关后（含浏览器崩溃）撑 10 分钟再退，避免刷新/重开时服务已经没了
let lastSeen = Date.now();
const IDLE_MS = Number(process.env.PO_IDLE_MS || 10 * 60 * 1000);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8'
};

function log(msg) {
  try { fs.appendFileSync(LOG, '[' + new Date().toISOString() + '] ' + msg + '\n'); } catch (e) { /* ignore */ }
}

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function sendFile(res, filePath, method) {
  let stat;
  try { stat = fs.statSync(filePath); } catch (e) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff'
  });
  if (method === 'HEAD') { res.end(); return; }
  fs.createReadStream(filePath).pipe(res);
}

// ---- 文本模型：POST /api/chat → {baseURL}/chat/completions（透传 SSE）----
function handleChat(req, res) {
  let body = '';
  let aborted = false;
  req.on('data', (c) => {
    if (aborted) return;
    body += c;
    if (body.length > 8 * 1024 * 1024) {
      aborted = true;
      sendJson(res, 413, { error: '请求体过大' });
      req.destroy();
    }
  });
  req.on('end', () => {
    if (aborted) return;
    let p;
    try { p = JSON.parse(body); } catch (e) { sendJson(res, 400, { error: '请求格式错误' }); return; }

    if (!p || typeof p !== 'object' || Array.isArray(p)) return sendJson(res, 400, { error: '请求体必须是对象' });
    const base = String(p.baseURL || '').trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(base)) return sendJson(res, 400, { error: 'baseURL 必须是 http(s) 开头的地址' });
    let url;
    try { url = new URL(base + '/chat/completions'); } catch (e) { return sendJson(res, 400, { error: 'baseURL 格式不正确' }); }

    const payload = {
      model: p.model,
      messages: Array.isArray(p.messages) ? p.messages : [],
      stream: !!p.stream,
      temperature: typeof p.temperature === 'number' ? p.temperature : 0.7
    };
    if (typeof p.max_tokens === 'number') payload.max_tokens = p.max_tokens;
    const data = JSON.stringify(payload);
    const mod = url.protocol === 'https:' ? https : http;
    const headers = {
      'Content-Type': 'application/json',
      'Accept': p.stream ? 'text/event-stream' : 'application/json',
      'Accept-Encoding': 'identity',
      'Content-Length': Buffer.byteLength(data),
      'User-Agent': 'prompt-first-aid/1.0'
    };
    if (p.apiKey) headers['Authorization'] = 'Bearer ' + p.apiKey;

    const upstream = mod.request({
      hostname: url.hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname + url.search,
      method: 'POST',
      headers
    }, (up) => {
      res.writeHead(up.statusCode || 502, {
        'Content-Type': up.headers['content-type'] || 'application/json; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'X-Accel-Buffering': 'no'
      });
      up.pipe(res);
      up.on('error', () => res.destroy());
      // 上游流结束（无论正常 end 还是 close），都确保把前端响应收口，
      // 别让前端 fetch 的 body 一直挂着等，导致「内容出完了状态还卡在生成中」。
      var ended = false;
      function finish() {
        if (ended) return;
        ended = true;
        try { res.end(); } catch (e) { /* 已经 end 过了 */ }
      }
      up.on('end', finish);
      up.on('close', finish);
    });
    upstream.on('error', (err) => {
      log('chat proxy error: ' + err.message);
      if (!res.headersSent) sendJson(res, 502, { error: '连不上模型服务：' + err.message + '（检查网络/代理，或接口地址是否写错）' });
      else res.destroy();
    });
    // 超时分两种场景，不能一刀切：
    // 1) 非流式（测试 ping、一次性请求）：要的是「快」，30 秒内头都没回就当失败，好让按钮尽早恢复。
    // 2) 流式（正经生成）：要的是「完整」，思考久、吐字慢都正常，只有「完全没动静」才该断。
    //    所以用 socket.setTimeout 的「空闲超时」——只要上游还在持续吐数据，计时就被重置；
    //    一旦卡住超过 90 秒（连接建立后却一个字都不来），才判它死了。
    if (p.stream) {
      upstream.setTimeout(90000, () => upstream.destroy(new Error('流式空闲超时（90 秒没新数据）')));
    } else {
      const hard = setTimeout(function () {
        upstream.destroy(new Error('非流式超时（30 秒没返回）'));
        if (!res.headersSent) sendJson(res, 504, { error: '模型服务响应超时（30 秒）' });
      }, 30000);
      upstream.on('close', function () { clearTimeout(hard); });
    }
    upstream.end(data);
  });
}

// ---- 名字查询：GET /api/lookup?q=萌猫公园 ----
// 用户凭什么替模型补课？模型不认识的名字，这里自己去公开网页上查回来。
// 不花 Key 的钱，也不管用户用的是哪家模型——查到的原话交给模型当事实用。
const LOOKUP_CACHE = new Map();
const LOOKUP_TTL = 30 * 60 * 1000;
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

function fetchText(url, depth, cb) {
  let done = false;
  // 最终落到哪个地址也要带回来：搜狗被反爬拦下时会 302 到验证码页，那不是「改版」，是「被挡了」
  function fin(err, txt, u) { if (done) return; done = true; cb(err, txt, u || url); }   // 只能回一次：多回一次就会把响应重复写崩
  if (depth > 3) return fin(new Error('重定向过多'));
  const mod = /^https:/i.test(url) ? https : http;
  let req;
  try {
    req = mod.get(url, {
      headers: {
        'User-Agent': BROWSER_UA,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9',
        'Accept-Encoding': 'identity'
      }
    }, (r) => {
      const code = r.statusCode || 0;
      if (code >= 300 && code < 400 && r.headers.location) {
        r.resume();
        let next;
        try { next = new URL(r.headers.location, url).href; } catch (e) { return fin(new Error('重定向地址不合规')); }
        return fetchText(next, depth + 1, fin);
      }
      if (code !== 200) { r.resume(); return fin(new Error('HTTP ' + code)); }
      let buf = '', size = 0;
      r.setEncoding('utf8');
      r.on('data', (c) => {
        size += c.length;
        // 页面再大也够用了：结果都在前半部分，收够了就停，别整个丢掉
        if (size > 1200 * 1024) { fin(null, buf); try { r.destroy(); } catch (e) { /* ignore */ } return; }
        buf += c;
      });
      r.on('end', () => fin(null, buf));
      r.on('error', (e) => fin(e));
    });
  } catch (e) {
    return fin(e);
  }
  req.setTimeout(7000, () => { fin(new Error('超时')); try { req.destroy(); } catch (e) { /* ignore */ } });
  req.on('error', (e) => fin(e));
}

function textOf(h) {
  return String(h || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (m, d) => { try { return String.fromCharCode(parseInt(d, 10)); } catch (e) { return ' '; } })
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => { try { return String.fromCharCode(parseInt(h, 16)); } catch (e) { return ' '; } })
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&ldquo;|&rdquo;/g, '"')
    .replace(/&hellip;/g, '…')
    .replace(/\s+/g, ' ')
    .trim();
}

// 三家结果页的条目容器都不一样，各自切块，再统一抽标题+摘要
function toHits(html) {
  const pats = [
    /<li class="res-list[\s\S]*?<\/li>/g,           // 360
    /<div class="vrwrap[\s\S]*?<\/div>\s*<\/div>/g, // 搜狗
    /<li class="b_algo[\s\S]*?<\/li>/g              // 必应
  ];
  const hits = [];
  for (const p of pats) {
    const blocks = html.match(p) || [];
    for (const b of blocks) {
      const t = b.match(/<h3[\s\S]*?<\/h3>/);
      const title = textOf(t ? t[0] : '');
      let ps = (b.match(/<p[^>]*>[\s\S]*?<\/p>/g) || []).map(textOf).filter((s) => s.length >= 15);
      if (!ps.length) {
        const d = b.match(/class="[^"]*(?:desc|abstract|summary|str-text)[^"]*"[^>]*>([\s\S]*?)<\/(?:p|div|span)>/i);
        if (d) { const s = textOf(d[1]); if (s.length >= 15) ps = [s]; }
      }
      if (title || ps.length) hits.push({ title: title, desc: ps.join(' ') });
    }
    if (hits.length >= 6) break;
  }
  return hits;
}

const SAY_YES = /游戏|手游|端游|网游|单机|玩法|玩家|联机|合作|解谜|闯关|关卡|卡通|画面|角色|控制|经营|模拟|剧情|动画|电影|剧集|综艺|品牌|产品|应用|小程序|平台|主打|特色|店铺|餐厅|咖啡|景区|乐园|展览|小说|漫画|音乐/;
const SAY_STRONG = /玩家|玩法|联机|合作|解谜|闯关|关卡|控制|操作|经营|模拟|剧情|角色|画面|卡通|像素|消除|种田|种植|钓鱼|农场|牧场|堆叠|沙盒|跑酷|射击|推理|恐怖|节奏|家具|零售|连锁|餐饮|服饰|家电|超市|门店/;
// 定义句式：「是来自瑞典的家具零售商」「是一款…游戏」——这类句子就是我们要的答案
const SAY_DEF = /(?:是|为|属于)[^，。；]{0,10}(?:品牌|公司|企业|零售商|集团|连锁|平台|游戏|应用|产品|系列|作品|团队|机构|门店|IP)/;
// 只是广告味重，扣一分就够；真正没用的（破解、礼包）才重扣
const SAY_SOFT_NO = /官网|商城|购买|价格|评论|攻略|版本|导航|播放|专题|合集|大全|排行榜|下载|菜单|账户|首页|认证|申请/;
const SAY_SOFT_NO_G = new RegExp(SAY_SOFT_NO.source, 'g');
const SAY_NO = /安装|破解|礼包|充值|客服|反馈|举报|广告|app store|google play/i;
// 新闻稿写得再像，也不是「它是啥」
const SAY_NEWS = /讯\b|报道|记者|援引|消息人士|战略合作|发布会|开业|融资|股价|营收|同比|环比|获悉|独家|宣布|达成/;
const SAY_NEWS_G = new RegExp(SAY_NEWS.source, 'g');
// 「XX 是游戏《星露谷物语》的百科网站」——这是在介绍一个网站，不是在介绍那个东西
const SAY_SITE = /(?:百科|资料|下载|资源|社区|论坛|资讯|攻略)[^，。；]{0,8}(?:网站|站点|网页)|网站(?:上|里|中)的|本站|本网站/;
// 官网导购腔：句子说得再完整，也不是「它是啥」
const SAY_AD = /不妨|欢迎|快来|立即|点击|浏览|浏览我们|更多选择|精选系列|访问网站|在线预约|探索|享受|购物|灵感|便捷|导购/;
// 营销腔：媒体通稿、评测套话。这些句子在说「它多牛」，不在说「它是什么」，
// 「被封神」「各大KOL惊呼」这类一个字都描述不了玩法，混进来会把别的关键词挤掉
const SAY_PUFF = /封神|神作|惊呼|必玩|不容错过|堪称|被誉为|历[来年]罕有|无可计数|震撼|颠覆|革命|年度最佳|年度必|口碑|好评如潮|好评|评分|打分|IGN|KOL|主播|直播|火爆|爆款|刷屏|出圈|良心|业界|里程碑|标杆|天花板|yyds|吊打|碾压/;

function tidy(s) {
  return String(s || '')
    .replace(/[*_`#]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-—·、,，]+/, '')
    .trim();
}

// 结果里必须真的出现过这个名字，否则就是搜错了东西（比如瞎编的名字会撞上一堆不相关的条目）
// 名字比对要忽略大小写、空格和标点：用户写 BABA IS YOU，搜到的标题多半是 Baba Is You
function normName(s) {
  return String(s || '').toLowerCase().replace(/[^0-9a-z\u4e00-\u9fa5]+/g, '');
}

function relevant(hits, name) {
  const n = normName(name);
  if (!n) return false;
  for (const h of hits) {
    if (normName(String(h.title || '') + ' ' + String(h.desc || '')).indexOf(n) >= 0) return true;
  }
  return false;
}

// 括号里的英文原名特别有用：模型也许知道 PICO PARK，但不知道「萌猫公园」就是它
function aliasOf(hits) {
  const BLACK = /^(app|apk|ios|android|windows|pc|mod|demo|beta|pro|mini|plus|hd|ex|se)$/i;
  const TITLE = /[（(]\s*([A-Za-z][A-Za-z0-9 .:'’\-]{2,28}?)\s*[）)]/g;
  const LABELED = /(?:原名|英文名|英文名是|又称|译名|也叫|简称|英文)[^（(）]{0,10}[（(]\s*([A-Za-z][A-Za-z0-9 .:'’\-]{2,28}?)\s*[）)]/g;
  const grab = (txt, re) => {
    const out = [];
    let m;
    while ((m = re.exec(txt))) {
      const k = m[1].replace(/\s+/g, ' ').trim();
      if (k.length < 4 || BLACK.test(k)) continue;
      out.push(k);
    }
    return out;
  };
  // 括号里的英文名要有人担保才认：出现在结果标题里，或紧挨着「原名/英文名」这类字眼
  // 单靠出现次数会把星露谷写成「原名 ConcernedApe」（那是作者，不是游戏名）
  for (const h of hits) {
    const t = grab(String(h.title || ''), TITLE);
    if (t.length) return t[0];
  }
  for (const h of hits) {
    const t = grab(String(h.title || '') + ' ' + String(h.desc || ''), LABELED);
    if (t.length) return t[0];
  }
  // 都没有：退一步，至少要在两条不同结果里都出现（一条里的孤证不认，容易把作者当原名）
  const cnt = Object.create(null);
  hits.forEach((h) => {
    const set = new Set(grab(String(h.title || '') + ' ' + String(h.desc || ''), TITLE));
    set.forEach((k) => { cnt[k] = (cnt[k] || 0) + 1; });
  });
  const ks = Object.keys(cnt).filter((k) => cnt[k] >= 2).sort((a, b) => cnt[b] - cnt[a]);
  return ks[0] || '';
}

// 把一堆摘要压成一句人话：专挑描述「它是什么」的句子，扔掉下载站那套话术
function compress(hits, name) {
  const cand = [];
  const seen = new Set();
  const escName = String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const headName = new RegExp('^[《「『“‘]?' + escName + '[》」』”’]?\\s*[里中的，,：:]?\\s*');
  hits.forEach((h, hi) => {
    const body = String(h.desc || '').replace(/[（(][^）)]{0,20}[）)]/g, ' ');
    const bodyTrunc = /(\.{2,}|…+)\s*$/.test(body);   // 快照被搜索引擎截断：最后一段是半句话
    const segs = body.replace(/\.{2,}|…+/g, '。').split(/[。；;！!？?]/);
    segs.forEach((raw, si) => {
      const tail = bodyTrunc && si === segs.length - 2;   // split 后末尾是空串，倒数第二段才是最后一句
      let s = tidy(raw);
      if (s.length < 12 || s.length > 60) return;
      if (/^\d{4}年/.test(s)) return;                  // 「2023年4月23日 - 转载」这种没信息
      if (/^\d/.test(s) && !SAY_STRONG.test(s)) return; // 版本号、数字开头的垃圾
      s = s.replace(headName, '');
      s = s.replace(/^(?:官网|官方网站|首页|官方)\s*/, '');
      // 搜索页自带的说明前缀：「以上信息由 搜狗官网认证 提供」
      s = s.replace(/^(?:以上信息由|本信息由|本页面由|内容由)[^；。]{0,26}?(?:提供|认证)\s*/, '');
      s = s.replace(/^(?:申请|反馈|举报|更多)\s*/, '');
      s = s.replace(/([\u4e00-\u9fa5])\s+([\u4e00-\u9fa5])/g, '$1$2');   // 「的 像素」这种空格是标签切出来的
      if (tail) {                                  // 被截断的最后一句：砍到最后一个逗号，保住完整分句
        const t = s.replace(/[，,、][^，,、]*$/, '');
        if (t.length >= 8 && t !== s) s = t; else if (t.length < 8) return;
      }
      if (!s || s.length < 8) return;
      const key = s.slice(0, 6);
      if (seen.has(key)) return;
      seen.add(key);
      let score = 0;
      if (SAY_STRONG.test(s)) score += 3;
      if (SAY_DEF.test(s)) score += 3;
      if (SAY_YES.test(s)) score += 1;
      const softN = (s.match(SAY_SOFT_NO_G) || []).length;
      if (softN) score -= Math.min(softN, 3);
      const newsN = (s.match(SAY_NEWS_G) || []).length;
      if (newsN) score -= Math.min(newsN, 3) * 2;
      if (SAY_PUFF.test(s)) score -= 3;   // 吹捧腔：整句都在夸，不是定义
      if (SAY_AD.test(s)) score -= 3;
      if (SAY_NO.test(s)) score -= 4;
      if (SAY_SITE.test(s)) score -= 4;
      if (s.length >= 16) score += 1;
      cand.push({ s: s.replace(/[，,、；;]\s*$/, ''), score: score, i: hi * 100 + si, tail: tail });
    });
  });
  const top = cand.filter((x) => x.score > 2).sort((a, b) => b.score - a.score).slice(0, 2)
    .sort((a, b) => a.i - b.i);
  if (!top.length) return null;
  const topScore = top.reduce((n, x) => n + x.score, 0);
  // 按整句累加，绝不把最后一句切成半截
  const keep = [];
  let len = 0;
  for (const x of top) {
    if (keep.length && len + x.s.length > 100) break;
    keep.push(x.s);
    len += x.s.length + 1;
  }
  if (!keep.length) return null;
  let out = keep.join('；');
  // 快照被无声截断时最后会留个短尾巴（「…玩家将能够与其他」）：整体偏长时砍掉最后一个短分句
  if (out.length > 80) out = out.replace(/[，,][^，,；;]{1,14}$/, '');
  out = out.replace(/[；，,、。]$/, '');
  const alias = aliasOf(hits);
  if (alias && out.indexOf(alias) < 0) out += '（原名 ' + alias + '）';
  return { text: out, score: topScore };
}

// 查一个词：三家同时发，但别谁快就用谁——最快那家到了之后再给别家 350ms，说得更好的换掉它。
// cb 只会被调一次。
// opts.noCache：自检用，不吃缓存也不写缓存，免得探针词把用户词典占掉
function lookup(q, opts, cb) {
  const noCache = !!(opts && opts.noCache);
  const t0 = Date.now();
  if (!noCache) {
    const cached = LOOKUP_CACHE.get(q);
    if (cached && t0 - cached.t < LOOKUP_TTL) return cb(cached.data);
  }

  const sources = [
    { name: '360', url: 'https://www.so.com/s?q=' + encodeURIComponent(q) },
    { name: '搜狗', url: 'https://www.sogou.com/web?query=' + encodeURIComponent(q) },
    { name: '必应', url: 'https://cn.bing.com/search?q=' + encodeURIComponent(q) }
  ];
  let replied = false;
  function reply(data, diag) {
    if (replied) return;
    replied = true;
    if (!noCache && data.ok) {
      LOOKUP_CACHE.set(q, { t: t0, data: data });
      if (LOOKUP_CACHE.size > 200) LOOKUP_CACHE.delete(LOOKUP_CACHE.keys().next().value);
    }
    cb(data, diag);
  }
  let left = sources.length;
  let best = null;
  let timer = null;
  const diag = [];    // 每家源到底怎么了：自检和排错全靠它
  function flush() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!best || replied) return;
    reply({ ok: true, name: q, brief: best.text, src: best.src, score: best.score, hits: best.hits }, diag);
  }
  // 三家全灭不等于「没有这个东西」。它们同一天改版、同一天要验证码都很常见，
  // 头条的风控和它们不是一套，这时候它往往还能用——所以只在失败时问它，成功路上不多花一毫秒。
  let fellBack = false;
  function tryFallback() {
    if (fellBack || replied) return;
    fellBack = true;
    fetchText('https://so.toutiao.com/search?keyword=' + encodeURIComponent(q), 0, (err2, html2) => {
      const row = { src: '头条', ms: Date.now() - t0 };
      diag.push(row);
      if (err2 || !html2) { row.state = 'net'; row.note = (err2 && err2.message) || '空响应'; }
      else {
        try {
          const hits = toHitsToutiao(html2);
          row.hits = hits.length;
          if (!hits.length) row.state = 'parse';
          else if (!relevant(hits, q)) row.state = 'mismatch';
          else {
            const r = compress(hits, q);
            if (r) {
              row.state = 'ok';
              row.score = r.score;
              best = {
                text: r.text, score: r.score, src: '头条',
                hits: hits.slice(0, 3).map((h) => ({ title: String(h.title || '').slice(0, 60) }))
              };
              return flush();
            }
            row.state = 'filter';
          }
        } catch (e) { row.state = 'parse'; row.note = e.message; }
      }
      const why = missReason(diag);
      log('lookup miss: ' + q + ' (' + why + ') ' + diagLine(diag));
      reply({ ok: false, name: q, why: why, error: MISS_TEXT[why] }, diag);
    });
  }

  sources.forEach((src) => {
    fetchText(src.url, 0, (err, html, finalUrl) => {
      left--;
      const row = { src: src.name, ms: Date.now() - t0 };
      diag.push(row);
      if (err) { row.state = 'net'; row.note = err.message; }
      else if (/captcha|antispider|\/verify/i.test(finalUrl || '')) { row.state = 'blocked'; row.note = '要求人机验证'; }
      else if (!html) { row.state = 'net'; row.note = '空响应'; }
      else {
        try {
          const hits = toHits(html);
          row.hits = hits.length;
          if (!hits.length) row.state = 'parse';        // 拿到 200 却一条都切不出来：页面结构变了
          else if (!relevant(hits, q)) row.state = 'mismatch';
          else {
            const r = compress(hits, q);
            if (r) {
              row.state = 'ok';
              row.score = r.score;
              const cand = {
                text: r.text, score: r.score, src: src.name,
                hits: hits.slice(0, 3).map((h) => ({ title: String(h.title || '').slice(0, 60) }))
              };
              if (!best || cand.score > best.score) best = cand;
              if (!timer) timer = setTimeout(flush, 350);
            } else row.state = 'filter';                // 切出来了，但每句都被判成没用
          }
        } catch (e) { row.state = 'parse'; row.note = e.message; }
      }
      if (left === 0 && !replied) {
        if (best) flush();
        else tryFallback();
      }
    });
  });
}

// 没查到的三种原因，说给人听的也应该是三句话：
// network（连不上）、parse（连上了但读不懂，多半是搜索站改版）、noresult（真的没有）
const MISS_TEXT = {
  network: '连不上搜索站，查不了——先自己说一句它是什么',
  blocked: '搜索站要求人机验证，查名暂时用不了',
  parse: '搜索站返回的页面读不懂了（估计改版了），查名暂时用不了',
  noresult: '几个搜索源都没查到'
};

function missReason(diag) {
  const st = diag.map((d) => d.state);
  if (st.length && st.every((s) => s === 'net')) return 'network';
  if (st.length && st.every((s) => s === 'net' || s === 'blocked')) return 'blocked';
  if (st.indexOf('parse') >= 0 || st.indexOf('filter') >= 0) return 'parse';
  return 'noresult';
}

function diagLine(diag) {
  return (diag || []).map((d) => d.src + ' ' + d.state + (d.hits != null ? '/h' + d.hits : '') + (d.note ? ':' + d.note : '')).join(' · ');
}

// ---- 查名服务的自检 ----
// 风险不是「报错」，而是「无声失效」：搜索站一改版，接口照样 200，页面照样空白，
// 用户只会觉得「这破工具连个名字都查不到」。所以定期拿一个已知的词真跑一遍，
// 不只看通不通，还要看读出来的像不像话。
const PROBE_NAME = '星露谷物语';
const PROBE_WORD = /农场|种田|种植|耕种|模拟|像素|乡村|牧场|小镇|村民|钓鱼|采矿|星露谷/;
const HEALTH_RETRY = [60e3, 5 * 60e3, 20 * 60e3, 60 * 60e3, 3 * 3600e3];
const HEALTH_OK_GAP = 6 * 3600e3;
const HEALTH = { state: 'unknown', at: 0, ms: 0, src: '', why: '', detail: '' };
let healthTries = 0;
let healthTimer = null;

function selfCheck(manual, cb) {
  const t0 = Date.now();
  lookup(PROBE_NAME, { noCache: true }, (data, diag) => {
    const ms = Date.now() - t0;
    const got = !!(data && data.ok && data.brief);
    let state, why = '';
    if (got && PROBE_WORD.test(data.brief)) state = 'ok';
    else if (got) { state = 'weak'; why = '查到了，但读出来不像在描述它'; }
    else { state = 'fail'; why = (data && data.why) || 'unknown'; }
    HEALTH.state = state;
    HEALTH.at = Date.now();
    HEALTH.ms = ms;
    HEALTH.src = (data && data.src) || '';
    HEALTH.why = why;
    HEALTH.detail = diagLine(diag || []);
    log('lookup selfcheck: ' + state + (why ? ' (' + why + ')' : '') + ' ' + ms + 'ms ' + HEALTH.detail);
    if (!manual) {
      if (state === 'ok') { healthTries = 0; planCheck(HEALTH_OK_GAP); }
      else { healthTries++; planCheck(HEALTH_RETRY[Math.min(healthTries - 1, HEALTH_RETRY.length - 1)]); }
    }
    if (cb) cb({ ok: state === 'ok', state: state, why: why, ms: ms, probe: PROBE_NAME, brief: (data && data.brief) || '', detail: HEALTH.detail });
  });
}

function planCheck(ms) {
  if (healthTimer) { clearTimeout(healthTimer); healthTimer = null; }
  if (process.env.PO_SELFCHECK === '0') return;   // 测试和离线时关掉
  healthTimer = setTimeout(() => { healthTimer = null; selfCheck(false); }, ms);
  healthTimer.unref();
}

// 头条搜索（兜底）：另外三家被风控挡住时它还肯给结果。页面是服务端渲染的，
// 每条结果是一个指向 /search/jump 的 a 标签，正文散在若干 role="text" 的 div 里：
// 短的是标题/作者，长的是摘要，带 #话题 标签的也是摘要。
// 头条卡片的标题和摘要是挤在同一个 div 里的：「一款…的游戏》如果你最近…」。
// 标题的《被卡片截掉了，只剩一个落单的 》，那里其实就是标题和正文的缝。
// 不拆开的话，这句话会被当成「一句 48 字的描述」直接进摘要，开头全是标题的钩子话。
function fixToutiaoSeg(s0) {
  let s = String(s0 || '').replace(/#[^\s#]{1,24}/g, ' ');
  const open = (s.match(/《/g) || []).length;
  const close = (s.match(/》/g) || []).length;
  if (close > open) s = s.replace('》', '》。');
  return s.replace(/\s+([，。；、！？])/g, '$1').replace(/([，。；、！？])\s+/g, '$1')
    .replace(/\s+([》」』])/g, '$1').replace(/([《「『])\s+/g, '$1')
    .replace(/\s+/g, ' ').trim();
}

function toHitsToutiao(html) {
  const blocks = html.match(/<a[^>]+href="\/search\/jump[\s\S]*?<\/a>/g) || [];
  const out = [];
  for (const b of blocks) {
    const segs = (b.match(/<div[^>]*role="text"[^>]*>[\s\S]*?<\/div>/g) || [])
      .map((x) => fixToutiaoSeg(textOf(x)))
      .filter((s) => s.length >= 8);
    if (!segs.length) continue;
    const long = segs.filter((s) => s.length >= 24);
    out.push({ title: segs[0], desc: (long.length ? long : segs.slice(1)).join(' ') });
  }
  const seen = new Set();
  return out.filter((h) => { const k = h.title.slice(0, 12); if (seen.has(k)) return false; seen.add(k); return true; });
}

function handleLookup(req, res) {
  let q = '';
  let wantCheck = false;
  try {
    const sp = new URL(req.url, 'http://' + HOST).searchParams;
    q = sp.get('q') || '';
    wantCheck = sp.get('selfcheck') === '1';
  } catch (e) { /* ignore */ }
  if (wantCheck) return selfCheck(true, (r) => sendJson(res, 200, Object.assign({ health: HEALTH }, r)));

  q = q.replace(/[\r\n\t"'<>|\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (q.length < 2) return sendJson(res, 400, { ok: false, error: '名字太短' });

  lookup(q, null, (data, diag) => {
    if (data.ok) log('lookup ok: ' + q + ' [' + data.src + '] score=' + data.score + ' -> ' + data.brief.slice(0, 50));
    // 失败时把每家的状态一起带回去：用户截图发过来就能看出是哪一步断了
    if (!data.ok) data.detail = diagLine(diag || []);
    sendJson(res, 200, data);
  });
}

// ---- 语音转文字：POST /api/asr ----
// 浏览器送来的是一段 multipart（录音文件 + model），这里不拆，原样透传给上游。
// baseURL 和 Key 走自定义 header，因为 body 已经被 multipart 占满了。
function handleAsr(req, res) {
  const chunks = [];
  let size = 0;
  let aborted = false;

  req.on('data', (c) => {
    if (aborted) return;
    size += c.length;
    if (size > 12 * 1024 * 1024) {
      aborted = true;
      sendJson(res, 413, { error: '录音太大（超过 12MB），说短一点' });
      req.destroy();
      return;
    }
    chunks.push(c);
  });

  req.on('end', () => {
    if (aborted) return;

    const base = String(req.headers['x-po-base'] || '').trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(base)) return sendJson(res, 400, { error: 'baseURL 必须是 http(s) 开头的地址' });

    let url;
    try { url = new URL(base + '/audio/transcriptions'); } catch (e) { return sendJson(res, 400, { error: 'baseURL 格式不正确' }); }

    const body = Buffer.concat(chunks);
    if (!body.length) return sendJson(res, 400, { error: '没收到录音' });

    const headers = {
      'Content-Type': req.headers['content-type'] || 'application/octet-stream',
      'Accept': 'application/json',
      'Accept-Encoding': 'identity',
      'Content-Length': body.length,
      'User-Agent': 'prompt-first-aid/1.0'
    };
    const key = req.headers['x-po-key'];
    if (key) headers['Authorization'] = 'Bearer ' + key;

    const mod = url.protocol === 'https:' ? https : http;
    const upstream = mod.request({
      hostname: url.hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname + url.search,
      method: 'POST',
      headers
    }, (up) => {
      res.writeHead(up.statusCode || 502, {
        'Content-Type': up.headers['content-type'] || 'application/json; charset=utf-8',
        'Cache-Control': 'no-store'
      });
      up.pipe(res);
      up.on('error', () => { try { res.end(); } catch (e) { /* ignore */ } });
    });

    upstream.on('error', (err) => {
      log('asr proxy error: ' + err.message);
      if (!res.headersSent) sendJson(res, 502, { error: '连不上语音服务：' + err.message });
      else { try { res.end(); } catch (e) { /* ignore */ } }
    });
    upstream.setTimeout(60000, () => upstream.destroy(new Error('识别超时')));
    upstream.end(body);
  });
}

// ---- 额度查询：GET /api/quota ----
// 各家都没把这几个接口写进公开文档，是从控制台自己的请求里扒出来的，字段可能变。
// 所以这里只负责「把原样 JSON 拿回来」，怎么解读交给页面，字段对不上也不至于全废。
const QUOTA_TARGETS = {
  zhipu: [
    { id: 'balance', label: '余额', url: 'https://open.bigmodel.cn/api/paas/v4/users/me/balance', auth: 'bearer' },
    { id: 'report', label: '账户报告', url: 'https://open.bigmodel.cn/api/biz/account/query-customer-account-report', auth: 'raw' },
    { id: 'limit', label: '套餐配额', url: 'https://open.bigmodel.cn/api/monitor/usage/quota/limit', auth: 'bearer' }
  ],
  deepseek: [
    { id: 'balance', label: '余额', url: 'https://api.deepseek.com/user/balance', auth: 'bearer' }
  ],
  siliconflow: [
    { id: 'info', label: '账户', url: 'https://api.siliconflow.cn/v1/user/info', auth: 'bearer' }
  ]
};

function quotaGet(target, key) {
  return new Promise((resolve) => {
    let u;
    try { u = new URL(target.url); } catch (e) {
      return resolve({ id: target.id, label: target.label, ok: false, error: '接口地址不正确' });
    }
    const base = { id: target.id, label: target.label };
    const mod = u.protocol === 'https:' ? https : http;
    const headers = {
      'Accept': 'application/json',
      'Accept-Encoding': 'identity',
      'User-Agent': 'prompt-first-aid/1.0',
      'Authorization': target.auth === 'raw' ? key : 'Bearer ' + key
    };
    const req = mod.request({
      hostname: u.hostname,
      port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search,
      method: 'GET',
      headers
    }, (up) => {
      const chunks = [];
      let size = 0;
      up.on('data', (c) => {
        size += c.length;
        if (size <= 512 * 1024) chunks.push(c);
      });
      up.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (e) { /* 不是 JSON 就留着原文 */ }
        // 有的接口鉴权失败也返 200，靠 body 里的 code 判断
        const bad = !json || json.error ||
          (json.code != null && json.code !== 200 && json.code !== 0 && json.success !== true);
        resolve(Object.assign({}, base, {
          status: up.statusCode,
          ok: up.statusCode === 200 && !bad,
          json: json || undefined,
          text: json ? undefined : text.slice(0, 400)
        }));
      });
    });
    req.on('error', (err) => resolve(Object.assign({}, base, { ok: false, error: err.message })));
    req.setTimeout(9000, () => req.destroy(new Error('超时')));
    req.end();
  });
}

function handleQuota(req, res) {
  const prov = String(req.headers['x-po-prov'] || 'zhipu').trim().toLowerCase();
  const key = String(req.headers['x-po-key'] || '').trim();
  if (!key) return sendJson(res, 400, { error: '还没填 API Key' });
  const targets = QUOTA_TARGETS[prov];
  if (!targets) return sendJson(res, 400, { error: '这家服务商没有公开的余额接口，只能去它的控制台看' });

  Promise.all(targets.map((t) => quotaGet(t, key))).then((results) => {
    sendJson(res, 200, { provider: prov, at: Date.now(), results: results });
  }).catch((err) => {
    log('quota error: ' + err.message);
    sendJson(res, 502, { error: '查询失败：' + err.message });
  });
}

const server = http.createServer((req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://' + HOST).pathname);
  } catch (e) {
    res.writeHead(400);
    res.end('Bad request');
    return;
  }

  // 托盘「退出」用：回完响应就优雅关掉自己。server 绑在 127.0.0.1，只有本机能调到，
  // 外部够不着。托盘 spawn 时带 PO_IDLE_MS=0，托盘活着期间不自退，退出全靠这里收尾。
  if (pathname === '/api/tray-quit') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"ok":true}');
    setTimeout(() => { try { server.close(); } catch (e) { /* ignore */ } process.exit(0); }, 120);
    return;
  }

  if (pathname === '/api/chat') {
    if (req.method !== 'POST') return sendJson(res, 405, { error: '只支持 POST' });
    return handleChat(req, res);
  }

  if (pathname === '/api/asr') {
    if (req.method !== 'POST') return sendJson(res, 405, { error: '只支持 POST' });
    return handleAsr(req, res);
  }

  if (pathname === '/api/quota') {
    if (req.method !== 'GET') return sendJson(res, 405, { error: '只支持 GET' });
    return handleQuota(req, res);
  }

  if (pathname === '/api/lookup') {
    if (req.method !== 'GET') return sendJson(res, 405, { error: '只支持 GET' });
    return handleLookup(req, res);
  }

  // 体检：服务活着没、查名还能不能用。排查问题时先让人打开这个地址看一眼
  if (pathname === '/api/health') {
    const addr = server.address() || {};
    return sendJson(res, 200, {
      ok: true,
      port: addr.port || PORT,
      uptime: Math.round(process.uptime()),
      checkable: process.env.PO_SELFCHECK !== '0',
      lookup: HEALTH
    });
  }

  // 页面心跳：只要还有窗口开着，服务就留着；全关掉 10 分钟没人来，自己退出
  if (pathname === '/api/ping' || pathname === '/api/bye') {
    lastSeen = Date.now();
    res.writeHead(204, { 'Access-Control-Allow-Origin': '*' });
    return res.end();
  }

  if (pathname === '/' || pathname === '/index.html' || pathname === '/index' || pathname === '/index/') {
    return sendFile(res, path.join(APP_ROOT, 'index.html'), req.method);
  }
  if (pathname === '/brainstorm' || pathname === '/brainstorm.html' || pathname === '/brainstorm/') {
    return sendFile(res, path.join(APP_ROOT, 'brainstorm.html'), req.method);
  }
  if (pathname === '/arena' || pathname === '/arena.html' || pathname === '/arena/') {
    return sendFile(res, path.join(APP_ROOT, 'arena.html'), req.method);
  }
  if (pathname === '/favicon.ico') return sendFile(res, path.join(APP_ROOT, 'icon.ico'), req.method);

  // 只服务自己的目录。加分隔符再比，避免「提示词急救站2」这种同前缀目录混进来
  const target = path.normalize(path.join(APP_ROOT, pathname));
  if (target !== APP_ROOT && !target.startsWith(APP_ROOT + path.sep)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  if (fs.existsSync(target) && fs.statSync(target).isFile()) return sendFile(res, target, req.method);

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not found');
});

// 闲置自退：不留后台常驻进程。PO_IDLE_MS=0 表示关闭自退（一直挂着）
let idleTimer = null;
function startIdleTimer() {
  if (IDLE_MS <= 0 || idleTimer) return;
  idleTimer = setInterval(() => {
    if (Date.now() - lastSeen > IDLE_MS) {
      log('no window for ' + Math.round(IDLE_MS / 60000) + ' min, exiting');
      process.exit(0);
    }
  }, Math.min(60000, Math.max(2000, Math.round(IDLE_MS / 4))));
  idleTimer.unref();
}

// 起服务。成功 resolve 端口；失败 reject 原始错误（调用方自己决定怎么提示用户）。
// 以前这里端口被占就直接 process.exit(0)，而 open.js 是同进程 require 的，
// 结果就是双击之后什么都没发生——所以现在把失败原样交回去。
function start(preferredPort) {
  const port = Number(preferredPort || PORT);
  return new Promise((resolve, reject) => {
    function onError(err) {
      server.removeListener('listening', onListening);
      if (err.code === 'EADDRINUSE') log('port ' + port + ' already in use');
      else log('server error: ' + err.message);
      reject(err);
    }
    function onListening() {
      server.removeListener('error', onError);
      server.on('error', (err) => log('server error: ' + err.message));
      log('serving ' + APP_ROOT + ' at http://' + HOST + ':' + port + '/');
      startIdleTimer();
      // 起来 5 秒后先体检一次（别跟首屏抢带宽）：查名要是不行了，日志里当场就有
      if (process.env.PO_SELFCHECK !== '0') {
        setTimeout(() => { if (!healthTimer && HEALTH.state === 'unknown') selfCheck(false); }, 5000).unref();
      }
      resolve(port);
    }
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, HOST);
  });
}

module.exports = { start: start, PORT: PORT, HOST: HOST };

if (require.main === module) {
  start().catch((err) => {
    log('cannot listen: ' + err.message);
    process.exit(1);
  });
}
