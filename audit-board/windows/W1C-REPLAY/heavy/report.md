# W1-C-REPLAY 重资料复跑：main 与 #1945 首发生图反馈（Windows 真机，各 3 次）

任务来源：PR #1920 里 12-20 04:29 / 07:08 的【Mac 协调】补充卡——用假供应商 + 满载模型目录，冷启动复跑「点击到第一个等待态出现耗时」与「点击后主线程最长任务」。

## 一句话结论

按约定口径（点击后 100 ms 内出现 `role="progressbar"` 且 `aria-busy="true"`）：**#1945 三次全过（47 / 48 / 48 ms），main 三次全不过（页面里没有 `role="progressbar"`）**。点击后主线程最长任务两边都没有秒级停顿（main 93–109 ms，#1945 61–137 ms）。

main 在重资料下的首个可见等待态是文案「生成中 · 已等 N 秒」+ 占位网格，出现在点击后 **116–129 ms**；比上一轮（空资料、`0df69684b`）的 75–84 ms 慢了约 40–50 ms，原因未拆分确认（见「问题 / 需要确认」）。

## 两版构建与量具

- main：`856859fbf`（2026-12-20 19:39 +0800，合入 #2134；这是开工时抓取到的 origin/main）。运行前 `pnpm run build` 干净构建。之后 origin/main 又前进到 `42d9ddd13`（21:49 +0800），本组对比不含那些改动。
- #1945 HEAD：`659e1faa1`（2026-12-14 14:09 +0800，`fix/w1-c-first-gen-stall-progress`）。运行前 `pnpm run build` 干净构建。
- 每跑一次都是新的隔离实例、冷启动后首次生成：`--locale zh --theme light --size 1440x900 --vendor fake-apimart`（假供应商，不花钱），提示词固定「清晨的咖啡馆，木桌上放着一杯拿铁，阳光从窗外斜射进来，暖色调，电影感」，点 `aria:生成素材`。
- 重资料：假供应商目录由 `tests/world` 的 `buildWorld` 默认种子落盘（`catalog-stats.txt`）：**21 个 vendor、221 个模型（APIMart 92 个）、339 条映射**，`model-catalog.json` 约 852.5 KB。协调方写的是 224 个模型，本轮实测为 221 个。
- 探针（同一个实例里两种同时开）：
  1. 官方 `tests/ux/ui-driver.mjs` 的 `probe-latency`：给出 `firstFeedbackMs` / `sawSkeleton` / `sawSpinner` / `sawProgress`。main 这一版自带 `tests/ux/uiProbe.mjs`（`loadingHitSubtree()` 遍历子树）；已核对 `git diff 856859fbf refs/pull/1951/head -- tests/ux/uiProbe.mjs` 为空，即 main 用的就是 #1951 修好的探针（#1951 那个 ref 只是还停在 12-14 的旧基线，`ui-driver.mjs` 的窗口逻辑与 main 不同，探针本身逐字节一致）。#1945 分支早于 #1951 合入，driver 里还是旧内联探针（不遍历子树），它给出的官方字段只作参考。
  2. 页面内 DOM 探针（`harness/probe-inject.js.txt`，在官方点之前注入）：`pointerdown` 记点击时刻；MutationObserver 找首个 `[role="progressbar"]`（读 `aria-busy`、`aria-label`、外框宽高）；用正则 `/排队中|正在存到你电脑上|生成中|Queued|Saving to your computer|Generating/` 抓 `document.body.innerText` 的首个等待文案；PerformanceObserver 记 longtask。**主判据按约定的 DOM 口径。**

## 结果

### main（`856859fbf`）三次

| 次 | 点击→首个等待文案 | 那一态是什么 | 点击→`role="progressbar"` | 官方 `sawProgress` | 点击后主线程最长任务 | 上游 POST 次数 | 出图 |
|---|---|---|---|---|---|---|---|
| 1 | 129 ms | 「生成中 · 已等 N 秒」+ 灰白占位网格 | 无（null） | false | 109 ms（另有一条 80 ms，在点击后 3.95 s） | 1 | 1 张 |
| 2 | 116 ms | 同上 | 无（null） | false | 93 ms | 1 | 1 张 |
| 3 | 124 ms | 同上 | 无（null） | false | 102 ms | 1 | 1 张 |

官方 `firstFeedbackMs`：15 / 21 / 23 ms；页面内 `mutations`：48 / 19 / 25；`progressBefore` 与 `progressNow` 均为 0。点击后约 1.8 s 的截图 `01-after-click` 显示「生成中 · 已等 1 秒」+ 占位图；`02-after-done` 是生成完成的青绿色图片。

