# 方向检查：W1 (`#1920`) 创作者边界投影断层（A / D / WinCopy）

> 范围说明：按第二十一轮裁决，原 W1-E 已彻底拆出并归入视频重构第 1 步第一片（`Composition` 唯一画幅真源）；本分支零改动任何 W1-E / 预览画幅 / 分镜画幅文件，仅交付 **W1-A（含 `clickTarget`）+ W1-D + W1-WinCopy**。

**这一处的全图在哪**：表外（本次覆盖三处跨表面边界投影：节点失败卡滚动宿 `src/workbench/generationCanvas/nodes/NodeErrorReport.tsx` 与 `NodeRecoverableReport.tsx`、编组进时间轴资格投影 `src/workbench/generationCanvas/model/frameTimelinePlan.ts` 与 `agent/sendFrameToTimeline.ts`、凭据存储文案与错误边界 `electron/catalog/secrets.ts` 与 i18n，以及走查驱动点击定位 `tests/ux/ui-driver.mjs`）。

### 0. 一句话根因

领域主人（排片规划、错误展开宿、跨平台安全存储）在向工具栏、右键菜单、节点卡和文案投影时丢弃了结构化事实，导致下游靠布局兄弟、布尔值、平台硬编码或文本 DOM 顺序猜测。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| W1-A（`技术详情 >` 未展开 & 紧凑卡挤坏） | `<TechnicalDetailsBlock>` 放在 `NODE_SCROLL_REGION_CLASS_NAME` 外挤压底部按钮；`ui-driver.mjs` 纯文字点击命中前序 `<p>` 提示 | 宿主边界错位 + 驱动靶子误命中（铁律 ⑫ 点了=以为的） |
| W1-D（组工具栏 `进时间轴` 静默禁用） | `useCanvasGroupToolbar` 只读布尔 `frameHasTimelineUnits`，丢弃 `planFrameTimelineUnits().skipped`，按钮无原因包裹层 | 阻塞转嫁代价未说明（铁律 ⑫ 点了=以为的 / 原则 4） |
| W1-WinCopy（Windows 泄露「系统钥匙串」） | `settings.ts` / `apimartVerification.ts` / `secrets.ts` 硬编码 macOS 专属术语而非平台中立「本机安全存储」 | 跨平台文案假设单一 OS |

### 2. 为什么这一类会一直出现

`generationCanvas/components/` 与 `generationCanvas/agent/` 反复出现同类修补，是因为新增界面门（组工具条、右键菜单、可找回卡）时，调用方只拿走一个布尔值或把展开块并排放在滚动容器外，没有共用主人导出的结构化判据与宿主边界，导致同一事实在不同门上分叉（工具条「生成整组」有原因包裹层、隔壁「进时间轴」静默置灰；`NodeErrorReport` 与 `NodeRecoverableReport` 同时把 `<TechnicalDetailsBlock>` 留在滚动区外）。

#### 三条体验铁律

| 铁律 | 回答 | 最小证据 |
|---|---|---|
| ⑩ 说的=摆的 | 凭据存储说明与错误提示在双平台保持与真实加密存储一致，不再在 Windows 上宣称「存在系统钥匙串」 | `src/i18n/locales/secureStorageCopy.test.ts`、`electron/catalog/secretsFailClosed.test.ts` |
| ⑪ 能选到 | 本次不改模型参数枚举面，不适用 | — |
| ⑫ 点了=以为的 | 置灰「进时间轴」必须由排片规划主人给出具体原因；点「技术详情」必须命中交互按钮并在滚动区内展开不挤坏底栏 | `groupTimelineDisabledReason.test.tsx`、`NodeErrorReport.technicalDetails.test.tsx`、`tests/ux/uiDriverLocators.test.mjs` |

### 3. 不改结构的话，接下来会冒出什么（可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| `NodeRecoverableReport` 在紧凑节点（240×180）展开技术详情后同样会把底部操作栏挤出卡外 | `npx vitest run src/workbench/generationCanvas/nodes/NodeErrorReport.technicalDetails.test.tsx` |
| 组右键菜单与组工具条在「图 + 未生成视频」混合组上继续静默禁用或给出笼统提示，用户不知道为何不可点 | `npx vitest run src/workbench/generationCanvas/components/groupTimelineDisabledReason.test.tsx` |
| 后续新增安全存储提示继续硬编码 macOS「系统钥匙串」或在改写文案时破坏 onboarding 的安全存储失败识别 | `npx vitest run src/i18n/locales/secureStorageCopy.test.ts electron/catalog/secretsFailClosed.test.ts src/ui/onboarding/ApimartConnectPage.test.tsx` |

### 4. 靶子独立性检查

