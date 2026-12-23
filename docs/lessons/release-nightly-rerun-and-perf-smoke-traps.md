# 夜跑 rerun --failed 混用 attempt 与冷启动冒烟单次抖动的四连坑

> 📎 教训 · 首次记录 2026-12-22 · 状态：现行
> **触发场景**：发版 promotion gate 拦下全绿 Nightly rerun、95 条冷启动性能冒烟反复随机红 1 条、节点主版本切换走查报 strict-mode `resolved to 2 elements`、或 Vitest retry 后出现文件数量翻倍断言失败。

**结论**：① GitHub Actions `rerun --failed` 会把所有承接自旧 attempt 的 job 标成最新的 `job.run_attempt`，但 artifacts 仍保留原 `attempt` 号和原 `started_at..completed_at` 窗口；校验必须同时对齐 `(manifest, sentinel)` 的 `attempt` 和对应 job 时间窗，不能只比 `value.attempt === run.run_attempt`。② 95 条串行冷启动冒烟必须由 Node runner 做有界 `--smoke-retries 1`（不在 bash 自判红），否则 1% 单条抖动会把整体通过率压到约 38%。③ `DeferredNodeImage` 切换主版本时短暂双 `<img>` crossfade，走查断言必须等收束到单张目标 `src`。④ 共用临时目录和内存数组的测试必须在 `beforeEach` 清理，否则 Vitest 重试会叠加旧产物。

**为什么会踩**：
- `v0.25.1` 夜跑 `50987314301`（attempt 4）13/13 全绿，但 `scripts/nightly-walk-summary.mjs` 要求 `value.attempt === receipt.attempt`（`"4"`），把 attempt 1/2 承接的 `batch-0..9` 和 `packaged-mac` 全判成身份无效，拦住了合法发版。
- `.github/workflows/nightly-walkthroughs.yml` 的 `Perf scenario smoke` 对 95 个冷启动 Electron 场景各只跑 1 次且零重试；连跑 4 轮分别抖在 4 条不同场景（`generation-idle-60`、`spend-rows-expand-hover-40`、`canvas-undo-landed-200`、`timeline-frame-readback`）。
- `tests/ux/node-timeline-toolbar.walk.mjs:354` 在切换主版本后立刻对 `.generation-canvas-v2-node__preview img` 调 `toHaveAttribute`，撞上 `DeferredNodeMedia.tsx` 交叉淡入期间保留的上一帧 `<img>`（strict mode 2 elements）。
- `electron/tasks/multiOutputQueryResultHop.test.ts` 在模块顶层建单个 `projectRoot`（`beforeAll` 写 manifest 并起回环 HTTP 服务），`Unit (3)`（`main` QG `51029598938`）重试第 2 次时目录里还留着上次落盘的 2 张 PNG，导致 `expected 4, got 6`。
- 同一时期 `macos-26` hosted runner 多次在 15m00s 被 GitHub 排队取消（`runner_name: ""`, `conclusion: "cancelled"`），PR 的 QG 与 RC 同时抢占会加剧排队取消。

**怎么用**：
- 校验 `rerun --failed` 产出的夜跑证据时，走 `scripts/nightly-walk-summary.mjs` 的 `validBatchAttemptPair`（`1 <= manifest.attempt === sentinel.attempt <= receipt.attempt`）加 `scripts/check-release-nightly-gate.mjs` 的 `withinJobWindow`（±60s 容差校验 `manifest.time`/`sentinel.time` 落在对应 job 的 `started_at..completed_at` 内），既放行合法承接批次，也拦死过期失败 attempt 冒充。
- 性能冒烟在 `.github/workflows/nightly-walkthroughs.yml` 传 `--smoke-retries 1`，由 `scripts/nightly-perf-smoke.mjs` 的 `parseSmokeRetries` / `runSmokeWithRetry` 严格限定最多重试 1 次并在结果里记录 `smokeAttempts`；第 2 次仍失败照旧判红。
- 断言支持 crossfade 的媒体预览时，用 `expect.poll` 收束到单一目标 `src` 数组 `[targetSrc]`，别用单元素 `toHaveAttribute`。
- 凡是落盘文件或记录模块级 `requests[]` 的 Vitest 用例，一律在 `beforeEach` 清空状态和产物目录，确保 `--retry` 幂等。

**出处**：`v0.25.1` 发布事故（`Nightly 50987314301`、`main` QG `51029598938`）与修复 PR `fix/release-nightly-resilience`（`docs/fixes/2026-12-22-release-nightly-rerun-and-smoke-resilience.root-cause.json`）。
