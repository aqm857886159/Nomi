# 方向检查：助手重做一镜与画布真相一致性（#279）

**这一处的全图在哪**：`docs/plan/2026-11-16-agent-writes-params-seam.md`（`agent-writes-params`；画布读面与付费卡摘要为表外配套面）。

### 0. 一句话根因

模型解析漏用供应商信息，付费卡摘要省略清晰度，回执与画布读面又遗漏参考图、改动字段和镜头标识，导致助手重做一镜时给出的报价和改动说明与画布不一致。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| Bug 1a：`metaso/MiniMax-H3` 480p 报价 170（2K）而非 68（480p） | 无 `meta.archetypeId` 调用 `resolveModelArchetype({ modelKey: "MiniMax-H3", vendorKey: "metaso" })` 时，`entry.ts` 未看 `vendorKey` 声明的 `familyIdentifierPatterns`，落到 APIMart/KIE 默认 `2K` 档案 | 身份解析丢供应商上下文 |
| Bug 2：付费卡摘要缺清晰度 | `nodePointerSummary` 仅在 `side` / `receipt` 输出 `resolution`，`card` / `row` 丢弃 | 读面投影字段不一致 |
| Bug 4：3 张外部参考图回执说 `t2v / 0 refs` | `draftCanvasLanding.ts` 只统计同计划 `anchorIds`，忽略外部 `landing.edges` 且把 `references: undefined` 当作 `[]` | 未知被折叠为 0 |
| Bug 5：改第 3/9 镜回执只列 3 个锚 + 画布缺 shot linkage | `WRITTEN_SHOT_IDS` 是 `Symbol`，JSON 序列化后丢失且回执不输出 `editedShots`；`canvasRead.ts` 未输出 `operationId` / `shotId` | 身份与改动事实过不了序列化边界 |

### 2. 为什么这一类会一直出现

入口（`resolveModelArchetype`、`summarizeDraftedShotsForModel`、`canvasRead`、`executeCanvasPlanPatchBatch`）在各自环节重算或丢失了已有的身份/事实：供应商键、清晰度、外部边、以及 `(operationId, shotId)`。只要这些事实在边界上缺省就被默写成默认值（`2K`、`t2v`、`0`、隐藏），下游回执和付费卡就会把「不知道」说成「确定结论」。

#### 三条体验铁律

| 铁律 | 对应 | 最小证据 |
|---|---|---|
| ⑩ 说的=摆的 | **核心命中**：回执/付费卡/报价与画布卡片上的模型档位、480p、参考图数、改动镜号和字段必须逐项一致 | `electron/capabilityCore/remakeCanvasTruth279.test.ts` 与 `src/workbench/ai/pointer/nodePointerFace.test.ts` |
| ⑪ 能选到 | `resolveModelArchetype` 统一收口 `vendorKey` 级 `familyIdentifierPatterns`，所有入口拿到同一 `minimax-h3-metaso`（480p 默认） | `electron/shared/modelArchetypes/entry.ts` |
| ⑫ 点了=以为的 | 不适用（本次不改交互按钮目标） | — |

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 任一新增 `metaso` 视频模型只要调用点漏传 `meta.archetypeId`，仍会落到别家档案默认值 | 在 `remakeCanvasTruth279.test.ts` 调用 `resolveModelArchetype({ modelKey: "MiniMax-H3", vendorKey: "metaso" }, ...)` 应返回 `minimax-h3-metaso` |
| 跨 JSON/IPC 边界后 `update_shots` 回执仍会丢 `WRITTEN_SHOT_IDS` 并把锚点排在被改镜头前 | 对 `executeCanvasPlanPatchBatch` 结果做 `JSON.parse(JSON.stringify(...))` 后调用 `summarizeDraftedShotsForModel` 断言仅列 `shot-3` / `shot-9` 与 diff |

### 4. 靶子独立性检查

- 本次断言从创作者可见结果出发：480p 报价 68.2（而非 170）、付费卡露清晰度、外部 3 图不为 0、第 3/9 镜 diff 可见、画布读面露 `(operationId, shotId, shotLabel)`。
- 保留 `draftCanvasLandingEdges.test.ts` 对「显式 `edges: []` = 0 vs `edges: undefined` = 未知」的既有区分，避免把正常行为改坏。
- 已知约束：`Nomi#2370` 正在改 `agentPanelSpendCard.ts` / `useAgentPanelSpendCard.ts` / `AgentPanelV4SpendBar.tsx`，本次只改 `nodePointerFace.ts` 保持零冲突。

### 5. 这一整块归谁（P0）

这一整块：画布镜头重做时模型档案、报价清晰度、参考与改稿回执、画布读面关联的一致性。
归谁：唯一主人（electron/shared/agentLane/draftCanvasLanding.ts）负责把模型档位、参考图数和逐镜改动汇总到草稿回执。
我们哪里绕开了它：`entry.ts:337` 未在 `resolveBaseArchetype` 咨询 `vendorKey` 级 `familyIdentifierPatterns`；`generationDocumentPlan.ts:126` 与 `generationPlanPatch.ts:149` 漏传 `catalogRowFor` 的 `meta`；`draftCanvasLanding.ts:247` 仅依赖不可序列化的 `Symbol` 且把缺失参考压成 `0`。

**成熟实现对照（必填）**：
- **L1（标准/协议）**：JSON Schema / RFC 6901 严格区分「字段缺失（unknown）」与「显式空数组（0）」；本次在 `draftCanvasLanding.ts` 保持 `references === undefined` 与 `edges === undefined` 语义不折叠。
- **L2（开源参考）**：OpenTimelineIO [clip.cpp](https://github.com/AcademySoftwareFoundation/OpenTimelineIO/blob/main/src/opentimelineio/clip.cpp#L92-L99) 在编辑后保留缺媒体事实而不是静默清零；同样地，我们在外部参考未解析时标明数量未知。
- **L3（UI 组件原语）**：`nodePointerSummary` 统一为单一投影函数，`card` / `row` / `receipt` 共用 `resolution` 字段，避免各视图手抄摘要拼装。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在每个提示词或单个测试里补特判 | 最低，但漏掉其他入口 | 会；无 `meta` 调用仍落 `2K`，Symbol 仍丢 | 高 | 否 |
| 换一种做法 | 按供应商解析档案，付费卡显示清晰度，回执统计参考图并读取可序列化的 `editedShots`，画布读面输出 `operationId` / `shotId` | 需核对各读面 | 跨进程传输后仍能按镜头核对改动，参考信息缺失时显示未知 | 低 | 是 |
| 删掉 | 省略回执中的参考图数与逐镜改动 | 创作者需逐卡复核 | 报价和镜头关联问题仍在 | 高 | 否 |

### 7. 用户要权衡的核心

创作者确认花费前，可以对照画布上的镜头编号，核实清晰度、报价、参考图数和每一镜改了什么。

## 特征测试清单（动结构前先锁住）

- `electron/capabilityCore/remakeCanvasTruth279.test.ts`（覆盖 Bug 1a、Bug 4、Bug 5 与 `canvasRead` `(operationId, shotId, shotLabel)` 关联）
- `src/workbench/ai/pointer/nodePointerFace.test.ts`（覆盖 Bug 2 `card` / `row` / `receipt` / `side` 清晰度输出与缺省省略）
- 待 Heavy 槽运行确认：`electron/shared/modelArchetypes/resolutionOrder.test.ts`、`electron/shared/agentLane/draftCanvasLandingEdges.test.ts`、`electron/capabilityCore/generationPlanPatch.test.ts`、`electron/shared/agentCapabilities/canvasRead.test.ts`
