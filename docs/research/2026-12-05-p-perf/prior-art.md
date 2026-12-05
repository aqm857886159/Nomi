# 【伙伴 · P-perf · G0】全软件性能外部调研（虚拟化、视口裁剪、大文档、合成层与冷启动）

> **调研范围**：针对 Nomi 全软件性能域（P-perf）五大核心瓶颈家族：
> 1. 生成画布 1000 卡缩放 / 平移 / 拖组与合成层爆炸（`canvas-wheel-zoom-mixed-media`、`canvas-drag-group-frame`、`canvas-create-node-burst`、`canvas-drag-20-nodes-600`）
> 2. 创作工作区 10 万字大文档编辑（`document-long-typing` 放大到 100k 字符）
> 3. 320 镜分镜方案首开卡顿（`storyboard-plan-open`：18,219.5ms → <1,000ms）
> 4. 200 片段时间轴横向渲染与拖动（`timeline-preview-play` / `timeline-scrub` 放大到 200 clips）
> 5. 冷启动开项目与工作区阶段切换（`project-open-100-nodes`：2,300ms；`workbench-switch-stages`：395.9ms）
>
> **研究原则（R5 / P0）**：严格区分「外部现成框架 / 标准做法已提供」与「Nomi 领域独有逻辑」，所有外部仓库星标、协议、最近提交与官方文档状态均经实时查证。

---

## 一、仓内现状核查（依赖版本、场景基线与现有虚拟化覆盖）

### 1.1 `package.json` 核心依赖精确版本

| 依赖包 | `package.json` 声明版本 | 所在位置 | 说明 |
|---|---|---|---|
| `@xyflow/react` | `12.11.5` | `devDependencies`（Vite 打包进渲染层） | 生成画布核心引擎 |
| `@tanstack/react-virtual` | `^3.14.2` | `devDependencies`（Vite 打包进渲染层） | 列表 / 网格虚拟化引擎 |
| `@tiptap/core` | `3.23.5` | `devDependencies` | 富文本与提示词内核 |
| `@tiptap/pm` | `3.23.5` | `devDependencies` | ProseMirror 底层包集合（含 `prosemirror-model` / `state` / `view` / `history`） |
| `@tiptap/react` | `^3.22.5` | `devDependencies` | React 19 适配层（`useEditor` / `useEditorState` / `EditorContent`） |
| `@tiptap/starter-kit` | `^3.22.5` | `devDependencies` | 基础节点与扩展集 |
| `@tiptap/extension-*` | `highlight` / `list` / `table` / `suggestion`: `3.23.5`；`placeholder`: `^3.22.5` | `devDependencies` | 富文本扩展 |
| `zustand` | `^4.5.4` | `devDependencies`（搭配 `zundo@2.3.0`、`immer@^11.1.8`） | 渲染层状态仓 |
| `electron` | `43.4.1` | `devDependencies` | 桌面运行时宿主（配套 `react@^19.3.0`、`vite@^7.3.5`） |

### 1.2 性能场景登记现状（`tests/perf/scenarios/*.json`）

截至本次调研，仓库 `tests/perf/scenarios/` 共登记 **100** 个性能场景，其中 **11** 个带有 `budgetDebt`（已知超预算欠账），**6** 个处于 `measurement.state: "pending"`（待协调安静窗口测基线或补量具）。与 P-perf 直接相关的核心场景基线如下：

