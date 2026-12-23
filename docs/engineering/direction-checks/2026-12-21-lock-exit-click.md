# 重发确认前谁能改写节点

交接处 `result-to-project` 的路径见 `docs/plan/2026-11-07-shot-result-ownership.md`。生成键经 `startGenerationFromComposer` 进入 `confirmAndRunNode`，主进程裁决后由 `SpendConfirmHost` 出卡，确认才进入执行器。

## 0. 一句话根因

首发需要立刻占位，但待取回的节点已经有自己的状态。把两者都当空闲处理，让一次还没决定的重发触发两次节点写入。

## 1. 两次交互的归属

| 现象 | 直接原因 | 类 |
|---|---|---|
| W1 首发没进度，见 0bd5c978db | 先等裁决 | 首发缺少即时反馈 |
| Nightly 50694832702 列表确认耗时 134.7、182.6 ms | 先占显示再撤回，详情与左轨收到两轮变更 | 确认和执行共用排队副作用 |

## 2. 为什么会漏

⑫ 点了＝以为的。原 F12 只在取消之后比记录，没检查打开前的中间写入。新特征测试在两个入口都录到 `queued → recoverable`。两次写都经过 `canvasRunActions.ts` 的持久化版本和事件通道。已知有多余工作，各段毫秒数尚需真窗测量。

## 3. 预测与复查

- 保留无条件占位，重发取消后节点内容即使完全相同，订阅者仍会看到两次更新。
- 一律取消占位，拦住首次裁决 IPC 时就看不到排队进度。
- 2026-12-28 复查下列单测和两条 late 走查，确认前节点更新为零，三面每次均在 100 ms 内可见。任一超标重开并按点击、裁决、挂卡与绘制分段排查。

## 4. 判据

既有走查从 pointerdown 量到可见确认卡的下一帧，另验取消、原任务取回、确认后第二笔提交。保留原预算和全部分支。

## 5. 归属

这一整块：原地单发的显示与重发确认
归谁：src/workbench/generationCanvas/runner/generationRunController.ts:439 管点击，electron/capabilityCore/canvasResendDecision.ts:108 管准入，runOwnOutcomes.ts:71 管执行占位。
我们哪里绕开了它：generationRunController.ts:468 在确认意图没有成立前占用旧任务的显示。

## 6. 选择

| 路径 | 影响 |
|---|---|
| 逐个视图做缓存 | 持久化和跨入口的多写还在 |
| 全部改等主进程判定 | 首次生成又会缺即时反馈 |
| 只允许空闲或成功节点的普通原地发送预占显示 | 采用。重发确认前保留旧状态，执行后沿用同一排队入口，老数据无需迁移 |

## 7. 取舍

有待处理任务的创作者看到原有的取回或失败操作，直接生成仍能马上看到排队，资金授权始终由主进程决定。

## 特征测试

`src/workbench/generationCanvas/runner/canvasSingleSubmitCharacterization.test.ts` 覆盖直发占位、重发与生成框的零写入、取回后新单被拒。`generationOpenRuns.test.ts` 覆盖确认、双击和取回竞争。
