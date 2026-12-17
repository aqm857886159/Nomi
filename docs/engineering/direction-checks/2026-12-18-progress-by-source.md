# 节点进度按来源分栏、停止钮由运行声明（2026-12-18）

**这一处的全图在哪**：表外。相关概念主人 [canvas.run-progress-durability](../concept-owners/canvas.run-progress-durability.json)（进度只改内存、身份变化才标脏）；设计卡 [2026-12-18-progress-by-source](../../plan/2026-12-18-progress-by-source.md)。

触发：`fix-churn` 命中 `nodeRunOutcome.ts`（14 天第 5 个 fix）、`catalogTaskResolve.ts` / `generationRunController.ts`（第 7 个）、`src/workbench/taskCenter/`（第 10 个），概念「运行进度的瞬态观察与耐久事实」第 5 个。

### 0. 一句话根因

节点上那一份 `progress` 有好几个写入方（运行器的轮询、ComfyUI 的 ws 桥、本机处理、找回续查），每一个都整份替换；轮询每圈写一份不带百分比的「生成中」，就把 ws 刚报的百分比和 `comfyui-node` 阶段盖掉；停止钮又按 phase 名判断，于是跟着时有时无。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 本次：ComfyUI 生成时百分比和停止钮时有时无（`progressSourceOwnership.test.ts` 在 main 上 5 条红 3 条） | `createProgress` 整份替换（origin/main `runRecordHelpers.ts:31`），轮询每圈 `onProgress({ phase: 'generating' })`（`catalogTaskActions.ts:547`）盖掉 ws 桥写的 `comfyui-node` + 百分比；`canInterruptGenerationTask` 看 phase 名（`taskCancellation.ts:5`） | 一份状态两个人写 |
| #2051 `generation-idle` 走查：走查自己往 store 里写 `percent: 75`（`setNodeProgress(id, { ...node.progress, percent: 75 })`） | 走查替产品写进度，产品自己的轮询下一圈把它盖掉，走查绿红看时机 | 同一类的另一面（第三个写入方是测试） |
| ws 桥注释「setNodeProgress 是整体替换：必须带回 taskId」（origin/main `comfyuiProgressBridge.ts:44`） | 每个写入方都要记得把别人的字段抄回来，否则取消路径丢失 | 同一类：靠每个写入方自律保留别人的字段 |
| `4ccad68cc7` retain provider evidence across local polls | 本地轮询一报把供应商证据冲掉 | 同一类（写入面不同：运行记录） |
| 同目录其余 fix（任务中心排版、参考图准入、花钱身份等） | 各自不同 | 和本类无关，只因同目录被计数 |

### 2. 为什么这一类会一直出现

「进度」不是一个人的事实，是几个人各自知道的事实拼起来的：运行器知道「我走到哪一步、等了多久」，供应商知道「做到百分之几、第几个节点」，取消路径只在提交拿到回执那一刻才知道。原来把它们放在同一个扁平对象里、写的时候整份替换，于是谁后写谁说了算；要保住别人的字段，只能每个写入方自己记得「把别人的抄回来」（ws 桥的注释就是这么写的）。新加一个写入方、或者某个写入方少抄一个字段，就会再冒一次。停止钮从 phase 名推，等于把「能不能停」绑在了最容易被盖的那个字段上。

三条铁律里落在 ⑫「点了=以为的」：创作者看到停止钮去点，下一圈它就没了；看到 40%，下一秒变成没有百分比。⑩ ⑪ 不涉及。

### 3. 不改结构的话，接下来会冒出什么（可验证预测）

| 预测 | 怎么验证 |
|---|---|
| 再接一个会推进度的供应商通道（例如别的本地后端的 ws），它的百分比同样被轮询盖掉 | `progressSourceOwnership.test.ts` 第 1、4 条的形状；修后轮询的输入类型 `HeartbeatProgressInput` 带 `report?: never`，写不进报数栏（tsc 拦） |
| 新加一种能停的运行，停止钮要再往 `canInterruptGenerationTask` 里加一支阶段名或前缀 | 修后没有这个函数；能停 = 运行声明了 `TaskCancelRoute`，`requestTaskCancel` 的分派表按 `via` 穷举（漏一条 tsc 红） |
| 某个写入方换了一次运行却没带 runId，把上一次的百分比带进新一次 | `progressSourceOwnership.test.ts` 第 5 条；`mergeProgress` 按 runId 换底 |

2027-01-18 复查：以上任一条重现，就重开并找新的写入方。

### 4. 靶子独立性检查

- 判据是用户看到的两样：百分比在轮询几圈之后还在、停止钮点下去真的打断了那一次（断言 `comfyuiInterrupt` 被叫、参数是那次的 prompt id）。复现测试是本线写的，所以合并前另派独立验收线。
- 没有「修对了反而掉分」的先例。
- 靶子没错：#2051 的 `generation-idle` 走查（APIMart 真回包百分比那条路）修后仍要绿，防止「为了 ComfyUI 把真百分比砍掉」。

