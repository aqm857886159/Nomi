# 设计卡：节点进度按来源分栏、停止钮由运行声明的停的路推出

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

```
改动名：进度按来源分两栏（心跳 / 报数），停止钮由这次运行声明的停的路推出  线/负责人：L-nightly-1217b-reds  类别：[长跑][可打断]
```

根因复盘：[direction-check](../engineering/direction-checks/2026-12-18-progress-by-source.md)。协调拍板：来信 E（两栏、停的路由干活的一方声明）、来信 F（没声明就没有停止钮；只拆名字不改行为的「不再等」动作只在有真实调用方时才建——普查结果是零，见 ★1c 表）。

### 功能分类
- [x] 新界面 / 改交互
- [ ] 花钱
- [x] 长跑 / 可打断
- [ ] Agent 行为
- [x] 大数据量 / 画布 / 长列表
- [ ] 生成效果
- [x] 数据格式
- [x] 新增功能 / 性能

| 格 | 结论 | 证据 |
|---|---|---|
| ★0 先查别人 | ① **ComfyUI 官方**（最好的一家：它就是这次出事的供应商，进度和打断都由它自己的通道给）· [comms_messages](https://docs.comfy.org/development/comfyui-server/comms_messages)：`progress` / `executing` / `status` 经 ws 推，是服务端自己知道的事实；[comms_routes](https://docs.comfy.org/development/comfyui-server/comms_routes)：`POST /interrupt`「stop the current workflow execution」· **确认了**「百分比和阶段只归 ws 那一栏写」「ComfyUI 的停的路 = 按 prompt 打断」。② **Replicate HTTP API** · [predictions.cancel](https://replicate.com/docs/reference/http#predictions.cancel)：`POST /v1/predictions/{id}/cancel`，预测对象自带 `urls.cancel`——能不能停是这次运行自己带的数据 · **改了**我们的做法：停的路做成存在进度上的数据（`TaskCancelRoute`），不是按供应商名字或任务号前缀去猜。③ **TanStack Query** · [query cancellation](https://tanstack.com/query/latest/docs/framework/react/guides/query-cancellation)：「if you consume the `AbortSignal`, the Promise will be cancelled」，否则默认不取消、照常跑完 · **确认了**「能不能停由干活的一方声明，不声明就不停、照常走完」（云端只能轮询的运行不给停止钮）。出口：不涉及：没有新增、扩大或挪动挡人的保护；云端运行没有停止钮时，它的出口仍是阶段时限落「可找回」（`src/workbench/generationCanvas/runner/generationPhaseDeadline.ts`，`generationPhaseDeadline.test.ts`「云端运行没声明停的路」那条钉住）。 | 链接；`check:pr-judgement` |
| ★1 用户怎么用 | 当我在画布上用本机 ComfyUI 生成一张图时，我想一直看到真实的百分比、需要时能点停止并真的停下那一次，以便知道它在动、也不白等。步骤：1) 选 ComfyUI 模型点 ↑；2) 卡上出现「排队中 / 第 N 个节点」和百分比；3) 轮询照常每几秒查一次，百分比不跳回空；4) 停止钮一直在，点了打断这次 prompt、卡回空闲；5) 出片后进入「正在保存」，停止钮收回。**不做什么**：不给只能轮询的云端运行加停止钮（停不下上游，停了钱照花，协调来信 F 否掉）；不改外观、文案。**已知坑**：升级那一刻已在跑的那次没有停的路（★1c）。真实任务：A) 本机 ComfyUI 出图（ws 报数 + 轮询），B) APIMart 视频（只靠查询回包的百分比，#2051 `generation-idle` 走查那条路），C) 文本卡续写中点停止。主指标：轮询 N 圈后百分比与停止钮仍在的比例 = 100%（量具 `progressSourceOwnership.test.ts` 第 1 条）；质量：点停打断的是这次的 prompt（第 2 条）；护栏：APIMart 真百分比照常显示（第 3、4 条 + `tests/ux/generation-idle.walk.mjs`）。基线：main 上第 1、2、4 条红。 | `src/workbench/generationCanvas/runner/progressSourceOwnership.test.ts`；`tests/ux/generation-idle.walk.mjs` |
| ★1b 连带界面 | 画布遮罩（`NodeGeneratingOverlay`）、文本卡页脚（`TextDocumentNode`）、任务中心「停止」行动作（`taskCenterEntries` → `resolveRunningCancelKind`）三处停止钮读同一个 `taskCancelRoute`；任务中心百分比、分镜表行状态、节点指针、生成反馈都经 `progressViewOf` 读同一份。文案一字不改。full-walk 目录 J01/J02/J03 的「停止」按产品改写（只在声明了停的路时有）。 | `taskCenterEntries.test.ts`；`tests/ux/full-walk/catalog.mjs` |
| ★1c 老用户 | **项目存盘**：升级前存的进度是一层扁平的；载入时在跑的卡一律清进度（原有行为），任务号照旧从顶层 `progress.taskId` 补到运行记录、收成「可找回」——`canvasSnapshotNormalizer.test.ts`「升级前的旧扁平进度」钉住；终态卡上留着的旧扁平进度没人读（读的人都先看状态，`progressView` 读不到两栏就是空）。**升级那一刻在跑的那一次**：没有声明停的路，这一次不给停止钮（来信 E 接受），下一次生成就有。**找回续查（重新拉取 / 打开项目自动续查）**：本机任务在翻成「在跑」那一刻按任务号声明 `local-job`，取回途中照样能停；云端任务不声明；找回的 ComfyUI 运行不重新接 ws、也不声明，没有停止钮——和 main 一样（main 上找回后阶段是 `still-generating`、任务号不是 `local-` 开头，按阶段名猜也猜不出按钮）。找回那条路不报「正在保存」（下载落盘包在那一次查询里），本机任务取回途中的停止钮一直到收尾，和 main 一样。`recoverTaskActions.cancelRoute.test.ts` 两条钉住。退回上一版：新形状的进度在载入时同样被清掉，打得开。**停止的调用方普查（来信 F）**：见下「停止调用方普查」表——产品里对没声明停的路的云端运行调停止的入口为零，所以不建「不再等这次运行」的独立动作；三条只有测试在调的改钉「没声明 → 不动作」。 | `src/workbench/generationCanvas/store/canvasSnapshotNormalizer.test.ts`；`tests/ux/timeout-recover.walk.mjs`（种子刻意保留旧扁平形状） |
| ★2 谁说了算 | 进度写：`store/runRecordHelpers.ts#mergeProgress`（唯一合并，只换输入带的那一栏；换运行号整份不要）；进度读：`model/progressView.ts#progressView`；能不能停：`model/taskCancelRoute.ts#taskCancelRoute`（新登记概念 `canvas.run-cancel-route`，禁止再定义 `canInterruptGenerationTask` / `createProgress`）；脏标记仍归 `canvas.run-progress-durability`。「1」靠什么保持：输入类型三选一互斥（心跳一报 `report?: never`，轮询写不到百分比和供应商阶段，tsc 拦）；按钮和 `requestTaskCancel` 读同一个函数；`CANCEL_PATHS` 按 `via` 穷举（漏一条 tsc 红）。写入方与读者见下「调用方表」。 | `node scripts/door-map.mjs setNodeProgress`；`docs/engineering/concept-owners/canvas.run-cancel-route.json` |
| ★3 源头无错与单源演进 | ① 类型上分栏：`HeartbeatProgressInput` / `ReportProgressInput` / `IdentityProgressInput` 互斥，轮询那一报物理上写不进报数栏；停的路是运行声明的数据，读的人不再看阶段名；开始落地时运行器在同一个 `onProgress` 入口收回（`cancel: null`），三处报「正在保存」不会漏收。② 旧决定：`taskCancellation.ts` 按阶段名 / 任务号前缀判（2026-09 起）——今天证实它让停止钮跟着轮询节拍闪，删掉；`createProgress` 整份替换——删掉；提交后那段 `isTaskCancelRequested` 判断不可达（守卫已在提交那一下接住），删掉。本机任务号契约收成 `electron/shared/contracts/localTaskJobId.ts` 一处（主进程发号、渲染层认号同源）。 | `git grep canInterruptGenerationTask createProgress`（零）；`check:concept-owners` |
| ★4 全状态 | 排队中：心跳「排队中」，任务中心可免费取消排队；提交中（resolving / requesting）：图片 / 视频没有停止钮（还没回执，没有停的路）；文本卡从排队起就有（运行控制器在排队那一报声明 `text-stream`，和 main 一样全程能停）：没发出去时点停 = 撤回，执行者不走、请求不发、不花钱、卡回空闲（`textRunStopBeforeSend.test.ts` 钉排队、解析两段），发出去以后点停掐断流；生成中：ComfyUI / 本机任务 / 文本流有停止钮，只能轮询的云端没有（和 main 一样）；百分比来自干活的一方，轮询不盖；正在保存：停止钮收回（ComfyUI 在 main 上也不给；本机任务在 main 上会给、点了会在保存途中取消，现在不给）——相对 main 唯一收掉的一处，协调 2026-12-18 判定接受，理由：这时结果已经出好，停下只会把它丢掉，留着按钮反而害人；卡住由阶段时限兜底落「可找回」；成功 / 失败 / 可找回：没有停止钮；**取消中**：ComfyUI 立刻回空闲；本机任务等主进程确认才回空闲，确认回来时卡已换了一次运行就不碰它；本机处理不改状态，由处理自己删掉没出片的卡；能力不可用：不适用（不涉及模型或外部资源的有无）。 | `progressSourceOwnership.test.ts`；`localTaskControl.test.ts`；`textRunStopBeforeSend.test.ts` |
| 5 中途表 | 见下表。 | 测试路径见表 |
| 6 外部数据与失败 | ComfyUI ws（`progress` 的 value/max、`executing`）→ 报数栏，百分比不在 0–100 丢弃；ComfyUI `/interrupt`：旧服（主进程回 `legacy`）只保证删得掉排队项，如实提示（`comfyuiCancel.queueOnly`）——结局类型 `electron/shared/contracts/comfyuiCancelResult.ts` 主进程、preload、桥、渲染层共用一份，名字写错 typecheck 红（上一版渲染层判的 `'queue-only'` 主进程从来不回，这句永远出不来）；查询回包的 `progressPercent` → 报数栏，没带就不写（上一次的数留着）；本机任务 `tasks.cancel` 失败 → 提示「没停下来」，卡不动。 | ComfyUI 官方链接（★0）；`runRecordHelpers.mergeProgress.test.ts` |
| ★7 性能 | 不新增交互；百分比 tick 仍只改内存、不标脏（`canvasRunActions.idle.test.ts`「30 秒纯百分比 0 次标脏」照绿）；`mergeProgress` 每报 O(1)。perf 基准 `tests/perf/run-outcome-projection-bench.mjs` 种子已换新形状。 | `canvasRunActions.idle.test.ts`；`tests/perf/run-outcome-projection-bench.mjs` |
| 8 真实条件 | 真 ComfyUI：未验证（本机没有，替身走的是产品的 ws 桥和运行器，只换桌面桥）；APIMart 百分比：`generation-idle` 走查本机跑（见 PR 验收证据）；英文界面：`generation-idle --en` 本机跑过、截图亲眼看过；Windows / 最小窗口：未验证（不改布局与文案）。 | PR `## 验收证据` |
| 拍板图清单 | 不适用：不改布局、元素、样式或文案；停止钮的出现条件只按运行事实收紧，外观不变。 | — |
| ★9 验收与回滚 | **验收清单（动手前定）**：1) `progressSourceOwnership.test.ts` 6 条，main 上第 1、2、4 条红，修后全绿；2) 反例「什么都不做」：把 `mergeProgress` 改回整份替换 → 第 1、2、3、4、6 条与 `mergeProgress` 单测 3 条红；3) 反例「全部拦下」：`taskCancelRoute` 恒返回 null → 第 2、3、6 条 + 两条「点停止」红；4) 把落地时收回去掉 → 第 6 条红；5) 去掉文本流的声明 → `textActions.test.ts` 与 `textEntries.ipc.integration.test.ts`「点停止」红；5b) 找回不声明本机任务的路 / 找回对谁都声明 → `recoverTaskActions.cancelRoute.test.ts` 第 1 / 第 2 条各红；6) `generation-idle` 走查（APIMart 真百分比）仍绿；7) 停止调用方普查表逐行核（下表）。回滚：revert 本 PR 的合并提交（无数据迁移，新形状进度在载入时被清）。独立验收：合并前协调另派。 | `pnpm vitest run src/workbench/generationCanvas/runner/progressSourceOwnership.test.ts` |

