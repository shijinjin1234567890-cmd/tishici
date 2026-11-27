// 导出验收：md / Word / PDF 三个文件真的能下下来、真的能打开
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const TMP = 'D:/workbuddy任务/2026-11-26-10-04-55/tmp';
const APP = 'C:/Users/13704/Apps/提示词急救站';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const DP = 9516, PORT = 4057, BASE = `http://127.0.0.1:${PORT}`, UP = 'http://127.0.0.1:4398/v1';
const OUT = TMP + '/exp';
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
  const ws = new WebSocket(u); let id = 0; const p = new Map(); const events = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && p.has(m.id)) {
      const { resolve, reject } = p.get(m.id); p.delete(m.id);
      m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
    } else if (m.method) events.push(m);
  });
  const ready = new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j); });
  return { ready, events, send: (m, params) => new Promise((res, rej) => {
    const i = ++id; p.set(i, { resolve: res, reject: rej });
    ws.send(JSON.stringify({ id: i, method: m, params: params || {} }));
  }) };
}

(async () => {
  try { fs.rmSync(OUT, { recursive: true, force: true }); } catch (e) {}
  fs.mkdirSync(OUT, { recursive: true });
  procs.push(spawn('node', [TMP + '/fake-fault.js'], { stdio: 'ignore' }));
  procs.push(spawn(process.execPath, [APP + '/server.js'], {
    env: { ...process.env, PO_PORT: String(PORT), PO_SELFCHECK: '0' }, stdio: 'ignore'
  }));
  await waitFor(async () => (await fetch(BASE + '/api/health')).ok, 15000);

  const PROFILE = TMP + '/prof-ex';
  try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch (e) {}
  procs.push(spawn(EDGE, ['--headless=new', `--remote-debugging-port=${DP}`, `--user-data-dir=${PROFILE}`,
    '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' }));
  await waitFor(async () => (await fetch(`http://127.0.0.1:${DP}/json/version`)).ok, 25000);
  const tl = await (await fetch(`http://127.0.0.1:${DP}/json/list`)).json();
  const c = cdp(tl.find((t) => t.type === 'page').webSocketDebuggerUrl); await c.ready;
  await c.send('Page.enable'); await c.send('Runtime.enable');
  await c.send('Emulation.setDeviceMetricsOverride', { width: 1180, height: 1500, deviceScaleFactor: 1, mobile: false });
  const ver = await (await fetch(`http://127.0.0.1:${DP}/json/version`)).json();
  const bs = cdp(ver.webSocketDebuggerUrl); await bs.ready;
  await bs.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: OUT, eventsEnabled: true });

  const ev = async (expr) => {
    const r = await c.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 500));
    return r.result.value;
  };
  // 无头 Edge 这里没法把文件真正落到盘上（downloadProgress 一律 canceled），
  // 所以分两步验：点按钮有没有触发下载 + 生成的内容本身对不对。
  const b64 = async (expr) => ev(`(async function(){
    var b = await (${expr}).arrayBuffer();
    var u = new Uint8Array(b), s = '', CH = 0x8000;
    for (var i = 0; i < u.length; i += CH) s += String.fromCharCode.apply(null, u.subarray(i, i + CH));
    return btoa(s);
  })()`);

  await c.send('Page.navigate', { url: BASE + '/' });
  await sleep(1500);
  await ev(`localStorage.setItem('po:simple:model', JSON.stringify({
    baseURL: '${UP}', apiKey: 'k', model: 'm-good', provider: 'custom', label: '测试'
  }))`);
  await c.send('Page.reload');
  await sleep(1700);

  const seed = '帮我定一个课程论文选题，写校园二手交易';
  await ev(`(function(){
    window.__seedInText = ${JSON.stringify(seed)};
    var d = document.getElementById('draft');
    d.value = ${JSON.stringify(seed)};
    d.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('go').click();
    return true;
  })()`);
  const pr = await waitFor(async () => await ev(
    `(document.getElementById('out')||{}).textContent && document.getElementById('out').textContent.indexOf('<<<') < 0 && document.getElementById('out').textContent.trim().length > 10`), 20000);
  ok('提示词生成好了', !!pr);
  await waitFor(async () => await ev(`!!document.getElementById('makeBtn')`), 8000);
  await ev(`document.getElementById('makeBtn').click()`);
  const made = await waitFor(async () => await ev(
    `(document.getElementById('mkBody')||{}).textContent.indexOf('校园二手交易平台') >= 0`), 15000);
  ok('首页成品已出', !!made);

  console.log('导出菜单');
  await ev(`document.getElementById('mkExport').click()`);
  await sleep(200);
  ok('菜单弹出来了', await ev(`!!document.querySelector('.exmenu')`));
  ok('三个格式都在', await ev(`document.querySelectorAll('.exmenu [data-ex]').length === 3`));
  ok('PDF 那项说清了「文字是图」', /不可选中/.test(await ev(`document.querySelector('.exmenu [data-ex="pdf"]').textContent`)));
  const ms = await c.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(TMP + '/ui-export-menu.png', Buffer.from(ms.data, 'base64'));

  async function pickAndWait(kind) {
    c.events.length = 0;
    await ev(`document.getElementById('mkExport').click()`);
    await sleep(160);
    await ev(`document.querySelector('.exmenu [data-ex="${kind}"]').click()`);
    await waitFor(() => c.events.some((e) => e.method === 'Page.downloadWillBegin'), 8000);
    await sleep(400);
    return {
      began: c.events.some((e) => e.method === 'Page.downloadWillBegin'),
      cancelled: c.events.some((e) => e.method === 'Page.downloadProgress' && e.params.state === 'canceled'),
      closed: !(await ev(`!!document.querySelector('.exmenu')`)),
      toast: await ev(`(document.getElementById('toast')||{}).textContent||''`)
    };
  }

  console.log('Markdown');
  let r = await pickAndWait('md');
  ok('点了 md 就真的发起下载', r.began, JSON.stringify(r));
  ok('菜单自己收起来了', r.closed);
  const mdTxt = await ev(`EXPORT.md((document.getElementById('mkBody')||{}).innerText||'')`);
  ok('.md 有内容', mdTxt.length > 100, String(mdTxt.length));

  console.log('Word');
  r = await pickAndWait('docx');
  ok('点了 Word 就真的发起下载', r.began, JSON.stringify(r));
  const docx64 = await b64(`EXPORT.docxBlob(document.getElementById('mkBody').innerText)`);
  const docxBuf = Buffer.from(docx64, 'base64');
  fs.writeFileSync(OUT + '/out.docx', docxBuf);
  ok('.docx 是 zip 包', docxBuf[0] === 0x50 && docxBuf[1] === 0x4B, docxBuf.slice(0, 4).toString('hex'));
  const ds = docxBuf.toString('utf8');
  ok('.docx 里有 word/document.xml', ds.indexOf('word/document.xml') >= 0);
  ok('.docx 里带着正文', /w:t[^>]*>[^<]{4,}/.test(ds));
  ok('.docx 大小合理', docxBuf.length > 1500, String(docxBuf.length));

  console.log('PDF');
  r = await pickAndWait('pdf');
  ok('点了 PDF 就真的发起下载', r.began, JSON.stringify(r));
  const pdf64 = await b64(`EXPORT.pdfBlob(document.getElementById('mkBody').innerText)`);
  const pdfBuf = Buffer.from(pdf64, 'base64');
  fs.writeFileSync(OUT + '/out.pdf', pdfBuf);
  ok('.pdf 文件头对', pdfBuf.slice(0, 5).toString() === '%PDF-', pdfBuf.slice(0, 5).toString());
  ok('.pdf 有结尾标记', pdfBuf.slice(-8).toString().indexOf('%%EOF') >= 0);
  const ps = pdfBuf.toString('latin1');
  ok('.pdf 里有 DCT 图像', ps.indexOf('/DCTDecode') >= 0);
  const cnt = (ps.match(/\/Type \/Page[^s]/g) || []).length;
  ok('.pdf 至少一页', cnt >= 1, String(cnt));
  ok('.pdf 大小合理（几页图）', pdfBuf.length > 20000, String(pdfBuf.length));

  const shot = await c.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(TMP + '/ui-export.png', Buffer.from(shot.data, 'base64'));

  /* ---------- 脑洞页：跳过提示词，直接从点子出成品 ---------- */
  console.log('脑洞页');
  const st = {
    v: 3, at: Date.now(), wild: 2, mode: 'slot', round: 1,
    seed: '给校园二手交易做个小程序',
    picked: {
      s1: { text: '只做三十份，卖完就收', lens: '量级', round: 1 },
      s2: { text: '用学生证代替注册，扫码就能发东西', lens: '歪招', round: 1 }
    },
    order: ['s1', 's2'], result: null,
    slot: { w: [0, 0, 0], lock: [false, false, false], used: 0, text: '' },
    wheels: null, wheelsSeed: '', brief: '', briefSeed: '', briefSrc: '', guess: '', nameSkip: '',
    focus: null, auct: null, part: null
  };
  // 必须在这一页（同 origin）写好再跳过去：先跳再写会被 beforeunload 的存档覆盖
  await ev(`localStorage.setItem('po:brainstorm:v3', ${JSON.stringify(JSON.stringify(st))})`);
  await c.send('Page.navigate', { url: BASE + '/brainstorm' });
  await sleep(2200);

  ok('墙上有两条', await ev(`document.querySelectorAll('#wbody .spark').length === 2`),
    await ev(`document.querySelectorAll('#wbody .spark').length + ''`));
  ok('「直接做出来」可用', await ev(`document.getElementById('wallMake').disabled === false`));
  ok('成品区默认藏着', await ev(`document.getElementById('makeSec').hidden === true`));

  await ev(`document.getElementById('wallMake').click()`);
  const b1 = await waitFor(async () => await ev(
    `(document.getElementById('mkBody')||{}).textContent.length > 80`), 15000);
  ok('没写提示词也出成品了', !!b1, await ev(`(document.getElementById('mkBody')||{}).textContent.slice(0,60) + ''`));
  ok('成品区展开了', await ev(`document.getElementById('makeSec').hidden === false`));
  ok('按钮没有一直灰着', await ev(`document.getElementById('mkAgain').disabled === false`));

  console.log('脑洞页导出');
  await ev(`document.getElementById('mkExport').click()`);
  await sleep(150);
  ok('菜单也能弹', await ev(`!!document.querySelector('.exmenu')`));
  ok('菜单在视口内', await ev(`(function(){var m=document.querySelector('.exmenu');if(!m)return false;
    var r=m.getBoundingClientRect();return r.left>=0&&r.top>=0&&r.bottom<=window.innerHeight+1;})()`));

  const bDocx = Buffer.from(await b64(`EXPORT.docxBlob(document.getElementById('mkBody').innerText)`), 'base64');
  fs.writeFileSync(OUT + '/brain.docx', bDocx);
  ok('脑洞页也能导出 Word', bDocx[0] === 0x50 && bDocx[1] === 0x4B && bDocx.length > 1500, String(bDocx.length));

  await ev(`document.body.click()`);
  await sleep(120);
  ok('点外面会收起菜单', await ev(`!document.querySelector('.exmenu')`));

  const shot2 = await c.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(TMP + '/ui-brain-make.png', Buffer.from(shot2.data, 'base64'));

  console.log('\n' + pass + ' 通过 / ' + fail + ' 失败');
  procs.forEach((p) => { try { p.kill(); } catch (e) {} });
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('崩了:', e.message); procs.forEach((p) => { try { p.kill(); } catch (x) {} }); process.exit(1); });