| 场景 ID | 规模 | 预算 | 当前基线（中位 / p95） | 状态 / 诊断摘要 |
|---|---|---|---|---|
| `storyboard-plan-open` | 160 文稿、320 分镜镜头 | 1000ms | **18219.5ms / 18692.7ms** | `budgetDebt`（`2026-10-16` 基线）：旧版一次挂满 320 行完整镜头行和编辑器，逐行布局读取叠加 |
| `project-open-100-nodes` | 96 图片节点 | 1000ms | **2300ms / 2397ms** | `budgetDebt`：冷打开串行等待旧对话迁移模块依赖图装载（首开新装约 940 个模块） |
| `workbench-switch-stages` | 48 图 + 48 视频 / 192 边 / 24 clips | 100ms | **395.9ms / 461.4ms** | `budgetDebt`：伴 3–4 个长任务，切阶段时触发 `projects:save-async`（单次最长约 370ms） |
| `canvas-wheel-zoom-mixed-media` | 96 图 + 96 视频 / 384 边 | 33ms | **118.8ms / 122.8ms** | `budgetDebt`：192 节点约 385 个合成层（Overlap 208、Video 154），缩放时 GPU 栅格化约 4.5s/窗口，GPU private 约 2.9GB |
| `canvas-drag-group-frame` | 150 图 / 75 边，组内约 60 张 | 33ms | **38.6ms / 39.4ms** | `budgetDebt`：拖组框每帧做全局 DOM 查询，`querySelectorAll` 占可归因样本约 96% |
| `canvas-create-node-burst` | 100 图 / 50 边连建 5 张 | 100ms | **135.3ms / 176.5ms** | `budgetDebt`：新建即选中，生成框整套挂载跟着新建同步计算 |
| `canvas-drag-20-nodes-600` | 600 图 / 300 边，多选 20 个 | 33ms | pending | `pending`：被 `.react-flow__nodesselection-rect` 挡住导致量具未采到 `frameGapP95` |
| `document-long-typing` | 400 段约 2 万字末尾打字 | 50ms（p95） | 11.7ms / 12.6ms | 2 万字达标，但 10 万字放大后 `onUpdate` 每次按键全量 `getJSON()` + `JSON.stringify` 将成指数级热点 |
| `timeline-preview-play` / `timeline-scrub` | 时间轴 24 视频片段 | 33ms | 13.3ms / 18.3ms（中位） | 24 clips 达标，但 `TimelineTrack.tsx` 无横向虚拟化，放大到 200 clips 将全量挂载 DOM |

### 1.3 `@tanstack/react-virtual` 仓内使用现状

`@tanstack/react-virtual` **已安装并已在 `src/` 中使用于 4 处**：
1. `src/workbench/creation/storyboard/StoryboardShotTable.tsx`（分镜表纵向虚拟化，配合 `planItemMounts` 渐进升级占位行）
2. `src/workbench/generation/list/GenerationListView.tsx`（生成列表视图虚拟化）
3. `src/workbench/assets/AssetLibraryPanel.tsx`（素材库面板虚拟化）
4. `src/workbench/library/LibrarySectionList.tsx`（项目库分区列表虚拟化）

**关键发现**：尽管 `StoryboardShotTable.tsx` 已接入 `@tanstack/react-virtual` 与轻量占位渐进挂载（每帧升级 1 行），但 ① `storyboard-plan-open.json` 仍保留 `2026-10-16` 的 `18219.5ms` 基线；② 表内仍存在无依赖数组的 `React.useLayoutEffect(measureScrollMargin)`（每次渲染触发 `getBoundingClientRect()`），且非滚动首次打开路径（`!isScrolling && !previousLight.has(item.key)`）仍会一次性把首屏所有可见完整行连同 TipTap `useEditor` 全部同步挂载；③ `TimelineTrack.tsx` 对 `track.clips.map(...)` 完全未做横向虚拟化。

---

## 二、外部生态横评（含实时验证元数据）

以下全部条目均于 `2026-12-05` 通过 `gh api`、`curl -sIL` 与官方文档检索实时核实（`reactflow.dev` 在当前网络环境下 `curl` 超时返回 `000`，其官方文档条目经搜索原文及 `xyflow/xyflow` 源码/社区指南交叉核验，GitHub 主仓库均为 HTTP 200）。

