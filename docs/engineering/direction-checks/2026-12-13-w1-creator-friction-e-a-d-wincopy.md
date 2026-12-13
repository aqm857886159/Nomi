# 方向检查：W1 (`#1920`) 创作者决策与边界投影断层（E / A / D / WinCopy）

**这一处的全图在哪**：表外（本次覆盖跨表面四处决策投影：分镜画幅权威 `src/workbench/preview/previewAspectRatios.ts`、节点失败卡滚动宿 `src/workbench/generationCanvas/nodes/NodeErrorReport.tsx` 与 `NodeRecoverableReport.tsx`、编组进时间轴资格投影 `src/workbench/generationCanvas/model/frameTimelinePlan.ts` 与 `agent/sendFrameToTimeline.ts`、凭据存储文案 `electron/catalog/secrets.ts` 与 i18n）。

### 0. 一句话根因

领域主人（分镜画幅、排片规划、错误展开宿、跨平台安全存储）在向预览/工具栏/节点卡/文案投影时丢弃了结构化意图，导致下游靠媒体像素、兄弟布局、布尔值、平台硬编码或文本 DOM 顺序重新猜测。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| W1-E（16:9 分镜导出成 1:1） | `StoryboardFilmAspect` 未同步 `previewAspect`，`matchFirstVisualAspect` 未读已创作分镜画幅而被首张方图劫持 | 投影丢失主人意图（铁律 ⑩ 说的=摆的） |
| W1-A（`技术详情 >` 未展开 & 紧凑卡挤坏） | `<TechnicalDetailsBlock>` 放在 `NODE_SCROLL_REGION_CLASS_NAME` 外挤压底部按钮；`ui-driver.mjs` 纯文字点击命中前序 `<p>` 提示 | 宿主边界错位 + 驱动靶子误命中（铁律 ⑫ 点了=以为的） |
| W1-D（组工具栏 `进时间轴` 静默禁用） | `useCanvasGroupToolbar` 只读布尔 `frameHasTimelineUnits`，丢弃 `planFrameTimelineUnits().skipped`，按钮无原因包裹层 | 阻塞转嫁代价未说明（铁律 ⑫ 点了=以为的 / 原则 4） |
| W1-WinCopy（Windows 泄露「系统钥匙串」） | `settings.ts` / `apimartVerification.ts` / `secrets.ts` 硬编码 macOS 专属术语而非平台中立「本机安全存储」 | 跨平台文案假设单一 OS |

### 2. 为什么这一类会一直出现

`generationCanvas/components/` 与 `generationCanvas/agent/` 反复出现同类修补，是因为每次新增一扇门（组工具条、右键菜单、框头、可找回卡、分镜画幅）时，调用方只拿走一个布尔值或展示字段，没有共用主人导出的结构化判据与原因，导致同一事实在不同门上出现行为分叉（如工具条「生成整组」有原因包裹层、隔壁「进时间轴」无原因；`NodeErrorReport` 与 `NodeRecoverableReport` 同时把 `<TechnicalDetailsBlock>` 留在滚动区外）。

#### 三条体验铁律

| 铁律 | 回答 | 最小证据 |
|---|---|---|
| ⑩ 说的=摆的 | 分镜显式或已创作的画幅与预览/导出画幅必须一致，不因单张方图漂移成 1:1 | `src/workbench/preview/previewAspectStoryboardAuthority.test.ts`（直插/采纳/撤回/重开全对账） |
| ⑪ 能选到 | 本次不改模型参数枚举面，不适用 | — |
| ⑫ 点了=以为的 | 置灰「进时间轴」必须由排片规划主人给出具体原因；点「技术详情」必须命中交互按钮并在滚动区内展开不挤坏底栏 | `groupTimelineDisabledReason.test.tsx`、`NodeErrorReport.technicalDetails.test.tsx`、`tests/ux/uiDriverLocators.test.mjs` |

### 3. 不改结构的话，接下来会冒出什么（可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 任何返回 1:1 或偏比例图片的上游模型仍会把 16:9 / 9:16 分镜静默改成 1:1 导出 | `npx vitest run src/workbench/preview/previewAspectStoryboardAuthority.test.ts` |
| `NodeRecoverableReport` 在紧凑节点（240×180）展开技术详情后同样会把底部操作栏挤出卡外 | `npx vitest run src/workbench/generationCanvas/nodes/NodeErrorReport.technicalDetails.test.tsx` |
| 组右键菜单与组工具条在「图 + 未生成视频」混合组上继续只显示笼统或静默禁用，用户不知道为何不可点 | `npx vitest run src/workbench/generationCanvas/components/groupTimelineDisabledReason.test.tsx` |

### 4. 靶子独立性检查

