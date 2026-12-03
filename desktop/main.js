// 提示词急救站 · 桌面版主进程
// 干三件事：起内置本地服务（直接复用 server.js，零改动）、开一个应用窗口、保证单实例。
const { app, BrowserWindow } = require('electron');
const path = require('path');
const http = require('http');
const fs = require('fs');

// 服务端文件位置：打包后从 resources/app-server 读，开发时直接用项目根目录
const SERVER_DIR = app.isPackaged
  ? path.join(process.resourcesPath, 'app-server')
  : path.join(__dirname, '..');

const PREFERRED_PORT = 4010;
let win = null;
let lastUrl = '';

function log(msg) {
  try {
    fs.appendFileSync(
      path.join(SERVER_DIR, 'desktop.log'),
      '[' + new Date().toISOString() + '] ' + msg + '\n'
    );
  } catch (e) { /* ignore */ }
}

// 端口上有东西在应答时，分清是不是本程序（判据照抄 open.js：首页 HTML 里有「提示词急救站」）
function probeIsOurs(port) {
  return new Promise(function (resolve) {
    let done = false;
    function finish(v) { if (!done) { done = true; resolve(v); } }
    const req = http.get({ host: '127.0.0.1', port: port, path: '/', timeout: 1500 }, function (res) {
      let head = '';
      res.setEncoding('utf8');
      res.on('data', function (c) {
        head += c;
        if (head.length > 600) { finish(head.indexOf('提示词急救站') >= 0); res.destroy(); }
      });
      res.on('end', function () { finish(head.indexOf('提示词急救站') >= 0); });
      res.on('close', function () { finish(head.indexOf('提示词急救站') >= 0); });
    });
    req.on('timeout', function () { req.destroy(); finish(false); });
    req.on('error', function () { finish(false); });
  });
}

// 把服务搞起来：优先 4010；被本程序占了就直接复用；被别的程序占了就换个随机端口
async function ensureServer() {
  const server = require(path.join(SERVER_DIR, 'server.js'));
  try {
    return await server.start(PREFERRED_PORT);
  } catch (e) {
    log('start ' + PREFERRED_PORT + ' failed: ' + e.message);
  }
  if (await probeIsOurs(PREFERRED_PORT)) {
    log('port ' + PREFERRED_PORT + ' already serving this app, reusing');
    return PREFERRED_PORT;
  }
  const port = await server.start(0);
  log('port ' + PREFERRED_PORT + ' taken by another program, using random port ' + port);
  return port;
}

function createWindow(url) {
  win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 900,
    minHeight: 600,
    title: '提示词急救站',
    icon: path.join(SERVER_DIR, 'icon.png'),
    autoHideMenuBar: true,
    backgroundColor: '#f6f5fb',
    webPreferences: { contextIsolation: true, nodeIntegration: false }
  });
  win.loadURL(url);
  win.on('closed', function () { win = null; });
}

// 单实例：双击第二个图标时——若本程序的服务已在跑，就再开个窗口连上去；
// 连服务都没有（异常情况），直接退。总之保证双击图标一定有窗口。
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.whenReady().then(async function () {
    if (await probeIsOurs(PREFERRED_PORT)) {
      createWindow('http://127.0.0.1:' + PREFERRED_PORT + '/index.html');
    } else {
      app.quit();
    }
  });
} else {
  app.on('second-instance', function () {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(async function () {
    try {
      const port = await ensureServer();
      lastUrl = 'http://127.0.0.1:' + port + '/index.html';
      createWindow(lastUrl);
    } catch (e) {
      log('fatal: ' + (e && e.message));
      app.quit();
    }
  });
}

// 所有窗口都关了 → 整个进程退出（含内置服务）
app.on('window-all-closed', function () { app.quit(); });
app.on('activate', function () {
  if (!win && lastUrl) createWindow(lastUrl);
});
