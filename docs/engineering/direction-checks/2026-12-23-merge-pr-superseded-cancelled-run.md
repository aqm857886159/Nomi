# 方向检查：merge-pr 误拦被更新成功轮取代的已取消占位检查

**这一处的全图在哪**：表外（仓库合并门岗 `scripts/merge-pr.mjs`，不在产品交接处 `seams.json` 内）

### 0. 一句话根因

`verifyChecksGreen` 只按 `(workflowName, name)` 分桶并用墙钟时间戳裁决重跑，没有保留 GitHub Actions 的运行身份（`detailsUrl` 中的数字 `runId`），导致同一提交上因 `concurrency.cancel-in-progress` 在 matrix 展开前被取消的旧轮占位名（如 `Core Flow Smoke (${{ matrix.fixture }})`）永远等不到同名新结果而永久误拦合并。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| PR `#2215`（`4c800f5e04`）合前扫描误拦 | `20:50:52Z`（`synchronize`，同秒触发 `PR Body` / `Desktop Preview` / `Quality Gate` `51435188647`）与 `ready_for_review`（时间线 `20:50:51Z`，`20:50:54Z` 仅重触发 `Quality Gate` `51435195022`）差 2 秒并发；`concurrency.group` 取消 `51435188647` 后遗留 12 条未展开占位名 `CANCELLED` 记录，新轮 `51435195022` 展开并全部通过且 `Quality Gate` 为 `SUCCESS`，但 `verifyChecksGreen` 按同名分桶判红 | 检查裁决缺少运行级身份（`runId`） |
| 历史 `scripts/merge-pr.mjs` 多次加固（`c29754c5d6`、`b72487a45b` 等） | 逐步补齐 workflow 分桶、缺失/并列时间戳 fail-closed、非入口依赖校验；仍未把 `detailsUrl` 中的 `runId` 作为一等身份 | 入口解析未带运行级身份 |

### 2. 为什么这一类会一直出现

`.github/workflows/quality-gate.yml` 同时监听 `synchronize` 与 `ready_for_review`（line 9），并按 PR 号配置 `cancel-in-progress: true`（lines 29–31）。只要推代码与转待审（或同类 `pull_request` 事件）在数秒内先后到达，前一轮在 `Validation Scope` 尚未完成前就会被取消，GitHub 会为下游 matrix job 注册未展开的占位名（`Unit`、`E2E Walkthroughs (Linux)`、`Canvas Acceptance (Linux)`、`Core Flow Smoke (${{ matrix.fixture }})`）。下游 `statusCheckRollup` 只按 `name` 聚合时，这些占位名永远不可能与新一轮展开后的分片名（`Unit (1..3)`、`Core Flow Smoke (empty/used)`）同名匹配；而跨 `runId` 同名检查仅凭时间戳也会被时钟偏差或旧轮真实失败掩盖。

#### 三条体验铁律（类根因必须落到其中一条或明确不适用）

不适用：本修复位于仓库合并门岗脚本（`scripts/merge-pr.mjs`），不涉及创作者可见界面、模型参数清单或点击预期。

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 任一 PR 在 `push` 后数秒内执行 `gh pr ready`，即使最新 `Quality Gate` 全绿仍被 `pnpm run merge:pr` 永久拦下 | 用 `PR_2215_ROLLUP`（`scripts/merge-pr.node-test.mjs`）调用修前 `verifyChecksGreen`，返回 `ok: false` |
| 若按墙钟时间戳而非数字 `runId` 忽略取消，时钟回拨或新轮被取消会放行真红 | `scripts/merge-pr.node-test.mjs`「边界」用例：更新的 `runId` 被取消且时间戳更早，必须返回 `ok: false` |

### 4. 靶子独立性检查

- 规则与边界由 Mac 协调在 PR `#1924#issuecomment-8009571627` 写死，本线只实现并附单测与真实 `#2215` `statusCheckRollup` 回放。
- 全部反例（旧轮真失败、新轮仍在跑、无新轮、缺失/伪造 `detailsUrl`、更新 `runId` 被取消）均保持 fail-closed。

