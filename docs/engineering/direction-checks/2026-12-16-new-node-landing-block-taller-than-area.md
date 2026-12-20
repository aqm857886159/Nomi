# 方向检查：矮窗口下新建节点的生成框跑出可视区

**这一处的全图在哪**：表外。链路是「加节点条 / 导入 / 粘贴 / Agent → `canvasNodeActions.addNode` 或 `placeBlockInVisibleArea` → `visibleInsertionPoint` / `visibleInsertionBounds`（空地唯一主人 `canvasVisibleArea.ts`）→ `resolveInsertionPosition`（落位唯一主人，包 `electron/shared/canvas/canvasNodeLayout.ts` 的螺旋）→ React Flow 只渲染在屏节点 → 画布边缘提示 `useCanvasArrivalHint`（落屏外 / 生成框被挡时说一次，点了才动视口）」。

### 0. 一句话根因

落位要求「节点 + 刚建出的生成框 + 留边」整块落在空地里；窗口矮到整块（720 高窗口图片 574）几乎等于空地（576）时，固定 16px 上下留边让整块装不下，生成框下沿压进停靠条；而生成框被挡、节点落屏外以后，界面上没有任何一处告诉创作者「在哪、点一下过去」，于是每一轮都想让程序自己挪（第 1 轮挪节点、第 2 轮挪相机），两条都违反 2026-09-25「程序不挪画布、生成框钉在节点下被挡就挡」。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| bdb4ad260（12-10，批次 I）引入「整块必须在空地里」与屏边拒绝 | 为了不让第 2、3 张卡压到底部停靠条；没写整块高于空地时怎么办 | 放不下没有出口 |
| 夜跑 #1121：1100×720 首节点底栏点不到；1280×800 第二张点了没出现 | 同上 | 同上 |
| c79f5a5d6（#2005 第 1 轮）螺旋落屏外时退一档到「节点本体在屏内」 | 用挪节点代替指路；生成框横向被裁；与 main 的 group-baseline、连点 5 次两条测试冲突 | 程序替创作者决定位置 |
| 2a7d50e2f（#2005 第 2 轮）新卡一律相机 fit，已 revert（adb1efde7） | 用挪相机代替指路，违反 09-25 | 程序替创作者挪画布 |
| 12-19 付费体检 Mac2 任务 4 第 1 项：9:16 出图后生成框掉到底部工具条下 | 出图后节点变高，生成框钉在节点下被挡，没有提示 | 被挡就挡，但没说 |
| 同上第 2 项：Agent 面板开着时 Agent 建的视频卡生成框左侧被裁 | `placeBlockInVisibleArea` 块宽只算节点本体，没算居中伸出的生成框 | 同一块尺寸口径不一 |

### 2. 为什么这一类会一直出现

「放不下 / 被挡」没有出口：09-25 定了程序不挪画布，但没给「被挡之后怎么找到它」配上指路，所以每次复现都被修成「让程序挪」。另外整块尺寸有三处各算各的（首张落点、整块边界、Agent 批量块），矮窗口和 Agent 面板一来就有一处对不上。走查原来只跑 1280×800 / 1100×720，不跑 1280×720，也不覆盖出图后、粘贴、导入。

三条体验铁律：⑪ 能选到——新建后生成框底栏的入口在屏内可点；被挡时边缘提示可点、点了能到。

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 再有人改生成框高度或留边，矮窗口首节点生成框又压进停靠条且没提示 | `node tests/ux/new-node-composer-in-view.walk.mjs`（1280×800 / 1280×720 / 1100×720 / 1440×960，中英）：生成框伸出舞台却没亮「生成面板在…」、整块在舞台里却亮了、凡和停靠条叠着而停靠条没让位，都红；出一张 1024×1180 的图（生成框只挪位置、落进停靠条那一带）；另有一段真人路径（假供应商连着模型，参数里点 9:16 再点 2:3）；复查日 2027-01-05 |
| 又有人想「落屏外就挪过去」 | `useSelectionComposerPan.test.ts`「keeps the viewport still when a standalone %s box overflows」与走查每一步的视口断言：程序动了视口就红 |
| 别的批量落点入口又只算节点本体 | `canvasVisibleArea.test.ts`「Agent docked on the right」：生成框左沿出空地就红 |

