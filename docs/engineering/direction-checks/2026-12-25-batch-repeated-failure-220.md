# #220 方向检查｜六镜一起查，模型有几次纠错机会

创作者要按顺序剪入六镜。即使查素材全部未命中，Agent 也应拿齐六条指引，用画布节点继续剪辑。独立复盘基线 `5bc66f647a`，`fix-churn.mjs` 报告近 14 天 `laneRepeatedFailure.mts` 3 次、`laneToolInputBoundary.mts` 7 次、`electron/agentLane/` 58 次修复。

**这一处的全图在哪**　`seams.json` 中的 `agent-writes-params` 覆盖入口，通用止损表外。见 [失败边界](../concept-owners/agent-lane.tool-failure-boundary.json) 和 [上轮复盘](2026-11-09-agent-lane-retry-loop.md)。pi 发出一条 assistant 消息 → 入参拒收、执行结果、未知工具 → 连败计数 → 给模型的回执 → 下一条消息的工具准入 → 回合预算。

### 0. 一句话根因

一次决策能发出多次调用，计数器却把每个失败都当成模型已读过上次反馈、又试了一次。

### 1. 归类表

| 提交 / 问题 | 直接原因 | 类 |
|---|---|---|
| `9928230869` | 换错字段就另起计数，连续失败仍能空转 | 失败归哪个工具 |
| `429d1de701` | 原样重发与逐步改参共用上限，纠错机会不合适 | 失败参数如何比较 |
| nomi-collab #220 | 第五个不同参数失败就警告，第六个被当成无视警告，模型还没收到任何结果 | 哪些调用属于同一次决定 |

### 2. 为什么这一类会一直出现

设计时 `laneRepeatedFailure.mts:56` 的 `note` 只收单次结果，丢了所属消息。入参立即失败、执行结束和未知工具都能提前改变同批准入，混合成败还会受先后顺序影响。旧测试覆盖了收到警告后再发一批，漏了警告在批内产生的情形。

落在⑫ 点了＝以为的。结账看 `laneToolInputBoundary.test.ts` 的实际停点和 `editTimelineTool.test.ts` 的请求正文、镜头顺序。⑩ 参数一致性、⑪ 模型可选项不涉及。

### 3. 不改结构的预测

| 预测 | 验证步骤 |
|---|---|
| 同条消息重复相同错参会提前警告 | 连发两批，每批都含同一错参，比较第二、三次请求中的警告 |
| 同工具一成一败仍可能留下警告 | 先错一次，再把成功与同参失败在一批内调序，查警告和起草次数 |
| 未知名称也会截断后续任务 | 一批发六个未知名，再发合法起草，看是否执行一次 |

### 4. 靶子独立性检查

本线未参与前轮修补。实现线先写的 5 个用例在基线上全红，六镜用例只收到 1 次请求，预期 3 次。HTTP 夹具预设模型回复，用第二次请求中的六条指引和真实时间轴的六个来源 ID 交叉验证。旧案曾用 `it.fails` 固定故障，见上轮 §4。本次另保留跨消息停点断言，删掉止损也过不了。

### 5. 这一整块归谁（P0）

这一整块：一次模型决定的所有工具结果如何影响下一次决定。
归谁：批次归 [pi-agent-core](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts) 1.10.0（已装 `dist/agent-loop.js:161-185`），止损归 `electron/agentLane/laneRepeatedFailure.mts:103`。
我们哪里绕开了它：`laneHostDrive.mts:467,520` 已收到消息和整批结果，`laneToolInputBoundary.mts:120-138,204` 和 `laneTurnBudget.mts:51-54` 却逐调用写入并立即读取停点。

L1 直接用 pi 的消息和结果列表。L2 [Vercel AI SDK](https://ai-sdk.dev/docs/agents/loop-control) 按步骤结果判断是否继续。L3 其 [UIMessage](../../research/2026-09-06-mature-agent-products.md) 分开步骤和工具项，逐项保留回执。按 [自写登记](../self-written.json) 保留 `lane-repeated-failure` 的付费重发止损和 `lane-tool-input-boundary` 的镜头参数拒收。pi 能直接按工具连续止损、统一提供结构化立即失败时分别撤掉对应适配。

### 6. 三条路对比

| 选项 | 做什么 | 代价 | 同类复发入口 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 调高上限 | 多耗模型请求 | 更大批次 | 真循环更晚停 | 否 |
| 换一种做法 | 按 §5 的 pi 消息分组，计数器按工具结算，未知名共用一组 | 等齐同工具结果再决定警告 | 共用结算后批内不会复发 | 需覆盖立即失败和乱序返回 | 是 |
| 删掉 | 仅删同参提前停点，保留渐进上限和逐条指引，旧会话无迁移 | 相同错误也可试五次 | 六镜仍会误停 | 重发增加 | 否 |

### 7. 用户要权衡的核心

同批每项都拿到正常回执，同工具有成功就清零，全失败只计一次，每组相同参数也最多计一次。跨消息同参 2 次、渐进 5 次发警告，模型收到后又调该工具才结束这一轮。

## 特征测试清单

- `electron/agentLane/editTimelineTool.test.ts` 钉住六条指引和六镜落位。
- `electron/agentLane/laneToolInputBoundary.test.ts` 覆盖 §3、跨消息停点和用户继续。
- `electron/agentLane/laneRepeatedFailure.test.ts` 保留 A3 无关成功不清零、A6 同参重复的旧案。
