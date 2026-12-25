# 方向检查：失败态重试、受理前失败收据静默与未知错误原因隐藏

**这一处的全图在哪**：表外（三处独立的失败反馈呈现边界：`ProjectAgentResidentShell` 的错误条 / 失败行重试 → `useAgentPanelV4Actions.send`；`GenerationReceiptPointers` / `generationReceiptFacts` → `generationPresentationOutcome`；`NodeErrorReport` → `generationFailureActions` / `describeSurfaceFailure`）。

### 0. 一句话根因

失败态的呈现与恢复层分别丢掉了唯一主人已经算好的事实：重试入口丢掉了 `turnId` 与当前草稿，收据读面丢掉了 `failedBeforeSending`，节点错误卡丢掉了 `unknown` 类别下已抽取的 `readableDetail.title`。

### 1. 归类表：bug → 直接原因 → 类

| 子问题 | 直接原因 | 类 |
|---|---|---|
| 红条点重试只清错或回填草稿 | `ProjectAgentResidentShell.tsx` 的 `recoverFromFailure` 只把上一句填回输入框，未复用 `flowHandlers.onRetry` 的 `retryFromEntryId`；`panelErrorBanner` 只清错聚焦，未在有草稿时重新提交 | 动作与既有恢复原语分叉（铁律 ⑫） |
| 图像受理前失败在出价关闭后静默消失 | `generationReceiptFacts.ts` 的 `wentOut` 只取 `generating` 与 `takenByCanvas`，丢弃 `outcome.failedBeforeSending`，导致 `GenerationReceiptPointers` 返回 `null` | 共享读面吞掉主人已有的失败结局（铁律 ⑫ / 原则 2） |
| 节点失败卡隐藏具体未知原因 | `NodeErrorReport.tsx` 对 `unknown` 错只渲染 `describeSurfaceFailure(message).reason`，该入口按 `'key' in problem.reason` 过滤掉了 `readableDetail.title`，退回通用「生成失败」 | 消费层选错投影出口，吞掉已有的可读标题（原则 2） |

### 2. 为什么这一类会一直出现

三处都属于「主人侧已经有结构化事实，但展示层为防御或历史包袱各自做了一次二次裁剪」：
- 重试处仍保留了早期自定义事件时期的「只填草稿」语义，而文本回合重放早已有 `retryFromEntryId` 原语（且不绕过 `spendConfirmGrant`）；
- 收据列表把 `receiptShots` 同时服务于「供 Agent/测试读已交出的节点 ID」和「供对话流展示这次出价的最终结局」，未把 `failedBeforeSending` 的展示身份分开；
- `NodeErrorReport` 把 `describeSurfaceFailure`（适合技术详情折叠外只露分类名的 Agent 错误条）当成了标题唯一来源，未保留 `report.reason` 中已抽取的非技术 `readableDetail.title`。

#### 三条体验铁律

| 铁律 | 类根因回答 | 最小证据 |
|---|---|---|
| ⑫ 点了=以为的 | 点红条「重试」预期真正重发当前请求或按 `turnId` 重放；出价关闭后受理前失败的图应如实显示失败行而不是静默消失；有可读原因的未知错误应直接显示该原因 | `ProjectAgentResidentShell.errorBar.test.tsx`、`GenerationReceiptPointers.test.ts`、`NodeErrorReport.technicalDetails.test.tsx` |

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 面板错误条或流内失败行继续让用户手动再点一次发送，甚至覆盖掉用户刚打好的新草稿 | `ProjectAgentResidentShell.errorBar.test.tsx` 中 `turnId` 重放与有草稿/空草稿重试断言 |
| 图像或视频在受理前失败且出价已关闭时，聊天收据完全消失，画布节点停在 `idle` | `GenerationReceiptPointers.test.ts` 断言 `receiptShots` 包含 `failedBeforeSending: true` 且 `receiptNodeForLine` + `receiptLine` 报 `failed`/`partial` |
| 有可读说明行的 `unknown` 报错在节点卡上只显示通用「生成失败」 | `NodeErrorReport.technicalDetails.test.tsx` 断言可读 `unknown` 错误显示真实标题且 `<pre>` 保持折叠 |

### 4. 靶子独立性检查