| 外部项目 / 官方文档 | 实时 URL（HTTP 状态） | 解决什么问题 | 协议 | Stars & 最新提交（验证日） | 裁定结论 |
|---|---|---|---|---|---|
| **xyflow/xyflow**（`@xyflow/react`）+ React Flow Performance Guide | `https://github.com/xyflow/xyflow`（200）<br>`https://reactflow.dev/learn/advanced-use/performance`（curl 000；搜索核实原文） | 节点图视口裁剪（`onlyRenderVisibleElements`）、`React.memo`、模块级稳定 `nodeTypes`/`edgeTypes`、Zustand 细粒度 selector 隔离 | MIT | **39,296** ⭐<br>`510a0c4`（2026-12-02） | **直接接入（已装启用）+ 改造后用**（补齐选择器隔离、LOD 与组框零 DOM 查询） |
| **tldraw/tldraw** | `https://github.com/tldraw/tldraw`（200）<br>`https://tldraw.dev/docs/editor`（200）<br>`https://tldraw.dev/community/license`（200） | 空间索引视口裁剪（`canCull` + `display:none` 保留 store 状态）、按缩放阶梯降级 LOD、信号级订阅（`useValue`）、远景静态位图缓存 | **自定义商业协议（`tldraw license`）**：禁止未购 License Key 用于生产环境 | **51,739** ⭐<br>`f195d1d`（2026-12-04） | **只学做法**（协议与 Nomi `AGPL-3.0-only` 及免费桌面分发完全不兼容，绝不引入） |
| **excalidraw/excalidraw** | `https://github.com/excalidraw/excalidraw`（200）<br>`https://plus.excalidraw.com/docs/sdk/codebase/json-schema`（200） | Static Canvas 与 Interactive Canvas 双层分离、包围盒视口裁剪、Quadtree $O(\log n)$ 空间查询、RAF 节流合并 | MIT | **136,936** ⭐<br>`597a2c8`（2026-12-05） | **只学做法**（交互态与静态层分离、Quadtree 空间查询可用于组框命中与缩远聚合，无需替换 React Flow） |
| **TanStack/virtual**（`@tanstack/react-virtual`） | `https://github.com/TanStack/virtual`（200）<br>`https://tanstack.com/virtual/latest`（200） | 纵/横向虚拟列表与变高测量（`useVirtualizer`、`measureElement`、`horizontal: true`、`rangeExtractor` 钉住焦点行） | MIT | **7,230** ⭐<br>`35112b8`（2026-12-03） | **直接接入（已装启用）**（扩展至 200-clip 横向时间轴；修复分镜表无条件 `useLayoutEffect` 与首屏同步全挂重编辑器） |
| **ueberdosis/tiptap**（`@tiptap/react` + `@tiptap/core`） | `https://github.com/ueberdosis/tiptap`（200）<br>`https://tiptap.dev/docs/guides/performance`（200） | `shouldRerenderOnTransaction: false`、`useEditorState` 精确订阅、避免热路径 `getJSON()`、增量装饰器 `update: 'changedRanges'` / `'manual'` | MIT | **39,224** ⭐<br>`484adbe`（2026-12-04） | **直接接入（已装启用）+ 改造后用**（关掉每键 `getJSON()` + `getText()`，改异步/节流快照与增量 step 判定） |
| **ProseMirror/prosemirror-view** | `https://github.com/ProseMirror/prosemirror-view`（200）<br>`https://prosemirror.net/docs/guide/`（200） | ProseMirror 底层事务 `tr.docChanged`、`tr.mapping` 局部位置映射、避免每次事务 `doc.descendants()` 与 `nodeFromJSON().eq()` | MIT | **2,037** ⭐<br>`ca4c78e`（2026-04-01） | **直接接入（已装启用）+ 改造后用**（`controlledEditorSync` 与 AI 改写装饰器走修订号/局部映射，不再每键全树序列化） |
| **microsoft/vscode** | `https://github.com/microsoft/vscode`（200）<br>`https://code.visualstudio.com/blogs/2018/03/23/text-buffer-reimplementation`（200） | 行级视口虚拟化（只渲染可见行 + 缓冲区 DOM）、Piece Tree 文本缓冲区、避免巨型文档整棵树 layout | MIT | **195,420** ⭐<br>`d70ca37`（2026-12-05） | **只学做法**（仅当 ProseMirror 单文档突破数十万字且纯文本节流无效时，再评估按块/章节窗口化；10 万字内优先治序列化开销） |
| **Electron + Chromium Compositor Docs** | `https://github.com/electron/electron`（200）<br>`https://www.electronjs.org/docs/latest/tutorial/performance`（200）<br>`https://developer.chrome.com/docs/chromium/renderingng-architecture`（200）<br>`https://web.dev/articles/stick-to-compositor-only-properties-and-manage-layer-count`（200） | Electron 打包与按需 `import()` 延迟加载、禁止阻塞主/渲染线程的同步 IPC；Chromium 合成层数量管控、`will-change` 与缩放重栅格化（VRAM 瓦片预算权衡） | MIT / BSD | **124,327** ⭐（electron）<br>`ec6e049`（2026-12-05） | **直接接入（平台准则）+ 改造后用**（主进程延迟装载旧迁移模块图、切阶段脱钩全量落盘、收敛节点内 `<video>` 与 `backdrop-blur` 合成层） |