### 中途表（格 5）

| 状态 | 用户点停 | 关窗 | 断网 | 重启 | 连点 |
|---|---|---|---|---|---|
| 提交中（还没回执） | 没有停止钮（文本运行从排队起有：没发出去 = 撤回不发；流开着 = 掐断流 · 不再出字 · 运行记「已取消」） | 主进程观察者接手 · 按供应商实际受理 · 运行记录 | 提交失败照原有失败卡 · 不重发 | 载入时清进度，有任务号收「可找回」 · 不重发 | 同节点在飞去重（原有） |
| 生成中（ComfyUI / 本机任务） | 按声明的路停：ComfyUI 打断这次 prompt 回空闲；本机任务等确认回空闲 · 运行记「已取消」 | 同上 | 轮询失败宽限后「可找回」· 不重发 | 同上；旧记录没有停的路，那一次不给停止钮 | 第二次点停：路已收（状态不再是 running），什么都不做 |
| 生成中（只能轮询的云端） | 没有停止钮（和 main 一样） | 同上 | 同上 | 同上 | — |
| 正在保存 | 停止钮已收回 | 主进程照常落地 | 落地失败「可找回」 | 同上 | — |
| 本机处理（剪辑 / 深度） | 放下登记，处理自己删掉没出片的卡 | 处理随窗口结束 | 不涉及网络（深度首次下模型失败 → 错误卡可重试） | 载入时剪辑卡收「被打断」错误卡 | 同上 |

