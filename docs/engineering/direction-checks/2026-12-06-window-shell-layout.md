# 方向检查：窗口宽度 → 外壳形态 → 存档（N-4 类根因复盘与交接处全图）

> 对应派工：`#1586#issuecomment-7450474226` §1.4（基于 `origin/main` `37c834ec8` 与 `#7440108866` N-4 第一步 `700×720` 实测；纯只读分析，不改代码）。

## 第一部分：方向检查（`docs/engineering/direction-check-template.md`）

**这一处的全图在哪**：见下文「附：交接处全图（窗口宽度 → 外壳形态 → 存档）」及第二部分 `docs/engineering/seams.json`（`id: "window-shell-layout"`）更新条目。

### 0. 一句话根因

「窗口宽度 → 外壳形态 → 存档」把**布局分区/存档、浮层视口边界、浮窗定位**拆散在十几个自写计算和 6 份分散存储里，而 `#1773` 重新挂回内容区右下角收起胶囊时没有建立外壳占用契约、窄窗展开只有固定大小 `Rnd` 浮窗，导致每次改外观或收窄窗口（`700×720`）就会在各工作区、下拉框与画布工具条上成批冒出遮挡与越界。

### 1. 归类表：bug → 直接原因 → 类

> 注：`seams.json` 中 `window-shell-layout` 当前标记 `"checked": false`，且把整个 `src/ui/app-shell/` 设为前缀，因此命中了近 14 天内的 6 个 fix 提交；下面按真实改动归类（另有前置 `feat` `#1773` `0b4901265` 是本轮 N-4 遮挡的直接诱因）。

| 提交 / bug | 直接原因（出处） | 类 |
|---|---|---|
| `881580bf7`（12-05）NomiEntryButton 把 `capsuleText` 漏进原生 DOM 属性，且 3 个 N-1 走查与 `#1773` 漂移 | `#1773`（`0b4901265`）把收起胶囊重新挂回 `ShellAgentHost.tsx:328-375`，`ShellNomiEntry.tsx:26` 忘了从 `...rest` 剥离 `capsuleText`，走查仍按旧纯顶栏入口断言 | **A — 外壳形态切分后缺单源契约 / 入口与宿主状态同步漂移** |
| `e420684f8`（12-05）`#1779` `UpdateDialog` 矮视口溢出 + `DesignModal` `withinPortal={false}` 顶出舞台 | `UpdateDialog.tsx:251` 未开 `innerScroll`；`overlays.tsx:130-137` 未按真实视口扣留白限制 `--modal-content-max-height` | **B — 弹层/浮层未接入视口边界约束**（因 `src/ui/app-shell/` 过宽前缀命中本交接处） |
| `bf8b79212`（11-28）开合移交舞台：开着时顶栏入口退成开关、全屏只留 1 颗活小人 | `ShellNomiEntry.tsx:68-69` 与 `AgentPanelV4Panel` 此前各画一份活小人，跨形态移交缺统一规范 | **A — 外壳形态呈现（顶栏入口与面板宿主协同）** |
| `c32293c43`（11-28）全局右上 Toast 压住停靠态 Agent 顶栏 | Toast 拿不到外壳停靠占用宽度，只能在 `toastRightOffset.ts:33-175` 自挂 `MutationObserver` + `ResizeObserver` + `window.innerWidth` 反算 `--nomi-agent-dock-inset` | **A — 外壳占用无统一发布源，下游各自 DOM 探针补丁** |
| `643fc2db9`（11-27）Agent 交接防重放与按可见视口算 500ms | 主体在 `electron/agentLane/` 与 `productionRun/`；仅因 `ShellAgentHost.tsx:249`（`shownForm(surface)`）和 `agentPanelHeaderSlot.ts` 被路过 | **无关 — Agent 审批/交接运行时**（`src/ui/app-shell/` 过宽前缀误命中） |
| `5e4d5db14`（11-24）预览首段比例与导出 MP4 提示 | 主体在 `previewExport*` / `timeline/`；仅顺手改了 `PanelRail.tsx:13` 英文竖排标签与 `ShellTopBar.tsx:420` 导出按钮提示 | **无关 — 预览比例与导出文案**（`PreviewWorkspace`/`src/ui/app-shell/` 前缀误命中） |
| **N-4 第 1–8 项（`#7440108866` `700×720` 实测）** | ①`#1773` 胶囊 `z-[60]` 无安全区，压住列表详情底部/迷你预览/预览时间轴/创作编辑器/画布生成框（#1,#3,#7）；②`NomiSelect.tsx:220` `>8` 项跳过 Floating UI `size` 且缺顶栏边界（#4）；③`groupToolbarPlacement.ts:69` 窄舞台直接 `return 0` 放弃 clamp（#2a）；④`NODE_COMPOSER_WIDTH=600` 无宿主上限（#2b）；⑤`useSelectionComposerPan.ts:120` 非 `opening` 时不计下挂生成框（#6）；⑥窄窗分镜点开硬映射到 `384×500` `Rnd` 浮窗盖住分镜行（#8） | **A（外壳占用与窄窗形态）+ B（浮层边界绕开成熟库）** |

