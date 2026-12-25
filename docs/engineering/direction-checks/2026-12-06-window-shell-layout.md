# 方向检查：窗口宽度 → 外壳形态 → 存档（N-4 类根因复盘与交接处全图）

> 对应派工：`#1586#issuecomment-7450474226` §1.4 与 `#7450873866` §二（基于 `origin/main` 基线 `37c834ec8`、`#7440108866` / `4c9eaec27` 的 `700×720` 实测、以及本分支 HEAD 代码核对；纯只读分析与交接处登记，不改产品代码）。

## 第一部分：方向检查（`docs/engineering/direction-check-template.md`）

**这一处的全图在哪**：见下文「附：创作者窄窗路径与交接处全图（窗口宽度 → 外壳形态 → 存档）」及 `docs/engineering/seams.json`（`id: "window-shell-layout"`）更新条目。

### 0. 一句话根因

「窗口宽度 → 外壳形态 → 存档」把**布局分区/存档、浮层视口边界、浮窗定位、画布视口与底栏让位**拆散在十几个自写计算和 6 份分散存储里，而 `#1773` 重新挂回内容区右下角收起胶囊时没有建立外壳占用契约、窄窗展开默认只映射到 `384×500` 起步的 `Rnd` 浮窗，导致每次改外观或收窄窗口（`700×720`）就会在各工作区、下拉框、节点生成框与画布工具条上成批冒出遮挡、出界与漏算。

### 1. 归类表：bug → 直接原因 → 类

> 注：在 **`origin/main` 基线 `37c834ec8`** 的 `seams.json` 中，`window-shell-layout` 标为 `"checked": false` 且把整个 `src/ui/app-shell/` 设为前缀，因此误命中了近 14 天内无关的 `UpdateDialog` / `ShellTopBar` / 审批重放等提交，同时漏掉了 `src/design/NomiSelect`、`groupToolbarPlacement`、`canvasVisibleArea` 等真实同源热点；**本分支 HEAD** 已把 `seams.json` 核正为 `"checked": true` 并收敛前缀。下表保留基线期历史提交对照，并把提交时行号与 HEAD 行号分开标注（其中 `881580bf7`、`e420684f8` 均已合入 HEAD、按修复后 HEAD 状态核对）。

| 提交 / bug | 直接原因（出处：提交时 vs HEAD） | 类 |
|---|---|---|
| `881580bf7`（12-05，HEAD 已修）NomiEntryButton 把 `capsuleText` 漏进原生 DOM 属性，3 个 N-1 走查与 `#1773` 漂移 | `#1773`（`0b4901265`）把收起胶囊挂回 `ShellAgentHost.tsx:328–375`；HEAD 中 `ShellNomiEntry.tsx:26` 已解构剥离 `capsuleText: _capsuleText` | **A — 外壳形态切分后缺单源契约 / 入口与宿主状态同步漂移** |
| `e420684f8`（12-05，HEAD 已修）`#1779` `UpdateDialog` 矮视口溢出 + `DesignModal` `withinPortal={false}` 顶出舞台 | HEAD 中 `UpdateDialog.tsx:251` 已开 `innerScroll`，`overlays.tsx:130–137` 已限制 `--modal-content-max-height` | **B — 弹层/浮层视口边界**（基线 `37c834ec8` 因 `src/ui/app-shell/` 过宽前缀误命中） |
| `bf8b79212`（11-28）开合移交舞台：开着时顶栏入口退成开关、全屏只留 1 颗活小人 | 提交时 `bf8b79212:ShellNomiEntry.tsx:68–69` 新增 `toggle` 态（HEAD 移至 `ShellNomiEntry.tsx:48–52` 渲染 `IconLayoutSidebarRightCollapse` / `Expand`），跨形态移交此前缺统一规范 | **A — 外壳形态呈现（顶栏入口与面板宿主协同）** |
| `c32293c43`（11-28）全局右上 Toast 压住停靠态 Agent 顶栏 | Toast 拿不到外壳停靠占用宽度，只能在 `toastRightOffset.ts:33–175` 自挂 `MutationObserver` + `ResizeObserver` + `window.innerWidth` 反算 `--nomi-agent-dock-inset` | **A — 外壳占用无统一发布源，下游各自 DOM 探针补丁** |
| `643fc2db9`（11-27）Agent 交接防重放与按可见视口算 500ms | 主体在 `electron/agentLane/` 与 `productionRun/`；提交时仅在 `643fc2db9:ShellAgentHost.tsx:262` 新增 `collapsed: form === 'collapsed'`（HEAD 移至 `ShellAgentHost.tsx:308`；而 HEAD `ShellAgentHost.tsx:249` 是 `agentRecallNonce` 叫回逻辑）与 `agentPanelHeaderSlot.ts` | **无关 — Agent 审批/交接运行时**（基线 `src/ui/app-shell/` 过宽前缀误命中） |
| `5e4d5db14`（11-24）预览首段比例与导出 MP4 提示 | 主体在 `previewExport*` / `timeline/`；提交时顺手改了 `PanelRail.tsx:13` 与 `5e4d5db14:ShellTopBar.tsx:420` 导出按钮提示（HEAD 位于 `ShellTopBar.tsx:429–449`） | **无关 — 预览比例与导出文案**（基线 `src/ui/app-shell/` 前缀误命中） |
| **N-4 第 1–8 项（`#7440108866` / `4c9eaec27` `700×720` 实测）** | ① `#1773` 胶囊 `z-[60]`（非生成页 `ShellAgentHost.tsx:377`，生成页 portal 进 `GenerationWorkspace.tsx:154`）无安全区，压住列表详情/迷你预览/预览时间轴/创作文稿/画布生成框（#1,#3,#7）；② `NomiSelect.tsx:220–226,375` `>8` 项跳过 `size` 且缺顶栏边界（#4）；③ `groupToolbarPlacement.ts:69` 窄舞台直接 `return 0` 放弃 clamp 且无折行/折叠兜底（#2a）；④ `NODE_COMPOSER_WIDTH=600`（`nodeSizing.ts:92`）无宿主上限（#2b）；⑤ 第 2 节点落在 `x=692` 屏外，仅出现蓝色提示胶囊（`canvasArrivalModel.ts:10`，`4c9eaec27` 只测「提示出现」未测「点击到达」）（#5）；⑥ `useSelectionComposerPan.ts:120` 非 `opening` 清空 `selectedNodeIds` 忽略下挂生成框（#6）；⑦ 窄窗分镜点开默认映射到 `384×500` 起步 `Rnd` 浮窗盖住分镜行（#8） | **A（外壳占用与窄窗形态）+ B（浮层边界绕开成熟库）** |
| **并入 N-4 的 4 项（`#7450873866` §二）** | ① `Q-canvas-fit-label`：`useSelectionComposerPan.ts:115–118` 未计节点框外 `NodeLabelRow.tsx:14–23`（`bottom-[calc(100%+6px)]` + `h-7`，`selectionComposerViewport.ts:15` `initialAbove.label=34`）；② `Q-canvas-2` #2：`canvasVisibleArea.ts:105,111` `visibleInsertionPoint` 只钳 `y` 未按 `NODE_COMPOSER_WIDTH/2=300` 水平钳 `x`；③ `UX-A5`：`InlineParameterBar.tsx:427–432` `Escape` 只绑 `panelOpen` 未绑 `advancedOpen`（`:244`），且 `:262–268` 只调 `revealInScrollParent` 不轻推画布视口；④ `UX-B2`：`CanvasToolbar.tsx:243–284` 保留 7 颗但 `:262` 无条件 `<span className="hidden">` 未在 `>=1280px` 协同 `CanvasNavigationStack.tsx:21` 露短标 | **A/B — 同属画布视口、浮层可撤回与底栏占用单源** |