### 调用方表（写入方）

| 写入方 | 改前 | 改后 |
|---|---|---|
| 运行器 `catalogTaskActions.ts`（resolving / requesting / waiting / finalizing） | 整份替换 | 只写心跳栏；拿到回执时声明停的路（ComfyUI / 本机任务）；文本的路由运行控制器在排队那一报声明，运行器只接 abort、发出前已叫停就不发；报「正在保存」时收回 |
| 轮询 `catalogTaskPolling.ts`（从 catalogTaskActions 搬出） | 每圈整份替换成「生成中」 | 只写心跳；回包带百分比时另写报数栏 |
| ComfyUI ws 桥 `comfyuiProgressBridge.ts` | 整份替换、自己抄回 taskId | 只写报数栏 |
| 找回续查 `recoverTaskActions.ts` | 整份替换 | 心跳一报 + 有百分比时报数一报；本机任务号声明 local-job（和 main 一样能停） |
| 本机剪辑 `trimVideoToNode.ts` / 深度 `startVideoDepthDerivation.ts` | 整份替换，靠阶段前缀被认成可停 | 写报数栏，建卡 / 重试时声明 `local-processing` |
| 改图 `useNodeImageEditing.ts`、粘贴 `clipboardImagePaste.ts` | 整份替换 | 写报数栏，不声明停的路（main 上也没有停止钮） |
| 设计实验室 `processFeedbackLabKit.tsx` 等夹具 | 扁平形状 | 两栏形状 |

