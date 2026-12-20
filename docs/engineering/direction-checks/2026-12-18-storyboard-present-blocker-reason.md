# 方向检查：文稿方案生成前置策略阻断丢失真实原因（RW）

**这一处的全图在哪**：表外交叉点（涉及 `docs/engineering/seams.json` 的 `agent-writes-params`、`archetype-panel-request` 与 `upstream-error-reason` 的 `laneFailureFromDecision` 出口，但「分镜前置策略闸 → `storyboard.present` → 主进程拒收边界」这段跨进程回传未在交接处表登记；概念主人在 `docs/engineering/concept-owners/agent-lane.tool-failure-boundary.json`、`docs/engineering/concept-owners/storyboard.plan-per-request.json`、`docs/engineering/concept-owners/storyboard.batch-confirmation.json` 与 `docs/engineering/concept-owners/agent-panel.user-visible-failure-text.json`）。链路：UI 侧 `StoryboardPlanEditor.tsx:369-373` 调 `resolveGeneratableGate`（`src/workbench/creation/storyboard/strategyGate.ts:60-70`）命中 `ResolveBlocker` 后用 `describeBlocker`（`src/workbench/creation/storyboard/strategyText.ts:96-100`）渲染具体原因；而 Agent / 外部 MCP 侧经 `mcpGenerationTools.ts:338` → `presentStoryboardAuthoring`（`electron/capabilityCore/generationDocumentPlan.ts:141-180`）→ `requestRendererDecision('storyboard.present')` → `capabilityApplyHandler.ts:322` → `presentStoryboard`（`src/workbench/capability/storyboardPresent.ts:84-86`）拿到同一个 `ResolveBlocker` 后直接 `throw new Error('storyboard_strategy_blocked')`，在主进程被 `safeFailure`（`electron/capabilityCore/generationTransportAdapters.ts:144-171,631-635`）吞成 `generation_execution_failed` 并附 `submissionStarted: false`，再经 `laneFailureFromDecision`（`electron/shared/agentLane/laneFailureFromDecision.ts:76-89`）降成裸码 `generation_not_started`，面板（`src/workbench/ai/lane/laneToolFailureText.ts:189` + `src/i18n/locales/agentToolFailure.ts:23`）只剩「这一步没成，Nomi 没有开始生成。」，外部 MCP（`electron/capabilityCore/mcpToolErrorResults.ts:17-37`）也只拿到未登记的内部错误串。

### 0. 一句话根因

