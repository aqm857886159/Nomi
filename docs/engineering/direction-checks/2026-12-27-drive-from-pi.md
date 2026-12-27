# 方向检查：助手一轮话怎么跑

**这一处的全图在哪**：表外。创作者说一句话 → `laneHost` 收下存盘 → `laneHostDrive` 跑一圈（发请求、接工具、重试、太长就整理、停）→ 界面照会话记录投影。不改工具的名字、参数和说明，和模型面那处交接不算同一处。

## 0. 一句话根因

创作者的话和进度记录存成了 pi 不认识的样子，pi 自带的那一圈就看不见它们；于是我们另写了一圈，pi 每修一处，我们这圈都要自己再补一次。

## 1. 归类表

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `56b98184e5`、#2407、#2414 长对话整理三次改 | 整理要自己先把 `nomi.input` 翻成 pi 认识的样子，线也自己定 | 圈在我们手里 |
| `cc3dad4650`、`d75e74518f` 被拒的工具和失败计数 | 自己的圈里，拒绝、失败、重放各走一条路 | 圈在我们手里 |
| 2026-12-24 试接 `AgentSession` 判不行 | 老对话直接打开是空的，创作者的话到不了模型 | 存成了 pi 不认识的样子 |

## 2. 为什么这一类会一直出现

两处都在我们这边。人说的话用了自造角色 `nomi.input`，pi 的 `convertToLlm` 不认识就丢（`dist/core/messages.js`）；进度便签写成不挂在对话上的条目，pi 把文件最后一行当对话末尾，打开就是空的（`dist/core/session-manager.js` 的 `_buildIndex`）。样子不对，就只能一直用自己的圈。铁律 ⑩ ⑪ ⑫ 不适用：不涉及参数、可选项或点击目标。

## 3. 不改结构的话接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| pi 改了整理或重试，我们这圈照旧，要另修一次 | 升级 pi 后看 `laneHostDrive.mts` 要不要跟着改 |
| 任何用 pi 原装读法打开这份对话的地方，都看不到人说的话 | 用装好的 `SessionManager` 加 `convertToLlm` 直接数，老样本是 0 句 |

## 4. 靶子独立性检查

「人说的话有几条」从文件原始行里数，不经过我们的代码；对照的是 pi 原装读法和界面投影两路。只看我们自己那一路，什么都不改也是绿的，因为自写的翻译把问题盖住了。

## 5. 这一整块归谁（P0）

这一整块：助手一轮话怎么跑，以及这一轮的话和记录怎么存
归谁：pi 1.10.0 的 `AgentSession` 和 `SessionManager`（https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/sdk.md）；带附加数据的话用它的 `custom_message`（https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/session-format.md）
我们哪里绕开了它：electron/shared/agentLane/laneInputMessage.ts 自造 `nomi.input` 角色；electron/agentLane/laneSession.mts 的 `appendDetachedCustomEntry` 把便签挂在对话外；electron/agentLane/laneHostDrive.mts 直接用 `pi-agent-core` 的 `Agent` 另写一圈，electron/agentLane/laneContextBudget.mts 自己调整理

自写登记：`lane-host-seams`、`lane-session-io`、`lane-context-config`。

**成熟实现对照**
- L1：不涉及跨行业协议。
- L2：[pi `agent-session.ts`](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/agent-session.ts)：一圈自带发送、重试、整理、停；要加自己的规矩就挂扩展口（`tool_call`、`message_end`、`context`、`session_before_compact`）。
- L2：[pi 官方扩展样例](https://github.com/earendil-works/pi/tree/main/packages/coding-agent/examples/extensions)：点头、拦路径、自定义整理都是扩展，不改圈。
- L3：不涉及界面。

自写只留领域约束：花钱前点头、不知道花没花钱先去查、创作者撤回的话原样还给输入框、旧图按体积去掉。

## 6. 三条路

| 选项 | 做什么 | 代价 | 同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 圈留着，pi 修一处我们抄一处 | 每次升级都要对一遍 | 会，从没抄到的那处出现 | 中 | |
| 换一种做法 | 先把话和便签存成 pi 认识的样子，再把圈换成 `AgentSession`，我们的规矩挂扩展口；老文件只在内存里改口 | 碰老对话，要用真的老数据试；改口靠 pi 交出来的是活对象，升级时有测试盯着 | 不会：没有第二圈，也没有 pi 不认识的话 | 中 | 是 |
| 删掉 | 不留自己的规矩，全用 pi 默认 | 花钱前不问、重开后说不清花没花钱 | 会，换成花错钱 | 高 | |

2026-12-24 判过一次不行，当时的四条理由现在怎么样：老对话和创作者的话丢，从存法上改掉了；`tool_call` 的中止信号从 `ctx.signal` 拿得到，按停时点头卡一起收；余额不足由供应商那层先归一，只发一次；摘要不走 pi 自己那次调用，走 `session_before_compact` 里我们那一次，输出上限照给。后三条各有一条测试，用真的点头闸和真的供应商那层在跑（`electron/agentLane/lanePiSession.test.ts`、`tests/agent-runtime/lane-resilience.test.mts`、`electron/agentLane/laneCompactionOutputCap.test.ts`）。

## 7. 用户要权衡的核心

退回旧版的人，在旧版里看不到换过之后说的话；换来的是以后 pi 修好的，升个版本就有。

## 附：「现在整理」那一栏的英文按钮

提交钩子数到助手面板这个目录近 14 天修过很多次，所以单独看过：这一处不是旧毛病再犯，是这份请求自己新加的那一栏，还没进主干。根因是那一栏的网格列按内容撑宽，输入格不肯让，英文按钮就被挤出弹窗；弹窗也比拍板图窄 24 像素。改法是列宽跟着弹窗走（`grid-cols-1`），弹窗改回图上的宽度。样品原来的格子也矮了一截，把弹窗最下面一行截掉，所以加高；以后英文撑出去，云上改前改后那份对照会标出这三格变了。

## 特征测试清单

`electron/agentLane/laneOldConversation.test.ts`、`electron/agentLane/laneInputViewNormalization.test.ts`、`electron/agentLane/laneTraceRecorder.test.ts`、`electron/agentLane/laneDriveFailure.test.ts`、`electron/agentLane/lanePiSession.test.ts`、`electron/agentLane/laneWholeRequest.test.ts`、`electron/agentLane/laneStopSpending.test.ts`、`electron/agentLane/laneTidyCommand.test.ts`、`electron/agentLane/laneLateNote.test.ts`、`electron/agentLane/laneHostRecovery.test.ts`、`tests/agent-runtime/lane-v4-session-migration.test.mts`、`tests/agent-runtime/lane-history-compaction.test.mts`。
