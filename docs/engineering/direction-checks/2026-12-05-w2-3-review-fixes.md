# 方向检查：`DesignModal` 非传送高度上限与 `LibraryPrompt` 跨层契约单源收口（RW）

- **复盘日期**：2026-12-05
- **目标文件**：`src/design/overlays.tsx`、`src/ui/app-shell/UpdateDialog.tsx`、`src/workbench/api/promptLibraryApi.ts`（关联回归上下文：`electron/shared/contracts/promptLibrary.ts`、`electron/promptLibrary/builtinExpressionPack.json`、`src/workbench/promptLibrary/promptDisplay.ts`、`src/design/overlays.structure.test.tsx`、`src/ui/app-shell/UpdateDialog.test.tsx`、`src/workbench/api/promptLibraryApi.test.ts`）
- **概念 / 目录**：`docs/engineering/concept-owners/ui.dialog-layout.json`（`ui.dialog-layout`，唯一主人 `DesignModal`）、`src/ui/app-shell/`、`src/workbench/api/`（近 14 天目录第 5 个 fix）
- **近 14 天前两次 fix（实据 `git log` 与 `node scripts/fix-churn.mjs --staged --json`）**：
  - `src/design/overlays.tsx`（近 14 天已有 2 个 fix，本轮为第 3 个）：
    - `da738062b`（2026-11-27）：`fix(dialog): wrap narrow modal titles and align controls with the first line` — 窄弹窗标题折行并与首行控件顶齐，未处理 `withinPortal={false}` 高度上限。
    - `1163440b9`（2026-11-27）：`fix(dialog): 在 DesignModal 外壳剥离标题截断覆盖并移除旧 AST 扫描` — 在唯一外壳剥离调用方标题截断样式。
  - `src/ui/app-shell/UpdateDialog.tsx`（近 14 天已有 2 个 fix，本轮为第 3 个）：
    - `c5b68c048`（2026-11-22）：`fix(a11y): 更新 / 自定义调用 / 选区保存 / 花钱确认 4 个弹窗，读屏只念名字；普查存量名单清零` — 补齐仅含标题文本的读屏名称。
    - `5ffb0844c`（2026-12-05）：`fix(ui): resolve C-03 i18n prompt titles, update dialog overflow, and ask-card walk height parity` — 在业务弹窗内联覆写 `styles.root['--modal-content-max-height'] = '100%'` 压住舞台溢出，同时落地 `ParsedPrompt.titleEn` 与 `builtinExpressionPack.json` 25 条英文标题。
  - `src/workbench/api/` 目录（近 14 天已有 4 个 fix、仅涉 `generationTelemetry.ts` 与 `modelCatalogApi.ts` 2 个文件，本轮 `promptLibraryApi.ts` 为目录第 5 个）：
    - `0b54db7dd`（2026-11-23）：`fix(generation): preserve classified failures and accept inconclusive reference probes`（`generationTelemetry.ts`）
    - `3a18ae6cf`（2026-11-24）：`fix(generation): scope F-A step 1 to failure classification and retries`（`generationTelemetry.ts`）
    - `975e9dca3`（2026-11-24）：`fix(generation): dispatch once per intent and honor reference evidence`（`generationTelemetry.ts`）
    - `b76b2914a`（2026-11-28）：`fix(layer-split): 收口板锚点、快照找回、脚本拒发与百层首帧探针（#1703 R2）`（`modelCatalogApi.ts`）

**这一处的全图在哪**：`src/ui/app-shell/` 归入 `docs/engineering/seams.json` 的 `window-shell-layout`（`checked: false`）；弹窗布局与高度归属登记在 `docs/engineering/concept-owners/ui.dialog-layout.json`（唯一主人 `src/design/overlays.tsx` 的 `DesignModal`）；`src/workbench/api/promptLibraryApi.ts` 在 `seams.json` 中属**表外**（横跨共享契约 `electron/shared/contracts/promptLibrary.ts` → 内置包 `electron/promptLibrary/builtinExpressionPack.json` → 渲染网关 `src/workbench/api/promptLibraryApi.ts` → 标题显示边界 `src/workbench/promptLibrary/promptDisplay.ts`）。