渲染层 `src/workbench/capability/storyboardPresent.ts:84-86` 在策略闸命中后丢弃了结构化 `ResolveBlocker` 并向跨进程通道抛出裸字符串 `new Error('storyboard_strategy_blocked')`，使主进程 `electron/capabilityCore/generationDocumentPlan.ts:141-180` 无法在单源拒收边界（`refuseGeneration` + `GenerationProblem`）翻译成可行动的阻断事实，最终被传输兜底（`safeFailure` → `laneFailureFromDecision`）压缩成零信息的 `generation_not_started`。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `#1924#issuecomment-7843048445` #2（`pb05` A 段创作页走查：Agent 转视频被 `resolveGeneratableGate` 拦下只显示「这一步没成，Nomi 没有开始生成」，外部 MCP 亦只见裸串） | `storyboardPresent.ts:86` 抛裸 `Error('storyboard_strategy_blocked')`，无 `GenerationRefusal` / `problem` 载荷，`safeFailure` 落到兜底码并按 `submissionStarted === false` 转为 `generation_not_started` | **跨进程边界抛裸异常，绕开闭合拒收边界（与 `7973d9a3a` 同文件同形）** |
| `7973d9a3a`（2026-09-22，同文件 `storyboardPresent.ts`：确认/取消一律回 `{ status: 'presented' }` 扔掉结论） | 渲染层只回通用壳、不回传结构化决定，导致 `generate` 落进 `generation_approval_unavailable` | **渲染层回包丢失结果事实，迫使主进程兜底报错（同文件前例）** |
| **RW 热点说明（4 处触发点对照）** | | |
| 热点① `src/workbench/capability/`（14 天 4 fix → 本刀第 5） | 近期 `5e4d5db14`、`538af1950`、`c83694a96`、`952a1cfd6` 均改 `capabilityApplyHandler.ts` / `productionHandOverShotsOp.ts`（导出首镜、QA 三态、托管设置、打开不落盘） | **目录共住热点**（其中 `538af1950` 同属「消除静默假态、诚实透传原因」） |
| 热点② `src/workbench/generationCanvas/agent/`（14 天 9 fix → 本刀第 10） | 近期 `669d5185c`、`22cc8a2b8` 改 `storyboardPlanEdits.ts` 行身份；`75fe845e9`、`61f6a57ef`、`7d0726619`、`f271fc30c`、`538af1950` 改 `shotVerify*.ts` QA 三态 | **目录共住 + 跨层类型未共享**（`ResolveBlocker` 仍住 `storyboardStrategy.ts:187`，未进 `electron/shared/`） |
| 热点③ 概念「Agent 工具失败的一个边界」（14 天 9 fix → 本刀第 10） | `electron/shared/generationProblem.ts` / `toolInputIssues.ts` 等历次修补（如 `61194e769`、`7edc48c68`、`49d8597b4`、`69fcf9b0a`）皆因域内拒收未进闭合 `GenerationProblem` 或字段细节在传输层被剥离 | **完全同类**：拒收原因未在产生处定码并沿闭合信封直达模型与面板 |
| 热点④ 概念「一次请求写到哪一份文稿方案」（14 天 2 fix → 本刀第 3） | `electron/capabilityCore/generationDocumentPlan.ts` 同模块内 `refuseIfStoryboardRejected`（`:89-104`）已将渲染层 `{ status: 'rejected', issues }` 转为 `refuseArgument`，但 `presentStoryboardAuthoring`（`:141-180`）只认 `status === 'presented'`、缺阻断翻译分支 | **同文件半收口**：写设计已接结构化拒收，呈送生成仍靠抛裸异常 |

### 2. 为什么这一类会一直出现

1. **静态门岗只锁了一侧进程**：`electron/capabilityCore/generationDomainRefusalsCarryCodes.test.ts:24-33` 扫描了主进程能力核 8 个文件里的裸 `throw new Error(`，却够不到渲染层 `src/workbench/capability/storyboardPresent.ts`。跨 `requestRendererDecision` 边界时，渲染层仍能合法地抛出无码 `Error('storyboard_strategy_blocked')`，绕过 `GenerationRefusal` 审查直接打穿到 `safeFailure` 的兜底码。
2. **结构化类型归属与消费者跨层割裂**：`PlanIssue`、`MergeProposal`、`SplitProposal` 已在共享层 `electron/shared/videoCapabilities/planResolver.ts:64-115`，但把它们收成闸结果的 `ResolveBlocker` 仍定义在渲染层 `src/workbench/generationCanvas/agent/storyboardStrategy.ts:187-190`。主进程 `generationDocumentPlan.ts` 既不能直接 import `ResolveBlocker`，也没有闭合 `GenerationProblem` 翻译入口。
3. **同一文件内写与呈送两套协议**：`generationDocumentPlan.ts` 对 `storyboard.extend-design` / `upsert-design` / `patch-design` 已约定「渲染层返回 `{ status: 'rejected', issues }` → `refuseIfStoryboardRejected` 转成 `refuseArgument`」，而同文件的 `presentStoryboardAuthoring` 仅把用户点取消收成了结构化 `'declined'`，把策略阻断留成了裸异常。

#### 三条体验铁律

