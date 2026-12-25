# 方向检查 · 写完以后光标归谁

**这一处的全图在哪**　表外。以 `4f3dfdfa44` 为准。创作者按发送、预设、试试或重试 → `writeFromPress` → 文字运行 → 只读预览 → 完成时一次写进节点正文 → `useNomiTiptapEditor` → 屏幕选区和下一次输入。另一条路从运行返回绕到聚焦请求，晚一步才能改选区。

### 0. 一句话根因

一次编辑被拆成了两件事。编辑器先放进新字，发起人等任务返回再决定挪光标。此时创作者可能已经打到半句话。

### 1. 归类表

| 现场 | 直接原因 | 同一类问题 |
|---|---|---|
| 续写后打「她没有回头」，两字进旧段、三字进新段 | 发起方只听按键和鼠标，直接输入经过了 `beforeinput` | 旧请求替正在写字的人决定位置 |
| 重试排队时已去另一张卡输入，错误卡撤开又收回键盘 | 留待正文可用才处理的请求，没再确认键盘是否还在错误卡外层 | 同一张旧请求越过了创作者的选择 |
| 续写时上滚读原文，定稿时又被拉到底 | 放好光标时顺手要求滚到光标处 | 写入方替创作者决定眼前要看哪一段 |
| `1b2f432138` 修过写稿时另一张卡里输入中断 | 外部写入顺手拿走键盘 | 写入方替创作者选了目标 |
| `b8316b4203` 修过出字时按退格删整卡 | 按钮变灰后，等写完才交键盘 | 键盘在两次动作之间无人接管 |

### 2. 为什么反复出现

键盘属于现在正用它的人。主动按按钮，正文当场接住键盘。自己从要求框用快捷键发起，写着时留在要求框。从按下到落字，任何接手都会取消跟随，包括点正文、移动光标、组字、听写、表情和粘贴。一直没碰才跟到新字后面。后台写入没有这项意愿。⑫ 点了就能接着打，⑩⑪ 不涉及参数。

### 3. 可验证的预测

- 只多听输入事件，仍会有五字全在旧段的情况。让正文先完成、发起函数暂不返回，输入 `hello` 可检验。
- 只取新内容的最后一个位置，表格会写进最后一格。四种结尾都查最后一个顶层段落和撤销两步。
- 重试只要碰过就撤掉交接，会把在错误卡外层按过退格的人留在页面上。让外层接到正文可用为止，已去别处就不拿回来。
- 把选区送到末尾时再要求滚动，会把上滚读原文的人也带回底部。实际按发送，分别留在底部和向上翻，比较定稿前后的滚动位置，再直接打字验证落点。

### 4. 靶子独立性检查

目标来自独立验收。旧用例先等写完再点回指定位置，或者等聚焦稳定才打字。新用例在返回前打两字、返回后打三字，既查首笔文档的选区，也查屏幕、保存正文和撤销。不做、禁写、永远不挪、晚一帧挪都过不了。反向还要验证人接手后光标不动。没有发现修对后应当放宽的判据。

### 5. 这一整块归谁

