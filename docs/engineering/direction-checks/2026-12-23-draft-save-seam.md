# 全图：改了一下，到关掉再打开还是那样（交接处 `draft-save`）

**结论**
1. 内容由渲染层定、落盘由主进程定，中间是「整份项目重写」。谁漏抄一个字段，下一次保存就把它从盘上抹掉，而且没人提示。
2. 会丢的地方有四处：时间轴和文稿读不懂就静默变空（§1 ②）；画布上不认识的节点整个消失（§1 ⑥）；项目顶层不认识的字段被剥掉（§1 ②）；两个写者读—改—写时后写的盖先写的（§2）。
3. 打开不动就关：当初量到的两处触发已经断开，普通项目读代码看不到还会写；仍有几种设计上会写的情况（§3）。
4. 14 天里的 7 次「修补」只有 2 次真在修存盘，另外 5 次是登记表、住错目录和合入前就撤回的提交（§4）。
5. 老在这儿坏，是因为「项目里有哪些字段」手写了五处，盘上的写者又不止一个，还不比对版本。

> 2026-12-23，只画图、不改代码。行号基准 `origin/main` 1edf6f8afe；标「新内核」的是还没合入的 `feat/timeline-follow-shot`（84d6da226b）。
> 全部是读代码得出，没有跑测试、没有开真窗；拿不准的写「没核」。登记处：`docs/engineering/seams.json` 的 `draft-save`。
> 目录简写：`P/` = `src/workbench/project/`，`G/` = `src/workbench/generationCanvas/`，`W/` = `electron/workspace/`，`E/` = `electron/projects/`，`C/` = `electron/capabilityCore/`。

## 1. 一路上的站

| # | 站 | 输入 → 输出 | 认不出的字段 | 失败时创作者看见 |
|---|---|---|---|---|
| ① | 界面状态 → 一份投影：`P/workbenchProjectContent.ts:13-32`，会话再加两项 `P/workbenchProjectSession.ts:13-20` | 两个 store → payload 对象 | 只抄列出来的字段，没列的丢 | 无提示 |
| ② | 归一：`P/projectRepository.ts:313-381` 调 `P/projectNormalize.ts:169-311` | payload → 干净的 payload + 不合格项清单 | 见下方「② 细看」 | 不合格项先写隔离区，写不成就不保存并报错（`P/projectRepository.ts:260-277,358-362`） |
| ③ | 送主进程：`E/projectsIpc.ts:96-107` | 记录 → `{ok}` 或 `{ok:false, reason}` | 原样过 | 按原因出一条提示（`P/projectOperationFailureText.ts`）：没能保存、写入被拒、磁盘已满、被别处占用等 |
| ④ | 写盘：`W/workspaceRepository.ts:465-543` | 记录 → `.nomi/project.json` | 记录层留着（`W/workspaceManifest.ts:404` 附近合并旧文件）；payload 整份换掉，主进程不校验（`W/workspaceTypes.ts:61-68`） | 同 ③ |
| ⑤ | 读回来：`E/repository.ts:256-270` → `W/workspaceManifest.ts:570-627` | 文件 → 记录 | 原样过；主文件坏了从备份恢复（`:640-710`） | 都坏了才报打不开 |
| ⑥ | 归一、迁移、进界面：`P/projectPersistenceService.ts:130-202`，画布再过 `G/store/canvasSnapshotNormalizer.ts:124-178` | 记录 → 两个 store | 同 ②；画布见下方「⑥ 细看」 | 有隔离项出提醒（`:200`）；其余静默 |

**② 细看：同一站里，各块待遇不一样**

