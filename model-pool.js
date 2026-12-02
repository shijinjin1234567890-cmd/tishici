// 比稿和任务分工共用同一套模型配置、能力画像和流式请求。
window.ModelPool = (function () {
  var PROVIDERS = [
    { id: 'inherit', name: '沿用首页', base: '', models: [] },
    { id: 'zhipu', name: '智谱', base: 'https://open.bigmodel.cn/api/paas/v4',
      models: ['glm-4.7-flash', 'glm-4.5-flash', 'glm-5.3-flash', 'glm-5.3-flashx', 'glm-5.3', 'glm-5.2', 'glm-4-long'],
      note: 'GLM-4.7-Flash 是免费文本主力；4.5-Flash 即将下线会自动转到 4.7' },
    { id: 'siliconflow', name: '硅基流动', base: 'https://api.siliconflow.cn/v1',
      models: ['Qwen/Qwen3.5-4B', 'Qwen/Qwen3.6-27B', 'deepseek-ai/DeepSeek-V4-Flash', 'deepseek-ai/DeepSeek-V4-Pro', 'zai-org/GLM-5.2', 'Pro/moonshotai/Kimi-K2.6',
        'Qwen/Qwen3-8B', 'deepseek-ai/DeepSeek-V3', 'THUDM/GLM-4-9B-0414', 'Qwen/Qwen2.5-72B-Instruct'],
      note: '同一个 Key 可用于有权限的模型，填写模型广场上的完整 ID' },
    { id: 'deepseek', name: 'DeepSeek', base: 'https://api.deepseek.com',
      models: ['deepseek-v4-flash', 'deepseek-v4-pro', 'deepseek-v4-flash-vision-exp'],
      note: 'Flash 日常；Pro 复杂推理。老的 deepseek-chat/reasoner 已停用' },
    { id: 'dashscope', name: '通义千问', base: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      models: ['qwen3.8-flash', 'qwen3.8-max', 'qwen3.7-plus', 'qwen3.6-plus', 'qwen-plus', 'qwen-turbo'],
      note: '3.8-flash 最新最快；3.8-max 最强' },
    { id: 'moonshot', name: 'Kimi', base: 'https://api.moonshot.cn/v1',
      models: ['kimi-k3', 'kimi-k3.1-pro', 'kimi-k3.1-pro-highspeed'],
      note: 'k3 均衡；k3.1-pro 最强。老的 k2/moonshot-v1 已下线' },
    { id: 'volc', name: '火山方舟', base: 'https://ark.cn-beijing.volces.com/api/v3', models: [],
      note: '模型名要填控制台里的接入点 ID（ep- 开头），不是模型名' },
    { id: 'openai', name: 'OpenAI', base: 'https://api.openai.com/v1',
      models: ['gpt-4o-mini', 'gpt-4o'],
      note: 'mini 便宜，4o 更强；国内要外网' },
    { id: 'custom', name: '自定义', base: '', models: [] }
  ];

  function provOf(id) {
    return PROVIDERS.filter(function (x) { return x.id === id; })[0] || PROVIDERS[0];
  }
  function blankPlayer(model) {
    return { model: model || '', provider: 'inherit', apiKey: '', baseURL: '' };
  }

  // 老模型名自动换新（DeepSeek 2026/07 停用了 deepseek-chat / reasoner）
  function migrateModelName(m) {
    return { 'deepseek-chat': 'deepseek-v4-flash', 'deepseek-reasoner': 'deepseek-v4-pro' }[m] || m;
  }
  // 型号名和服务商是否「不是一个 family」：glm- 是智谱的、deepseek- 是 DeepSeek 的……
  function isForeignModel(providerId, model) {
    if (/^glm-/i.test(model)) return providerId !== 'zhipu';
    if (/^deepseek/i.test(model)) return providerId !== 'deepseek';
    if (/^kimi-|^moonshot-/i.test(model)) return providerId !== 'moonshot';
    if (/^qwen/i.test(model)) return providerId !== 'dashscope' && providerId !== 'siliconflow';
    return false;
  }
  // 栏里存了「别家的型号名」（比如 DeepSeek + glm-4-flash）→ 修成这家的默认型号
  function repairForeignModel(p) {
    var prov = provOf(p.provider);
    if (!prov.models.length || !p.model) return;
    if (prov.models.indexOf(p.model) >= 0) return;
    if (isForeignModel(p.provider, p.model)) p.model = prov.models[0];
  }

  function normalizePlayer(x) {
    if (typeof x === 'string') return blankPlayer(migrateModelName(x));
    if (!x || typeof x !== 'object') return blankPlayer('');
    var p = {
      model: migrateModelName(String(x.model || '')),
      provider: x.provider && provOf(x.provider).id === x.provider ? x.provider : 'inherit',
      apiKey: String(x.apiKey || ''),
      baseURL: String(x.baseURL || '')
    };
    repairForeignModel(p);
    return p;
  }

  function defaultPlayers(cfg) {
    var list = [];
    if (cfg && cfg.model) list.push(cfg.model);
    provOf(cfg && cfg.provider).models.forEach(function (m) {
      if (list.indexOf(m) < 0) list.push(m);
    });
    if (!list.length) list = [''];
    while (list.length < 3) list.push(list[0]);
    return list.slice(0, 3).map(function (m) { return blankPlayer(m); });
  }

  function sameModelEndpoint(left, right) {
    function normalize(url) {
      var clean = String(url || '').replace(/\/+$/, '');
      return clean === 'https://api.deepseek.com/v1' ? 'https://api.deepseek.com' : clean;
    }
    return normalize(left) === normalize(right);
  }

  // 这一栏到底用哪个地址 / Key / 模型名
  function resolveCfg(p, i, cfg) {
    var prov = provOf(p.provider);
    var base, key;
    if (p.provider === 'inherit' || !p.provider) {
      if (!cfg) return { err: '还没配模型。先回首页配一个，或点第 ' + (i + 1) + ' 栏的齿轮单独填' };
      base = cfg.baseURL;
      key = cfg.apiKey;
    } else {
      base = (p.baseURL || '').trim() || prov.base;
      key = (p.apiKey || '').trim();
      if (!key && cfg && cfg.baseURL && sameModelEndpoint(cfg.baseURL, base)) key = cfg.apiKey;
      if (!key) return { err: '这栏用的是' + prov.name + '，要填它家的 Key' };
    }
    if (!base) return { err: '这栏没填接口地址' };
    if (!p.model || !p.model.trim()) return { err: '这栏没填模型名' };
    return { baseURL: base, apiKey: key, model: p.model.trim(), label: prov.name };
  }

  // 榜单上的唯一标识：服务商 + 模型名，避免同名模型串在一起
  function playerKey(p, cfg) {
    var provId = (p.provider === 'inherit' || !p.provider) ? ((cfg && cfg.provider) || 'custom') : p.provider;
    return provId + '::' + (p.model || '').trim();
  }

  function upstreamMsg(status, text) {
    var msg = '';
    try {
      var j = JSON.parse(text);
      var e = j.error || j;
      if (typeof e === 'string') msg = e;
      else if (Array.isArray(e)) msg = e.map(function (x) { return x.message || x.code || ''; }).join('；');
      else msg = e.message || e.code || '';
    } catch (err) {
      msg = String(text || '').slice(0, 120);
    }
    if (status === 401 || status === 403) return 'Key 不对或没权限（' + status + '）：' + msg;
    if (status === 404) return '模型名或地址不对（404）：' + msg;
    if (status === 429 || status === 402) return '额度用完或太频繁（' + status + '）：' + msg;
    if (status >= 500) return '对方服务器出错（' + status + '）：' + msg;
    return '返回 ' + status + '：' + msg;
  }

  function stream(cfgObj, model, messages, onDelta, signal, maxTokens, temperature) {
    return fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        baseURL: cfgObj.baseURL,
        apiKey: cfgObj.apiKey,
        model: model,
        messages: messages,
        stream: true,
        temperature: typeof temperature === 'number' ? temperature : 0.7,
        max_tokens: maxTokens
      }),
      signal: signal
    }).then(function (res) {
      if (!res.ok) {
        return res.text().then(function (t) { throw new Error(upstreamMsg(res.status, t)); });
      }
      return FA.readStream(res, onDelta);
    });
  }

  var CAND = [
    { prov: 'zhipu', model: 'glm-4.7-flash', tags: ['免费'],
      p: { code: .64, copy: .72, cn: .84, long: .67, struct: .76, reason: .67, cheap: 1.00, speed: .88 } },
    { prov: 'zhipu', model: 'glm-4.5-flash', tags: ['免费'],
      p: { code: .55, copy: .65, cn: .82, long: .62, struct: .68, reason: .58, cheap: 1.00, speed: .89 } },
    { prov: 'zhipu', model: 'glm-5.3-flash', tags: ['均衡'],
      p: { code: .86, copy: .80, cn: .89, long: .91, struct: .87, reason: .87, cheap: .81, speed: .83 } },
    { prov: 'zhipu', model: 'glm-5.3-flashx', tags: ['快'],
      p: { code: .86, copy: .80, cn: .89, long: .91, struct: .87, reason: .87, cheap: .72, speed: .93 } },
    { prov: 'zhipu', model: 'glm-5.3', tags: ['复杂任务'],
      p: { code: .95, copy: .87, cn: .94, long: .96, struct: .93, reason: .94, cheap: .39, speed: .61 } },
    { prov: 'zhipu', model: 'glm-5.2', tags: ['代码'],
      p: { code: .91, copy: .82, cn: .92, long: .93, struct: .90, reason: .92, cheap: .50, speed: .65 } },
    { prov: 'zhipu', model: 'glm-4-long', tags: ['长文'],
      p: { code: .50, copy: .60, cn: .80, long: 1.00, struct: .62, reason: .55, cheap: .58, speed: .62 } },
    { prov: 'siliconflow', model: 'Qwen/Qwen3.5-4B', tags: ['轻量'],
      p: { code: .48, copy: .61, cn: .76, long: .52, struct: .68, reason: .50, cheap: .96, speed: .88 } },
    { prov: 'siliconflow', model: 'Qwen/Qwen3.6-27B', tags: ['均衡'],
      p: { code: .76, copy: .77, cn: .87, long: .77, struct: .80, reason: .75, cheap: .77, speed: .76 } },
    { prov: 'siliconflow', model: 'deepseek-ai/DeepSeek-V4-Flash', tags: ['推理'],
      p: { code: .88, copy: .80, cn: .87, long: .91, struct: .88, reason: .88, cheap: .78, speed: .80 } },
    { prov: 'siliconflow', model: 'deepseek-ai/DeepSeek-V4-Pro', tags: ['复杂任务'],
      p: { code: .94, copy: .83, cn: .89, long: .95, struct: .91, reason: .95, cheap: .49, speed: .65 } },
    { prov: 'siliconflow', model: 'zai-org/GLM-5.2', tags: ['代码'],
      p: { code: .91, copy: .82, cn: .92, long: .93, struct: .90, reason: .92, cheap: .50, speed: .65 } },
    { prov: 'siliconflow', model: 'Pro/moonshotai/Kimi-K2.6', tags: ['长任务'],
      p: { code: .90, copy: .82, cn: .86, long: .93, struct: .86, reason: .89, cheap: .58, speed: .69 } },
    { prov: 'siliconflow', model: 'Qwen/Qwen3-8B', tags: ['便宜', '快'],
      p: { code: .62, copy: .60, cn: .78, long: .55, struct: .66, reason: .56, vision: .50, cheap: .95, speed: .85 } },
    { prov: 'siliconflow', model: 'deepseek-ai/DeepSeek-V3', tags: ['代码'],
      p: { code: .86, copy: .70, cn: .80, long: .72, struct: .82, reason: .84, vision: .55, cheap: .72, speed: .70 } },
    { prov: 'siliconflow', model: 'THUDM/GLM-4-9B-0414', tags: ['便宜'],
      p: { code: .55, copy: .58, cn: .74, long: .50, struct: .62, reason: .50, vision: .50, cheap: .92, speed: .82 } },
    { prov: 'siliconflow', model: 'Qwen/Qwen2.5-72B-Instruct', tags: ['中文'],
      p: { code: .70, copy: .74, cn: .86, long: .78, struct: .74, reason: .70, vision: .60, cheap: .70, speed: .62 } },
    { prov: 'deepseek', model: 'deepseek-v4-flash', tags: ['均衡'],
      p: { code: .89, copy: .80, cn: .87, long: .94, struct: .90, reason: .89, cheap: .86, speed: .80 } },
    { prov: 'deepseek', model: 'deepseek-v4-pro', tags: ['推理'],
      p: { code: .94, copy: .83, cn: .89, long: .95, struct: .91, reason: .95, cheap: .49, speed: .65 } },
    { prov: 'dashscope', model: 'qwen3.8-flash', tags: ['快', '均衡'],
      p: { code: .80, copy: .78, cn: .88, long: .82, struct: .80, reason: .78, cheap: .90, speed: .92 } },
    { prov: 'dashscope', model: 'qwen3.8-max', tags: ['中文', '强'],
      p: { code: .90, copy: .84, cn: .92, long: .90, struct: .88, reason: .88, vision: .75, cheap: .40, speed: .60 } },
    { prov: 'dashscope', model: 'qwen3.7-plus', tags: ['中文', '均衡'],
      p: { code: .76, copy: .78, cn: .88, long: .84, struct: .80, reason: .76, vision: .68, cheap: .70, speed: .74 } },
    { prov: 'moonshot', model: 'kimi-k3.1-pro', tags: ['旗舰', '长文'],
      p: { code: .93, copy: .84, cn: .90, long: .96, struct: .90, reason: .94, vision: .85, cheap: .35, speed: .55 } },
    { prov: 'moonshot', model: 'kimi-k3', tags: ['长文', '均衡'],
      p: { code: .88, copy: .82, cn: .89, long: .95, struct: .86, reason: .90, vision: .80, cheap: .50, speed: .62 } },
    { prov: 'openai', model: 'gpt-4o-mini', tags: ['便宜'],
      p: { code: .72, copy: .72, cn: .70, long: .70, struct: .78, reason: .68, vision: .78, cheap: .86, speed: .82 } },
    { prov: 'openai', model: 'gpt-4o', tags: ['视觉'],
      p: { code: .82, copy: .85, cn: .72, long: .80, struct: .82, reason: .80, vision: .88, cheap: .30, speed: .60 } }
  ];

  // 活儿里的关键词 -> 吃哪个维度。命中越多，这一维权重越大
  var KW = {
    code: ['代码', '编程', '脚本', '函数', '报错', 'bug', '调试', '重构', 'sql', '正则', '接口', '爬虫',
           'python', 'javascript', 'node', '前端', '后端', '算法', '单元测试', '组件', '命令行', '写个程序'],
    copy: ['文案', '标题', '朋友圈', '小红书', '广告', '推广', '宣传', '卖点', '简介', 'slogan', '口播',
           '详情页', '种草', '推文', '公众号', '海报', '起名', '标语', '直播', '短视频文案'],
    cn: ['中文', '翻译', '润色', '文风', '语气', '古风', '诗', '成语', '对仗', '口语化', '地道', '改写'],
    long: ['长文', '报告', '方案', '论文', '白皮书', '万字', '几千字', '上下文',
           '文档', '综述', '章节', '书稿', '纪要', '长篇', '整篇', '通读'],
    struct: ['表格', 'json', '结构化', '字段', '清单', '大纲', 'schema', '提取', '分类', '打标签',
             'csv', 'excel', '对照表', '格式统一', '格式化', '一张表', '成表', '汇总', '统计',
             '合计', '对账', '核算', '台账'],
    reason: ['分析', '推理', '为什么', '对比', '权衡', '数学', '证明', '逻辑', '决策', '评估',
             '排查', '根因', '利弊', '算一下', '推演'],
    vision: ['画', '插画', '海报', 'logo', '摄影', '构图', '光线', '风格', '镜头', '配色',
             '场景', '画面', '质感', '渲染', '出图'],
    video: ['视频', '分镜', '运镜', '短片', '转场', '节奏', '字幕', '剪辑', '镜头语言'],
    cheap: ['免费', '省钱', '不花钱', '便宜', '成本', '白嫖', '预算'],
    speed: ['速度', '实时', '马上', '秒出', '尽快', '要快']
  };
  function taskWeights(t, mode) {
    var s = String(t || '').toLowerCase();
    var w = {}, hit = 0;
    Object.keys(KW).forEach(function (d) {
      var c = 0;
      KW[d].forEach(function (k) { if (s.indexOf(k) >= 0) c++; });
      if (c) { w[d] = 1 + Math.log(c + 1) / Math.LN2 * 0.55; hit++; }
    });
    if (!hit) { w = { cn: .32, struct: .24, copy: .20, code: .14, reason: .10 }; }   // 什么都没说清，按通用活推

    // 这句话本身是在让人「写提示词」时，模型要干的是把事说清楚，不是去写代码/写论文/做推理。
    // 主题词（论文、代码）只说明话题，不代表它得扛长上下文，所以把重活维度压下去。
    // 干活模式下不压：那时模型真的要写代码、真的要读长文，按任务本身的重量推才对。
    if (mode === 'prompt' && /提示词|prompt|指令/.test(s)) {
      ['long', 'code', 'reason'].forEach(function (d) { if (w[d]) w[d] *= 0.35; });
      w.cn = (w.cn || 0) + 1.0;
      w.struct = (w.struct || 0) + 0.7;
    }
    return w;
  }

  return { PROVIDERS, CAND, provOf, blankPlayer, normalizePlayer, defaultPlayers,
    sameModelEndpoint, resolveCfg, playerKey, stream, taskWeights };
})();