### 2. 为什么这一类会一直出现

追到结构与表示层，根本原因有四条：

1. **「外壳占用」只有碎片化局部规则，没有统一发布—消费契约**：
   - 顶栏有单一主人 `shellGeometry.ts:6`（`SHELL_TOPBAR_HEIGHT = 44`，由 `windowChrome.ts:14` 导入；注：`ShellFrame.tsx:1` 与 `windowChrome.ts:2` 注释仍写旧 `40px`）；
   - 右侧停靠栏靠 `toastRightOffset.ts:33–175` 用 `MutationObserver` + `ResizeObserver` 现爬 DOM；
   - 生成页画布底栏有 `workspaceBottomDocks.ts:76–106`（`useCanvasBottomDockRects.ts:93` 仅调 `collectBottomDockRects` 收集 `[data-canvas-bottom-dock]`，而 `workspaceBottomDocks.ts:100` `collectCanvasOverlayRects` 再并入 `[data-agent-float]`）；
   - **但** `#1773` 把收起胶囊（`[data-shell-agent-collapsed-capsule]`）挂回 `ShellAgentHost.tsx:328–375` 后（非生成页住在 `ShellAgentHost.tsx:377` `z-[60]`，生成页经 `ShellAgentHost.tsx:394` portal 进 `GenerationWorkspace.tsx:154` `data-generation-agent-layer` `z-[60]`），胶囊既不带 `data-canvas-bottom-dock`，也不发布任何安全区 CSS 变量或矩形；同时 `ShellRail.tsx:50–54` 里还留着过时的 `DRAWER_VIEWPORT_RESERVE = 232`（硬算旧 `132px` 胶囊）。结果是各工作区（列表详情、列表视图、创作编辑器、预览时间轴、迷你预览、画布底栏）各自盲画，胶囊一回归或中英文宽度一变就同时压死多处可点控件。
2. **窄窗形态表达残缺（只有 `collapsed | float` 二元切换），且 `Rnd` 矩形跨宽窄共用**：
   - `agentFormStore.ts:147–156` 在 `windowNarrow`（`< 1060`）下把 `dock` 一律折算为 `collapsed`，点开只能变成 `float`（`react-rnd`，默认尺寸 `FLOAT_DEFAULT = 384×500` at `agentFormStore.ts:59`，最小 `FLOAT_MIN = 320×360` at `:58`）。
   - 这在画布页勉强可拖开，但在**分镜表格全宽行**（`700×720`）里，半屏浮窗必然盖住分镜卡操作区（N-4 #8）。同时 `ShellAgentHost.tsx:158–191` 从 `bySurface[surface].float`（`:158`）读取、经 `clampRect`（`:162`）渲染后，由 `onDragStop`/`onResizeStop`（`:189–192`）调 `setFloatRect` 写回同一份 `bySurface[surface].float`，导致窄窗里夹持/拖动过的坐标直接覆写宽窗浮窗位置。
3. **布局分区与存档分裂在 6 处，装了 `react-resizable-panels` 却只用一半**：
   - `PreviewWorkspace.tsx:212–287` 内部 4 块用了 `react-resizable-panels`（`Group`/`Panel`/`Separator`），且 `onStageLayoutChanged` / `onColumnLayoutChanged`（`PreviewWorkspace.tsx:179–196`）**已经通过 `if (!meta.isUserInteraction) return` 过滤回写**，但**没把右侧 `AssistantPane` 放进同一组**，也**没用库自带的 `useDefaultLayout` 持久化**，而是外包一层 CSS Grid（`assistantDockColumns`）+ 手写 `useGroupExtent`（`:73`）+ `useApplyGroupLayout`（`:94–116`，1 次同步 `handle.setLayout` + 最多 2 帧 rAF 重试，`APPLY_ATTEMPTS = 3` at `:48`）+ `resolveEditingStageFrame` + `editingPanelDragIntent`。
   - 存档仍割裂成 6 份：`agentFormStore`（`localStorage['nomi:shell-agent-form:v1']`，跟机器走）管 Agent 开合/摆法/浮窗矩形；`editingPanelLayout`（`.nomi/project.json`，跟项目走）管剪辑 4 栏宽 + 全工作区共用的 `assistantWidth`（`visibility.assistant` 字段被迫钉死只读不写）；`shellLayoutStore`（`localStorage['nomi:shell-layout:v1']`）管左栏和抽屉宽；`dockCollapsePrefs.ts` 管 3 个本地 `localStorage` 折叠键；`workbenchStoreLifetime.ts` 内存窗口寿命（`:46,49,50`：`timelinePanelHeight`、`timelineSnapEnabled`、`previewSourceTab`）与项目寿命内存态（`:91,131`：`editingPanelKeep: 'project'`）；`Director` 的 `EditorSplit.tsx` / `PipViewport.tsx` 又各自直写 `localStorage`。
