# Agent 交给画布以后，聊天里的「生成任务」卡一直转圈（2026-12-18）

**这一处的全图在哪**：表外。相关概念主人 [chat.node-pointer](../concept-owners/chat.node-pointer.json)（聊天里指向画布节点、读节点自己的状态）；设计卡 [2026-12-18-agent-task-card-removal](../../plan/2026-12-18-agent-task-card-removal.md)。

触发：`fix-churn` 命中 `src/workbench/ai/lane/`、`src/workbench/ai/v4/`、`src/devlab/designLab/v4/`、`agentPanelV4.ts` 词典（14 天第 4 个 fix）、`laneProjection.ts` 一带（第 8 个），概念「Agent 面板流条目的身份」第 9 个。

### 0. 一句话根因

聊天里那张「生成任务」卡读的是计划 Run 自己的状态；D2 以后计划 Run 按设计永远停在草稿、真正在跑的是画布上的单镜 Run，卡读不到事实就兜底成「排队」，于是一直转圈。画布节点早就有这份状态，卡是它的第二个家。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 本次：pb05 走查 B 段，三镜在画布上都出了结果，聊天里两张任务卡还在转（main 上 7 条违反） | origin/main `electron/agentLane/laneDesktopTasks.ts:35-36` 把 `draft` 投成 `queued`；`src/workbench/ai/lane/laneViewModel.ts:229` 缺事实也兜底 `queued` | 一件事两个家：任务卡自己从计划 Run 推导一镜在不在跑 |
| 本次：直接生成档的收据下面一镜都挂不上 | origin/main `electron/agentLane/laneExtendedTools.ts:168` 起，`operationId` 逐支各写各的，整卡批准 / 全自动代答两支漏了 | 同一类的另一面：指向的身份不是一处给的 |
| 本次：交接中任务中心出现「等你处理：制作草稿」 | origin/main `electron/productionRun/productionRunRepository.ts:184` 用 `draftCardHidden`（只看出价开没开），没读付费卡用的 `awaitingSpendDecision` | 同一类：「在不在等人」两处各判 |
| 同目录其余 fix（流式重画、思考行、失败文字） | 各自不同 | 和本类无关，只因同目录被计数 |

### 2. 为什么这一类会一直出现

D2 改了计划 Run 的语义（永远停在草稿），但读它的三处投影（任务卡、收据身份、任务中心列表）各自按旧语义推导「这一镜在不在跑 / 在不在等人」，没人普查读它的人。任务卡这一路还是自己的一份状态：只要它存在，每改一次生成流程，就得有人记得回来同步它；它读不到时兜底 `queued`，坏的样子就是「一直转」，看不出是错的。pb05 本来能拦，但它不在任何夜跑或 CI 流程里，红了没人看。

三条铁律里落在 ⑫「点了=以为的」：创作者点「直接生成」，以为聊天里会看到三镜在跑、跑完变成结果；实际看到一张永远在转的卡。⑩ ⑪ 不涉及。

### 3. 不改结构的话，接下来会冒出什么（可验证预测）

| 预测 | 怎么验证 |
|---|---|
| 再改一次生成流程（例如批量交接、部分重跑），任务卡的状态再跟画布对不上一次 | 修后 `LanePart` 没有 `'task'`，`LaneTaskFacts` 删了；再想出一张读计划 Run 的卡，tsc 红 |
| 新加一种出价结局，收据又漏带 `operationId`，聊天里挂不上镜头 | 修后 `generateReceipt` 只在一处按「这一次出价有没有交出镜头」带 id；`laneExtendedTools.test.ts` 与 `laneGenerateReceiptChat.test.ts` 去掉它就红 |
| 任务中心和付费卡对「等不等人」再说两件事 | 修后应用内 Agent 草稿只读 `awaitingSpendDecision`；`productionPendingSpend.test.ts` 的 `draftHiddenFromTasks` 四条，恒 true / 恒 false 各红一条 |

2027-01-18 复查：任一条重现就重开。

### 4. 靶子独立性检查

- 判据是创作者在三个时刻看到的东西（交接中任务中心没有「等你处理」、三镜在飞时聊天三行都在生成、全部完成后三张缩略图且没有转圈），走查规则写在 `tests/ux/full-walk/rules.mjs`，在 main 上先跑红。复现走查是本线写的，合并前另派独立验收线。
- 没有「修对了反而掉分」的先例。

### 5. 这一整块归谁（P0）

这一整块：Agent 把镜头交给画布以后，每一镜生成到哪一步（聊天、画布、任务中心三处显示）。
归谁：每一镜的状态归画布节点，聊天里由节点指向读它（`src/workbench/ai/pointer/nodePointerFace.ts:39` `nodePointerFace`）；「这份计划在不在等人」归 `electron/productionRun/productionPendingSpend.ts:86` `awaitingSpendDecision`。
我们哪里绕开了它：origin/main `electron/agentLane/laneDesktopTasks.ts:32-56`（`project` 从计划 Run 另投一份状态）、`src/workbench/ai/lane/laneViewModel.ts:227-229`（`taskCardFor` 兜底 `queued`）、`src/workbench/ai/v4/AgentPanelV4Cards.tsx:55`（`V4TaskCard` 画转圈）；任务中心 `electron/productionRun/productionRunRepository.ts:184` 用 `draftCardHidden` 另判。

### 6. 三条路对比表 + 推荐

| 路 | 做法 | 同一类还会不会出现 | 代价 |
|---|---|---|---|
| 沿原方向修 | 任务卡改读画布单镜 Run，把多个 Run 的状态拼回一张卡 | 会：卡还是第二个家，下次流程再改还要同步 | 要新写跨 Run 聚合，状态和画布再对一次账 |
| 换一种做法 | 删掉任务卡，聊天里只挂节点指向（现成的 `GenerationReceiptPointers`），任务中心读付费卡同一条判据 | 不会：聊天里没有能表达「计划 Run 状态」的类型 | 任务卡上的「采用候选」随卡删（D2 后候选恒空，本来就点不出东西）；旧会话里的 `nomi.ui.task` 投影时跳过 |
| 删掉 | 同上 | 同上 | 同上 |

推荐：换一种做法（删任务卡）。依据 `docs/design/nomi-design-system.md` §1.0「一个东西一个家 / Agent 只指路」；同类产品的做法见设计卡 ★0（GitHub Copilot CLI `/delegate` 交接后只给链接，进度在干活的那一方看）。
