// 提示词急救站：需要时启动本地服务，然后开一个干净的 app 窗口。
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const path = require('path');

const PORT = Number(process.env.PO_PORT || 4010);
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

function openBrowser() {
  const browser = BROWSERS.find((p) => fs.existsSync(p));
  if (browser) {
    const child = spawn(browser, ['--app=' + URL, '--window-size=1100,900'], { detached: true, stdio: 'ignore' });
    child.unref();
    log('opened app window via ' + browser);
  } else {
    const child = spawn('cmd', ['/c', 'start', '', URL], { detached: true, stdio: 'ignore' });
    child.unref();
    log('opened default browser');
  }
}

probe((alive) => {
  if (alive) {
    log('server already running');
    return openBrowser();
  }

  log('starting server');
  try {
    require('./server.js');
  } catch (e) {
    log('server start failed: ' + e.message);
    return openBrowser();
  }

  let tries = 0;
  const timer = setInterval(() => {
    tries++;
    probe((ok) => {
      if (ok) {
        clearInterval(timer);
        openBrowser();
      } else if (tries > 40) {
        clearInterval(timer);
        log('server did not become ready');
        process.exit(1);
      }
    });
  }, 200);
});
