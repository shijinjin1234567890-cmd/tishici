const { spawn } = require('child_process');
const fs = require('fs');
const APP = 'C:/Users/13704/Apps/提示词急救站', TMP = 'D:/workbuddy任务/2026-11-26-10-04-55/tmp';
const PORT = 4062, DP = 9462, UP = 4399;
const PROFILE = TMP + '/prof-t7';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const procs = [];
const kill = () => procs.forEach((p) => { try { p.kill(); } catch (e) {} });
async function waitFor(fn, ms = 20000, gap = 200) { const t = Date.now(); while (Date.now() - t < ms) { try { const v = await fn(); if (v) return v; } catch (e) {} await sleep(gap); } return null; }
function cdp(u) {
  const ws = new WebSocket(u); let id = 0; const p = new Map(); const subs = [];
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && p.has(m.id)) { const { resolve, reject } = p.get(m.id); p.delete(m.id); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result); } else if (m.method) subs.forEach((s) => s(m)); });
  const ready = new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j); });
  return { ready, on: (s) => subs.push(s), send: (method, params) => new Promise((res, rej) => { const i = ++id; p.set(i, { resolve: res, reject: rej }); ws.send(JSON.stringify({ id: i, method, params: params || {} })); }), close: () => ws.close() };
}
(async () => {
  const errs = [];
  procs.push(spawn(process.execPath, [TMP + '/fake-up.js'], { stdio: 'ignore' }));
  await waitFor(async () => (await fetch(`http://127.0.0.1:${UP}/v1/models`)).ok, 10000);
  procs.push(spawn(process.execPath, ['-e', `require(${JSON.stringify(APP + '/server.js')}).start(${PORT})`], { cwd: APP, stdio: 'ignore' }));
  await waitFor(async () => (await fetch(`${BASE}/brainstorm`)).ok, 15000);
  try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch (e) {}
  procs.push(spawn(EDGE, ['--headless=new', `--remote-debugging-port=${DP}`, `--user-data-dir=${PROFILE}`, '--no-first-run', '--disable-extensions', `${BASE}/brainstorm`], { stdio: 'ignore' }));
  await waitFor(async () => (await fetch(`http://127.0.0.1:${DP}/json/version`)).ok, 25000);
  const tl = await (await fetch(`http://127.0.0.1:${DP}/json/list`)).json();
  const pg = tl.find((t) => t.type === 'page' && /127\.0\.0\.1/.test(t.url));
  const c = cdp(pg.webSocketDebuggerUrl); await c.ready;
  await c.send('Runtime.enable');
  c.on((m) => { if (m.method === 'Runtime.exceptionThrown') { const d = m.params.exceptionDetails; errs.push('EXC ' + d.text + ' ' + ((d.exception && d.exception.description) || '').slice(0, 140)); } });
  const ev = async (x) => { const r = await c.send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) errs.push('eval ' + JSON.stringify(r.exceptionDetails).slice(0, 160)); return r.result.value; };

  await waitFor(async () => await ev('!!document.querySelector("#seed")'), 12000);
  await ev(`localStorage.setItem('po:simple:model', JSON.stringify({baseURL:'http://127.0.0.1:${UP}/v1',apiKey:'sk-test',model:'fake-1',label:'假上游',provider:'custom'}))`);
  await c.send('Page.navigate', { url: `${BASE}/brainstorm` });
  await waitFor(async () => await ev('!!document.querySelector("#seed")'), 15000);
  await sleep(700);
  await ev(`(()=>{window.confirm=()=>true;document.querySelector('#seed').value='想做一个有关复仇者联盟的游戏';document.querySelector('#go').click();return 1})()`);
  await waitFor(async () => await ev('!!document.querySelector("#lever")'), 25000);
  await sleep(1800);

  const out = {};
  out['0_初始就留它可见'] = await ev(`[...document.querySelectorAll('button[data-one]')].map(b=>b.hidden)`);
  out['0_锁按钮可见'] = await ev(`[...document.querySelectorAll('button[data-lock]')].map(b=>b.hidden)`);

  // 摇一次，先有内容
  await ev(`document.querySelector('#lever').click()`);
  await sleep(2600);
  out['1_整句'] = await ev(`(document.querySelector('#sline').textContent||'').trim()`);

  // 锁住规矩那一格
  await ev(`document.querySelector('.reel[data-i="1"] button[data-lock]').click()`);
  await sleep(400);
  out['2_锁住后就留它出现'] = await ev(`[...document.querySelectorAll('button[data-one]')].map(b=>b.hidden)`);
  out['2_锁按钮文字'] = await ev(`[...document.querySelectorAll('button[data-lock]')].map(b=>b.textContent)`);
  out['2_该格的条'] = await ev(`(document.querySelector('.reel[data-i="1"] .rstrip').children[Math.round((parseFloat(getComputedStyle(document.querySelectorAll('.rwin')[1]).getPropertyValue('--pad'))-0)/48)]||{}).textContent`);

  // 再摇一次：锁住的那格不该变
  const before = await ev(`document.querySelector('.reel[data-i="1"] .rstrip').textContent`);
  await ev(`document.querySelector('#lever').click()`);
  await sleep(2600);
  const after = await ev(`document.querySelector('.reel[data-i="1"] .rstrip').textContent`);
  out['3_锁住的格没变'] = before === after;
  out['3_新整句'] = await ev(`(document.querySelector('#sline').textContent||'').trim()`);

  // 点「就留它」
  await ev(`document.querySelector('.reel[data-i="1"] [data-one]').click()`);
  await sleep(600);
  out['4_墙上'] = await ev(`(()=>{try{var d=JSON.parse(localStorage.getItem('po:brainstorm:v3'));return (d.order||[]).map(function(k){return {t:d.picked[k].text,lens:d.picked[k].lens||''}})}catch(e){return String(e)}})()`);
  out['4_提示'] = await ev(`(()=>{const t=document.querySelector('#toast');return t&&t.classList.contains('on')?t.textContent:''})()`);

  // 再点一次：去重
  await ev(`document.querySelector('.reel[data-i="1"] [data-one]').click()`);
  await sleep(500);
  out['5_重收时墙上条数'] = await ev(`(()=>{try{return JSON.parse(localStorage.getItem('po:brainstorm:v3')).order.length}catch(e){return -1}})()`);
  out['5_提示'] = await ev(`(()=>{const t=document.querySelector('#toast');return t&&t.classList.contains('on')?t.textContent:''})()`);

  // 整句留下来仍然可用
  await sleep(2600);
  await ev(`document.querySelector('#keepBtn').click()`);
  await sleep(500);
  out['6_整句留后墙上'] = await ev(`(()=>{try{var d=JSON.parse(localStorage.getItem('po:brainstorm:v3'));return (d.order||[]).map(function(k){return d.picked[k].text})}catch(e){return String(e)}})()`);

  // 解锁后就留它该收起来
  await ev(`document.querySelector('.reel[data-i="1"] button[data-lock]').click()`);
  await sleep(400);
  out['7_解锁后'] = await ev(`[...document.querySelectorAll('button[data-one]')].map(b=>b.hidden)`);
  out['报错'] = errs;
  console.log(JSON.stringify(out, null, 1));
  fs.writeFileSync(TMP + '/t7.json', JSON.stringify(out, null, 2), 'utf8');
  c.close();
})().then(() => { kill(); process.exit(0); }).catch((e) => { console.error('FAIL', e.message); kill(); process.exit(1); });
