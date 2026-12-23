# 方向检查：方案 B `@` 来源高亮与门岗对齐

日期：2026-12-23。分支：`feat/option-b-auto-reference`（未推送）。

**这一处的全图在哪**：表外（沿用 `docs/engineering/direction-checks/2026-10-23-node-external-highlight.md` 的画布节点外壳高亮约定）。

### 0. 一句话根因

`GenerationCanvasReactFlowNodes.tsx` 是画布节点外壳装配点，本分支新增 `@` 推荐来源高亮时直接按 `.dc.html` 样张写了 `ring-nomi-accent`，未对齐本仓 2026-10-10「蓝色描边都删掉」的 `externalHighlightShellClass` 约定与 `check-design-tokens.mjs` 门岗；同时新增 `IconAt` 未登进 `docs/design/nomi-design-system.md` §6 语义图标表。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `a234633468` `check-design-tokens.mjs` 红灯 | `GenerationCanvasReactFlowNodes.tsx:310` 使用 `data-[mention-hover-highlight]:ring-nomi-accent` | 样张与仓库 token 约定分叉 |
| `a234633468` `check-icon-semantics.mjs` 红灯 | `NodePromptToolCluster.tsx:2` 引入 `IconAt` 未登记 §6 | 新语义图标漏登词典 |
| `a234633468` `canvasAutoReference.ts` 回滚过滤 | 回滚按 `source` 过滤新边，依赖上游排除既有边 | 防御边界可收紧 |
| 历史：`2f2db2c4a4` / `3eab81836d` | 选区状态与把手常量引入 | 外壳装配点热文件 |

### 2. 为什么这一类会一直出现

高保真样张 HTML 独立定义 `--accent` 边框样式，而仓库设计系统约束住在 `scripts/check-design-tokens.mjs` 与 `externalHighlightShellClass`（`generationCanvasReactFlowAdapter.ts:35`）里。实现若未在提交前跑 `check-design-tokens.mjs` 与 `check-icon-semantics.mjs`，会直接把违规样式带进分支。

#### 三条体验铁律

- ⑩ 说的=摆的：不适用（本修复不涉及意图参数抽取或草稿写入语义）。
- ⑪ 能选到：不适用（不涉及模型档案参数清单）。
- ⑫ 点了=以为的：相关。悬停/方向键高亮来源节点应只用中性 `ink` 描边清楚指出目标卡，不违反全仓蓝色语义约定；已由 `promptSuggestionMenu.test.tsx` 钉住 `data-mention-hover-highlight` 属性挂载与清除，视觉样式留待实窗截图核对。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 样张若继续使用 `--accent` 边框画卡片高亮，后续同类实现还会再撞 `check-design-tokens.mjs` | `node scripts/check-design-tokens.mjs` |
| 新加工具图标未查 §6 词典表，会在合并门岗再次红灯 | `node scripts/check-icon-semantics.mjs` |

### 4. 靶子独立性检查

- 门岗（`check-design-tokens.mjs` / `check-icon-semantics.mjs`）均为仓库既有独立脚本，本修复未修改任何门岗或基线白名单。
- 无「修对了反而掉分」的先例。

### 5. 这一整块归谁（P0）

这一整块：画布节点外壳高亮样式、语义图标词典登记与批量连线回滚边界
归谁：本仓唯一主人 `src/workbench/generationCanvas/reactFlow/generationCanvasReactFlowAdapter.ts:35`（`externalHighlightShellClass`）、`docs/design/nomi-design-system.md:1275`（§6 语义图标表）、`src/workbench/generationCanvas/store/canvasAutoReference.ts:105`（`applyCanvasAutoReference`）
我们哪里绕开了它：`a234633468` 在 `GenerationCanvasReactFlowNodes.tsx:310` 单独写了 `ring-nomi-accent` 而未沿用 `externalHighlightShellClass('hover')` 的中性 ink 阴影约定；`NodePromptToolCluster.tsx:2` 直接引入未登记的 `IconAt`；`canvasAutoReference.ts` 回滚未用 `edgeIdsBefore` 集合精确识别新边。

**成熟实现对照（必填）**　参考 W3C APG Combobox（https://www.w3.org/WAI/ARIA/apg/patterns/combobox/）将列表高亮与外部目标区分开，不侵入输入焦点；以及 Tiptap Suggestion（https://github.com/ueberdosis/tiptap/blob/develop/packages/suggestion/src/suggestion.ts）由编辑器统一管理触发与关闭生命周期，宿主只负责呈现高亮状态。本仓保留中性 `ink` 描边属于 2026-10-10 已拍板的领域视觉规范。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 保持 `ring-nomi-accent` 并扩白名单 | 破坏 2026-10-10 蓝色描边零新增规矩 | 会，每次样张带蓝框就再扩白名单 | 高（削弱门岗） | 否 |
| 换一种做法 | 沿用 `externalHighlightShellClass('hover')` 中性 ink 描边、登记 `IconAt` 进 §6、用 `edgeIdsBefore` 精确回滚新边；在板 `PromptAutoReference.board.json` 如实记录与原稿蓝框的差异 | 高亮与原稿 `.dc.html` 边框色不同（改为全仓统一中性 ink） | 只要实现前跑 `check-design-tokens` / `check-icon-semantics` 即可拦住 | 低 | 是 |
| 删掉 | 删掉悬停高亮 | 创作者无法在同名节点里辨认当前高亮指向哪张卡 | 不会，但直接损失方案 B 核对能力 | 高（退化体验） | 否 |

### 7. 用户要权衡的核心

节点悬停高亮是服从全仓「禁用蓝色卡片描边」的统一中性 ink 规则，还是为了对齐 `.dc.html` 样张特批一处蓝色描边。

## 特征测试清单（动结构前先锁住）

- `src/workbench/assets/promptSuggestionMenu.test.tsx`（31/31 通过：锁定 `data-mention-hover-highlight` 在悬停/方向键挂载，在离开/Esc/卸载清除）
- `src/workbench/generationCanvas/store/canvasAutoReference.test.ts`（53/53 通过：锁定 `applyCanvasAutoReference` 批量建边、撤销与未落槽回滚）