### #1945（`659e1faa1`）三次

| 次 | 点击→`role="progressbar"` | `aria-label` / `aria-busy` / 尺寸 | 点击→首个等待文案 | 官方 `sawProgress` | 点击后主线程最长任务 | 上游 POST 次数 | 出图 |
|---|---|---|---|---|---|---|---|
| 1 | 47 ms | 排队中 / true / 340×340 | 47 ms | true | 61 ms | 1 | 1 张 |
| 2 | 48 ms | 排队中 / true / 340×340 | 48 ms | true | 64 ms | 1 | 1 张 |
| 3 | 48 ms | 排队中 / true / 340×340 | 48 ms | true | 137 ms（在点击后 2.45 s 另有一条） | 1 | 1 张 |

官方 `firstFeedbackMs`：17 / 18 / 18 ms；页面内 `mutations`：25 / 25 / 35；`progressBefore` 均为 0；`progressNow` 第 1、2 次为 1、第 3 次为 0（读到的时候生成已结束、进度条已卸载）。截图 `01-after-click` 显示「生成中 · 已等 0 秒」+ 占位网格。

### 并排

| 指标 | main 三次 | #1945 三次 |
|---|---|---|
| 点击→首个等待态（约定口径：progressbar + aria-busy=true） | 无 progressbar（0/3 过线） | 47 / 48 / 48 ms（3/3 过线） |
| 点击→首个可见等待文案 | 116 / 124 / 129 ms | 47 / 48 / 48 ms |
| 点击后主线程最长任务 | 93 / 102 / 109 ms | 61 / 64 / 137 ms |
| 进度条 ARIA | 无 | `role="progressbar"`、`aria-label=排队中`、`aria-busy=true` |
| 假供应商 `POST /v1/images/generations` | 各 1 次 | 各 1 次 |
| 出图 | 各 1 张 | 各 1 张 |

## 问题 / 需要确认

1. **main 的首个等待文案这次是 116–129 ms，比上一轮（空资料、`0df69684b`）的 75–84 ms 慢约 40–50 ms。** 两轮都是页面内正则抓可见文案；这一轮 main 已滚到 `856859fbf`（中间隔了约 21 个合并）且资料从空变成 221 个模型。是版本变化还是资料重量导致，未拆分确认。量级上仍约 0.12 s，不构成「点了没反应」；但按「100 ms 内」的严格口径，main 的首个可见文案也落在 100 ms 之外，提给协调方注意。
2. **#1945 的 vendor 命中每次 11 条，main 每次 6 条。** main：`/models`、`/v1/models`、`/v1/user/balance`、POST、`/v1/tasks/...`、`/fixture/image.png`；#1945 多出 `/v1/pricing/model?...`、`/api/pricing/model?...`、`/api/pricing/models/all` 等计价请求（POST 前后各一轮）。POST 本身两边都恰好 1 次，生成没有重复派发。差异原因未查（可能 #1945 基线早于 main 的计价缓存改动，或重资料下触发了按需拉价目），需要确认。
3. **旧内联探针在 #1945 上碰巧报 `sawProgress:true`**（进度条节点是直接挂上/改动的，撞上了），不能反推「旧探针也能量」；main 上官方（子树）探针 `sawProgress:false` 与页面内真实 DOM 一致（0 个 progressbar）。

## 附带观察（不是本次判据）

- 生成完成后的截图里：main（`02-after-done`）发送键旁显示「≈0.35 积分」，悬停提示「按公开单价或预扣金额粗估，实际 token 用量可能不同。≈0.35 积分，生成完成后以 APIMart 实际扣费为准。价目日期 12月14日。」；#1945 同一位置显示的是「暂时估不出这次用量」，没有积分数字（与上面第 2 条「#1945 多打了 5 条计价请求」可能是同一件事：它去按需拉了价目但没算出来，可能是分支基线旧）。未深究，需要确认这是否算 #1945 的回归。
- 两版界面都正常：亮色、中文、1440×900 下无错位或遮挡；`errors.log` 只有 [close] page closed 一条。

## 目录

- `main-run1..3/`、`p1945-run1..3/`：每次的 `00-before-click` / `01-after-click` / `02-after-done` 截图，`probe-latency.json`（官方探针），`probe-result.json`（页面内 DOM 探针），`vendor-requests.json`（假供应商命中）；
- `harness/probe-inject.js.txt`、`harness/probe-read.js.txt`、`harness/run-heavy.sh.txt`：页面内探针与批次脚本；
- `catalog-stats.txt`：重资料目录的计数与字节数；
- 流程图与上一轮（轻资料）结论见 `../summary.md`。