验收第 1 轮退回后新改的两处接口（2026-12-18）：

| 接口 | 调用方（`git grep`） | 改后 |
|---|---|---|
| `createRunOwnOutcomes(...).start(cancel?)` | 唯一调用方 `generationRunController.runGenerationNode` | 文本运行传 `text-stream`（排队那一报就能停），其余不传，和之前一样；排队时已叫停 → 不调执行者 |
| `ComfyuiCancelResult`（新，`electron/shared/contracts/comfyuiCancelResult.ts`） | 主进程 `cancelComfyuiPrompt` / `interruptComfyuiTask` → IPC `electron/comfyuiIpc.ts` → preload `electron/preload/runtimeBridge.ts` → 桥类型 `src/desktop/bridge.ts` → 渲染层 `localTaskControl.ts`；测试 `localTaskControl.test.ts`（mock 改按桥类型写）、`progressSourceOwnership.test.ts`（回 `targeted`，不变）、`electron/comfyuiProgressSocket.test.ts`（不变）；脚本 `scripts/comfyui-real-server-verify.mjs`（对未知 id 判 `targeted`，真服按官方回 `nothing-to-cancel`，同改） | `legacy` → 「只能移除排队任务」那句；`targeted` / `nothing-to-cancel` 不出字；`failed` → 「没能确认已取消」；名字写错 typecheck 红 |


