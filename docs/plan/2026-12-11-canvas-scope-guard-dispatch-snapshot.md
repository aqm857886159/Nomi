# 设计卡：画布范围守卫携带派发快照（消除自动保存竞态误拒）

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

```
改动名：画布范围守卫携带派发快照（修 generation_reference_scope_changed 误拒）  线/负责人：L5  类别：[花钱][可打断]
```

### 功能分类
- [ ] 新界面 / 改交互
- [x] 花钱
- [x] 长跑 / 可打断
- [ ] Agent 行为
- [x] 大数据量 / 画布 / 长列表
- [ ] 生成效果
- [ ] 数据格式
- [x] 新增功能 / 性能

| 格 | 结论 | 证据 |
|---|---|---|
| ★0 先查别人 | 纯 bug 修复（不新增、扩大或挪动挡人保护，反而收敛已有范围守卫的误拒边界）。出口：不涉及：未新增、扩大或挪动挡人保护；原有 `generation_reference_scope_changed` 拒收出口保留不变（节点仍可重发、Agent 付费卡留在介入槽可重试或关闭，见 `src/workbench/ai/v4/spendCardFailure.ts:45` 与 `tests/ux/agent-reference-upload-scope.walk.mjs:102-106`）。 | `electron/capabilityCore/canvasShotHandover.ts:282`、`src/workbench/ai/v4/spendCardFailure.ts:45` |
| ★1 用户怎么用 | 当创作者在分镜表或 Agent 刚物化 / 刚同步镜头到画布并立刻点击生成（或批量生成 / 新图重跑）时，我希望 Nomi 按我点下那一刻的提示词与参考图发出生成，且只有在我真的改动了提示词或参考图时才拦截，以便不会因防抖自动保存尚未落盘而被误拒。流程：1) 拆好分镜表或收到同步镜头 → 2) 点击行内生成 / 新图重跑 / 批量生成 → 3) 渲染层在派发起点以共核纯函数算出当前节点语义快照随 `canvas-submit` 带给主进程 → 4) 主进程执行参考上传 → 5) `beforeSend` 用该派发快照校验，自动保存晚到落盘或尚未落盘均正常放行，仅真实改参考/提示词/连线时拦截 → 6) 正常向供应商发出生成并回流结果。不做什么：不改防抖保存节奏、不阻塞点击去等全项目落盘、不改界面样式或文案。已知坑：若上传比 600ms 防抖更快且用户编辑未 blur，磁盘尚未看到该编辑（已记入残余风险）。真实任务：1) 分镜表镜 8「新图重跑」（`tests/ux/storyboard-table-exec.walk.mjs`）；2) 分镜批量与最后镜点击缝合（`tests/ux/generation-lock-exit-dispatch-seam.walk.mjs`）；3) 真窗拆好分镜后点新镜头生成（`verify-nomi` + `fake-apimart`）。指标（目标→信号→指标）：误拒率为 0%（量具：`storyboard-table-exec.walk.mjs` + `appIntegrationCanvasShot.test.ts`），真改参考拦截率为 100%（量具：`appIntegrationCanvasShot.test.ts` + `agent-reference-upload-scope.walk.mjs`）。 | `tests/ux/storyboard-table-exec.walk.mjs`、`tests/ux/generation-lock-exit-dispatch-seam.walk.mjs`、`tests/ux/agent-reference-upload-scope.walk.mjs` |
| ★1b 连带界面 | 不新增或修改任何界面文案。原有拒收文案（`agentPanelV4.spendCard.failure.generation_reference_scope_changed`）仅在用户真的改了参考/提示词时出现；正常生成不再错误弹出「这一镜在上传参考图期间被改过，没有发出去」或节点红态 `生成失败`。 | `src/workbench/ai/v4/spendCardFailure.test.ts`、真窗截图 |
| ★1c 老用户 | 不适用：不改动任何持久化项目文件、模型目录或设置格式；`scopeSnapshot` 是 IPC 请求上的可选运行期字段，老项目打开与生成照常工作，退回旧版无数据兼容问题。 | `docs/fixes/2026-12-11-canvas-scope-guard-dispatch-snapshot.root-cause.json` |
| ★2 谁说了算 | 概念：`canvas.shot-run`（`electron/capabilityCore/appIntegrationCanvasShot.ts`）与 `generation.reference-upload-scope`（`electron/capabilityCore/generationReferenceScope.ts`）。发起时的「当前范围」唯一主人是发起派发的渲染层 store（`useGenerationCanvasStore`，后台项目为 `savedGraph`），经共享纯函数 `electron/shared/canvas/canvasNodeScopeSnapshot.ts`（唯一一份规则，跨进程复用）算出语义快照随派发请求进入主进程 `createCanvasScopeGuard`；`project.json` 只是异步防抖持久化副本，不再充当派发起点基线。到点/取消/窗口关闭后仍由 `createCanvasShotRuns` 的既定观察者/收回逻辑负责收尾；不会把「磁盘尚未落盘（不知道/滞后）」误当成「用户修改了范围（失败）」。全部家由 `door-map` 列出：`taskIpcHandlers.submitCanvasShot` → `appIntegrationCanvasShot.withCanvasScopeGuard` → `canvasShotHandover.createCanvasScopeGuard`。 | `node scripts/door-map.mjs createCanvasScopeGuard`、`node scripts/door-map.mjs withCanvasScopeGuard`、`node scripts/door-map.mjs submitCanvasShot` |
| ★3 源头无错与单源演进 | ① 源头无错（`shared-core`）：抽取 `electron/shared/canvas/canvasNodeScopeSnapshot.ts` 作为渲染层与主进程唯一共核快照函数（处理 JSON 往返等价、统一剥离 5 个 UI 运行态戳、用 `present/missing/unavailable` 判别联合取代裸字符串 `"__missing__"`），派发入口 `generationRunController` 携带快照经唯一提交管道到达 `createCanvasScopeGuard`；`beforeSend` 仅当磁盘态既不匹配派发快照、又不是尚未落盘的起点盘态时才拦截。为什么不选「先等自动保存落盘再取快照」：1) 违背原则 1（入口处已有权威范围却先刷盘再回读）；2) 每次单点/批量每镜都要串行序列化并 fsync 整份 `project.json`，高节点画布延迟与锁竞争严重；3) 后台项目/切换项目时 `persistActiveWorkbenchProjectNow()` 无法落盘，仍会竞态。② 仓库内单源演进：同提交删除 `canvasShotHandover.ts` 内私有的 `"__missing__"` 哨兵与盘起点重算逻辑，不留双轨与 fallback，不做 `__missing__` 放行特例，不加重试兜底。方向复盘：`docs/engineering/direction-check/2026-12-11-canvas-scope-guard-dispatch-snapshot.md`。 | `pnpm run check:root-cause-contracts`、`pnpm run check:concept-owners` |
| ★4 全状态 | 空：无生成不触发守卫。加载/上传中：正常执行参考上传并在 `beforeSend` 校验范围。成功：自动保存晚到落盘或未落盘均通过校验，正常发出生成并回流结果。失败：用户真改参考/提示词/连线后，`beforeSend` 在供应商 POST 前抛出 `generation_reference_scope_changed`，零扣费并按既有失败卡提示。部分成功：批量中仅被修改的那一镜拦截，其余镜不受影响。取消中：用户取消仍走既有 `LocalTaskCancelledError` / `withdrawConsent` 收口。过期：与失败态同走 `generation_reference_scope_changed`。能力不可用：不适用（不新增模型/外部能力依赖）。无文案或布局变化。 | `electron/capabilityCore/appIntegrationCanvasShot.test.ts`、`src/workbench/ai/v4/spendCardFailure.test.ts` |
| 5 中途表 | 见下表（上传前 / 上传中 / 已发出 × 停 / 关窗 / 断网 / 重启 / 连点）。 | `electron/capabilityCore/appIntegrationCanvasShot.test.ts` |
| 6 外部数据与失败 | 不新增外部供应商协议或外部文件解析；`beforeSend` 拦截发生在供应商 HTTP 请求发出之前，未知失败不甩锅给用户 key，沿用既有 `handOverFailureOf` 语义码映射。 | `electron/capabilityCore/canvasShotHandover.ts:61-85` |
| ★7 性能 | 不适用：纯 bug 修复，不新增用户交互；相比「派发前等全项目写盘」方案，本方案仅在派发时对单个目标节点及其入边做一次 O(入边数) 内存序列化，无额外磁盘 I/O 或主线程阻塞。 | `electron/shared/canvas/canvasNodeScopeSnapshot.ts` |
| 8 真实条件 | Windows：unverified（本机 macOS）；英文界面：已验证（`agent-reference-upload-scope.walk.mjs` 含 zh+en 双轨）；最小窗口：unverified（未改 UI）；真规模：unverified（未改大画布渲染）；干净安装：已验证（隔离 profile `verify-nomi` + 走查）；真付费：unverified（按协调要求本线不设 `NOMI_SPEND_OK`、不跑 `*.paid.mjs`）；键盘全程：unverified（未改 UI）。 | `verify-nomi` 证据目录 + 走查日志 |
| 拍板图清单 | 不适用：纯 bug 修复（`pure-bugfix`），不改布局、元素、样式或文案。 | `docs/engineering/test-routing.json` |
| ★9 验收与回滚 | **验收清单（动手前定）**：1) 误拒回归（新物化节点自动保存晚到落盘）修前红、修后绿；2) 误拒回归（已有节点刚经分镜同步、自动保存晚到落盘）修前红、修后绿；3) 自动保存尚未落盘的快上传正常通过；4) **反例（防全部放行）**：派发开始后用户真的换了参考图（无论是新节点还是已有同步节点）、改了提示词、删了入边或删了已同步节点，`beforeSend` 必须拦截并抛出 `generation_reference_scope_changed` 且供应商 POST 为 0；5) `tests/ux/storyboard-table-exec.walk.mjs` 修前红（镜 8 失败）、修后全绿；6) `tests/ux/generation-lock-exit-dispatch-seam.walk.mjs` 本机全绿；7) `tests/ux/agent-reference-upload-scope.walk.mjs`（zh+en）全绿；8) 真窗 `verify-nomi`（`--vendor fake-apimart`）在分镜表拆好后对新镜头点生成，无「参考范围变了」拒收卡、确认/生成流程正常。**回滚**：`git revert <merge-sha>`，无数据迁移与配置残留。 | `npx vitest run electron/shared/canvas/canvasNodeScopeSnapshot.test.ts electron/capabilityCore/appIntegrationCanvasShot.test.ts src/workbench/generationCanvas/runner/canvasSingleSubmitCharacterization.test.ts` + 3 条走查 + `verify-nomi` |

