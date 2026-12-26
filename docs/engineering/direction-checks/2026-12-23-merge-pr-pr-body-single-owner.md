# 方向检查：merge-pr 绕过 PR Body 单一主人误拦已重判变绿的 PR

**这一处的全图在哪**：表外（仓库合并门岗 `scripts/merge-pr.mjs` 与 `scripts/lib/prBodyCheck.mjs`，不在产品交接处 `seams.json` 内）

### 0. 一句话根因

`scripts/merge-pr.mjs` 的 `verifyChecksGreen` 没有把 `PR Body` 检查交给其单一主人 `scripts/lib/prBodyCheck.mjs`（`prBodyCheckVerdict`），而是按 `runId` 逐条分桶，导致同 commit 上因编辑 PR 正文留下的旧 `PR Body` `FAILURE` 运行永久误拦合并，与 `merge-preflight` 的绿灯结论自相矛盾。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| PR `#2261` 合并前拦截 | 编辑 PR 正文后 `.github/workflows/pr-body.yml` 在同 commit 上新跑 `51413527859`（`SUCCESS`），但旧跑 `51412945759`（`FAILURE`）仍留在 `statusCheckRollup`；`merge-preflight` 调 `prBodyCheckVerdict` 放行，但 `merge-pr.mjs:219` 按 `runId` 分桶把旧 `FAILURE` 判红 | 同一检查结论存在两套判定口径（绕过单一主人） |

### 2. 为什么这一类会一直出现

`PR Body` 设计成可在同一 commit 上随 PR 正文编辑（`edited`）反复重跑并只认最新完成的一次（见 `scripts/lib/prBodyCheck.mjs` 头注释），而 `merge-pr.mjs` 是后来新增的合并收口脚本，自行对所有 CheckRun 统一按 `(workflow, name, runId)` 分桶，没有把 `PR Body` 委托给既有主人 `prBodyCheckVerdict`。两处各自实现同一份判据，必然出现口径分叉。

#### 三条体验铁律（类根因必须落到其中一条或明确不适用）

不适用：本修复位于仓库合并门岗脚本（`scripts/merge-pr.mjs`、`scripts/lib/prBodyCheck.mjs`），不涉及创作者可见界面、模型参数清单或点击预期。

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 任一 PR 在同一 commit 上首次 `PR Body` 失败后仅编辑正文使最新 `PR Body` 变绿，仍会被 `pnpm run merge:pr` 永久拦下 | 用 `pr2261Like`（`scripts/merge-pr.node-test.mjs`）调用修前 `verifyChecksGreen`，返回 `ok: false` |
| 若在 `merge-pr.mjs` 中复制 `PR Body` 的最新时间挑选逻辑而不调用 `prBodyCheckVerdict`，后续修改 `PR Body` 规则时两处再次分叉 | 代码审视 + `prBodyCheckVerdict` 与 `isPrBodyCheckEntry` 统一从 `scripts/lib/prBodyCheck.mjs` 导入 |

### 4. 靶子独立性检查

- 复现样本来自线上 PR `#2261` 的真实行为（旧 `51412945759` `FAILURE` + 新 `51413527859` `SUCCESS`）。
- 回归测试同时锁定 `Quality Gate` 的旧 `FAILURE` + 新 `SUCCESS` 仍为 `ok: false`（fail-closed），确保没有放宽非 `PR Body` 检查。

### 5. 这一整块归谁（P0）

这一整块：合并前 `PR Body` 检查结论判定
归谁：`scripts/lib/prBodyCheck.mjs:25`（`prBodyCheckVerdict`，与 `scripts/merge-preflight.mjs:321` 共用的唯一主人）
我们哪里绕开了它：`scripts/merge-pr.mjs:219` 将 `PR Body` CheckRun 也按 `check:${workflow}::${name}::run:${repo}:${runId}` 分桶，绕过了 `prBodyCheckVerdict`。

**成熟实现对照**：
- **L1（平台标准）**：GitHub GraphQL `statusCheckRollup`（https://docs.github.com/en/graphql/reference/objects#checkrun）只返回原始 CheckRun 列表，不替调用方决定「同 commit 编辑正文重跑」的取代语义。
- **L2（同类工具取舍）**：本项目已在 `scripts/lib/prBodyCheck.mjs` 封装并被 `merge-preflight.mjs` 消费单一判据；统一复用是最小且无分叉的做法（`Quality Gate` 仍严格按 `runId` fail-closed）。
- **L3（UI/组件原语）**：不适用（纯 CLI 合并脚本）。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `merge-pr.mjs` 再写一段放宽 `PR Body` `FAILURE` 的特例分支 | 低 | 会：与 `prBodyCheck.mjs` 维持两份口径，后续改规则必然漂移 | 中 | 否 |
| 换一种做法 | 从 `scripts/lib/prBodyCheck.mjs` 导出 `isPrBodyCheckEntry` 并在 `prBodyCheckVerdict` 返回结构化 `conclusion`；`merge-pr.mjs` 在 `runId` 分桶循环中跳过 `isPrBodyCheckEntry`，并仅调一次 `prBodyCheckVerdict` 裁决 `PR Body`（`missing` 不拦截旧单测夹具，`pending`/`failure`/`success` 均严格照主人结论） | 极低（改动仅数行，零新依赖） | `PR Body` 判据只剩唯一主人，口径不再分叉 | 低（`Quality Gate` 等其余检查完全不变） | **是** |
| 删掉 | 删掉 `merge-pr.mjs` 的检查校验 | 低 | 会放行真正失败的门禁 | 高 | 否 |

### 7. 用户要权衡的核心

在完全不放宽 `Quality Gate` 等代码门禁的前提下，让 `merge-pr.mjs` 与 `merge-preflight.mjs` 共享同一份 `PR Body` 判据，不再因编辑 PR 正文重跑变绿而被旧失败记录卡死。

## 特征测试清单（动结构前先锁住）

- `scripts/merge-pr.node-test.mjs`：新增 `PR Body 单一主人` 用例覆盖（a）旧 `FAILURE` + 新 `SUCCESS` 放行（含仅 `PR Body` 列表）、（b）旧 `SUCCESS` + 新 `FAILURE`/`CANCELLED` 必拦并带最新结论、（c）任一 `IN_PROGRESS`/`QUEUED` 必拦记入 `pending`、（d）`Quality Gate` 旧 `FAILURE` + 新 `SUCCESS` 仍严格 fail-closed。
- `scripts/pr-body-check.node-test.mjs`：持续锁定 `prBodyCheckVerdict` 本身行为。
