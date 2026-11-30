# AGENTS.md

给接手这个仓库的 AI 编码助手看。人请读 `README.md`——但那份有已过时的段落，见第 2 节。

## 0. 三十秒

三个原生 JS 页面 + 一个零依赖 Node 服务。用户自带 API Key，Key 只存在浏览器，请求经本机 `server.js` 直连厂商，不经过任何第三方。

**这个项目卖的不是「生成」，是生成之前那五分钟的提问。** 7 个问题、每题 5 个具体选项，把一句牢骚逼成「受众、篇幅、风格、结构、禁忌」全都定死的需求。豆包不会反问你七遍，它只想快点给答案——那是我们唯一的位置。

所以：**任何让产品更像「又一个 AI 聊天框」的改动，方向就是错的**，哪怕它更好卖。

## 1. 红线

改了这几条，它就不再是这个项目了。

**① 不许加运行时依赖。** `package.json` 的 `dependencies` 必须永远是 `{}`。
不能 `require` 外部包、不能 `<script src="cdn...">`、不能引入需要构建的语法（JSX / TS / 打包器）。

判据：把仓库复制到一台只装了 Node 18 的机器，`node open.js` 必须能跑起来。
已经为此付过代价：PDF 的中文不能嵌字体子集（几 MB），只能把文字画到 canvas 再塞进 PDF，代价是文字不可选中。这是**已知取舍**，不是待优化项。

**② 不许改默认端口 4010。** `localStorage` 按「协议 + 域名 + 端口」隔离。换端口 = 用户的 Key、想法墙、对战记录全部「消失」（数据还在，改回去又有了）。端口被占时正确做法是报错让人处理，不是自动换一个。

**③ Chat 请求必须走本机 `/api/chat` 转发。** 浏览器直连厂商会被 CORS 挡，更重要的是「Key 不出本机」这个承诺靠它成立。不要在页面里直接 fetch 厂商域名。

**④ `arena.html` 的模型调用故意不走 `FA.run`。** 比稿是 A/B 同台，A 失败就该判负；换家重跑等于同一场比赛打两次，Elo 会失真。看到那边是裸 `fetch`，别「顺手统一」。

**⑤ 别把 README 当 spec。** 见下节。

## 2. 文档可信度

`README.md` 是写给用户的，写得不错，但有几段停留在旧版本：

| README 说 | 现在实际是 |
|---|---|
| 拍卖会：¥100 摆五条、买一条其余涨 ¥8、6 次流拍、付 ¥10 再上一批 | 这套经济系统**已整段删除**。现在是 8 条上桌、**2 次举牌**、2 次换批；举中的当场展开成 3 个「再往前一步」的具体做法，挑 1 个才上墙 |
| 拆零件：拆成五块，扔掉不要的再重拼 | 已换成**反转**：每条是「默认设定 + 它的反面」，点一下把这个默认翻过去。`refillParts` 整套往返已删 |
| 项目结构里没有 `fallback.js`、`export.js` | 都存在，见第 3 节 |
| 全文没有「直接写出来」 | 提示词下方能就地出成品，可导出 Markdown / Word / PDF |

**动这两个功能前先读代码，别照 README 改。** 读完顺手把对应那段 README 修了——不改的话下一个接手的人还会踩。

## 3. 文件地图

| 文件 | 行数 | 职责 | 什么时候动它 |
|---|---|---|---|
| `index.html` | 3243 | 主页面：三个模式 + 7 问 + 结果面板 + 成品区 + 模型弹窗。**样式和逻辑都在这个文件里** | 改首页任何东西 |
| `brainstorm.js` | 3514 | 脑洞版全部逻辑（HTML 里只有骨架） | 改三台机器 / 想法墙 |
| `brainstorm.html` | 762 | 脑洞版结构与样式 | 同上 |
| `arena.html` | 2705 | 竞技台全部（含逻辑） | 改比稿 / Elo / 历史 |
| `server.js` | 859 | 静态托管 + API 转发 + 闲置自退 | 改转发、加接口 |
| `export.js` | 723 | md / docx / pdf 生成，挂 `window.EXPORT` | 改导出 |
| `fallback.js` | 229 | 模型调用兜底，挂 `window.FA` | 改重试 / 冷却 |
| `theme.css` | 943 | 五套配色的全部变量 | **改任何外观** |
| `theme.js` | 171 | 主题切换，写 `<html data-theme>` / `data-scheme` | 加第六套配色 |
| `guard.js` | 97 | 单窗口守卫（BroadcastChannel 选主） | 一般不用动 |
| `open.js` | 138 | 启动器：三态探活 → 起服务 → 开应用窗口 | 改启动流程 |