读者（`NodeGeneratingOverlay`、`NodeGenerationStatus`、`NodeStageSurface`、`nodePointerFace`、`localImageOpPhase`、`storyboardRowStatus`、`generationFeedback`、`taskCenterHelpers` / `taskCenterEntries`、`startVideoDepthDerivation` 的在跑判断）一律改经 `progressViewOf`，显示结果不变（各自测试照跑）。

### 停止调用方普查（来信 F）

`requestTaskCancel` 在 main 上的全部调用方（`git grep requestTaskCancel origin/main -- src electron electron-pi`，排除测试）：

| 调用方 | main 上对云端运行（非 ComfyUI、非 local- 任务号）调了会怎样 | 改后 |
|---|---|---|
| 画布遮罩 `NodeGeneratingOverlay.tsx` | 不会调：按钮要 `canInterruptGenerationTask` 为真，云端恒为假 | 不会调：按钮要 `taskCancelRoute` 非空，云端不声明 |
| 文本卡页脚 `TextDocumentNode.tsx` | 只对文本运行；在跑就有按钮，点了登记 + 回空闲 | 只对文本运行；排队起声明 text-stream（运行控制器），同样登记 + 回空闲；没发出去时执行者不走 |
| 任务中心 `TaskCenterPanel.tsx` 的 `interruptRunning` | 不会调：行动作要 `resolveRunningCancelKind === 'interrupt'`，云端为 `none` | 同上，读 `taskCancelRoute` |
| Agent 工具（`src/workbench/ai/**`、`electron-pi/**`） | 不调（无引用） | 不调 |
| MCP `nomi_run_control` cancel（`electron/productionRun/productionRunControl.ts:61`） | 只改制作 Run 的状态，不碰渲染层取消登记 | 不变 |
| 阶段时限到点（`generationPhaseDeadline.ts`） | 不经 `requestTaskCancel`：守卫到期抛「可找回 / 诚实失败」 | 不变 |
| 关项目 / 退出应用 | 不经 `requestTaskCancel`：项目上下文失效时运行不再写这个项目，主进程观察者接手 | 不变 |

结论：没有真实调用方靠 `requestTaskCancel` 结束云端运行，不建「不再等这次运行」的独立动作。只有测试在调的三条改钉：

| 测试 | 改前 | 改后 |
|---|---|---|
| `canvasSingleSubmitCharacterization`「等结果时用户点停」 | 云端运行点停 → 空闲、队列记取消 | 没声明停的路 → 点了不动作（`present` 没被叫），结果照常落、队列记成功 |
| `canvasSingleSubmitCharacterization`「提交还在路上时用户点停」 | 同上，不进轮询 | 没声明 → 不动作，拿到回执后照常查、照常落 |
| `generationPhaseDeadline`「用户点停止」 | 云端运行点停 → 立刻空闲 | 没声明 → 不动作，照常到一轮查结果的时限落「可找回」（出口仍在）；「点停立刻打断正在等的那一下」由同文件 `awaitWithinPhase`「被叫停」与 `progressSourceOwnership` 的 ComfyUI 点停那条（真声明了路的运行）钉住 |
| `textActions`「点停止」、`electron/ai/textEntries.ipc.integration`「点停止」 | 传 `{ id }` 裸对象 | 走运行自己声明的路：进度按运行号落进 store，先断言 `cancel` 是 text-stream 再点停，原断言一条不改 |
| `startVideoDepthDerivation` B1 撤销后收尾 | 手拼 `{ progress: { phase } }` | 用撤销前那一刻的卡（带处理自己声明的路） |


