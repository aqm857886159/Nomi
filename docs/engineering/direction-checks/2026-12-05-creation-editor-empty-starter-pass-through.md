# 方向检查：创作空文稿占位层遮挡编辑区与双轨引导（2026-12-05）

> 写的人：独立复盘线（只读核对 `origin/main` 与 `r25-1-nightly-triage.md` `C-01` 实测数据，未参与实现与此前修补）。
> 触发：`src/workbench/creation/WorkbenchEditor.tsx` 近 14 天已有 `4e8ed701b`（2026-11-24）、`4d01a6eeb`（2026-11-24）两个 fix，本次（修 `#1767` `e6e27a59d`）为第 3 个 fix；同时命中概念 `富文本格式钮：清单、按下态与画法`（`docs/engineering/concept-owners/editor.rich-text-actions.json`），无 `self-written` 命中。

**这一处的全图在哪**：表外（`docs/engineering/seams.json` 未登记创作区富文本空态与指针边界；相关唯一定义分布在 `src/workbench/common/useNomiRichTextEditor.ts:252`、`src/workbench/assets/tiptapPlaceholderClasses.ts:31`、`src/workbench/creation/WorkbenchEditor.tsx:63-111,271-299` 与 `src/workbench/workbench.css:56-81`；格式命令概念归属见 `docs/engineering/concept-owners/editor.rich-text-actions.json`）。

### 0. 一句话根因

为了给空文稿增加居中引导样式，在已有 Tiptap 原生 `Placeholder` 与整面可点编辑区之上又叠了一层带 `pointer-events-auto` 和伪按钮的平行 DOM 浮层，把原本唯一归属于 `.tiptap[contenteditable="true"]` 的空态展示与指针聚焦权拆成双轨并直接挡死了正文中心点击。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `4e8ed701b`（11-24，前序收口） | 创作提示词指向右上操作，但顶栏未提供全文「拆成镜头」按钮，选区浮条图标无文字 | 入口与承诺脱节 |
| `4d01a6eeb`（11-24，前序收口） | 顶栏折叠菜单项未按 `typeof action.active === 'boolean'` 透传勾选态 | 状态与菜单投影不一致 |
| `#1767` `e6e27a59d` 致 10 条 Nightly 走查点击 `.tiptap` 超时（`C-01`） | `src/workbench/creation/WorkbenchEditor.tsx:283-299` 在 `<EditorContent>` 上方绝对定位 `data-board="u3.creation.empty-starter"`，内层容器 `:288` 写了 `pointer-events-auto` 居中压在 `top-1/3`，拦截所有落向 `.tiptap[contenteditable="true"]` 中心的指针事件 | 平行叠加层抢占原生编辑面命中测试 |
| 空文稿引导卡重复占位且按钮语义自相矛盾 | `:289` 复用 `creationAi.editor.placeholder`（而 `:181,278` 已有 Tiptap 左上角 Placeholder 同文渲染）；`:290-296` 空态按钮文案绑定 `{t('creationAi.editor.splitDocument')}`（「拆成镜头 / To shots」），实际只调 `editor?.commands.focus()`，与顶栏 `:103` 无字禁用的真 `splitDocument` 矛盾 | 空态与动作语义双轨分裂 |

### 2. 为什么这一类会一直出现

创作区已有完整的单源体系——Tiptap `Placeholder` 管空态文案、`.workbench-editor__scroll` / `.tiptap`（`src/workbench/workbench.css:56-81`）管整面 `min-height: 100%` 与 `cursor: text` 点击聚焦、顶栏 `WorkbenchEditorToolbar`（`src/workbench/creation/WorkbenchEditor.tsx:98-107`）管全文 `splitDocument`。但设计板 `UxU3CrossPage.board.json:167,230` 要求「轻量可点击起始卡（不阻断原生 Tiptap 输入与选区）」，实现时没有扩展唯一主人或保持纯穿透展示，而是直接在组件树里外挂了一块独立浮层并硬塞进一颗按钮，导致「同一块区域两个主人」：浮层既遮挡真编辑区，又借用仅在有正文时才成立的动作文案。

#### 三条体验铁律

