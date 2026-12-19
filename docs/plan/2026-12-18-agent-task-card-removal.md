# 设计卡：计划 Run 不再出 Agent 任务卡，聊天里每一镜由节点指向读节点自己的状态

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

```
改动名：删掉 Agent 面板「生成任务」卡整条分叉；直接生成的收据下面挂节点指向；交接已绑上的计划不算「等你处理」  线/负责人：L-pb05-b  类别：[长跑]
```

任务书：协调 pb05-b（选 (b)：计划 Run 不再出 Agent 任务卡，整条分叉删掉）。依据：`docs/design/nomi-design-system.md` §1.0「一个东西一个家 / Agent 只指路」（10-22 用户拍板）。

### 功能分类
- [x] 新界面 / 改交互
- [ ] 花钱
- [x] 长跑 / 可打断
- [x] Agent 行为
- [ ] 大数据量 / 画布 / 长列表
- [ ] 生成效果
- [x] 数据格式
- [x] 新增功能 / 性能

| 格 | 结论 | 证据 |
|---|---|---|
| ★0 先查别人 | ① **GitHub Copilot CLI `/delegate`**（同一件事做得最好的一家：聊天里把活交给后台的代理，它是现在最普遍的这类交接）· [delegate-tasks-to-cca](https://docs.github.com/en/copilot/how-tos/copilot-cli/use-copilot-cli-agents/delegate-tasks-to-cca)：「Copilot will provide a link to the pull request and agent session on GitHub once the session begins」，进度在 GitHub 上看，终端里不另起一张进度卡 · **确认了**「聊天里只留指向，状态归干活的那一方（画布节点）」，删任务卡。② **GitHub PR 的 Checks** · [about-status-checks](https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/collaborating-on-repositories-with-code-quality-features/about-status-checks)：PR 页上的每一行检查读的是检查运行本身，不是 PR 自己再算一份 · **确认了** 指向读节点（`nodePointerFace`），不从计划 Run 推导。③ **我们自己的旧路（坏先例）** · `src/workbench/ai/lane/laneViewModel.ts`（origin/main）`taskCardFor`：缺事实时兜底成 `queued`，读的是 D2 以后按设计永远停在 draft 的计划 Run，10-24 起一直转圈 · **改了**：整条删，不修兜底。出口：不涉及：没有新增、扩大或挪动挡人的保护；任务中心「等你处理」反而收窄到真有出价等人那一刻。 | 链接 / 文件行 |
| ★1 用户怎么用 | 当我让 Agent 起草 3 镜并交给画布直接生成时，我想在聊天里一眼看到每一镜在跑还是好了，以便放心离开去干别的、回来知道结果。步骤：1) 在 Agent 面板说「三镜：…，直接生成」；2) Agent 起草、交接（直接生成档不弹出价卡）；3) 聊天里那条生成收据下面出现 3 个节点指向，读节点自己的状态，显示生成中；4) 任务中心出现这一批的批次组，不出现「等你处理：制作草稿等待开始」；5) 3 镜跑完，指向变成结果缩略图，收据句说已生成，聊天里没有任何转圈。**不做什么**：不新画任何界面；不给计划 Run 再起一份状态；不改节点指向的外观（`nodePointerFace.ts` 不动）。**已知坑**：同一份草稿再出价是同一个 operationId，只在「这一次出价有结论（逐镜结局或已开跑）」那一张收据上带 operationId，整份收回 / 不用生成的收据不带，否则会挂两组。**真实任务**：A) pb05 走查 B 段（生成页直接生成 3 镜，替身供应商）；B) `stage4-switch` 走查（起草制作任务，冷启动后聊天如实说「等你审阅镜头草稿」）；C) 旧会话里存着 `nomi.ui.task` 的项目重开（`lane-retired-task-note.test.mts` 用真 lane 落盘）。**指标**：聊天与画布一致率 = 三个时刻里指向状态与节点状态一致的镜数 / 总镜数，目标 100%，量具 pb05 走查规则 `chat-pointers-miss-generating` / `chat-pointers-miss-result`；护栏：收尾后无限转圈动画数 = 0（`chat-spinner-after-shots-done`）；任务中心误报率 = 在飞时「等你处理」组出现次数 = 0（`handed-over-plan-awaits-user`）。 | `tests/ux/full-walk/playbooks/pb05-pause-resume.walk.mjs`、`tests/ux/full-walk/rules.mjs` |
| ★1b 连带界面 | Agent 面板：生成收据下面的节点指向组（`GenerationReceiptPointers`，已有组件）；收据句（`generation-receipt-line`）不变；任务中心：交接中的直接生成计划不再进「等你处理」，批次组照旧；画布节点、版本卡不变。中英文案：只删不加（`agentPanelV4.taskStatus` 等只服务任务卡的键随卡删）。 | `src/workbench/ai/lane/laneGenerateReceiptChat.test.ts` |
| ★1c 老用户 | **旧会话里的 `nomi.ui.task` 记录**：升级后投影时跳过（与旧的 complete / tools 笔记同一处 `continue`），不报错、不显示，盘上那一行不动，退回上一版还读得到；它本来就不进模型上下文（pi 的 custom entry 不进，只有 custom_message 进）——`tests/agent-runtime/lane-retired-task-note.test.mts` 用真 lane 落盘、追加旧记录、重开，断言投影没有它、出站报文没有它、盘上还在。**任务卡上的「采用候选」**：随卡删除；D2 以后计划 Run 没有产物，候选恒空，这个入口早就点不出东西；画布版本卡上的采用照旧。**在飞的生成**：不受影响，状态本来就在画布节点和任务中心。 | `tests/agent-runtime/lane-retired-task-note.test.mts` |
| ★2 谁说了算 | 每一镜的状态：画布节点，聊天里由 `chat.node-pointer`（`src/workbench/ai/pointer/nodePointerFace.ts#nodePointerFace`）读；聊天挂哪几镜：这一次出价的身份 operationId（`electron/agentLane/laneExtendedTools.ts#generateReceipt` 只在一处带）→ `laneViewModel` → `GenerationReceiptPointers`。任务中心「等你处理」：`electron/productionRun/productionPendingSpend.ts#awaitingSpendDecision`（经 `draftHiddenFromTasks`，`productionRunRepository.summarize` 唯一读者）。同一事实几处：每镜状态 1 处（节点）——删掉的任务卡是第二处；「等你处理」1 处（`awaitingSpendDecision`）——原来 `draftCardHidden` 按「出价没开」另判，是第二处。「1」靠什么保持：别处拿不到原料——`'task'` part、`LaneTaskFacts`、`nomi.ui.task` 写入口都删了，聊天里没有能表达「计划 Run 状态」的类型。没有靠东西消失猜意图。 | `node scripts/door-map.mjs nodePointerFace`；`git grep -n "awaitingSpendDecision"` |
| ★3 源头无错与单源演进 | ① 删类型：`LanePart` 不再有 `'task'`，`LaneTaskStatus` / `LaneTaskFacts` / `LANE_TASK_NOTE_TYPE` / `appendTaskNote` / `onTaskCreated` 全删，任何地方再想出一张读计划 Run 的卡，tsc 就红；投影跳过旧记录用一个常量 `LANE_RETIRED_TASK_NOTE`（`laneLegacyNote.ts`），不留读它的代码。任务中心的判据改成调用唯一主人 `awaitingSpendDecision`，外部宿主（MCP）照旧走 `draftCardHidden`。复用：节点指向组、收据句都是现成组件，不新画。② 旧决定：任务卡（2026-09 stage3d 起，读制作 Run 的事实）——D2（a4b723c84）把计划 Run 改成永远停在 draft、真生成走画布单镜 Run 以后，这张卡的数据源失效，今天不再服务长期价值，删掉；`agent-lane.task-card-facts` 概念登记同 commit 删，`production.run-known-budget` 的说明改成如实的话；词表基线里的 `LANE_TASK_STATUSES` 由词表门岗自动收缩删掉；L1 矩阵的 task 族（K1–K3）随卡删。 | `check:concept-owners`；`check:self-written`；`git grep -n "taskCardFor\|V4TaskCard\|LaneTaskFacts"`（应为 0） |
| ★4 全状态 | 交接前（出价等人，request 档）：出价卡照旧，任务中心「等你处理」照旧；交接中（直接生成，3 镜在飞）：收据下 3 个指向显示生成中 / 处理中，任务中心只有批次组；全部完成：指向显示结果缩略图，收据句「已生成」，无转圈；部分失败：失败那一镜的指向显示失败面（读节点），其余照旧；取消中 / 停止：读节点，节点停了指向就停；过期（代答期限过了）：任务中心要等下一次列表变更才刷新（残余，见下）；空：没交出任何镜（整份收回 / 不用生成）收据下不挂指向；能力不可用：不涉及（不新增要模型或外部资源的动作）。文案只删不加，`check:i18n` 过。 | 三个时刻截图（中英）；`check:i18n` |
| ★9 验收与回滚 | **验收清单（动手前定）**：1) 改写后的 pb05 在 main 上红（三个时刻各至少一条违反），本分支中英两轨绿，交接前 / 交接中 / 三镜在飞 / 全部完成四张截图中英各一套亲眼看过；2) 单测「交接落定 + 画布 Run 全部完成后 Agent 面板没有 queued / running 图标」在 main 上红；3) 反例「什么都不做」：投影放回 `'task'` 分支 + `taskCardFor` 的 queued 兜底（即 origin/main）→ `laneGenerateReceiptChat.test.ts` 红；任务中心照旧只看出价开没开 → `productionPendingSpend.test.ts`「直接生成档正把三镜交给画布」红；老会话不跳过 `nomi.ui.task` → `lane-retired-task-note.test.mts` 红；4) 反例「全部拦下」：`draftHiddenFromTasks` 恒 true → request 档「出价等人」用例红；5) 反例「指向不读节点状态」（在 `nodePointerModel.ts` 把生成反馈与制作状态置空，不动 `nodePointerFace.ts`）→ pb05 时刻 2 红；6) 反例：收据不带 operationId → 单测「出指向 ['op-7']」红；7) 受影响走查本机全跑：agent-thinking-rows、agent-ui-exception-states-runtime、pr720-language-switch-mid-session、stage4-switch、agent-real-user-conversation、production-flow-fixes（pause-settle、pause-resume-early）。**回滚**：revert 本 PR 的合并提交；旧会话记录没被改动，回滚后旧卡照旧显示（还是会转圈）。**残余**：`draftHiddenFromTasks` 读代答期限（`Date.now()`），期限过了列表要等下一次变更才刷新；设计实验室 agent-panel-v4 五格（v4-task-*）连基线删、三格（v4-flow-generation / v4-flow-preview / v4-dark）去掉任务卡，这一屏基线还没拍板（`calibration.json` 登记在册），CI 不比它的像素，结构检查一一对应过；板 FailureActionsOneTable 删了 `AgentPanelV4Cards.tsx` 那条 excluded（这个文件已不再引用错误条，留一句说明就成了列着一个不是引用方的文件），板指纹变了，需协调重签。 | `## 独立验收`；反例日志 |