| 哪一块 | 认不出的字段 | 整块读不懂 |
|---|---|---|
| payload 顶层 | 丢（固定清单 `P/projectNormalize.ts:299-310`，骨架 `P/projectRecordSchema.ts:55-81` 也剥） | 抛错，整份不存（`:170-174`） |
| 时间轴（main） | 丢（`src/workbench/timeline/timelineMath.ts:139-160` 按三条固定轨重建） | **静默变空，下一次保存盖掉原件** |
| 时间轴（新内核） | 整条轨、类型不符的片段、字幕、转场留着；轨、片段、顶层多出来的字段丢（`src/workbench/timeline/kernel/timelineSavedForm.ts:161-255`） | 同上（`tracks` 不是数组就当空） |
| 文稿 | 丢（固定五个字段 `src/workbench/workbenchTypes.ts:194-203`）；不认识的内容块只留文字（`:150-192`） | **静默变成空文稿，下一次保存盖掉原件** |
| 分镜设计、分类、待删素材、版式 | 剥掉 | 逐项进隔离区，有提醒 |
| 旧分镜方案 | 丢 | 只打一行日志（`P/projectNormalize.ts:256-276`），不进隔离区 |

隔离区只管四类，时间轴和文稿没有接进去，这是写在注释里的现状（`P/projectRecordSchema.ts:56-67`）。

**④ 细看**：按项目排队（`:440-448,471`）→ 清单锁和暂存事务（`:476`）→ 核对项目身份（`:481-486`）→ 修订号加一、payload 整份换（`:488-498`）→ 轮换备份（`:499-525`，约 5 分钟或 20 次一份，`:462-463`）→ 替换主文件（`:526`）。
没有比对修订号，后写的赢。事务只管主文件和备份，没有写第三个文件的口子（`W/workspaceManifest.ts:51-61`）；事务里拿到的「当前内容」可能已改写过内嵌媒体地址（`:291-343`），不保证等于盘上字节；暂存用普通复制，中间崩溃不回滚（`W/workspaceManifestTransaction.ts:89-103,218-243`）。

**⑥ 细看**：节点里多出来的字段留着（`:153-160`）；**不认识的节点类型整个丢**（`:144-148`）；端点缺失的连线丢（`:178`）；画布顶层多出来的字段过一趟界面就丢（`G/store/generationCanvasStore.ts:208-217`）。都不提示、不隔离，下一次保存从盘上消失。迁移结果只放内存，第一次真改才落盘（`P/projectPersistenceService.ts:180-184`）。

## 2. 什么时候会写

| 时机 | 走哪条路 | 证据 |
|---|---|---|
| 自动保存 | 任一 store 的 `persistRevision` 涨 → 700 毫秒后整份存；同时只跑一份，只留最新一份排队。失败不自动重试，等下一次改动或冲刷 | `P/workbenchProjectSession.ts:191-267,320-334` |
| 切页 | 不专门存，靠自动保存 | 立即存的调用点里没有切页 |
| 关窗口 | 确认 → 立即存；存不成就提示并取消关闭 | `P/useProjectWindowLifecycle.ts:29-51`，`electron/windowCloseConfirmation.ts:84-112` |
| 退出 | 主进程等在途写入，最多约 2.5 秒 | `electron/main.ts:645-646` |
| 离开项目 | 立即存，失败就留在项目里 | `src/workbench/NomiStudioApp.tsx:612-` |
| 页面卸载 | 同一条队列，不会发两次 | `P/workbenchProjectSession.ts:308-319,345-346` |
| 点生成、出片回来、导演台等 | 立即存；失败只记日志 | 例 `G/nodes/NodeGenerationComposer.tsx:302,456` |
| 导入素材 | 文件先落项目素材目录，节点进 store 后自动保存 | 推断，没逐条核 |
| 应用内 Agent | 改 store，再走自动保存；自己不写项目文件 | 按函数名搜过，没逐条核 |
| 外部 Agent，项目开着 | 转给界面改 store，再自动保存 | `C/rpcServer.ts:152-159,305-399` |
| 外部 Agent，Nomi 关着；只改画布时，项目没开着也算 | 主进程直接读—改—写项目文件 | `C/gateway.ts:79`，`C/documentSurface.ts:47-63` |
| 设置、界面偏好 | 不进项目文件 | `src/ui/app-shell/shell/shellLayoutStore.ts:2` |

