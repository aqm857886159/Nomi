# W1-C-REPLAY：#1945 首次生图点击反馈（Windows 真机 A/B）

任务卡：`【Mac 协调】新任务卡 W1-C-REPLAY：用原来的探针复跑 #1945`。

## 一句话结论

**通过**：3 次冷启动里，#1945 每次都在点击后 39–48 ms 出现排队态（`role="progressbar"`），并且**真的把生成发出去了**（假供应商各收到 1 次 `POST /v1/images/generations`，3 次都出了 1 张图）。

但有一条要先说清楚：**在这台机器上，main 也没有卡住**。main 同样在点击后 75–84 ms 就显示「排队中」，主线程最长阻塞 144 ms，没有秒级停顿。所以这次能量到的真实差异只有两条：进度条的 ARIA 语义（main 0 个 → #1945 1 个），和点击到上游收到请求快了约 0.2 秒。

## 怎么跑

同一台机器、同一个驱动、同一条走法，只换构建产物：

1. 全新隔离实例（`up --locale zh --theme light --size 1440x900 --vendor fake-apimart`，中文亮色，空资料）；
2. `goto canvas-node image`：新项目 + 画布放一个图片节点；
3. 提示词区点击后填入固定文案「清晨的咖啡馆，木桌上放着一杯拿铁，阳光从窗外斜射进来，暖色调，电影感」；
4. 装一段页面内探针（记录 `pointerdown` 时刻、DOM 首次变化、`role="progressbar"` 或「排队中」首次出现、以及点击后的 longtask）；
5. 用仓库自带 `probe-latency` 发一次**真鼠标点击**（点 `aria:生成素材`），拿到官方的 `sawSpinner` / `sawProgress` / `firstFeedbackMs`；
6. 再读一次页面内探针的计时、截屏、等生成结束、核对假供应商收到的请求。

一次只点一次生成，每次都是新实例，不存在「已经不是第一次」的问题。不花钱：供应商全程是 `fake-apimart`。

- main：`0df69684b`，`pnpm run build` 成功（构建戳 `e669df79…`）
- #1945：`0d4a0967f`（CI 全绿的那个 HEAD），`pnpm run build` 成功（构建戳 `2e759357…`）

## main 三次

| 次 | 点击→首个 DOM 变化 | 点击→首个可见等待态 | 那一态是什么 | 探针 `sawSpinner` | 探针 `sawProgress` | 点击后主线程长任务 | 生成真发出去 |
|---|---|---|---|---|---|---|---|
| 1 | 0 ms | 75 ms | 文案「排队中」 | false | false | 137 ms | 是，出 1 张 |
| 2 | 1 ms | 84 ms | 文案「排队中」 | false | false | 144 ms | 是，出 1 张 |
| 3 | 1 ms | 84 ms | 文案「排队中」 | true | false | 141 ms | 是，出 1 张 |

## #1945 三次

| 次 | 点击→首个 DOM 变化 | 点击→首个可见等待态 | 那一态是什么 | 探针 `sawSpinner` | 探针 `sawProgress` | 点击后主线程长任务 | 生成真发出去 |
|---|---|---|---|---|---|---|---|
| 1 | 0 ms | 39 ms | `role="progressbar"` | true | false | 64 ms | 是，出 1 张 |
| 2 | 0 ms | 48 ms | `role="progressbar"` | true | false | 65 ms | 是，出 1 张 |
| 3 | 0 ms | 44 ms | `role="progressbar"` | true | false | 115 ms | 是，出 1 张 |

第 4 次单独做了一次「点击前后各数一遍进度条」的核对（`p1945-run1/`）：

- 点击前：`role="progressbar"` 0 个，`aria-busy` 0 个，正文没有「排队中」；
- 点击后（约 1.5 秒时读到）：1 个，`aria-valuemin=0`、`aria-valuemax=100`、`aria-valuenow=null`、`aria-label=排队中`、`aria-busy=true`，尺寸 340×340；
- 生成完成后再读：0 个（完成即卸载）。