4. **浮层边界与底栏让位长期绕开 `@floating-ui/react` 与统一舞台安全区**：
   - 仓内已装 `@floating-ui/react@0.27.20`，但只在 `overlayLayers.ts:233,253,273` 用了 `useFloating`、`useDismiss`（`escapeKey: false`）、`useInteractions` 做点外关闭。
   - `NomiSelect.tsx:375` 虽在两条分支都启用了 `flip: true, shift: true`，但在 `visibleOptions.length > 8`（`NOMI_SELECT_WHOLE_ROWS`）时主动省略 `size` 中间件（`NomiSelect.tsx:220–226`），且未绑定避开顶栏（`44px`）/底栏的工作区边界；`AnchoredPopover.tsx:150–167` 手写 `resolveAnchoredPopoverPlacement`；`CanvasGroupToolbar`（`groupToolbarPlacement.ts:69`）在 `stageWidth < toolbarWidth + 2*gap` 时直接 `return 0`，既不移也不压缩自身宽度；`InlineParameterBar.tsx:427–432` 只为 `panelOpen` 绑了 `Escape`、漏了 `advancedOpen`；`visibleInsertionPoint`（`canvasVisibleArea.ts:105,111`）只钳 `y` 未按 `600px` 底栏半宽钳 `x`。

#### 三条体验铁律对照

| 铁律 | 本案回答 | 最小证据（严格区分已实测 / 未验证 / 不适用） |
|---|---|---|
| **⑩ 说的=摆的** | **不适用**（本案属窗口外壳、浮层视口边界、画布落点/适应与工具条排版，非模型参数抽取映射）。 | — |
| **⑪ 能选到** | **部分相关（已实测 N-4 #4；全入口目录覆盖未验证）**：**已实测**在 `700×720` 窄窗分镜页打开真实 APIMart 全量模型下拉（29 项 `>8`）时，因 `NomiSelect.tsx:220–226,375` 跳过 `size` 且缺顶栏边界，下拉高 `423px` 被顶出分镜工作区并盖住 `44px` 顶栏（`top: 29 < 44`）。**未验证**：其余入口（Agent / 画布 / 批量）的目录覆盖是否完全自动生成，`4c9eaec27` 截图未测该项。 | 已实测：`4c9eaec27` `04b-storyboard-model-fullcatalog.{zh-CN,en}.png` + `NomiSelect.tsx:220–226,375`；其余入口目录覆盖：**未验证** |
| **⑫ 点了=以为的** | **核心命中（逐目标对照预期 vs 实测命中与截图）**：<br>① **列表详情底部高级设置 / 生成钮**（#1）：预期点中按钮，**实测** `elementFromPoint` 命中右下胶囊（`hitIsCapsule: true`，点高级设置误弹 Nomi 浮窗），见 `01` / `01b`；<br>② **时间轴迷你预览展开小签**（#7①）：预期展开小窗，**实测** `elementFromPoint` 命中胶囊（`hitIsCapsule: true`，重叠 `82×26` zh / `104×26` en），见 `08`；<br>③ **创作长文稿末段**（#7③）：预期末行可点编辑，**实测** 紧贴胶囊 `[515,630,672,692]` 且 `hitIsCapsule: true`，见 `10`；<br>④ **预览时间轴右端**（#7②）：预期右侧轨道与添加行可操作，**实测**胶囊压在视频轨/文字轨与右端拖拽区上（`timeline-secondary-add` 独立点击 `未验证`），见 `09`；<br>⑤ **编组工具条**（#2a）：预期各按钮在窗内可点，**实测** zh `[27..725]`、en `[-50..802]` 越窗裁切，见 `02a`；<br>⑥ **节点与生成框底栏堆栈**（#2b, #3）：预期不互相压盖，**实测** `composer` 与 `addBar`/`zoomBar`/胶囊四层相交，见 `02b`、`03`；<br>⑦ **新节点在屏外边缘提示**（#5）：预期点提示胶囊移入新节点（`canvasArrivalModel.ts:10`），**已实测**「提示出现」（蓝底胶囊出现、`storeNodeCount=2`、`domNodeCount=1`、`composer=null`），**未验证**「点击提示后新节点与生成框是否无遮挡到达」，见 `05`；<br>⑧ **适应视图**（#6）：预期看全节点及下挂生成框，**实测**放大至 `166%`，生成框 `[76,666,676,880]` 掉出 `720px` 下沿，见 `06`；<br>⑨ **窄窗分镜打开 Nomi**（#8）：预期对照修改分镜，**实测** `384×500` 浮窗盖死分镜右侧参数与按钮，见 `07`。 | `#7440108866` / `4c9eaec27` 的 `01`–`10` 中英截图（`hitIsCapsule` 与几何以单条标注为准，未测点击的已标**未验证**） |

### 3. 不改结构的话，接下来会冒出什么（可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 1. **（推演/预测）新浮层/新工作区及英文文案调整将继续与胶囊或顶栏打架**：目前 **已实测** #1（列表详情按钮 `hitIsCapsule: true`）、#7①（迷你预览 `hitIsCapsule: true`）、#7③（创作末段 `hitIsCapsule: true`）三处直接命中胶囊，以及 #7②（预览时间轴右端被胶囊压盖，`timeline-secondary-add` 独立命中**未验证**）；只要继续按页手改 `scrollTop` 偏移或写死常数，下一个底部按钮或胶囊换长文案时必然再撞 | 在 `700×720` 中英双轨分别打开「列表详情底部」「生成页展开时间轴+迷你预览」「预览工作区时间轴右端（含 `timeline-secondary-add`）」「创作长文稿末段」，逐一测 `elementFromPoint` 是否命中 `[data-shell-agent-collapsed-capsule]` |
| 2. **在 `700×720` 拖拽/缩放一次 `AgentFloat`，再拉回宽窗切浮窗时，宽窗浮窗会保留窄窗里被夹持/移动过的矩形**：因为 `ShellAgentHost.tsx:158–191` 读写同一份 `bySurface[surface].float`，现存单测未覆盖 `float` 坐标隔离 | 在 `700×720` 点开 Agent（`float`）拖动 10px 触发 `onDragStop`，读 `localStorage['nomi:shell-agent-form:v1']`，再拉宽到 `1440×900` 切到 `float`，核对尺寸/位置是否已被窄窗坐标覆盖 |
| 3. **只要 `seams.json` 仍保留基线 `37c834ec8` 的宽泛前缀且缺 N-4 / 画布 / 浮层前缀，误报与漏检就会持续**：在基线 `37c834ec8` 上改 `UpdateDialog.tsx` 会误报命中，改 `NomiSelect.tsx` 却漏检；即使按 HEAD 收敛后，仍须在文档与 `seams.json` 明确为何刻意排除 `src/workbench/workbenchStore.ts:372` | 运行 `node scripts/check-dispatch-brief.mjs` 对照仅含 `src/ui/app-shell/UpdateDialog.tsx`（HEAD 不再误中）vs `src/design/NomiSelect.tsx` / `src/workbench/generationCanvas/store/canvasVisibleArea.ts`（HEAD 应命中 `window-shell-layout`） |