**有没有两条路同时写**：项目开着时没有，都汇到自动保存。剩两个窄口子：
- 后台结果写进「没打开的项目」时，用户恰好打开它（`G/runner/runProjectDelivery.ts:130-149`）；对没打开的项目删素材是渲染层整份读、整份存（`src/workbench/assets/deleteAssetResult.ts:108-120`）。
- 主进程有两把锁：画布读改写一把（`E/projectCanvasWrite.ts:12-20`），落盘一把（`W/workspaceRepository.ts:471`）。文稿直写两把都没包住「读」。读和写之间别人存过一次，就被旧的整份盖掉。

**另一处真丢内容**：Nomi 关着时，外部 Agent 往文稿里追加或插入，会把整篇压成纯段落，标题、列表、表格、加粗都没了（`C/documentSurface.ts:11-25,47-63`；要先经客户端确认，`C/mcpStdioServer.ts:169-173`）。读代码推出，没跑。

## 3. 打开不动就关，会不会写

当初 84 次里 78 次变了（`2026-11-13-open-writes-project.md`）。
- **已经断开**：Nomi 栏形态对齐现在只属于显示层，碰不到落盘口（`src/workbench/preview/editingPanelLayoutSlice.ts:128-181`）；空文稿的两种写法算相等，编辑器挂载不再触发（`src/workbench/creation/WorkbenchEditor.tsx:163`）。推理：自动保存只看修订号；恢复、重放事件尾巴、续查任务的临时状态都不涨它；基线取的是恢复之后的修订号，绑定时相同就不补存（`P/workbenchProjectSession.ts:352-353`）。守护是 `tests/ux/open-writes-nothing.walk.mjs`，夜跑会收它（`scripts/nightly-walk-selection.mjs` 收 `tests/ux` 顶层走查，它不在排除名单里），最近一晚绿不绿没核。
- **设计上仍会写**：有待删素材，清扫完写一次（`P/projectPersistenceService.ts:193-199`）；v0.20 那代项目补身份字段一次（`W/workspaceProjectIdentity.ts:151`）；老格式迁移、内嵌媒体地址改写（`W/legacyProjectMigration.ts:100,119`，`W/workspaceManifest.ts:528-534`）；在跑的任务查到真实结局。不合格项会写进隔离区，不改项目文件。
- **项目目录里别的文件**：当初每次打开都新增 Agent 会话文件和事件日志开场快照。读代码看，会话已改成用到才建（`electron/agentLane/laneWorkspace.mts:60-88`），开场快照改成跟第一批改动一起写（`G/events/canvasEventEmitter.ts:55-90`）；真窗没核。
- **没核**：窄窗。逃逸账本写着「窄窗夹栏宽仍会写一次」；现在的代码只有人亲手拖才按窗宽收（`src/workbench/workbenchStore.ts:391-395`，写口普查在 `src/workbench/preview/assistantWidthWriteback.test.ts`），看着已不成立，要真窗量一次才算数。

## 4. 那几次修补

| 提交 | 修了什么 | 哪一站 | 归类 |
|---|---|---|---|
| 8787a8606c | 页面卸载时，存盘前还在等读盘，保存没发出去 | ①→③、⑤ | 真存盘：时序 |
| 9d4b587432 | 加一个「画布范围戳」字段，投影、类型、骨架、归一、主进程两处直写都得改 | ①②④ | 真存盘：字段多处手写 |
| 436a89453d | 写盘比对修订号、文稿直写只动该动的部分 | ④ | 合入前已撤回，净改动为零 |
| 95f577c9a8 | 时间轴模块换目录 | — | 同上 |
| 82afc390e1、af676a67e3 | 字段归类表各登记一行 | ① 旁边 | 登记，与存盘无关 |
| 4345224616 | Agent 改文稿时的选区 | — | 文件住在 `P/`，不属于这一段 |

