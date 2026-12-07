<div align="center">

# Prompt First Aid 提示词急救站

**Ask first. Then write.**

Before generating any prompt, it completes your half-formed request with 7 structured questions.

`Vanilla JavaScript` · `Zero-dependency Node server` · `Local-first` · `Your keys stay on your machine`

<img src="docs/main.png" alt="Main screen: pick a scenario, say it plainly, start refining" width="100%">

</div>

---

## What this is

You tell an AI "make me a PPT," and it hands you 10 pages in an academic style, full of content you never wanted. You delete half of it, then rewrite it yourself.

The problem isn't that the model is dumb. **It's that you're carrying a head full of unspoken requirements** — who it's for, how long, what style, what must NOT appear — and the model can only guess. When it guesses wrong, you start over.

This tool changes that step:

```
Other tools: you say one line → it rewrites → gives you a prompt
This tool:   you say one line → it asks you back → you confirm → then it writes
```

That middle step is the whole difference. **Other tools guess for you. This one lets you speak for yourself.**

## Core mechanism: 7 questions × 5 options

After you type one line, it doesn't generate immediately. It asks you 7 questions first, each with 5 concrete options plus a free-text blank.

| Design choice | Why |
|---|---|
| Exactly 7 questions | They map to 7 information dimensions: goal, audience, length, style, structure, material, constraints. One fewer and something stays a guess; one more and users get annoyed |
| 5 **concrete** options each | When the model asks freely ("what style do you want?"), users still can't answer. Swapping fill-in-the-blank for multiple choice turns "thinking" into "recognizing," dropping the answering cost by an order of magnitude |
| Skipping is allowed | Don't want to answer? Just skip. It won't stall, and it won't nag you for the ones you skipped |
| Results page lists "what it decided for you" | You see "it chose 8 pages, formal style," and you can go back if that's wrong — instead of discovering it only after the result arrives |

## Voice input

There's a microphone in the top-right of the input box. Tap to start speaking, tap again, and the text lands at your cursor.

**All four input boxes have it**: the home prompt box, the home image/video box, the brainstorm starting point, and the Arena's "what are we comparing."

**By default it uses the browser's built-in recognition** — free, no key, no third-party service. It types as you speak, faster than record-then-upload.

- The browser's recognition is provided by the vendor: Edge goes through Microsoft, Chrome through Google. Use Edge in mainland China; Chrome's route doesn't connect there
- 60 seconds max per clip; pauses don't cut it off
- You can switch to a second mode in "Model & voice settings": record to a 16 kHz mono WAV and hand it to any model you've connected (any provider supporting `/audio/transcriptions`, billed per provider). Brainstorm and Arena always use browser recognition, no quota cost
- The recording lives only in memory and is discarded after recognition — nothing is written to disk

## Do tasks & compare models

On the home page, "Do a task" lets you type requirements directly or write your own plan. "Give me ideas" generates three options; clicking one only updates a local draft. Click "Generate division plan" to review the division, adjust which model runs each part, then "Start execution." The finished artifact returns to this page for further discussion or revision.

The "Compare models" button in the top bar is for side-by-side comparisons, judging winners, and viewing history. "More ways" tucks away the slot machine, signs, reversal, and the idea wall. Click "Use this plan" on an idea to carry it back into a task.

## The three prompt modes

| Mode | Input | Output |
|---|---|---|
| **Write prompt** | One plain sentence | A fully-structured text prompt |
| **Image prompt** | The picture you want | A prompt you can paste straight into an image model |
| **Video prompt** | What you want to move | A prompt containing scene / action / lighting / camera movement |

Image and video prompts aren't "the same meaning reworded" — they're **written in the target platform's own syntax**:

| Platform | What it does |
|---|---|
| Generic | Subject → detail → environment → lighting → composition → style → quality, layered phrase by phrase |
| Midjourney | Forces English, auto-appends `--ar 3:4 --v 6` |
| Stable Diffusion | English positive prompts, **plus a separate negative prompt** |
| Jimeng · Doubao | Short Chinese sentences, no English tag-stacking |
| Kling / Jimeng / Runway · Sora | Four sections: what's in the scene → what moves → environment/lighting → how the camera moves |

Video mode adds a **camera** option row (fixed / slow push-in / orbit / follow / handheld / time-lapse) — these get written into the prompt body, because video models can't read a purely static description.