### 4. 靶子独立性检查

走查判据由真窗 DOM 量（生成框外框对舞台、停靠条压住处点到的是谁、提示元素在不在、文案、点得到），不读产品算式；「生成框看不看得见」走查按舞台自己量，并用 elementFromPoint 核停靠条真给生成框让了位，产品按 `composerScreenRect` 算，两边各算各的，对不上就红（本轮靠它抓到三处：生成框还没挂上时按刚建出来的高 220 估，1280×720 首节点误亮提示；真窗连着模型时底栏折两行伸进停靠条那一带，产品按扣掉停靠条的空地判、误亮提示；出图只挪位置时停靠条让位慢一拍、盖住生成框。见「回放」）。第二个节点的「多出一个、是图片、提示方向指向它所在那一侧」读 E2E 桥的只读状态，因为屏外节点画布不渲染、DOM 数不到。

### 5. 这一整块归谁（P0）

这一整块：新节点和它的生成框放不进空地时怎么办（落位、被挡、落屏外以后怎么找到它）。
归谁：空地与落点唯一主人 `src/workbench/generationCanvas/store/canvasVisibleArea.ts:138`（`visibleInsertionPoint`）、`:165`（`visibleInsertionBounds`）、`:94`（`placeBlockInVisibleArea`）；落位 `src/workbench/generationCanvas/store/resolveInsertionPosition.ts:53`；指路唯一主人 `src/workbench/generationCanvas/reactFlow/useCanvasArrivalHint.ts:39`（判据 `src/workbench/generationCanvas/components/canvasArrivalModel.ts:110` `nextComposerWatch`、`:128` `composerOverflowSide`；几何与点击框选同一套 `src/workbench/generationCanvas/reactFlow/selectionComposerViewport.ts:97` `composerScreenRect`）；「生成框被停靠条压住时谁在上」归 2026-10-10 验收规则的主人 `src/workbench/generationCanvas/components/useCanvasChromeOcclusion.ts`（停靠条把被压住那块裁掉、让位；生成框位置由锚点 `src/workbench/generationCanvas/nodes/composerAnchor.tsx` 每次提交后按真实矩形报给它，`useComposerOcclusionReport`），提示判「看不看得见」跟它同一个口径，只看舞台边缘；点了以后的取景接 `@xyflow/react` 13.1.0 `getViewportForBounds`（https://reactflow.dev/api-reference/utils/get-viewport-for-bounds ）。
我们哪里绕开了它：第 1 轮在 `resolveInsertionPosition.ts` 加「退一档」挪节点、第 2 轮在 `selectionComposerViewport.ts` 的 `selectionRevealMode` 让新卡一律相机 fit，都在指路主人之外另开了一条出口；Agent 批量块 `canvasVisibleArea.ts:94` 块宽没算生成框外伸。本轮两条出口都删（`resolveInsertionPosition.ts` 与 main 逐字相同，`selectionRevealMode` 与 main 相同），放不下只剩「落屏外 / 被挡 → 边缘提示 → 创作者点了才动」一条。

同类产品（新建对象落到视口外时）：
- tldraw：粘贴时只要有形状在屏上就原位，否则整组移到视口中心——挪的是对象，不是相机（https://tldraw.dev/sdk-features/clipboard ）。
- Figma：「If the selected frame is just outside your current view, Figma will paste the object into the selected frame」「Otherwise, Figma will paste your object on the canvas, centered to your current view」，并且「Figma considers an area 50% larger than your current view of the canvas to determine whether to adjust your view」（https://help.figma.com/hc/en-us/articles/4409078832791 ）。Figma 在近处会调整视图，这一点和 09-25 不同，我们不跟。
- Miro：官方帮助中心抓取被拒（403），没拿到原文；开发文档 `viewport.zoomTo` 的示例是建完对象后由应用显式调用（https://developers.miro.com/docs/viewport ），没写建对象会不会自动挪视口。结论：官方说明未查到。

