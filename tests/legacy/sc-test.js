// 自检链路验收：真实网络 + 两种坏情况（解析失效 / 端口被别人占）
const { spawnSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const path = require('path');
const os = require('os');
const { ROOT, WORK, sleep, noteProc, launch, errText } = require('../lib/env');
const APP = ROOT;
const TMP = path.join(WORK, 'selfcheck');
try { fs.mkdirSync(TMP, { recursive: true }); } catch (e) {}

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + name + (extra ? '  ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + name + (extra ? '  ' + extra : '')); }
}
function get(url) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => {
      let b = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { b += c; });
      res.on('end', () => { let j = null; try { j = JSON.parse(b); } catch (e) {} resolve({ code: res.statusCode, body: b, json: j }); });
    });
    req.on('error', (e) => resolve({ code: 0, error: e.message }));
    req.setTimeout(30000, () => { req.destroy(); resolve({ code: 0, error: 'timeout' }); });
  });
}

function waitUp(port, ms, proc) {
  const until = Date.now() + ms;
  return (async () => {
    while (Date.now() < until) {
      const r = await get('http://127.0.0.1:' + port + '/api/health');
      if (r.code === 200) return r;
      await sleep(150);
    }
    if (proc) console.log('  [服务没起来]\n' + noteProc(proc));
    return null;
  })();
}

