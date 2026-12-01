const fs = require('fs');
const { ROOT, WORK, sleep, waitFor, waitHttp, launch, noteProc, startServer, startFake, startEdge, errText } = require('../lib/env');
const http = require('http');
const TMP = WORK, APP = ROOT;
const DP = 9531, PORT = 4071, UPPORT = 4401;
const BASE = `http://127.0.0.1:${PORT}`, UP = `http://127.0.0.1:${UPPORT}/v1`;
const SHOT = TMP + '/ui-stage.png';
const procs = [];
const kill = () => procs.forEach((p) => { try { p.kill(); } catch (e) {} });
let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  OK  ' + name); }
  else { fail++; console.log('  XX  ' + name + (extra ? '  ' + extra : '')); }
}
const cdp = require('../lib/cdp');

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
      setTimeout(() => res.end('data: [DONE]\n\n'), 700);
    });
  });
  srv.listen(UPPORT, '127.0.0.1');
  procs.push({ kill: () => srv.close() });
}

(async () => {
  fakeUpstream();
  await waitHttp('http://127.0.0.1:4401/', { any: true, label: '假上游 4401' });
  await startServer(procs, PORT);
  const pageUrl = await startEdge(procs, DP, TMP + '/prof-stage', ['--hide-scrollbars', BASE + '/api/health']);
  const c = cdp(pageUrl); await c.ready;
  await c.send('Page.enable'); await c.send('Runtime.enable');
  await c.send('Emulation.setDeviceMetricsOverride', { width: 1180, height: 1500, deviceScaleFactor: 1, mobile: false });
  await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  const ev = async (expr) => {
    const r = await c.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400));
    return r.result.value;
  };

  const model = JSON.stringify({ baseURL: UP, apiKey: 'k', model: 'M-A', provider: 'custom', label: '测试' });
  const players = JSON.stringify(['M-A', 'M-B', 'M-C'].map(model => ({
    model, provider: 'inherit', apiKey: '', baseURL: ''
  })));
  const script = await c.send('Page.addScriptToEvaluateOnNewDocument', { source:
    "if (!localStorage.getItem('po:simple:model')) {" +
      "localStorage.setItem('po:simple:model', " + JSON.stringify(model) + ");" +
      "localStorage.setItem('po:arena:players', " + JSON.stringify(players) + ");}"
  });
  await c.send('Page.navigate', { url: BASE + '/arena' });
  if (!await waitFor(() => ev("!!document.querySelector('#stagePick button')"), 12000)) {
    throw new Error('竞技台未就绪');
  }
  await c.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: script.identifier });

  console.log('环节标签');
  ok('五个环节都画出来了', await ev(`document.querySelectorAll('#stagePick button').length === 5`));
  ok('默认是写成品', await ev(`document.querySelector('#stagePick button[data-st="draft"]').getAttribute('aria-pressed') === 'true'`));
  ok('分工卡还没数据时是空的', await ev(`document.getElementById('stageWrap').hidden === true`));

  const HIST = `JSON.parse(localStorage.getItem('po:arena:history')||'[]')`;
  async function round(stageKey, winIdx) {
    const previousId = await ev(`${HIST}[0]?.id`);
    await ev(`document.querySelector('#stagePick button[data-st="${stageKey}"]').click()`);
    const judgingLocked = await ev(`(function(){ var d=document.getElementById('idea'); d.value='做一个校园二手交易的小程序';
      d.dispatchEvent(new Event('input',{bubbles:true})); document.getElementById('run').click();
      return Array.from(document.querySelectorAll('[data-win],#tieBtn,#noneBtn')).every(b => b.disabled); })()`);
    if (!judgingLocked) throw new Error(stageKey + ' 启动后仍能提前判胜');
    const doneAll = await waitFor(async () => await ev(
      `document.querySelectorAll('#lanes .lane').length === 3 &&
       !document.getElementById('run').disabled &&
       Array.from(document.querySelectorAll('#lanes [data-stat]')).every(s => s.textContent === '完成')`), 30000);
    if (!doneAll) throw new Error(stageKey + ' 三栏未全部完成：' + await ev(`Array.from(document.querySelectorAll('#lanes [data-stat], #lanes [data-meta]'), s => s.textContent).join(' ')`));
    await ev(`document.querySelectorAll('#lanes [data-win]')[${winIdx}].click()`);
    const recorded = await ev(`(()=>{const h=${HIST}[0];return h && h.id !== ${JSON.stringify(previousId)} &&
      h.stage === ${JSON.stringify(stageKey)} && h.winner === ${winIdx} && h.entries.length === 3 && h.entries.every(e => e.text.trim());})()`);
    if (!recorded) throw new Error(stageKey + ' 判胜后未保存完整的新一轮记录');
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
  if (!await waitFor(() => ev("document.querySelectorAll('#stageTable td.solid').length === 2"), 12000)) {
    throw new Error('重载后旧记录未出现在环节表');
  }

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
