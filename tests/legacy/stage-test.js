// 分工卡：环节 × 模型 的覆盖实验。3 场能填几格？有几格够下结论？
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const TMP = 'D:/workbuddy任务/2026-11-26-10-04-55/tmp';
const APP = 'C:/Users/13704/Apps/提示词急救站';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const DP = 9531, PORT = 4071, UPPORT = 4401;
const BASE = `http://127.0.0.1:${PORT}`, UP = `http://127.0.0.1:${UPPORT}/v1`;
const SHOT = TMP + '/ui-stage.png';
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

// 每家回不一样的字，免得三栏看不出谁是谁
function fakeUpstream() {
  const srv = http.createServer((req, res) => {
    if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' }); return res.end(); }
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      let model = 'unknown';
      try { model = JSON.parse(body).model || model; } catch (e) {}
      const text = `${model} 交的成品：先把三十份做出来，卖完就收，用学生证代替注册。`;
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Access-Control-Allow-Origin': '*' });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`);
      res.end('data: [DONE]\n\n');
    });
  });
  srv.listen(UPPORT, '127.0.0.1');
  procs.push({ kill: () => srv.close() });
}

(async () => {
  fakeUpstream();
  procs.push(spawn(process.execPath, [APP + '/server.js'], { env: { ...process.env, PO_PORT: String(PORT), PO_SELFCHECK: '0' }, stdio: 'ignore' }));
  await waitFor(async () => (await fetch(BASE + '/api/health')).ok, 15000);

  const PROFILE = TMP + '/prof-stage';
  try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch (e) {}
  procs.push(spawn(EDGE, ['--headless=new', `--remote-debugging-port=${DP}`, `--user-data-dir=${PROFILE}`, '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' }));
  await waitFor(async () => (await fetch(`http://127.0.0.1:${DP}/json/version`)).ok, 25000);
  const tl = await (await fetch(`http://127.0.0.1:${DP}/json/list`)).json();
  const c = cdp(tl.find((t) => t.type === 'page').webSocketDebuggerUrl); await c.ready;
  await c.send('Page.enable'); await c.send('Runtime.enable');
  await c.send('Emulation.setDeviceMetricsOverride', { width: 1180, height: 1500, deviceScaleFactor: 1, mobile: false });
  await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  const ev = async (expr) => {
    const r = await c.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400));
    return r.result.value;
  };

  await c.send('Page.navigate', { url: BASE + '/arena' });
  await sleep(1600);
  await ev(`localStorage.setItem('po:simple:model', JSON.stringify({
    baseURL: '${UP}', apiKey: 'k', model: 'M-A', provider: 'custom', label: '测试'
  }))`);
  await ev(`localStorage.setItem('po:arena:players', JSON.stringify(
    ['M-A','M-B','M-C'].map((m) => ({ model: m, provider: 'inherit', apiKey: '', baseURL: '' }))
  ))`);
  await c.send('Page.reload');
  await sleep(1800);

  console.log('环节标签');
  ok('五个环节都画出来了', await ev(`document.querySelectorAll('#stagePick button').length === 5`));
  ok('默认是写成品', await ev(`document.querySelector('#stagePick button[data-st="draft"]').getAttribute('aria-pressed') === 'true'`));
  ok('分工卡还没数据时是空的', await ev(`document.getElementById('stageWrap').hidden === true`));

  const HIST = `JSON.parse(localStorage.getItem('po:arena:history')||'[]')`;
  async function round(stageKey, winIdx) {
    await ev(`document.querySelector('#stagePick button[data-st="${stageKey}"]').click()`);
    await ev(`(function(){ var d=document.getElementById('idea'); d.value='做一个校园二手交易的小程序';
      d.dispatchEvent(new Event('input',{bubbles:true})); document.getElementById('run').click(); return true; })()`);
    const doneAll = await waitFor(async () => await ev(
      `document.querySelectorAll('#lanes .lane').length === 3 &&
       Array.from(document.querySelectorAll('#lanes textarea')).every((t) => t.value.trim().length > 5)`), 30000);
    if (!doneAll) { ok(stageKey + ' 这轮三栏都出了结果', false); return false; }
    await ev(`document.querySelectorAll('#lanes [data-win]')[${winIdx}].click()`);
    await sleep(400);
    return true;
  }

  console.log('三场：写成品、写成品、问需求');
  ok('第 1 场跑完并判 A 胜', await round('draft', 0));
  ok('第 2 场跑完并判 B 胜', await round('draft', 1));
  ok('第 3 场跑完并判 A 胜', await round('ask', 0));

  const stages = await ev(`${HIST}.map((h) => h.stage)`);
  // hist 是最新在前（unshift），所以顺序是 问需求、写成品、写成品
  ok('三场各自带上了环节标签', JSON.stringify(stages) === JSON.stringify(['ask', 'draft', 'draft']), JSON.stringify(stages));

  const grid = await ev(`(function(){
    var t = document.getElementById('stageTable');
    return { rows: t.querySelectorAll('tbody tr').length,
             cols: t.querySelectorAll('thead th').length - 1,
             filled: t.querySelectorAll('td:not(.empty)').length,
             solid: t.querySelectorAll('td.solid').length,
             hint: document.getElementById('stageHint').textContent };
  })()`);
  console.log('   ', JSON.stringify(grid));
  ok('表是 5 步 × 3 个模型', grid.rows === 5 && grid.cols === 3);
  ok('3 场填出 6 格', grid.filled === 6, '实际 ' + grid.filled);
  ok('没有一格够 3 场', grid.solid === 0);
  ok('明写「6 格」和「0 格」', /6/.test(grid.hint) && /0/.test(grid.hint));
  ok('不硬给建议', grid.hint.indexOf('说了不算') >= 0);
  ok('表里没有改写那行的数据', await ev(
    `Array.from(document.querySelectorAll('#stageTable tbody tr')).pop().querySelectorAll('td.empty').length === 3`));

  console.log('老记录没有环节字段');
  const keys = await ev(`${HIST}[0].entries.map((e) => e.key)`);
  await c.send('Page.addScriptToEvaluateOnNewDocument', { source: `(function(){
    if (localStorage.getItem('po:arena:legacySeeded')) return;
    var h = JSON.parse(localStorage.getItem('po:arena:history') || '[]');
    if (!h.length) return;
    var k = ${JSON.stringify(keys)};
    function E(key, model, text) { return { key: key, model: model, prov: 'custom', text: text, ms: 10, chars: text.length, score: { fit: 0, useful: 0, expr: 0 } }; }
    h.push({ id: 'legacy-1', ts: Date.now() - 1000, mode: 'do', use: 'text', idea: '没标环节的老记录', extra: '',
      winner: 0, entries: [E(k[0], 'M-A', '老的那版'), E(k[1], 'M-B', '另一版')] });
    localStorage.setItem('po:arena:history', JSON.stringify(h));
    localStorage.setItem('po:arena:legacySeeded', '1');
  })()` });
  await c.send('Page.reload');
  await sleep(1800);

  const after = await ev(`(function(){
    var t = document.getElementById('stageTable');
    return { filled: t.querySelectorAll('td:not(.empty)').length,
             solid: t.querySelectorAll('td.solid').length,
             first: t.querySelectorAll('tbody tr')[2].querySelector('td').textContent,
             hint: document.getElementById('stageHint').textContent };
  })()`);
  console.log('   ', JSON.stringify(after));
  ok('老记录算进写成品，没添新格', after.filled === 6, '实际 ' + after.filled);
  ok('A 在写成品攒到 3 场，变成可下结论', after.solid === 2, '实际 ' + after.solid);
  ok('这一格写 2 胜 1 负', after.first.indexOf('2') === 0, after.first);
  ok('结论出来了：写成品用 M-A', after.hint.indexOf('写成品') >= 0 && after.hint.indexOf('M-A') >= 0, after.hint.slice(0, 160));

  const shot = await c.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
  fs.writeFileSync(SHOT, Buffer.from(shot.data, 'base64'));
  console.log('\n' + pass + ' 过 / ' + fail + ' 挂   截图 ' + SHOT);
  kill();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); kill(); process.exit(1); });