### 2. 为什么这一类会一直出现

追到结构与表示层，根本原因有四条：

1. **「外壳占用」只有碎片化局部规则，没有统一发布—消费契约**：
   - 顶栏有单一主人 `windowChrome.ts`（`SHELL_TOPBAR_HEIGHT = 40`）；
   - 右侧停靠栏靠 `toastRightOffset.ts` 用 `MutationObserver` + `ResizeObserver` 现爬 DOM；
   - 生成页画布底栏有 `workspaceBottomDocks.ts`（扫 `.workbench-generation` 内 `[data-canvas-bottom-dock]` 和 `[data-agent-float]`）；
   - **但** `#1773` 把收起胶囊（`[data-shell-agent-collapsed-capsule]`）挂回 `ShellAgentHost.tsx:328-375` 后，胶囊既不进 `workspaceBottomDocks`，也不发布任何安全区 CSS 变量或矩形；同时 `ShellRail.tsx:50-54` 里还留着早就过时的 `DRAWER_VIEWPORT_RESERVE = 232`（硬算旧 `132px` 胶囊）。结果是每个工作区（列表详情、列表视图、创作编辑器、预览时间轴、画布底部 dock）都在各自盲画，胶囊一回归（或一改尺寸）就同时压死 5 处可点控件。
2. **窄窗形态表达残缺（只有 `collapsed | float` 二元切换），且 `Rnd` 坐标跨宽窄共用**：
   - `agentFormStore.ts:147-156` 在 `windowNarrow`（`< 1060`）下把 `dock` 一律折算为 `collapsed`，点开只能变成 `float`（`384×500` `react-rnd` 浮窗）。
   - 这在画布页勉强可拖开，但在**分镜表格全宽行**（`700×720`）里，半屏浮窗必然盖住分镜卡操作区（N-4 #8）。同时 `ShellAgentHost.tsx:189-192` 的 `onDragStop`/`onResizeStop` 会把窄窗里拖动/夹持后的矩形写回同一份 `bySurface[surface].float`。
3. **布局分区与存档分裂在 6 处，装了 `react-resizable-panels` 却只用一半**：
   - `PreviewWorkspace` 内部 4 块用了 `react-resizable-panels`（`Group`/`Panel`/`Separator`），但**没把右侧 `AssistantPane` 放进同一组**，也**没用库自带的 `useDefaultLayout`（带 `onlySaveAfterUserInteractions`）**，而是外包一层 CSS Grid（`assistantDockColumns`）+ 手写 `useGroupExtent` + `useApplyGroupLayout`（rAF 重试 3 帧）+ `resolveEditingStageFrame` + `editingPanelDragIntent`。
   - 存档更是割裂成 6 份：`agentFormStore`（`localStorage['nomi:shell-agent-form:v1']`，跟机器走）管 Agent 开合/摆法/浮窗坐标；`editingPanelLayout`（`.nomi/project.json`，跟项目走）管剪辑 4 栏宽 + 全工作区共用的 `assistantWidth`（`visibility.assistant` 字段被迫钉死只读不写）；`shellLayoutStore`（`localStorage['nomi:shell-layout:v1']`）管左栏和抽屉宽；`dockCollapsePrefs.ts` 管 3 个本地 `localStorage` 折叠键；`timelinePanelHeight` 只活在内存不落盘；`Director` 的 `EditorSplit.tsx` / `PipViewport.tsx` 又各自直写 `localStorage`。
