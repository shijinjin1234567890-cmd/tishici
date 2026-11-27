// 就地出成品：提示词生成完 → 一键跑出成品 → 渲染 / 复制 / 再写一版 / 换场景改口吻
const { spawn } = require('child_process');
const fs = require('fs');
const TMP = 'D:/workbuddy任务/2026-11-26-10-04-55/tmp';
const APP = 'C:/Users/13704/Apps/提示词急救站';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const DP = 9513, PORT = 4054, BASE = `http://127.0.0.1:${PORT}`, UP = 'http://127.0.0.1:4398/v1';
const LOG = TMP + '/fault.jsonl';
const SHOT = TMP + '/ui-make.png';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const procs = [];
const kill = () => procs.forEach((p) => { try { p.kill(); } catch (e) {} });
let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  OK  ' + name); }
  else { fail++; console.log('  XX  ' + name + (extra ? '  ' + extra : '')); }
}
async function waitFor(fn, ms = 20000) { const t = Date.now(); while (Date.now() - t < ms) { try { const v = await fn(); if (v) return v; } catch (e) {} await sleep(150); } return null; }
function cdp(u) {
  const ws = new WebSocket(u); let id = 0; const p = new Map();
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && p.has(m.id)) { const { resolve, reject } = p.get(m.id); p.delete(m.id); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result); } });
  const ready = new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j); });
  return { ready, send: (m, params) => new Promise((res, rej) => { const i = ++id; p.set(i, { resolve: res, reject: rej }); ws.send(JSON.stringify({ id: i, method: m, params: params || {} })); }) };
}
const hits = () => fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));

