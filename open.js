// 提示词急救站：需要时启动本地服务，然后开一个干净的 app 窗口。
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const server = require('./server.js');

const PORT = server.PORT;
const URL = 'http://127.0.0.1:' + PORT + '/';
const BASE = __dirname;

// Edge 排在前面：它的语音识别走微软的服务，国内能连；Chrome 走谷歌，语音这条路基本不通。
const BROWSERS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
];

function log(msg) {
  try { fs.appendFileSync(path.join(BASE, 'launcher.log'), '[' + new Date().toISOString() + '] ' + msg + '\n'); } catch (e) { /* ignore */ }
}

function probe(cb) {
  let done = false;
  const finish = (ok) => { if (done) return; done = true; cb(ok); };
  const req = http.get(URL, (res) => {
    let head = '';
    res.setEncoding('utf8');
    res.on('data', (c) => {
      head += c;
      if (head.length > 600) { finish(head.indexOf('提示词急救站') >= 0); res.destroy(); }
    });
    res.on('end', () => finish(head.indexOf('提示词急救站') >= 0));
    res.on('close', () => finish(head.indexOf('提示词急救站') >= 0));
  });
  req.on('error', () => finish(false));
  req.setTimeout(1500, () => { req.destroy(); finish(false); });
}

function launch(target) {
  const browser = BROWSERS.find((p) => fs.existsSync(p));
  if (browser) {
    const child = spawn(browser, ['--app=' + target, '--window-size=1100,900'], { detached: true, stdio: 'ignore' });
    child.unref();
    log('opened app window via ' + browser);
    return true;
  }
  const child = spawn('cmd', ['/c', 'start', '', target], { detached: true, stdio: 'ignore' });
  child.unref();
  log('opened default browser: ' + target);
  return false;
}

// 起不来的时候不吭声，用户只会以为「双击没反应」。所以写一张说明页，用同一个窗口打开。
function showError(err) {
  const portBusy = err && err.code === 'EADDRINUSE';
  const head = portBusy
    ? '端口 ' + PORT + ' 被别的程序占着'
    : '本地服务没能启动';
  const why = portBusy
    ? '这个程序靠 <code>127.0.0.1:' + PORT + '</code> 跟自己说话。这个端口现在被别的进程占了，' +
      '所以页面打不开——通常是因为<strong>已经有一个</strong>提示词急救站还开着（哪怕窗口没显示）。'
    : '启动本地服务时报错：<code>' + String((err && err.message) || '未知错误').replace(/[<>&]/g, '') + '</code>';
  const html = [
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8">',
    '<title>提示词急救站 · 启动失败</title>',
    '<style>',
    'body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;',
    'background:#f6f5f2;color:#1f2328;font:15px/1.75 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif}',
    '.card{max-width:600px;padding:34px 36px;background:#fff;border:1px solid #e6e3dc;border-radius:16px;',
    'box-shadow:0 18px 50px rgba(31,35,40,.07)}',
    'h1{margin:0 0 6px;font-size:20px;letter-spacing:-.01em}',
    '.sub{margin:0 0 20px;color:#8a8578;font-size:13px}',
    'ol{margin:0;padding-left:20px}li{margin:9px 0}',
    'code{background:#f2f0ea;border-radius:5px;padding:1px 5px;font-size:13px}',
    'strong{font-weight:600}',
    '.foot{margin-top:22px;padding-top:16px;border-top:1px solid #efede7;color:#8a8578;font-size:12.5px}',
    '.foot code{font-size:12px}',
    '</style>',
    '<div class="card">',
    '<h1>' + head + '</h1>',
    '<p class="sub">页面没打开不是坏了，是它没能把本地服务叫起来。</p>',
    '<p>' + why + '</p>',
    '<ol>',
    '<li>看一眼任务栏/程序坞，有没有已经开着的<strong>提示词急救站</strong>窗口，直接用它就行。</li>',
    '<li>没有的话，打开任务管理器，把所有 <code>node.exe</code> 结束掉，再双击一次启动。</li>',
    '<li>还想看详细原因：双击目录里的 <code>start.bat</code>（分享版里叫「命令行启动」那个），' +
    '它会留一个黑窗口把错误打出来。</li>',
    '</ol>',
    '<div class="foot">日志在本目录的 <code>launcher.log</code> 和 <code>server.log</code>，发给我就能看。</div>',
    '</div></html>'
  ].join('');

  let file = '';
  try {
    file = path.join(os.tmpdir(), 'prompt-first-aid-error.html');
    fs.writeFileSync(file, html, 'utf8');
  } catch (e) {
    log('cannot write error page: ' + e.message);
  }
  log('start failed: ' + (err && err.message));
  if (file && fs.existsSync(file)) launch(pathToFileURL(file).href);
}

probe((alive) => {
  if (alive) {
    log('server already running');
    launch(URL);
    return;
  }

  log('starting server');
  server.start().then(() => {
    launch(URL);
  }).catch((err) => {
    showError(err);
    process.exit(1);
  });
});