| 铁律 | 命中判定与原因 | 最小证据 |
|---|---|---|
| ⑩ 说的=摆的 | **连带命中**：文稿分镜的时长/模型与档案限制冲突时，前置策略闸已拦截，但阻断结构在回传途中丢失，Agent 看不到冲突镜号与限制值，无法把草稿改对 | `strategyGate.mainResolve.test.ts` 与 `storyboardPresent.ts:84-86` → `laneFailureFromDecision.ts:76-89` 链路对比（`problem` 与 `issues` 均为空） |
| ⑪ 能选到 | **不适用**：`planResolver` 已基于实时目录档案裁决模型与时长上下限，并非清单缺失 | — |
| ⑫ 点了=以为的 | **主命中**：创作者在创作页让 Agent 把分镜转视频时，预期与 UI 点击「生成」一致（开跑或看到缺模型/超限/需合并的具体原因）；实际在 `pb05` A 段只看到「这一步没成，Nomi 没有开始生成。」，无法判断下一步该改时长、合并还是配模型 | `tests/ux/full-walk/playbooks/pb05-pause-resume.walk.mjs:44-80`（A 段实窗走查现象）对比 `StoryboardPlanEditor.tsx:369-373` `describeBlocker` 输出 |

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 1. 凡 `storyboard.present` 命中 `split`（超上限）、`merge`（低于下限需合并）或 `no.candidates`/`model.missing`，桌面 Agent 面板一律只印「这一步没成，Nomi 没有开始生成。」，模型因拿不到 `shotId` 与合法上下限而在下一轮盲目重试或停手 | 在单测中向 `presentStoryboard` 注入超上限视频镜并串接 `presentStoryboardAuthoring` → `safeFailure` → `laneFailureFromDecision`，断言返回 `code: 'generation_not_started'` 且无 `problem` / `issues` |
| 2. 外部 MCP 客户端经同一条 `presentStoryboardAuthoring` 触发策略阻断时，`buildToolErrorOutcome`（`mcpToolErrorResults.ts:17-37`）只能吐出未登记内部串 `storyboard_strategy_blocked`，无结构化恢复动作 | 用 `buildToolErrorOutcome('nomi_operation_plan', new Error('storyboard_strategy_blocked'))` 断言 `errorCode === null` 且无 `GENERATION_INPUT_INVALID_HINT` 恢复指引 |
| 3. 渲染层今后在 `storyboard.present` 或其它 `requestRendererDecision` 处理器新增前提拦截并沿用 `throw new Error(...)` 时，会继续躲过 `generationDomainRefusalsCarryCodes.test.ts` 棘轮并退化成 `generation_execution_failed` / `generation_not_started` | 检查 `electron/capabilityCore/generationDomainRefusalsCarryCodes.test.ts:24-33` `SCANNED` 清单（不含 `src/workbench/capability/`） |

### 4. 靶子独立性检查

- 复现靶子与实现独立：现象来自 `#1924#issuecomment-7843048445` #2 与独立全流程走查 `tests/ux/full-walk/playbooks/pb05-pause-resume.walk.mjs` A 段实窗观测，对照基准是同一策略闸在 UI 的既定表现 `StoryboardPlanEditor.tsx:369-373`（`describeBlocker`）。
- 无「修对反而掉分」的错靶子：现有 `src/workbench/capability/storyboardPresent.test.ts` 与 `electron/capabilityCore/storyboardPresentDecision.test.ts` 均未覆盖 `resolveGeneratableGate` 命中阻断的情形；`generationDomainRefusalsCarryCodes.test.ts` 的豁免表 `NOT_A_MODEL_REFUSAL` 中也不含 `storyboard_strategy_blocked`。

### 5. 这一整块归谁（P0）