### 0. 一句话根因

两处问题都是**在唯一主人之外另立了第二份局部覆盖或手抄副本**：弹窗高度上限由业务层 `UpdateDialog.tsx` 局部覆写 `--modal-content-max-height` 绕开了唯一外壳 `DesignModal`，而提示词 `titleEn` 字段则被 `promptLibraryApi.ts` 手抄的独立 `LibraryPrompt` 副本与未索引该字段的 `matchesPromptQuery` 漏掉，导致修一个点就在同类入口或下游链路冒出新缺口。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `5ffb0844c` 在 `UpdateDialog.tsx` 写死 `styles.root['--modal-content-max-height'] = '100%'` | `@mantine/core@8.3.18` 默认按 `100dvh` 算最大高度，在含 `transform` 的 800px 舞台内会顶出容器，修复时把补丁打在业务弹窗而非唯一外壳 | 布局边界未收口回唯一外壳主人 |
| `da738062b` / `1163440b9` 连修 `DesignModal` 标题与样式覆盖 | 调用方习惯通过 `classNames` / `styles` 局部覆盖壳层语义，直到在外壳剥离才止住 | 同上（壳层边界与调用方覆盖拉锯） |
| `5ffb0844c` 补了 `ParsedPrompt.titleEn` 与 `promptDisplayTitle`，英文界面仍搜不到内置表情英文名、`promptDisplay.ts` 被迫外挂 `BilingualTitle` | `src/workbench/api/promptLibraryApi.ts` 手抄了独立的 `LibraryPrompt` 类型（缺 `titleEn`），`toPrompt` 未显式提取、`matchesPromptQuery` 未把 `titleEn` 纳入关键词 | 跨层共享契约被渲染层手抄副本分叉 |

### 2. 为什么这一类会一直出现

1. **非传送弹窗的高度契约缺壳层单源处理**：Mantine `@mantine/core@8.3.18`（`node_modules/@mantine/core/styles.css:4641`）对 `.mantine-Modal-content` 设定 `max-height: var(--modal-content-max-height, calc(100dvh - var(--modal-y-offset) * 2))`。当 `withinPortal={false}` 且外层舞台带 CSS `transform` 时，`100dvh` 仍按外层视口而非舞台容器解析，长版更新摘要（如 `UpdateDialog` 英文视图）就会顶穿舞台并遮挡底栏。此前在 `UpdateDialog.tsx` 单点覆写 `'100%'`，既让 `TimelineShortcutsDialog.tsx:34` 等同为 `withinPortal={false}` 的弹窗继续裸奔，又丢失了真实矮窗口下 `calc(100dvh - var(--modal-y-offset, 5dvh) * 2)` 的视口上限约束。
2. **渲染层网关手抄共享契约，使字段演进与检索逻辑脱节**：`electron/shared/contracts/promptLibrary.ts` 已是主进程与 IPC 的提示词唯一真相源，但 `src/workbench/api/promptLibraryApi.ts` 长期维护一份手工复制的 `LibraryPrompt`、`PromptMediaType`、`PromptOrigin`、`PromptReferenceImage` 定义，并在 `matchesPromptQuery` 中手动罗列可检索字段。`5ffb0844c` 在 `ParsedPrompt` 新增 `titleEn?: string` 并更新 `builtinExpressionPack.json`（25 条）与 `promptDisplay.ts` 时，手抄类型没报错、搜索入口没跟进，`promptDisplay.ts` 只能用 `type BilingualTitle = { titleEn?: string }` 打补丁，而用户在英文界面按看到的英文标题（如 `"Hint of a Smile"` / `"Joy"`）搜索直接返回空。

#### 三条体验铁律

