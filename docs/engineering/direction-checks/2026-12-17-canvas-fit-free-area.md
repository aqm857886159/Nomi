# 方向检查：「适应」和新卡落点各量各的「看得见的那块」，量法散成五份、一份还会过期

**这一处的全图在哪**：表外。自写登记 `canvas-selection-composer-viewport`（`docs/engineering/self-written.json`，状态 justified，30 天内第 9 个 fix）；概念「谁能移动画布视口」（`canvas.viewport-movement`，14 天第 5 个 fix）和「新东西落在画布哪里」（`canvas.insertion-point`，14 天第 6 个 fix）。

### 0. 一句话根因

「此刻画布上看得见、没被停靠条 / 浮窗盖住的那一块」本来有唯一算法 `editingView(host)`，但「适应」的全览用的是整块舞台，另外四处各抄一份，store 层用的还是宿主尺寸变化时存下的一份值。所以哪一处漏扣、哪一处过期，内容就落到底部停靠条或浮窗底下。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| ebaf23a5d（11-24）「仅在首进适应时预留选中编辑区并保持手动全览 0.12 留白」 | 全览按整块舞台算，只有首进那一支扣停靠条 | 同一件事（看全）在不同入口用不同的「可见区」 |
| f791c5dbe / 30debb62c / 373934d32（12-14，三连 fix） | 手动适应时选中卡的生成框压到停靠条下 → 加编辑区那一支 → 再加「缩得太远就回全览」那一支，全览那一支仍按整块舞台 | 同上：一支一支补，全览那一支一直没扣 |
| 12-17 查夜跑 lock-exit 走查时在截图里看到（本次） | 三张竖排编组的卡，不选中点「适应」，按整块舞台 0.12 留白算，组框下沿压进底部工具条 19px、第三张卡 8px | 同上 |
| 85cb94206（12-10）「reserve arrival composer bounds in free view」 | 边缘提示自己抄了一份空地算法 | 空地算法散成多份 |
| 12-17 协调点出（本次） | `canvasVisibleArea` 存的是宿主尺寸变化时发布的一份值；浮动 Agent 窗打开 / 拖动不改宿主尺寸，那份值过期，store 层 addNode 新卡落到浮窗底下 | 快照会过期 |
| 12-17 #2026 验收第 2 轮（本次） | 新卡落点纵向夹进了空地，横向却只取整块舞台的 38%。浮窗被拉宽、缩放 0.43 时，空地仍放得下 600 宽的生成框，可这个点落在「空地两侧扣掉生成框外伸」那一条外面，「先在空地里找空位」整趟被跳过；螺旋从 3aaed5c0c（12-10）起只拿节点本体比，生成框压进浮窗 186px | 同上：一个轴拿空地、另一个轴拿整块舞台 |
| 12-17 #2026 第 3 轮（CI 49987700244 Core Flow 两处红） | 「适应」改框进空地后缩放 0.226 → 0.211。跟手走查「叠放拖出」靠粘贴碰巧叠成一叠，3 份副本落到放大后的视口外、DOM 里没有；拖平移走查在整块舞台里找平移起点，起点落到右侧 0.86 列，整笔停在 Agent 栏拖柄上，量到的 18 次重排全是拖柄的悬停过渡 | 走查的前提没从主人取，随「看得见的那块」漂移：和上面同一类，只是这回绕开主人的是走查 |
| 同轮（协调点出） | 第 2 轮让预览回填桥在 nodes 订阅里每次现量 DOM，主线这里读发布值、不碰 DOM | 现量和热路径没分读法 |

### 2. 为什么这一类会一直出现

「看得见的那块」是一个随时会变的量（停靠条、浮窗、时间轴展开都会改它），但消费者拿到它的办法有三种：调 `editingView` 现量、自己抄一份算式现量、读一份存下来的值。只要还能「自己抄」或「读存的」，每加一个入口、每加一种浮层，就要有人记得每一处都改。12-14 的合同还把「全览 = 整块舞台 0.12」写成了不变式，等于把漏扣写进了规则，和 09-07 的拍板「适应 = 让我看全」（`src/workbench/generationCanvas/model/canvasFitBounds.ts` 文件头、`docs/plan/2026-09-06-canvas-frame-tool.md:190-197`）冲突。