这一整块：分镜方案生成前策略阻断的跨进程结构化回传、主进程单源拒收建模（`GenerationRefusal` / `GenerationProblem`），以及 Agent 面板与外部 MCP 的同源原因呈现。
归谁：主进程生成拒收唯一边界 `electron/capabilityCore/transportFailure.ts:53-74`（`GenerationRefusal` / `refuseGeneration`）与闭合原因词表 `electron/shared/generationProblem.ts:26-200`（`GenerationProblem` / `generationProblemModelText`）；传输归一 `electron/capabilityCore/generationTransportAdapters.ts:144-171`（`safeFailure`）与 lane 转换 `electron/shared/agentLane/laneFailureFromDecision.ts:57-120`；面板翻译边界 `src/workbench/ai/lane/laneToolFailureText.ts:145-217`；外部 MCP 错误输出 `electron/capabilityCore/mcpToolErrorResults.ts:17-98`；策略判据源头 `electron/shared/videoCapabilities/planResolver.ts:64-115` 与渲染闸客户端 `src/workbench/creation/storyboard/strategyGate.ts:60-70`。
我们哪里绕开了它：`src/workbench/capability/storyboardPresent.ts:84-86` 拿到 `resolveGeneratableGate` 返回的 `ResolveBlocker` 后没有作为结构化结果交给主进程拒收边界，而是直接 `throw new Error('storyboard_strategy_blocked')`；同时 `ResolveBlocker` 类型滞留在渲染层 `src/workbench/generationCanvas/agent/storyboardStrategy.ts:187-190`，`electron/capabilityCore/generationDocumentPlan.ts:141-180` 的 `presentStoryboardAuthoring` 只处理 `status === 'presented'`，既未像同文件 `refuseIfStoryboardRejected`（`:89-104`）那样把渲染层阻断转成 `refuseGeneration`，又因渲染层文件不在 `electron/capabilityCore/generationDomainRefusalsCarryCodes.test.ts:24-33` 扫描范围内而躲过了裸 `throw` 门岗。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 保留 `storyboardPresent.ts:86` 抛 `'storyboard_strategy_blocked'`，仅在 `safeFailure` / `laneFailureFromDecision` / `agentToolFailure` 补认该字符串，或把渲染层 `describeBlocker` 散文塞进 `Error.message` 透传 | 小（局部补映射或透传字符串） | **会继续出现**：只认粗码仍丢失具体 `shotId` / 时长上下限 / 拆并建议；在渲染层拼散文透传则违背 R15/C5（英文模型正文与 zh/en 面板文案混流、绕开 `GenerationProblem` 闭合词表、外部 MCP 仍缺结构化动作） | 高（结构性双轨与文案失配继续扩散） | 不推荐 |
| 换一种做法 | 无成熟外部库可代管 Nomi 本地的 `StoryboardPlan` × 模型档案策略阻断与付费前拒收语境（P0 领域约束；成员语义沿用借 RFC 9457 设计的 `electron/shared/generationProblem.ts:14`）。① 把 `ResolveBlocker`（仅依赖已在 `electron/shared/` 的 `SplitProposal` / `MergeProposal` / `PlanIssue`）从 `src/workbench/generationCanvas/agent/storyboardStrategy.ts:187-190` 迁入 `electron/shared/videoCapabilities/planResolver.ts`（`storyboardStrategy.ts` 重导出，保持单源）；② **删掉** `src/workbench/capability/storyboardPresent.ts:86` 的 `throw new Error('storyboard_strategy_blocked')`，比照 `'declined'` 的结构化回包改为返回 `{ status: 'blocked', designId, shotIds, blocker }`（未弹卡所以用 `status: 'blocked'` 比混入 `'presented'` 更诚实）；③ 在 `electron/capabilityCore/generationDocumentPlan.ts` 的 `presentStoryboardAuthoring` 接入 `status === 'blocked'` 分支（与同文件 `refuseIfStoryboardRejected` 同构），经 `refuseGeneration` 映射进闭合 `GenerationProblem`——`split` / `merge` / `duration.*` 复用 `duration_not_in_mode`（在 `generationProblem.ts` 补齐单边 `min` / `max` 与拆并事实模型正文）、`no.candidates` → `no_default_model`、`model.missing` → `unknown_model`、`mode.*` → `mode_not_in_model`，同时驱动 `laneToolFailureText.ts` zh/en 摘要与外部 MCP `safeTransportFailure` 收敛到同一条拒收边界 | 中（共享 `ResolveBlocker` 类型 + 删裸抛改结构化回包 + 补 `generationProblem` 映射 + 补单测） | **源头消灭这一类**：`storyboard.present` 的策略阻断在物理上只能经 `GenerationRefusal` + `GenerationProblem` 离开能力核，渲染层不再能靠裸 `Error` 跨进程透传；Agent 面板、模型上下文、遥测与外部 MCP 同读一份闭合原因 | 低（不改策略判定算法本身，只打通已存在的结构化阻断与拒收通道；需同步检查 `storyboardPresentDecision.test.ts` 对未知 `status`/`decision` 的阳性对照仍成立） | **推荐（协调裁决：换做法收口单源拒收边界）** |
| 删掉 | 最小可删单位：删掉 `src/workbench/capability/storyboardPresent.ts:84-86` 对 `resolveGeneratableGate` 的调用（仅保留 UI `StoryboardPlanEditor.tsx` 拦截） | 极小（删 3 行） | 会从下游冒出新问题：Agent 绕开前置闸后先生成锚卡、再把超限镜头送进下游编译或被供应商静默截断，直接违反 **⑩ 说的=摆的** 与 **⑫ 点了=以为的**（UI 拦而 Agent 不拦） | 高（静默截断 + 双入口标准分裂） | 不推荐 |