| 铁律 | 适用情况与证据 |
|---|---|
| ⑩ 说的=摆的 | 不适用（本轮不涉意图抽取与生成参数草稿）。 |
| ⑪ 能选到 | 适用：英文界面下提示词库已展示 `titleEn`，若 `matchesPromptQuery` 未索引 `titleEn`，用户按界面可见英文名搜索即无法选中预设；由 `src/workbench/api/promptLibraryApi.test.ts` 用真实 `builtinExpressionPack.json` 25 条夹具锁住中/英文双向命中。 |
| ⑫ 点了=以为的 | 适用：长发版说明在非传送弹窗打开后，中间摘要区应独立滚动、头尾与固定决定栏始终在框内可见（已核实 `/tmp/w2-3-shots/update-dialog-en-scrolled.png`：`Layer split` 上缘滚入标题下，底栏 `Later` / `Download update` 完整可见）。 |

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 其他使用 `withinPortal={false}` 的弹窗（如 `src/workbench/timeline/TimelineShortcutsDialog.tsx:34`）在含 `transform` 舞台或矮窗口下继续顶出边界，而单独写死 `'100%'` 的弹窗在无固定高度容器内会失去 `100dvh` 约束 | `npx vitest run src/design/overlays.structure.test.tsx src/ui/app-shell/UpdateDialog.test.tsx` 与 `node tests/ux/design-lab-update-reminder.walk.mjs` |
| 下次在 `electron/shared/contracts/promptLibrary.ts` 增加或调整字段时，渲染层 `LibraryPrompt` 手抄副本静默脱节，消费方被迫继续叠加交叉类型补丁 | `npx tsc --noEmit` 与 `npx vitest run src/workbench/promptLibrary/promptDisplay.test.ts` |
| 英文界面用户按可见英文标题（如 `"Hint of a Smile"`、`"Joy"`）搜不到内置表情预设，后续新增带 `titleEn` 的内置静态包同样漏搜 | `npx vitest run src/workbench/api/promptLibraryApi.test.ts` 与 `node tests/ux/i18n-sweep.walk.mjs` |

### 4. 靶子独立性检查

- 验收尺子独立于本轮修补存在：`src/design/overlays.structure.test.tsx`（§3.5 弹窗外壳契约）、`src/design/dialogMigration.structure.test.ts`（禁止业务层写死视口高度与内嵌决定栏）、`tests/ux/design-lab-update-reminder.walk.mjs`（更新弹窗真机截图）、`tests/ux/i18n-sweep.walk.mjs` 与 `src/workbench/promptLibrary/promptDisplay.test.ts`（25 条零 CJK）。
- 新增特征测试分别针对真实 `DesignModal`（`withinPortal=false` 与默认值）与真实 `builtinExpressionPack.json` 夹具，不存在「修对反掉分」或自造假靶子。

### 5. 这一整块归谁（P0）