- W1 (`#1920`) 证据由独立 Windows 审计线产出；本次同时发现并修正测试驱动本身靶子缺陷：`tests/ux/ui-driver.mjs` 纯文字点击命中 `<p>` 提示而非 `<button>`。
- 生产侧 `NodeErrorReport.tsx`、`NodeRecoverableReport.tsx`、`frameTimelinePlan.ts`、`sendFrameToTimeline.ts`、`secrets.ts` 均按真实产品根因修复，未绕过或弱化任何既有测试（`groupGenerateDoors.parity.test.tsx`、`ApimartConnectPage.test.tsx`、`nodeInnerScrollNoWheel.test.ts` 原样全绿）。

### 5. 这一整块归谁（P0）

这一整块：画布编组进时间轴的资格、失败卡技术详情的滚动区域、凭据安全存储提示和走查驱动的点击目标选择。
归谁：编组排片由 `src/workbench/generationCanvas/model/frameTimelinePlan.ts:38`（`frameTimelineDisabledKind`）判定，`src/workbench/generationCanvas/agent/sendFrameToTimeline.ts:44`（`frameTimelineDisabledReason`）提供禁用原因。错误详情由 `src/workbench/observability/ErrorDetailsDisclosure.tsx:13`（`TechnicalDetailsBlock`）展示。凭据加密由 `electron/catalog/secrets.ts:67`（`makeApiKeyRecordFromPlain`）负责。走查点击目标由 `tests/ux/uiDriverLocators.mjs:3`（`clickTarget`）选择。
我们哪里绕开了它：`src/workbench/generationCanvas/nodes/NodeErrorReport.tsx:379` 与 `src/workbench/generationCanvas/nodes/NodeRecoverableReport.tsx:82` 原先把 `TechnicalDetailsBlock` 放在 `NODE_SCROLL_REGION_CLASS_NAME` 滚动容器外。`src/workbench/generationCanvas/components/useCanvasGroupToolbar.ts:46` 与 `src/workbench/generationCanvas/components/useCanvasFrameActions.ts:93` 原先只读 `frameHasTimelineUnits` 布尔值，丢失了 `skipped` 原因。`src/i18n/locales/settings.ts:20`、`src/i18n/locales/apimartVerification.ts:32` 和 `electron/catalog/secrets.ts:75` 原先硬编码 macOS「系统钥匙串」。`tests/ux/ui-driver.mjs:298` 原先按文字点击时未优先匹配交互控件。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在每个 UI/驱动处各加特例判断（如只改走查选择器或只在工具条塞一条固定文案） | 极小改动 | 会；右键菜单与可找回卡仍分叉复发 | 持续产生第二真相与同类返工 | 否 |
| 换一种做法 | 全部收口到领域唯一主人：两类失败卡将 `TechnicalDetailsBlock` 移入唯一滚动宿；工具条与右键菜单共用 `frameTimelineDisabledKind`/`frameTimelineDisabledReason`；驱动提取 `uiDriverLocators.mjs`；凭据文案统一跨平台表述 | 新增 2 份 concept-owner、1 份 schema-v3 根因合同及 4 份回归测试 | 同类入口均由唯一主人与测试护栏守住 | 低（保留既有文案 key 与 onboarding 错误识别正则） | **推荐** |
| 删掉 | 删掉 `frameHasTimelineUnits` 独立布尔入口与滚动区外的独立详情兄弟节点；不删减任何用户能力 | 无迁移成本 | 不再存在布尔丢原因与滚动区外挤坏底栏的旧路径 | 无 | 与「换一种做法」同提交执行 |

### 7. 用户要权衡的核心

不增设平台分叉逻辑或临时画幅补丁：用跨平台中立的「本机安全存储 / local secure storage」一次覆盖 macOS 与 Windows，用同一份 `frameTimelineDisabledReason` 统一组工具栏与右键菜单的禁用提示，并保持原 W1-E 干净交由视频重构第 1 步第一片（`Composition` 唯一画幅真源）根治。

## 特征测试清单（动结构前先锁住）

- `src/workbench/generationCanvas/nodes/NodeErrorReport.technicalDetails.test.tsx`（新增：`NodeErrorReport` 与 `NodeRecoverableReport` 240×180 紧凑卡滚动区内展开且底部按钮留在滚动区外）
- `src/workbench/generationCanvas/components/groupGenerateDoors.parity.test.tsx` 与 `groupTimelineDisabledReason.test.tsx`（既有生成门一致性 + 新增工具条与右键菜单进时间轴禁用原因四态双语一致）
- `src/i18n/locales/secureStorageCopy.test.ts`、`electron/catalog/secretsFailClosed.test.ts`、`src/ui/onboarding/ApimartConnectPage.test.tsx`（跨平台安全存储文案、fail-closed 与 onboarding 识别正则）
- `tests/ux/uiDriverLocators.test.mjs`、`tests/ux/uiDriverOptions.test.mjs`（驱动优先点击交互控件）