4. **浮层边界长期绕开 `@floating-ui/react`**：
   - 仓内虽然装了 `@floating-ui/react@0.27.20`，但只用它做「点外面关闭」（`overlayLayers.ts:223`）。
   - `NomiSelect.tsx:220` 在 `>8` 项时主动删掉 `size` 中间件且不传工作区边界；`AnchoredPopover.tsx:150-167` 手写 `resolveAnchoredPopoverPlacement`；`CanvasGroupToolbar`（`groupToolbarPlacement.ts:69`）、`InlineParameterBar`、`ClipNode` 等 7+ 处手写 `window.innerWidth/Height` 与 `getBoundingClientRect` 定位。只要窗口窄到 `700×720` 或选项变多（29 项模型目录），浮层就顶出顶栏或越出左右窗边。

#### 三条体验铁律对照

| 铁律 | 本案回答 | 最小证据 |
|---|---|---|
| **⑩ 说的=摆的** | 不适用（非模型参数抽取与生成草稿映射）。 | — |
| **⑪ 能选到** | **部分相关（N-4 #4）**：在 `700×720` 窄窗下打开分镜全量模型下拉（29 项）时，下拉被顶出工作区盖住顶栏，影响模型选择与顶部导航切换。 | `7440108866` `04b-storyboard-model-fullcatalog.{zh-CN,en}.png` + `NomiSelect.tsx:219-230` |
| **⑫ 点了=以为的** | **核心命中**：①点列表详情「高级设置」/内联生成钮、迷你预览展开钮，实际命中右下胶囊把 Agent 弹出来；②窄窗点「编组」后工具条左出 `-50px` 右出 `+102px` 钮被裁切；③点「适应视图」以为能看全选中的节点和生成框，实际放大到 `166%` 把整个生成框顶出底边外；④在 `700×720` 分镜页点开 Nomi 以为能对照修改分镜，实际 `384×500` 浮窗直接盖死右侧镜头参数与生成按钮。 | `7440108866` 第 1–8 项实测几何与 `01`–`10` 中英截图 |

### 3. 不改结构的话，接下来会冒出什么（可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 1. **新浮层/新工作区继续与胶囊或顶栏打架**：只要按页各自加 `+56px`/`+72px` 留白，下一个页面底部按钮或 `#1773` 胶囊再调整文案长度/位置（英文比中文宽），又会在窄窗下产生新遮挡 | 在 `700×720` 中英双轨分别打开「列表详情底部」「生成页展开时间轴+迷你预览」「预览工作区时间轴右端」「创作长文稿末段」，检查 `elementFromPoint` 是否命中 `[data-shell-agent-collapsed-capsule]`（目前 4 处均命中/贴边） |
| 2. **在 `700×720` 拖拽/缩放一次 `AgentFloat`，再拉回宽窗切浮窗时，宽窗浮窗会保留窄窗里被夹窄/移动过的坐标**：因为宽窄窗共用 `bySurface[surface].float`，`onDragStop`/`onResizeStop` 直接写回持久化 store | 在 `700×720` 点开 Agent（`float`）拖动 10px 触发 `onDragStop`，读 `localStorage['nomi:shell-agent-form:v1']`，再拉宽到 `1440×900` 切到 `float`，观察尺寸/位置是否已变成窄窗拖后的位置 |
| 3. **只要 `seams.json` 仍挂着 `src/ui/app-shell/` 且缺少「外壳占用 + 浮层边界」真源，未来每次改 `UpdateDialog` 或 `ShellTopBar` 都会误触发交接处告警，而真正改到 `NomiSelect`、`workbenchStore`、`GenerationWorkspace` 的窄窗改法反而不在表里** | 运行 `node scripts/check-dispatch-brief.mjs` 传入仅含 `src/ui/app-shell/UpdateDialog.tsx` 的任务书（误中）vs 仅含 `src/design/NomiSelect.tsx` 的任务书（漏检） |