### 5. 这一整块归谁（P0）

这一整块：合并前 GitHub Actions `statusCheckRollup` 检查结果判定
归谁：GitHub Actions `gh pr view --json statusCheckRollup` 载荷与 `detailsUrl` 运行编号（https://docs.github.com/en/graphql/reference/objects#checkrun）+ 唯一合并入口 `scripts/merge-pr.mjs:180`（`verifyChecksGreen`）
我们哪里绕开了它：`scripts/merge-pr.mjs:122` 原先仅以 `check:${workflow}::${name}` 分桶并用 `completedAt/startedAt` 裁决先后，丢弃了 `detailsUrl` 里的 `repo` 与数字 `runId`，既误拦被取代的未展开取消占位，也无法区分跨 `runId` 同名检查的真实失败。

**成熟实现对照**：
- **L1（平台标准）**：GitHub Actions / Merge Queue 的 `statusCheckRollup` 对每个 `CheckRun` 唯一通过 `detailsUrl`（`/<owner>/<repo>/actions/runs/<runId>/job/<jobId>`）标识所属运行；GitHub 自身 required check 语义区分 workflow run 与 check-run name（https://docs.github.com/en/actions/using-workflows/using-concurrency）。
- **L2（同类工具取舍）**：常见合并队列/门禁脚本（如 Bors / Mergify / GitHub Merge Queue）只允许用同 commit、同 workflow、严格更新且已成功完成的一轮取代被取消的旧轮，对真实 `FAILURE` / `IN_PROGRESS` 一律 fail-closed。
- **L3（UI/组件原语）**：不适用（纯 CLI 合并脚本）。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `merge-pr.mjs` 手工维护未展开占位名白名单 | 低 | 会：每次改 workflow job 名或新增 matrix 都会漏拦或误拦 | 高（名单漂移、可能掩盖真取消） | 否 |
| 换一种做法 | 在 `verifyChecksGreen` 解析并持有 `(repo, workflowName, BigInt runId)` 身份；仅当旧轮条目为 `COMPLETED`+`CANCELLED` 且同 `repo` 同 `workflowName` 存在严格更大 `runId`、全部完成无失败且 `Quality Gate` 严格为 `SUCCESS` 时忽略；跨 `runId` 同名非取消失败按 `runId` 隔离不互相掩盖 | 低（约 105 行，零新依赖） | 同 commit 取消占位不再误拦；`quality-gate.yml` 触发源由 Mac1 另行评估 | 低（所有缺失/异常路径均 fail-closed） | **是** |
| 删掉 | 删掉 `merge-pr.mjs` 对 `CANCELLED` 的检查 | 低 | 会放行真正被人工/超时取消的门禁轮 | 高（破坏合并安全性） | 否 |

### 7. 用户要权衡的核心

在完全保留对真实失败、在跑任务、无新轮取消及异常 URL 的 fail-closed 拦截前提下，不再因 GitHub 并发取消遗留的未展开占位名而迫使 PR 推空提交重跑 40 分钟 CI。

## 特征测试清单（动结构前先锁住）

- `scripts/merge-pr.node-test.mjs`：11/11 通过（含原有 6 组守卫 + 新增真实 `#2215` 放行、旧轮真失败必拦、新轮在跑必拦、无新轮必拦、`detailsUrl` 缺失/非 github.com/更新 `runId` 被取消/时钟倒挂边界）。
- 实测回放：针对 live `gh pr view 2215`（`4c800f5e04`）34 条记录返回 `ok: true, superseded: 12`（其余 22 项全部完成且通过）。
- `pnpm exec eslint scripts/merge-pr.mjs scripts/merge-pr.node-test.mjs`：通过。
- `pnpm run check:self-written`：26/26 单测通过，`370` 个文件 · `57191` 行（上限 `57891`，无增量）。