### 6. 三条路对比表 + 推荐

成熟方案：React Flow `fitBounds` / `getViewportForBounds`（相机把整块框进来，第 2 轮做法）。领域约束：09-25 拍板创作者的视口归创作者，程序不主动挪；所以成熟方案只接在「点了提示以后」那一步，不接在「新建那一刻」。

| 选项 | 做什么 | 代价 | 同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 再挪节点 / 再缩相机（第 1、2 轮） | 违反 09-25；生成框被裁或画面被缩 | 会：每个新入口都要再决定挪不挪 | 与 main 测试冲突（第 1 轮）、视线被带走（第 2 轮） | 否 |
| 换一种做法 | 接入现成方案只用在点击：落点上下留边随剩余空间收窄（矮窗首节点整块放得进）；放不下、出图变高就在画布边缘说「生成面板在…」/「新节点在…」，点了才用 `getViewportForBounds` 同一套几何框过去；Agent 批量块计入生成框外伸 | 出图那一刻生成框被挡，要点一下才看全；720 高窗口节点上方标题小标签在顶栏下面（生成框优先，同 `focusViewportRecovery.ts:75`「主操作可见优先于节点完整」）；三档矮窗口里选着节点再加，第二张都落在屏外上方 | 不会：放不下只有一个出口（提示），由一个主人给 | 提示 `down` 胶囊压在露出的那截生成框顶上（点得到，走查守） | 是 |
| 删掉 | 只删批次 I 的「整块必须在空地里」这一条约束 | 第 2、3 张又落到停靠条下面 | — | 回到批次 I 的问题 | 否 |

### 7. 用户要权衡的核心

画面不被程序挪，代价是出图变高或空地放不下时要自己点一下边缘提示。

### 8. 自写登记条目 canvas-selection-composer-viewport

本 PR 改动的 `selectionComposerViewport.ts`（新增 `composerScreenRect` / `composerMounted`，抽出 `composerSpan`，让提示与点击框选同一套几何）属自写登记 `canvas-selection-composer-viewport`；`useSelectionComposerPan.ts` 本轮没改。为什么现在换不了现成方案：React Flow 的 `fitBounds` / `getViewportForBounds` 只认画布坐标里的矩形，而这一块要把「节点主体（画布坐标）+ 屏幕像素固定宽的生成框 + 标签 / 浮条 + 四周停靠栏」合成一个占地，缩放变化时两部分的相对大小会变，现成接口表达不了；本文件内部已经以 `getViewportForBounds` 为底（`useCanvasEditingFit`），只自写了「固定像素控件随缩放」这一层。哪天换：React Flow 提供按屏幕像素偏移、随缩放不变的 `fitBounds` padding 后，删掉自写的 `editingFootprint` 二分，复查日 2027-03-01。

## 回放

第 1 轮：走查修前 8 红（1100×720 zh 浅 / en 深图片节点底栏点不到；1280×800 三种节点 × 两语言第二个节点没出现），修后 0 红；首个坏提交 bdb4ad260 由读代码判定（旧提交在现依赖下构建不过）。第 2 轮（相机 fit）已 revert。

