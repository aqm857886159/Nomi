# 画布格「点不点得动」只由渲染算一次（2026-12-17）

**这一处的全图在哪**：表外。相关的全图是模态输入层设计卡 [2026-10-31-modal-input-priority](../../plan/2026-10-31-modal-input-priority.md)、页内层设计卡 [2026-10-29-director-layer-in-page](../../plan/2026-10-29-director-layer-in-page.md)，以及概念主人 [ui.modal-input-layer](../concept-owners/ui.modal-input-layer.json) 和 [ui.generation-page-layer](../concept-owners/ui.generation-page-layer.json)。合同在 [2026-12-17-canvas-cell-inert-single-writer](../../fixes/2026-12-17-canvas-cell-inert-single-writer.root-cause.json)。

触发：`fix-churn` 按目录算，`src/workbench/generation/` 14 天内有 3 个 fix，这是第 4 个；`src/design/` 有 10 个 fix，这是第 11 个。

### 0. 一句话根因

同一个 `inert` 有两个写入方：React 按「列表开着」算，大图灯箱在打开时记下旧值、关闭时原样写回。从列表开、在画布关，灯箱写回的是「列表开着」那一刻的 `true`，画布看得见，整块却点不动。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 本机跑单步档（`generation-lock-exit.walk.mjs --single-actions`，不在夜跑里）红在 `findCanvasBlankPoint` 返回 null，#2035 分支和 main 都红（本次） | 列表详情里开着大图点顶栏切回画布。`GenerationWorkspace` 把画布层的 inert 摘了，随后灯箱卸载，清理时把记下的 `true` 写回 | 同一状态两个写入方，命令式快照覆盖渲染结果 |
| #2036 合入当晚 `agent-panel-mechanics.walk.mjs` 夜跑红（run 50069906520，`inert: false`） | 走查的夹具手写了一个 `.workbench-generation__canvas`，再直接渲染大图灯箱。灯箱不写 inert 以后，没有宿主替它写，灯箱盖着时格子永远点得动。产品没坏，是夹具绕开了唯一的写入方 | 同一类的另一面：#2036 的普查只扫 `src`，没扫到 `tests/ux/fixtures` 里的渲染处。改法：夹具挂真宿主 `GenerationWorkspace`、删掉手写的画布格；普查加一条「夹具渲染只盖画布格的灯箱，就得挂 GenerationWorkspace」 |
| `src/workbench/generation/` 近 14 天的 3 个 fix（`9f4c41907` 迷你画面窗卸载，`bdb4ad260`、`1844df4eb` 画布与时间轴把手） | 各自不同 | 和本类无关，只因同目录被计数 |
| `src/design/` 近 14 天的 10 个 fix（排版平衡、NomiSelect、尺寸把手等） | 各自不同 | 和本类无关；`modalInputLayer.ts` 本身 14 天内没有 fix |

### 2. 为什么这一类会一直出现

`inert` 是 DOM 上的一个属性，React 只在它自己的渲染里写。别人用命令式改了它，React 不知道；下次 React 没有变化要提交，就不会去纠正。灯箱的做法是「打开时快照、关闭时还原」，这个做法默认它打开和关闭之间没有别人改过同一个属性。可是「列表 ↔ 画布」切换正好在这段时间里改了它。

再往下一层：「这一格被谁盖住」本来就有唯一的主人，也就是模态输入层登记表（`src/design/modalInputLayer.ts`）。灯箱已经在那里登记了「盖住画布格」，可 inert 没有从登记表推出来，而是灯箱另写了一份。键盘让路读的是登记表，指针和焦点让路读的是灯箱自己写的 DOM，两条路各走各的。

三条铁律里落在 ⑫「点了=以为的」：创作者点顶栏切到画布，以为画布能用，实际点什么都没反应。⑩ 参数、⑪ 模型可选项不涉及。

### 3. 不改结构的话，接下来会冒出什么（可验证预测）