---

## 三、按瓶颈家族回答核心问题：「这件事有没有现成库或标准做法？」

### 1. 画布 1000 卡（缩放 / 平移 / 拖组 / 连建 / 多选）
- **「这件事有没有现成库或标准做法？」**
  **有。** 节点图的视口裁剪与增量渲染由 `@xyflow/react` 原生提供（`onlyRenderVisibleElements`、`React.memo`、模块级稳定 `nodeTypes` / `edgeTypes`、Zustand `useStore` 细粒度切片订阅）；大型无限画布的缩放 LOD 与空间查询（避免 `O(N)` 遍历和 DOM 查询）则由 tldraw（空间索引 + `zoom` 阶梯降级）和 Excalidraw（Static/Interactive 分层 + Quadtree）给出了标准架构答案。
- **Nomi 现状差距**：
  - 已启用 `onlyRenderVisibleElements`、`nodeTypes` 模块级 `React.memo(GenerationFlowNodeView, sameGenerationFlowNodeRender)` 及缩放门槛 `0.40` 的轻量卡切换（`canvasNodeLevelOfDetail.ts`）。
  - 但存在 **4 处结构性回退**：① `edgeTypes = { generation: GenerationFlowEdgeView }` **未包 `React.memo`**；② 拖组框每帧触发全局 `querySelectorAll`（占样本 96%，`canvas-drag-group-frame`），而节点坐标真源本就在 Zustand / `nodeLookup` 中，应学 Excalidraw 走纯坐标空间索引/数组过滤，零 DOM 查询；③ `GenerationFlowConnectionHandle` 内每个源把手都用 `useStore` 遍历整张 `nodeLookup` 做全量碰撞计算（$O(N^2)$）；④ 新建节点自动触发全套 `NodeGenerationComposer` 同步挂载（`canvas-create-node-burst` 135.3ms），600 节点多选框 `.react-flow__nodesselection-rect` 与 `onlyRenderVisibleElements` 边界尚待收口。

### 2. 合成层爆炸与滚轮缩放卡顿（`canvas-wheel-zoom-mixed-media`：192 节点 ~385 层、GPU private 2.9GB、118.8ms）
- **「这件事有没有现成库或标准做法？」**
  **有标准平台准则，没有「一键魔法库」。** Chromium RenderingNG 与 web.dev 合成器规范明确指出：① 每个独立的 `transform`、`opacity` 动画、`<video>` 硬件解码层、`backdrop-filter`（毛玻璃）或 `will-change: transform` 元素都会在 Blink/cc 产生独立合成层并分配 GPU 瓦片位图内存；② 当层数在重叠区域发生 **Layer Explosion（Overlap 原因占 208/385 层）** 且同时发生缩放时，若未固定光栅尺度会触发全层重栅格化，若强加 `will-change` 又会直接撑爆 512MB 瓦片预算导致白块。
- **标准做法落地要点**：
  - Nomi 已删除 `.react-flow__viewport` 的 `will-change: transform` 止住白块；但卡面内部仍有 **154 个常驻 `<video>` 合成层** 和重叠浮层（`Overlap 208 层`）。
  - 按 Chromium 合成层管控标准：未处于激活/悬停试播或视口极小缩略状态下的视频节点应**仅渲染静态封面图 `<img>`（poster）**，`<video>` 只在唯一选中/悬停/播放时按需挂载（与 `canvasNodeLevelOfDetail.ts` 一脉相承，目前 100% 缩放下 96 个视频节点仍全挂 `<video>`），同时收敛节点卡片上引发 Overlap 提升的 `backdrop-blur` 与 `z-index` 叠层。