## 上游到底收没收到

假供应商每次只收到 **1 次** `POST /v1/images/generations`，没有重复派发：

| | 探针命令开始 → 上游收到 POST | 次数 |
|---|---|---|
| main 三次 | 813 / 803 / 762 ms | 各 1 次 |
| #1945 三次 | 581 / 611 / 554 ms | 各 1 次 |

（这个数从 `probe-latency` 命令开始算起，里面含探针自己约 0.2 秒的取元素与派发开销，所以两边可以互相比，不能当成「用户感知延迟」。）

## 问题，按难受程度

**1. 官探针的 `sawProgress` 在 #1945 上也是 false，这条判据量不到东西。**
`tests/ux/ui-driver.mjs` 里的 `loadingHit()` 只看「变动节点本身」和「直接新增的子节点」，不往下遍历子树。React 一次插入的是整个等待面外层，进度条在它里面，于是探针判定不出来。证据：`p1945-run1/` 里同一时刻 `document.querySelectorAll("[role=progressbar]").length` 是 1，而官方探针回 `sawProgress:false`。
后果很实际：按探针字面，main 和 #1945 都是 `sawProgress:false`，**这条路子区分不出两个版本**。我用页面内探针（查 `[role=progressbar]` + 可见文案）才量到差异。建议后续这类判据用「DOM 里有没有 `role="progressbar"` 且 `aria-busy=true`」而不是依赖探针的 `sawProgress`。

**2. 「首次生图卡住、没有任何反应」在 Windows 这台机器上没有复现。**
main 三次都是点击后 75–84 ms 就看到「排队中」，点击后的 longtask 最长 144 ms，没有任何一次出现「点了没反应」。所以这次不能证明 #1945 修掉了一个用户能感知的卡顿；能证明的只有：进度条语义从不具备到具备，以及请求发出快约 0.2 秒。

**3. `sawSpinner` 两边都会偶发 true，不能当判据。**
main 第 3 次也是 `sawSpinner:true`。#1945 三次都是 true。这个字段命中的是任意带 `spinner|loading|animate-spin` 类名的节点，跟「这次点击有没有给出等待反馈」不是一回事，建议别拿它当通过线。

**4. 可见文案会变，`aria-label` 是否跟着变没验到。**
#1945 上先后看到两种可见文案：「排队中」和「正在存到你电脑上」，而 `aria-label` 我取到的那一刻是「排队中」。两者是不是同一时刻取的、读屏用户会不会听到旧状态，**需要确认**（假供应商太快，等待态不到 1 秒就结束了，没抓到成对的同一时刻样本）。

## 卡点与下一步

- 不卡了，这条可以按「通过」收。
- 建议把判据改成「点击后 100 ms 内 DOM 里出现 `role="progressbar"` 且 `aria-busy=true`，生成完成后该元素为 0」；这个口径在 main（0 个）和 #1945（1 个）上是能分开的，我已用 `p1945-run1/pre-*` 与 `probe-*` 两张图留了对照。
- 「冷启动卡住」这条如果 Mac 侧有更重的资料（模型多、目录大）才复现，请说明用哪套资料，我按同一套再跑。本次是空资料的隔离实例。

## 目录

- `main-run1..3/`、`p1945-run2..3/`、`p1945t-run1/`：冷启动三次的截图（点击时 / 生成后 / 结束）、`commands.jsonl`、假供应商请求记录；
- `p1945-run1/`：点击前后进度条核对（`pre-*` 点击前、`probe-*` 点击后、`mid-*` 生成中、`final-*` 结束）；
- `p1945-label/`：再跑一次确认「点击 → 出图」的完整可见顺序。

## 后续

- 2026-12-20 重资料复跑（假供应商 + 221 个模型的满载目录，main `856859fbf` vs #1945 `659e1faa1` 各 3 次）：见 `heavy/report.md`。
