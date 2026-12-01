# 验收入口

在仓库根目录运行 `npm test`，或用便携运行时执行 `nodejs/node.exe tests/run.js`。浏览器验收需要带内置 WebSocket 的 Node（本次用 Node 24），产品仍可用 Node 18。系统 Node 直接运行单项时用 `node tests/legacy/文件名.js`。12 个验收入口，2 个假上游，浏览器用例共享 tests/lib/cdp.js。

## 1. 清单

| 脚本 | 行数 | 服务端口 | CDP 端口 | 假上游 | 覆盖什么 |
|---|---|---|---|---|---|
| `sc-test.js` | 140 | — | — | 无（**真联网**） | 查名自检：正常 / 搜索站改版（parse）/ 端口被占 |
| `t7.js` | 93 | 4062 | 9462 | `fake-up` 4399 | 脑洞页：摇、锁格、就地改字、上墙 |
| `t8.js` | 87 | 4035 | 9465 | 无 | 查名失败的三种说法：parse / network / blocked |
| `theme-ui.js` | 95 | 4050 | 9503 | 无 | 配色切换、明暗跟随系统、三页共享（22 条） |
| `make-test.js` | 139 | 4054 | 9513 | `fake-fault` 4398 | 成品区：渲染、只发一次请求、再写一版、四个微调、微调不误触、论文场景变提纲 |
| `export-test.js` | 212 | 4057 | 9516 | `fake-fault` | 导出：三项菜单、md/Word/PDF 真的发起下载、pdf 头与 DCT、内容落盘校验 |
| `mach-test.js` | 237 | 4061 | 9521 | `fake-fault` | 举牌 + 反转：上桌、连续挑选、展开三选一、上墙、连续换批、翻与翻回、刻度、刷新保留、无模型降级 |
| `fallback-test.js` | 136 | 4051 | 9509 | `fake-fault` | 兜底路由：429 换家、冷却挡住第二次、401 只发一次、500 继续、fail-open、cut 不重试 |
| `index-fb-test.js` | 87 | 4052 | 9511 | `fake-fault` | 7 问：主模型拒答 → 换备用 → 没掉进预设题库 |
| `doc-format.js` | 115 | 4058 | 9517 | 无 | 块解析、docx 结构（粗体/等宽）、PDF 页数 |
| `task-flow-test.js` | — | 4081 | 9541 | 浏览器模拟 | 首页选方案、确认分工、修改草稿、更多玩法和旧链接 |
| `stage-test.js` | — | 4071 | 9531 | **内联** 4401 | 分工卡：环节标签随轮次入档、5 步 × N 模型覆盖数、老记录归入写成品、够 3 场才出结论 |
| `fake-up.js` | 121 | **4399** | — | — | 正常假上游，固定回一份 JSON |
| `fake-fault.js` | 174 | **4398** | — | — | 故障假上游，按请求内容返回 429 / 500 / 空 / 拒答 / 半截流 |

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
