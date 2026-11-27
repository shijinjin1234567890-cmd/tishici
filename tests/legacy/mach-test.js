// 脑洞页两台机器改版验收：举牌（8 条 → 2 牌 → 展开 3 选 1）+ 翻默认（5 组反转）
const { spawn } = require('child_process');
const fs = require('fs');
const TMP = 'D:/workbuddy任务/2026-11-26-10-04-55/tmp';
const APP = 'C:/Users/13704/Apps/提示词急救站';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const DP = 9521, PORT = 4061, BASE = `http://127.0.0.1:${PORT}`, UP = 'http://127.0.0.1:4398/v1';
const LOG = TMP + '/fault.jsonl';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const procs = [];
let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  OK  ' + name); }
  else { fail++; console.log('  XX  ' + name + (extra ? '  ' + extra : '')); }
}
async function waitFor(fn, ms = 20000) {
  const t = Date.now();
  while (Date.now() - t < ms) { try { const v = await fn(); if (v) return v; } catch (e) {} await sleep(150); }
  return null;
}
function cdp(u) {
  const ws = new WebSocket(u); let id = 0; const p = new Map(); const events = []; const subs = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && p.has(m.id)) {
      const { resolve, reject } = p.get(m.id); p.delete(m.id);
      m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
    } else if (m.method) { events.push(m); subs.forEach((f) => f(m)); }
  });
  const ready = new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j); });
  return {
    ready, events, on: (f) => subs.push(f),
    send: (m, params) => new Promise((res, rej) => {
      const i = ++id; p.set(i, { resolve: res, reject: rej });
      ws.send(JSON.stringify({ id: i, method: m, params: params || {} }));
    })
  };
}