### 中途表（格 5）

| 状态 | 用户点停 | 关窗 | 断网 | 重启 | 连点 |
|---|---|---|---|---|---|
| 派发前（计算快照） | 尚未提交，无请求 · 不扣费 · 无回执 | 尚未提交，无请求 · 不扣费 · 无回执 | 尚未提交，不触网 · 不扣费 · 无回执 | 恢复上次落盘态 · 不扣费 · 无回执 | `nodesInFlight` + `submit` 去重，仅放一笔 · 不重复扣费 · 同一 Run |
| 上传中（`beforeSend` 前） | 渲染层撤回/取消，未到供应商 POST · 不扣费 · Run 记 `not_sent` / `withdrawn` | `releaseSender` 收回未发同意，不发 POST · 不扣费 · Run 记 `not_sent` | 上传失败，不发 POST · 不扣费 · 节点显示上传失败 | 进程中断未发 POST，重开后无已受理任务 · 不扣费 · 节点可重发 | 同节点 `node_generation_in_flight` 拒绝第二次 · 不重复扣费 · 沿用原 Run |
| 已过 `beforeSend`（供应商 POST 后） | 渲染层不再等，主进程观察者接手收完 · 按供应商实际受理扣费 · Run 账本留回执 | 主进程观察者继续收完并在重开时回流 · 按实际受理扣费 · Run 账本留回执 | 轮询转可找回，绝不二次 POST · 不重复扣费 · Run 保留 `taskId` | `recoverOrphans` 恢复观察与结果落地 · 不重复扣费 · Run 账本留回执 | 同节点在途拒收，重发需 `resendDecisionId` · 不重复扣费 · 沿用原 Run |
