// 极简版的 7 问：主模型答得不成形时，应该换备用模型再问，而不是直接掉进预设题库
const fs = require('fs');
const { ROOT, WORK, sleep, waitFor, waitHttp, launch, noteProc, startServer, startFake, startEdge, errText } = require('../lib/env');
const TMP = WORK;   // 老变量名留着，下面派生的路径一处不用改
const APP = ROOT;
const DP = 9511, PORT = 4052, BASE = `http://127.0.0.1:${PORT}`, UP = 'http://127.0.0.1:4398/v1';
const LOG = TMP + '/fault.jsonl';
const procs = [];
const kill = () => procs.forEach((p) => { try { p.kill(); } catch (e) {} });
let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  OK  ' + name); }
  else { fail++; console.log('  XX  ' + name + (extra ? '  ' + extra : '')); }
}
function cdp(u) {
  const ws = new WebSocket(u); let id = 0; const p = new Map();
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && p.has(m.id)) { const { resolve, reject } = p.get(m.id); p.delete(m.id); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result); } });
  const ready = new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j); });
  return { ready, send: (m, params) => new Promise((res, rej) => { const i = ++id; p.set(i, { resolve: res, reject: rej }); ws.send(JSON.stringify({ id: i, method: m, params: params || {} })); }) };
}
const hits = () => fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));

(async () => {
  await startFake(procs, __dirname + '/fake-fault.js', 4398);
  await startServer(procs, PORT);

  const PROFILE = TMP + '/prof-fbui';
  await startEdge(procs, DP, PROFILE, ['--hide-scrollbars', 'about:blank']);
  const tl = await (await fetch(`http://127.0.0.1:${DP}/json/list`)).json();
  const c = cdp(tl.find((t) => t.type === 'page').webSocketDebuggerUrl); await c.ready;
  await c.send('Page.enable'); await c.send('Runtime.enable');
  await c.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false });

  const ev = async (expr) => {
    const r = await c.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 300));
    return r.result.value;
  };

  await c.send('Page.navigate', { url: BASE + '/' });
  await sleep(1500);

  await ev(`localStorage.setItem('po:simple:model', JSON.stringify({
    baseURL: '${UP}', apiKey: 'k', model: 'm-garbage',
    alts: ['m-json'], provider: 'custom', label: '测试'
  }))`);
  await c.send('Page.reload');
  await sleep(1800);

  const errs = [];
  await c.send('Log.enable').catch(() => {});
  ok('页面读到了备用模型', await ev(`(function(){
    var m = JSON.parse(localStorage.getItem('po:simple:model') || '{}');
    return Array.isArray(m.alts) && m.alts[0] === 'm-json';
  })()`));
  ok('备用模型输入框能回填', await ev(`document.getElementById('alt') ? true : false`));

  fs.writeFileSync(LOG, '', 'utf8');

  // 填草稿 → 点「开始优化」
  await ev(`(function(){
    var d = document.getElementById('draft');
    d.value = '帮我写个周报，写清楚这周做了啥';
    d.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('go').click();
    return true;
  })()`);

  const got = await waitFor(async () => await ev(`document.body.innerText.indexOf('给谁看') >= 0`), 12000);
  const h = hits();
  const models = h.map((x) => x.model).join(',');

  ok('拒答的主模型被换掉，问出了模型自己的问题', !!got);
  ok('请求顺序是 主模型 → 备用模型', /m-garbage,m-json/.test(models), models);
  ok('没有直接掉进预设题库（说明换家救回来了）',
    !(await ev(`document.body.innerText.indexOf('这个提示词最后要给谁看') < 0`)));

  console.log(`\n结果：${pass} 通过，${fail} 失败`);
  kill();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(errText(e)); kill(); process.exit(1); });