### 4. 靶子独立性检查

- **现状走查分工**：`window-narrow-shell.walk.mjs`、`window-narrow-pages.walk.mjs`、以及 N-4 第一步的 `700×720` 改前证据（`#7440108866`）已覆盖真窗几何与 `elementFromPoint` 命中，但**历史走查大多只测空画布或特定预设**（例如 `NomiSelect` 只在少模型时过关，遇到 29 项真实目录才暴露 `>8` 跳过 `size` 的缺陷；`window-narrow-shell.walk.mjs` 当初按纯顶栏入口写，直到 `#1773` 加回胶囊后才用 `881580bf7` 追平断言）。
- **「修对了反掉分」先例**：存在。例如 `N-4 #1` 中 `composer-b3-real` 曾在局部加过 `+56` 绕开，若不删掉各页硬编码只测局部高度，改回由统一安全区驱动反而可能与写死 `+56` 的旧断言打架；又如 `useCanvasEditingFit`（`useSelectionComposerPan.ts:120`）的单元测试当前把「非 `opening` 忽略选中生成框」当正确行为钉死了。
- **靶子修正原则**：N-4 的样张由协调会话（Mac）先出、用户拍板，验收由独立线（Gemini）按设计卡 ★9 + `elementFromPoint` 可达性与真实全量目录/老用户数据跑真窗核验，不再由实现线自写自判。

### 5. 这一整块归谁（P0）

