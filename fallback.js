/* 提示词急救站 · 模型调用的兜底路由
 *
 * 只解决一件事：这一家不行，就安静地换下一家，用户不必知道。
 * 不做评分、不做策略选择、不猜谁更聪明 —— 只有静态顺序 + 阶梯冷却 + 错误分类。
 *
 * 借了两个判断：
 *   1) 门禁（能不能用）与排序（好不好用）是两回事。这里只做门禁，排序交给用户填的顺序。
 *   2) 小流量下别用自适应评分。一天几十次调用，统计量根本不够，评分只会让行为忽好忽坏。
 */
(function (g) {
  'use strict';

  var COOL = [90e3, 120e3, 600e3];   // 连续失败：先等 90 秒，再 2 分，之后一律 10 分
  var BUDGET = 90e3;                 // 整条链最多磨 90 秒，再久不如直接报错

  var frozenUntil = {};              // 'base|model' -> 解冻时间戳
  var streak = {};                   // 'base|model' -> 连续失败次数

  function keyOf(t) {
    return String((t && t.baseURL) || '') + '|' + String((t && t.model) || '');
  }

  /* ---------- 错误：带状态码，好让分类器判断 ---------- */

  function fail(kind, status, msg, raw) {
    var e = new Error(msg || '调用失败');
    e.kind = kind;
    e.status = status || 0;
    if (raw != null) e.raw = raw;
    return e;
  }
  function httpFail(status, text) {
    return fail('http', status, String(text || '').slice(0, 240), text);
  }
  function netFail(cause) {
    var e = fail('net', 0, (cause && cause.message) || '连不上');
    e.cause = cause;
    return e;
  }
  function shapeFail(msg) { return fail('shape', 0, msg || '内容不成形'); }
  function timeoutFail(msg) { return fail('timeout', 0, msg || '等太久没回来'); }
  // 流式已经吐过字了：换一家会把同一段话再吐一遍，比直接报错更糟
  function cutFail(msg) { return fail('cut', 0, msg || '说到一半断了'); }

  /* ---------- 分类：这家的锅，还是换谁都一样 ---------- */

  function classify(err) {
    if (!err) return 'retry';
    var k = err.kind;
    if (k === 'abort') return 'fatal';                  // 用户主动停止：立刻停，绝不再换家重试
    if (k === 'shape') return 'retry';                  // 200 回来了但内容不成形 —— 小模型最典型的毛病
    if (k === 'net' || k === 'timeout') return 'retry';
    if (k === 'cut') return 'fatal';                    // 半截话已经给用户了，重来只会更乱
    var s = err.status | 0;
    if (!s) return 'retry';                             // 没状态码：多半是断网或被中间层截断
    if (s === 401 || s === 403) return 'fatal';         // 同一个 Key，换模型名还是 401
    if (s === 400 || s === 422) return 'fatal';         // 参数或内容不合规，换一家照样不合规
    if (s === 404) return 'retry';                      // 通常是模型名不对，而备选恰恰是另一个名字
    return 'retry';                                     // 402 额度、429 限流、5xx 抽风
  }

  /* ---------- 门禁：冷却表 ---------- */

  function frozenFor(t) {
    return Math.max(0, (frozenUntil[keyOf(t)] || 0) - Date.now());
  }
  function freeze(t) {
    var k = keyOf(t);
    streak[k] = (streak[k] || 0) + 1;
    var wait = COOL[Math.min(streak[k] - 1, COOL.length - 1)];
    frozenUntil[k] = Date.now() + wait;
    return wait;
  }
  function thaw(t) {
    var k = keyOf(t);
    streak[k] = 0;
    delete frozenUntil[k];
  }

  /* ---------- 候选链：主模型在前，同 Key 的备用模型名在后 ---------- */

  function chain(m) {
    if (!m || !m.baseURL || !m.model) return [];
    function node(name) {
      return { baseURL: m.baseURL, apiKey: m.apiKey, model: name, provider: m.provider, label: m.label };
    }
    var out = [node(m.model)];
    var alts = m.alts || [];
    for (var i = 0; i < alts.length; i++) {
      var name = String(alts[i] || '').trim();
      if (!name) continue;
      var dup = false;
      for (var j = 0; j < out.length; j++) if (out[j].model === name) dup = true;
      if (!dup) out.push(node(name));
    }
    return out;
  }

  /* ---------- HTTP：超时只覆盖到「响应头回来」 ---------- */

  function post(body, opt) {
    opt = opt || {};
    var ms = opt.timeout == null ? 45000 : opt.timeout;
    var ctrl = null, timer = null;
    var ext = opt.signal || null;   // 外部打断信号：调用方想中途停掉这个请求就 abort 它

    var init = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    };
    if (ms > 0 && typeof AbortController !== 'undefined') {
      ctrl = new AbortController();
      init.signal = ctrl.signal;
      // 外部一 abort，把本地超时 controller 也带断，让 fetch 立刻终止
      if (ext) {
        if (ext.aborted) ctrl.abort();
        else ext.addEventListener('abort', function () { try { ctrl.abort(); } catch (e) { /* ignore */ } });
      }
    }
    function stopClock() { if (timer) { clearTimeout(timer); timer = null; } }

    var sent = fetch(opt.url || '/api/chat', init);
    if (ctrl) timer = setTimeout(function () { try { ctrl.abort(); } catch (e) { /* ignore */ } }, ms);

    return sent.then(function (res) {
      stopClock();   // 头回来了就别再计时：生成得慢，不等于连接是坏的
      if (!res.ok) {
        return res.text().then(function (t) { throw httpFail(res.status, t); });
      }
      return res;
    }, function (e) {
      stopClock();
      // 用户主动打断：报一个明确的「被停止」错误，而不是笼统的 network error
      if (ext && ext.aborted) { var ab = fail('abort', 0, '已停止'); ab.cause = e; throw ab; }
      throw netFail(e);
    });
  }

  // 头回来之后 body 仍可能卡死，给它一道闸
  function readText(res, ms) {
    var t = res.text();
    if (!(ms > 0)) return t;
    return new Promise(function (resolve, reject) {
      var done = false;
      var timer = setTimeout(function () {
        if (done) return;
        done = true;
        reject(timeoutFail('响应回来了但内容读不动'));
      }, ms);
      t.then(function (v) {
        if (done) return;
        done = true; clearTimeout(timer); resolve(v);
      }, function (e) {
        if (done) return;
        done = true; clearTimeout(timer); reject(netFail(e));
      });
    });
  }

  /* ---------- 主流程 ---------- */

  /**
   * 依次试候选，直到有一次合格。
   * @param {Array} list            候选（FA.chain 的产物）
   * @param {Function} attempt      对单个候选发请求，返回 Promise<结果>
   * @param {Object} opt
   *        ok        结果是否合格；返回 false 当作这家失败，接着换下一家
   *        onSwitch  (err, index, total, target) => void  只在调试时用
   */
  function run(list, attempt, opt) {
    opt = opt || {};
    var all = (list || []).filter(Boolean);
    if (!all.length) return Promise.reject(fail('config', 0, '还没有配置模型'));

    // 门禁：冷却中的先剔掉。剔光了说明全躺下了，那就挑最早解冻的那个硬试一次 ——
    // 绝不能让冷却表把用户锁死在门外。
    var fit = all.filter(function (t) { return !frozenFor(t); });
    if (!fit.length) {
      fit = all.slice().sort(function (a, b) { return frozenFor(a) - frozenFor(b); }).slice(0, 1);
    }

    var started = Date.now();
    var lastErr = null;

    function step(i) {
      if (i >= fit.length) return Promise.reject(lastErr || fail('net', 0, '所有模型都没响应'));
      if (Date.now() - started > BUDGET) return Promise.reject(lastErr || timeoutFail('整条链都超时了'));

      var t = fit[i];
      return Promise.resolve()
        .then(function () { return attempt(t); })
        .then(function (out) {
          if (opt.ok && !opt.ok(out)) throw shapeFail();
          thaw(t);
          return out;
        })
        .catch(function (e) {
          var err = (e && e.kind) ? e : netFail(e);
          if (classify(err) === 'fatal') throw err;   // 换谁都一样，别浪费用户的时间
          var wait = freeze(t);
          lastErr = err;
          if (opt.onSwitch) {
            try { opt.onSwitch(err, i, fit.length, t, wait); } catch (_) { /* ignore */ }
          }
          return step(i + 1);
        });
    }

    return step(0);
  }

  function state() {
    var out = [];
    for (var k in frozenUntil) {
      if (!Object.prototype.hasOwnProperty.call(frozenUntil, k)) continue;
      out.push({ target: k, leftMs: Math.max(0, frozenUntil[k] - Date.now()), streak: streak[k] || 0 });
    }
    return out;
  }

  // OpenAI 兼容 SSE：按空行组装事件，传输结束本身并不代表回答完整。
  async function readStream(res, onDelta) {
    var reader = res.body.getReader(), decoder = new TextDecoder();
    var buffer = '', fields = [], full = '', finished = false;
    function event() {
      var data = fields.join('\n');
      fields = [];
      if (!data) return false;
      if (data.trim() === '[DONE]') return true;
      var msg = JSON.parse(data);
      if (msg.error) throw new Error(msg.error.message || '模型返回错误');
      var choice = msg.choices && msg.choices[0];
      if (choice && choice.delta && choice.delta.content) {
        full += choice.delta.content;
        onDelta(full);
      }
      if (choice && choice.finish_reason != null) finished = true;
      return false;
    }
    try {
      while (true) {
        var chunk = await reader.read();
        buffer += chunk.done ? decoder.decode() : decoder.decode(chunk.value, { stream: true });
        var lines = buffer.split('\n');
        buffer = chunk.done ? '' : lines.pop();
        for (var line of lines) {
          line = line.replace(/\r$/, '');
          if (!line && event()) return full;
          if (line.startsWith('data:')) fields.push(line.slice(5).replace(/^ /, ''));
        }
        if (chunk.done) {
          if (event() || finished) return full;
          // 连接结束了但没收到 [DONE]/finish_reason：只要已经吐出了内容，就按「完整」收下，
          // 别再判失败——不少国产模型流式结尾不发 [DONE]，硬判错会让「内容已出、状态卡住/报错」。
          if (full) return full;
          throw new Error('回答传输中断，内容可能不完整，请重试');
        }
      }
    } catch (error) {
      if (full && error.name !== 'AbortError') {
        var interrupted = cutFail('回答传输中断，以下是已收到的部分');
        interrupted.partial = full;
        throw interrupted;
      }
      throw error;
    } finally {
      reader.cancel().catch(function () {});
      reader.releaseLock();
    }
  }

  g.FA = {
    COOL: COOL,
    BUDGET: BUDGET,
    chain: chain,
    run: run,
    shapeFail: shapeFail,
    timeoutFail: timeoutFail,
    cutFail: cutFail,
    post: post,
    readText: readText,
    readStream: readStream,
    classify: classify,
    fail: fail,
    shapeFail: shapeFail,
    notReady: function (t) { return frozenFor(t) > 0; },
    state: state
  };
})(window);
