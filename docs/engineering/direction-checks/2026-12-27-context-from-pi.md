# 方向检查：长对话什么时候整理、看过的画面留多久

**这一处的全图在哪**：表外。每条工具结果落进会话后走 `recordSupersededReadEdits`（图过线就从最旧的去），下一次请求前由 pi 的 `shouldCompact` 按 `laneCompactionSettings` 给的两个数判断要不要整理。不碰助手参数，和模型面那处交接不算同一处。

## 0. 一句话根因

什么时候整理、图太多怎么办，pi 和几家成熟助手都有现成的做法；我们却按张数、回合、画面版本、有没有缓存价各写了一条自己的规则，每补一条就漏出下一种情形。

## 1. 归类表

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `56b98184e5` 看画面只留 4 张 / 1 MiB | 五段画面看了三遍，一刀没剪 | 替模型定「该记几张」 |
| #2407 改成「本回合一张不丢，更早的按总量清」 | 一回合看 42 段就发 21 MB；5 段到 6 万 token 又被整理剩 3 张 | 加了例外，例外自己没有上限；整理线没一起动 |
| #2414 有缓存价才按窗口整理 | 没登记缓存价、没登记窗口的模型仍停在 6 万 | 按价目分岔，漏的那一支照旧 |

## 2. 为什么这一类会一直出现

规则写的是「哪种情况下不许丢」，而真正不能破的只有两件事：请求不能大到发不出去；没到这一步就别动模型看过的东西。用例外去描述，情形一多就有没写到的。铁律 ⑩ ⑪ ⑫ 不适用：不涉及参数、可选项或点击目标。

## 3. 不改结构的话接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 一回合看得越久，请求越大，最后发不出去 | 42 段、每张 50 万字节，量每次请求带多少图 |
| 换一个没登记缓存价的模型，五段画面又只剩三张 | 三种模型配置各开一次真会话，用量报 60,281 |

## 4. 靶子独立性检查

前两份 PR 的用例按各自的例外写，例外之外没有断言，所以都是绿的。这次的判据来自验收打回的两个数和依赖结果的一方：发给模型的那份里，图有多少字节、每段结论的文字在不在。旧用例凡是要整理才有意义的，都补断言「确实整理过几次」。

## 5. 这一整块归谁（P0）

这一整块：对话太长、图太多时，请求里留什么
归谁：唯一主人 electron/agentLane/laneContextBudget.mts:224；整理本身是 pi 1.10.0 的 `shouldCompact` / `prepareCompaction` / `compact`，去图落盘用 pi 的 `appendContextEdit`（https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/compaction.md）
我们哪里绕开了它：同一块两周里第三次修（#2407、#2414、验收打回），每次都在 electron/agentLane/laneContextBudget.mts 自己的裁剪上补：`laneCompactionSettings` 用自定预算和缓存价盖过 pi 按窗口整理的默认，`collectSupersededReadEdits` 里另有一支按回合和画面版本丢图。这次改成删

自写登记：`lane-context-config`。

**成熟实现对照**
- L1：[Gemini 内联图片](https://ai.google.dev/gemini-api/docs/image-understanding)按整个请求的字节限（20 MB），不按张数。
- L2：[pi](https://github.com/earendil-works/pi) 1.10.0：窗口减 16,384 整理，最近留 20,000；百万窗口的模型由 `compaction.modelOverrides` 单独调大留空。没有自动去旧图，一张图固定按 1,200 token 估，看不见字节。
- L2：[opencode `session/model-request.ts`](https://github.com/anomalyco/opencode/blob/dev/packages/core/src/session/model-request.ts)：图超过 25 MiB 从最旧的去，一次去到 15 MiB。
- L2：[Claude Code 更新记录](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md)：超过一次请求的上限才去旧图，并告诉模型这张看过了，免得反复重看。
- L3：不涉及界面。

能直接接的都接了：整理线、留多少、摘要、落盘都是 pi 的。看片的结果不进「同一份东西的旧读数」那一步：改片前后各看一次是对比。这一条认工具名 `preview_timeline`，因为工具目录里没有现成字段能写这件事，也不为它新加一套。按画面版本去图那条删掉以后，只为它服务的 `previewMetadataSchema`、`filmPictureSchema` 也一起删。只剩「按体积挑哪几张旧图去掉」约 15 行自写，因为 pi 没有这一步；pi 自己按 `maxRequestBytes` 去旧图时删掉。

## 6. 三条路

| 选项 | 做什么 | 代价 | 同一类还会不会出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 给「本回合不丢」再加一条上限，给没缓存价的再加一条线 | 每补一次多一支 | 会，从没写到的情形出现 | 高 | |
| 换一种做法 | 整理线只看窗口，用 pi 的默认；图过 10 MB 从最旧的去到 6 MB，只去图、留文字，没有例外 | 看二十段以上且每张都顶到最大时，最早几段只剩文字；没缓存价的模型长对话一步贵一些 | 不会：没有按模型、回合、版本分的支，漏不出下一种 | 低 | 是 |
| 删掉 | 连去图也不要，只靠 pi 整理 | 不写自己的代码 | 会，pi 看不见图的字节，42 段照样 21 MB | 发不出去 | |

## 7. 用户要权衡的核心

极长的片子，最早几段只剩文字结论、没有图；换来的是一直发得出去，中途不停下来整理。

## 特征测试清单

`electron/agentLane/laneSupersededReads.test.ts`、`electron/agentLane/laneCompactionBlindspot.test.ts`、`electron/agentLane/laneInputViewNormalization.test.ts`、`electron/agentLane/laneKeepsCreatorWords.test.ts`、`tests/agent-runtime/lane-context-budget.test.mts`、`tests/agent-runtime/lane-history-compaction.test.mts`、`tests/agent-runtime/lane-compaction-input-context.test.mts`。