这一整块：窗口宽度驱动的外壳分区与窄窗形态切换、浮层与工作区安全区避让、跨页面板/浮窗布局存档。
归谁：`react-resizable-panels@^4.22.1`（分区与用户交互后持久化 `useDefaultLayout` / `onlySaveAfterUserInteractions`，文档 https://github.com/bvaughn/react-resizable-panels ） + `@floating-ui/react@0.27.20`（浮层边界 `flip` / `shift` / `size` 的 `availableWidth` & `availableHeight`，文档 https://floating-ui.com/docs/size ） + `react-rnd@10.5.3`（自由浮窗拖拽/缩放，唯一宿主 `src/ui/app-shell/shell/ShellAgentHost.tsx:180`） + Nomi 外壳形态与窄窗阈值唯一主人 `src/ui/app-shell/shell/agentFormStore.ts:124` & `src/ui/app-shell/shell/agentFormViewStore.ts:18`。
我们哪里绕开了它：①**外壳占用**：`@floating-ui/react` 只在 `src/design/overlayLayers.ts:223` 用了 `useDismiss`，浮层定位与尺寸边界在 `AnchoredPopover.tsx:150-167` 手写 `resolveAnchoredPopoverPlacement`、`NomiSelect.tsx:220` 在 `>8` 项时跳过 `size` 中间件、`groupToolbarPlacement.ts:69` 窄舞台直接 `return 0` 放弃 clamp、`toastRightOffset.ts:33-175` 手写 DOM 观察器、`ShellAgentHost.tsx:328-375` 挂回右下角胶囊却无任何安全区发布契约、`ShellRail.tsx:54` 硬编码过时的 `232px` 预留；②**窄窗形态**：`ShellAgentHost.tsx:180` 在窄窗把 `react-rnd` 硬当成唯一展开态（`384×500`），分镜页无法切为停靠抽屉或独占面，且 `BrowserAssetPopoverView`（`useResizableFloatingWindow.ts:198`）与 `PipViewport.tsx:56` 绕开 `react-rnd` 又手写了两套拖拽/缩放；③**布局存档**：`PreviewWorkspace.tsx:212-287` 只在剪辑内部用了 `react-resizable-panels` 的 `Group/Panel`，没用 `useDefaultLayout({ onlySaveAfterUserInteractions })`，右侧 `AssistantPane` 被排除在 `Group` 之外并手写 CSS Grid（`assistantDockColumns`）+ `useApplyGroupLayout` rAF 重试 + `AssistantPane.tsx:64-80` / `ShellRail.tsx:141-184` / `EditorSplit.tsx:46-137` 三份手写 `pointerCapture` 分隔条，布局状态也拆散在 `agentFormStore`、`editingPanelLayout`（项目文件）、`shellLayoutStore`、`dockCollapsePrefs` 与内存态 6 处。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 按现行拼补方式：给 `ShellAgentHost` 胶囊补 DOM 测量、各页面手动消费底部留白；逐个修 `groupToolbarPlacement`、`NomiSelect`、`useCanvasEditingFit`；在分镜页再加一个窄窗特例 | 需同步补 10+ 处散落文件；保留三套分栏手写实现、两套浮层边界实现与 6 份分散存档 | **会**。每次外壳增减悬浮控件（如 `#1773` 胶囊）、新弹窗/新工作区上线、或中英文案长度变化，下游仍会因缺统一占用契约与 Floating UI 边界而再压住控件 | 高（已是第 7 次修，违背 RW 停补原则） | 否 |
| 换一种做法 | 接入现成库能力 + 收口唯一外壳契约（分 2 层做，领域约束留自持）：<br>1. **外壳占用唯一主人**（`ShellFrame` / `ShellAgentHost`）：发布真实可点占用边界（CSS 安全区变量 `--nomi-shell-safe-bottom/right` + `workspaceBottomDocks` 合并），所有滚动宿主与底部 dock 统一让开胶囊/停靠栏；`toastRightOffset` 改读同一外壳占用源；清理 `ShellRail` 过时 `232` 注释与预留。<br>2. **浮层边界收进 `@floating-ui/react`**（`https://floating-ui.com/docs/size`）：`NomiSelect.tsx` 去掉 `>8` 项分支、全部启用 `size`（`availableWidth`/`availableHeight`）并绑定避开顶栏/底栏的工作区边界；`AnchoredPopover` / `CanvasGroupToolbar` / `useCanvasEditingFit` 补齐可用区边界与整块包围盒（删 `groupToolbarPlacement:69` 放弃 clamp 分支）。<br>3. **窄窗形态（N-4 #8）与 `react-rnd` 隔离**：窄窗允许按面声明展开形态（交用户拍板 B 底部半高停靠抽屉 / C 单面独占切换），只写内存 `agentFormViewStore` 不改宽窗存档；窄窗 `float` 坐标与宽窗隔离或按容器夹持不覆盖。<br>4. **分区与存档收口 `react-resizable-panels`**（`https://github.com/bvaughn/react-resizable-panels`）：保留**领域约束**（跨工作区统一的 `assistantWidth`、Agent `layout.read/write`、预设/撤销、机器级 `agentFormStore` 偏好），停止在 `PreviewWorkspace` 手写 `useApplyGroupLayout` 双轨同步，评估把 `AssistantPane` 与剪辑面板的拖宽/交互后落盘统一交回 `react-resizable-panels` 的 `onlySaveAfterUserInteractions` / `useDefaultLayout` 适配器（并核正 `seams.json` 前缀）。 | 中（需先出 N-4 高保真样张拍板再一次性实现；分栏库持久化迁移与老项目 `editingPanelLayout` 需明确「哪一步做、怎么兼容」） | **大幅收敛**。浮层溢出由 Floating UI `size` 统一兜底，胶囊/停靠占用由单一安全区契约广播，窄窗不再强迫全页面用固定 `Rnd` 浮窗，跨窗不污染宽窗存档已有结构测试守住 | 低–中（需在 `700×720` 中英双轨过全部 1–8 项真窗验收） | **推荐** |
| 删掉 | 最小可删单位：①删掉 `#1773` 在 `ShellAgentHost.tsx:328-375` 挂回内容区右下角的 `collapsedCapsule`（回到 11-22 拍板「全部收进顶栏 `ShellNomiEntry`」）；②删掉 `groupToolbarPlacement.ts:69` 的 `return 0` 放弃 clamp 分支；③删掉 `NomiSelect.tsx:220` 的 `showWhole` 特殊判断分支。老用户无数据损失（入口仍在顶栏） | ①直接消灭 N-4 #1、#3、#7(①②③) 五处遮挡；但**会推翻 `#1773`（12-04 刚合入）右下胶囊设计**，且**解决不了** #2a、#2b、#4、#5、#6、#8 | 胶囊遮挡会立刻消失；但浮层边界与窄窗分镜点开形态问题仍在 | 中（涉产品设计拍板回撤） | 第②③项小删可并入「换一种做法」；第①项**交用户/Mac 决定**，单独不可替代全题 |