这一整块：画布文字卡一次主动写入，下一次输入落在哪。
视线跟随归 `src/workbench/generationCanvas/nodes/render/TextWriting.tsx:47` 的 `useStickToBottom`。定稿时只交接选区，保留它已经跟到的地方和创作者亲手翻到的地方。
归谁：ProseMirror State 1.4.4 [Transaction.setSelection](https://github.com/ProseMirror/prosemirror-state/blob/master/src/transaction.ts)，TipTap 3.35.2 [一次命令链提交](https://tiptap.dev/docs/editor/api/commands)。本地唯一入口 `src/workbench/common/useNomiRichTextEditor.ts:143`。
我们哪里绕开了它：`src/workbench/generationCanvas/nodes/textProcessRun.ts:76` 写后再发请求，`src/workbench/generationCanvas/nodes/nodePromptFocus.ts:69` 到下一帧才处理。编辑器本来就用 replaceChanged 只改不同的一截，保留没动过的选区。它还不知道这是创作者刚刚按下的续写。

L1 [CodeMirror](https://github.com/codemirror/state/blob/main/src/transaction.ts) 和 ProseMirror 都把选区放在文档变更里。L2 [BlockNote](https://github.com/TypeCellOS/BlockNote/blob/main/packages/xl-ai/src/AIExtension.ts) 接受生成结果时按一次撤销处理，打开 AI 菜单会停用编辑。这里只取撤销原则，创作者仍能输入。L3 [TipTap TrailingNode](https://github.com/ueberdosis/tiptap/blob/main/packages/extensions/src/trailing-node/trailing-node.ts) 会在表格等块后自动补段。让 ProseMirror 在同次提交、视图更新之前，按补段后的文档定位置。只有谁按下、谁接手是 Nomi 的规则。

### 6. 三条路

| 路 | 做法与代价 | 风险与判断 |
|---|---|---|
| 补事件 | 仍在任务返回后挪，监听更多事件 | 第一个字仍会落错 |
| 换做法 | **选这条**。正文和选区在一次 ProseMirror 更新中完成，接手即取消，删掉后发请求 | 需守住自动补段、快捷发送及旧有撤销 |
| 删跟随 | 只删完成时的聚焦 | 不再切开，但每次都得先点一下。无需迁移存档 |

### 7. 创作者的取舍

点了续写就能继续打字，自己改了主意就以自己的位置为准。没有多一步确认，也不改变已存的文字。

## 特征测试清单

`src/workbench/generationCanvas/nodes/render/TextDocumentNode.browser.test.ts` 中的「续写落字当下就接着写」「往正文里落字，键盘在哪还在哪」和「退格只归正文」。无按键的直接输入和普通键盘分别测，真实输入法另走 Windows 窗口。写着时点击预览、选中改写与撤销分步沿用原有判据。

## 2026-12-25　要求框的下一次输入

快捷键启动写作后，保持要求框的焦点还不够。下一次输入读取的是框里的文本。若输入事件结束时框里还是旧字，后面的按键会盖掉刚打的字。固定画布上一帧的节点，从「短」开始逐次输入「一」「点」。改前第一笔结束时框里是「短」，节点是「短一」，第二笔之后节点是「短点」。把「一点」一次插入会漏掉中间这一步。

### 先查别人

[React 文本域](https://react.dev/reference/react-dom/components/textarea)要求同步交回当前值。[React 的受控值恢复](https://github.com/facebook/react/blob/main/packages/react-dom-bindings/src/client/ReactDOMTextarea.js)使用最近一次提交的属性。本地 React DOM 19.3.1 的 restoreStateOfTarget 也调用 updateTextarea。Zustand 4.5.7 已用[外部状态订阅](https://react.dev/reference/react/useSyncExternalStore)，画布的 selectCanvasNodeById 现成可用。核对日为 2026-12-25。

复查 2026-09-21 的编辑器旧值回写问题。这次是原生输入框，延后发送会阻断连续输入，组件再存一份要求会跟撤销和外部改稿冲突。选用同一节点的同步订阅，输入框与发送条件一起读它。文字卡和列表详情共用输入组件，预览和正文不改。验收在两次 input 结束时各读一次框和节点，再由外部改写和清空。只验最终焦点或整段输入都不够。

## 2026-12-25 独立验收 12b 补查引导写稿

目标是看见示例逐字写在一篇新稿上，随时能停，回到稿子能一键撤销整段、一次重做。原有文稿一个字都不能变。旧版真窗写完五段，撤销灰掉。真实浏览器测试在甲乙两篇旁播放“海边”、空行、“日出”，结果额外出现六篇，包含四份以“海边”结尾的中间稿。原测试把三段写进已打开的 A，且冻结时钟，无法抓到这次问题。

从 e61a5be893 到 cb8e456324，前者按帧建稿，后者按写入方给历史分组。setWorkbenchDocument 对新号追加，WorkbenchEditor 随编号重建。按 [Tiptap 撤销设置](https://tiptap.dev/docs/editor/extensions/functionality/undo-redo)与 [ProseMirror 实现](https://github.com/ProseMirror/prosemirror-history/blob/master/src/history.ts)核对本地 3.35.2 与 history 1.5.3，同一写入者的相邻编辑仍会在相隔 500 毫秒后另开一步。调大这个全局间隔会把别的编辑并到一起。删掉按帧建稿的入口，给一篇示例一个写入起点。普通键入、正文其他写入、分镜和画布保持原规则。已产生的旧稿不清理，无法可靠判断哪些被创作者接着改过。

守在真实回放入口。验旧例时核对两篇切换各自的撤销，再验引导有可见前缀、换行暂停超过一秒、完整正文只进一篇、一步撤销和重做，原来的甲乙两篇都要原样。2027-01-08 复查，有一次混篇或拆步就重开。

首轮把稿子数量修为一篇，跨段撤销仍留“海边”。上段末字和新增整段在文档树上隔着段落结束符，单改写入时间仍不相邻。只有引导的短示例在同一个正文范围内回放，普通输入和外部改稿仍按最小差异替换。