派工时数出 7 次；当天又合入 63f1dbb599（新文件默认只给本人读写），按同一数法是 8 次，属加固。
**一句话**：同一份「项目里有什么」在五处手写（投影、类型、骨架、归一清单、主进程直写），保存又是整份盖，所以每加一样东西、每多一个写者，就多一处会漏。

## 5. 该由谁说了算，哪些可以合掉

- **owner（可直接填）**：「项目文件里有什么，应当只由 `workbenchProjectContent.ts` 的投影加 `projectNormalize.ts` 的归一定；怎么落盘，应当只由 `workspaceRepository.ts` 的 `saveWorkspaceProject` 定。」
- **原审计列出的其他写入点**包括主进程的画布补丁（`E/projectCanvasWrite.ts:55`）、磁盘网关（`C/gateway.ts:79`）和文稿直写（`C/documentSurface.ts:63`）。
- **改名时保住后台刚交付的内容。** 读完整份项目后只改名字再整份存，仍可能把两步之间收到的图盖掉。桌面端 `P/projectRepository.ts` 的 `renameLocalProject` 只提交改名命令。`electron/workspace/workspaceProjectWrite.ts` 的 `stageWorkspaceWrite` 在锁内核对目标和原名，在当前记录上更新名称、草稿标记及提交元数据。正文保存另核所依据的修订号。
- **可以合掉**：
  1. 字段清单收成一张表，投影、类型、骨架、归一都从它来。做完，漏抄这一类就写不出来。
  2. 主进程只留一个「锁内读—改—写」入口，上面三处都走它，并取代画布那把锁。做完，旧的盖新的这一类就写不出来。
  3. 时间轴和文稿接进隔离区，与另外四类同一待遇。
  4. 存一次时间轴要换算两遍出、一遍进，可以只留归一那一遍。
  5. 桌面上走不到的「文件变了就重新加载」（`src/workbench/useWorkspaceEvents.ts`）可以删，网页端是否还用没核。
- **登记处**：前缀 `P/` 太宽，归类表和 `documentSessionPort.ts` 挪出去，计数才反映真存盘问题。

## 6. 时间轴要加的三件事，落在哪一站

| 要加的 | 最省的落点 | 会和谁打架 |
|---|---|---|
| 认不出的原样写回 | 只在新内核的换算文件，跟「没读懂的部分」一起走内存 | 打开一次要读两遍写一遍，存一次写两遍读一遍，所以换算必须反复做结果不变。只保到时间轴里面，payload 顶层的新字段仍会丢 |
| 版本号原样写回 | 同一个文件，跟时间轴本体走 | 不能算进「有认不出的」，否则版本号一变就出提示、留原文件 |
| 第一次改之前留一份原文件 | 主进程 `W/workspaceRepository.ts` 排队之内（`:471`）、事务之前（`:476`）：读盘上字节，用 `electron/jsonFile.ts:95-117` 原子写到新文件，写不成就不存 | 放进事务里做不到（见「④ 细看」）。「要不要留」只有渲染层归一时知道，得随记录带过去，先例是 `expectedBinding`（`P/projectRepository.ts:363`）；老格式项目那条路会把多带的标志写进文件（`E/repository.ts:288-294`），要先摘掉 |

三件事互不冲突，也不需要动自动保存、关窗和退出。

## 7. 之后已改

- 第 5 节「绕开它的」里，磁盘网关和文稿直写已经删掉，画布补丁和外部写入都改成在写盘队列里取现值再改；画布那把单独的锁也删了（见 `2026-12-23-outside-write-single-entrance.md`）。
- 「可以合掉」第 3 条的文稿那一半已做：读不懂或夹着不认识的块时，原样留一份在隔离区。时间轴那一半由另一条线做。
- 归类表仍住在 `workbenchProjectContent.ts` 里，按前缀切不出去，没有挪；`documentSessionPort.ts` 已不在 `draft-save` 的前缀里。