第 3 轮走查加了：1280×720；每次新建「生成框不在空地里 ⇔ 亮『生成面板在…』」；选着节点再加一个，「多出一个图片节点，在屏里就渲染出来，在屏外就亮『新节点在…』且方向指向它所在那一侧」；粘贴、导入视口不变；9:16 出图「亮『生成面板在下方』、视口不动、点了生成框进空地、提示消失」。
- 主干产品代码（7 个产品文件取 origin/main）+ 新走查：28 红——720 高两档首个图片节点生成框掉在 866..1082（停靠条 620）没提示、底栏五个入口点不到（8 条），第二个节点时「2 个新节点在下方」连第一个也没看见（4 条），9:16 出图前后生成框被挡没提示（16 条）。
- 关掉边缘提示（`useCanvasArrivalHint` 的 `hint` 恒为空）跑新走查：30 红——三档矮窗口 × 中英 × 三种节点的第二张都落屏外上方却没提示（18 条），9:16 出图生成框被挡却没提示、方向不对（12 条）。
- 把第 2 轮相机 fit 加回去跑单测：`useSelectionComposerPan.test.ts` 两条「keeps the viewport still」与 `selectionComposerViewport.test.ts`「admits a new card only when it has an incoming edge」共 3 红；去掉后 239 条全绿。
- 本轮代码：8 组（4 尺寸 × 中英）0 红。实测 1100×720 / 1280×720 首个图片节点生成框下沿 617、停靠条上沿 620，不亮提示（首节点落点那一刻空地 580、建完后 576，预留块下沿 577，靠真实生成框比预留矮才放得下）；9:16 出图后生成框下沿 797（1280×800 为 864，停靠条 700），亮「生成面板在下方 / Generation panel below」，视口不变；点了缩到约 0.50（1280×800 约 0.64），生成框进空地，提示消失。
- 本轮新抓到一处：生成框还没挂上时按刚建出来的高 220 估，1280×720 首节点（真实 216）误亮提示；改为等生成框挂上再量（期限 500ms），误亮消失。
- 真窗再抓到一处（1100×720，假供应商连着模型）：参数里点 9:16，底栏多出价格、折成两行（216 → 246），生成框伸到 647、进了停靠条那一带（上沿 620）；停靠条按 10-10 规则让位，生成框整块看得见。再点 2:3（节点又变一次尺寸），胶囊「生成面板在下方」亮了，还盖在生成框自己的模型按钮上——误报。根因：提示按扣掉停靠条的空地判，和「停靠条给生成框让位」的主人口径不一；走查也用了同一个口径，又没连模型（底栏不折行），所以没拦住。改为按舞台判（点了仍框进空地，空地在舞台里，点完提示一定消失），走查口径同改并加这条真人路径，先在改前代码上跑红、改后跑绿（数见 PR 正文）。
- 记进代价、本轮不改：同一条路上选 9:16，节点按 09-25「底边不动」往上长，上沿到 -66，约 110px 在顶栏下面，没有提示。720 高放不下 9:16 节点 + 生成框这一整块（453 + 14 + 246 > 632），方向 A 下总有一块看不见。
- 推送前看截图又抓到一处（改舞台口径的前提没守住）：出图让节点变高、生成框只往下挪、大小不变时，停靠条让位慢一拍——它的重量触发只有「生成框自己变大小」「挂上 / 卸下」「选中节点几何的 store 键变了」，store 键先变、生成框 DOM 后挪（节点尺寸经 React Flow 再渲一轮才落到锚点），量早了，之后没有事件再叫它量。1280×800 出一张 1024×1180：生成框 520..736 整块在舞台（下沿 756）里、不亮提示，加节点条却压在生成框的模型那一行上。主干同样慢一拍（让位主人本 PR 前没动），但上一版按空地判会亮提示、改舞台口径后不亮了，对本 PR 是回退。改为锚点每次提交后比真实矩形、变了才报（不列哪些输入会挪位置；手势期间控制器暂停时一次都不读）；走查改成凡和停靠条叠着都核让位，并加这档出图，先在改前代码上跑红、改后跑绿（数见 PR 正文）。

## 特征测试清单

- `src/workbench/generationCanvas/store/canvasVisibleArea.test.ts`：三档真窗几何下首块整块在空地、第二块本体在空地或中心在舞台外；Agent 停在右侧时生成框左沿不出空地。
- `src/workbench/generationCanvas/components/canvasArrivalModel.test.ts`「composer hint: when to watch, which side」。
- `src/workbench/generationCanvas/reactFlow/useCanvasArrivalHint.test.ts`「composer hint and its click agree」。
- `src/workbench/generationCanvas/reactFlow/useSelectionComposerPan.test.ts`「keeps the viewport still when a standalone %s box overflows」。
- `src/workbench/generationCanvas/components/canvasChromeOcclusion.test.ts`「生成框锚点报位置（按真实矩形，变了才报）」。
- `tests/ux/new-node-composer-in-view.walk.mjs`。