- W1 (`#1920`) 证据由独立 Windows 审计线产出；本次同时发现并修正测试驱动本身靶子缺陷：`tests/ux/ui-driver.mjs` 纯文字点击命中 `<p>` 提示而非 `<button>`，以及 `loadingHit` 漏掉 `[data-generation-waiting]` 与新增子树后代。
- 生产侧 `NodeErrorReport.tsx`、`previewAspectRatios.ts`、`frameTimelinePlan.ts`、`secrets.ts` 均按真实产品根因修复，未绕过或弱化任何既有测试（`previewAspectOnInsert.test.ts`、`groupGenerateDoors.parity.test.tsx`、`ApimartConnectPage.test.tsx` 原样全绿）。

### 5. 这一整块归谁（P0）

这一整块：创作者在分镜画幅、画布编组排片、失败卡技术详情与凭据安全存储提示四处的意图与边界投影
归谁：Nomi 领域唯一主人——分镜画幅 `src/workbench/preview/previewAspectRatios.ts:41` (`resolveStoryboardPreviewAspect`) 与 `matchFirstVisualAspect` (`:75`)；排片规划与置灰原因 `src/workbench/generationCanvas/model/frameTimelinePlan.ts:38` (`frameTimelineDisabledKind`) 与 `src/workbench/generationCanvas/agent/sendFrameToTimeline.ts:46` (`frameTimelineDisabledReason`)；错误详情块 `src/workbench/observability/ErrorDetailsDisclosure.tsx:13` (`TechnicalDetailsBlock`)；凭据加密边界 `electron/catalog/secrets.ts:67` (`makeApiKeyRecordFromPlain`)
我们哪里绕开了它：`StoryboardFilmAspect.tsx:32` 改画幅时未同步 `setPreviewAspectRatio`，`workbenchStore.ts:453` 与 `adoptionStorePorts.ts:27` 首次插片未传入已创作分镜画幅；`NodeErrorReport.tsx:380` 与 `NodeRecoverableReport.tsx:84` 把 `TechnicalDetailsBlock` 渲染在 `NODE_SCROLL_REGION_CLASS_NAME` 滚动容器外部；`useCanvasGroupToolbar.ts:52` 与 `useCanvasFrameActions.ts:99` 只调用布尔 `frameHasTimelineUnits` 丢弃了 `skipped` 原因；`settings.ts`、`apimartVerification.ts`、`secrets.ts` 硬编码 macOS「系统钥匙串」。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在每个 UI/驱动处各加特例判断（如只改走查选择器或只在工具条塞一条固定文案） | 极小改动 | 会；右键菜单、可找回卡、Agent 分镜未点下拉时仍复发 | 持续产生第二真相与同类返工 | 否 |
| 换一种做法 | 全部收口到领域唯一主人：预览/插片/撤回统一读 `resolveStoryboardPreviewAspect`；两类失败卡将 `TechnicalDetailsBlock` 移入唯一滚动宿；工具条与右键菜单共用 `frameTimelineDisabledKind`/`frameTimelineDisabledReason`；驱动提取 `uiDriverLocators.mjs`；凭据文案统一跨平台表述 | 新增 2 份 concept-owner、1 份 schema-v3 根因合同及 6 份回归测试 | 四类同源入口均由唯一主人与测试护栏守住 | 低（保留空白画布自动匹配与 onboarding 错误识别正则） | **推荐** |
| 删掉 | 删掉 `frameHasTimelineUnits` 独立布尔入口与滚动区外的独立详情兄弟节点；保留空白画布自动匹配与手动覆盖能力（不删用户能力） | 无迁移成本 | 不再存在布尔丢原因与滚动区外挤坏底栏的旧路径 | 无 | 与「换一种做法」同提交执行 |

### 7. 用户要权衡的核心

把「已创作分镜画幅」提升为首次落轴权威的同时，通过忽略空白起手分镜与显式「按模型默认」来完整保留自由画布首次插入竖屏片自动匹配 `9:16` 的体验。

## 特征测试清单（动结构前先锁住）

- `src/workbench/preview/previewAspectOnInsert.test.ts`（既有空白画布首次插片自动匹配、手动锁死与撤销重做契约）
- `src/workbench/preview/previewAspectStoryboardAuthority.test.ts`（新增：已创作分镜画幅优先、空白起手兼容、模型默认兼容、下拉锁死持久化）
- `src/workbench/generationCanvas/nodes/NodeErrorReport.technicalDetails.test.tsx`（新增：`NodeErrorReport` 与 `NodeRecoverableReport` 240×180 紧凑卡滚动区内展开）
- `src/workbench/generationCanvas/components/groupGenerateDoors.parity.test.tsx` 与 `groupTimelineDisabledReason.test.tsx`（既有生成门一致性 + 新增工具条与右键菜单进时间轴禁用原因四态双语一致）
- `src/i18n/locales/secureStorageCopy.test.ts`、`electron/catalog/secretsFailClosed.test.ts`、`src/ui/onboarding/ApimartConnectPage.test.tsx`（跨平台安全存储文案与 onboarding 识别正则）
- `tests/ux/uiDriverLocators.test.mjs`、`tests/ux/_mcpL2Fixture.test.mjs`（驱动交互点击优先、等待态子树探测、按请求比例出图夹具）