### 3. 分镜方案 320 行首开（`storyboard-plan-open`：18,219.5ms → <1,000ms）
- **「这件事有没有现成库或标准做法？」**
  **有。** `@tanstack/react-virtual`（仓库已装 `^3.14.2`）配合「静态预览占位 + 聚焦/点击时懒挂载富文本编辑器（Lazy Editor Mount）」是编辑器表格的标准解法（Notion / Linear / Airtable 均采用：列表滚动与首次挂载只渲染轻量文本 DOM，仅当用户 hover/focus/click 单元格时才实例化 ProseMirror/Tiptap `EditorView`）。
- **Nomi 现状差距**：
  - `StoryboardShotTable.tsx` 虽然接了 `useVirtualizer` 和 `planItemMounts`，但**首次静态打开（`!isScrolling`）时 `planItemMounts` 直接把首屏可见行全部放行成完整行**，一次性实例化十余个带完整 Extension + `@` 候选池 + `Popover` + `ShotComposerBar` 的 `PromptEditor`（Tiptap `Editor`）；
  - 并且 `StoryboardShotTable.tsx` 第 231 行存在无依赖数组的 `React.useLayoutEffect(measureScrollMargin)`，每次渲染强行同步读取 `getBoundingClientRect()` 造成强制回流（Forced Synchronous Layout）。
  - 标准解：**静态列表行默认只渲染只读文本/装饰片段视图，把 Tiptap `useEditor` 延迟到单行 `onFocus`/`onPointerDown`（最多同时只挂载 1 个活跃编辑器实例）**，配合删掉无条件 `useLayoutEffect` 测量。

### 4. 创作区 10 万字大文档编辑（`Creation` 工作区）
- **「这件事有没有现成库或标准做法？」**
  **有。** Tiptap 官方性能指南与 ProseMirror 架构明确给出三条铁律：
  1. React 绑定层必须设 `shouldRerenderOnTransaction: false`，工具栏按按钮通过 `useEditorState` 精确订阅（避免每键重渲编辑器宿主）；
  2. **绝对禁止在 `onUpdate` 热路径每次按键执行 `editor.getJSON()` / `JSON.stringify()` / `editor.getText()`**（复杂度 $O(\text{文档节点数})$），应改用 **Transaction 版本号 / `tr.docChanged` 轻量脏标记 + 节流异步导出（1000–3000ms）或直接以 ProseMirror `EditorState` 为编辑期唯一真源**；
  3. 扩展层装饰器必须采用增量范围重算（Tiptap `update: 'changedRanges'` 或 ProseMirror `DecorationSet.map(tr.mapping, tr.doc)`），禁止每次事务遍历整篇 `doc.descendants()`。
- **Nomi 现状差距**：
  - Nomi 已正确配置 `shouldRerenderOnTransaction: false`，但在热路径上**同时踩中了两颗雷**：
    - `useNomiRichTextEditor.ts:149-150` 在每次 `transaction.docChanged` 的 `onUpdate` 里同步执行 `current.getJSON()` → `fromDoc()` → `codec.keyOf()`（即对整篇文档执行 `JSON.stringify`）→ `controlledEditorSync.emit()`，外部回流时还调 `docsAreEqual`（`schema.nodeFromJSON(content).eq(doc)`）；10 万字下每次按键都要整篇序列化+结构深比！
    - `WorkbenchEditor.tsx:68` 工具栏使用 `useEditorState({ editor, selector: () => Boolean(editor?.getText().trim()) })`，在**每次选区/光标移动事务**都遍历整篇 10 万字文本做 `.getText().trim()`（实际只需 `doc.textBetween(0, Math.min(doc.content.size, 64)).trim().length > 0` 或 `doc.childCount > 1 || doc.firstChild?.textContent.trim()` 即可 $O(1)$ 判定非空！）。

### 5. 200 片段时间轴（`TimelineTrack.tsx`）
- **「这件事有没有现成库或标准做法？」**
  **有。** `@tanstack/react-virtual` 原生支持 `horizontal: true` 横向虚拟化（或基于纯数学坐标 `startFrame` / `endFrame` 区间二分裁剪，因为时间轴片段已按时间有序且宽度由 `frame * scale` 确定性算出，甚至无需 `measureElement`）。