三条体验铁律：⑫ 点了=以为的。创作者点「适应」以为是「全看见」，结果最下面一张压在工具条底下。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 再加一种浮层（比如迷你画面窗挪到底部），适应的全览照样被盖 | `tests/ux/canvas-fit-free-area.walk.mjs`：只按舞台、停靠条、浮窗三个 DOM 矩形判，不经过 `editingView` |
| 新入口再抄一份空地算式 | `rg -n "resolveFreeViewRect\(" src --glob '!**/*.test.*'`：只该剩 `selectionComposerViewport.ts` 的 `editingView` 和对话里定位节点的 `revealNodeFromChat.ts`（那里只扣浮窗，问题不同，见 §6 下） |
| 浮窗打开 / 拖动后 Agent 建卡落到浮窗底下 | `src/workbench/generationCanvas/reactFlow/useGenerationCanvasReactFlowEffects.visibleArea.test.tsx`：宿主不改尺寸、只挪浮窗，下一次读就得换块 |
| 落点再有一个轴回到按整块舞台取，浮窗或停靠条一挪，新卡的生成框就落到它们底下 | `src/workbench/generationCanvas/store/canvasVisibleArea.test.ts`「free area narrowed by a widened Agent float」；`tests/ux/canvas-fit-free-area.walk.mjs` 第二幕（浮窗拉宽、缩到约 51%、加节点条新建图片） |
| 下一次改「适应」或可见区，又有走查在整块舞台里找长笔画的起点、或靠粘贴碰巧摆位，量到的就不是它要量的 | 本轮两条已改成从主人取：`tests/ux/canvas-drag-pan-gestures.walk.mjs` 平移起点经 `readCanvasFreeArea`（E2E 桥 `__nomiReadCanvasView` → `readCanvasView()`）在空地里扣掉一整笔再找；`tests/ux/canvas-follow-hand/scenarios-canvas.mjs` 第 0 轮经 store 码成一叠 |
| 热路径又调现量 | `src/workbench/generationCanvas/resultMediaBackfillBridge.test.ts` 数 `readCanvasView` 调用次数，回填桥要求 0 次 |

**复查日 2027-01-17**：这一个月里改到这五个文件的 PR，没有再因为「某处没扣停靠条 / 浮窗」而修第二次。如果还有，就重新打开这份复盘，把「看得见的那块」做成画布宿主上下文里唯一能拿到的值（hook 不再收 `host`）。

### 4. 靶子独立性检查

- 走查的判据和产品不同源：走查自己从 DOM 取舞台、`[data-canvas-bottom-dock]`、`[data-agent-float]` 和每张卡、组框的矩形，任何一个越界超过 1px 就红，不调 `editingView`。
- 什么都不做：main（ba561c521）上同一条命令退出码 1，zh / en 都是组框压进工具条 19px、第三张卡 8px。
- 全部拦下：修后 zh / en 退出码 0、命中 0 条，三张卡和一个框都数到（卡数、框数、停靠条数都有下限判据，全看不见不会算过）。
- 单测里新加的「不选中适应」用例只拿停靠条上沿和浮窗左沿判，旧代码上算出组框下沿 884 > 845 而红。
- 第 2 轮：走查第二幕只拿 DOM 判。新卡的标签、节点、生成框都不能和浮窗、停靠条相交，也不能出舞台；生成框底行每个按钮要点得到（elementFromPoint 命中自己）；新建前后视口不能变。前提也从 DOM 现量：浮窗左边的空地 ≥ 量到的生成框宽 + 32，不满足就报前提不成立，不算过。单测拿屏幕上生成框左右沿和浮窗左沿判，不调被测函数反算：去掉横向夹取就红（836 > 650）；只夹不留边也红，因为和竖向同口径要离浮窗留 16px（650 > 634）。正例有两条单测守：没有浮层收窄空地时，四种卡的横向落点仍是舞台 38%，一个像素都不动；12-10（3aaed5c0c）那一案走真路径，同一个舞台经 addNode 连点 5 次图片，第一张仍落在 466.64，五张都在舞台里。原来那条「连点 5 次」单测直接喂写死的落点，看不到这次的横向夹取。
- 验收那一幕（默认浮窗靠右 → 适应 → 新建）是「放不下」，不归本轮。同样的输入喂给 main（98bfb470d）的 addNode，落点 x 1128、生成框 489–1089，和本分支一模一样，说明这是 3aaed5c0c 起就有的老行为，不是本 PR 改出来的。本 PR 的「适应」改成在空地里居中，把它露了出来：组那一列占住了生成框整块能落的那一段。不动相机就没有不压卡的位置，归 #2005「新卡整块不完整可见时由相机装」，等用户拍板。边缘提示也管不到这一幕：判「看见了」只看节点中心在不在整块舞台里（`components/canvasArrivalModel.ts:31-38`、`reactFlow/useCanvasArrivalHint.ts:52-56`），不扣浮窗和停靠条，也不看生成框。

### 5. 这一整块归谁（P0）

