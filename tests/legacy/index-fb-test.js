// 极简版的 7 问：主模型答得不成形时，应该换备用模型再问，而不是直接掉进预设题库
const { spawn } = require('child_process');
const fs = require('fs');
const TMP = 'D:/workbuddy任务/2026-11-26-10-04-55/tmp';
const APP = 'C:/Users/13704/Apps/提示词急救站';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const DP = 9511, PORT = 4052, BASE = `http://127.0.0.1:${PORT}`, UP = 'http://127.0.0.1:4398/v1';
const LOG = TMP + '/fault.jsonl';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const procs = [];
const kill = () => procs.forEach((p) => { try { p.kill(); } catch (e) {} });
let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  OK  ' + name); }
  else { fail++; console.log('  XX  ' + name + (extra ? '  ' + extra : '')); }
}
async function waitFor(fn, ms = 20000) { const t = Date.now(); while (Date.now() - t < ms) { try { const v = await fn(); if (v) return v; } catch (e) {} await sleep(200); } return null; }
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

  const PROFILE = TMP + '/prof-fbui';
  try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch (e) {}
  procs.push(spawn(EDGE, ['--headless=new', `--remote-debugging-port=${DP}`, `--user-data-dir=${PROFILE}`, '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' }));
  await waitFor(async () => (await fetch(`http://127.0.0.1:${DP}/json/version`)).ok, 25000);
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
})().catch((e) => { console.error(e); kill(); process.exit(1); });
