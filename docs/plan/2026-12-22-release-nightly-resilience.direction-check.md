# 方向检查：夜跑 rerun --failed 混用 attempt 与冷启动冒烟单次抖动（RW）

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

**这一处的全图在哪**：表外（夜间走查与发版晋升校验链：`nightly-walkthroughs.yml` → `scripts/nightly-walk-summary.mjs` → `scripts/check-release-nightly-gate.mjs`；不属 UI 交接处）。

### 0. 一句话根因

发版晋升校验把 `run.run_attempt` 当成所有承接批次 artifact 的唯一 `attempt` 号，未按 GitHub Actions `rerun --failed` 的真实语义核对「`(manifest, sentinel)` 同 attempt 且落在该 job 的 `started_at..completed_at` 时间窗内」，同时 95 条冷启动冒烟零重试、双 `<img>` crossfade 和 Vitest retry 残留状态放大了单次抖动。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `Nightly 50987314301`（attempt 4）全绿被拦 | `scripts/nightly-walk-summary.mjs` 要求 `value.attempt === receipt.attempt`，误拦 attempt 1/2 承接批次 | 误假设 `rerun --failed` 统一重写旧批次 artifact attempt |
| `Perf scenario smoke` 连续 4 轮各抖 1/95 | 95 个冷启动 Electron 场景零重试 | 串行冷启动冒烟缺乏有界单次重试 |
| `node-timeline-toolbar.walk.mjs:354` strict-mode 2 元素 | 切换主版本后 `DeferredNodeImage` 短暂保留两张 `<img>` crossfade | 断言未等收束到单一目标 `src` |
| `multiOutputQueryResultHop.test.ts`（`main` QG `51029598938`）重试报 `expected 4, got 6` | 模块顶层建单个 `projectRoot`，`beforeEach` 未清 `assets/` 与 `requests[]` | 测试重试未隔离副作用 |

### 2. 为什么这一类会一直出现

`nightly-walk-summary.mjs` 和 `check-release-nightly-gate.mjs` 在 `scripts/` 下频繁修补，因为此前把「单次运行的全量批次一致性」和「`rerun --failed` 承接批次一致性」混成同一个字符串相等条件，且冷启动冒烟与单测重试缺少幂等/有界重试契约。

#### 三条体验铁律

不适用：本修复属发版门岗、夜跑工作流与测试隔离基础设施，不直接改变产品交互面。

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 任何一次因 `macos-26` 排队取消而执行 `gh run rerun --failed` 的发版夜跑都会被 `check-release-nightly-gate.mjs` 误拦 | 回放真实 `Nightly 50987314301`（attempt 4） |
| 95 条串行冷启动性能冒烟在单条 1% 抖动下仅 ~38% 概率一次全绿 | 运行 `scripts/nightly-perf-smoke.node-test.mjs` 校验有界重试逻辑 |
| `multiOutputQueryResultHop.test.ts` 在任意一次暂态失败后触发 Vitest retry 必因残留文件翻倍变红 | 运行 `npx vitest run electron/tasks/multiOutputQueryResultHop.test.ts` |

### 4. 靶子独立性检查

- 回放靶子直接取自 GitHub Actions 真实 API 返回的 `50987314301` `attempts/4/jobs` 与 `artifacts`（非手造绿灯）。
- 负例（过期 attempt、错位 `manifest.attempt` vs `sentinel.attempt`、未来 attempt、缺时间戳、连续两次冒烟失败）均要求保持硬红。

### 5. 这一整块归谁（P0）

这一整块：夜跑 `rerun --failed` 证据完整性校验与冷启动性能冒烟有界重试
归谁：GitHub Actions `re-run-workflows-and-jobs` 语义（https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs）与仓内唯一主人 `scripts/nightly-walk-summary.mjs`、`scripts/check-release-nightly-gate.mjs`、`scripts/nightly-perf-smoke.mjs`
我们哪里绕开了它：`scripts/nightly-walk-summary.mjs` 原先用 `sameRun` 直接比较 `value.attempt === receipt.attempt`，绕开了 `rerun --failed` 保留旧 job 输出与原时间戳的事实；`.github/workflows/nightly-walkthroughs.yml` 直接单次跑满 95 个冷启动场景，绕开了 Node 侧有界单次重试。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 每次夜跑抖动都重跑整条 attempt=1 | 每次发版白耗数小时且反复撞 `macos-26` 排队 | 会，下次发版原样重演 | 严重拖慢发版与误导直发绕过 | 否 |
| 换一种做法 | `validBatchAttemptPair` 校验 `1 <= manifest.attempt === sentinel.attempt <= receipt.attempt`，`withinJobWindow` 绑定对应 job `started_at..completed_at`（±60s），Node 侧加 `--smoke-retries 1` 并在测试里补 crossfade 收束与 `beforeEach` 清理 | 小范围改动 5 个脚本/工作流 + 合同 + 教训 | 不会再误拦合法承接批次，冷启动单次抖动被吸收，连续失败仍硬红 | 极低（已用真实 `50987314301` 与负例验证） | 推荐 |
| 删掉 | 删除 `attempt` 校验 | 丢掉防过期 artifact 冒充的安全边界 | 会放行过期/伪造证据 | 不可接受 | 否 |

### 7. 用户要权衡的核心

用可验证的 job 时间窗绑定与有界 1 次冒烟重试，同时守住「不放过真回归/过期证据」和「不再因为平台抖动无限卡死发版」。

## 特征测试清单（动结构前先锁住）

- `scripts/nightly-walk-summary.node-test.mjs`
- `scripts/check-release-nightly-gate.node-test.mjs`
- `scripts/nightly-perf-smoke.node-test.mjs`
- `scripts/check-quality-gate-workflow.node-test.mjs`
- `electron/tasks/multiOutputQueryResultHop.test.ts`
