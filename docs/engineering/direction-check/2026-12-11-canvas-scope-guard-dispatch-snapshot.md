# 方向检查：画布范围守卫与防抖自动保存竞态（RW）

**这一处的全图在哪**：`result-to-project`（`docs/engineering/seams.json`：`electron/capabilityCore/canvasShotRunApi`、`src/workbench/generationCanvas/runner/`）+ `docs/plan/2026-10-05-engine-convergence-cut1-step12-design-card.md` + `docs/engineering/direction-check/2026-12-09-spend-admit-handover-lifecycle.md`

### 0. 一句话根因

主进程 `createCanvasScopeGuard` 在派发起点重读异步滞后的磁盘 `project.json` 当作「用户点击生成时的范围基线」，没有让派发入口自带渲染层 store 的实时范围快照，导致任何尚未经防抖自动保存落盘的新物化节点或刚同步的分镜节点在上传期间自动保存落盘时被误判为「用户修改了参考范围」。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `41f991431`（#1849）后 `storyboard-table-exec.walk.mjs` 镜 8「新图重跑」失败 | 点击「新图重跑」先 `syncShotNodeWithRow` 更新渲染层 store，未等 600ms 防抖保存即派发；主进程起点读盘拿到同步前旧快照，上传参考图期间自动保存写入同步后快照，`beforeSend` 误拒 `generation_reference_scope_changed` | 入口之后读滞后副本来推算派发基线 |
| `41f991431`（#1849）后 `generation-lock-exit-dispatch-seam.walk.mjs` / 新物化分镜镜头误拒 | 新物化画布节点尚未落盘，主进程起点读盘得到 `"__missing__"`；上传期间自动保存落盘新节点，`beforeSend` 误拒 `generation_reference_scope_changed` | 入口之后读滞后副本来推算派发基线 |
| `aa4d8dd10`（接线 `beforeSend`） | 将 `beforeSend` 接到 `dispatchTask` 后，所有走参考图上传的画布提交（单节点、分镜行、批量、Agent D2 移交）都暴露在同一盘滞后竞态下 | 入口之后读滞后副本来推算派发基线 |

### 2. 为什么这一类会一直出现

渲染层 `useGenerationCanvasStore` 是用户实时编辑与分镜/Agent 物化的权威工作内存，`project.json` 只是经 600ms 防抖异步落盘的持久化副本。`#1849` 引入 `createCanvasScopeGuard` 时，没有让派发请求在入口携带它发起那一刻的语义范围快照，而是让主进程在派发时重读磁盘 `project.json` 当起点基线，违背了「身份和主人跟着东西走」（原则 1）。此前补丁只在快照里剥离 UI 运行态字段，没有解决「起点快照读错了主人」的架构问题。

#### 三条体验铁律

| 铁律 | 类根因落点 | 最小证据 |
|---|---|---|
| ⑩ 说的=摆的 | 适用：用户在分镜表或画布上看到的新镜头/同步后的参考图，点击生成时必须按界面摆出的当前范围发出，不被后台防抖落盘误拦 | `electron/capabilityCore/appIntegrationCanvasShot.test.ts` + `tests/ux/storyboard-table-exec.walk.mjs` |
| ⑪ 能选到 | 不适用：不涉及模型档案选项或下拉列表 | — |
| ⑫ 点了=以为的 | 适用：点「生成 / 新图重跑」后，在未改动参考的情况下应正常发出生成；仅在上传期间用户真的改了参考/提示词/连线时才拦截拒收 | `tests/ux/storyboard-table-exec.walk.mjs` + `tests/ux/generation-lock-exit-dispatch-seam.walk.mjs` + `tests/ux/agent-reference-upload-scope.walk.mjs` |

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 任何「先改 store 再立即点生成」的入口（分镜行生成、参考已变新图重跑、批量物化、快捷改图）在参考上传跨越自动保存窗口时都会随机或必然误报 `generation_reference_scope_changed` | `node tests/ux/storyboard-table-exec.walk.mjs`（镜 8 必红） |
| 若用「起点读到 `__missing__` 就放行」打补丁，同步已有节点（镜 8 非 `__missing__`）仍红，且新节点上传期间用户真换参考图会被漏放 | `npx vitest run electron/capabilityCore/appIntegrationCanvasShot.test.ts` |

