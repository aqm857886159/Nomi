# I-fullcheck-run3 · 全量体检第三段：在当前主线上把每一屏截图、每个能点的东西点一遍，并和 12-05 第二段逐屏对比

目标：用户 12-18 原话「按照我们所有的功能，所有的页面，然后去做一遍截图，然后去研究所有的交互……看一下有没有哪些需要去迭代优化的」。
要的结果：协调能据此给每个功能定「留 / 改 / 观察」，排进下一版。具体交三样：
1. 当前主线上每一屏的截图（三个世界 × 中英文）；
2. 每个能点的控件点没点到、点了有没有反应、有没有报错，排版和无障碍有没有问题；
3. 和 12-05 第二段比，哪些变好、哪些变坏、哪些是新屏。

本任务**只跑现成的探查器、只写仓库外的证据**，产品代码和测试代码一行不改。
声明：纯测试（只运行 tests/ux/fullcheck/ 下现成的探查器，src/、electron/、tests/ 一行不改，所以没有「量到它的走查」要补跑）。

## 范围

- 只运行：tests/ux/ui.mjs、tests/ux/fullcheck/explore.mjs、tests/ux/fullcheck/report.mjs。
- 只写：<本机路径> 下的证据、复制改过的 tools 脚本和报告。

## 目标合同

- **依赖结果的一方：** 协调。它据此更新功能去留页、排下一版，最终受益的是创作者。
- **「什么都不做」必须红：** 交回的 coverage.json 每一格都要有三个世界的行数；任何一格缺世界，或某屏截图是白屏 / 语言不对，就算没完成。
- **「全部拦下」必须红：** 不能用「没到达」「弹层后面」把控件整片跳过。中文 1100 某世界的没到达数，超过 12-05 同格两倍就停下报原因（12-05 基数见 <本机路径> 的表）。

## 做法（全部用现成的东西）

- 驱动：用 verify-nomi 技能的常驻驱动 `node tests/ux/ui.mjs`（up → goto <功能名> → snap / read），不另写驱动脚本。探查器 `tests/ux/fullcheck/explore.mjs` 就是这只驱动的客户端，它的用法见文件头。
- 每格三个世界依次跑，命令照 <本机路径> 的写法。把里面的 `RUN=` 改成本次目录 <本机路径> 是协调的文件，不要改原件**，复制一份到 run3/tools/ 再改。world.sh 同理。
- 要跑的格：
  - zh-light-1100、en-light-1100：先 explore 模式（`--known-popups` 指向 run2 同语言格），再 steps 模式（每个新手必会功能一步一张图，`--steps-out` 落到 run3/<格>/steps/）；
  - zh-dark-1100、zh-light-700：只跑 scan 模式。
- 汇总：`node tests/ux/fullcheck/report.mjs --run <run3> --inventory-dir <本机路径> --cells zh-light-1100,en-light-1100,zh-dark-1100,zh-light-700 --baseline <本机路径> --baseline-cell zh-light-1100`。
- 清单：用 <本机路径> 12-05 起新增或删掉的屏（比如任务卡删除、模型页 v3）在报告里单列「清单没有 / 清单有但屏上没有」，不用自己补清单。
- 每一段命令都套 gates 锁：`python3 scripts/with-gates-lock.py -- <命令>`；或者先 `bash <本机路径>` 拿锁。用 `--budget-ms 480000` 切段，断点续跑。
- 安静模式跑，不抢前台。

同类产品：全量 UI 普查这件事，现成的是 Playwright + axe-core（我们已经在用：tests/ux/fullcheck/axe-screens.mjs、cdp.mjs）；我们自己唯一的主人是常驻驱动 tests/ux/ui.mjs 和探查器 tests/ux/fullcheck/explore.mjs（文档出处：.agents/skills/verify-nomi/SKILL.md）。
我们哪里绕开了它：不绕开，本线只当这两样的用户。

