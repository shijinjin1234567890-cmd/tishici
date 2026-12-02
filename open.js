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

// 端口上有东西在应答，得先分清是谁：是本程序（那就直接开窗），还是别的程序（那就别硬闯）。
// 以前只判「通不通」，别的程序占着 4010 时会被当成「已经开着」，于是开出一个别人的页面。
function probe(cb) {
  let done = false;
  const finish = (state) => { if (done) return; done = true; cb(state); };
  const req = http.get(URL, (res) => {
    let head = '';
    res.setEncoding('utf8');
    res.on('data', (c) => {
      head += c;
      if (head.length > 600) { finish(head.indexOf('提示词急救站') >= 0 ? 'ours' : 'other'); res.destroy(); }
    });
    res.on('end', () => finish(head.indexOf('提示词急救站') >= 0 ? 'ours' : 'other'));
    res.on('close', () => finish(head.indexOf('提示词急救站') >= 0 ? 'ours' : 'other'));
  });
  req.on('error', () => finish('none'));
  req.setTimeout(2500, () => { req.destroy(); finish('none'); });
}

function launch(target) {
  if (process.env.PO_NO_LAUNCH === '1') { log('(no-launch) ' + target); return true; }   // 自动化测试用：别真弹窗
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
  const other = !!(err && err.other);     // 端口被别的程序占着，不是本程序开着
  const head = portBusy
    ? '端口 ' + PORT + ' 被别的程序占着'
    : '本地服务没能启动';
  const why = portBusy
    ? '这个程序靠 <code>127.0.0.1:' + PORT + '</code> 跟自己说话。这个端口现在被占着，所以页面打不开。' +
      (other
        ? '占着它的<strong>不是</strong>提示词急救站，是别的程序（常见于别的开发服务、代理工具）。'
        : '通常是因为<strong>已经有一个</strong>提示词急救站还开着（哪怕窗口没显示）。')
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
    other
      ? '<li>在浏览器打开 <code>http://127.0.0.1:' + PORT + '</code> 看看那是什么页面——如果认出来是别的软件，关掉它再双击启动。</li>'
      : '<li>看一眼任务栏/程序坞，有没有已经开着的<strong>提示词急救站</strong>窗口，直接用它就行。</li>',
    other
      ? '<li>不知道是谁占的：<code>netstat -ano | findstr ' + PORT + '</code> 查 PID，再在任务管理器里对着 PID 找。</li>'
      : '<li>没有的话，打开任务管理器，把所有 <code>node.exe</code> 结束掉，再双击一次启动。</li>',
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

// 首次启动时：① 在桌面放一个带图标的快捷方式；② 在「开始菜单」注册成应用，
// 这样 Win 搜索「提示词」能直接搜到并打开（分享包 double click launch.vbs 也会走到这里）。
// .lnk 是 Windows 专有格式，Node 写不了，借一条临时 VBS 建；中文名必须存 UTF-16LE，否则乱码。
// 已存在就跳过，所以只在第一次启动时生效。
function ensureShortcut() {
  if (process.platform !== 'win32') return;
  if (process.env.PO_NO_LAUNCH === '1') return;   // 自动化测试别动真桌面
  let vbs = '';
  const cleanup = () => { try { if (vbs) fs.unlinkSync(vbs); } catch (e) { /* ignore */ } };
  try {
    vbs = path.join(os.tmpdir(), 'pfa-shortcut-' + process.pid + '.vbs');
    const body = [
      'Option Explicit',
      'Dim shell, fso, base, desktopLnk, menuLnk, sc',
      'base = "' + BASE + '"',
      'Set shell = CreateObject("WScript.Shell")',
      'Set fso = CreateObject("Scripting.FileSystemObject")',
      'desktopLnk = shell.SpecialFolders("Desktop") & "\\提示词急救站.lnk"',
      'menuLnk = shell.SpecialFolders("Programs") & "\\提示词急救站.lnk"',
      // 桌面快捷方式
      'If Not fso.FileExists(desktopLnk) Then',
      '  Set sc = shell.CreateShortcut(desktopLnk)',
      '  sc.TargetPath = base & "\\launch.vbs"',
      '  sc.WorkingDirectory = base',
      '  sc.IconLocation = base & "\\icon.ico,0"',
      '  sc.Description = "提示词急救站"',
      '  sc.Save',
      'End If',
      // 开始菜单应用条目（可被搜索索引）
      'If Not fso.FileExists(menuLnk) Then',
      '  Set sc = shell.CreateShortcut(menuLnk)',
      '  sc.TargetPath = base & "\\launch.vbs"',
      '  sc.WorkingDirectory = base',
      '  sc.IconLocation = base & "\\icon.ico,0"',
      '  sc.Description = "提示词急救站"',
      '  sc.Save',
      'End If'
    ].join('\r\n');
    // 加 BOM：VBScript 引擎靠它认出这是 Unicode，少了会当 ANSI 读、中文全乱
    fs.writeFileSync(vbs, '\uFEFF' + body, 'utf16le');
    const child = spawn('cscript', ['//nologo', vbs], { stdio: 'ignore' });
    child.on('exit', (code) => { log('shortcuts exit=' + code); cleanup(); });
    child.on('error', (e) => { log('shortcuts failed: ' + e.message); cleanup(); });
  } catch (e) { log('shortcuts failed: ' + e.message); cleanup(); }
}

ensureShortcut();

probe((state) => {
  if (state === 'ours') {
    log('server already running');
    launch(URL);
    return;
  }

  if (state === 'other') {
    // 端口上有东西，但不是我们：别开窗（会开成别人的页面），也别尝试 listen（必失败）
    showError({ code: 'EADDRINUSE', other: true, message: '端口 ' + PORT + ' 被别的程序占用' });
    process.exit(1);
  }

  log('starting server');
  server.start().then(() => {
    launch(URL);
  }).catch((err) => {
    showError(err);
    process.exit(1);
  });
});