**API**：`/api/chat`（流式转发）、`/api/asr`（语音识别）、`/api/quota`（余额）、`/api/lookup`（查名字，不需要 Key）、`/api/health`（自检）、`/api/ping` + `/api/bye`（心跳与自退）。

**调用链**：

```
页面 → FA.run(候选链) → /api/chat → 厂商
                              ↓ 429/5xx/超时/内容不成形
                         换下一个候选 / 阶梯冷却 90s→2m→10m
成品 → EXPORT → Blob → 下载（全在浏览器里完成，不联网）
```

## 4. 三个页面现在有什么

**`index.html`**
7 问 × 5 选项（`questionSystemPrompt` / `parseQs` / `fillQuestions`，问不出来退 `presetQuestions`）→ 提示词 → **成品区**（`makeIt`，流式，四个就地微调：太长 / 太笼统 / 换个角度 / 口语点）→ 导出。
文本 / 画图 / 视频三种模式，画图和视频按平台语法分别写（Midjourney 强制英文并拼 `--ar`，SD 另给负面词）。
写作业 / 论文场景**只出提纲不代写正文**，这是代码里的分支（场景对象上的标记），不是提示词里的一句请求——别改成一句话软约束。

**`brainstorm.html` + `brainstorm.js`**
三台机器右上角切换：
- **老虎机**（默认）：三轮各停一格直接拼句，不过模型所以瞬时。可锁、可就地改字、可留到墙上。
- **举牌**（`mode: 'auct'`）：8 条上桌，2 次举牌 2 次换批。举中是承诺，当场展开 3 个做法挑 1 个。数据在 `state.auct = {items, bids, redeals, done, phase, exp}`（`phase` 是 `lots` / `expand`，`exp` 是展开台的三选一）。
- **反转**（`mode: 'part'`）：5 组「默认 ||| 反过来」，点一下翻。数据在 `state.part = {pairs[{t,rev,on}], result, stage, fallback}`——`fallback` 为真表示这五条是通用默认（没接模型），页面上要说出来，不能假装是照用户那句话找的。一条没翻时主按钮禁用（拼出来就是老办法）。

想法墙：拖动排序、就地改、单条删、两条焊一起、合成提示词、**直接做出来**（跳过提示词）。
墙上任何一条都能「翻这条 / 带首页去」——这是三台机器互补的地方。

**`arena.html`**
两种比法（直接干活 / 比提示词写法）、帮我挑（关键词 + 历史战绩推三个跨厂商模型）、按维度打分、Elo（两份榜分开算）、单栏重跑、历史回放与导出。

## 5. 改代码必踩的坑

每条都是真踩过的，不是假设。

**① 事件委托用宽类名，后来加的元素会被一起网住。**
`.chip` 被 `refine` 和出图工坊同时绑定，新增的微调按钮一按就触发两个动作；`.modes` 让糖果主题把首页选中态刷成白底白字。
**规矩：委托的选择器必须是「只有它有」的东西**——`[data-r]` / `[data-g]` / `[data-bid]` / `[data-opt]` / `.ppair`，不要用 `.chip` `.modes` `.spark` 这种通用类名。

**② 外观只改 `theme.css`，页面的 `<style>` 只管布局。**
三个页面都在 `</style>` **之后**才 `<link rel="stylesheet" href="/theme.css">`——同特异性，后来者赢。顺序反了整套主题静默失效（不报错，就是不生效）。
新增一套配色：`theme.css` 里加 `html[data-theme="xxx"]{...}` 再补一个 `html[data-scheme="dark"]` 变体，然后 `theme.js` 的 `LIST` 加一行。