调用方：不改已有函数的行为（见下）。本线只运行现成脚本；数法 `git grep -l "fullcheck/explore.mjs" -- tests scripts`；共 0 个文件被本线修改。

| 调用方 | 靠它什么 | 改后会怎样 |
|---|---|---|
| （本线只运行） | — | 不改 |

删掉：不选。本线只采证，不删功能；功能去留由协调汇总后交用户。

## 工作区

- 你在独立工作树里（派时 isolation: worktree）。从最新 origin/main 起分支 `claude/fullcheck-run3`，再 `pnpm install`、`pnpm run delivery:preflight`。`pnpm run build` 之前再 `git fetch origin && git merge --ff-only origin/main` 一次（#2057 删任务卡可能刚合入，要把它带上）。构建套 gates 锁。
- 报告里写清本次跑的主线提交号（完整 SHA）。

## 自验

- 设计卡 ★9 每条反例改坏 → 红、还原 → 绿，日志进报告：本线是纯测试、不改代码，这一条换成「探查器单测在本提交上跑一遍 + 每个结论指到截图或 jsonl 行」。
- 证据亲眼看：每格每世界至少 Read 2 张截图（library 一张，canvas 或 agent-panel 一张），写清画面上实际是什么、语言和明暗对不对。
- verify-line-meter：交回前跑 `node scripts/verify-line-meter.mjs <本机路径>`，结果贴进报告（期望现写驱动脚本 0 个）。
- 单测：`node --test tests/ux/fullcheck/*.node-test.mjs` 跑一遍，确认探查器在这个提交上没坏，结果写进报告。
- data-* 标记：本线不改元素，报告写「未改 data-* 元素」。
- eslint：本线不改代码，报告写「不改代码，不跑 eslint」。
- 推送前快检：本线不推送，报告写「不推送，不跑 pre-push-contracts」。
- PR 判据：本线不开 PR，报告写「不开 PR，不跑 check-pr-judgement」。

## 不碰

- src/、electron/、scripts/、tests/ 下一切文件。探查器坏了就停，报协调，不自己修。
- 付费那一套（`_paidRun.mjs`、`*.paid.mjs`），不设 NOMI_SPEND_OK，一分钱不花。connected 世界用的是驱动自带的假 APIMart，不装真钥匙。
- 用户真实资料：`~/Library/Application Support/Nomi`、`~/Documents/Nomi Projects`；不打开 /Applications/Nomi.app。
- 每条命令前加 `env -u TIKHUB_API_KEY -u DEEPSEEK_API_KEY`。
- 不用 pkill / killall，只按确切 PID 收自己起的进程；不用菜单「退出」。
- 不碰别的工作树：agent-a5704198ef3530db5、agy/*、~/.codex 下的。
- 不推送、不开 PR、不 force-push、不用 --no-verify。

## 停点

- 一分钟负载 ≥10，或 `sysctl -n kern.memorystatus_level` <30：暂停，等降下来再接着跑。
- 磁盘剩余 <6G：停，报协调。
- 探查器在当前主线上起不来，或 goto 大面积失败：停，报协调，附第一条报错原文。
- 同一处改了三次还过不去：停，报协调。
- 看到会让创作者丢数据或多花钱的现象：截图存证，立即报协调。

## 交付

- 证据目录 <本机路径><格>/<世界>/，coverage.json 和 features-verdict-input.json 放在 run3/ 下。
- 报告写到 <本机路径> = 四格都跑完，报告 + 对比齐了。正文不超过 60 行，分四节：
  1. 跑了哪些格、各自行数 / 点了 / 没到达；
  2. 和 12-05 比变坏的（逐条：屏、控件、现象、截图路径）；
  3. 新屏和清单对不上的；
  4. 看到的产品问题，按「创作者会不会因此卡住、白花钱、丢东西」排序，每条一句加截图路径。
- 回给协调的消息不超过 8 行。