| 铁律 | 类根因要回答的问题 | 最小证据 |
|---|---|---|
| ⑩ 说的=摆的 | 不适用 | 仅创作富文本编辑区空态 UI 与指针命中缺陷 |
| ⑪ 能选到 | 不适用 | 无模型目录与生成参数交互 |
| ⑫ 点了=以为的 | 点击空文稿中央是否像用户预期那样立刻把光标放进文稿准备打字？空态可见按钮是否真能执行所写动作？ | `C-01`：10 条走查点 `.tiptap[contenteditable="true"]` 被 `u3.creation.empty-starter` 内层 `pointer-events-auto` 子树拦截超时；且空态按钮写「拆成镜头」实则只做 `focus()`，违反 ⑫ |

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 1. 凡空文稿下点击编辑器中央均被内层 `pointer-events-auto` 卡片或 `<p>` 截胡，无法聚焦打字 | `node tests/ux/creation-editor-mount.walk.mjs` 或 `node tests/ux/agent-permission-two-tiers-paid.rehearsal.walk.mjs` |
| 2. 创作者看到左上角原生 Placeholder 同时在正中看到同一句话卡片与空态亮着「拆成镜头」按钮，语义矛盾 | 以英文 + 空项目进入创作区核对 DOM |
| 3. 若只删按钮保留 `pointer-events-auto` 卡片底框，不同视口下中心点击仍会被遮挡 | 700×690 与 1440×900 视口点击 `.tiptap` 中心验证焦点 |

### 4. 靶子独立性检查

- 失败的 10 条走查均先于 `#1767` 由独立走查线写成，定位的是编辑器真实可编辑宿主 `[data-creation-editor="true"] .tiptap[contenteditable="true"]`。
- 靶子本身没错，是真实产品回归（`C-01`）。

### 5. 这一整块归谁（P0）

这一整块：创作富文本编辑器的空态占位提示、整面指针聚焦归属与工具栏全文拆镜头入口
归谁：Tiptap Placeholder 扩展（`@tiptap/extension-placeholder@^3.22.5`，官方文档 `https://tiptap.dev/docs/editor/extensions/functionality/placeholder`）与共享挂载内核 `src/workbench/common/useNomiRichTextEditor.ts:252`、仓内唯一样式定义 `src/workbench/assets/tiptapPlaceholderClasses.ts:31`、整面编辑区容器指针/聚焦唯一宿主 `src/workbench/creation/WorkbenchEditor.tsx:271`（配合 `src/workbench/workbench.css:56`）、顶栏唯一全文拆镜头宿主 `src/workbench/creation/WorkbenchEditor.tsx:98`
我们哪里绕开了它：`src/workbench/creation/WorkbenchEditor.tsx:283-299` 在 `<EditorContent>` 外叠放 `data-board="u3.creation.empty-starter"`，于 `:288` 写 `pointer-events-auto` 抢占 `.tiptap` 指针命中，于 `:289` 重复渲染已有 Tiptap `Placeholder` 文案，并在 `:290-296` 伪造空态 `splitDocument` 按钮绕开顶栏 `:98-107` 的唯一起点与 `hasText` 禁用约束

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 保留 `u3.creation.empty-starter` 卡片与按钮，仅调提示词或偏移 | 小 | 会；只要编辑区上方仍挂着平行 `pointer-events-auto` 浮层，换视口仍可能拦截点击 | 仍与不阻断选区冲突 | 否 |
| 换一种做法 | **删平行叠加层、收归单源**：删除 `u3.creation.empty-starter` 内平行的 `pointer-events-auto` 拦截层、空态误导 `splitDocument` 按钮与左上角重复占位（保留唯一 `pointer-events-none` 空态呈现与 `data-board="u3.creation.empty-starter"` 锚点）；让 `.tiptap[contenteditable="true"]` 唯一拥有指针/聚焦、顶栏唯一拥有拆镜头；同步对齐 `UxU3CrossPage.board.json` 并补单测钉死零遮挡 | 低 | 不会；指针聚焦唯一归 `.tiptap`、拆镜头唯一归顶栏 `:98-107`，结构上不存在第二个可拦截指针的平行层 | 低；10 条走查直接恢复 | **推荐（协调裁决采纳）** |
| 删掉 | 直接删除整个 `u3.creation.empty-starter` 条件渲染块，全交回 Tiptap 原生占位 | 极低 | 不会；需同步撤出 `UxU3CrossPage` 对应探针 | 与刚合入的 U-3 居中空态设计板脱节 | 否 |

### 7. 用户要权衡的核心

放弃空文稿正中那张带伪按钮的 `pointer-events-auto` 拦截卡片，把空态与点击聚焦彻底收归无遮挡单源——换取空白页正中央一点即入可打字、无重复文案、无语义矛盾的假按钮。

## 特征测试清单（动结构前先锁住）

- `src/workbench/creation/WorkbenchEditor.emptyStarter.test.tsx`
- `src/workbench/creation/WorkbenchEditorToolbar.structure.test.ts`
- `src/workbench/common/richTextActions.structure.test.ts`
- `src/workbench/creation/WorkbenchEditor.initNotEdit.test.ts`
- `tests/ux/creation-editor-mount.walk.mjs` 与 `tests/ux/agent-permission-two-tiers-paid.rehearsal.walk.mjs` 等 10 条 `C-01` 走查