### 4. 靶子独立性检查

- 两条红走查（`tests/ux/storyboard-table-exec.walk.mjs`、`tests/ux/generation-lock-exit-dispatch-seam.walk.mjs`）和既有 D2 走查（`tests/ux/agent-reference-upload-scope.walk.mjs`）均早于本次修复存在，并非本线所写；靶子正确反映真实用户痛点，无需修改走查断言。

### 5. 这一整块归谁（P0）

这一整块：画布单镜付费派发的语义范围快照与上传前范围漂移守卫
归谁：`electron/shared/canvas/canvasNodeScopeSnapshot.ts:1`（渲染层与主进程共用的唯一语义范围快照纯函数）+ `electron/capabilityCore/canvasShotHandover.ts:282`（`createCanvasScopeGuard` / `withCanvasScopeGuard`）
我们哪里绕开了它：`electron/capabilityCore/appIntegrationCanvasShot.ts:432` 与 `electron/capabilityCore/canvasShotHandover.ts:290` 在主进程派发时直接读 `project.json` 作为 `initialNodeSnapshot`，没有从派发入口（`src/workbench/generationCanvas/runner/generationRunController.ts:206` → `catalogTaskActions.ts:464` → `taskApi.ts:276` → `taskIpcHandlers.ts:96`）携带渲染层发起那一刻的语义范围快照。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 `createCanvasScopeGuard` 里特判 `__missing__` 放行，或加失败重试 | 低 | 会：已有节点刚同步（镜 8）非 `__missing__` 仍误拒；且新节点上传期用户真换参考会被放行 | 高（破坏花钱保护且治标不治本） | 否（明令禁止） |
| 换一种做法 | 方案 A（选定）：抽 `electron/shared/canvas/canvasNodeScopeSnapshot.ts` 共核纯函数，由派发入口（`generationRunController`）携带发起时的语义范围快照随 `canvas-submit` 到达 `createCanvasScopeGuard`；`beforeSend` 只在磁盘范围既不等于派发快照、又不是尚未落盘的起点盘态时才拦截。方案 B（弃用）：派发前 `await persistActiveWorkbenchProjectNow()` 等全项目落盘再取快照 | 方案 A：中低（沿既有单通道透传一个字段）；方案 B：高（每次点击/批量每镜串行写整份 `project.json`，且后台项目无法 flush、flush 期间仍有竞态） | 方案 A：自动保存晚到（新节点或已同步节点）与自动保存尚未落盘均结构上不再误拒，真正改动仍拦截；唯一残余边界是上传耗时短于防抖窗口且未触发 blur 时盘上尚未看到内存改写 | 低 | **推荐方案 A** |
| 删掉 | 删掉 `createCanvasScopeGuard` 的画布节点范围比对 | 低 | 会失去上传期用户改提示词/换参考图的花钱保护，`agent-reference-upload-scope.walk.mjs` 失败 | 高（花错钱红线） | 不可删 |

### 7. 用户要权衡的核心

让「发起时的语义范围快照」沿着唯一的画布付费提交管道从渲染层带入主进程守卫，既避免阻塞点击去等整份 `project.json` 落盘，又在结构上消灭自动保存晚到造成的误拒，同时完整保留用户真改参考/提示词时的拦截保护。

## 特征测试清单（动结构前先锁住）

- `electron/capabilityCore/appIntegrationCanvasShot.test.ts`（现有 `reference-upload window` 用例 + 新增自动保存晚到/尚未落盘/真换参考图反例用例）
- `electron/shared/canvas/canvasNodeScopeSnapshot.test.ts`（跨进程共核快照：JSON 往返一致性、UI 戳剥离、参考/连线变更灵敏度）
- `tests/ux/storyboard-table-exec.walk.mjs`（修前复现红：镜 8 新图重跑超时未发请求）
- `tests/ux/generation-lock-exit-dispatch-seam.walk.mjs`（批量与单镜缝合走查）
- `tests/ux/agent-reference-upload-scope.walk.mjs`（D2 移交上传期用户改镜必须拦）