- **Nomi 现状差距**：
  - `TimelineTrack.tsx:361` 直接 `track.clips.map((clip) => <TimelineClip ... />)`，同时 `355` 行全量生成所有相邻 `TimelineSeamHandle`，且 `TimelinePanel.tsx:93` 与 `WorkbenchShell.tsx:177` 仍订阅整块 `state.timeline`（导致任意片段微调或操作波及外层壳重渲）。200 clips 下必须只挂载时间窗口 `[visibleStartFrame - overscan, visibleEndFrame + overscan]` 内的 `TimelineClip` 与 `TimelineSeamHandle`。

### 6. 冷启动与切阶段（`project-open-100-nodes` 2,300ms / `workbench-switch-stages` 395.9ms）
- **「这件事有没有现成库或标准做法？」**
  **有。** Electron 官方性能指南（`electronjs.org/docs/latest/tutorial/performance`）核心准则为：
  1. **延迟模块求值（Lazy `import()` / `require()`）**：不在启动关键路径或首开项目关键路径静态加载重型子系统（诊断显示 `project-open-100-nodes` 首开串行等待旧对话迁移依赖图约 940 个模块，且渲染层工作区与重型节点组件应严格按需分包）；
  2. **绝不让后台持久化 / 同步 IPC 阻塞交互切换**：切阶段（`creation` / `generation` / `preview`）属于纯内存视图状态切换，不应触发全量 `projects:save-async`（当前切阶段诊断出单次保存约 370ms + 3–4 个长任务，且 `useStepperMeta` / `WorkspaceSlot` 同步挂载开销叠加）。

---

## 四、四大框架 / 平台四列表（它提供 / 我们用了 / 我们另写了 / 我们拆散了）

### 4.1 `@xyflow/react`（`12.11.5`）

| 它提供 | 我们用了 | 我们另写了 | 我们拆散了 |
|---|---|---|---|
| `onlyRenderVisibleElements` 视口裁剪 | 已开启（`GenerationCanvasReactFlowViewport.tsx:258`） | `canvasNodeLevelOfDetail.ts` 按缩放 `< 0.40` 切换轻量卡（框架本身不内置业务 LOD） | `GenerationFlowConnectionHandle` 用 `useStore` 在每个把手内遍历 `state.nodeLookup` 做碰撞宽度计算，抵消了部分局部订阅收益 |
| `React.memo` 隔离节点与边组件重渲 | 节点 `nodeTypes.generation` 已包 `React.memo(..., sameGenerationFlowNodeRender)` | `flowNodeRenderGate.ts`（显式忽略拖动期每帧变化的 `positionAbsoluteX/Y`） | **`edgeTypes.generation`（`GenerationFlowEdgeView`）未包 `React.memo`**；连线选中/拖动时边层重渲未封口 |
| 内部 Zustand store 精细订阅（`useStore`） | `GenerationFlowNodeView` 用标量 selector 读 `zoomedOut` 与 `activeHandleId` | `useGenerationCanvasReactFlowProjection.ts` 自建结构 key 缓存与 `pointerHoverNodeId` 叠层投影 | `canvas-drag-group-frame` 拖组框未读 store 坐标，反而每帧调用全局 DOM `querySelectorAll`（占耗时 96%） |
| 模块级稳定 `nodeTypes` / `edgeTypes` 与标准视口变换 | 已静态导出 `nodeTypes` / `edgeTypes` | `useReactFlowViewportAnimation.ts` + `canvasDragDraft.ts`（绕开 d3 过渡 NaN extent 与拖动草稿回跳） | 600 节点多选罩子 `.react-flow__nodesselection-rect` 曾阻挡指针探测；新建节点同时在 React 树内挂载完整 `NodeGenerationComposer` |

### 4.2 `@tanstack/react-virtual`（`^3.14.2`）