| 预测 | 怎么验证 |
|---|---|
| 换一个会在灯箱开着时改画布层 inert 的入口，比如切页、导演台开关或新的列表形态，同样会被灯箱的快照覆盖 | `src/workbench/generation/canvasCellInert.test.tsx` 的旧案在修前红（已跑，见 PR）；`modalInputLayerCensus` 的命令式写 inert 检查拦住新写法 |
| 切镜面板、截图裁剪也登记了「盖住画布格」，但下面照样能 Tab 进去 | 修后由登记表统一算 inert，三个灯箱同一条规则；`modal-input-priority.walk.mjs` A15b 在真窗里证明大图开着时节点拿不到焦点。被 inert 挤掉的焦点由 `useModalInputLayer` 一处在关层时还回去，三个灯箱共用（`canvasCellInert.test.tsx` 去掉它就红） |
| 只在灯箱里改成「只还原自己改过的」，下一次还会有第三个写入方 | 普查测试扫生产代码里所有命令式写 inert，有一处就红 |
| 又有夹具手写一份画布格再渲染灯箱，走查量到的是夹具而不是产品 | `modalInputLayerCensus.test.ts`「只盖画布格的层离不开真宿主」：`tests/ux/fixtures` 里渲染 canvas-cell 灯箱却没挂 `GenerationWorkspace` 的，一处就红 |

2027-01-17 复查：以上任一条重现，就重开并找新的写入方。

### 4. 靶子独立性检查

- 判据是真窗里的指针和焦点：画布空白处真点得到、节点真选得中、大图盖着时节点拿不到焦点。它不读实现里的属性，单测才看属性。单步档本次没有改它，修完它过了找空白处这一步。
- 没有「修对了反而掉分」的先例。
- 靶子本身没错：单步档的断言「回到画布能找到空白处」就是创作者要的结果。

### 5. 这一整块归谁（P0）

这一整块：模态盖住画布那一格时，下面的东西不可交互，关掉就恢复。
归谁：交互屏蔽用 HTML 标准的 `inert` 属性（https://html.spec.whatwg.org/multipage/interaction.html#the-inert-attribute，作用于元素及其整棵扁平树后代，和 display 无关），由 React 19 当布尔属性写在 JSX 上；「谁盖住了哪一格」的唯一主人是 src/design/modalInputLayer.ts:openModalInputLayer。
我们哪里绕开了它：src/workbench/generationCanvas/nodes/NodeMediaPreviewDialog.tsx 打开时遍历画布格的孩子写 `child.inert = true`，关闭时写回旧值（origin/main 的 :38-46 与 :71）；没有从登记表推 inert，而是绕开 React 自己写了第二份。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 灯箱只还原自己从 false 改成 true 的那些元素 | 改几行 | 会。仍是两个写入方，下一个在灯箱开着时改 inert 的入口照样打架 | 低 | 否 |
| 换一种做法 | 登记表加「这一块此刻有没有被点名区域的层盖住」（`useRegionCoveredByModalInputLayer`），`GenerationWorkspace` 用一层 `display: contents` 包住格子里除灯箱以外的一切，在渲染里写一次 `inert`；灯箱删掉命令式循环和 MutationObserver；普查拦命令式写 inert | 多一层 DOM 包装（不占盒子）。灯箱还焦点要等宿主重渲，改成微任务 | 不会。inert 只剩一个写入方，新加进格子的东西自动被盖住 | 切镜面板、截图裁剪开着时下面也变成不可交互，这本来就是它们登记「盖住画布格」的意思 | **推荐** |
| 删掉 | 灯箱不再管 inert，只靠遮罩挡指针、登记表挡快捷键 | 最小 | 不会再写死，但 Tab 能走进被遮罩盖住的画布，读屏也读得到下面 | 丢掉原用途（键盘焦点和读屏的屏蔽） | 否 |

### 7. 用户要权衡的核心

没有要用户拍板的：没有外观变化，原用途全部保住，代价只是多一层不占盒子的包装。

## 特征测试清单（动结构前先锁住）

- `src/workbench/generation/canvasCellInert.test.tsx`：在修前代码上跑过，旧案红，两条原用途绿，见 PR 里的日志。
- `tests/ux/modal-input-priority.walk.mjs` A15（旧案）、A15b（原用途），修前、修后在真窗各跑一次，见 PR。
- 已有的 `src/workbench/shortcutSurface.modalLayer.matrix.test.ts`、`modalInputLayerCensus.test.ts`、`pageLayerCensus.test.ts`、`generationWorkspaceLayout.structure.test.ts` 修后照跑。
