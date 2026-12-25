# 方向检查：合并门岗对 Quality Gate 缺少统一严格判据（nomi-collab#254）

**这一处的全图在哪**：表外（仓库合并门岗 `scripts/lib/statusCheckRollup.mjs`、`scripts/merge-preflight.mjs`、`scripts/merge-pr.mjs`，不在产品交接处 `seams.json` 内）

### 0. 一句话根因

`merge-pr.mjs` 把 `Quality Gate` 聚合检查与其他可选检查混用 `SUCCESS_CONCLUSIONS = { SUCCESS, SKIPPED, NEUTRAL }`，且 `merge-preflight.mjs` 未复用 `verifyChecksGreen`，导致草稿跳过（`SKIPPED`）或缺失 `Quality Gate` 的 PR 可能被误放行；同时按数字 `runId` 排序会在 PR `#2230` 这类 `runId` 倒挂场景下误判。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `nomi-collab#254`（PR `#2230` 草稿 `51738604100` `SKIPPED` vs 转待审 `51738603865` `SUCCESS`） | `merge-pr.mjs` 允许 `Quality Gate` 结论为 `SKIPPED`/`NEUTRAL` 且按 `runId` 比较；`merge-preflight.mjs` 只查 `PR Body` 和 `Workers Builds`，未调用 `verifyChecksGreen` | 合并门岗缺少共享的严格 `Quality Gate` 判据 |
| `23bcc4f4d3`（PR `#2215` 取消占位） / `ca85bdd2cd`（PR Body 单一主人） | 前两轮分别修了 `CANCELLED` 占位与 `PR Body` 单一主人，但 `Quality Gate` 聚合检查本身仍与普通可选 job 共用宽松结论集 | 同一入口内特殊语义散落 |

### 2. 为什么这一类会一直出现

`statusCheckRollup` 判定原本内联在 `scripts/merge-pr.mjs` 里，既没有与 `scripts/merge-preflight.mjs` 共享，也没有像 `PR Body`（`scripts/lib/prBodyCheck.mjs`）那样为 `Quality Gate` 聚合检查建立单一主人。路径作用域跳过的可选 job（如 `Mac Package`）合法地返回 `SKIPPED`，而草稿 PR 的 `Quality Gate` 聚合 job 同样返回 `SKIPPED`；两者共用一个 `SUCCESS_CONCLUSIONS` 集合时，草稿/缺证/中性结论就必然混淆。

#### 三条体验铁律（类根因必须落到其中一条或明确不适用）

不适用：本修复位于仓库合并门岗脚本与 CI 工作流并发配置，不涉及创作者可见界面、模型参数清单或点击预期。

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 草稿 PR（仅 `run 51738604100` `SKIPPED`）会被 `verifyChecksGreen` 与 `merge-preflight.mjs` 误判放行 | `scripts/check-merge-pr-qg.node-test.mjs` 的 `#2230` 草稿用例 |
| `#2230` 转待审后因 `51738604100 > 51738603865`，若按 `runId` 挑最新 `Quality Gate` 会误拦已变绿的 PR | `scripts/check-merge-pr-qg.node-test.mjs` 的 `#2230` 倒挂 `runId` 正例 |

### 4. 靶子独立性检查

- 判定条件按真实 `gh pr view` 载荷（`#2230`、`#2328`、`#2329`、`#2321`、`#2215`）制定，并同时覆盖负例（`SKIPPED` / `NEUTRAL` / `CANCELLED` / `TIMED_OUT` / `FAILURE` / 缺失）。
- 未削弱 `23bcc4f4d3` 的 `CANCELLED` 占位取代边界或 `ca85bdd2cd` 的 `PR Body` 单一主人语义。

### 5. 这一整块归谁（P0）

这一整块：合并前 GitHub Actions `statusCheckRollup` 与 `Quality Gate` 聚合结论裁决
归谁：GitHub Actions `CheckRun` 载荷规范（https://docs.github.com/en/graphql/reference/objects#checkrun）+ 唯一共享主人 `scripts/lib/statusCheckRollup.mjs:46`（`qualityGateCheckVerdict` / `verifyChecksGreen`）
我们哪里绕开了它：原 `scripts/merge-pr.mjs:182` 把 `Quality Gate` 与可选 job 混在同一个 `SUCCESS_CONCLUSIONS` 集合内且内联于单一脚本，`scripts/merge-preflight.mjs:327` 未调用它。

**成熟实现对照**：
- **L1（平台标准）**：GitHub Required Status Checks 要求目标 check 精确成功（不将 `skipped`/`cancelled`/`missing` 等同于绿），且 `completedAt` 反映真实完成时序（https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/collaborating-on-repositories-with-code-quality-features/about-status-checks）。
- **L2（同类工具取舍）**：与仓库既有 `scripts/lib/prBodyCheck.mjs` 同构：按 `(name, workflowName)` 锁定聚合 check，按 `completedAt || startedAt` 选最新一次，仅 `SUCCESS` 放行。
- **L3（UI/组件原语）**：不适用（纯 CLI 合并门岗）。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 只在 `merge-pr.mjs` 里特判 `SKIPPED` | 低 | 会：`merge-preflight.mjs` 仍无 `Quality Gate` 强校验，继续双轨 | 中 | 否 |
| 换一种做法 | 抽出零依赖 `scripts/lib/statusCheckRollup.mjs` 作为唯一主人，供 `merge-preflight.mjs` 与 `merge-pr.mjs` 共用；`Quality Gate` 严格按 `completedAt \|\| startedAt` 判最新一次 === `SUCCESS`；非 `Quality Gate` 可选 job 维持既有语义 | 低（一次抽离） | 不再因草稿 `SKIPPED` / `NEUTRAL` / `CANCELLED` / 缺失 / `runId` 倒挂分叉或误判 | 低 | **是** |
| 删掉 | 删掉 `verifyChecksGreen` 的检查结论校验 | 低 | 会放行红灯与草稿 PR | 高 | 否 |

### 7. 用户要权衡的核心

在保持可选作用域 job（如 `Mac Package`）正常跳过的前提下，确保两个合并入口都只认按真实完成时间最新的 `Quality Gate === SUCCESS`。

## 特征测试清单（动结构前先锁住）

- `scripts/check-merge-pr-qg.node-test.mjs`：`#2230` 草稿 `SKIPPED` 必拦、`#2230` 倒挂 `runId` 转待审 `SUCCESS` 放行、`NEUTRAL` / `CANCELLED` / `TIMED_OUT` / `FAILURE` / 缺失必拦、真实 `#2328` / `#2329` / `#2321` 形状回放。
- `scripts/merge-preflight.node-test.mjs`：全部现有 preflight 测试适配严格 `Quality Gate` 后全绿。
- `scripts/check-quality-gate-workflow.node-test.mjs`：`main` push 不取消在跑班、PR push 仍取消旧班。
