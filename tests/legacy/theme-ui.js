// 切换器交互验收：点开 → 选主题 → 跨页保持
const { spawn } = require('child_process');
const fs = require('fs');
const TMP = 'D:/workbuddy任务/2026-11-26-10-04-55/tmp';
const OUT = TMP + '/ui';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const DP = 9503, BASE = 'http://127.0.0.1:4050';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const procs = [];
const kill = () => procs.forEach((p) => { try { p.kill(); } catch (e) {} });
let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  ' + extra : '')); }
}
async function waitFor(fn, ms = 20000) { const t = Date.now(); while (Date.now() - t < ms) { try { const v = await fn(); if (v) return v; } catch (e) {} await sleep(200); } return null; }
function cdp(u) {
  const ws = new WebSocket(u); let id = 0; const p = new Map();
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && p.has(m.id)) { const { resolve, reject } = p.get(m.id); p.delete(m.id); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result); } });
  const ready = new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j); });
  return { ready, send: (m, params) => new Promise((res, rej) => { const i = ++id; p.set(i, { resolve: res, reject: rej }); ws.send(JSON.stringify({ id: i, method: m, params: params || {} })); }) };
}
(async () => {
  const PROFILE = TMP + '/prof-thui';
  try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch (e) {}
  procs.push(spawn(EDGE, ['--headless=new', `--remote-debugging-port=${DP}`, `--user-data-dir=${PROFILE}`, '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' }));
  await waitFor(async () => (await fetch(`http://127.0.0.1:${DP}/json/version`)).ok, 25000);
  const tl = await (await fetch(`http://127.0.0.1:${DP}/json/list`)).json();
  const c = cdp(tl.find((t) => t.type === 'page').webSocketDebuggerUrl); await c.ready;
  await c.send('Page.enable'); await c.send('Runtime.enable');
  await c.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });

  const ev = async (expr) => (await c.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result.value;
  const shot = async (name) => {
    const s = await c.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(`${OUT}/${name}.png`, Buffer.from(s.data, 'base64'));
  };

  await c.send('Page.navigate', { url: BASE + '/' });
  await sleep(2200);

  console.log('顶栏按钮');
  ok('切换按钮已挂到顶栏', await ev(`!!document.querySelector('.bar-in #themeBtn')`));
  ok('按钮在 bar 内且是最后一个', await ev(`document.querySelector('.bar-in').lastElementChild.id === 'themeBtn'`)
    || await ev(`document.querySelector('.bar-in').lastElementChild.querySelector('#themeBtn') !== null`));
  ok('默认主题是纸感', await ev(`document.documentElement.getAttribute('data-theme')`) === 'paper');
  ok('默认明暗跟随系统（light）', await ev(`document.documentElement.getAttribute('data-scheme')`) === 'light');

  console.log('点开面板');
  await ev(`document.querySelector('#themeBtn').click()`);
  await sleep(400);
  ok('面板展开', await ev(`!document.querySelector('#themePop').hidden`));
  ok('aria-expanded 变 true', await ev(`document.querySelector('#themeBtn').getAttribute('aria-expanded')`) === 'true');
  ok('面板里有 5 套配色', await ev(`document.querySelectorAll('#themePop .thitem').length`) === 5);
  ok('当前项被标记', await ev(`document.querySelector('#themePop [aria-checked="true"]').getAttribute('data-th')`) === 'paper');
  await shot('theme-pop');

  console.log('选糖果');
  await ev(`document.querySelector('#themePop [data-th="candy"]').click()`);
  await sleep(700);
  ok('data-theme 切到 candy', await ev(`document.documentElement.getAttribute('data-theme')`) === 'candy');
  ok('面板自动收起', await ev(`document.querySelector('#themePop').hidden`) === true);
  ok('写进 localStorage', await ev(`localStorage.getItem('po:theme')`) === 'candy');
  ok('卡片圆角真的变大了', await ev(`parseFloat(getComputedStyle(document.querySelector('.scene')).borderRadius) >= 12`));
  ok('主按钮变成胶囊', await ev(`parseFloat(getComputedStyle(document.querySelector('.primary')).borderRadius) >= 100`));
  await shot('theme-candy-applied');

  console.log('跨页保持一致');
  await c.send('Page.navigate', { url: BASE + '/brainstorm' });
  await sleep(2400);
  ok('脑洞页也是糖果', await ev(`document.documentElement.getAttribute('data-theme')`) === 'candy');
  await c.send('Page.navigate', { url: BASE + '/arena' });
  await sleep(2400);
  ok('竞技台也是糖果', await ev(`document.documentElement.getAttribute('data-theme')`) === 'candy');
  ok('竞技台模式卡没被做成怪胶囊', await ev(`parseFloat(getComputedStyle(document.querySelector('.modes button[data-m]')).borderRadius) < 20`));
  await shot('theme-arena-candy');

  console.log('墨夜强制深色');
  await ev(`window.POTheme.set('mocha')`);
  await sleep(500);
  ok('墨夜下发 dark', await ev(`document.documentElement.getAttribute('data-scheme')`) === 'dark');
  ok('底色确实变深', await ev(`(function(){var c=getComputedStyle(document.body).backgroundColor.match(/\\d+/g);return (+c[0]+ +c[1]+ +c[2])/3 < 60})()`));

  console.log('切回纸感');
  await ev(`window.POTheme.set('paper')`);
  await sleep(500);
  ok('回到纸感', await ev(`document.documentElement.getAttribute('data-theme')`) === 'paper');
  ok('跟随系统 → 又变回 light', await ev(`document.documentElement.getAttribute('data-scheme')`) === 'light');
  ok('卡片圆角回到 7px', await ev(`parseFloat(getComputedStyle(document.querySelector('.lane')).borderRadius) <= 12`));

  console.log('');
  console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  kill(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FAIL', e.message); kill(); process.exit(1); });
