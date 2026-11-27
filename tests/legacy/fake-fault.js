// 会「扮演故障」的假上游：按 model 名字返回不同毛病，用来验收兜底路由
const http = require('http');
const fs = require('fs');

const { WORK } = require('../lib/env');
const LOG = require('path').join(WORK, 'fault.jsonl');
fs.writeFileSync(LOG, '', 'utf8');

const WHEEL = `理解：一个靠互相配合把东西弄过关的多人小游戏
量级：
1. 八个人挤在一张桌子上
2. 一条命，掉下去就没了
规矩：
1. 谁松手谁就出局
2. 必须两个人一起按才动
歪招：
1. 把队友当成垫脚的砖
2. 故意掉下去换一条新路`;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Max-Age': '86400'
};

const ok200 = (content) => JSON.stringify({
  id: 'fake', object: 'chat.completion', created: 1, model: 'fake',
  choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
});

const PROMPT_REPLY = [
  '<<<PROMPT>>>',
  '你是一位专门帮大学生定论文选题的助手。',
  '',
  '要求：',
  '1. 先给出三个可执行的选题方向，每个附一句理由',
  '2. 每个方向标注需要什么资料',
  '3. 只给框架，不要写正文',
  '<<<CHANGES>>>',
  '- 把「随便写写」换成了三个方向',
  '- 补上了资料类型'
].join('\n');

const MARKDOWN = [
  '# 校园二手交易平台的可行性分析',
  '',
  '## 一、背景',
  '',
  '大学生每学期都有大量闲置物品，但缺少可信的校内流通渠道。',
  '',
  '- 交易半径小，信任成本低',
  '- 单价低，物流不是瓶颈',
  '',
  '## 二、示例',
  '',
  '```js',
  'const price = 20;',
  '```',
  '',
  '结论：从毕业季甩卖这个切口开始最稳。'
].join('\n');

const LOTS = [
  '在食堂门口摆一张桌子，让过路的人用一句话换一块糖',
  '只给宿舍楼倒垃圾最勤的那个寝室发一张手写奖状',
  '把课程表印成一张能贴在门背后的巴掌大卡片',
  '找三个不同专业的人，各说一句他们最想删掉的课',
  '在图书馆门口放一块黑板，只允许写今天学到了什么',
  '让每个来的人先教别人一件他会别人不会的小事',
  '把一学期的作业摞起来，量出有多高再拍照做成海报',
  '用一条走廊把整层楼的闲置物品挂出来，标价只写交换'
].map((t, i) => (i + 1) + '. ' + t).join('\n');

const EXPAND = [
  '只做一张 A5 纸，印好表格贴在食堂门口，谁想换自己填',
  '让换东西的人先讲一个这件东西的来历，讲完才准拿走',
  '写一份三步流程：收物、贴编号、每周三下午开摊'
].map((t, i) => (i + 1) + '. ' + t).join('\n');

const PAIRS = [
  '给第一次听说的人讲清楚 ||| 只给已经烦透的人用',
  '做成一个手机里能用的小程序 ||| 做成一张贴在墙上的纸',
  '要先报名登记才能参加 ||| 路过就能上手，不登记',
  '由班委负责张罗 ||| 谁先到谁管，没有负责人',
  '做到凑够人数就收工 ||| 不设结束，一直挂在那儿'
].map((t, i) => (i + 1) + '. ' + t).join('\n');

const MIXED = '在楼道拐角摆一张纸，谁路过都能写一句，不用报名也没人管，写满就换新的。';

const server = http.createServer((req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    let j = {};
    try { j = JSON.parse(body || '{}'); } catch (e) {}
    const model = String(j.model || '');
    const joined = Array.isArray(j.messages) ? j.messages.map((m) => String(m.content || '')).join('\n') : '';
    const kind = /你是执行者/.test(joined) ? 'make' : (/提示词工程师|<<<PROMPT>>>/.test(joined) ? 'prompt' : 'other');
    try { fs.appendFileSync(LOG, JSON.stringify({ model, stream: !!j.stream, kind, tail: joined.slice(-760) }) + '\n', 'utf8'); } catch (e) {}

    if (model === 'm-429') {
      res.writeHead(429, { ...CORS, 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: { message: 'rate limit exceeded' } }));
    }
    if (model === 'm-500') {
      res.writeHead(500, { ...CORS, 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: { message: 'internal boom' } }));
    }
    if (model === 'm-401') {
      res.writeHead(401, { ...CORS, 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: { message: 'invalid api key' } }));
    }
    if (model === 'm-garbage') {
      res.writeHead(200, { ...CORS, 'Content-Type': 'application/json' });
      return res.end(ok200('抱歉，作为一个 AI 语言模型，我无法完成这个请求。'));
    }
    if (model === 'm-empty') {
      res.writeHead(200, { ...CORS, 'Content-Type': 'application/json' });
      return res.end(ok200(''));
    }
    if (model === 'm-json') {
      res.writeHead(200, { ...CORS, 'Content-Type': 'application/json' });
      return res.end(ok200(JSON.stringify({
        questions: [
          { q: '这个提示词最后要给谁看？', why: '决定语气', options: ['同学', '老师', '老板'] },
          { q: '你希望输出多长？', why: '决定结构', options: ['一句话', '一段', '一整篇'] }
        ]
      })));
    }

    // 按请求内容分流：脑洞页四台机器各有各的格式
    const isAuct = /点子拍卖会的供货人/.test(joined);
    const isExpand = /被人举牌拿下/.test(joined);
    const isSplit = /「反转」机器的拆解工/.test(joined);
    const isMix = /已经被翻掉了/.test(joined);
    const isMake = kind === 'make';
    const isPrompt = kind === 'prompt';
    const content = isAuct ? LOTS
      : isExpand ? EXPAND
      : isSplit ? PAIRS
      : isMix ? MIXED
      : isMake ? MARKDOWN
      : (isPrompt ? PROMPT_REPLY : WHEEL);

    // 流式：m-cut 先吐两块再硬断，用来验「已经出字了就不能再换家」
    if (j.stream) {
      res.writeHead(200, { ...CORS, 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' });
      if (model === 'm-cut') {
        res.write('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content: '先说一' } }] }) + '\n\n');
        res.write('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content: '半句' } }] }) + '\n\n');
        setTimeout(() => { try { res.socket.destroy(); } catch (e) {} }, 120);
        return;
      }
      const chunks = content.match(/[\s\S]{1,24}/g) || [content];
      for (const pt of chunks) {
        res.write('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content: pt } }] }) + '\n\n');
      }
      res.write('data: [DONE]\n\n');
      return res.end();
    }

    if (isMake || isPrompt || isAuct || isExpand || isSplit || isMix) {
      res.writeHead(200, { ...CORS, 'Content-Type': 'application/json' });
      return res.end(ok200(content));
    }

    res.writeHead(200, { ...CORS, 'Content-Type': 'application/json' });
    res.end(ok200(WHEEL));
  });
});

server.listen(4398, '127.0.0.1', () => console.log('faulty upstream on 4398'));