**③ 别用正则批量替换 `@media (prefers-color-scheme:dark)`。**
批量替换会把 `:root{` 变成 `html[data-scheme="dark"] :root{`——**后代选择器匹配不到 html 自己**，整套暗色变量静默失效。必须是 `html[data-scheme="dark"]{`。

**④ 新增文件必须同步打包白名单，否则分享包白页。**
打包脚本**不在这个仓库里**，在 `C:/Users/13704/Apps/_build/mkshare.py`（`FILES` 白名单）和 `mkzip.py`（`NAMES` 白名单）。加一个 js 文件却忘了加白名单，用户解压后打开就是白页——`theme.css` 上踩过一次。

**⑤ 流式一旦吐了第一个字，就不能再换家。**
判据是**字节**不是响应头。用 `FA.cutFail` 归成 `fatal`，宁可报错也不要让用户看见重复的两段。

**⑥ `download()` 里立刻 `revokeObjectURL` + `removeChild` 会被判成取消下载。**
改成 30 秒后再收尾。

**⑦ 先 navigate 再写 `localStorage` 会被 `beforeunload` 的自动存档覆盖。**
要预置状态，必须在同一 origin 的**上一页**写好再跳。

**⑧ 流式解析要按 `\n\n` 切事件、`TextDecoder` 传 `{stream:true}`。**
网络包边界和行边界不对齐，一个中文字符可能被切成两半。这个已经做对了，别退化。

## 6. 验收

**11 个脚本已经能直接跑、全绿，剩「一键回归」没收尾。**
`tests/legacy/` 有 12 个文件和一份 `INDEX.md`，外加两个公共底座：`tests/lib/env.js`（路径探测、等就绪、子进程日志）、`tests/lib/cdp.js`（20 行 CDP 客户端）。路径已全部收敛到仓库内，`./nodejs/node.exe tests/legacy/t7.js` 直接能跑；规矩写在 `INDEX.md` 第 2 节。

原来它们在 `D:/workbuddy任务/2026-11-26-10-04-55/tmp/`（仓库外，AI 助手看不见），2026-11-28 搬入；同日把 12 个脚本共有的两颗雷（固定 `sleep` 等就绪、`stdio:'ignore'`）排掉，收敛进 `env.js`，11 个脚本复跑两轮全绿，断言一条没动（提交 `d14049e`）。

**正在进行的整理（Codex 接手，进度如下）：**
- ✅ 抽 `tests/lib/cdp.js` —— 已抽出，但**只改了 `doc-format.js` 一个**去 require 它；其余 9 个脚本（export/fallback/index-fb/mach/make/stage/t7/t8/theme-ui）还各带一份 `function cdp(` 没抽。
- ⬜ 写串行 runner，挂到 `package.json` 的 `test` 脚本。
- ⬜ 并行化（假上游端口走 env）。

接手前先 `git status`：当前工作区有 `tests/lib/cdp.js`（未提交）和 `tests/legacy/doc-format.js` 的改动（含一个首行 BOM，无害但要清掉）。这三步都只动 `tests/`，产品代码一行不动。

| 脚本 | 覆盖 |
|---|---|
| `sc-test.js` | 首页主流程：场景切换、7 问、生成、结果面板 |
| `t7.js` / `t8.js` | 脑洞页基础流程、想法墙增删改 |
| `make-test.js` | 成品区：渲染、只发一次请求、再写一版、四个微调、微调不误触、论文场景变提纲、旧成品清空 |
| `export-test.js` | 导出：三项菜单、md/Word/PDF 都真的发起下载、pdf 文件头与 DCT、内容落盘校验 |
| `mach-test.js` | 举牌 + 反转：上桌、举牌扣点、展开三选一、上墙、换批扣次数、翻与翻回、刻度、刷新保留、无模型降级 |
| `fallback-test.js` | 兜底路由：429 换家、冷却真挡住第二次、401 只发一次、500 继续、fail-open、cut 不重试 |
| `index-fb-test.js` | 极简版 7 问：主模型拒答 → 换备用 → 没掉进预设题库 |
| `doc-format.js` | 块解析、docx 结构（粗体 / 等宽 / 标题层级） |