这一整块：画布上「此刻看得见、没被停靠条和浮窗盖住的那一块」，以及把内容框进这一块的取景。
归谁：框进一个矩形归 `@xyflow/react` 13.1.0 的 `getViewportForBounds`（https://reactflow.dev/api-reference/utils/get-viewport-for-bounds ）；哪些浮层盖着画布是 Nomi 的领域，唯一主人是 `src/workbench/generationCanvas/reactFlow/selectionComposerViewport.ts:17`（`editingView`）。
我们哪里绕开了它：`useSelectionComposerPan.ts` 的 `useCanvasEditingFit` 全览用整块舞台 `stage.width / stage.height`；`useGenerationCanvasReactFlowEffects.ts:120`（对焦）和 `:147`（发布）、`useCanvasPastePlacement.ts:78`、`useCanvasArrivalHint.ts:88` 各抄一份 `resolveFreeViewRect(stage, collectCanvasOverlayRects(...))`；`store/canvasVisibleArea.ts` 存一份会过期的值。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 接入现成方案 | 全览改用 React Flow `fitView({ padding: { top, right, bottom, left } })` 的分边留白（`@xyflow/system` 1.0.2 的 `Padding` 类型），把停靠条高、浮窗宽写成像素留白 | 每个入口照样要先量浮层；同一边不能同时写像素和 12% 比例；带时长的 `fitView` 撞上面板 0×0 那帧会出 NaN（见 `canvas.viewport-movement` 说明） | 会：浮窗在中间偏右时不是「某一边的留白」，还得自己算最大空地 | 两套取景并存 | 否 |
| 沿原方向修 | 只在全览那一支扣停靠条 | 小 | 会：另外四份抄本和过期快照还在 | 第 10 个 fix | 否 |
| 换一种做法 | 取景仍用 `getViewportForBounds`（现成），输入统一换成 `editingView(host)` 现量的空地：适应全览、对焦、粘贴、边缘提示同调它；`canvasVisibleArea` 不存值，改成宿主登记现量函数（`registerCanvasViewMeasure`），store 层读时现调 | 五个文件小改；全览比以前略小（本例 0.4622 → 0.4259） | 不会因为「哪处没扣」「哪份过期」再出：抄本删光，快照只在画布藏起来时兜底 | 画布藏起来时给的是最后一次在屏上量到的那块（见下） | 是 |
| 删掉 | 最小能删的单位：「适应」全览这一支，只留编辑区取景 | 无 | 不会 | 失去「让我看全」（09-07 拍板），不可接受 | 否 |

`revealNodeFromChat.ts:39` 也调 `resolveFreeViewRect`，但它只扣浮窗、不扣停靠条，回答的是「Agent 窗盖住画布的哪块」，问题不同，这次不并。

画布藏起来时为什么还留一份值：画布跟着项目常驻（`NomiStudioApp.tsx:709-715`），切到「创作」页时宿主量出来是 0×0；用户回到画布看到的仍是上次那一块，Agent 在别的页替他建的卡要落进那一块。这份值每次在屏上读、每次宿主尺寸变化都会刷新，只在量到 0×0 时用。

### 7. 用户要权衡的核心

「适应」以后永远框进看得见的那一块，代价是全览比以前小一点点（停靠条那一条高度）。这次属于小界面改动，由协调自批。

- 第 3 轮：两条走查的判据和分母都不动，只改布置。拖平移「平移是纯合成」：修前本机 20–22 次 / 60 帧（CI 18–20），修后回到主线那一档；跟手「叠放拖出」：修前本机不可达 4、两条 FAIL，修后不可达 0。回填桥单测在第 2 轮代码上红（现量 2 次，应为 0）。

## 特征测试清单

- `src/workbench/generationCanvas/reactFlow/useSelectionComposerPan.test.ts`：新加「不选中适应，内容不进停靠条、不进浮窗」用例（旧代码红、新代码绿）；原有 0.12 全览、缩远回全览、单选编辑区三组改成在空地里算，意图不变。
- `src/workbench/generationCanvas/reactFlow/useGenerationCanvasReactFlowEffects.visibleArea.test.tsx`：浮窗打开、拖动、画布藏起来三步，store 层读到的落点区每步都对（旧代码在第二步红）。
- `src/workbench/generationCanvas/store/canvasVisibleArea.test.ts`：现读、0×0 不覆盖、被替换的宿主注销不影响现任宿主。
- `tests/ux/canvas-fit-free-area.walk.mjs`：zh / en 各一张前后截图，修前退出码 1、修后 0。
- 第 2 轮：`src/workbench/generationCanvas/store/canvasVisibleArea.test.ts` 新加四条：浮窗拉宽后新建卡（旧代码红、不留边也红）；空地只比生成框宽一点（边界）；无浮层时横向落点不变（正例）；12-10 舞台连点 5 次走 addNode（正例）。走查第二幕 zh / en 各一张截图，修前退出码 1、修后 0。
- `src/workbench/generationCanvas` 下 575 个测试文件 9016 条全绿。