| 它提供 | 我们用了 | 我们另写了 | 我们拆散了 |
|---|---|---|---|
| `useVirtualizer` 纵向/横向滚动窗口化 | 已用于分镜表、生成列表、素材库、项目库 4 处纵向列表 | `observeVisibleRect` / `measureVisibleElement`（屏蔽隐藏态 `<Activity>`/`display:none` 的 0 尺寸测量归零） | **200-clip 时间轴（`TimelineTrack.tsx`）完全未用**，仍 `track.clips.map` 全量挂载 |
| `horizontal: true` 横向虚拟化与窗口范围计算 | **未在时间轴启用** | 仅时间轴数学坐标计算（`timelineMath.ts` / `timelineEdit.ts`） | 时间轴片段与接缝把手 `TimelineSeamHandle` 全量生成、与横向视口完全脱节 |
| `rangeExtractor` 自定义钉住项 | 已用于分镜表钉住焦点行与拖拽行（保持输入法与撤销栈） | `storyboardMountPlan.ts`（滚动期先挂占位行、停下后每帧升级 1 个完整行） | 首次静态打开（`!isScrolling`）未走懒挂载编辑器策略，直接全屏挂满 Tiptap 实例；`StoryboardShotTable.tsx:231` 无依赖 `useLayoutEffect(measureScrollMargin)` 每次渲染触发同步回流 |
| `measureElement` 动态行高测量 | 已用于分镜表真实行高回写 | `rowEstimate` 按画幅几何预估首帧高度 | — |

### 4.3 `@tiptap/*` + `ProseMirror`（`3.22.5–3.23.5`）

| 它提供 | 我们用了 | 我们另写了 | 我们拆散了 |
|---|---|---|---|
| `shouldRerenderOnTransaction: false` 阻止每键重渲宿主 | 已在 `NOMI_TIPTAP_EDITOR_OPTIONS` 全局强制启用并由 ESLint 门禁守住 | `useNomiTiptapEditor` 统一封装 `owner` (`subscribe` / `getSnapshot` / `write`) 契约 | `useNomiRichTextEditor.ts:149` 在每次 `onUpdate` 同步调 `current.getJSON()` + `JSON.stringify` 做增量防回声，10 万字下破坏了「不随正文体积退化」的初衷 |
| `useEditorState` 精细订阅编辑器状态 | 工具栏按钮与文稿 `hasText` 状态已使用 | `RichTextActionButton.tsx` 独立订阅各按钮活跃态 | **`WorkbenchEditorToolbar` 用 `selector: () => Boolean(editor?.getText().trim())`**，每次事务（含移动光标）全量提取 10 万字字符串 |
| `EditorState` / `tr.docChanged` / `tr.mapping` 局部位置映射 | `onUpdate` 检查 `if (!transaction.docChanged) return` | `controlledEditorSync.ts` 字符串版本队列防止快速输入吞字；`persistentSelection.ts`、`AiRewriteExtension` | `docsAreEqual` 外部回流时构造 `schema.nodeFromJSON(content).eq(doc)`；且每行分镜提示词各持有一个完整 `Editor` 实例（未按焦点懒挂载） |
| `DecorationSet` 增量更新与局部重算 | 已用 `Decoration` / `DecorationSet` 承载选区与 AI 改写 | 骨架段点击装饰与 `@` 提及建议扩展 | — |

### 4.4 `Electron + Chromium`（`Electron 43.4.1`）

| 它提供 | 我们用了 | 我们另写了 | 我们拆散了 |
|---|---|---|---|
| Chromium GPU 合成器与合成层管理（`transform` / `opacity` / `will-change`） | 已删掉 `.react-flow__viewport` 的 `will-change: transform`，消除了缩远瓦片白块 | `canvasNodeLevelOfDetail.ts` 在 `< 0.40` 缩放切换轻量卡片 | 100% 正常视角下 96 个视频节点仍同时挂 `<video>` + 卡片重叠阴影/滤镜，造成 385 个合成层与 ~2.9GB GPU 内存，滚轮缩放触发 4.5s 重栅格化 |
| 主进程按需 `import()` / 模块懒加载（Cold Start） | 部分通道已惰性 `require`/`import`（如 `comfyuiIpc`、`dreaminaLoginIpc`、`relayNativeWireUpgrade`） | `loadCapabilityCoreModule` / `loadRuntimeModule` 按需加载外壳 | `project-open-100-nodes` 冷开项目路径仍串行等待旧对话迁移依赖图（约 940 个模块），导致首开 2,300ms |
| 异步非阻塞 IPC（`ipcRenderer.invoke`）与后台持久化分离 | 已将保存通道迁移为 `nomi:projects:save-async` | `workbenchProjectSession.ts` 保存队列与防抖调度 | 切阶段（`workbench-switch-stages`）触发了 `projects:save-async`（370ms）与全量序列化 `readCurrentWorkbenchProjectPayload()`，拖慢阶段切换至 395.9ms |
| Renderer 按路由 / 视图分包（Vite `React.lazy`） | 节点渲染器、3D 查看器、生成框已接 `React.lazy`（`chunkBoundary.tsx`） | `<WorkspaceSlot freezeWhenHidden>` 保留工作区切换态 | `WorkbenchShell` 通过 `mountedWorkspaceModes` 累积常驻挂载全部打开过的阶段 DOM，且 `useStepperMeta` 订阅整棵 `timeline` 对象 |

