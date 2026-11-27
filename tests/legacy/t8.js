// 查名失败的三种说法：页面得说人话，不能一律「没搜到」
const { spawn } = require('child_process');
const fs = require('fs');
const APP = 'C:/Users/13704/Apps/提示词急救站', TMP = 'D:/workbuddy任务/2026-11-26-10-04-55/tmp';
const PORT = 4035, DP = 9465;
const PROFILE = TMP + '/prof-t8';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const procs = [];
const killAll = () => procs.forEach((p) => { try { p.kill(); } catch (e) {} });
async function waitFor(fn, ms = 20000, gap = 200) { const t = Date.now(); while (Date.now() - t < ms) { try { const v = await fn(); if (v) return v; } catch (e) {} await sleep(gap); } return null; }
function cdp(u) {
  const ws = new WebSocket(u); let id = 0; const p = new Map(); const subs = [];
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && p.has(m.id)) { const { resolve, reject } = p.get(m.id); p.delete(m.id); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result); } else if (m.method) subs.forEach((s) => s(m)); });
  const ready = new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j); });
  return { ready, on: (s) => subs.push(s), send: (m, params) => new Promise((res, rej) => { const i = ++id; p.set(i, { resolve: res, reject: rej }); ws.send(JSON.stringify({ id: i, method: m, params: params || {} })); }), close: () => ws.close() };
}
let pass = 0, fail = 0;
function ok(name, cond, extra) { if (cond) { pass++; console.log('  ok   ' + name + (extra ? '  ' + extra : '')); } else { fail++; console.log('  FAIL ' + name + (extra ? '  ' + extra : '')); } }

(async () => {
  const errs = [];
  procs.push(spawn(process.execPath, ['-e', `require(${JSON.stringify(APP + '/server.js')}).start(${PORT})`], {
    cwd: APP, stdio: 'ignore', env: Object.assign({}, process.env, { PO_SELFCHECK: '0' })
  }));
  await waitFor(async () => (await fetch(`${BASE}/brainstorm`)).ok, 15000);
  try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch (e) {}
  procs.push(spawn(EDGE, ['--headless=new', `--remote-debugging-port=${DP}`, `--user-data-dir=${PROFILE}`, '--no-first-run', '--disable-extensions', `${BASE}/brainstorm`], { stdio: 'ignore' }));
  await waitFor(async () => (await fetch(`http://127.0.0.1:${DP}/json/version`)).ok, 25000);
  const tl = await (await fetch(`http://127.0.0.1:${DP}/json/list`)).json();
  const pg = tl.find((t) => t.type === 'page' && /127\.0\.0\.1/.test(t.url));
  const c = cdp(pg.webSocketDebuggerUrl); await c.ready;
  await c.send('Runtime.enable');
  await c.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/lookup*', requestStage: 'Request' }] });
  c.on((m) => { if (m.method === 'Runtime.exceptionThrown') { errs.push('EXC ' + m.params.exceptionDetails.text); } });
  let mode = 'parse';
  c.on(async (m) => {
    if (m.method !== 'Fetch.requestPaused') return;
    const body = JSON.stringify(mode === 'parse'
      ? { ok: false, name: '萌猫公园', why: 'parse', error: '搜索站返回的页面读不懂了（估计改版了），查名暂时用不了', detail: '360 parse/h0 · 搜狗 parse/h0' }
      : { ok: false, name: '萌猫公园', why: 'network', error: '连不上搜索站', detail: '360 net:ETIMEDOUT · 搜狗 net:ETIMEDOUT' });
    try {
      await c.send('Fetch.fulfillRequest', {
        requestId: m.params.requestId,
        responseCode: 200,
        responseHeaders: [{ name: 'Content-Type', value: 'application/json; charset=utf-8' }],
        body: Buffer.from(body).toString('base64')
      });
    } catch (e) { errs.push('fulfill ' + e.message); }
  });
  const ev = async (x) => { const r = await c.send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) errs.push('eval ' + JSON.stringify(r.exceptionDetails).slice(0, 160)); return r.result.value; };

  async function run(m) {
    mode = m;
    await c.send('Page.navigate', { url: `${BASE}/brainstorm` });
    await waitFor(async () => await ev('!!document.querySelector("#seed")'), 15000);
    await ev(`localStorage.removeItem('po_namebook_v1'); 1`);
    await c.send('Page.navigate', { url: `${BASE}/brainstorm` });
    await waitFor(async () => await ev('!!document.querySelector("#seed")'), 15000);
    await sleep(500);
    await ev(`(()=>{window.confirm=()=>true;var s=document.querySelector('#seed');s.value='做一个类似萌猫公园的游戏';s.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#go').click();return 1})()`);
    // 等 briefbar.warn 出现（查名失败的那条）
    await waitFor(async () => await ev(`!!document.querySelector('.briefbar.warn')`), 15000);
    await sleep(300);
    return await ev(`(()=>{var w=document.querySelector('.briefbar.warn');if(!w)return null;return {bk:(w.querySelector('.bk')||{}).textContent||'',bv:(w.querySelector('.bv')||{}).textContent||'',bx:(w.querySelector('.bx')||{}).textContent||'',status:(document.querySelector('#wheelstat')||{}).textContent||''}})()`);
  }

  console.log('\n== 搜索站改版（parse）==');
  const a = await run('parse');
  console.log('   条:', JSON.stringify(a));
  ok('出现了「要说一句」的提示条', !!a);
  ok('标签是「查名不通」而不是「没搜到」', a && a.bk === '查名不通', a && a.bk);
  ok('说明里点出是读不懂搜索结果', a && /读不懂|改版/.test(a.bx), a && a.bx);
  ok('仍保留「按字面来」的出路', await ev(`!!document.querySelector('#briefSkip')`));

  console.log('\n== 断网（network）==');
  const b = await run('network');
  console.log('   条:', JSON.stringify(b));
  ok('标签是「连不上网」', b && b.bk === '连不上网', b && b.bk);
  ok('状态条说的是连不上，不是没这东西', b && /连不上/.test(b.status), b && b.status);

  ok('全程没有页面异常', errs.length === 0, errs.slice(0, 2).join(' | '));
  console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
  killAll();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('崩了', e); killAll(); process.exit(1); });