After generating, you can toggle Chinese/English (image models are often more sensitive to English), or hit "more specific / cleaner / change lighting / change camera" to rewrite the whole thing rather than appending a sentence.

> **It doesn't generate images or video.** That's deliberate: once it can output images directly, the success metric becomes "does the image look good" instead of "is the prompt accurate." It only exists to make the words right.

## The other two pages

**Brainstorm** (`/brainstorm`) — for when you have no idea at all. Three machines, switch in the top-right.

**Slot machine** (default) — three reels, each governing one dimension:

| Reel | Governs | Example contents |
|---|---|---|
| Scale | Push the scale to absurd and the problem reveals itself | "Make only 30, sell out and stop" / "Big enough to fill the whole street" |
| Rule | Add an artificial barrier; the barrier itself is the idea | "You must haggle before you can buy" / "Hand over one item to enter" |
| Twist | The rule that shouldn't hold but somehow does | "Price depends on how much you can praise it" / "No talking allowed the whole time" |

One spin stops each reel on one cell and combines them into a sentence instantly (no model involved). Cells you like can be locked so only the other two spin; the resulting sentence can be edited in place (change "90%" to "80%"), and both "keep" and "let the model write it" honor your edit. Spin something too good to lose? Hit "keep" to pin it to the wall.

**Spin as many times as you want** — no limit. Connected to a model, the reels regenerate a fresh set tailored to your topic, each cell hugging your subject; unsatisfied? Hit "rebuild reels." With no model, it uses a generic library and still spins, just unrelated to your topic.

**Signs** show 8 ideas per batch, refreshable anytime. A picked idea expands into 3 concrete actions; pick one to add to the wall.

**Reversal** shows 5 default assumptions and their opposites. Flip at least one to combine the selected assumptions into a new direction.

The idea wall supports sorting, editing, deleting, welding two ideas together, generating prompts, and generating finished artifacts exported as Markdown, Word, or PDF. "Write it out directly" under the home prompt likewise generates, refines, and exports.

**If your starting point mentions a name it doesn't know** ("make a game like Mochi Park," but it hasn't heard of Mochi Park), the entries degrade to stuffing the words "cat" and "park" together — looks on-topic, but it's all nonsense. So:

1. When the starting point contains book-title marks, quotes, or patterns like "similar to / like / referencing X," the page extracts the name first;
2. **It looks it up before starting** — the local service fetches public search results (`GET /api/lookup`, no key needed, doesn't touch your quota) and compresses "what it is" into one line, e.g. "a multiplayer co-op game to play with friends; you control a soft pixel kitten… (originally PICO PARK)." Found? It starts immediately, **you type nothing**;
3. The looked-up line is pinned on the page; wrong? Hit "edit." Don't want it? "Go literal" — asked once, never again;
4. Only when it genuinely can't find it (made-up or too obscure) does it ask you — you can answer or just go literal;
5. This step needs network and sends **only the extracted name** to the search engine (never your full sentence). Offline is fine: it just asks, or goes literal;
6. The most common failure here isn't an error, it's **silent failure**: a search site changes its layout, the API still returns 200, the page still renders blank, and you just think "this tool can't even look up a name." So 5 seconds after startup it runs a real test with a known word (Stardew Valley), checking not just connectivity but whether the result actually describes it; the result goes to `server.log`, viewable anytime at `GET /api/health`. On real failure, the page says plainly whether it's "lookup can't read the page" or "lookup is blocked" (CAPTCHA), instead of a blanket "not found" — which would make you doubt your own memory. Search sites also rate-limit: too many quick lookups and several will serve CAPTCHA pages or irrelevant results. So when the three main engines (360 / Sogou / Bing) all fail, it tries Toutiao search as a last resort — different anti-abuse system, often still works; this path only runs on failure, adding zero latency normally. When it truly can't find it, wait a few minutes and hit "search again"; the self-check also backs off on a 1/5/20-minute schedule rather than hammering.

Asking the model "what is this" is useless — it'd rather make something up than admit it doesn't know. So the order is: **search first, ask the human only if that fails.** Connected to a model, it also writes a line "I'm treating it as…" so a wrong guess is visible at a glance.

**You never answer a single question** — just one judgment: "this I want / don't want." There's also a "give me a weird task" button for when you can't even think of a starting point.

<img src="docs/brainstorm.png" alt="Brainstorm: interface preview (early version)" width="100%">

**Arena** (`/arena`) — hand the same task to several models and see whose output is most usable.

**Two ways to compare** (toggle at top):

- **Do the task** (default) — give one concrete task ("organize this data into a table, then write a 300-word conclusion"), three columns each actually do it and deliver a result. You pick the most usable; judging dimensions are "met the requirement / directly usable / quality passes"
- **Compare prompt wording** — the same sentence, several models each write a version. This tests **model differences**, not prompt quality, so it's demoted to a reference entry, not a main feature

**"Don't know who to use? Pick for me"** — tell it what you're doing, and it recommends three models from **different vendors and different model families** based on task keywords (code / copy / long-form / structure / reasoning / image) plus your actual win records here, with one-click "start with these."

- **Real cross-vendor PK**: each column independently picks a provider and fills its own key (Zhipu vs SiliconFlow vs DeepSeek on the same stage), no longer locked to one vendor
- **Dimensional scoring**: not just "which is best" — score 1–5 on three dimensions; results editable in place, scores sync to records after judging
- **Draw / both bad**: when both versions are mediocre, you're not forced to pick a winner, so fake wins/losses don't pollute the ratings
- **Elo leaderboard**: beating the strong gains more, losing to the weak loses more; "task" and "prompt-writing" are **separate boards, no cross-contamination**
- **Single-column rerun**: if one column times out or errors, only that column is redone; others' results and quota stay
- **Match history**: keeps the last 100 rounds, warns when storage is tight, lets you flip back to the inputs, each version's output and scores, and export as Markdown / CSV

<img src="docs/arena.png" alt="Arena: side-by-side model comparison + leaderboard + history" width="100%">

## Change the theme

There's a small palette in the far right of the top bar. Seven themes, applies instantly — all three pages at once, and it persists across restarts. Stored in browser local storage (`po:theme`), cleared back to Cloud White if you wipe site data.

| Theme | Look | Suits |
|---|---|---|
| **Cloud White** (default) | Pure white, gray cards, blue primary button | The clean Feishu / Notion white — never wrong |
| **WeChat Green** | Light gray, white cards, WeChat-green buttons | Instantly familiar |
| **Apple Blue** | Light gray, system blue, soft corners | That iPhone-settings feel |
| **Warm Rice & Orange** | Warm off-white, ochre buttons | Softer than pure white, easier on the eyes |
| **Cyanotype** | Cool white, Prussian blue | Rational, trustworthy, for work docs |
| **Mint Soda** | Light mint, navy, pill corners | Fresh, youthful |
| **Graphite** | Neutral dark gray, a touch of green, constant dark | When you want dark even if the system is light |

Light/dark follows the system by default — every light theme auto-darkens under system dark mode. Only "Graphite" is constant dark: no matter the system, it stays dark, because its whole point is "I want black."

**To add another**: no need to touch the three HTML files — copy a `html[data-theme="xxx"]{...}` block in `theme.css` (plus a `[data-scheme="dark"]` variant), then add a line to `LIST` in `theme.js`. A theme is basically a dozen CSS variables; the personality differences (corners, button thickness, fonts) go in a small patch. The brainstorm slot-machine housing is fully variable-driven, so new themes auto-fit with no extra work.

Title fonts are sans-serif (`--sans`), matching mainstream software; swap a theme's `--serif` to go serif.

## Quick start

### Option 1: Run directly (Node 18+)

```bash
git clone https://github.com/shijinjin1234567890-cmd/tishici.git
cd tishici
node open.js
```

`node open.js` starts the local server and opens an app window with no address bar. To just start the server:

```bash
node server.js       # or npm run serve
# then open http://127.0.0.1:4010 in your browser
```

### Option 2: Double-click (Windows)

The repo deliberately **does not include the Node runtime** (~90 MB, a binary black box that doesn't belong in version control). Two cases:

- **Node 18+ already installed** → double-click `start.bat`; it finds system node and starts
- **Sending to someone who won't install anything** → drop a `node.exe` into `nodejs/`, then double-click `launch.vbs` (no console) or `start.bat` — a fully portable green build. This directory is in `.gitignore` and won't be committed

> When sharing, the zip renames `launch.vbs` to "double-click to open.vbs" and `start.bat` to "command-line start (only when something breaks).bat," plus a `使用说明.txt` — the recipient knows what to click without reading the README.

### Option 3: Host as a plain web page

`index.html` / `brainstorm.html` / `arena.html` are pure static pages, but they **need `server.js` (or your own backend) to provide the `/api/chat` forward** — browsers can't reach model APIs directly due to CORS; that's what this server solves.

## Configure models

On first open, click "Model not configured" in the top-right, pick Zhipu, and enter your key.

- **Free**: Zhipu `glm-4.7-flash` is a free text model, subject to Zhipu's open platform limits
- **Universal**: any OpenAI-compatible endpoint works — fill in `baseURL` + `apiKey` + `model` (DeepSeek, Moonshot, SiliconFlow, local Ollama all work)
- **Stored locally**: keys live in your browser's persistent storage; requests go through the local service straight to the provider, **never through any third-party server**

## Quota check

Next to the model button in the top bar is a battery icon showing your remaining balance (e.g. `¥19.94` for Zhipu). Click for details: cash / bonus / voucher / cumulative spend, tokens used, and resource-pack remaining and expiry. Auto-checks on page open, no repeat within 10 minutes.

The check goes through the local `/api/quota`, querying three endpoints (Zhipu balance, account report, package quota) and using whichever has a value:

| Provider | Endpoint | Result |
| --- | --- | --- |
| Zhipu | `/api/paas/v4/users/me/balance` | Cash / bonus / voucher / tokens used / resource packs |
| Zhipu | `/api/biz/account/query-customer-account-report` | Balance / recharge / bonus / cumulative spend |
| Zhipu | `/api/monitor/usage/quota/limit` | Package window (Coding Plan) |
| DeepSeek | `/user/balance` | Total balance / bonus / recharge |
| SiliconFlow | `/v1/user/info` | Bonus / recharge |

> These endpoints aren't in public docs — they were extracted from each vendor's own console requests, and fields can change anytime. That's why the popup keeps an "endpoint raw response" section, so you can see the original when fields don't match.

## Project structure

```
prompt-first-aid/
├── index.html        Main page: three modes + 7-question flow + results panel
├── brainstorm.html   Brainstorm: slot machine / signs / reversal + idea wall + synthesis
├── brainstorm.js     All brainstorm logic (3000+ lines split out of the HTML, cache-friendly)
├── arena.html        Arena: do-task / prompt-comparison + model recommendation + scoring + Elo + history
├── server.js         Local server: static hosting + /api/chat streaming forward + /api/asr + /api/quota + /api/lookup + /api/health + idle self-exit
├── fallback.js       Model fallback and streaming response reading
├── export.js         Markdown / Word / PDF export
├── theme.css         Seven themes (Cloud White / WeChat Green / Apple Blue / Warm Rice & Orange / Cyanotype / Mint Soda / Graphite), shared by all three pages — change theme in this one file
├── theme.js          Theme switching: writes the chosen theme into <html data-theme>, light/dark into data-scheme
├── guard.js          Single-window guard: auto-closes duplicate windows
├── open.js           Launcher: probe → start server → open app window (opens a help page if it can't start)
├── launch.vbs        Hidden-console bootstrap (Windows)
├── start.bat         Backup entry (bypasses vbs, shows errors)
└── assets/icon.svg   Icon source
```

## Technical implementation

**No framework, no build step, no runtime dependencies.** Three pages of vanilla HTML / CSS / JavaScript; the server uses only Node built-ins. This is in service of the "double-click to run" positioning — a build chain means the user must first set up an environment.

A few things that genuinely took effort:

**① SSE streaming parsing**
The upstream returns `data: {...}` pushed line by line, but network packet boundaries don't align with line boundaries, and one Chinese character can be split in half. The implementation maintains a buffer, splits events on `\n\n`, and decodes with `TextDecoder` using `{ stream: true }` so incomplete multi-byte characters stay cached until the next packet.

**② A reverse proxy must pipe, not buffer**
Buffer the upstream response before forwarding and streaming is gone — the user waits for the whole generation before seeing the first character. So `/api/chat` connects directly to the upstream response stream: no buffering, no rewriting, no re-encoding.

**③ Single-window guard**
`chrome --app=` opens a new window every click — seven clicks, seven windows. The fix uses `BroadcastChannel` so windows probe each other, each carrying its creation time; the earlier one stays and calls `window.focus()`, the later ones close. The hard part is **refresh must not misclassify itself as a duplicate** — `window.name` marks the difference between "same window reopened" and "another window opened." Essentially a simplified leader election.

**④ Server idle self-exit**
The page sends a heartbeat every 30 seconds; when all windows close and no one visits for over 10 minutes, the process exits on its own, leaving no background daemon.

**⑤ Startup failure must speak plainly**
`open.js` `require`s `./server.js` in the same process, so if the port is taken and the server just `exit`s, the user sees "double-click, nothing happens." Now `server.js` exposes `start()` and `reject`s on failure, letting the launcher decide: if the port is occupied, write an explanation page and open it in the same window — "check the taskbar for an old window / kill node.exe / double-click the bat to see the error." Error code, port, and log location are all in there.

**⑥ Why record to WAV in the front end**
`MediaRecorder` emits webm/opus, and vendors differ in which container formats they accept. So after recording, it `decodeAudioData`s to PCM, manually downsamples to 16 kHz mono, and prepends a 44-byte WAV header. A hundred milliseconds of work buys "works with any vendor."

One pitfall hit along the way: `decodeAudioData`'s callback and Promise **each fire once**, so a naive implementation closes the `AudioContext` twice and logs `Cannot close a closed AudioContext` — hence a one-shot guard.

## Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `PO_PORT` | `4010` | Listening port |
| `PO_IDLE_MS` | `600000` | Idle time before exit (ms); set to `0` to disable self-exit |

## Known limitations

- **Platform syntax is enforced via system prompt; models occasionally disobey.** Pick Midjourney and a few Chinese characters may slip in. Hit "another version" or hand-fix a word or two. Parameter parts (`--ar`, negative prompts) are front-end assembled, not left to the model.
- **Browser recognition depends on the browser.** Edge reaches Microsoft's service, usable in mainland China; Chrome goes through Google — no response is normal, switch to Edge. Firefox has no such API and auto-falls back to model recognition.
- **The model-recognition path costs money.** It goes through providers' `/audio/transcriptions`, billed per provider (SiliconFlow's SenseVoice is currently free, Zhipu `glm-asr` ~0.06 yuan/min). Zero balance means rejection. To avoid cost, stick with default browser recognition.
- **Voice only hooks in where input "just started"**: the two home boxes, brainstorm's starting point, and Arena's "what are we comparing." To edit a sentence after writing, use the keyboard — result boxes and wall entries have no voice.
- **Cross-vendor Arena comparisons need separate keys.** Each vendor's key isn't interchangeable; comparing three vendors means three keys (in each column's gear, stored only locally). Comparing different models of the same vendor shares one key. "Pick for me" tries to leave you a seat with a key already configured, so you don't need three brand-new keys.
- **"Pick for me" is a prior + your record, not an authoritative benchmark.** Profile scores are rough impressions from each vendor's public reputation, stored in `model-pool.js`; each judgment you make nudges recommendations toward your taste. More rounds = more tuned to you, but don't read it as a leaderboard.
- **Arena scores are recomputed from history**, so deleting a round in history also changes the board — this way re-judging and deleting never miscalculate.
- **Quota endpoints are unofficial.** Zhipu's balance, resource packs, and package quota aren't in public docs; fields track the console. When a lookup fails, check the "endpoint raw response" at the bottom of the popup and fix the field names in `digestQuota()` accordingly.
- **Windows-first.** `open.js` hardcodes a few browser paths; on macOS / Linux use `node server.js` then open a browser manually. The core logic is cross-platform.
- **The launcher may trigger SmartScreen.** `launch.vbs` hides the console window; on first run after unzipping a downloaded archive, Windows warns "protected your PC" — click "More info → Run anyway."
- **Don't casually change `PO_PORT`.** Config, idea wall, and match history live in the browser, and `localStorage` is isolated by "protocol + domain + port." Changing the port is like a brand-new site — previously stored keys and records "disappear" (they're still there; change back and they return). So when the port is taken, the program doesn't auto-switch; it tells you to resolve the conflict.

## Relationship to the upstream project

This project started from [`linshenkx/prompt-optimizer`](https://github.com/linshenkx/prompt-optimizer) — a fully-featured prompt optimizer. Using it, I found it targeted "people who already understand prompts," so I rebuilt the interaction layer, changing "give the result directly" to "ask first, then give," and added video prompts and platform-syntax adaptation it lacked.

**This repo's code is an independent implementation and contains no source code or resource files from the upstream project**, hence the MIT license. For the upstream project's full feature set, use the repo above.

## License

[MIT](LICENSE)