### 7. 用户要权衡的核心

一句话：在窄窗（`700×720`）下，是**继续保留内容区右下角 Nomi 胶囊并建立外壳安全区 + 分镜专用展开形态（B 底部抽屉 / C 单面切换）**，还是**干脆把窄窗/收起入口彻底收回顶栏（删右下胶囊）**、再把浮层边界和分栏持久统一交回现成库？

---

## 附：交接处全图（窗口宽度 → 外壳形态 → 存档）

```text
[1. 谁在读窗口 / 容器宽度]
  ├── 唯一窗口宽断点: agentFormViewStore.ts:18 NARROW_TIER_WIDTH = 760 + 300 (1060)
  │     ├── 启动首读: agentFormViewStore.ts:29 initialWindowNarrow()
  │     ├── 运行监听: ShellAgentHost.tsx:253 window.matchMedia(NARROW_TIER_QUERY) → writeWindowNarrow()
  │     └── 结构门岗: narrowOneThreshold.structure.test.ts (禁新增窗口断点，留 5 处历史例外)
  ├── 顶栏/宿主 ResizeObserver:
  │     ├── ShellTopBar.tsx:82 useTopbarYield() + topbarYield.ts (TOPBAR_ROOMY_WIDTH=900, 4步让位)
  │     ├── ShellAgentHost.tsx:55 useAreaSize(layer) (量浮层宿主机能，但未发布占用矩形)
  │     ├── PreviewWorkspace.tsx:73 useGroupExtent() (量舞台面板和 & 纵列高)
  │     └── useCanvasBottomDockRects.ts:44 + workspaceBottomDocks.ts (仅扫 .workbench-generation 内部 dock 与 float)
  └── 直读 window.innerWidth/Height / 100vw:
        ├── workbenchStore.ts:372 / AssistantPane.tsx:67,76 → assistantWidthBounds.clampAssistantWidth()
        ├── toastRightOffset.ts:136 (有通知时监听 resize + ResizeObserver + MutationObserver)
        ├── ShellRail.tsx:54 drawerDisplayWidth() = calc(min(w, 100vw - 232px))
        └── 浮层/画布手写读法: AnchoredPopover:164, workspaceBottomDocks:145, InlineParameterBar, ClipNode,
            generationCanvasGeometry:21 (<700), useResizableFloatingWindow:70, Popover(director), OnboardingSpotlight

[2. 谁在定外壳形态与布局]
  ├── 顶栏/左栏骨架: ShellFrame.tsx (Mantine AppShell mode="static": 40px ShellTopBar + 60px ShellRail)
  │     └── 顶栏避让单源: windowChrome.ts (SHELL_TOPBAR_HEIGHT + gap)
  ├── Agent 形态状态机: agentFormStore.ts:152 derive() / shownForm(surface)
  │     ├── 宽窗 (>=1060): 读持久 prefs { placement, collapsed } → 'collapsed' | 'float' | 'dock'
  │     ├── 窄窗 (<1060):  读内存 narrowBySurface → 'collapsed' | 'float' (dock 禁用, #8 根源)
  │     └── 机器让位:      读内存 machineBySurface → 'collapsed' (NodePointerReturnDock) | 'open'
  ├── Agent 宿主投递: WorkbenchShell.tsx:234 → ShellAgentHost.tsx:319 (react-reverse-portal)
  │     ├── form==='dock'      → portal 进各工作区 dockTarget (4个工作区各自 CSS Grid: assistantDockColumns)
  │     ├── form==='float'     → <AgentFloat> (react-rnd, 默认 384×500, clampRect 夹进 layer)
  │     └── form==='collapsed' → portal 进 hidden div + 非分镜页渲染右下角胶囊 z-[60] (缺占用广播!)
  ├── 剪辑区内部布局: PreviewWorkspace.tsx (react-resizable-panels Group/Panel + 手写 resolveEditingStageFrame + useApplyGroupLayout)
  └── 浮层边界 (分裂点):
        ├── NomiSelect.tsx (Mantine Combobox; >8 项跳过 size, 缺顶/底栏边界)
        ├── AnchoredPopover.tsx (自写 resolveAnchoredPopoverPlacement; 仅用 @floating-ui/dom autoUpdate + overlayLayers useDismiss)
        └── CanvasGroupToolbar / groupToolbarPlacement.ts:69 (stageWidth 不够直接 return 0)

[3. 存档存什么（6 处分散）]
  ├── localStorage['nomi:shell-agent-form:v1'] (agentFormStore.ts, v2, 跟机器): bySurface[4] = { placement, collapsed, float }
  │     ⚠ 隐患: 窄窗拖/缩放 Rnd 会通过 setFloatRect 覆盖宽窗 float
  ├── localStorage['nomi:shell-layout:v1'] (shellLayoutStore.ts, v1, 跟机器): { railCollapsed, drawerWidth }
  ├── .nomi/project.json → editingPanelLayout (editingPanelLayoutSlice.ts, 跟项目):
  │     { sourceWidth, inspectorWidth, assistantWidth, timelineHeight, visibility:{source,inspector,assistant(冻结)}, preset }
  │     ⚠ 割裂: assistantWidth 跟项目走，Nomi 开合/摆法跟机器走
  ├── localStorage 3 键 (dockCollapsePrefs.ts, 跟机器): timelinePanel / timelineMiniPreview / canvasMinimap collapsed
  ├── 内存窗口寿命 (workbenchStoreLifetime.ts, 不落盘): timelinePanelHeight, timelineSnapEnabled, previewSourceTab, editingPanelKeep
  └── Director 局部 localStorage: nomi:director:split:* (EditorSplit.tsx), nomi:director:pip:v3 (PipViewport.tsx), timeline collapsed
```