(async () => {
  console.log('\n== 1. 真网络：自检应报 ok ==');
  const portA = 4031;
  const a = launch(null, 'sc-a', process.execPath, [path.join(APP, 'server.js')], {
    env: Object.assign({}, process.env, { PO_PORT: String(portA), PO_IDLE_MS: '0', PO_SELFCHECK: '0' })
  });
  const upA = await waitUp(portA, 8000, a);
  ok('服务起来了', !!upA, upA ? 'port=' + upA.json.port : 'no');

  // 刚起来时 health 可能还是 unknown（5 秒后才体检）
  if (upA) {
    const h0 = await get('http://127.0.0.1:' + portA + '/api/health');
    ok('health 有 lookup 字段', !!(h0.json && h0.json.lookup), JSON.stringify(h0.json && h0.json.lookup || {}).slice(0, 80));
  }

  async function liveLookup(query) {
    const url = 'http://127.0.0.1:' + portA + '/api/lookup?' + query;
    const first = await get(url);
    if (first.json?.why !== 'network') return first;
    console.log('   搜索源网络失败，重新发起一次真实查询：' + first.json.detail);
    return get(url);
  }
  const sc = await liveLookup('selfcheck=1');
  console.log('   selfcheck →', sc.code, JSON.stringify(sc.json && { state: sc.json.state, why: sc.json.why, ms: sc.json.ms, brief: (sc.json.brief || '').slice(0, 40) , detail: sc.json.detail }));
  ok('selfcheck 返回 200', sc.code === 200);
  ok('探针词真查到了（state=ok）', sc.json && sc.json.state === 'ok', (sc.json && sc.json.brief || '').slice(0, 50));
  ok('读出来的内容确实在描述它', !!(sc.json && /农场|种田|种植|耕种|模拟|像素|乡村|牧场|星露谷/.test(sc.json.brief || '')));

  const h1 = await get('http://127.0.0.1:' + portA + '/api/health');
  ok('health 记住了这次结果', h1.json && h1.json.lookup && h1.json.lookup.state === 'ok', JSON.stringify(h1.json && h1.json.lookup && h1.json.lookup.src));
  ok('health 带端口和运行时长', !!(h1.json && h1.json.port === portA && typeof h1.json.uptime === 'number'));

  // 正常查一个词，确认重构没把正常路径搞坏
  const lu = await liveLookup('q=' + encodeURIComponent('星露谷物语'));
  ok('普通查询仍然可用', lu.code === 200 && lu.json && lu.json.ok && !!lu.json.brief, (lu.json && lu.json.brief || '').slice(0, 40));
  a.kill();

  console.log('\n== 2. 搜索站改版：200 但一条都切不出来 ==');
  const base = fs.readFileSync(path.join(APP, 'server.js'), 'utf8');
  // 只给这个坏实例固定的改版页面；正常实例仍走真实网络。
  const bad = base.replace('function fetchText(url, depth, cb) {',
    "function fetchText(url, depth, cb) { return setImmediate(cb, null, '<html><main>新版搜索布局</main></html>', url);");
  const badFile = path.join(TMP, 'server-broken.js');
  fs.writeFileSync(badFile, bad, 'utf8');
  const portB = 4032;
  const b = launch(null, 'sc-b', process.execPath, [badFile], {
    env: Object.assign({}, process.env, { PO_PORT: String(portB), PO_IDLE_MS: '0', PO_SELFCHECK: '0' })
  });
  const upB = await waitUp(portB, 8000, b);
  ok('坏实例起来了', !!upB);
  const sb = await get('http://127.0.0.1:' + portB + '/api/lookup?selfcheck=1');
  console.log('   selfcheck →', JSON.stringify(sb.json && { state: sb.json.state, why: sb.json.why, detail: sb.json.detail }));
  ok('被判定为失败', sb.json && sb.json.state === 'fail');
  ok('原因判成 parse（改版），不是 noresult', sb.json && sb.json.why === 'parse', sb.json && sb.json.why);
  ok('诊断里能看到每家各自怎么了', sb.json && /360 (parse|blocked)/.test(sb.json.detail) && /必应 (parse|blocked)/.test(sb.json.detail) && /头条 parse\/h0/.test(sb.json.detail), sb.json && sb.json.detail);
  const lb = await get('http://127.0.0.1:' + portB + '/api/lookup?q=' + encodeURIComponent('萌猫公园'));
  ok('普通查询带 why=parse 回给页面', lb.json && lb.json.ok === false && lb.json.why === 'parse', JSON.stringify(lb.json).slice(0, 90));
  b.kill();

  console.log('\n== 3. 端口被别的程序占着：不该被当成「已经开着」 ==');
  const portC = 4033;
  const squatter = http.createServer((req, res) => { res.writeHead(200); res.end('<html>some other app</html>'); });
  await new Promise((r) => squatter.listen(portC, '127.0.0.1', r));
  const openFile = path.join(TMP, 'launcher.log');
  try { fs.unlinkSync(openFile); } catch (e) {}
  // 必须异步起：spawnSync 会把本进程（也就是那个占端口的假服务）冻住，probe 只能超时
  const r2 = await new Promise((resolve) => {
    const p = launch(null, 'sc-open-fail', process.execPath, [path.join(APP, 'open.js')], {
      env: Object.assign({}, process.env, { PO_PORT: String(portC), PO_NO_LAUNCH: '1' })
    });
    p.on('exit', (code) => resolve({ status: code }));
  });
  ok('启动器以失败退出', r2.status === 1, 'status=' + r2.status);
  const errPage = path.join(os.tmpdir(), 'prompt-first-aid-error.html');
  let page = '';
  try { page = fs.readFileSync(errPage, 'utf8'); } catch (e) {}
  ok('给出了错误页', page.indexOf('启动失败') >= 0);
  ok('说清是「别的程序」而不是自己', page.indexOf('不是</strong>提示词急救站') >= 0 || page.indexOf('不是</strong>') >= 0, page.indexOf('别的程序') >= 0 ? '文案含「别的程序」' : '');
  ok('给出了查占用者的办法', page.indexOf('netstat -ano') >= 0);
  const launcherLog = fs.readFileSync(path.join(APP, 'launcher.log'), 'utf8').split('\n').slice(-4).join(' | ');
  ok('launcher.log 有记录', /port .* occupied|start failed/.test(launcherLog), launcherLog.slice(0, 120));
  squatter.close();

  console.log('\n== 4. 本程序已开着：不该报错 ==');
  const portD = 4034;
  const d = launch(null, 'sc-d', process.execPath, [path.join(APP, 'server.js')], {
    env: Object.assign({}, process.env, { PO_PORT: String(portD), PO_IDLE_MS: '0', PO_SELFCHECK: '0' })
  });
  await waitUp(portD, 8000, d);
  const r3 = spawnSync(process.execPath, [path.join(APP, 'open.js')], {
    env: Object.assign({}, process.env, { PO_PORT: String(portD), PO_NO_LAUNCH: '1' }),
    encoding: 'utf8',
    timeout: 15000
  });
  ok('识别成自己人，直接开窗、不报错', r3.status === 0, 'status=' + r3.status);
  d.kill();

  console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('崩了:\n' + errText(e)); process.exit(1); });