### 4. 靶子独立性检查

- **现状走查分工**：`window-narrow-shell.walk.mjs`、`window-narrow-pages.walk.mjs`、以及 N-4 第一步的 `700×720` 改前证据（`#7440108866` / `4c9eaec27`）已覆盖部分真窗几何与 `elementFromPoint` 命中，但**历史走查覆盖面局部且按旧前提写成**：例如 `NomiSelect` 此前只在少模型时过关，遇到 29 项全量目录才暴露 `>8` 跳过 `size` 的缺陷；`window-narrow-shell.walk.mjs` 曾按纯顶栏入口断言，直到 `#1773` 加回胶囊才在 `881580bf7` 追平；`composer-b3-real.walk.mjs:479` 用 `node.scrollTop += r.bottom - c.bottom + 56`（**滚动偏移量**，非布局 padding）特意把高级设置钮停在距下沿 `+56px` 以上以避让旧 `44px` 小球。
- **「修对了反掉分」先例（实证 vs 推演区分）**：
  - **已查证的现行锁死先例**：① `useSelectionComposerPan.test.ts:113–147` 明确断言 `expect(manual.y).toBeGreaterThan(opening.y)`，把「手动 `fitView` 时 `useSelectionComposerPan.ts:120` 清空 `selectedNodeIds`、不计生成框与外挂标签」当成预期行为钉死——修好 N-4 #6 与 `Q-canvas-fit-label` 时该旧断言必先红；② `composer-b3-real.walk.mjs:479` 假设滚动到底往上 `+56` 即可避开右下入口，但 `#1773` 新胶囊高 `62px` 且含底距后该滚动停位不再保底。
  - **推演/预测**：若后续改造改为全由统一外壳安全区驱动尾部留白而走查仍保留硬编码滚动偏移假设，需同步把走查判据改成验证统一安全区与真实可达性，否则可能出现局部数字断言冲突。
- **靶子修正原则**：N-4 的样张由协调会话（Mac）出高保真稿并交用户拍板，验收由独立线（Gemini）按设计卡 ★9 + `elementFromPoint` 可达性（含中英双轨）与真实全量目录 / 老用户数据跑真窗核验，不再由实现线自写自判。

### 5. 这一整块归谁（P0）

这一整块：窗口宽度驱动的外壳分区与窄窗形态切换、外壳安全区与底栏避让、浮层视口边界与键盘可撤回、画布自适应与新节点落点视口约束、跨页面板/浮窗布局存档。
归谁：`react-resizable-panels@^4.22.1`（分区与交互回调 `meta.isUserInteraction` / `useDefaultLayout`，文档 https://github.com/bvaughn/react-resizable-panels ） + `@floating-ui/react@0.27.20`（浮层点外关闭 `useFloating`/`useDismiss`/`useInteractions` 与边界 `flip`/`shift`/`size`，文档 https://floating-ui.com/docs/size ） + `react-rnd@10.5.3`（自由浮窗拖拽/缩放，唯一宿主 `src/ui/app-shell/shell/ShellAgentHost.tsx:180`） + Nomi 外壳形态与窄窗阈值唯一主人 `src/ui/app-shell/shell/agentFormStore.ts:124` & `src/ui/app-shell/shell/agentFormViewStore.ts:18` + 画布自适应/落点/底栏主人 `src/workbench/generationCanvas/model/canvasFitBounds.ts:39`、`src/workbench/generationCanvas/reactFlow/useSelectionComposerPan.ts:91`、`src/workbench/generationCanvas/store/canvasVisibleArea.ts:96`、`src/workbench/generation/workspaceBottomDocks.ts:100`、`src/workbench/generationCanvas/components/CanvasToolbar.tsx:203`、`src/workbench/generationCanvas/components/CanvasNavigationStack.tsx:62`。
我们哪里绕开了它：① **外壳占用**：`ShellAgentHost.tsx:328–375` 挂回右下角胶囊（非生成页住在 `ShellAgentHost.tsx:377` `z-[60]`，生成页 portal 进 `GenerationWorkspace.tsx:154` `z-[60]`）却未进 `workspaceBottomDocks.ts` 也未发布安全区；`toastRightOffset.ts:33–175` 自写 DOM 观察器；`ShellRail.tsx:54` 留着过时 `232px` 预留；② **浮层与工具条边界**：`@floating-ui/react` 在 `overlayLayers.ts:233,253,273` 用了 `useFloating`/`useDismiss`/`useInteractions`，但 `NomiSelect.tsx:220–226,375` 虽双分支都开了 `flip`/`shift` 却在 `>8` 项时省略 `size` 且缺顶栏（`44px`）/底栏边界；`AnchoredPopover.tsx:150–167` 手写定位且兜底读 `window.innerWidth/Height`；`groupToolbarPlacement.ts:69` 窄舞台直接 `return 0` 且缺工具条折行/折叠/滚动约束；`InlineParameterBar.tsx:427–432` 的 `Escape` 漏了 `advancedOpen`（`:244`）且展开越界时不轻推画布；③ **窄窗形态与坐标**：`ShellAgentHost.tsx:180` 在窄窗默认以 `FLOAT_DEFAULT = 384×500` 起步（`agentFormStore.ts:59`），`ShellAgentHost.tsx:158–191` 读写同一份 `bySurface[surface].float`，分镜页无非遮挡展开形态；`BrowserAssetPopoverView`（`useResizableFloatingWindow.ts:198`）与 `PipViewport.tsx:56` 另写了两套拖拽/缩放；④ **画布自适应、落点与底栏**：`useSelectionComposerPan.ts:115–124` 未纳入 `NodeLabelRow.tsx:14–23`（`bottom-[calc(100%+6px)]` + `h-7`）且非 `opening` 清空 `selectedNodeIds`；`canvasVisibleArea.ts:105,111` 未按 `NODE_COMPOSER_WIDTH/2=300` 水平钳 `x`；`CanvasToolbar.tsx:262` 无条件隐藏短标而未与 `CanvasNavigationStack.tsx:21` 在 `>=1280px` 协同；⑤ **布局存档**：`PreviewWorkspace.tsx:179–196` 虽已用 `meta.isUserInteraction` 护住写回且 `useApplyGroupLayout`（`:94–116`）做 1 次同步 + 最多 2 帧 rAF 重试，但仍将 `AssistantPane` 排除在 `Group` 之外并保留多份分隔条手写监听（`AssistantPane.tsx:64–80` / `ShellRail.tsx:141–184` / `EditorSplit.tsx:46–137`）与 6 处分散状态。