(async () => {
  const errs = [];
  procs.push(spawn('node', [TMP + '/fake-fault.js'], { stdio: 'ignore' }));
  procs.push(spawn(process.execPath, [APP + '/server.js'], {
    env: { ...process.env, PO_PORT: String(PORT), PO_SELFCHECK: '0' }, stdio: 'ignore'
  }));
  await waitFor(async () => (await fetch(BASE + '/api/health')).ok, 15000);

  const PROFILE = TMP + '/prof-br';
  try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch (e) {}
  procs.push(spawn(EDGE, ['--headless=new', `--remote-debugging-port=${DP}`, `--user-data-dir=${PROFILE}`,
    '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' }));
  await waitFor(async () => (await fetch(`http://127.0.0.1:${DP}/json/version`)).ok, 25000);
  const tl = await (await fetch(`http://127.0.0.1:${DP}/json/list`)).json();
  const c = cdp(tl.find((t) => t.type === 'page').webSocketDebuggerUrl); await c.ready;
  await c.send('Page.enable'); await c.send('Runtime.enable');
  await c.send('Emulation.setDeviceMetricsOverride', { width: 1180, height: 1200, deviceScaleFactor: 1, mobile: false });
  c.on((m) => {
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      errs.push('EXC ' + d.text + ' ' + ((d.exception && d.exception.description) || '').slice(0, 160));
    }
  });
  const ev = async (expr) => {
    const r = await c.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400));
    return r.result.value;
  };
  const shot = async (name) => {
    const s = await c.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(TMP + '/' + name, Buffer.from(s.data, 'base64'));
  };
  const wallCount = async () => await ev(`(()=>{try{return (JSON.parse(localStorage.getItem('po:brainstorm:v3')).order||[]).length}catch(e){return -1}})()`);

  await c.send('Page.navigate', { url: BASE + '/brainstorm' });
  await waitFor(async () => await ev('!!document.querySelector("#seed")'), 15000);
  await ev(`localStorage.setItem('po:simple:model', JSON.stringify({baseURL:'${UP}',apiKey:'sk-test',model:'fake-1',label:'假上游',provider:'custom'}))`);
  await c.send('Page.reload');
  await waitFor(async () => await ev('!!document.querySelector("#seed")'), 15000);
  await sleep(600);
  await ev(`(()=>{window.confirm=()=>true;document.querySelector('#seed').value='给食堂写一份没人想看的失物招领';document.querySelector('#go').click();return 1})()`);
  await waitFor(async () => await ev('!!document.querySelector("#lever")'), 25000);
  await sleep(1200);

  /* ================= 拍卖会 ================= */
  console.log('【举牌】');
  await ev(`document.querySelector('[data-mode="auct"]').click()`);
  const lots = await waitFor(async () => await ev(`document.querySelectorAll('.lot').length === 8`), 20000);
  ok('八条上桌', !!lots);
  ok('桌面没有预算/成交/流拍这些旧指标',
    await ev(`!/预算|成交|流拍/.test(document.getElementById('aucbar').textContent)`));
  ok('举牌有两个圆点', await ev(`document.querySelectorAll('.aucbar .chip .dots i').length === 4`));
  ok('举牌剩 2 个亮着', await ev(`document.querySelectorAll('.aucbar .chip:nth-child(1) .dots i.on').length === 2`));
  await shot('ui-auct-lots.png');

  const before = await wallCount();
  await ev(`document.querySelectorAll('.lbid')[0].click()`);
  const exp = await waitFor(async () => await ev(`document.querySelectorAll('.expopt').length === 3`), 25000);
  ok('举牌后展开成三个做法', !!exp);
  ok('展开台写着举的是哪条', await ev(`/你举的这条/.test(document.querySelector('.expsrc').textContent)`));
  ok('举牌扣了一张', await ev(`document.querySelectorAll('.aucbar .chip:nth-child(1) .dots i.on').length === 1`));
  ok('桌上的货少了一条', await ev(`document.querySelectorAll('.lot').length === 0 || document.querySelectorAll('.lot').length === 7`));
  await shot('ui-auct-expand.png');

  await ev(`document.querySelectorAll('.ogo')[0].click()`);
  await sleep(900);
  const after = await wallCount();
  ok('挑一条之后墙上多了一条', after === before + 1, `${before} -> ${after}`);
  ok('回到桌面继续挑，桌上还剩七条', await ev(`document.querySelectorAll('.lot').length === 7`));
  ok('展开台收起来了', await ev(`!document.querySelector('.expopt')`));

  // 第二次举牌 → 之后应该进 over
  await ev(`document.querySelectorAll('.lbid')[0].click()`);
  await waitFor(async () => await ev(`document.querySelectorAll('.expopt').length === 3`), 25000);
  await ev(`document.querySelectorAll('.ogo')[1].click()`);
  await sleep(900);
  ok('两次举牌用完，进入收尾', await ev(`/举牌用完了|桌上没货/.test(document.querySelector('.lots').textContent)`));
  ok('换一批按钮被禁用', await ev(`document.getElementById('redealBtn').disabled === true`));
  ok('墙上现在多了两条', (await wallCount()) === before + 2, `${before} -> ${await wallCount()}`);

  await ev(`document.getElementById('newAuctBtn').click()`);
  const fresh = await waitFor(async () => await ev(`document.querySelectorAll('.lot').length === 8`), 20000);
  ok('开新的一场，牌和换批都回来了', !!fresh &&
    await ev(`document.querySelectorAll('.aucbar .chip:nth-child(1) .dots i.on').length === 2`));

  const rd0 = await ev(`document.querySelectorAll('.aucbar .chip:nth-child(2) .dots i.on').length`);
  await ev(`document.getElementById('redealBtn').click()`);
  await waitFor(async () => await ev(`document.querySelectorAll('.lot').length === 8`), 20000);
  const rd1 = await ev(`document.querySelectorAll('.aucbar .chip:nth-child(2) .dots i.on').length`);
  ok('换一批真扣一次，不是白换', rd1 === rd0 - 1, `${rd0} -> ${rd1}`);

  /* ================= 翻默认 ================= */
  console.log('【翻默认】');
  await ev(`document.querySelector('[data-mode="part"]').click()`);
  await sleep(400);
  ok('机器名换成「反转」', await ev(`document.querySelector('.part .sbadge').textContent === '反转'`));
  ok('主按钮是「找出五个默认」', await ev(`document.getElementById('pmainBtn').textContent === '找出五个默认'`));
  await ev(`document.getElementById('pmainBtn').click()`);
  const pairs = await waitFor(async () => await ev(`document.querySelectorAll('.ppair').length === 5`), 25000);
  ok('五组默认摆出来了', !!pairs);
  ok('每组都同时给出默认和反面', await ev(`
    [...document.querySelectorAll('.ppair')].every(function(e){
      var d=e.querySelector('.pdef'), r=e.querySelector('.prev');
      return d && r && d.textContent.replace(/默认/,'').trim().length>2
                 && r.textContent.replace(/翻成/,'').trim().length>2;
    })`));
  ok('反面和默认确实不一样', await ev(`
    [...document.querySelectorAll('.ppair')].every(function(e){
      return e.querySelector('.pdef').textContent.replace(/默认/,'').trim()
          !== e.querySelector('.prev').textContent.replace(/翻成/,'').trim();
    })`));
  ok('一条没翻时主按钮是灰的', await ev(`document.getElementById('pmainBtn').disabled === true`));
  await shot('ui-rev-pairs.png');

  await ev(`document.querySelectorAll('.ppair')[1].click()`);
  await sleep(250);
  ok('点一下就翻过去了', await ev(`document.querySelectorAll('.ppair')[1].getAttribute('data-on') === '1'`));
  ok('翻过之后主按钮可用', await ev(`document.getElementById('pmainBtn').disabled === false`));
  ok('刻度亮了一格', await ev(`document.querySelectorAll('.revscale i.on').length === 1`));
  ok('按钮变成「按翻过的重拼」', await ev(`document.getElementById('pmainBtn').textContent === '按翻过的重拼'`));

  await ev(`document.querySelectorAll('.ppair')[1].click()`);
  await sleep(200);
  ok('再点一次翻回来', await ev(`document.querySelectorAll('.ppair')[1].getAttribute('data-on') === '0'`));

  // 翻两条再拼
  await ev(`document.querySelectorAll('.ppair')[1].click(); document.querySelectorAll('.ppair')[3].click()`);
  await sleep(250);
  ok('翻了两条', await ev(`document.querySelectorAll('.revscale i.on').length === 2`));
  await shot('ui-rev-flipped.png');

  fs.writeFileSync(LOG, '', 'utf8');
  await ev(`document.getElementById('pmainBtn').click()`);
  const mixed = await waitFor(async () => await ev(`document.getElementById('pline').textContent.indexOf('楼道拐角') >= 0`), 20000);
  ok('重拼出新的一句', !!mixed);
  ok('结果卡不是空的', await ev(`!document.getElementById('pline').classList.contains('empty')`));
  ok('「留下来」可以点了', await ev(`document.getElementById('pkeepBtn').disabled === false`));
  await shot('ui-rev-result.png');

  const logLine = fs.readFileSync(LOG, 'utf8').trim().split('\n').pop() || '{}';
  let tail = '';
  try { tail = JSON.parse(logLine).tail || ''; } catch (e) {}
  ok('重拼的请求带上了翻掉的那条', /谁先到谁管|做成一张贴在墙上的纸/.test(tail), tail.slice(-80));
  ok('重拼的请求分清了翻掉的与没翻的', /个已经被翻掉了/.test(tail) && /仍然按默认来的/.test(tail), tail.slice(-70));

  await ev(`document.getElementById('resetRevBtn').click()`);
  await sleep(400);
  ok('全部翻回去', await ev(`document.querySelectorAll('.revscale i.on').length === 0`));
  ok('结果跟着作废', await ev(`document.getElementById('pline').classList.contains('empty')`));
  ok('主按钮重新变灰', await ev(`document.getElementById('pmainBtn').disabled === true`));

  // 存档往返：刷新之后还认得
  await ev(`document.querySelectorAll('.ppair')[0].click(); document.querySelectorAll('.ppair')[4].click()`);
  await sleep(900);
  await c.send('Page.reload');
  await waitFor(async () => await ev('!!document.querySelector("#seed")'), 15000);
  await sleep(900);
  const kept = await ev(`document.querySelectorAll('.ppair[data-on="1"]').length`);
  ok('刷新后还停在反转这台，翻过的也还在', kept === 2, 'data-on=' + kept);

  /* ================= 没接模型时 ================= */
  console.log('【没接模型】');
  await ev(`localStorage.removeItem('po:simple:model'); localStorage.removeItem('po:brainstorm:v3')`);
  await c.send('Page.navigate', { url: BASE + '/brainstorm' });
  await waitFor(async () => await ev('!!document.querySelector("#seed")'), 15000);
  await sleep(700);
  await ev(`(()=>{window.confirm=()=>true;document.querySelector('#seed').value='给食堂写一份没人想看的失物招领';document.querySelector('#go').click();return 1})()`);
  await waitFor(async () => await ev('!!document.querySelector("#lever")'), 20000);
  await sleep(900);

  await ev(`document.querySelector('[data-mode="auct"]').click()`);
  const fl = await waitFor(async () => await ev(`document.querySelectorAll('.lot').length >= 6`), 15000);
  ok('没模型也能上货（通用货，不是空白）', !!fl);
  await ev(`document.querySelectorAll('.lbid')[0].click()`);
  const noOpt = await waitFor(async () => await ev(`!!document.querySelector('[data-takesrc]')`), 8000);
  ok('推不动时直说推不动，不编三条假的', !!noOpt);
  const wb = await wallCount();
  await ev(`document.querySelector('[data-takesrc]').click()`);
  await sleep(800);
  ok('给一条「就用原句」，这次举牌不白花', (await wallCount()) === wb + 1);

  await ev(`document.querySelector('[data-mode="part"]').click()`);
  await sleep(300);
  await ev(`document.getElementById('pmainBtn').click()`);
  const fpp = await waitFor(async () => await ev(`document.querySelectorAll('.ppair').length === 5`), 10000);
  ok('没模型也给五条通用默认', !!fpp);
  ok('并且说明这是通用默认', await ev(`/通用默认/.test(document.getElementById('phint').textContent)`));

  ok('没有 JS 报错', errs.length === 0, errs.slice(0, 2).join(' | '));

  console.log(`\n通过 ${pass} · 失败 ${fail}`);
  procs.forEach((p) => { try { p.kill(); } catch (e) {} });
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('崩了:', e.message);
  procs.forEach((p) => { try { p.kill(); } catch (x) {} });
  process.exit(1);
});
