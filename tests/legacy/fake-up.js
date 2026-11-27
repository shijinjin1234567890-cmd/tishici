const http = require('http');
const fs = require('fs');

const { WORK } = require('../lib/env');
const LOG = require('path').join(WORK, 'prompts.jsonl');
fs.writeFileSync(LOG, '', 'utf8');

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Max-Age': '86400'
};

const WHEEL = `理解：一个靠互相配合把东西弄过关的多人小游戏
量级：
1. 八个人挤在一张桌子上
2. 一条命，掉下去就没了
3. 三分钟必须全部过关
4. 屏幕小到只能看见自己
5. 一百个人同时在一张地图
6. 一次只能搬动一件东西
7. 关卡从一楼盖到十楼
8. 两条命，两个人分着用
9. 每关只允许一个人说话
10. 整局只有十秒钟
规矩：
1. 谁松手谁就出局
2. 必须两个人一起按才动
3. 说话要先举手
4. 掉了的东西不许捡
5. 每个人只能走直线
6. 队友看不见你的屏幕
7. 过关必须全员同时到
8. 每关换一个人指挥
9. 不许踩别人的头
10. 手里有东西就不能跳
歪招：
1. 把队友当成垫脚的砖
2. 故意掉下去换一条新路
3. 谁掉队谁负责按开关
4. 用尸体重叠搭一座桥
5. 假装过关骗队友先走
6. 把所有东西都推到一个角
7. 一个人负责当门
8. 把规则念出来就能改
9. 谁先笑谁输
10. 拆掉自己脚下的地板`;

const LOTS = `1. 八个人挤在一张桌子上，谁松手谁出局
2. 一个人当门，其余人从他身上踩过去
3. 全程不许说话，只能靠撞对方传话
4. 每个人只能看见自己那半屏，靠嘴拼地图
5. 队友掉下去就算你输，一人一条命
6. 谁最后到谁负责关灯，关不完不许走
7. 每关换一个人指挥，指挥错了全队重来
8. 只给十秒，十秒内没站齐就重开`;

const PARTS = `1. 一群人挤在一台电脑前
2. 做成一个人也能玩的单机版
3. 必须先集齐四个手柄
4. 由一个人全程指挥
5. 全部人到达终点就算过`;

const REFILL = `1. 每个人只能走直线
2. 掉下去的人负责按开关
3. 全程不许用手
4. 过关要给队友磕头`;

function reply(prompt) {
  if (/三个「轮子」/.test(prompt)) return WHEEL;
  if (/8 条「能直接动手做」/.test(prompt)) return LOTS;
  if (/拆成 5 个零件/.test(prompt)) return PARTS;
  if (/个新零件/.test(prompt)) return REFILL;
  if (/<<<PROMPT>>>/.test(prompt)) {
    return '<<<PROMPT>>>\n帮我把这段话改成清清楚楚的要求：\n1. 先说清楚要什么\n2. 再说给谁看\n<<<CHANGES>>>\n- 把口语换成结构化要求';
  }
  return '两个人共用一条命，谁掉下去另一个也跟着出局。';
}

const server = http.createServer((req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    let j = {};
    try { j = JSON.parse(body || '{}'); } catch (e) {}
    let msgs = '';
    if (Array.isArray(j.messages)) msgs = j.messages.map((m) => String(m.content || '')).join('\n@@@\n');
    else msgs = String(j.prompt || '');

    try {
      fs.appendFileSync(LOG, JSON.stringify({
        at: new Date().toISOString(), max: j.max_tokens, temp: j.temperature,
        kind: /三个「轮子」/.test(msgs) ? 'wheels'
          : /8 条「能直接动手做」/.test(msgs) ? 'lots'
          : /拆成 5 个零件/.test(msgs) ? 'parts'
          : /个新零件/.test(msgs) ? 'refill' : 'other',
        prompt: msgs
      }) + '\n', 'utf8');
    } catch (e) {}

    const content = reply(msgs);
    if (j.stream) {
      res.writeHead(200, { ...CORS, 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' });
      const parts = content.match(/[\s\S]{1,18}/g) || [content];
      for (const pt of parts) {
        res.write('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content: pt } }] }) + '\n\n');
      }
      res.write('data: [DONE]\n\n');
      return res.end();
    }
    res.writeHead(200, { ...CORS, 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      id: 'fake', object: 'chat.completion', created: 1, model: 'fake-1',
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
    }));
  });
});

server.listen(4399, '127.0.0.1', () => console.log('fake upstream on 4399'));
