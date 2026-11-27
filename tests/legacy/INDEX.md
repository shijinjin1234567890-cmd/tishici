# tests/legacy

这批验收脚本原本在仓库**外面**的 `D:\workbuddy任务\2026-11-26-10-04-55\tmp\`。AI 助手和 CI 都只能看见仓库目录，所以搬了进来。

**原样搬入，路径一个没改。** 所以现在直接 `node tests/legacy/t7.js` 是跑不起来的——它还在找 `C:/Users/13704/Apps/提示词急救站` 和 `D:\workbuddy任务\...\tmp`。要改哪几处见第 2 节。

搬进来只是先让它能被看见、能跑通，再整理成 `npm test` 一键回归。

## 0. 先决条件：node 在哪（2026-11-28 补）

**不要指望 `node` 在 PATH 里。** 这台机器上 PATH 里没有 node，`which node` 空的；Bring-your-own 的那种沙箱终端更是常常没有。

仓库根下其实就有便携运行时，只是它在 `.gitignore` 里（90MB，不随仓库分发），所以 `git ls-files` 看不见它：

```
prompt-first-aid/nodejs/node.exe      # Node v24.22.1
prompt-first-aid/nodejs/npm.cmd       # npm 11.19.1
```

直接按相对路径调用即可，不需要配 PATH：

```bash
./nodejs/node.exe -v                      # v24.22.1
./nodejs/node.exe tests/legacy/doc-format.js
cmd //c "nodejs\\npm.cmd -v"              # 11.19.1
```

或者临时把 PATH 顶上（只对当前 shell 有效）：

```powershell
$env:PATH = "C:\Users\13704\Apps\prompt-first-aid\nodejs;$env:PATH"
```

**推论：脚本里给子进程起 node，一律用 `process.execPath`，不要写 `spawn('node', ...)`。**
`process.execPath` 指向「现在正在跑我的这个 node」，父进程怎么被调起来的，子进程就怎么起，PATH 空着也不影响。
现在 12 个脚本里大部分已经这么写了，只有 5 处给假上游起进程的地方还是 `spawn('node', ...)`：

```
export-test.js:41  fallback-test.js:28  index-fb-test.js:27  mach-test.js:42  make-test.js:28
```

如果 node.exe 真找不到（比如在没装运行时的机器上跑 CI），那就不该跑这批测试——它们要的是真浏览器 + 真 node，不是单元测试。

## 1. 清单

| 脚本 | 行数 | 服务端口 | CDP 端口 | 假上游 | 覆盖什么 |
|---|---|---|---|---|---|
| `sc-test.js` | 140 | — | — | 无（**真联网**） | 查名自检：正常 / 搜索站改版（parse）/ 端口被占 |
| `t7.js` | 93 | 4062 | 9462 | `fake-up` 4399 | 脑洞页：摇、锁格、就地改字、上墙 |
| `t8.js` | 87 | 4035 | 9465 | 无 | 查名失败的三种说法：parse / network / blocked |
| `theme-ui.js` | 95 | 4050 | 9503 | 无 | 配色切换、明暗跟随系统、三页共享（22 条） |
| `make-test.js` | 139 | 4054 | 9513 | `fake-fault` 4398 | 成品区：渲染、只发一次请求、再写一版、四个微调、微调不误触、论文场景变提纲 |
| `export-test.js` | 212 | 4057 | 9516 | `fake-fault` | 导出：三项菜单、md/Word/PDF 真的发起下载、pdf 头与 DCT、内容落盘校验 |
| `mach-test.js` | 237 | 4061 | 9521 | `fake-fault` | 举牌 + 反转：上桌、扣点、展开三选一、上墙、换批扣次数、翻与翻回、刻度、刷新保留、无模型降级 |
| `fallback-test.js` | 136 | 4051 | 9509 | `fake-fault` | 兜底路由：429 换家、冷却挡住第二次、401 只发一次、500 继续、fail-open、cut 不重试 |
| `index-fb-test.js` | 87 | 4052 | 9511 | `fake-fault` | 7 问：主模型拒答 → 换备用 → 没掉进预设题库 |
| `doc-format.js` | 115 | 4058 | 9517 | 无 | 块解析、docx 结构（粗体/等宽）、PDF 页数 |
| `stage-test.js` | — | 4071 | 9531 | **内联** 4401 | 分工卡：环节标签随轮次入档、5 步 × N 模型覆盖数、老记录归入写成品、够 3 场才出结论 |
| `fake-up.js` | 121 | **4399** | — | — | 正常假上游，固定回一份 JSON |
| `fake-fault.js` | 174 | **4398** | — | — | 故障假上游，按请求内容返回 429 / 500 / 空 / 拒答 / 半截流 |

## 2. 要改的硬编码

五处，都在这几个脚本的头部：

**① `const APP`** —— 指向 `C:/Users/13704/Apps/提示词急救站`（运行目录）。搬到仓库后应指向**仓库根**。
两边代码目前 md5 一致，所以测哪个都一样。但 Codex 这类沙箱只看得见仓库目录，看不见运行目录，**必须改成仓库根**才能跑。
起服务用的 node 见第 0 节（`nodejs/node.exe`），不要依赖系统 PATH。

**② `const TMP`** —— 指向 `D:\workbuddy任务\...\tmp`（日志、截图、浏览器 profile 都往这儿写）。应改成 `tests/legacy/.work`。
这个目录要加进 `.gitignore`。

**③ `const EDGE`** —— 写死了 32 位路径。改成按顺序探测：

```js
const EDGE = process.env.PO_EDGE || [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
].find(fs.existsSync);
```

**④ `spawn('node', ...)`** —— 5 处，全是给假上游起进程：`export-test.js:41` `fallback-test.js:28` `index-fb-test.js:27` `mach-test.js:42` `make-test.js:28`。
应换成 `process.execPath`（原因见第 0 节），否则在没把 node 加进 PATH 的环境里起不来。

**⑤ 端口** —— 服务端口（4050–4062）和 CDP 端口（9503–9521）是分开的，**互不冲突**；
但假上游写死 4398 / 4399，见下节。

## 3. 必须串行跑

`fake-fault.js` 固定监听 4398、`fake-up.js` 固定监听 4399。两个用到假上游的脚本**同时跑必撞**，跟服务端口分不分开没关系。

要并行的话，得让假上游端口从 `process.env` 读，每个用例给一对。

## 4. 两个环境坑（真踩过，别浪费时间修）

**① 无头 Edge 的下载一律 canceled。**
`Browser.setDownloadBehavior` 在 browser 和 page 两级都设过，`downloadProgress` 走到 12/12 之后仍然转 `canceled`。
所以导出验证拆成两步：`Page.downloadWillBegin` 证明点了确实发起下载；再把生成的 blob 转 base64 回传落盘验内容。真实浏览器里不会这样。

**② 无头 Edge 的 `--screenshot` 参数不产出文件。**
必须走 CDP 的 `Page.captureScreenshot`。

## 5. 原目录里还有 51 个脚本，为什么没搬

那边一共 63 个 `.js`，只搬了 12 个。剩下的是四类，都不适合当回归：

- **一次性调试**：`dbg2.js` `diag*.js` `dump.js` `real-diag.js` `check-split.js` `cmpblocks.js`
- **截图工具**：`shot.js` `real-shot.js` `theme-shot.js` `lever-shot.js` `narrow.js` `padcheck.js` `cap.js`
- **直接改源码的助手（危险，别搬）**：`apply.js` `recolor.js` `to-scheme.js` `gen2.js` `gen-baseline.js` `new-auct.js` `new-part.js`——这些是当时用来批量改文件的，进仓库容易被误当成工具跑
- **早期探索**：`t1.js`–`t6.js` `brainstorm.bak.js` `states.js` `tail.js`

另外 `p0-test.js` `pipe-test.js` `scenes-test.js` `real-test.js` `fake-test.js` `check-theme.js` 也是起浏览器的检查，但**没有统一断言、靠肉眼看输出**，所以没搬。

## 6. 建议的整理顺序

1. 抽 `tests/lib/cdp.js`——现在 12 个脚本里各自复制了同一段 20 行 CDP 客户端
2. 抽 `tests/lib/env.js`——`APP` / `WORK` / `EDGE` 探测 / 端口分配
3. 每个用例保留自己的断言，**失败时退出码非零**（现在多数是只打印不退出）
4. `tests/run.js` 串行跑全部，`package.json` 的 `test` 指向它
5. 先让这 10 个能跑通，再谈 CI

改的时候注意：这些脚本断言的是**用户看得见的行为**，不是内部函数。别为了让测试好写而去改产品代码——顺序反了。