- 既有 `GenerationReceiptPointers.test.ts` 只守 `receiptShotNodeIds` 排除 `not_sent`，没有守 `GenerationReceiptPointers` 是否在聊天里把受理前失败露出来；本次保留 `receiptShotNodeIds` 契约并用新断言钉住收据行可见性与 `failed`/`partial` 聚合。
- 既有 `NodeErrorReport.technicalDetails.test.tsx` 只守纯技术串 `opaque_response_78f` 不展开 `<pre>`；本次保留该用例，新增可读 `unknown` 标题用例。

### 5. 这一整块归谁（P0）

这一整块：Agent 与画布失败态的事实投影及重试接线
归谁：我们唯一的主人 `src/workbench/ai/ProjectAgentResidentShell.tsx:423`（`recoverFromFailure` 与 `panelErrorBanner`）、`src/workbench/ai/pointer/generationReceiptFacts.ts:28`（`receiptShots` / `receiptNodeForLine`）与 `src/workbench/generationCanvas/nodes/NodeErrorReport.tsx:80`（消费 `generationFailureActions` 与 `describeSurfaceFailure`）
我们哪里绕开了它：`ProjectAgentResidentShell.tsx:423` 未复用 `flowHandlers.onRetry` 的 `retryFromEntryId` 原语；`generationReceiptFacts.ts:33` 丢掉了 `generationPresentationOutcome` 给出的 `failedBeforeSending`；`NodeErrorReport.tsx:81` 用会剥掉 `detail.title` 的 `copy.reason` 覆盖了 `report.reason`。

**成熟实现对照（必填）**　**L1** RFC 9457 Problem Details（https://www.rfc-editor.org/rfc/rfc9457 ）区分稳定错误类别与可读 `title`/`detail`，展示层直接呈现已知可读标题而非一律退回泛化文案；**L2** Vercel AI SDK（https://github.com/vercel/ai ）将回合级重试（按消息/输入 ID 原地重放）与草稿输入解耦，并把失败状态保留在同一条消息/工具回执上而非静默清空；**L3** React 单一状态源推导（https://react.dev/learn/choosing-the-state-structure ）要求展示层直接读取主人算好的结局，不在下游二次丢弃失败项。这三处均为 Nomi 的按镜头花钱与 `ProductionRun` 领域接线，因此在既有单主人处做最小修复，不新增包装层或并行状态。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在每个失败面各自加文案提示或测试特例 | 不修真实重试、静默失败与原因隐藏 | 会，用户仍看到空收据、假重试与泛化「生成失败」 | 高 | 否 |
| 换一种做法 | 复用既有原语与主人输出：`recoverFromFailure` 复用 `retryFromEntryId`、`panelErrorBanner` 有草稿即 `submit()`；`receiptShots` 保留 `failedBeforeSending: true` 并由 `receiptNodeForLine` 折算为 `error`（同时保持 `receiptShotNodeIds` 排除契约）；`NodeErrorReport` 在 `unknown` 且 `report.reason` 比通用文案更具体时渲染 `report.reason` | 4 个生产文件 + 3 个测试文件小改，不碰 `errorTaxonomy*.ts`，`selfWrittenLocDelta = 0` | 大幅收口：三处均直接消费各自唯一主人的现有字段 | 低 | 是 |
| 删掉 | 删掉错误条重试按钮或关闭后的收据行 | 创作者失去原地恢复和结果反馈能力 | 不会，但直接损害体验 | 高 | 否 |

### 7. 用户要权衡的核心

不改动 `errorTaxonomy*.ts` 的前提下，在三处消费边界如实保留并复用已有事实（`turnId`、`failedBeforeSending`、`readableDetail.title`），换取零冲突、零自写增量的即时可用性修复。

## 特征测试清单（动结构前先锁住）

- `src/workbench/ai/ProjectAgentResidentShell.errorBar.test.tsx`（已有面板级错误条与反馈/关闭用例，新增有草稿重发、空草稿聚焦、`turnId` 重放、无 `turnId` 回填用例）
- `src/workbench/ai/pointer/GenerationReceiptPointers.test.ts`（保留 `receiptShotNodeIds` 排除 `not_sent` 契约，新增 `receiptShots` 露出 `failedBeforeSending` 与 `receiptNodeForLine` / `receiptLine` 报 `failed`/`partial` 用例）
- `src/workbench/generationCanvas/nodes/NodeErrorReport.technicalDetails.test.tsx`（保留 `opaque_response_78f` `<pre>` 折叠用例，新增可读 `unknown` 标题直显用例）
- `src/workbench/generationCanvas/nodes/NodeErrorReport.providerQuote.test.tsx`（既有 400 非 `unknown` 原话用例未动，契约保持不变）
