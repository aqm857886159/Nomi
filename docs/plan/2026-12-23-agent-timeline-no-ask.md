# 设计卡：Agent 改时间轴不再先问，改完看得见、一键撤得回

- 状态：🚧 已实现，待另一条线验收。
- 拍板：`D-1222-timeline-edit-no-ask`。时间轴改动不花钱，改完高亮、一键撤销，所以不用先问；花钱和导出照旧每次问。

```
改动名：改时间轴不先问    线：I-timeline-no-ask    类别：[新界面]（聊天回执多一个「查看」、预览页改动段高亮）
```

## 先查别人

1. **Claude Code 的检查点（做得最好的一家：直接改，退路按「一句话一轮」给，不按单次写入给）** · [Checkpointing](https://code.claude.com/docs/en/checkpointing) · 每条开启一轮的消息建一个还原点，退一次退掉整轮；它自己写明「还原会丢掉别人在还原点之后做的改动」 · **改了**：一轮里几次写入合成一步撤销；手改过以后不替创作者还原（它会盖掉，我们拒绝并指向 ⌘Z）。
2. **MCP 规范的工具确认** · [Tools](https://modelcontextprotocol.io/specification/2025-06-18/server/tools) · 「应当始终有人在环、能拒绝调用」，对操作给确认提示（SHOULD，不是 MUST）；界面要清楚标出调用了什么 · **确认了**：外部 Agent（MCP）改时间轴照旧先问，花钱、导出、删除照旧先问。**我们哪里绕开了它**：应用内 Agent 改时间轴不再先问，换成事后三样：改动段高亮、回执逐条列出、一下撤回整轮；随时能点停止。
3. **我们自己的外部确认通道** · `electron/capabilityCore/rpcServer.ts:334` 的 `planConfirmed` 按工具名认，不读能力契约的 `requiresPlanReview` · **确认了**：删掉时间轴的先审声明不会连带放开外部 Agent。
4. **撤销历史** · `src/workbench/history/historyMiddleware.ts`（zundo，已装） · 一步 = 一帧，可以只换栈顶那帧的记录 · **确认了**：合并整轮不用另写撤销栈。

5. **zundo（已装 2.3.0）源码** · [temporal.ts](https://github.com/charkour/zundo/blob/main/src/temporal.ts) · 一次写入压一帧，`undo(steps)` 能退几步，没有把几次写入并成一步的接口 · **改了**：整轮合并在我们自己的历史层做（换栈顶那帧的记录），不叠一层包装。

出口：不涉及：没有新增、扩大或挪动会挡住人的保护，这一刀是拿掉一道确认。

## 九格

| 格 | 结论 | 证据 |
|---|---|---|
| ★1 用户怎么用 | 当我让 Agent「删掉近景，后面接上」，我想话说完就改好、改了哪里一眼看见，不满意点一下回到原样。任务：① 剪辑页裁一段；② 画布页或文稿页让它改，在聊天里看清、跳过去、撤掉；③ Agent 改完我又手动改了，再撤销不能盖掉我的。不做：不改工具参数和操作种类、不改审批档位。已知坑：跳过去看和改动清单只在本次会话里有 | `tests/ux/agent-timeline-ops.walk.mjs`、`agent-timeline-receipt.walk.mjs`、`evals/agent-editing`（改动题零点击） |
| ★1b 连带界面 | 预览页：高亮加说明「时间轴上高亮的是 Agent 刚改过的地方」、收据提示「Agent 改了时间轴」带撤销。聊天：回执列出改了哪几处，带「查看」和「撤销」。模型回执：改动已生效、一次撤销退回整轮 | 走查截图；`agentResident.ts` |
| ★1c 老用户 | 存盘格式不变。以前的会话里「本会话允许」这类记录对时间轴不再有意义，也不读。退回上一版照样打得开 | 不涉及存量数据 |
| ★2 谁说了算 | 问不问只归 `capabilityApprovalPolicy.ts`；撤销只归时间轴历史栈；改了哪几处从历史栈那一帧和现在的时间轴现算 | `pnpm run check:concept-owners` |
| ★3 源头无错与单源演进 | 时间轴契约上直接没有先审声明这一格（`requiresPlanReview` 从契约类型里删掉），不是「声明了再放行」。分镜的逐次确认改成只列操作名。旧决定「时间轴按计划先审」不再服务创作者，同一提交删掉 | `git grep requiresPlanReview` |
| ★4 全状态 | 成功：改完高亮。失败：时间轴不变，Agent 收到原因。部分成功：不存在（整批原子）。取消中：停止后不再发新改动，已改的照样能撤。过期：手改过以后撤销被拒并指向 ⌘Z。空、加载、能力不可用：不适用，没有异步资源 | `timelineCapabilityTarget.test.ts` |
| 5 中途表 | 改动是一次同步落盘。停止：之前的改动保留、可撤。关窗、重启：时间轴已存盘；撤销历史和高亮随会话清掉。断网：时间轴改动不联网。连点撤销：第二次没有可撤的，什么都不动。都不花钱 | 人工 |
| 6 外部数据与失败 | 外部来源只有模型给的操作，照旧过 Schema 和内核校验；失败多记「哪种操作、什么原因」，只取固定词 | `timelineFailureRecord.test.ts` |
| ★7 性能 | 不是新功能：高亮只在时间轴内容或撤销栈顶变化时重算，播放头走动不重算；不加常驻轮询 | 人工（未单独量） |
| 8 真实条件 | 见 PR 正文验收证据 | |
| 拍板图清单 | 不适用：不新建界面，只在现有高亮层和回执行上接线，样子以 `docs/design/nomi-design-system.md` §1.0 为准 | |
| ★9 验收与回滚 | 验收：另一条线。反例见下。回滚：revert 这个 PR，数据不用回退 | |

## 验收清单与反例

| 反例（怎么改坏） | 该红的 |
|---|---|
| 什么都不做：时间轴契约还带先审声明 | `registry.test.ts`、`laneApprovalGate.undo.test.ts` |
| 全部拦下：时间轴写入不落盘 | `timelineCapabilityTarget.test.ts`、走查 |
| 全部放开：删画布、导出、花钱、改分镜任一个不问 | `capabilityApprovalPolicy.test.ts`、`laneApproval.test.ts`、`laneApprovalGate.undo.test.ts` |
| 一轮两次改动不合并 | `timelineCapabilityTarget.test.ts`「folds every write of one turn」 |
| 手改后撤销盖掉手改 | `timelineCapabilityTarget.test.ts`「refuses to undo over a later manual edit」 |
| 失败记录抹掉「哪种操作」或塞进自由文字 | `timelineFailureRecord.test.ts` |
| 渲染层收写入时丢掉轮次编号 | `surfacePortPreloadBridge.test.ts`、`agent-timeline-receipt.walk.mjs` |
