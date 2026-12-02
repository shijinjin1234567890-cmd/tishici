const assert = require('node:assert/strict');
const path = require('node:path');
const { WORK, startServer, startEdge, waitFor } = require('../lib/env');
const cdp = require('../lib/cdp');

const procs = [];
let browser;
(async () => {
  await startServer(procs, 4081);
  const base = 'http://127.0.0.1:4081';
  const page = await startEdge(procs, 9541, path.join(WORK, 'prof-task'), ['about:blank']);
  browser = cdp(page);
  await browser.ready;
  await browser.send('Page.enable');
  // 模拟流式响应，记录实际点击产生的请求。换页时重新安装，以便检查本地操作。
  await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    localStorage.setItem('po:simple:model', JSON.stringify({provider:'custom', model:'test', apiKey:'test', baseURL:'http://127.0.0.1:4081'}));
    const original = fetch;
    window.calls = [];
    window.fetch = function(url, options) {
      if (url !== '/api/chat') return original.apply(this, arguments);
      const input = JSON.parse(options.body).messages;
      calls.push(input[1].content);
      const outputs = ['["配对挑战","接龙问答","小组竞猜"]','[{"title":"写流程","task":"列出时间表"}]','60 分钟的活动草稿','改为三轮竞猜'];
      const delta = {choices:[{delta:{content:outputs[calls.length - 1]}}]};
      return Promise.resolve(new Response('data: ' + JSON.stringify(delta) + '\\n\\ndata: [DONE]\\n\\n'));
    };
  })()` });
  async function evaluate(expression) {
    const result = await browser.send('Runtime.evaluate', { expression, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception.description);
    return result.result.value;
  }
  async function until(expression) { assert(await waitFor(() => evaluate(expression), 10000), expression); }
  await browser.send('Page.navigate', { url: base });
  await until("document.querySelector('#flowSend')?.onclick && document.readyState === 'complete'");
  assert(await evaluate("!document.querySelector('#promptTools').open"));
  await evaluate("document.querySelector('#flowTask').value='60分钟的班会'; document.querySelector('#ideasBtn').click()");
  await until("document.querySelectorAll('#flowOptions button').length === 3");
  await evaluate("document.querySelectorAll('#flowOptions button')[2].click()");
  assert.equal(await evaluate("document.querySelector('#flowChoice').value"), '小组竞猜');
  assert.equal(await evaluate('calls.length'), 1);
  await evaluate("document.querySelector('#flowSend').click()");
  await until("!document.querySelector('#teamRun').hidden");
  assert.equal(await evaluate('calls.length'), 2);
  await evaluate("document.querySelector('#teamRun').click()");
  await until("document.querySelector('#flowDraft').value === '60 分钟的活动草稿'");
  await evaluate("document.querySelector('#flowNote').value='分成三轮'; document.querySelector('#flowSend').click()");
  await until("document.querySelector('#flowDraft').value === '改为三轮竞猜'");
  assert(await evaluate("calls[3].includes('小组竞猜') && calls[3].includes('分成三轮')"));
  assert.equal(await evaluate('location.pathname'), '/');
  await evaluate("document.querySelector('#openGames').click()");
  await until("document.querySelector('#seed')?.value === '60分钟的班会'");
  assert.equal(await evaluate('calls.length'), 0);
  await browser.send('Page.navigate', { url: base + '/arena#conversation' });
  await until("location.pathname === '/arena' && document.querySelector('#conversation')?.open === true && document.querySelector('#flowDraft')?.value === '改为三轮竞猜'");
  await browser.send('Page.navigate', { url: base + '/arena' });
  await until("document.querySelectorAll('#lanes .lane').length >= 2");
  assert(await evaluate("!document.querySelector('#teamWrap') || document.querySelector('#teamWrap').hidden === true"));
  console.log('首页选方案、规划确认、就地修改、更多玩法和比模型入口通过');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  if (browser) browser.close();
  procs.forEach(proc => proc.kill());
});