**改完代码至少手动跑一遍相关脚本**，别只看「看起来对」。

两个环境上的坑：
- 这台机器的**无头 Edge 下载一律 canceled**（`Browser.setDownloadBehavior` 在 browser / page 两级都设过都不行）。导出验证要拆两步：`Page.downloadWillBegin` 证明发起了下载，再把 blob 转 base64 回传落盘验内容。
- 无头 Edge 的 `--screenshot` 不产出文件，必须走 CDP `Page.captureScreenshot`。

## 7. 发布流程

改完代码**必须**按顺序走完，否则用户手上的包和仓库不一致：

1. 同步三处（仓库只是其中之一）：
   - 仓库：`C:/Users/13704/Apps/prompt-first-aid/`
   - **运行目录**：`C:/Users/13704/Apps/提示词急救站/`（用户真正双击的地方）
   - 桌面源码包：`C:/Users/13704/Desktop/提示词急救站-源码/`
2. 重打两个包：`cd C:/Users/13704/Apps/_build && python mkshare.py && python mkzip.py`
3. 校验三处 md5 一致
4. 提交，并推本地镜像：`git push backup HEAD`

**没有公开 remote**（GitHub 从这台机器连不上）。`push.bat` 是留给用户自己推 Gitee 的，别改它，也别替用户执行。

`server.log` / `launcher.log` / `nodejs/` 都不进仓库（见 `.gitignore`）。

**但这台机器的 PATH 里没有 `node`。** 别去找系统 node，仓库根下的 `nodejs/node.exe`（v24.22.1）就是它，`.gitignore` 只是不给它进 git，文件一直在：

```bash
./nodejs/node.exe -v
cmd //c "nodejs\\npm.cmd -v"
```

起子进程一律用 `process.execPath`，别写 `spawn('node', ...)`。细节见 `tests/legacy/INDEX.md` 第 0 节。

## 8. 已知问题，不是 bug

动手前先看清楚，这些是**决定**，不是疏漏：

- **`arena.html` 不接 `FA.run`** —— A/B 比稿需要真实失败（第 1 节 ④）
- **PDF 文字不可选中** —— 零依赖换来的，菜单里已如实标注
- **`index.html` / `arena.html` 是单文件**（3000 行左右）—— 拆开要改构建或加模块加载，与零依赖冲突
- **不做自适应评分 / 不做策略选择器** —— 用户手里一个 Key 一两个模型，统计量不够，评分只会让行为忽好忽坏。静态顺序 + 冷却就够了
- **兜底链不预填备选模型名** —— 猜错模型名会变成「换到另一个 404」，看着像生效了其实没有。只提供输入框，用户填
- **`fallback.js` 的冷却表在内存里，重启清空** —— 符合「解压即用」，不需要数据库

## 9. 提交约定

- commit message 用中文，说清**为什么**改，不只是改了什么。出现了非显然的取舍，把它写进 message 里。
- 一次提交只做一件事。修 bug 和改功能别混在一个 commit。
- 改完 `brainstorm.js` / `fallback.js` / `export.js` 至少跑 `node --check`；改 `index.html` 的内联脚本，要把 `<script>` 里的内容抽出来单独 `node --check`（`index.html` 的内联脚本挂了整页白屏，而且不报错）。

## 10. 待办（已知且未做）

按优先级：

1. **把 `tests/legacy/` 整理成一键回归（进行中）** —— 路径收敛和排雷都已做完（第 6 节），剩三件：把 `cdp.js` 抽到其余 9 个脚本、写串行 runner 挂 `npm test`、并行化。顺序与约束见第 6 节。这是最有价值的一件事。
2. **修 README 过时的那四段** —— 见第 2 节。
3. **打包白名单自检** —— 比对仓库里的 `.js` / `.html` 和 `mkshare.py` 的 `FILES`，缺一个就报错。
4. **P2**：想法墙多选一起比稿（现在只能两条焊一个）。
5. prompt 前缀缓存命中率只有 30%，system prompt 每次都在变，有优化空间。

不用做、也建议别做的：路由策略选择器、多模态输出（出图 / 出网页）、引入任何 UI 框架。