### 5. 这一整块归谁（P0）

这一整块：一次运行在跑时，节点上显示的进度（阶段、百分比、文案）和「能不能停、怎么停」。
归谁：我们唯一的主人：src/workbench/generationCanvas/store/runRecordHelpers.ts:mergeProgress（写）、src/workbench/generationCanvas/model/progressView.ts:progressView（读）、src/workbench/generationCanvas/model/taskCancelRoute.ts:taskCancelRoute（能不能停）。没有现成库管「一个节点的运行进度」，这是领域状态（`self-written.json` 的画布 / 按镜头花钱语义）；ComfyUI 的 ws 进度和打断按官方协议（https://docs.comfy.org/development/comfyui-server/comms_messages 的 `progress` / `executing` / `status` 消息，https://docs.comfy.org/development/comfyui-server/comms_routes 的 `POST /interrupt`「stop the current workflow execution」，2026-12-18 核过）。
我们哪里绕开了它：原来没有主人——origin/main `runRecordHelpers.ts:31` `createProgress` 整份替换，四个写入方各自拼整份；`taskCancellation.ts:5` 按 phase 名和任务号前缀推能不能停，`localTaskControl.ts` 的 `requestTaskCancel` 又按同样的三支各判一遍。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 轮询那一报「回包没带百分比就不写 percent」，createProgress 改成浅合并 | 几行 | 会。浅合并下谁写 phase 谁说了算，轮询的 `generating` 仍盖掉 ws 的 `comfyui-node`；停止钮仍看 phase | 低 | 否 |
| 换一种做法 | 进度拆成 `heartbeat`（运行器）和 `report`（干活的一方）两栏，各自整份由自己的通道写，`mergeProgress` 只换输入那一栏；身份字段（runId / taskId / cancel）在两栏之外、同一次运行里保留；读的人都经 `progressView`；停止钮由运行声明的 `TaskCancelRoute` 推出，`requestTaskCancel` 按同一个函数分派 | 改 4 个写入方、约 15 处读者和 21 个测试文件；`catalogTaskActions.ts` 拆出轮询文件 | 不会。输入类型三选一互斥，轮询那一报在类型上写不到报数栏；能不能停不再看任何会被覆盖的字段 | 升级前就在跑的旧记录没有声明，那一次不给停止钮（见设计卡 ★1c） | **推荐** |
| 删掉 | 不显示供应商百分比，只显示「生成中 · 已等 N 秒」 | 最小 | 不会再闪，但 APIMart 的真百分比也没了 | 丢掉 R5.1 要露的官方能力 | 否 |

### 7. 用户要权衡的核心

没有要用户拍板的：外观不变。相对 main 有两处差别，都报协调定：升级那一刻已经在跑的那一次不给停止钮（下次生成就有）；本机任务进入「正在保存」后不再给停止钮（main 上给，点了会在保存途中取消）。

独立验收第 1 轮退回的两处（2026-12-18）：
- 文本卡从点下生成到拿到流没有停止钮。上一版把「能停」声明在 `requesting`，以为前面只有不到一秒的 resolving；实际还有排队，推理模型出第一个字也要十几秒，等于把 main 上一直有的能力收掉。改成运行控制器在排队那一报就声明 text-stream：没发出去时停 = 撤回（执行者不走、请求不发），发出去以后 abort。类：**能不能停声明得比用户能看到「在跑」晚**——声明点跟着「谁手里有停的手段」走，而不是跟着「用户什么时候看到在跑」走。`textRunStopBeforeSend.test.ts` 钉排队、解析两段。
- 「这版 ComfyUI 只能移除排队任务」永远出不来：主进程回 `legacy`，渲染层判 `'queue-only'`，两边各写字面量、没有共用类型。类：**跨进程的结局名各写一份**。改成 `electron/shared/contracts/comfyuiCancelResult.ts` 一份类型，主进程、preload、桥、渲染层和测试 mock 都用它，写错名字 typecheck 红（反例已跑）。

## 特征测试清单（动结构前先锁住）

- `src/workbench/generationCanvas/runner/progressSourceOwnership.test.ts`：先在 main 上跑过，当时 5 条里第 1、2、4 条红（日志见 PR）；修后加第 6 条（正在保存时收回停的路），6 条全绿。
- 已有的 `localTaskControl.test.ts`（四条取消路径的收尾）、`canvasRunActions.idle.test.ts`（进度只改内存）、`taskCenterEntries.test.ts`（任务中心百分比与停止）修后照跑。
- `tests/ux/generation-idle.walk.mjs`（APIMart 真回包百分比）修后在本机跑一次。