(async () => {
  procs.push(spawn('node', [TMP + '/fake-fault.js'], { stdio: 'ignore' }));
  procs.push(spawn(process.execPath, [APP + '/server.js'], { env: { ...process.env, PO_PORT: String(PORT), PO_SELFCHECK: '0' }, stdio: 'ignore' }));
  await waitFor(async () => (await fetch(BASE + '/api/health')).ok, 15000);

  const PROFILE = TMP + '/prof-make';
  try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch (e) {}
  procs.push(spawn(EDGE, ['--headless=new', `--remote-debugging-port=${DP}`, `--user-data-dir=${PROFILE}`, '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' }));
  await waitFor(async () => (await fetch(`http://127.0.0.1:${DP}/json/version`)).ok, 25000);
  const tl = await (await fetch(`http://127.0.0.1:${DP}/json/list`)).json();
  const c = cdp(tl.find((t) => t.type === 'page').webSocketDebuggerUrl); await c.ready;
  await c.send('Page.enable'); await c.send('Runtime.enable');
  await c.send('Emulation.setDeviceMetricsOverride', { width: 1180, height: 1420, deviceScaleFactor: 1, mobile: false });
  await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });

  const ev = async (expr) => {
    const r = await c.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400));
    return r.result.value;
  };

  await c.send('Page.navigate', { url: BASE + '/' });
  await sleep(1600);
  await ev(`localStorage.setItem('po:simple:model', JSON.stringify({
    baseURL: '${UP}', apiKey: 'k', model: 'm-good', provider: 'custom', label: '测试'
  }))`);
  await c.send('Page.reload');
  await sleep(1800);

  // 借页面自己的 hook 跳过 7 问，直接生成提示词
  const seed = '帮我定一个课程论文选题，写校园二手交易';
  await ev(`(function(){
    window.__seedInText = ${JSON.stringify(seed)};
    var d = document.getElementById('draft');
    d.value = ${JSON.stringify(seed)};
    d.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('go').click();
    return true;
  })()`);

  const promptReady = await waitFor(async () => await ev(`(document.getElementById('out')||{}).textContent && document.getElementById('out').textContent.indexOf('<<<') < 0 && document.getElementById('out').textContent.trim().length > 10`), 15000);
  ok('提示词生成好了', !!promptReady);

  console.log('按钮与口吻');
  ok('主按钮是「直接写出来」', (await ev(`(document.getElementById('makeBtn')||{}).textContent||''`)).indexOf('直接写出来') >= 0);
  ok('复制提示词降为次要按钮', await ev(`document.getElementById('copyBtn').className.indexOf('ghost') >= 0`));
  ok('成品区默认藏着', await ev(`document.getElementById('makeWrap').hidden === true`));

  console.log('点「直接写出来」');
  fs.writeFileSync(LOG, '', 'utf8');
  await ev(`document.getElementById('makeBtn').click()`);
  const bodyOk = await waitFor(async () => await ev(`(document.getElementById('mkBody')||{}).textContent.indexOf('校园二手交易平台') >= 0`), 15000);
  ok('成品出来了', !!bodyOk);
  ok('成品区已展开', await ev(`document.getElementById('makeWrap').hidden === false`));

  console.log('渲染');
  ok('标题渲染成了 h3/h4', await ev(`document.querySelectorAll('#mkBody h3, #mkBody h4').length >= 2`), await ev(`document.querySelectorAll('#mkBody h3,#mkBody h4').length + ''`));
  ok('列表渲染成了 .li', await ev(`document.querySelectorAll('#mkBody .li').length >= 2`));
  ok('代码块进了 pre', await ev(`document.querySelectorAll('#mkBody pre code').length >= 1`));
  ok('没有裸露的代码围栏或井号', await ev(
    "(function(){var t=document.getElementById('mkBody').textContent;" +
    "return t.indexOf(String.fromCharCode(96,96,96))<0 && t.indexOf('## ')<0;})()"));
  ok('字数统计出来了', /写好了 · \d+ 字/.test(await ev(`document.getElementById('mkStat').textContent`)), await ev(`document.getElementById('mkStat').textContent`));

  const mk1 = hits().filter((x) => x.kind === 'make').length;
  ok('成品请求只发了 1 次', mk1 === 1, String(mk1));

  console.log('再写一版');
  fs.writeFileSync(LOG, '', 'utf8');
  await ev(`document.getElementById('mkAgain').click()`);
  await sleep(2200);
  const mk2 = hits().filter((x) => x.kind === 'make').length;
  ok('又发了一次', mk2 === 1, String(mk2));
  ok('成品还在', (await ev(`document.getElementById('mkBody').textContent`)).indexOf('校园二手交易平台') >= 0);

  const shot = await c.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(SHOT, Buffer.from(shot.data, 'base64'));

  console.log('成品的就地微调');
  ok('成品下面有 4 个微调 chip', await ev(`document.querySelectorAll('#makeWrap [data-mk]').length === 4`));
  fs.writeFileSync(LOG, '', 'utf8');
  await ev(`document.querySelector('#makeWrap [data-mk]').click()`);
  await sleep(120);
  ok('点微调不会误触「说说哪里不满意」',
    (await ev(`(document.getElementById('toast')||{}).textContent||''`)).indexOf('不满意') < 0,
    await ev(`(document.getElementById('toast')||{}).textContent||''`));
  await sleep(2000);
  const tuned = hits().filter((x) => x.kind === 'make');
  ok('点了就要重写一次', tuned.length === 1, String(tuned.length));
  ok('把「太长」这个要求带给了模型', /压缩到一半/.test((tuned[0] || {}).tail || ''), (tuned[0] || {}).tail);

  const shot2 = await c.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(SHOT.replace('.png', '-tune.png'), Buffer.from(shot2.data, 'base64'));

  console.log('换到「写作业 / 论文」场景');
  await ev(`document.getElementById('go').scrollIntoView(); document.querySelector('.scene[data-id="write"]').click()`);
  await sleep(300);
  await ev(`(function(){
    var d = document.getElementById('draft');
    d.value = ${JSON.stringify(seed)};
    d.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('go').click();
  })()`);
  await waitFor(async () => await ev(`!!document.getElementById('makeBtn')`), 10000);
  const label = await ev(`(document.getElementById('makeBtn')||{}).textContent||''`);
  ok('论文场景不许直接代写，按钮变成「先出提纲」', label.indexOf('先出提纲') >= 0, label);
  ok('生成新提示词后旧成品被清掉', await ev(`document.getElementById('makeWrap').hidden === true`));

  console.log(`\n结果：${pass} 通过，${fail} 失败`);
  console.log('截图：' + SHOT);
  kill();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); kill(); process.exit(1); });