> **自写登记条目说明（`timeline-track-controls`，`docs/engineering/self-written.json`，`status: under-review`，`reviewBy: 2027-01-19`）**：`src/workbench/timeline/TimelineMiniPreview.tsx` 登记在 `timeline-track-controls` 下。它现在还换不了现成的时间轴/停靠窗组件，因为其按帧同步的视频/图片转场预览、播放自愈状态与项目素材读面都直接绑定 Nomi 的时间轴 store 领域模型；本轮（`#169`）已将其右下角定位彻底收口到 `workspaceBottomDocks.ts` 的单源安全区契约（`--nomi-shell-safe-bottom` + `--nomi-peer-dock-bottom`），不再手写像素偏移，同时排除 `[inert]` / `visibility: hidden` 画布停靠件并避让窄屏抬升的 `CanvasToolbar`。计划复查日：**`2027-01-19`**（随 `timeline-ts` / `react-resizable-panels` 评估一并复审是否可拆分替换）。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 按现行拼补方式：给 `ShellAgentHost` 胶囊补 DOM 测量、各页加滚动常数；逐个补 `groupToolbarPlacement`、`NomiSelect`、`useCanvasEditingFit`、4 个并入项与分镜特例 | 需同步补 12+ 处散落文件；保留三套分隔条实现、多套浮层边界与 6 份分散存档 | **会**。每次外壳增减悬浮控件、新工作区上线或英文变宽，下游仍会因缺统一占用契约与 Floating UI 边界再撞 | 高（违背 RW 停补原则） | 否 |
| 换一种做法 | 收口唯一外壳契约 + 接入现成库能力 + 4 个并入项同核收口：<br>1. **外壳占用唯一主人**（`WorkbenchShell` / `ShellAgentHost`）：从真实挂载胶囊/浮窗测量安全区并统一发布（CSS 变量 `--nomi-shell-safe-bottom/right` + `workspaceBottomDocks` 合并），`toastRightOffset` 消费同一源，清掉 `ShellRail` 过时 `232` 注释。<br>2. **浮层与工具条边界收进 `@floating-ui/react` 与宿主约束**（`https://floating-ui.com/docs/size`）：`NomiSelect.tsx` 去掉 `>8` 项省略 `size` 的分支、全行数启用 `size` 并绑定避开 `44px` 顶栏与底栏的工作区边界；`AnchoredPopover` 补齐可用区边界；`CanvasGroupToolbar` 先由宿主给 `max-inline-size`（超出时组名截断 + 按钮 `flex-wrap` / 收进 `⋯` 菜单 / 横滚兜底），再配合 `groupToolbarPlacement.ts` clamp 进舞台（禁止纯移中而两端仍出窗）；`InlineParameterBar` 补 `advancedOpen` `Escape` 收起与画布越界轻推（`UX-A5`）。<br>3. **画布适应、落点与底栏协同**：`useSelectionComposerPan` / `canvasFitBounds` 纳入 `NodeLabelRow` 高度（`Q-canvas-fit-label`）与当前已选显示节点的下挂生成框足迹（#6）；`visibleInsertionPoint` 按 `300px` 半宽夹紧 `x`（`Q-canvas-2` #2）；`CanvasToolbar` 与 `CanvasNavigationStack` 按样张拍板决定 `>=1280px` 露短标与防撞布局（`UX-B2`）。<br>4. **窄窗形态（N-4 #8）与 `Rnd` 坐标隔离**：窄窗允许分镜面声明底部半高抽屉 / 单面切换（待样张拍板），且窄窗 `float` 坐标与宽窗隔离或只写内存 `agentFormViewStore` 不写回宽窗 `bySurface[surface].float`（补全结构测试锁住坐标隔离）。<br>5. **分区与存档收口 `react-resizable-panels`**：保留跨工作区 `assistantWidth`、Agent `layout.read/write` 与机器级 `agentFormStore` 领域约束，逐步将 `AssistantPane` 与剪辑分栏接入同一 `Group` / 持久化适配器（并保持 `seams.json` 核正与 `workbenchStore.ts:372` 明确排除理由）。 | 中（需先由 Mac 出 N-4 / `UX-B2` 高保真样张拍板再一次实现；`PreviewWorkspace` 持久化迁移须兼容老项目 `editingPanelLayout`） | **大幅收敛**。浮层溢出由 Floating UI `size` 兜底，工具条先窄后移不越界，胶囊占用由单源安全区广播，宽窄浮窗坐标与开合由结构测试双重隔离，画布适配/落点/高级设置全收进现有画布视口主人 | 低–中（须在 `700×720` 与 `>=1280px` 中英双轨全量真窗验收） | **推荐** |
| 删掉 | 最小可删单位：① 删掉 `#1773` 在 `ShellAgentHost.tsx:328–375` 挂回内容区右下角的 `collapsedCapsule`（回到「全部收进顶栏 `ShellNomiEntry`」）；② 删掉 `groupToolbarPlacement.ts:69` 的 `stageWidth < toolbarWidth + 2*gap` 早退分支；③ 删掉 `NomiSelect.tsx:220` 的 `showWhole` 跳过 `size` 分支。老用户无数据损失（入口仍在顶栏） | ① 立刻消灭胶囊导致的 #1、#3、#7(①②③) 五处遮挡，但会**推翻 `#1773` 右下胶囊拍板**，且**解决不了** #2a（超宽仍需折行/折叠）、#2b、#4、#5、#6、#8 及 4 个并入项 | 胶囊遮挡消失；但浮层、画布适配/落点、高级设置 `Esc` 与窄窗分镜形态仍在 | 中（涉产品拍板回撤） | 第②③项小删并入「换一种做法」；第①项**交用户/Mac 决定**，不可单替代全题 |

### 7. 用户要权衡的核心

