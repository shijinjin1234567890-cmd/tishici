// 格式专项：拿一段完整 markdown（标题/粗体/有序无序列表/代码块/引用/分隔线）验排版
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const APP = path.resolve(__dirname, '../..');
const TMP = path.join(__dirname, '.work');
const EDGE = process.env.PO_EDGE || [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
].find(fs.existsSync)
const DP = 9517, PORT = 4058, BASE = `http://127.0.0.1:${PORT}`;
const OUT = TMP + '/exp';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const procs = [];
let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  OK  ' + name); }
  else { fail++; console.log('  XX  ' + name + (extra ? '  ' + extra : '')); }
}
function cdp(u) {
  const ws = new WebSocket(u); let id = 0; const p = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && p.has(m.id)) { const { resolve, reject } = p.get(m.id); p.delete(m.id); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result); }
  });
  const ready = new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j); });
  return { ready, send: (m, params) => new Promise((res, rej) => { const i = ++id; p.set(i, { resolve: res, reject: rej }); ws.send(JSON.stringify({ id: i, method: m, params: params || {} })); }) };
}
const MD = [
  '# 校园二手交易小程序 · 方案',
  '',
  '## 一、做什么',
  '',
  '只做**三十份**，卖完就收。用学生证代替注册，扫码就能发东西。',
  '',
  '- 只收毕业季的教材和代步工具，别的先不碰',
  '- 每条最多挂 3 张图，多了没人看完',
  '- 成交后 48 小时自动下架，避免僵尸链接',
  '',
  '## 二、怎么推',
  '',
  '1. 先在两个宿舍楼试，只发二维码不投广告',
  '2. 看七天复购率，低于两成就不扩',
  '3. 复购起来了再加院系',
  '',
  '```js',
  'const price = 20;',
  'console.log("起价", price);',
  '```',
  '',
  '> 先窄，再深，最后才谈大。',
  '',
  '---',
  '',
  '最后一句话：别急着做全，先把一件事做透。'
].join('\n');

(async () => {
  try { fs.rmSync(OUT, { recursive: true, force: true }); } catch (e) {}
  fs.mkdirSync(OUT, { recursive: true });
  procs.push(spawn(process.execPath, [APP + '/server.js'], { env: { ...process.env, PO_PORT: String(PORT), PO_SELFCHECK: '0' }, stdio: 'ignore' }));
  await sleep(1400);
  const PROFILE = TMP + '/prof-fmt';
  try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch (e) {}
  if (!EDGE) throw new Error('找不到 Edge，请安装 Edge 或通过 PO_EDGE 指定 msedge.exe');
  procs.push(spawn(EDGE, ['--headless=new', `--remote-debugging-port=${DP}`, `--user-data-dir=${PROFILE}`, '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' }));
  await sleep(3000);
  const tl = await (await fetch(`http://127.0.0.1:${DP}/json/list`)).json();
  const c = cdp(tl.find((t) => t.type === 'page').webSocketDebuggerUrl); await c.ready;
  await c.send('Page.enable'); await c.send('Runtime.enable');
  await c.send('Page.navigate', { url: BASE + '/' });
  await sleep(1600);
  const ev = async (x) => {
    const r = await c.send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400));
    return r.result.value;
  };
  const b64 = async (expr) => ev(`(async function(){
    var b = await (${expr}).arrayBuffer();
    var u = new Uint8Array(b), s = '', CH = 0x8000;
    for (var i = 0; i < u.length; i += CH) s += String.fromCharCode.apply(null, u.subarray(i, i + CH));
    return btoa(s);
  })()`);

  const blocks = await ev(`EXPORT.parseBlocks(${JSON.stringify(MD)}).map(function(b){return b.type})`);
  console.log('块序列:', blocks.join(' '));
  ok('标题被认出来了', blocks.filter((x) => /^h[123]$/.test(x)).length === 3, blocks.join(','));
  ok('列表被认出来了', blocks.filter((x) => x === 'li').length === 6);
  ok('代码块是一整块', blocks.filter((x) => x === 'code').length === 1);
  ok('引用和分隔线也在', blocks.indexOf('quote') >= 0 && blocks.indexOf('hr') >= 0);

  const docx = Buffer.from(await b64(`EXPORT.docxBlob(${JSON.stringify(MD)})`), 'base64');
  fs.writeFileSync(OUT + '/fmt.docx', docx);
  ok('docx 有粗体', docx.toString('utf8').indexOf('<w:b/>') >= 0);
  ok('docx 代码用等宽字体', docx.toString('utf8').indexOf('Consolas') >= 0);
  ok('docx 大小', docx.length > 2000, String(docx.length));

  const pdf = Buffer.from(await b64(`EXPORT.pdfBlob(${JSON.stringify(MD)})`), 'base64');
  fs.writeFileSync(OUT + '/fmt.pdf', pdf);
  const ps = pdf.toString('latin1');
  const pages = (ps.match(/\/Type \/Page[^s]/g) || []).length;
  console.log('PDF 页数:', pages, '大小:', pdf.length);
  ok('pdf 出了页', pages >= 1);

  // 抽出每页 JPEG，方便肉眼看
  const bufs = [];
  let at = 0;
  while (true) {
    const i = pdf.indexOf('/DCTDecode', at);
    if (i < 0) break;
    const s = pdf.indexOf('stream\n', i) + 7;
    const e = pdf.indexOf('\nendstream', s);
    bufs.push(pdf.slice(s, e));
    at = e;
  }
  bufs.forEach((b, i) => fs.writeFileSync(OUT + '/fmt-p' + (i + 1) + '.jpg', b));
  console.log('抽出图片:', bufs.length);
  procs.forEach((p) => { try { p.kill(); } catch (e) {} });
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('崩了:', e.message); procs.forEach((p) => { try { p.kill(); } catch (x) {} }); process.exit(1); });