### 7. 用户要权衡的核心

不需要额外产品拍板，建议直接按「换一种做法」把 `ResolveBlocker` 下沉到 `electron/shared/`、删掉 `storyboard_strategy_blocked` 裸抛并由 `generationDocumentPlan.ts` 经 `refuseGeneration` + 闭合 `GenerationProblem` 统一收敛 Agent 与外部 MCP（实现时 `split`/`merge` 复用 `duration_not_in_mode` 并补齐单边上下限与拆并动作正文，确保面板与模型均拿到具体限制与下一步）。

## 特征测试清单（动结构前先锁住）

- 已有锁定现状的相关测试：
  - `src/workbench/capability/storyboardPresent.test.ts`（锁住 `started` / `declined` / `nothing-to-run`、`shotIds` 范围与并发冲突守卫；**尚未锁住 `resolveGeneratableGate` 返回 `ResolveBlocker` 时的行为**）
  - `electron/capabilityCore/storyboardPresentDecision.test.ts`（锁住 `presentStoryboardAuthoring` 的三种既定结局与 `unavailable` 阳性对照；**尚未锁住 `status: 'blocked'` 分支**）
  - `src/workbench/creation/storyboard/strategyGate.mainResolve.test.ts`（锁住 `resolveGeneratableGate` 对真解析核心 `split` 阻断与单镜作用域隔离）
  - `electron/shared/agentCapabilities/generationShotScope.parity.test.ts`（锁住 `presentStoryboardAuthoring` 与 `presentStoryboard` 的 scope 一致性）
  - `electron/shared/generationProblem.test.ts`、`src/workbench/ai/lane/laneToolFailureText.test.ts`、`electron/capabilityCore/generationDomainRefusalsCarryCodes.test.ts`（锁住闭合原因码表穷尽覆盖与能力核无裸 `throw` 棘轮）
- 动结构前先补的特征测试（钉住现状缺陷后翻绿）：
  - 在 `src/workbench/capability/storyboardPresent.test.ts` 与 `electron/capabilityCore/storyboardPresentDecision.test.ts` 补齐 `split` / `merge` / `model.missing` / `no.candidates` 四类阻断矩阵：先锁住改前 `throw new Error('storyboard_strategy_blocked')` 经 `safeFailure` + `laneFailureFromDecision` 落成 `generation_not_started` 的现状，再切为验证结构化 `blocked` 回包经 `refuseGeneration` 到模型正文、zh/en 面板摘要与外部 MCP `buildToolErrorOutcome` 均携带具体原因与 `shotId`/上下限事实。