### 停止钮普查（七字段，`ui-click-census`）

本 PR 只改三处停止钮「什么时候出现、点了走哪条路」，外观和文案不动。

| 设计来源 / 组件 | 变体 / 状态 | 无障碍角色 + 名称 | 用户动作 | 预期的界面状态和副作用 | 测试 ID | 证据 |
|---|---|---|---|---|---|---|
| 画布遮罩 `GeneratingCancelButton`（`nodes/render/CardCommon.tsx:342`），挂在 `NodeGeneratingOverlay` | 生成中且 `taskCancelRoute(node)` 非空（ComfyUI 拿到回执起 / 本机任务 / 本机处理）；云端只能轮询、正在保存、排队、提交中：不渲染 | button「取消这次生成」/「Cancel this generation」 | 点击 | ComfyUI：调 `/interrupt` 打断这次 prompt、卡立刻回空闲、运行记「已取消」；本机任务：等主进程确认才回空闲；本机处理：放下登记，处理自己删掉没出片的卡；旧 ComfyUI 只能删排队项 → 行内提示 `comfyuiCancel.queueOnly` | `progressSourceOwnership.test.ts` 第 1、2、6 条；`localTaskControl.test.ts` | vitest 日志（PR `## 验证`） |
| 文本卡页脚按钮（`nodes/render/TextDocumentNode.tsx:251`） | 文本运行从排队起（运行控制器声明 `text-stream`）；正在保存：不渲染 | button「停止」/「Stop」（名称取自按钮文字） | 点击 | 主进程那条 HTTP 真断，卡回空闲，运行以「已取消」收尾、不进红色错误 | `textActions.test.ts`「点停止」；`electron/ai/textEntries.ipc.integration.test.ts`「点停止」 | 同上 |
| 任务中心运行行动作（`taskCenter/TaskCenterRow.tsx:123`，`interrupt_generation`） | 运行行且 `resolveRunningCancelKind(node) === 'interrupt'`（读同一个 `taskCancelRoute`）；排队行是「取消」（免费，未改） | button「中断」/「Interrupt」 | 点击 | 同画布遮罩（走同一个 `requestTaskCancel`）；失败时行内显示原因 | `taskCenterEntries.test.ts` | 同上 |

### 能力不可用时（`ui-capability-unavailable`）

| 要外部资源的动作 | 没有这个能力时界面显示什么 | 下一步 |
|---|---|---|
| ComfyUI 停止（要本机 ComfyUI 支持 `/interrupt`） | 旧版只能删排队项：卡照样回空闲，行内提示「这版 ComfyUI 只能安全移除排队任务；如果任务已经运行，它会在本地继续完成」 | 升级 ComfyUI 后再停就是真打断 |
| ComfyUI 停止时本机 ComfyUI 不在 / 调用失败 | 卡回空闲，行内提示「没能确认 ComfyUI 已取消任务；它可能仍在本地运行」 | 到 ComfyUI 自己的队列里看一眼 |
| 本机任务停止时主进程取消失败 | 卡不动（仍在跑），行内提示「没能确认本机任务已停下；它可能还在运行」（新键 `generationCommon.localTaskCancel.failed`；main 上借用 ComfyUI 那句，antigravity 等本机任务停不下来时会说成 ComfyUI，协调 2026-12-18 定在本 PR 改） | 再点一次，或等它跑完 |
| 云端只能轮询的运行（供应商没有取消接口） | 没有停止钮（和 main 一样），进度照常显示 | 等它跑完；卡住时到阶段时限落「可找回」，从那里续查或重来 |