一句话：在窄窗（`700×720`）与画布协同改造上，是**继续保留内容区右下角 Nomi 胶囊并建立统一外壳安全区 + 分镜专用展开形态 + `UX-B2` 宽窗短标样张拍板**，还是**把窄窗/收起入口彻底收回顶栏（删右下胶囊）**、再统一收口浮层边界、画布视口与分栏持久化？

**结论（用户 2026-12-16「保留按推荐走」）**：保留右下入口（简化为 36px 形象小方），不收回顶栏；盖住底部控件那一类由外壳安全区根治，另立待办，不在 L-nomi-corner-entry-a 这条线做。

---

## 附：创作者窄窗路径与交接处全图（窗口宽度 → 外壳形态 → 存档）

### A. 创作者窄窗路径（`D-1116-creator-journey-map` · `700×720`）

1. **进入（Enter）**：窗口宽度为 `700×720`（`< NARROW_TIER_WIDTH = 1060`）。`ShellAgentHost.tsx:255–257` 的 `matchMedia(NARROW_TIER_QUERY)` 触发 `setAgentWindowNarrow(true)` → `agentFormStore.ts:180` → `writeWindowNarrow`（`agentFormViewStore.ts:56`）。`WorkbenchShell.tsx:234` 读 `useShownForm(agentSurface)`，停靠态自动收起成 `'collapsed'`；非生成工作区（项目库/创作/分镜/预览/设置等）右下角在 `ShellAgentHost.tsx:377` (`z-[60]`) 直接挂载 `[data-shell-agent-collapsed-capsule]`，而**生成页工作区（含画布态与同壳内的列表视图 `GenerationListView` / `data-shortcut-surface="generation-list"`，`GenerationWorkspace.tsx:144–154`、`WorkbenchShell.tsx:223,359`）**则通过 `ShellAgentHost.tsx:394` portal 进 `GenerationWorkspace.tsx:154` (`z-[60]`)。
2. **点击（Click）**：
   - 在**生成页列表视图 / 迷你预览 / 创作末段**点击底部控件（高级设置、生成钮、迷你预览展开、末段编辑，分别对应 `01` / `01b`、`08`、`10`）：`elementFromPoint` 实测命中右下角胶囊（`hitIsCapsule: true`）并误触发 `openAgent(surface)`；在**预览时间轴右端**（`09`）可见胶囊压盖视频轨/文字轨与拖拽区，而 `timeline-secondary-add` 按钮单独点击是否命中胶囊同第 53 行标注为**未验证**；
   - 在**分镜全宽表**点顶栏 Nomi 入口（`ShellNomiEntry`）打开 Agent：由 `'collapsed'` 切为 `'float'`（默认 `384×500` `Rnd` 浮窗）；
   - 在**分镜模型下拉**点击 29 项全量目录触发器；或在**画布**点击「新建节点」「编组」「适应视图」「高级设置」或边缘提示胶囊「新节点在右侧 →」。
3. **观察（Observe）**：
   - 胶囊遮挡多工作区底部控件；分镜点开浮窗盖住右侧镜头参数与按钮；
   - 分镜 29 项模型下拉因跳过 `size` 顶上 `44px` 顶栏；
   - 画布第 2 节点落在 `x=692` 屏外（`05-new-node-offscreen` 蓝底提示胶囊出现，`storeNodeCount=2` / `domNodeCount=1` / `composer=null`；点击胶囊是否无遮挡到达**未验证**）；组工具条超宽裁切；适应视图放大至 `166%` 把下挂生成框顶出底边外且忽略框外 `NodeLabelRow`；高级设置按 `Esc` 不收起、展开不被画布避让；
   - 若在 `700×720` 拖动或缩放一次浮窗，`ShellAgentHost.tsx:189–192` 会把夹持后的矩形写回同一 `bySurface[surface].float`。
4. **拉宽 / 恢复（Widen / Restore）**：把窗口拉宽到 `>= 1060` 后，`matchMedia` 回调 `writeWindowNarrow(false, true)`，清空内存 `narrowBySurface`，`shownForm` 恢复人存的 `'dock'` 停靠态；但若之前在窄窗拖动过 `Rnd` 浮窗，切回 `'float'` 时宽窗会直接沿用窄窗被覆盖的 `bySurface[surface].float` 尺寸与坐标。

### B. 交接处全图（含并入 N-4 的 4 项）