### 特征测试清单（动结构前先锁住）

- **已有测试（结构与回归）**：
  - `src/ui/app-shell/shell/narrowOneThreshold.structure.test.ts`（守唯一 `1060` 断点不增新窗口断点）
  - `src/ui/app-shell/shell/agentFormShownVsStored.structure.test.ts`、`agentFormNarrowTier.test.ts`、`agentFormNarrowGestures.test.ts`、`agentFormStore.migrate.test.ts`、`agentFormViewStore.test.ts`
  - `src/ui/app-shell/shell/ShellAgentHost.openWritesNothing.test.tsx`、`ShellAgentHost.formProbe.test.tsx`、`ShellNomiEntry.wiring.test.tsx`
  - `src/workbench/preview/assistantWidthWriteback.test.ts`、`agentDockPersistence.test.ts`、`panelLayout.test.ts`、`editingPanelKeep.test.ts`
  - `src/ui/app-shell/toastRightOffset.test.tsx`、`windowChrome.test.ts`
  - `tests/ux/window-narrow-shell.walk.mjs`、`tests/ux/window-narrow-pages.walk.mjs`、`tests/ux/agent-panel-form.walk.mjs`
- **尚未锁住（动 N-4 结构前须补红测试）**：
  1. 外壳占用契约：在 `700×720` 下列表详情底部、迷你画面窗、预览时间轴、创作文稿底部与 `[data-shell-agent-collapsed-capsule]` 零相交且 `elementFromPoint` 命中自身；
  2. `NomiSelect` 全量目录（`>8` 项）在 `700×720` 不顶出 `ShellTopBar` / 工作区边界；
  3. `CanvasGroupToolbar` 在 `stageWidth < toolbarWidth + 2*gap` 时不越出左右窗边；
  4. `useCanvasEditingFit` 手动点击「适应视图」把选中节点的下挂生成框纳入包围盒；
  5. 窄窗拖动/缩放 `Rnd` 浮窗不覆盖宽窗 `float` 存档（或隔离窄窗坐标）。

---
