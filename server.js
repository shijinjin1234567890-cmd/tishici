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
      up.on('error', () => { try { res.end(); } catch (e) { /* ignore */ } });
    });
    upstream.on('error', (err) => {
      log('chat proxy error: ' + err.message);
      if (!res.headersSent) sendJson(res, 502, { error: '连不上模型服务：' + err.message + '（检查网络/代理，或接口地址是否写错）' });
      else { try { res.end(); } catch (e) { /* ignore */ } }
    });
    upstream.setTimeout(180000, () => upstream.destroy(new Error('请求超时')));
    upstream.end(data);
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

  // 页面心跳：只要还有窗口开着，服务就留着；全关掉 10 分钟没人来，自己退出
  if (pathname === '/api/ping' || pathname === '/api/bye') {
    lastSeen = Date.now();
    res.writeHead(204, { 'Access-Control-Allow-Origin': '*' });
    return res.end();
  }

  if (pathname === '/' || pathname === '/index.html') return sendFile(res, path.join(APP_ROOT, 'index.html'), req.method);
  if (pathname === '/brainstorm' || pathname === '/brainstorm.html' || pathname === '/brainstorm/') {
    return sendFile(res, path.join(APP_ROOT, 'brainstorm.html'), req.method);
  }
  if (pathname === '/arena' || pathname === '/arena.html' || pathname === '/arena/') {
    return sendFile(res, path.join(APP_ROOT, 'arena.html'), req.method);
  }
  if (pathname === '/favicon.ico') return sendFile(res, path.join(APP_ROOT, 'icon.ico'), req.method);

  const target = path.normalize(path.join(APP_ROOT, pathname));
  if (!target.startsWith(APP_ROOT)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  if (fs.existsSync(target) && fs.statSync(target).isFile()) return sendFile(res, target, req.method);

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not found');
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    log('port ' + PORT + ' already in use, exiting quietly');
    process.exit(0);
  }
  log('server error: ' + err.message);
  process.exit(1);
});

server.listen(PORT, HOST, () => log('serving ' + APP_ROOT + ' at http://' + HOST + ':' + PORT + '/'));

// 闲置自退：不留后台常驻进程。PO_IDLE_MS=0 表示关闭自退（一直挂着）
if (IDLE_MS > 0) {
  setInterval(() => {
    if (Date.now() - lastSeen > IDLE_MS) {
      log('no window for ' + Math.round(IDLE_MS / 60000) + ' min, exiting');
      process.exit(0);
    }
  }, Math.min(60000, Math.max(2000, Math.round(IDLE_MS / 4)))).unref();
}
