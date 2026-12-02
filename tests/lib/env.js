// 验收脚本的公共底座：路径、就绪等待、子进程日志。
// 存在的理由是两个真踩过的雷：
//   ① 固定 sleep 等服务/等浏览器。本机 3 秒够，换个环境就是「崩了: fetch failed」，
//      而且看不出是服务没起还是浏览器没起。一律轮询，超时报错带端口和日志。
//   ② stdio:'ignore'。子进程死了和子进程慢，在报错上长得一模一样。全部落盘 + 留末尾几 KB。
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const net = require('node:net');

const ROOT = path.resolve(__dirname, '../..');   // 仓库根，产品代码在这
const WORK = path.resolve(__dirname, '../.work'); // 运行产物全进这，已 gitignore
const LOGDIR = path.join(WORK, 'logs');
for (const d of [WORK, LOGDIR]) { try { fs.mkdirSync(d, { recursive: true }); } catch (e) {} }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 把错误说全。Node 的 `fetch failed` 真因在 cause 里（ECONNREFUSED 127.0.0.1:9517），
// 只打 message 等于把定位信息扔了
function errText(e) {
  if (!e) return '(没有错误对象)';
  let s = e.stack || e.message || String(e);
  if (e.cause) s += '\n原因: ' + (e.cause.stack || e.cause.message || String(e.cause));
  return s;
}

async function waitFor(fn, ms = 20000, gap = 200) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    try { const v = await fn(); if (v) return v; } catch (e) {}
    await sleep(gap);
  }
  return null;
}

// 轮询一个 URL 直到可用。any=true 表示「有响应就算活着」（用于假上游这种没有健康检查的）
async function waitHttp(url, opt) {
  const o = opt || {};
  const ms = o.ms || 25000;
  const label = o.label || url;
  const t0 = Date.now();
  let last = null;
  while (Date.now() - t0 < ms) {
    try {
      const r = await fetch(url, { method: o.method || 'GET', signal: AbortSignal.timeout(3000) });
      if (o.any || r.ok) return r;
      last = new Error('HTTP ' + r.status);
    } catch (e) { last = e; }
    if (o.proc && o.proc.exitCode != null && o.proc.exitCode !== 0) {
      throw new Error(label + '：进程崩了（退出码 ' + o.proc.exitCode + '）。\n' + noteProc(o.proc));
    }
    await sleep(200);
  }
  throw new Error(label + ' 等不到就绪：' + url + '\n最后一次错误：' + errText(last) +
    (o.proc ? '\n' + noteProc(o.proc) : ''));
}

function noteProc(p) {
  if (!p) return '';
  return '日志 ' + p.logFile + (p.tail ? '\n—— 末尾输出 ——\n' + p.tail() : '');
}

// 测试全是本地回路（127.0.0.1），代理变量只会添乱：
// 父进程若带 HTTP(S)_PROXY（比如沙箱注入的），server.js 连本地假上游会被甩给代理，报 EACCES / fetch failed。
// 所以给每个子进程剥掉代理变量，再补 NO_PROXY 双保险。
function cleanEnv(extra) {
  const env = Object.assign({}, extra || process.env);
  delete env.HTTP_PROXY; delete env.HTTPS_PROXY; delete env.http_proxy; delete env.https_proxy;
  env.NO_PROXY = '127.0.0.1,localhost'; env.no_proxy = '127.0.0.1,localhost';
  return env;
}

// 起子进程，输出落 .work/logs/<name>.log，同时留末尾 4KB 在内存里供报错用
function launch(procs, name, cmd, args, opts) {
  const file = path.join(LOGDIR, name + '.log');
  const out = fs.createWriteStream(file, { flags: 'a' });
  out.write('\n===== ' + new Date().toISOString() + '  ' + cmd + ' ' + args.join(' ') + '\n');
  const spawnOpts = Object.assign({ stdio: ['ignore', 'pipe', 'pipe'] }, opts || {});
  spawnOpts.env = cleanEnv(spawnOpts.env);
  const p = spawn(cmd, args, spawnOpts);
  let tail = '';
  const keep = (b) => { tail = (tail + b.toString()).slice(-4000); out.write(b); };
  p.stdout.on('data', keep);
  p.stderr.on('data', keep);
  p.on('error', (e) => { const s = '\n[进程没起来] ' + errText(e) + '\n'; tail += s; out.write(s); });
  p.logFile = file;
  p.tail = () => tail;
  if (procs) procs.push(p);
  return p;
}

function findEdge() {
  if (process.env.PO_EDGE) return process.env.PO_EDGE;
  const hit = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ].find((p) => fs.existsSync(p));
  return hit || null;
}

// 起产品服务并等它就绪。用 process.execPath：父进程怎么被调起来的，子进程就怎么起，
// PATH 里有没有 node 都不影响
async function startServer(procs, port, extraEnv) {
  const p = launch(procs, 'server-' + port, process.execPath, [path.join(ROOT, 'server.js')], {
    env: Object.assign({}, process.env, { PO_PORT: String(port), PO_SELFCHECK: '0' }, extraEnv || {})
  });
  await waitHttp('http://127.0.0.1:' + port + '/api/health', { label: '本地服务 ' + port, proc: p });
  return p;
}

// 起假上游（fake-fault / fake-up 都在本目录）并等它监听
async function startFake(procs, absPath, port) {
  // 相邻脚本复用假上游端口，先等上一进程释放，避免把旧服务认作本轮服务。
  const available = await waitFor(() => new Promise(resolve => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
  }), 5000);
  if (!available) throw new Error('测试上游端口仍被占用：' + port);
  const p = launch(procs, path.basename(absPath, '.js'), process.execPath, [absPath]);
  await waitHttp('http://127.0.0.1:' + port + '/', { label: '假上游 ' + port, any: true, method: 'OPTIONS', proc: p });
  return p;
}

// 起无头 Edge 并等 CDP 可用。extraArgs 原样追加，各脚本要的 --disable-extensions、
// 起始页都不一样，不在这里统一
async function startEdge(procs, dp, profile, extraArgs) {
  const exe = findEdge();
  if (!exe) throw new Error('找不到 Edge：装一个，或用 PO_EDGE 指定 msedge.exe 的完整路径');
  let dir = profile;
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  } catch (e) {
    // 删不掉（文件锁 / 安全沙箱拦 trash）就换个全新目录，绝不去用旧 profile——
    // 旧 profile 的磁盘缓存混搭正是「FA is not defined」一类怪错的来源。
    dir = profile + '-' + Date.now();
  }
  const args = ['--headless=new', '--remote-debugging-port=' + dp, '--user-data-dir=' + dir,
    '--no-first-run'].concat(extraArgs || ['about:blank']);
  const p = launch(procs, 'edge-' + dp, exe, args);
  await waitHttp('http://127.0.0.1:' + dp + '/json/version', { label: '无头 Edge（CDP ' + dp + '）', proc: p });
  const startUrl = (extraArgs || []).find(arg => !arg.startsWith('--')) || 'about:blank';
  const page = await waitFor(async () => {
    const tabs = await (await fetch('http://127.0.0.1:' + dp + '/json/list')).json();
    return tabs.find(tab => tab.type === 'page' && tab.url === startUrl && tab.webSocketDebuggerUrl);
  }, 12000);
  if (!page) throw new Error('无头 Edge 未创建测试标签页：' + startUrl);
  return page.webSocketDebuggerUrl;
}

module.exports = { ROOT, WORK, LOGDIR, sleep, waitFor, waitHttp, launch, noteProc,
  startServer, startFake, startEdge, findEdge, errText };