这一整块：非传送弹窗可用高度上限的唯一外壳控制，以及提示词跨层数据结构契约向渲染层类型、显示与搜索入口的单源继承。
归谁：`@mantine/core` `8.3.18`（`https://mantine.dev/core/modal/` ，`node_modules/@mantine/core/styles.css:4641`）提供 `--modal-content-max-height` CSS 变量机制，弹窗可用高度与滚动唯一主人归 `src/design/overlays.tsx:73`（`DesignModal`，概念 `docs/engineering/concept-owners/ui.dialog-layout.json`）；提示词跨层数据结构唯一真相源归 `electron/shared/contracts/promptLibrary.ts:34`（`LibraryPrompt` / `ParsedPrompt`），渲染层唯一搜索入口归 `src/workbench/api/promptLibraryApi.ts:143`（`matchesPromptQuery`），标题投影唯一边界归 `src/workbench/promptLibrary/promptDisplay.ts:34`（`promptDisplayTitle`）。
我们哪里绕开了它：`5ffb0844c` 在业务组件 `src/ui/app-shell/UpdateDialog.tsx:260`（旧提交）通过 `styles.root` 局部覆写 `--modal-content-max-height: '100%'` 绕开了唯一外壳 `DesignModal`；同时 `src/workbench/api/promptLibraryApi.ts:176`（旧提交）手抄了独立的 `LibraryPrompt` 副本绕开 `electron/shared/contracts/promptLibrary.ts`，迫使 `src/workbench/promptLibrary/promptDisplay.ts:21` 外挂临时 `BilingualTitle` 类型且导致 `matchesPromptQuery` 漏搜 `titleEn`。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 保留 `UpdateDialog.tsx` 的 `--modal-content-max-height` 覆写与 `promptDisplay.ts` 的 `BilingualTitle` 补丁，再在搜不到处各加判断 | 低（表面改动小） | **会**：`TimelineShortcutsDialog.tsx:34` 等非传送弹窗仍缺高度上限；下次共享契约加字段时 `promptLibraryApi.ts` 副本与各消费者仍分叉漏字段 | 中（持续积累双轨与补丁） | 否 |
| 换一种做法 | **源头单源收口**：① 删掉 `UpdateDialog.tsx` 的 `--modal-content-max-height` 业务覆写（同步删 `UpdateDialog.test.tsx` 的 `data-modal-max-height` mock 断言），由唯一高度主人 `DesignModal`（`src/design/overlays.tsx:130-137`）对 `withinPortal === false` 统一注入 `'--modal-content-max-height': 'min(calc(100dvh - var(--modal-y-offset, 5dvh) * 2), 100%)'`，兼顾真实视口与 `@mantine/core@8.3.18`（`https://mantine.dev/core/modal/`）变换舞台；② 删掉 `src/workbench/api/promptLibraryApi.ts` 手抄的 `LibraryPrompt` 等 4 个副本类型与 `promptDisplay.ts` 的 `BilingualTitle`，直接从 `electron/shared/contracts/promptLibrary.ts` 派生 `LibraryPrompt = Omit<SharedLibraryPrompt, 'tags'> & { tags: string[] }`，在 `toPrompt` 规范化 `titleEn` 并纳入单一 `matchesPromptQuery`（`src/workbench/api/promptLibraryApi.ts:143`） | 低（净删重复类型与业务覆写，只增壳层一处变量与搜索一行关键词） | **不会**：所有 `withinPortal={false}` 弹窗自动共享同一高度约束，共享契约字段增改由 TypeScript 透传到渲染层且单一搜索入口即时覆盖 | 低 | **推荐（源头单源收口）** |
| 删掉 | 最小可删单位：移除 `UpdateDialog` 的 `withinPortal={false}` 内联取景模式，或删掉内置表情包的 `titleEn` 展示与检索 | 高（破坏设计实验室舞台独立取景，或造成英文界面 CJK 泄漏 / 看得到搜不到） | 以删功能回避外壳与契约边界问题 | 高 | 否 |

### 7. 用户要权衡的核心

把「非传送弹窗高度上限」和「跨层提示词类型与检索」各自交回唯一主人（`DesignModal` 与 `electron/shared/contracts/promptLibrary.ts` + `matchesPromptQuery`），用更少的代码彻底消除业务覆写和手抄副本这两处双轨复发点。

## 特征测试清单（动结构前先锁住）

- `src/design/overlays.structure.test.tsx`（锁定 `withinPortal=false` 时由 `DesignModal` 唯一外壳设置 `--modal-content-max-height:min(calc(100dvh - var(--modal-y-offset, 5dvh) * 2), 100%)`，普通 portal 弹窗不设；**注：本只读复盘线未运行测试命令，待执行线/门岗跑过**）
- `src/design/dialogMigration.structure.test.ts`（锁定各已迁弹窗只用 `DesignModal` 且不手写高度/内嵌决定栏）
- `src/ui/app-shell/UpdateDialog.test.tsx`（移除业务层 `styles` 高度 mock 后继续锁定五态展示、`innerScroll` 与固定决定栏）
- `src/workbench/api/promptLibraryApi.test.ts`（用真实 `electron/promptLibrary/builtinExpressionPack.json` 25 条夹具锁定 `filterPrompts` / `matchesPromptQuery` 同时命中中文 `title` 与英文 `titleEn`）
- `src/workbench/promptLibrary/promptDisplay.test.ts`（锁定全量 25 条在 `en` 下无 CJK、`zh-CN` 保留中文）
- `tests/ux/design-lab-update-reminder.walk.mjs` 与视觉实据 `/tmp/w2-3-shots/update-dialog-en-scrolled.png`（已亲眼核实英文长摘要滚动时头尾与决定栏完整在框内）
- `tests/ux/i18n-sweep.walk.mjs` 与 `tests/ux/design-lab-ask-card-in-panel.walk.mjs`（工作树本轮同步加固了 `approval` / `ask` / `spend` 按钮高度对齐断言）