---

## 五、`docs/engineering/self-written.json` 领域边界判定（留自写 vs 交现成库）

依据 P0「只写我们独有的」与 `docs/engineering/self-written.json` 现有边界规则，P-perf 治理中涉及模块的归属如下：

1. **应交由现成库 / 标准机制解决（禁止自写新引擎或重复造轮子）**：
   - **列表与时间轴窗口化**：全部收口至 `@tanstack/react-virtual`（已有 `StoryboardShotTable`、`GenerationListView`、`AssetLibraryPanel`、`LibrarySectionList`；200-clip 时间轴直接用 `@tanstack/react-virtual` 横向模式或坐标裁剪，不自写虚拟滚动框架）。
   - **画布视口裁剪、节点/边 Memo、缩放坐标管理**：完全归 `@xyflow/react`（开启 `onlyRenderVisibleElements`、补齐 `edgeTypes` 的 `React.memo`、删掉自写 `querySelectorAll` 拖组扫描，改用 store/节点边界纯坐标计算）。
   - **富文本事务隔离与装饰映射**：归 `@tiptap/react` + `@tiptap/pm`（`shouldRerenderOnTransaction: false`、`useEditorState`、ProseMirror `tr.mapping` / `doc.textBetween` 替代全量 `getJSON()` 与 `getText()`）。
   - **模块懒加载与异步落盘调度**：归 Vite `React.lazy` + Electron 原生动态 `import()` / `ipcMain.handle`。

2. **保留在 Nomi 领域层（`domainRoots` / 已登记 `entries` 合理自写）的最小胶合**：
   - `canvasNodeLevelOfDetail.ts`（`src/workbench/generationCanvas/components/`）：决定「一张生成卡在何种缩放/焦点/视频预览状态下才需要挂载完整交互壳与 `<video>`」属于 Nomi 创作画布的领域渲染策略（`@xyflow/react` 不感知图像/视频生成卡语义），保留为纯函数规则。
   - `flowNodeRenderGate.ts`（`src/workbench/generationCanvas/nodes/`）：定义 `GenerationFlowNode` 与 React Flow `NodeProps` 的相等边界（忽略拖动帧坐标），属适配 `@xyflow/react` 的领域胶合。
   - `storyboardMountPlan.ts`（`src/workbench/creation/storyboard/`）：`entries` / 创作域内协调「分镜行占位 vs 提示词编辑器懒挂载」的领域策略，将进一步简化为「点击/聚焦行时才挂载唯一活跃 Tiptap 编辑器」，减少自写帧调度复杂度。
   - `controlledEditorSync.ts`（`src/workbench/common/`）：维护分镜/文稿 owner 与编辑器之间的领域回声账本；P-perf 优化应将其内部比对键从「每键全量 `JSON.stringify(getJSON())`」改为「编辑期轻量版本号 / 仅失焦或防抖快照比对」，保留其防止快速输入吞字的领域不变量，同时符合 `genericZones` 登记纪律。
   - `workbenchProjectSession.ts`（`src/workbench/project/`）：项目保存队列与修订号（`persistRevision`）属于项目工作区持久化语义，但**触发时机必须与 UI 阶段切换解耦**（切阶段不改变持久化内容，不应触发保存）。
