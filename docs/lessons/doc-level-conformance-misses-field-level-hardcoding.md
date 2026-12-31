# 文档级对照拦不住代码级硬写

> 📎 教训 · 首次记录 2026-09-07 · 状态：现行（原来有一道检查守着，2026-12-27 删：一个月没抓到过一次）
> **触发场景**：刚交了一份框架调研 / 四列表 / 参考实现逐层对照，准备说「这个框架接好了」；或者要引入、升级任何框架 SDK 的新一层。

**结论**：框架研究的交付物必须下沉到**字段**这一级。文档级的对照（四列表按能力走、逐层对照按层走）最小单位都是「一块能力」，**它们结构性地看不见一个被硬写的字段**。接框架时，我们写死或偏离默认的字段逐个写一句理由。

**为什么会踩**：

2026-09-07 早上刚交了 pi 的参考实现逐层对照（`docs/research/2026-09-07-pi-reference-implementation-conformance.md`），九层四列都填满了、`没想到` 清零。同一天用户随口问了一句「工具的执行模式是怎么定的」，才发现：

- `electron/agentLane/laneTools.mts:175` 给**所有** lane 工具硬写 `executionMode: 'sequential'`；
- 而 pi 的 `AgentHarnessTool.executionMode` 是**逐工具可选**的（`node_modules/@earendil-works/pi-agent-core/dist/types.d.ts:351-359`，omit 时才落到全局默认）；
- 更刺眼的是：隔 5 行的 `replay` 已经改成从 `effects.mutates` 派生了（`laneTools.mts:180`）。**做对的和做错的写在相邻两行**。

两份文档级交付物一个字都没拦住，因为它们的粒度不对：「工具」这一层，我们**确实**接了 pi 的工具协议——层是对的，字段是错的。

同族的第二条：`<ReactFlow>` 没设 `minZoom`/`maxZoom`，而 `GenerationCanvasReactFlow.tsx:353` 手写 `Math.min(3, Math.max(0.2, …))` 钳缩放。结果是**按钮缩放能到 0.2、滚轮缩放只到 0.5**——同一条上下限两个值（R14.1），本地手感上几乎察觉不到。

**怎么用**：照 [`engineering-rules.md`](../engineering-rules.md) R5.4 第 3 条。翻代码时看两样：给所有实例写了同一个值、而上游是逐个可选的；同一条上下限写了两个值。

**出处**：2026-09-07 `electron/agentLane/laneTools.mts` 的 `executionMode`。为它立过一道检查，一个月没抓到过一次，2026-12-27 删了。
