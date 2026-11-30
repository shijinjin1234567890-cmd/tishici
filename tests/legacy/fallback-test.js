// 兜底路由验收：429 换家 / 内容不成形换家 / 401 短路 / 冷却跳过 / 半截流不重试
const fs = require('fs');
const { ROOT, WORK, sleep, waitFor, waitHttp, launch, noteProc, startServer, startFake, startEdge, errText } = require('../lib/env');
const TMP = WORK;   // 老变量名留着，下面派生的路径一处不用改
const APP = ROOT;
const DP = 9509, PORT = 4051, BASE = 'http://127.0.0.1:' + PORT, UP = 'http://127.0.0.1:4398/v1';
const LOG = TMP + '/fault.jsonl';
const procs = [];
const kill = () => procs.forEach((p) => { try { p.kill(); } catch (e) {} });
let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  OK  ' + name); }
  else { fail++; console.log('  XX  ' + name + (extra ? '  ' + extra : '')); }
}
const cdp = require('../lib/cdp');
const hits = () => fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const resetHits = () => fs.writeFileSync(LOG, '', 'utf8');

(async () => {
  await startFake(procs, __dirname + '/fake-fault.js', 4398);
  await startServer(procs, PORT);

  const PROFILE = TMP + '/prof-fb';
  await startEdge(procs, DP, PROFILE, ['--hide-scrollbars', 'about:blank']);
  const tl = await (await fetch(`http://127.0.0.1:${DP}/json/list`)).json();
  const c = cdp(tl.find((t) => t.type === 'page').webSocketDebuggerUrl); await c.ready;
  await c.send('Page.enable'); await c.send('Runtime.enable');
  await c.send('Page.navigate', { url: BASE + '/brainstorm.html' });
  await sleep(2000);

  const ev = async (expr) => {
    const r = await c.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 300));
    return r.result.value;
  };

  const streamChecks = await ev(`(async function () {
    var chunk = 'data: ' + JSON.stringify({choices: [{delta: {content: '中文'}}]}) + '\\r\\n\\r\\n';
    var complete = await FA.readStream(new Response(chunk + 'data: [DONE]'), function () {});
    var finishReason = await FA.readStream(new Response(chunk +
      'data: {"choices":[{"finish_reason":"stop"}]}\\n\\n'), function () {});
    try { await FA.readStream(new Response(chunk), function () {}); }
    catch (e) { return [complete, finishReason, e.kind, e.partial]; }
    return [];
  })()`);
  ok('完成标记、结束原因和断流保留半截正文',
    JSON.stringify(streamChecks) === JSON.stringify(['中文', '中文', 'cut', '中文']), JSON.stringify(streamChecks));

  const call = (models, okSource) => `(async () => {
    var chain = FA.chain({ baseURL: '${UP}', apiKey: 'k', model: ${JSON.stringify(models[0])},
      alts: ${JSON.stringify(models.slice(1))} });
    try {
      var out = await FA.run(chain, function (t) {
        return FA.post({ baseURL: t.baseURL, apiKey: t.apiKey, model: t.model,
          messages: [{ role: 'user', content: 'hi' }], stream: false }, { timeout: 8000 })
          .then(function (r) { return FA.readText(r, 8000); })
          .then(function (txt) { return JSON.parse(txt).choices[0].message.content; });
      }, { ok: ${okSource || 'null'} });
      return JSON.stringify({ ok: true, model: out, state: FA.state() });
    } catch (e) {
      return JSON.stringify({ ok: false, msg: e.message, kind: e.kind, status: e.status, state: FA.state() });
    }
  })()`;

  console.log('1) 429 → 换下一家');
  ok('页面加载了 FA', await ev('typeof FA === "object"'));
  resetHits();
  let r = JSON.parse(await ev(call(['m-429', 'm-good'])));
  let h = hits();
  ok('最终拿到了内容', r.ok === true);
  ok('先撞 429，再换 good', h.map((x) => x.model).join(',') === 'm-429,m-good', h.map((x) => x.model).join(','));
  ok('429 那家进了冷却', (r.state || []).some((s) => /m-429/.test(s.target) && s.leftMs > 0));

  console.log('2) 冷却真的被门禁挡住了');
  resetHits();
  r = JSON.parse(await ev(call(['m-429', 'm-good'])));
  h = hits();
  ok('这次没再去撞 429', h.map((x) => x.model).join(',') === 'm-good', h.map((x) => x.model).join(','));

  console.log('3) 200 但答得不成形 → 也换');
  resetHits();
  r = JSON.parse(await ev(call(['m-garbage', 'm-good'], 'function (x) { return /量级/.test(x); }')));
  h = hits();
  ok('换到了 good', r.ok && /量级/.test(r.model));
  ok('拒答的那家被换掉', h.map((x) => x.model).join(',') === 'm-garbage,m-good', h.map((x) => x.model).join(','));

  console.log('4) 401 直接认输，不做无用功');
  resetHits();
  r = JSON.parse(await ev(call(['m-401', 'm-good'])));
  h = hits();
  ok('只发了 1 次', h.length === 1, String(h.length));
  ok('报错带 401', r.status === 401);

  console.log('5) 500 继续换');
  resetHits();
  r = JSON.parse(await ev(call(['m-500', 'm-good'])));
  h = hits();
  ok('先 500 再成功', r.ok && h.map((x) => x.model).join(',') === 'm-500,m-good', h.map((x) => x.model).join(','));

  console.log('6) 整条链都躺下 → 门禁 fail-open，挑最早解冻的硬试');
  resetHits();
  r = JSON.parse(await ev(call(['m-429'])));
  ok('只有一个候选时仍然会发出请求', hits().length === 1);
  ok('失败如实报出来', r.ok === false && r.status === 429);

  console.log('7) 已经出字了（cut）→ 宁可报错也不重来');
  resetHits();
  const sr = await ev(`(async () => {
    try {
      await FA.run(FA.chain({ baseURL: '${UP}', apiKey: 'k', model: 'm-good', alts: ['m-429'] }),
        function (t) {
          return FA.post({ baseURL: t.baseURL, apiKey: t.apiKey, model: t.model,
            messages: [{ role: 'user', content: 'hi' }], stream: false })
            .then(function () { throw FA.cutFail('说到一半断了'); });
        });
      return JSON.stringify({ ok: true });
    } catch (e) { return JSON.stringify({ ok: false, kind: e.kind }); }
  })()`);
  const s = JSON.parse(sr);
  ok('错误类别是 cut', s.ok === false && s.kind === 'cut', JSON.stringify(s));
  ok('没有再发第二个请求', hits().length === 1, String(hits().length));

  console.log('8) 页面接线');
  ok('弹窗里有备用模型输入框', await ev(`!!document.getElementById('alt')`));
  ok('脚本顺序：fallback 先于 brainstorm', await ev(`
    (function(){
      var s = [].map.call(document.scripts, function(x){ return x.src.split('/').pop(); });
      return s.indexOf('fallback.js') >= 0 && s.indexOf('fallback.js') < s.indexOf('brainstorm.js');
    })()
  `));
  ok('FA 挂在 window 上', await ev(`typeof window.FA.run === 'function' && typeof window.FA.post === 'function'`));

  console.log(`\n结果：${pass} 通过，${fail} 失败`);
  kill();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(errText(e)); kill(); process.exit(1); });