```text
[1. 谁在读窗口 / 容器宽度]
  ├── 唯一窗口宽断点: agentFormViewStore.ts:18 NARROW_TIER_WIDTH = 760 + 300 (1060)
  │     ├── 启动首读: agentFormViewStore.ts:29 initialWindowNarrow()
  │     ├── 运行监听: ShellAgentHost.tsx:255–257 → setAgentWindowNarrow → agentFormStore.ts:180 → writeWindowNarrow (agentFormViewStore.ts:56)
  │     └── 结构门岗: narrowOneThreshold.structure.test.ts (禁新增窗口断点，留 5 处历史例外)
  ├── 顶栏/宿主 ResizeObserver:
  │     ├── ShellTopBar.tsx:82 useTopbarYield() + topbarYield.ts (TOPBAR_ROOMY_WIDTH=900, 4步让位)
  │     ├── ShellAgentHost.tsx:55 useAreaSize(layer) (量浮层宿主尺寸，未发布占用矩形)
  │     ├── PreviewWorkspace.tsx:73 useGroupExtent() (量舞台面板和 & 纵列高)
  │     ├── useGenerationCanvasReactFlowEffects.ts:138–145 → publishCanvasStageSize(stage, free) (canvasVisibleArea.ts:33)
  │     └── useCanvasBottomDockRects.ts:44,93 (仅 collectBottomDockRects) vs workspaceBottomDocks.ts:100 (collectCanvasOverlayRects = docks ∪ [data-agent-float])
  └── 直读 window.innerWidth/Height / 100vw:
        ├── workbenchStore.ts:371–373 / AssistantPane.tsx:67,76 → assistantWidthBounds.clampAssistantWidth()
        ├── toastRightOffset.ts:136 (有通知时监听 resize + ResizeObserver + MutationObserver)
        ├── ShellRail.tsx:54 drawerDisplayWidth() = calc(min(w, 100vw - 232px))
        └── 浮层/画布手写读法: AnchoredPopover.tsx:164, workspaceBottomDocks.ts:145, InlineParameterBar.tsx:388,399,
            generationCanvasGeometry.ts:21 (<700), useResizableFloatingWindow.ts:70, Popover(director), OnboardingSpotlight

[2. 谁在定外壳形态与布局]
  ├── 顶栏/左栏骨架: ShellFrame.tsx:54 (Mantine AppShell mode="static": 44px ShellTopBar [shellGeometry.ts:6 → windowChrome.ts:14] + 60px ShellRail [shellGeometry.ts:7])
  │     └── 注: ShellFrame.tsx:1 与 windowChrome.ts:2 注释仍写旧 40px，真实常量值为 44px
  ├── Agent 形态状态机: agentFormStore.ts:152 derive() / :160 shownForm(surface)
  │     ├── 宽窗 (>=1060): 读持久 prefs { placement, collapsed } → 'collapsed' | 'float' | 'dock'
  │     ├── 窄窗 (<1060):  读内存 narrowBySurface → 'collapsed' | 'float' (dock 禁用, #8 根源)
  │     └── 机器让位:      读内存 machineBySurface → 'collapsed' (NodePointerReturnDock) | 'open'
  ├── Agent 宿主投递: WorkbenchShell.tsx:234 读 useShownForm(agentSurface) → :356 挂载 <ShellAgentHost> (位于 :354 [data-shell-content])
  │     ├── form==='dock'      → react-reverse-portal (:319) 进各工作区 dockTarget (4个工作区各自 CSS Grid: assistantDockColumns)
  │     ├── form==='float'     → <AgentFloat> (ShellAgentHost.tsx:158–191: 读 bySurface[surface].float → clampRect → Rnd [默认 FLOAT_DEFAULT 384×500, 最小 FLOAT_MIN 320×360] → onDragStop/ResizeStop 写回同份存档)
  │     │     现状（2026-12-13 F6-B）：浮窗一律 createPortal 进浮层位（生成页 = 画布那一格 layerTarget；其余页 = 外壳自己那一层 ownLayer），两页同一条路。
  │     │     原因：面板在 InPortal 下、React 树上不在 Rnd 之下，头部 onMouseDown 冒不到 react-draggable；只有 Rnd 自己也是 portal 子树时 React 才按 DOM 挂点把事件再投进 Rnd。
  │     │     此前只有生成页给了 layerTarget → 创作 / 分镜 / 预览页头部拖不动。守卫：ShellAgentHost.floatDrag.dom.test.tsx（两页头部起拖、正文不起拖）。
  │     └── form==='collapsed' → portal 进 hidden div + 非分镜页渲染右下角胶囊 (非生成页在 ShellAgentHost.tsx:377 z-[60]；生成页经 :394 portal 进 GenerationWorkspace.tsx:154 data-generation-agent-layer z-[60])
  ├── 剪辑区内部布局: PreviewWorkspace.tsx (react-resizable-panels Group/Panel + 手写 resolveEditingStageFrame + useApplyGroupLayout [1 sync + 至多 2 rAF]；:179–196 已用 meta.isUserInteraction 护写)
  └── 浮层边界 (分裂点):
        ├── NomiSelect.tsx:375 (Mantine Combobox; 双分支均开 flip & shift，仅 >8 项省略 size 且缺顶/底栏边界)
        ├── overlayLayers.ts:233,253,273 (@floating-ui/react: useFloating + useDismiss [escapeKey:false] + useInteractions)
        ├── AnchoredPopover.tsx:150–167 (自写 resolveAnchoredPopoverPlacement; 用 @floating-ui/dom autoUpdate)
        └── CanvasGroupToolbar / groupToolbarPlacement.ts:69 (stageWidth < toolbarWidth + 2*gap 时直接 return 0，缺折行/折叠/滚动约束)

[3. 存档存什么（6 处分散）]
  ├── localStorage['nomi:shell-agent-form:v1'] (agentFormStore.ts:121, v2, 跟机器): bySurface[4] = { placement, collapsed, float }
  │     ⚠ 隐患: ShellAgentHost.tsx:158–191 在窄窗拖/缩放 Rnd 通过 setFloatRect 直接覆写宽窗 float
  ├── localStorage['nomi:shell-layout:v1'] (shellLayoutStore.ts, v1, 跟机器): { railCollapsed, drawerWidth }
  ├── .nomi/project.json → editingPanelLayout (editingPanelLayoutSlice.ts, 跟项目):
  │     { sourceWidth, inspectorWidth, assistantWidth, timelineHeight, visibility:{source,inspector,assistant(冻结)}, preset }
  │     ⚠ 割裂: assistantWidth 跟项目走，Nomi 开合/摆法跟机器走
  ├── localStorage 3 键 (dockCollapsePrefs.ts, 跟机器): timelinePanel / timelineMiniPreview / canvasMinimap collapsed
  ├── 内存窗口寿命 vs 项目寿命 (workbenchStoreLifetime.ts, 不落盘):
  │     ├── 窗口寿命 ('window', :46,49,50): timelinePanelHeight, timelineSnapEnabled, previewSourceTab
  │     └── 项目寿命 ('project', :91,131): editingPanelKeep (releaseProject 重置为 'source')
  └── Director 局部 localStorage: nomi:director:split:* (EditorSplit.tsx), nomi:director:pip:v3 (PipViewport.tsx), timeline collapsed

[4. 并入 N-4 的 4 项（#7450873866 §二）读写归属与存储]
  ├── ① Q-canvas-fit-label（适应视图漏算框外标签行）:
  │     ├── 渲染宿主: NodeLabelRow.tsx:14–23 (absolute bottom-[calc(100%+6px)] h-7, 即框外上方 34px)
  │     ├── 几何常量: selectionComposerViewport.ts:15 initialAbove.label = 34 vs groupHeaderClearance.test.ts:10 NODE_LABEL_REACH = 24
  │     └── 算式与调用: canvasFitBounds.ts:39 unionCanvasFitBounds ← useSelectionComposerPan.ts:115–124 (只传入 flow.getNodesBounds 与 groupBoxes，未计 NodeLabelRow；非 opening 走 getViewportForBounds(..., 0.12) 缺标签与顶栏留白)
  ├── ② Q-canvas-2 #2（新视频节点生成框左半截出画布外）:
  │     ├── 写入口: canvasNodeActions.ts:108–115 addNode → visibleInsertionPoint(categoryId, nextNode) + resolveInsertionPosition
  │     ├── 主人算式: canvasVisibleArea.ts:96–112 (用 composerInitialFootprint [composerCanvasPlacement.ts:84–89] 夹紧 y，但 :105,111 直接返回 proportional.x = stageRect.x + stageRect.width * 0.38，未按 NODE_COMPOSER_WIDTH/2=300 [nodeSizing.ts:92] 夹紧进 free [focusViewportRecovery.ts:48])
  │     └── 关联提示: 落入屏外后由 canvasArrivalModel.ts:10 边缘提示胶囊接管
  ├── ③ UX-A5（高级设置 Esc 收起 + 展开越界轻推视口）:
  │     ├── 状态持有: InlineParameterBar.tsx:244 advancedOpen = useState(false)（不落盘，AdvancedSettings.tsx:7）
  │     ├── 快捷键缺口: InlineParameterBar.tsx:427–432 Escape 监听只在 panelOpen 为真时挂载（:420 if (!panelOpen) return），advancedOpen 不响应 Esc
  │     └── 滚动与视口避让: InlineParameterBar.tsx:262–268 只调 revealInScrollParent (:42–58，仅滚 overflow auto/scroll 父容器)；NodeGenerationComposer.tsx:325–326,402 卡片自身 overflow-hidden 且通过 onAdvancedHeightChange 撑高 maxHeight，画布态无 React Flow 视口轻推（应归 selectionComposerViewport.ts / useSelectionComposerPan.ts）
  └── ④ UX-B2（画布底栏 7 颗都留，>=1280px 露短标）:
        ├── 主人与渲染: CanvasToolbar.tsx:243–284 渲染 canvasResidentAddIntents(preference) [canvasToolbarModel.ts:99] + moreAnchorRef (+)，共 7 颗；:262 当前恒为 <span className="hidden">{intentLabel(intent, t)}</span>
        ├── 持久化偏好: canvasMenuPreferenceStore.ts:13–46 (desktopBridge.settings.canvasMenuPreference，声明为 window 寿命)
        └── 协同阈值与占用: CanvasToolbar.tsx:193 ADD_BAR_SHARES_BOTTOM_ROW_MIN_STAGE_WIDTH = 820；CanvasNavigationStack.tsx:21,84 WIDE_NAV_LABELS_MIN_STAGE_WIDTH = 1160（已有短标阈值）；共同受 useCanvasChromeOcclusion.ts:67、workspaceBottomDocks.ts（data-canvas-bottom-dock="true"）与 Chrome/Main.board.json 约束
```

