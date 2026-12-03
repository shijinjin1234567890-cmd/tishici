// 提示词急救站 · 桌面版主进程
// 干四件事：起内置本地服务（直接复用 server.js，零改动）、开一个应用窗口、
// 常驻右下角系统托盘（点 X 只是藏窗口，服务照跑）、保证单实例。
const { app, BrowserWindow, Tray, Menu } = require('electron');
const path = require('path');
const http = require('http');
const fs = require('fs');

// 服务端文件位置：打包后从 resources/app-server 读，开发时直接用项目根目录
const SERVER_DIR = app.isPackaged
  ? path.join(process.resourcesPath, 'app-server')
  : path.join(__dirname, '..');

const PREFERRED_PORT = 4010;
let win = null;
let tray = null;
let lastUrl = '';
let forceQuit = false;   // 只有托盘菜单「退出」才置真，真退出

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
  // 点 X = 藏到托盘，程序和本地服务都留着；只有托盘「退出」才真正关
  win.on('close', function (e) {
    if (forceQuit) return;
    e.preventDefault();
    win.hide();
  });
  win.on('closed', function () { win = null; });
}

// 把窗口叫出来（托盘单击 / 菜单「打开」/ 二次启动都走这里）
function showWindow() {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  } else if (lastUrl) {
    createWindow(lastUrl);
  }
}

function createTray() {
  // Windows 用 16x16 的 ico 最稳；优先读 extraResources 落地的 unpacked 文件，
  // 没有（开发模式）再退回 desktop/ 目录里的
  const candidates = [
    path.join(process.resourcesPath || '', 'tray-icon.ico'),
    path.join(__dirname, 'tray-icon.ico')
  ];
  let iconPath = candidates.find(function (p) { return p && fs.existsSync(p); });
  if (!iconPath) {
    const pngs = [
      path.join(process.resourcesPath || '', 'tray-icon.png'),
      path.join(__dirname, 'tray-icon.png')
    ];
    iconPath = pngs.find(function (p) { return p && fs.existsSync(p); });
  }
  try {
    tray = new Tray(iconPath);
  } catch (e) {
    log('tray create failed: ' + e.message);
    tray = null;
    return;
  }
  tray.setToolTip('提示词急救站（单击打开窗口，右键更多操作）');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '打开提示词急救站', click: showWindow },
    { type: 'separator' },
    { label: '退出（关掉本地服务）', click: quitApp }
  ]));
  tray.on('click', showWindow);
}

// 真正退出：托盘菜单专用。置标志后 close 事件不再拦截，服务随进程一起关
function quitApp() {
  forceQuit = true;
  app.quit();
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
    showWindow();
  });

  app.whenReady().then(async function () {
    try {
      const port = await ensureServer();
      lastUrl = 'http://127.0.0.1:' + port + '/index.html';
      createTray();
      createWindow(lastUrl);
    } catch (e) {
      log('fatal: ' + (e && e.message));
      app.quit();
    }
  });
}

// 窗口全关 ≠ 退出：程序缩在托盘里继续跑（服务不断）。
// 托盘没建起来（极少数情况）才退回老行为，免得成幽灵进程。
app.on('window-all-closed', function () {
  if (!tray) app.quit();
});
// macOS 点 Dock 图标 → 把窗口叫回来
app.on('activate', function () {
  showWindow();
});