> **`seams.json` 核正说明**：`src/workbench/workbenchStore.ts`（765 行）含 40+ 项目/文档/时间轴/分镜字段，仅 `:371–373` `setAssistantWidth` 读 `window.innerWidth` 并立即转调已入表的 `assistantWidthBounds` 与 `editingPanelLayoutSlice`；因此刻意不把 `src/workbench/workbenchStore` 加入 `seams.json` 前缀，避免重演基线 `37c834ec8` 把整个 `src/ui/app-shell/` 拖入表内导致的误报。

### 特征测试清单（动结构前先锁住）

- **已有测试（结构与回归）**：
  - `src/ui/app-shell/shell/narrowOneThreshold.structure.test.ts`（守唯一 `1060` 断点不增新窗口断点）
  - `src/ui/app-shell/shell/agentFormShownVsStored.structure.test.ts`、`agentFormNarrowTier.test.ts`、`agentFormNarrowGestures.test.ts`、`agentFormStore.migrate.test.ts`、`agentFormViewStore.test.ts`、`ShellAgentHost.openWritesNothing.test.tsx`、`ShellAgentHost.formProbe.test.tsx`、`ShellNomiEntry.wiring.test.tsx`（注：以上仅锁住**开合 `openAgent`/`collapseAgent` 与停靠偏好 `placement`/`collapsed`** 的宽窄隔离，**`bySurface[surface].float` 坐标隔离尚未覆盖/未验证**）
  - `src/workbench/preview/assistantWidthWriteback.test.ts`、`agentDockPersistence.test.ts`、`panelLayout.test.ts`、`editingPanelKeep.test.ts`
  - `src/ui/app-shell/toastRightOffset.test.tsx`、`windowChrome.test.ts`
  - `src/workbench/generationCanvas/reactFlow/useSelectionComposerPan.test.ts`（含 `:113–147` 现行锁死旧行为的回归用例，动 #6 与 `Q-canvas-fit-label` 须同步更新）、`selectionComposerViewport.test.ts`、`newNodeBornShape.test.ts`、`groupHeaderClearance.test.ts`、`groupToolbarPlacement.test.ts`、`u2CanvasToolbar.test.tsx`
  - `tests/ux/window-narrow-shell.walk.mjs`、`tests/ux/window-narrow-pages.walk.mjs`、`tests/ux/agent-panel-form.walk.mjs`
- **尚未锁住（动 N-4 结构前须补红测试）**：
  1. 外壳占用契约：在 `700×720` 中英双轨下列表详情底部、迷你画面窗、预览时间轴（含 `timeline-secondary-add`）、创作文稿底部与 `[data-shell-agent-collapsed-capsule]` 零相交且 `elementFromPoint` 命中自身；
  2. `NomiSelect` 全量目录（`>8` 项）在 `700×720` 不顶出 `44px` `ShellTopBar` / 工作区边界；
  3. `CanvasGroupToolbar` 在 `stageWidth < toolbarWidth + 2*gap` 时经折行/折叠/滚动约束后不越出左右窗边，且**每一项操作按钮在 `zh-CN` 与 `en` 双轨下均在视口内并可点击（`elementFromPoint` 命中自身）**；
  4. `useCanvasEditingFit` 与 `canvasFitBounds`：把选中节点的下挂生成框与节点框外 `NodeLabelRow` 一并纳入适应视图包围盒（覆盖 #6 与 `Q-canvas-fit-label` 英文 `1100×720`）；
  5. 新节点屏外与水平落点：`visibleInsertionPoint` 按 `300px` 半宽夹紧 `x`（`Q-canvas-2` #2），且在 `700×720` 点击「新节点在右侧 →」提示胶囊后新节点与生成框完整可达（#5）；
  6. 高级设置 `advancedOpen` 按 `Escape` 收起，且画布态展开越界时轻推视口（`UX-A5`）；
  7. `CanvasToolbar` 保留 7 颗并在 `>=1280px` 与 `CanvasNavigationStack` 无碰撞地露出短标（`UX-B2`）；
  8. 窄窗拖动/缩放 `Rnd` 浮窗不覆盖宽窗 `bySurface[surface].float` 存档（或隔离窄窗坐标）。
