# 设计卡：Agent 起草的分镜，锚和本镜关键帧真的进视频请求（第 1c 段终版：合议 16 条已落卡，未动码）

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

```
改动名：Agent 画布落地把锚和关键帧落成画布上的边，由画布发动机按边分波、按定妆门过目   线/负责人：L-agent-keyframe-ref   类别：[花钱][长跑][其他]
```

属于四类（花钱 + 长跑），又是新增功能，所以 ★0 和 9 格全填，★7 也填。
- 基线：`origin/main` = 121e0bd2a。
- 老版本对照：tag `v0.25.0`（提交 941eaf242）。
- 配套复盘：`/Users/aoqimin/Nomi-coord/tmp/keyframe-ref/direction-check.md`。
- 量具报告（L-keyframe-gauge）：`/Users/aoqimin/Nomi-coord/tmp/keyframe-ref/gauge-report.md`。

第一版卡默认执行方是批次调度器，这个前提在应用内主路上不成立。本版按画布发动机整份重写。调度器那一套挪到文末「外部宿主路径」一节，那里只记录，不在本系列里做。

## 第 1c 段：合议 16 条落在哪一格（协调逐条勾）

合议原文：`/Users/aoqimin/Nomi-coord/tmp/keyframe-ref/review/reconciled.md`。结论「改后采纳」。另加协调第 1c 段补的一条：价格只有一个主人。

| 条 | 要求（缩写） | 落在本卡哪一格 | 落法 |
|---|---|---|---|
| 1 | PR-0 不等样张先合，发版等等待态同版 | ★9 PR 表 PR-0 / PR-W 行、「发版捆绑」；「合议已定」表第 1 项 | PR-0 先合进 main；含 PR-0 的那一版必须同时含卡的等待态（PR-W） |
| 2 | 文稿路本系列不动 | §0 更正 1；★1c；「合议已定」表第 2 项；文末 TODO 草稿 | 不动；不对称进 TODO（见 2'） |
| 3 | 改判：PR-G 不为退回 v0.25.x 硬等一个发版 | ★9「发版捆绑」「PR-2 合并的前提」「退回老版本」；「合议已定」表第 3 项 | 删「PR-G 已在一个发版里」前提；四个 PR 可同版发，发版说明写退回 v0.25.x 的风险 |
| 4 | 外部宿主先免费探针证实，再拒封；文案走词典中英两份；做通的任务卡现在建 | ★2 不知道 5；★9 PR-0 ⑥；验收 #15；「外部宿主路径」节（含任务卡草稿） | 探针先行；码一个，人看的文案进词典 zh/en；任务卡草稿交协调登记 |
| 5 | 直接生成档停在定妆 | ★1 已知坑；★4；「合议已定」表第 5 项 | 接受；道具锚现在也算（见 14） |
| 5' | PR-0 合并前实测被拦的镜不会让卡记成「没发出去」退回 | ★1b (d)；验收 #25、#26、#33；待拍板表 E 项 | 手势档成立；**策略档不成立**：被拦的视频记 `not_sent`、出价退回，卡画成「没发出去 / 再试一次」。并进 PR-W，PR-0 只钉钱和可再交 |
| 6 | J4b 加定妆一步 | ★1 指标表 J4b 行；「先修靶子」；「合议已定」表第 6 项 | 转量具线 |
| 7 | PR-0 先做免费探针 | ★2 不知道 1；★9 PR-0 行 ⓪；验收 #10 | 探针不过不写其余 |
| 7' | 版本从内容一处推导；读到更高版本只读、覆盖全部写路径；反例 2 不降 1 | ★3「Run 版本从内容推导」新节；★9 PR-G / PR-1 / PR-2 行；验收 #16、#32 | 推导一处，三处共用；写口比的是**盘上读到的版本** |
| 8 | 首帧投影只留一个函数，两个调用方共用 | ★3「首帧投影一个函数」；调用方表 | 从 `buildShotRowNodes` 抽出 |
| 9 | 依赖单源：落地后边是真源；删边不补回；回执读边 | ★2「依赖单源」；★3 信封形状；★1b 回执；验收 #28、#29 | 回执读落地回报的边，放进 PR-0。连边规则用现成的落地指纹（`landedShotIntent.ts`）：Agent 这次加的连、删的拆、没变的不动，补上「改稿给已有镜加已有锚」；改稿命令要带锚 id |
| 10 | 「先只出首帧」作付费卡次要动作进样张，交用户定 | 拍板图清单；★1 勾选对齐 | 默认仍一次手势两波 |
| 11 | 过期的「新批量能力归语义调度器」随 PR-0 删 | ★3「删掉的」；调用方表 | 读码多找到两处同一句，一起处理（见待拍板表 C 项） |
| 12 | 「已有结果的首帧不重出」写明靠 `settledWithResult:"checked"` 并带测试 | ★1 勾选对齐；验收 #27；待拍板表 A 项 | **读码与字面相反**：`checked` 是「交过去的会重跑」。不重出的主人是出价范围，写清并给推荐 |
| 13 | 钱的最坏情况 = N 张首帧 + N 段不带首帧的视频 | ★7 钱 | 改写 |
| 14 | 写出道具锚不过定妆的依据，没依据就也走定妆 | §1.5 新节；§1.3、§1.4、★4、验收 #22、#31；待拍板表 B 项 | 依据只有「当时没有道具节点种类、为了不崩」，不算产品依据 → 道具也走定妆 |
| 15 | PR-0 建边只调用 `resolveMentionReference` / `edgeAdmission` | ★2「与其它线的先后」；调用方表 | 复核：只调用，不改 |
| 16 | 改完回 3 行 | 最终回复 | — |
| 价 | 价格只有一个主人（L-ux-spend PR-A）：一镜多少钱只走价目唯一主人（主进程按最终请求体报价；用户目录价那一支内部用 `deriveShotPrice`，D-1215-price-owner-by-request） | ★1b 付费确认；★2 唯一的家；★9 顺序；拍板图清单；验收 #17；待拍板表 D 项 | 首帧行、视频行报价都读它；整个关键帧系列排在 PR-A 之后 |

## 0. 协调这一轮的拍板，和我核完以后的更正

| 项 | 协调拍板 | 核完的结论 |
|---|---|---|
| (a) 两段批怎么落 | 采纳 A1。锚落成 character/scene 节点，走现成的定妆门。关键帧 + 视频一次手势、分两波。「只有关键帧也两段批」作废 | **照办**。依据见 §1.2。有两处更正，见本表下面 |
| (b) PR-0 能不能先合 | 文件不重叠，可以独立先合。不许碰参考图投影线的文件。合议第 1 条补：不等样张先合进 main，但**含 PR-0 的发版要等卡的等待态同版** | **照办**。PR-0 只调用那些文件里的函数，不改它们。开工前还要拿那条线的完整清单再对一遍，因为协调列的清单末尾写着「等」 |
| (c) 能不能用文稿路的 C3（锚出图后绑进 referenceList） | 先核 C3；做不通再回 C1，并写清为什么两种并存、怎么防第三种 | **照字面做不通，回 C1**。C1 不是新机制，是仓库里已登记的「画布那一半」。依据见 §1.3 |
| (d) 回滚 | 先撤生产方，消费方留着。读 Run 的版本门单独一个小 PR，排在生产方之前 | **照办**，并把门排在消费方之前：PR-0 → PR-G → PR-1 → PR-2。版本号从 Run 内容一处推导（合议 7'）：PR-G 建推导和读上限 1，PR-1 让推导认出首帧项（→ 2）并把上限抬到 2，PR-2 不碰版本，内容里有了首帧项就自然写 2。撤到哪一步都不会「读得进却消费不了」。版本门只能保护「退回到已含门的版本」，退回 v0.25.x 它拦不住；合议第 3 条定：不为此让 PR-1/PR-2 晚一版，发版说明写风险，见 ★9 |

**更正我上一条消息里的两句话**：
1. 我说「锚照文稿路落成 character/scene 节点，走现成的定妆门」。前半句对，后半句错：**文稿路根本不经过定妆门**。
   - 文稿批量 `runStoryboardBatch` 是一次确认，然后先跑锚这一波，再用 `refreshReferences` 把锚的产物自动绑进行上的 referenceBindings，最后跑镜头这一波（`src/workbench/creation/storyboard/exec/storyboardRowActions.ts:568-596`、`:622-633`）。中间只等锚出图，不等定妆。
   - 定妆门只看画布上的边（`electron/shared/agentCapabilities/generationShotScope.ts:342-385`，冻结判断在 `:359`）。文稿路的锚和镜头之间没有边（09-30 合同删掉了），所以这道门对文稿路从来不起作用。
   - 这不是疏忽，是 09-30 同一提交有意删的（PR #939，提交 ec786acb2 原话「行不再等参考卡 / 等锁定」；`docs/plan/2026-09-30-storyboard-outbound-owner.md:31`；根因合同 `docs/fixes/2026-09-30-storyboard-outbound-owner.root-cause.json` 的 legacy_paths：「行『等参考卡』与『等锁定』的派生全部同一提交删除」）。依据是：这些等待从行上**看不见**的 `anchorIds` 推出来，而 09-30 定的是「只认行上看得见的东西」。
   - 画布上的定妆门有另一条明确拍板：11-17 用户定删**节点锁**，同时写明「定妆照旧，并且也进了主人」「参考卡没定妆时下游镜头不进批量（主人分波里的 W2 门）、`anchor_not_frozen` 提示……行为一点不变」（`docs/plan/2026-11-17-generation-scope-one-home.md:3`、`:188`）。
   - 所以 A1 和两条旧拍板都不冲突：画布上的等待来自看得见的边，并且有 11-17 的保留拍板。剩下的是一处不对称：Agent 这条路在「锚要不要过目」上比文稿路严一步，而协调定 A1 的依据（锚坏了白花 N 段视频的钱）对文稿路同样成立。文稿路要过目，只能基于行上看得见的绑定，不能恢复从 `anchorIds` 推等待（那正是 09-30 删掉的）。**已定（合议第 2 条）**：本系列不动文稿路；不对称进 TODO，带复查判据（合议 2'，TODO 草稿见文末「交协调登记」）。
2. 我说「行状态、文案、按钮都是现成的」。不准确：
   - 按钮的真实文案是「生成 {{count}} 段」，没有「剩下」二字（键名 `spendConfirmRemainingVideo`，`src/i18n/locales/agentPanelV4.ts:551-552`）。
   - 按现有判定，主路有一段会被画成故障态，见 ★1b (c)(d)。

## 1. 先答：执行方是谁、不变量怎么守、C3 能不能做通

### 1.1 执行方按入口分

| 入口 | 执行方 | 证据 |
|---|---|---|
| Agent 面板付费卡点「生成」（手势） | 画布发动机 | `electron/capabilityCore/canvasHandOver.ts` 头注「D2 第③步：一台发动机」；卡上动作 `appIntegrationSpendConfirm.ts:179-193`；渲染层 `src/workbench/capability/productionHandOverShotsOp.ts` 依次做 handOverPrecheck → consentCanvasShots → captureApprovedGenerationInputs → `planCanvasGenerationScope('hand-over', …)` → `runGenerationNodesByPlan` |
| 「直接生成」档（策略） | 画布发动机 | `electron/capabilityCore/generationTransportAdapters.ts:446-462`，`handOver(by:"policy")` |
| 外部 MCP 宿主批准、升级前批过的旧卡 | 批次调度器 | `decideShotClaim.ts` 的 lastShotEngine 注释；`productionRunDriverOps.ts:88` 的 `isSemanticMultiShotRun` |

已验证：量具 `probe2.log` 的锚和视频两笔都是 `engine:"canvas"`，runId 为 `canvas-run-gen-v2-image-…` / `canvas-run-gen-v2-video-…`。

### 1.2 「批准时封死参考地址」这条不变量在画布上怎么守（协调补充 2 要的说明）

画布上每个节点**在自己派发那一刻**才封合同，封进去的是真地址：
- `electron/capabilityCore/appIntegrationCanvasShot.ts:324-391` 的顺序是 canvasCandidate → freezeCanvasExecutionContract → prepareProductionGenerationAuthorization → generation.seal → mainProcessGateApproval。
- 同处原注释（`:325`）：「卡上同意的是『这个节点照它的输入生成一次』；这一刻冻住的才是发出去的那一份（上游这一批刚出的参考也在里面）」。
- 批准那一刻，`captureApprovedGenerationInputs`（`src/workbench/generationCanvas/runner/runProjectDelivery.ts:156`）把节点输入连同指向它的边一起冻成令牌。同批上游的产出算作依赖，允许变化。

所以协调问的「视频是在锚出图之后、带着真地址再批，还是要别的办法」，答案按锚的种类分：
- **角色锚、场景锚、道具锚（A1；道具见 §1.5）**：视频在锚出图、并由人定妆之后，**再按一次**才批，批的时候封进去的就是锚的真地址。第一下只批锚，视频行被定妆门拦下（`generationShotScope.ts:359`，卡上码 `anchor_not_frozen`，`src/workbench/production/handOverPrecheck.ts:33-37`）。
- **关键帧（没有视觉锚时）**：一次手势、分两波。首帧图先出，视频那一波派发时才封合同，封进去的是首帧图的真地址。不变量本来就满足，不用第二下。量具「不知道 1」场景 B 已经免费实证（`gauge-report.md` §4）。
- **A1 的依据**（协调原话，写进卡）：画布发动机是逐节点在派发那一刻封合同，不变量本来就满足；但轻重不同。锚坏了，白花的是 N 段视频的钱，所以要人过目；关键帧坏了，只白花 1 段。

### 1.3 C3 核查：照字面做不通

C3 指的是：锚出图、定妆之后，由 `storyboardAutoReference`（`:68-99`）在视频批准前把锚产物绑进视频的 referenceList，不建边。三条硬依据：

1. **`storyboardAutoReference` 只认文稿方案的行，Agent 落的节点它够不着。**
   - 它的输入是 `StoryboardPlan`，写的是 `plan.shots[].referenceBindings`。行和节点靠 `storyboardDesignId × shotId/anchorId` 对上（`storyboardNodeBinding`），再经 `storyboardProjection.ts:75` 投影到节点的 meta。
   - 调用方只有三处：`StoryboardPlanEditor.tsx:65`、`storyboardActionGuard.ts:11`、`storyboardRowActions.ts:6`，全部在文稿那一侧。
   - Agent 在对话里起草、落到画布的节点，meta 只有 `productionRunId`、`productionShotId`、`materializationOperationId`（`src/workbench/capability/multiShotCanvasLanding.ts:230-240`），没有 `storyboardDesignId`，也没有任何文稿里的方案。
   - 唯一的例外：Agent 对文稿方案调 `generate`，这时 Run id 就是方案 id，节点被 `adoptStoryboardNodes`（`:123-135`）认回。这条路本来就走文稿批量，不出血，本卡不动它。
2. **定妆门只看边。** `dependencyWaves` 只遍历 `facts.edges`（`generationShotScope.ts:342-385`）。落地时没有「锚 → 视频」的边，第一下手势里视频就和锚在同一波，不会被拦。锚出图以前视频已经发出去了，出血照旧。所以 **A1 和「不建边」不能同时成立**：A1 要靠落地时就有这条边。
3. **仓库已经登记了「画布那一半」用边。** 概念 `reference.auto-mention`（`docs/engineering/concept-owners/reference.auto-mention.json`）原文：「分镜（autoReferencePlan → referenceBindings）与画布（initCanvasAutoReferenceBridge → 手动 @ 同一条建边路）两个调用方各自把结果绑进自己的参考结构」。
   - 画布那一侧的调用方 `src/workbench/generationCanvas/store/canvasAutoReference.ts` 今天就会处理 Agent 落的节点：它只跳过带 `storyboardDesignId` 的节点（`:70`）。锚出图以后，凡是提示词里写了锚名字的视频，它都会补一个 @，再建一条参考边（`:94`）。
   - 量具 J4a 读的显示函数 `resolveReferenceSlots` 也只认边（`gauge-report.md` §6）。

**结论：回到 C1，但它不是「另起一种边」。** 边的种类和手动 @、画布自动引用建的是同一种：
- 首帧边种类固定（`first_frame`），随 `create_canvas_nodes` 现成的 `edges` 字段一起带（它认 `mode`，`src/workbench/generationCanvas/agent/applyCanvasToolCall.ts:80-92`；今天落地写死空数组，`multiShotCanvasLanding.ts:243`）。
- 锚边的种类（`reference` 还是 `character_ref`）要按目标节点的模型现算，所以先建节点，再在同一个撤销步里走 `resolveMentionReference`（`src/workbench/generationCanvas/model/canvasReferenceConnection.ts:62-83`）和 `connectNodes` 连边。这与画布自动引用是同一条路（`canvasAutoReference.ts:75`、`:94`）。
- 准入走 `edgeAdmission` 的同一把判据，只调用，不改它。

**和画布自动引用怎么相处**（读码核过，`canvasAutoReference.ts:48-108`）：
- 它只在锚**新出图**时动，只动「没结果、不在排队也不在跑」的节点（`:63`、`:68`）。
- 一下出完的情形（只有关键帧、没有锚），所有波次在按下那一刻一起入队（`src/workbench/generationCanvas/runner/generationRunWaves.ts:28-31`），下游都在排队，它一个都不动。批准以后提示词不会被改。
- 角色/场景/道具锚的情形（道具也过定妆，见 §1.5），视频被定妆门拦下、回到闲置（`generationRunWaves.ts:44-52`），锚出图后它会在视频提示词里锚名字后面补一枚 @（10-06 用户拍板的「小张@」）。这发生在第二下批准**之前**，卡上第二下读的是补完的提示词，看得见，不越过授权。
- 已经有落地建的锚边时，它再连同一种边会被去重（`graphOps.ts:85-89` 按 source、target、mode、槽去重）。两次算出的种类必须一样，PR-0 测「每对锚 → 视频恰好一条边」；不一样就改桥（已有同源边时只补 @、不连边），改在画布那一半的主人里，不在落地里绕。
- 有关键帧时，落地只连「锚 → 首帧」（同文稿路 `storyboardAnchorPolicy.ts:66-68`「character anchors through its keyframe」）。锚出图后，桥看视频的模型：摆法能同时放首帧和参考，就再连一条「锚 → 视频」参考边，方式可能变成 omni、价随之变，第二下卡上按现状出价；摆法放不下，就返回 `blocked_by_frame_edges` 不连（`canvasReferenceConnection.ts:76`）。这和创作者手动 @ 角色同一规则。
- **我的决定**：落地不往桥的账本 `meta.autoReferenced` 里预写，否则这份账本就有了两个写的人。代价：有关键帧时，视频是否多带一张角色参考由模型摆法决定，和用户手动 @ 一样。PR-1 测试把「能放 / 放不下」两种都钉住。

**为什么两种结构并存**：
- 文稿的行上看不到边，所以文稿那一侧用 referenceBindings，在行上显示。这就是 09-30 合同删掉自动连边的依据：「行上既看不到追加的字，也看不到那张图」（`electron/shared/storyboard/storyboardPromptCompiler.ts:100-110`）。
- 画布节点相反：显示和发送都按边落槽。`generationCanvasTypes.ts:281-288` 写明这是为了「杜绝『显示读 meta、生成读边』分裂」。
- 09-30 合同（`docs/engineering/concept-owners/storyboard.shot-outbound.json`）管的是文稿行：「一镜发出去的 = 这一行写的提示词 + 这一行上看得见的参考图」。它的 `allowed_consumers` 里没有 Agent 画布落地。在画布上，这条原则正好要求用边，因为节点上看得见的参考就是边。

**怎么防第三种**：
- 分家只靠一个键 `meta.storyboardDesignId`。有它，归文稿投影；没有它，归边。
- PR-0 加两条结构测试：
  - 被 `adoptStoryboardNodes` 认回的文稿节点零锚边（守 09-30 合同本义）；
  - Agent 落地不写 meta `referenceList`。
- 在 `reference.auto-mention` 的 notes 里补一句「Agent 画布落地属于画布那一半：首帧边随 `create_canvas_nodes` 的 `edges`，锚边走 `resolveMentionReference` + `connectNodes` 同一条建边路」。

### 1.4 批准次数（A1 下，一下 = 在卡上按一次）

| 情形 | 今天 | A1 以后 |
|---|---|---|
| 无锚、无关键帧 | 1 下 | 1 下（不变） |
| 新角色锚或场景锚（道具同，见下行）、无关键帧 | 1 下，但视频不带锚（出血） | 1 下批锚 → 在参考卡上点定妆 → 1 下批视频（2 下 + 定妆） |
| 新道具锚（文稿路落成不带参考卡标记的 `image`，`src/workbench/generationCanvas/agent/storyboardPlan.ts:161-165`，不算视觉锚） | 1 下（出血） | 同角色/场景锚：1 下批锚 → 定妆 → 1 下批视频。依据见 §1.5（合议第 14 条） |
| 文本锚（style） | 不建节点 | 不变，不建边 |
| 无锚、有关键帧 | 不可用（起草被拒） | 1 下，分两波 |
| 新角色锚 + 关键帧 | 不可用 | 2 下 + 定妆（锚连到首帧图，同 `storyboardAnchorPolicy.ts:66-80`；首帧图和视频是第二下，分两波）。第一下时首帧行的码是 `anchor_not_frozen`，视频行是**传染来的** `upstream_not_ready`（`generationShotScope.ts:377-381`「依赖的节点本批被拦下」）。卡上合并提示要两种码都认 |
| 同一草稿后来追加镜头，引用一个已出图、还没定妆的锚 | 1 下（出血） | 新镜照样被定妆门拦下，直到定妆（门只看边和定妆，不看锚是不是本批新出的） |
| 复用已有素材 | 1 下 | 1 下。推断：复用的素材走候选参考，不是锚节点，不经定妆门。PR-0 免费测试核 |

Agent 草稿里锚的种类只有 character / scene / prop / style 四种（`electron/shared/agentCapabilities/verbs/writeVerbs.ts:34`、`canvasModelShapes.ts:40`）。

### 1.5 道具锚为什么也过定妆（合议第 14 条）

查到的「道具不过定妆」的全部依据（读码 + git log）：
- 提交 22da34db4（06-13）「道具锚落画布崩溃——prop 无专用节点种类，映射成 image（R13 真机抓出）」。同处注释原话：「直接用 'prop' 当 kind 会让画布 registry 查不到定义而崩……道具落进哪个分类是 S4 的精修（补道具锚），这里先保证落得下、不崩」（`storyboardPlan.ts:156-160`）。
- 08-20 W2 方案：「道具专用节点种类是 W2 的可选精修，不是冻结门的前置」（`docs/plan/2026-08-20-w2-bible-freeze-wiring.md:85`、`:266` T11）。
- 反方向的证据：06-13 方案写的是「先生成锚：定妆/定景/定道具」（`docs/plan/2026-06-13-storyboard-plan-document-flow.md:115`）；两份视觉锚种类表都含 prop（`electron/capabilityCore/anchorBible.ts:39`、`src/workbench/generationCanvas/model/anchorBibleKeys.ts:26`），注释「只有角色/场景/道具会生成参考卡、需要冻结」。

**判定：没有产品依据。** 不过定妆只是「当时没有道具节点种类、先保证不崩」的副作用，种类表里的 prop 今天是死值。白花 N 段视频的道理对道具一样成立，所以道具锚也走定妆。

**怎么做（PR-0，不改共享的 `anchorKindToNodeKind`、不新注册节点种类）**：
- 不改 `anchorKindToNodeKind`：它是文稿路的主人，改它等于连文稿路一起改（违反合议第 2 条）。
- 不注册 prop 节点种类：那是一种新的可见节点卡，要另走样张（W2 的 T11）。
- 做法：视觉锚的身份改由一个函数说了算 `visualAnchorKindOf(node)`：节点种类是 character / scene 就是它；种类是 image 且 meta 带 `anchorKind:'prop'` 就是 prop；其余不是。
  - `isVisualAnchorNode` = 带参考卡标记 且 `visualAnchorKindOf` 有值。两份镜像（主进程 `anchorBible.ts:51-60`、渲染层 `anchorBibleKeys.ts:26-44`）同一提交改；meta 键名进 `ANCHOR_META_KEYS` 常量，不手写字符串。
  - 为什么不能拿参考卡标记分辨道具：两条落地今天都给**所有**锚（含道具图节点）打 `referenceSheet:true`（文稿 `storyboardPlan.ts:229`，意思是「参考卡永不占镜号」；Agent `src/workbench/capability/multiShotCanvasLanding.ts:229`）。所以只有 `anchorKind` 能把「Agent 的道具锚」和「文稿的道具锚」分开。
  - 主进程落节点时自动打标记那一处（`electron/capabilityCore/canvasGraph.ts:219-225`，按 `isVisualAnchorKind(node.kind)`）改为按 `visualAnchorKindOf` 推，外部宿主建的道具锚也一样。
- 文稿路不受影响：文稿落的道具 image 节点 meta 里没有 `anchorKind`（`storyboardPlan.ts:234-243` 只写 anchorId 等），判定照旧是否。这是有意的：文稿路的定妆不对称整体进 TODO（2'）。
- 看得见的变化：Agent 落的道具图节点工具条最左会出现「定妆」文字钮（`freezeAnchor.ts:83-94` 的 `anchorFreezeToolbarProps` 读同一判定），与角色/场景卡一样。属于小界面改动，按协调权限自批；PR-0 截图 zh/en 两轨。

## ★0 先查别人

1. **LTX Studio**（官方博客 https://ltx.io/blog/how-to-build-a-complete-pre-visualization-pipeline ，官方规则级）：「Once the storyboard is approved, generate motion」，先审图、再出动作。**确认了**：角色锚要先过目再出视频。
2. **ViMax**（HKUDS/ViMax，提交 d50cecb，开源代码）：先出角色像；首帧拿角色像作参考（`pipelines/script2video_pipeline.py:362`）；视频等首帧出来再带上（`:506-535`）。全自动，中间不确认。**确认了**「锚 → 首帧 → 视频」按依赖分波。**没照搬**它把依赖放在内存事件里的做法；我们用落盘的画布边表达依赖，画布发动机按边分波。
3. **火宝短剧**（chatfire-AI/huobao-drama，提交 c624e5b，开源代码）：分镜行上有 `firstFrameImage` 槽（`backend/src/db/schema.ts:145-146`），视频提交时读首帧的真文件（`backend/src/services/generation.ts:327-345`）。**确认了**「封的那一刻参考必须是真素材」，与 §1.2 一致。
4. **LibTV**（第三方评测 https://www.woshipm.com/ai/6361430.html ，观点级）：分镜图和视频各一键批量，单张图可以单独改。**确认了**：首帧和视频可以一下出完，单张可重做；锚的过目是我们按花钱轻重加的。
5. TapNow：只找到第三方评测，没有首帧接视频的说明，不作依据。

出口：别人的做法是「依赖未就绪的一项不发，等上游」。我们的挡人保护是定妆门，已经在画布上，不新加。
- 结束条件：人点定妆，或者在卡上去掉这段视频。不设到期，审批门不替人决定。
- 取消：卡上「不生成 ×」，或取消整张卡。
- 坏了怎么恢复：锚图不满意就在参考卡上重出（单独一次付费确认）；满意再定妆。

## ★1 用户怎么用

当我让 Nomi 把故事起草成 N 镜、带角色、每镜先出首帧图再生成视频时，我想第一稿就被收下，画布上看到「角色卡 → 首帧图 → 视频」连好的线，先确认角色长相，再一下出完首帧和视频，而且视频真的用上了首帧和角色。

步骤（A1，有角色锚 + 关键帧）：
1. 在 Agent 面板说需求（挂分镜技能），Agent 一次写出锚和 N 镜：每镜带 `storyboard.anchorIds`，开 `storyboard.keyframe.enabled`。
2. 系统收下。画布落出：
   - 角色卡（character 节点，带参考卡标记）；
   - N 个首帧图节点，各用 first_frame 边连到本镜视频；
   - 角色卡连到首帧图。
3. 付费卡：锚行可发。首帧图行（`anchor_not_frozen`）和视频行（传染来的 `upstream_not_ready`）合成一句「在等参考卡定妆」。按「生成 1 张」。
4. 角色卡出图。人在角色卡上看图：不满意就重出，满意就点「定妆」。
5. 卡上那些行变成可发，按「生成 N 段」（文案要按样张改，见 ★1b）。首帧图先出，视频那一波带首帧发出。

不做什么：
- 不让 Agent 停下来问人；
- 不把视频改成文生；
- 不关起草期校验；
- 不改花钱不变量；
- 不新增卡片或画布组件：首帧节点、first_frame 边、角色节点、定妆按钮全是现成的；
- 不自动给「i2v、什么输入都没计划」的镜头补首帧图，仍当场拒。

已知坑：
- 真模型被拒后会自己降成 t2v（#1922 付费截图）；
- 新草稿里模型不能自带锚 id（工具边界原文 `shotId only addresses a shot inside an existing draft`）；
- 「直接生成」档遇到角色/场景/道具锚会停下（合议第 5 条已定接受）：定妆只认人手（`src/workbench/generationCanvas/model/anchorBibleKeys.ts:21`「只有用户视觉确认（不吃 spend/plan 会话信任的自动放行）」）。策略档交完锚、视频被拦，就把这次出价退回给人（`generationTransportAdapters.ts:442-444`、`:462`）。

真实任务：
1. 量具原话任务：13 镜渔港故事，每镜先出首帧图再出视频（`tests/ux/_agentStoryboardDraftSteps.mjs` 的 `STORYBOARD_ASK`）。
2. 同一故事加角色锚：老渔夫、女儿（付费那次第一稿是「5 锚 + 13 镜」）。
3. 画布上已有一张图，让 Agent 用它做第 1 镜首帧：已挂素材 + i2v、没有关键帧，1 下，不能退。

指标：

| 类 | 指标 | 基线 | 目标 | 量具 |
|---|---|---|---|---|
| 主指标 | 第一稿收下 `firstDraftAccepted` | 付费 0/1；免费场 A 红 | 1/1 | 量具 J1（L-keyframe-gauge） |
| 质量 | 关键帧落地 `keyframeLanded`（首帧节点 + first_frame 边） | 0/13 | 13/13 | J2 |
| 护栏 | 不降成文生 `modeNotDowngraded` | 红 | 绿 | J3 |
| 护栏 | 锚看得见 `anchorRefsVisible` | 红 | 绿 | J4a（读 `resolveReferenceSlots`） |
| 护栏 | 锚用得上：视频出站请求带锚的产物 | 红（`probe2.log`） | 绿 | J4b（`tests/ux/agent-anchor-outbound.gauge.mjs`）。合议第 6 条已定：剧本加「定妆 → 再按生成」一步，归量具线改 |
| 护栏 | 首帧用得上：视频出站请求带首帧 | 未测（Agent 路） | 绿 | PR-1/PR-2 免费执行测试 |
| 护栏 | 起草调用次数 | 付费 3 次 | 1 次 | `draftCalls` |

### ★1 勾选对齐文稿方案那条路（第 1b 段第 6 项；第 1c 段补 10、12）

文稿路怎么勾（读码，`storyboardRowActions.ts`）：
- 以「行」（一镜）为单位勾选，首帧跟着视频走。
- 首帧图没有结果时，首帧和视频一次确认、分两波；有结果时只跑视频。
- 被占用的行整行剔除；定了妆的行不进批量。

Agent 卡照它对齐：
- 首帧计划项没有自己的勾选，`included` 跟着本镜视频算出来，不单独存。所以类型上造不出「视频勾了、首帧没勾」。
- 卡上首帧不单独给「不生成 ×」，去掉视频行就是两项都不去。
- 默认一次手势、两波。「先只出首帧」作为付费卡的**次要动作**进样张，交用户看样张时定（合议第 10 条，见拍板图清单）。
- **已有结果的首帧不重出**（合议第 12 条）。读码后，这件事的主人不是范围表那一格，写清如下：
  - 合议原文要求「写明靠 `settledWithResult:"checked"`（`generationShotScope.ts:237`）」。读码结果相反：`scopeRowOf` 里上一次成功收尾的项取 `settledWithResult`，hand-over 这一格是 `checked`，意思是**交过去的项哪怕已有结果也照跑**（`generationShotScope.ts:232-238`、`:248-256`）。这一格保证的是「点名重出就真重出」，不保证「不重出」。
  - hand-over 的成员就是卡交过去的那几项（`productionHandOverShotsOp.ts:55`，`expandUngeneratedUpstream:false` 不扩上游）；卡只交出价状态为 `undecided` / `not_sent` 的项（`electron/capabilityCore/appIntegrationSpendConfirm.ts:189`）。所以「不重出」由**这一次出价摆了哪几项**决定。
  - 会出错的唯一形状：改稿或重出某镜视频、开新一次出价时，首帧项会不会被一起摆上来。摆哪几项只在一处定：`presentationScope`（`electron/productionRun/productionGenerationPresentationEdits.ts:66-80`，点名就是点的那几项，不点名就是上一张卡还没定的）。
  - **定法（推荐）**：PR-1 在 `presentationScope` 这一处加一条随行规则：首帧项跟着本镜视频进这一次出价，**当且仅当它自己还没有成功结果**；点名首帧项本身照常进（用户要重出首帧）。范围表不动：表注写明「入口里不许再有分支」，hand-over 的 `checked` 正是「点名重出就真重出」需要的。
  - 测试（验收 #27）：①首帧已出、改稿只动视频 → 摆上来的只有视频，首帧节点零新请求，视频带已有首帧发出；②点名首帧项 → 首帧重出（钉住 `checked` 的本义）；③首帧上次失败 → 随视频一起摆上来。

**会不会拿掉创作者现在能做的事**（逐条核）：
- 画布上单独点首帧节点或视频节点生成：保留。画布单节点照常能跑，`single` 意图会自动补上没出图的上游（`generationShotScope.ts:232`）。
- 只要首帧图、不要视频：在画布上点首帧节点。卡上不给这个开关，因为文稿路也没有。
- 定妆不进批量：文稿路不变。
- **会多一步的地方**：有角色、场景或道具锚时（道具见 §1.5），不能再一下出完，中间要定妆。今天那一下出的视频本来就没用上锚，所以拿掉的只是「付了锚的钱却没用上」。这一点是协调 (a) 拍板的，照实告诉用户。
- **「直接生成」档会停一次**：有角色、场景或道具锚时，停在定妆。

### ★1b 连带界面

- **Agent 回执**（模型面英文，`draftCanvasLanding.ts` 的 `summarizeDraftedShotsForModel`）：**只读落地回报的边**，不读 Run 计划里的 `anchorIds` / `forShotId`（合议第 9 条）。
  - 宿主写的落地结果 `DraftCanvasLanding` 的 placed 态今天只有 `{nodes:[{shotId,nodeId}], shotCount}`（`electron/shared/agentLane/draftCanvasLanding.ts:24`，写方 `electron/productionRun/canvasLandingHost.ts:89`）。PR-0 加 `edges:[{sourceShotId,targetShotId,mode}]`，由渲染层落地把真连上的边报回来。
  - PR-0：有锚边的镜写「waits for the anchor card to be confirmed in Nomi」（三种视觉锚都算）。PR-2：有 first_frame 边的镜写首帧来自本镜关键帧。
  - 落地没连上的边（准入拒了、种类放不下）回执就不说，模型不会对用户说「已经带上了」。
- **拒收文案**：只剩「i2v、什么输入都没计划」一种。模型面提示（`mcpGenerationVideoResolve.ts:334`）加一种补法：设 `storyboard.keyframe.enabled`。创作者面文案不改（#1904 的主人）。
- **外部宿主拒封文案**（合议第 4 条）：一个语义码（暂名 `generation_needs_canvas`）。人看的那句进词典，中英两份（在 `agentPanelV4` 或制作流程失败话术所在的词典里挑已有的家，不另起文件）；给外部宿主模型看的是工具结果里一句英文「this draft has reference cards; generate it on the Nomi canvas」。
- **画布**：多出角色/场景节点（今天是普通图片节点）、首帧图节点、first_frame 边、参考边。样子和文稿路、手动连线一样。
- **付费确认**（标注：**付费外观，随用户已批的 1a/1b/1c 一起出样张**）。先说清 D-1213 样张画了什么（`/Users/aoqimin/Nomi-coord/tmp/ux-board-1214/board/01-spend.dc.html`，组 1「花钱前看得到可信的价格」，已通读）：
  - 1a：节点输入框发送键上的价，估不出时怎么说（推荐 C：能给下限印「≥」，给不出写「价未知」）。
  - 1b：价目日期第一次出现时的一次性小卡（推荐 A）。
  - 1c：**画布整组「开始生成」确认**，宿主是 `SpendConfirmDialog`（推荐 B）：
    - 每行行尾印各自约价，删掉每行都一样的「未生成」；
    - 合计印在主按钮「生成 N 个 · 约 X」；
    - 余额一行小字；部分估不出时合计写「≥」；
    - 最多画到 12 行（行区滚动）。
  - **三张都没画 Agent 面板的付费卡**（`agentPanelSpendCard.ts`，另一个宿主）。所以下面列的每一项都是「样张没画、本改动新增」，出样张时按 1c 的口径延伸到 Agent 卡，同一套「约 / ≥ / 不印」。
  - **价格只有一个主人**（协调第 1c 段补，L-ux-spend PR-A 已定）：一镜多少钱只走价目唯一主人（主进程按最终请求体报价；用户目录价那一支内部用 `deriveShotPrice`，D-1215-price-owner-by-request）；价目来源是一个解析函数（目录里用户填的价优先，没有就用入仓的带日期快照）；`ShotPrice` 改成判别联合，带 asOf，未知带原因，下限单独一种。Agent 卡的首帧行、视频行、锚行报价都读它的结果，本卡不另写价格形状、不自取字段名（main 上 `electron/shared/contracts/shotPricingRule.ts:44` 还是旧形状，以 PR-A 合入后的为准）。整个关键帧系列排在 PR-A 之后。
  - (a) **首帧行**：行名沿用文稿首帧节点的标题「镜头 N 首帧」（同一个 i18n 键 `generationCommon.agentRuntime.shotKeyframeTitle`，中文「镜头 {{index}} 首帧」、英文 "Shot {{index}} keyframe"，`generationCommon.ts:1941`、`:3876`），行尾印 `deriveShotPrice` 给的价（1c 口径）。
  - (b) **主按钮的量词**：Agent 卡今天「有视频就说段」（`spendCardSaysVideo`），13 张首帧 + 13 段视频会印成「生成 26 段」。这本身是错的，与样张无关。按 1c 的「生成 N 个 · 约 X」改。
  - (c) **被拦下的行**：今天每段一条红字提示「镜 N 现在发不出去：……」（`agentPanelSpendCard.ts:340-342`，文案 `agentPanelV4.ts:625`、`:648`）。13 镜就是 13 条，40 镜 40 条。传染来的那几段写的是「它要用的上游镜头还没出结果」，对创作者是错的说法，真正卡住的是定妆。要合成一条「N 个在等参考卡「X」定妆」，`anchor_not_frozen` 和由它传染的 `upstream_not_ready` 都算进去。1c 边界图「其余原因词照留，价跟在后面」管的是行尾，这一条是卡级提示，样张没画。
  - (d) **锚发出后、视频等定妆时，卡被画成故障态**。可发的行为 0、又有被拦的行时，卡进入 attention 分支（`agentPanelSpendCard.ts:253`、`:207-210`）：标题变「镜 3 现在发不出去」，主按钮变「去看镜 3」并定位到视频节点，可真正要动的是参考卡（点定妆）。要改成正常的等待态，主按钮带人到待定妆的参考卡。样张没画。
    - **策略档（直接生成）走的是另一个分支**，(d) 同样要管（合议 5' 读码，见待拍板表 E 项）：策略档交出全部 `undecided`（`generationTransportAdapters.ts:453`），被拦的视频经 `canvasHandOver.ts` 头注④记成 `not_sent`，码 `anchor_not_frozen` 由 `handOverPrecheck.ts` 送到卡上（`spendCardFailure.ts:65` 已有这个码的文案键），出价退回给人。卡按 `roleOf` 把它算成 `notSent`（`agentPanelSpendCard.ts:102`），进 `attentionView` 的最后一支（`:215-221`）：标题「没发出去」、主按钮「再试一次」。没定妆时再按，预检照样拦，又记一次 `not_sent`，不花钱但白按。PR-W 要让「`notSent` 且码是 `anchor_not_frozen` 或由它传染的 `upstream_not_ready`」与 (d) 画成同一个等待态，主按钮带人去参考卡，不给「再试一次」；定妆以后再回到可发。
  - (c)(d) 两项单独成一个界面 PR（下称 **PR-W**），合议第 1 条定：**含 PR-0 的发版必须同版含 PR-W**，PR-0 自己可以先合进 main。
  - (e) **定妆以后**：主按钮今天印「生成 N 段」（`spendConfirmRemainingVideo`，`agentPanelV4.ts:551-552`），量词按 (b) 改。
  - (f) **撑开**：锚（图）、首帧（图）、视频价格各不相同，最多 10 + 40 + 40 = 90 行，超出 1c 画到的 12 行。Agent 卡今天按 D5 逐镜折叠明细，样张要画 90 行时的折叠和滚动。
  - (g) 设计实验室里有一张样例卡「第 3 镜没有首帧，跳过还是先生图？」（`src/devlab/designLab/v4/agentPanelV4LabKit.tsx:466`，产品里没有）。**不采用**：首帧是计划项，不是偏差；卡只做一件事。
- **任务列表 / 通知**：首帧图是独立任务。被拦的视频节点不在跑，节点上没有「等定妆」的标记，这一点要在样张时定。

### ★1c 老用户

- **老项目里已落画布的 Agent 草稿**：节点、边原样，不迁移。锚 id 当初落盘时就丢了（见复盘 ⑦），补不出边。还没生成的视频重新生成时仍不带锚，创作者可以手动连线。照实写进发版说明。
- **referenceBindings**（协调补充 1）：本系列不改文稿那一侧，三种选项选「什么都不做，照常发」。
  - 证据：老用户夹具 `tests/fixtures/old-user-data/projects/v0.24.1-storyboard` 已有 referenceBindings；现有对等测试 `src/workbench/creation/storyboard/exec/shotOutbound.parity.test.ts` 逐字节比六个入口。
  - PR-0 加一条：打开这个夹具后，文稿节点上零锚边，出站参考不变。
- **老的文稿方案**：行为不变。
- **升级时正在等卡的 Agent 草稿**：旧草稿没存锚 id，落地不建边，行为同今天。
- **老项目里 Agent 落的道具图节点**：meta 里没有 `anchorKind`，§1.5 的新判定认不出它，不出「定妆」钮，行为同今天。
- **升级后 Run 版本**：所有现存 Run 推导都是 1，PR-G 读写照常；没有迁移。
- 退回老版本：见 ★9。

## ★2 谁说了算

概念与主人：
- `canvas.send-mode`：发送方式按当前输入现算（`electron/shared/modelArchetypes/modeForInputs.ts:194`）。
- `canvas.edge-admission`：新边的准入判据（`electron/shared/canvas/edgeAdmission.ts`，**只调用，不改**；属于参考图投影线）。
- `reference.auto-mention`：两个调用方、各绑进自己的结构（§1.3）。
- `storyboard.shot-outbound`：09-30 合同，只管文稿行。
- 定妆门：`generationShotScope.ts:359`；视觉锚判定在 `anchorBibleKeys.ts:26`、`:40`，以及 `electron/capabilityCore/anchorBible.ts:39`。
- 花钱不变量：画布逐节点封（§1.2），不动。
- 新增一个主人：Run 计划里的关键帧计划项（★3）。分镜是领域本身，第 2 段登记 `self-written.json` 和概念。

一镜的锚和关键帧，今天有 7 个家（复盘 §2）。改后每件事只有一个家：

| 事实 | 唯一的家 | 其余家怎么办 |
|---|---|---|
| 锚 id、锚种类、关键帧意图（**落地前**） | 起草准入读一次，写进 Run 计划（PR-0 带锚，PR-2 带关键帧） | 只作落地的输入 |
| 依赖（**落地后**）：谁连谁、哪种边 | **画布上的边** | Run 计划里的 `anchorIds` / `forShotId` 不再被任何人当依赖读；回执读落地回报的边 |
| 锚和关键帧落成什么 | 画布落地（`src/workbench/capability/multiShotCanvasLanding.ts`）建节点和边；节点种类用文稿那一份 `anchorKindToNodeKind`（搬成共享，单源）；首帧节点和边用 ★3「首帧投影一个函数」 | 不另写 |
| 是不是视觉锚 | `visualAnchorKindOf`（§1.5） | 两份镜像同一提交改 |
| 谁先谁后、等不等过目 | 画布发动机按边分波 + 定妆门 | 不加新门 |
| 一镜多少钱 | 价目唯一主人：主进程按最终请求体报价（L-ux-spend A1/A2） | 卡只读 |
| 文稿行的参考 | referenceBindings（09-30 合同） | 不动 |

**依赖单源（合议第 9 条）**：
- 落地以后，边就是真源。创作者在画布上删掉一条锚边或首帧边，就是不要这条依赖。
- 落地按**落地指纹**连锚边，与参数、参考已经在用的同一个主人：`src/workbench/capability/landedShotIntent.ts`（D2 第③步「候选变新时只写 Agent 这次真改了的那几样」，指纹存在节点 meta `CANDIDATE_META_KEYS.candidateIntent`，参考已经按地址存了一份）。PR-0 在指纹里加一项「上次从起草连过的锚 id」。规则一条：
  - 计划里有、指纹里没有的锚 id（Agent 这次新加的）→ 连；
  - 指纹里有、计划里没有的（Agent 这次删的）→ 边还在就拆；
  - 两边都有的 → 一条不动：创作者删掉的不补回，创作者自己连的不拆。
  - 新建的视频节点没有指纹，计划里的锚全连；老项目的节点没有这一项，老 Run 也没存锚 id，什么都不连，同今天。
  - 只对本次落地要动的镜（`missing` 和 `rebindable`，`src/workbench/capability/multiShotCanvasLanding.ts:183`、`:186-192`）算这条，`revision` 没变的镜一个字不动（现有规则）。
- 改稿加锚要能走到这里：今天 `generation.patch` 只改候选（`electron/productionRun/productionGenerationPlanEdits.ts:97-129`），锚 id 在信封上、不进候选，改稿加的锚会丢。PR-0 让改稿命令带上信封里的 `anchorIds`，reducer 照写到这一镜上，`candidate.revision` 照旧 +1（这一步本来就无条件 +1），落地因此把它算进 `rebindable`。涉及 `generationOperationTypes.ts:81` 的 `patch` 签名、`productionGenerationOperationStore.ts:125-155`、`mcpGenerationOperationMemoryStore.ts:44-59`、`productionGenerationPlanEdits.ts`。
- 验收 #28 钉住三种：删边后再落地边数不变；改稿给已有的镜加一个**已有的**锚，这条边连上；改稿删掉锚 id，这条边拆掉。
- 回执、卡、发动机都读边。没有第二处从 `anchorIds` 推「这一镜等不等锚」。

**谁在读写 referenceBindings**（协调补充 1 第 1 问；非测试代码，本系列都**不改**）：
- 类型与 Schema：`electron/shared/storyboard/storyboardPlan.ts:73-76`、`:133`；`storyboardPlanSchema.ts:6`、`:27`、`:55`；`generationPlanSchemas.ts:57`、`:77-81`、`:92`、`:101`。
- 编译：`storyboardPromptCompiler.ts:35-36`、`:106`、`:117-128`。
- 适配：`storyboardSubjectAdapter.ts:43-50`、`:87`；`storyboardSubjectIdentity.ts:63`；`promptMentions.ts:198`。
- 文稿界面：
  - `StoryboardShotTable.tsx:124-131`；`StoryboardAnchorRow.tsx:218-220`；`StoryboardShotRow.tsx:177-180`、`:430-450`；
  - `shotReferenceSlots.ts:66`、`:108-109`、`:174-196`；`shotRowModel.ts:39`、`:98-104`；
  - `useShotMentionSource.ts:15`、`:70`、`:105-106`；`applyShotRowPatch.ts:6`。
- 守卫与投影：`storyboardActionGuard.ts:21`、`:57`；`storyboardAutoReference.ts:78-95`；`storyboardProjection.ts:75`（唯一的投影调用处）。
- 计划编辑：`storyboardAnchorPolicy.ts:16`、`:30`、`:92`、`:130`；`storyboardPlan.ts:261`；`storyboardPlanEdits.ts:146-168`；`storyboardStrategy.ts:8`、`:74-76`、`:112-115`。
- 项目读入：`projectNormalize.ts:85`；`projectOperationFailureText.ts:47`。
- 另有 devlab 夹具约 150 行。

与其它线的先后：
- **L-ux-spend PR-A（价格单主人）**：整个关键帧系列排在它之后（协调第 1c 段补）。PR-0 不碰价格格子：卡上锚行的价沿用现有读法，PR-0 能不能提前于 PR-A 交协调定（待拍板表 D 项）。
- 参考图投影线（本机分支 `fix/pending-refs-single-home`，未推送）：协调核过文件不重叠，PR-0 可以独立先合。PR-0 建边**只调用** `resolveMentionReference`（`canvasReferenceConnection.ts:62-83`）和 `edgeAdmission`，不改这两个文件（合议第 15 条，已复核 PR-0 文件清单里没有它们）。开工前必须拿那条线的**完整**改动清单对一遍，因为协调转来的清单末尾是「等」。`canvasReferenceConnection.ts` 不在已知清单里。
- 量具 J4a 依赖 `referenceSlots.ts` 的导出签名，那条线合并时同步。
- #1924 的 P1-4 动 `laneToolInputBoundary`，相邻，不重叠。

不知道的：
1. **角色/场景节点挂在 Agent Run 镜头上，能不能完整走完一遍**（第一句结论带条件，就是为了这一条）。读码已核过三处：
   - 账本：`executionKind` 是 `'image'`（`src/workbench/generationCanvas/nodes/registry.ts:125`、`:141`），所以 `generationNodeLedger` 返回 `'run'`（`src/workbench/generationCanvas/spend/spendConfirm.ts:77-80`）；
   - `canvasCandidate` 不按种类拦（`electron/capabilityCore/canvasShotRunApi.ts:194-213`，mode 直接取节点种类）；文稿锚每天都走这条路；
   - 分类：落地用 `groupCategoryId:'shots'` 统一定（`applyCanvasToolCall.ts:419-421`、`:524`）。
   
   **没核的**：结果回绑和 Run 跟随投影认不认 character 种类。**PR-0 第一步就是免费探针**（合议第 7 条）：角色/场景节点、带 `anchorKind:'prop'` 的道具图节点各挂一个 Agent Run 镜头，出图、回绑、跟随投影走一遍。探针不过，其余一行不写，回协调，不自己换载体。
2. 锚出图后画布自动引用会再连一次边（§1.3「和画布自动引用怎么相处」）。落地和桥算出的边种类是否总一样，PR-0 测「每对锚 → 视频恰好一条边」。桥补进提示词的 @，会不会被 Run 跟随投影（`landCanvasForRun`）冲掉、来回改，PR-0 一并测。
3. 「直接生成」档停在定妆以后，回合怎么继续：读码推断是 `await_user` 等卡（`generationTransportAdapters.ts:462`），PR-0 免费测试核。
4. 被拦的视频节点，在画布上有没有「等定妆」的提示：样张时定。
5. **外部宿主的 Run 也走同一个落地**：调度器派发前经 `admitShotsForDispatch` 先落画布（`electron/productionRun/multiShotBatchScheduler.ts:10`；主进程落地头注「派发前的落地 / 派发之后的投影」两种用法，`electron/productionRun/multiShotCanvasLanding.ts:5-7`）。落地时还不知道将来谁批、谁执行。所以 PR-0 以后，外部宿主的 Run 画布上也会有锚边；可调度器按第一下封好的合同发，不读边。画布说带了锚，请求里却没有，正是 `generationCanvasTypes.ts:281-288` 要杜绝的「显示一套、发送一套」。处理（合议第 4 条已定）：**先用免费探针证实**今天外部宿主也白花锚的钱（外部宿主起草「锚 + 引用它的一镜」→ 批 → 看视频请求带不带锚），证实了再拒封；探针若显示调度器其实带上了锚，就不拒封，回协调。见 ★9 PR-0 ⑥、「外部宿主路径」节。

## ★3 源头无错与单源演进

**源头无错**：
- 依赖只有一种写法：**画布上的边**。锚 → 首帧图（或视频）用参考边，首帧图 → 视频用 first_frame 边。发动机按边分波，冻结门按边拦。
- 没有边，就没有依赖；有边、上游没好，就发不出去（`generationShotScope.ts:359-371`：`missing-upstream` / `unfrozen-anchor`）。
- 「付了首帧钱、视频却没用上」在画布上造不出来：
  - 首帧和视频同一下批，首帧在前一波，视频派发时才封，封进去的就是首帧；
  - 首帧失败，视频被 `upstream_not_ready` 拦下，不会裸发。

**Run 计划要加的形状**（类型住在信封 `electron/shared/generationShotEnvelope.ts`，5 处投影经 `generationShotEnvelopeOf` 整只搬）：

```ts
// electron/shared/generationShotEnvelope.ts（示意）。共有：shotId、included?、title?
type GenerationShotEnvelope =
  | { role: 'anchor'; anchorKind?: 'character' | 'scene' | 'prop'; /* 共有 */ }   // PR-0：锚种类（老 Run 没有 → 落成 image，同今天）
  | { role?: 'shot'; anchorIds?: readonly string[]; /* 共有 */ }                   // PR-0：同 Run 内视觉锚的 shotId
  | { role: 'keyframe'; forShotId: string; /* 共有 */ }                           // PR-1：本镜首帧图
```

- PR-0 就把信封改成按 `role` 判别的联合（先两支），不先平铺两个可选字段：平铺能写出「视频镜带 `anchorKind`」「锚带 `anchorIds`」。`generationShotEnvelopeOf` 按支整只搬；`GENERATION_SHOT_ENVELOPE_KEYS` 取各支键名的并集，文件里那行编译期断言跟着改成「并集 = 常量」。PR-1 加第三支。
- 投影处都是整只 spread（`productionRunRepository.ts:452`、`productionGenerationOperationStore.ts:40`、`mcpGenerationOperationMemoryStore.ts:36`、`mcpGenerationMultiShot.ts:486-492`），新字段自动带上，已读码核过。两处手写不用动：`mcpGenerationMultiShot.ts:124` 的 `shotEnvelope` 解析模型原文，锚字段不是模型直接写的，而是起草准入从 `storyboard` 推出来的；`draftShotsProjection.ts:212` 只摘模型写的 `shotId / role / title`。
- 值是整只搬的，**类型却是手抄的**：信封四个字段在 6 个类型里各抄了一遍——`ProductionGenerationShot`（`productionRunTypes.ts:297-313`）、`generationOperationTypes.ts:20` 一带、`GenerationOperationDraftShot` 等三处（`mcpGenerationMultiShot.ts:47-56`、`:63`、`:93` 一带）、主进程落地投影（`electron/productionRun/multiShotCanvasLanding.ts:44` 一带）。信封一改成联合，这些手抄类型读不到新字段。PR-0 把它们一并改成 `GenerationShotEnvelope & { 各自其余字段 }`，删掉手抄（P1 删旧）。
- 改稿不走信封投影，走 `generation.patch`，要单独接上（★2「依赖单源」）。
- 判别联合：「关键帧没有所属镜」写不出来。
- 锚种类对老 Run 只能是可选：老 Run 落盘时没有这个字段，读到就照今天落成图片节点。新写入只有起草准入、改稿准入两处，PR-0 测「准入写出的每个视觉锚都带种类」。
- 起草准入是**唯一展开处**：
  - PR-0 把 `storyboard.anchorIds` 解析成同 Run 里视觉锚的 shotId，只收角色、场景、道具；文本锚和找不到的 id 不写；
  - PR-2 把 `storyboard.keyframe` 展开成 `role:'keyframe'` 计划项，候选由 `keyframe.model` 和 `resolveKeyframeParams` 算出。
- 落地只读计划项：
  - 锚落成 `anchorKindToNodeKind(anchorKind)` 节点；道具锚另在 meta 写 `anchorKind:'prop'`（§1.5）；
  - 有 `forShotId` 的落成首帧图节点，加一条 first_frame 边，都由下面「首帧投影一个函数」产出；
  - `anchorIds` 落成参考边：有首帧时连到首帧，没有时连到视频（`storyboardAnchorPolicy.ts:66-80` 同一规则，搬成共享）。
- 首帧项的提示词：起草准入用文稿同一个编译器 `compileShotOutbound(…,'keyframe')`（`electron/shared/storyboard/storyboardPromptCompiler.ts:120`，已在共享层）编好，存进首帧项的候选；参数用 `resolveKeyframeParams`（`electron/shared/storyboard/storyboardShotScope.ts:152`）。落地只读候选，不再编一遍。

**首帧投影一个函数（合议第 8 条）**：
- 今天首帧节点和 first_frame 边只有一处造：文稿的 `buildShotRowNodes`（`src/workbench/generationCanvas/agent/storyboardPlan.ts:266-352`，首帧节点 `:288-312`，边 `:345-347`）。它还管「首帧节点已存在就只连边、不重建」（`existingKeyframeNodeId`，`:277`、`:288`）。
- PR-1 从里面抽出一个纯函数，暂名 `buildShotKeyframeProjection`，放 `src/workbench/generationCanvas/agent/` 下（两个调用方都在渲染层）：
  - 入：本镜序号、首帧 clientId（或已存在的首帧节点 id）、视频 clientId、已算好的提示词 / 模型 / 厂商 / 模式 / 参数、节点 metadata；
  - 出：`{ node?, edge }`，形状就是 `create_canvas_nodes` 的 nodes / edges；
  - 它独占：节点种类 `image`、标题键 `generationCommon.agentRuntime.shotKeyframeTitle`、`storyboardKeyframe:true`、边种类 `first_frame`、「已存在只连边」。
- 两个调用方：文稿 `buildShotRowNodes` 用行算好的值调它；Agent 落地用首帧项候选调它。各自只决定 metadata（文稿是 `storyboardShotMetadata`，Agent 是 `productionRunId` / `productionShotId`）。
- 结构测试（验收 #30）：同一组输入，两个调用方产出的节点除 metadata 外逐字段相等；`git grep "mode: 'first_frame'"` 在两个落地文件里为空，只出现在这个函数里。

**Run 版本从内容推导（合议 7'）**：
- 病根（读码）：`envelopeFor` 每次写都把快照的版本盖成常量 `PRODUCTION_RUN_SCHEMA_VERSION`（`electron/productionRun/productionRunRepository.ts:98-101`）。常量写入点共 8 处：新建 Run `:326`（run）、`:347`（事件）、`:373`（快照）；草稿 Run `:404`（run）、`:460`（事件）、`:474`（快照）；命令批次 `executeBatchUnlocked` `:568`（事件）、`:595`（快照）。`executeBatchUnlocked` 用 `runFromEvent(journal.latest())` 读当前 Run（`:541-542`），不核版本就按常量写回。所以任何「不认识首帧项」的构建只要对一份版本 2 的 Run 执行一条命令，就把它降成 1，版本门形同虚设。
- 改法：
  - 一个推导函数 `productionRunSchemaVersionFor(run)`，放常量今天所在的 `electron/shared/contracts/productionRunTypes.ts:12`，**删掉常量**。8 处写入点全改成调它，run、事件、快照三处同一个值。PR-G 时它恒为 1；PR-1 加一条「计划里有 `role:'keyframe'` 项 → 2」。PR-2 不碰版本。
  - 一个读上限 `PRODUCTION_RUN_READABLE_MAX`（PR-G 为 1，PR-1 抬到 2）和一个判定函数 `productionRunSchemaReadable(version)`。全仓读版本只用它。
  - **写口比的是盘上读到的版本，不是推导值**：「含 PR-G、不含 PR-1」的构建里推导恒为 1，比推导值永远拦不住。写咽喉只有三处：`create`（`:309`）、`createGenerationDraft`（`:378`）、`executeBatchUnlocked`（`:530`）。`executeBatchUnlocked` 在读到当前 Run 后、应用命令前，先拿盘上最新事件 / run 上存的版本问判定函数，不认得就整批拒写，字节不动。新建的两处没有盘上旧版本，只用推导值。
  - 读咽喉：`read`（`:292`）、`rebuild`（`:287`）、`listRuns`（`:633`，经 `read`）。读到不认得的版本，不交出可用的 Run。两条硬要求（读码定的，不留给 PR-G 再选）：
    - **不能返回 `null`**。`null` 在调用方就是「没有这份 Run」：画布单点生成的认领走 `executeOn`，读到 `null` 直接 `return`、不写认领也不报错（`appIntegrationCanvasShot.ts:234-236`），生成照常往下走去花钱，新版本那边再跑同一镜就是重复花钱；`listRuns` 还会把它悄悄滤掉（`:640`）。所以 `read` / `rebuild` 抛带码的错误，码暂名 `run_schema_too_new`，带盘上版本号。
    - **`listRuns` 逐个接住**。它是 `.map(read)` 一把读（`:637-640`），一份新 Run 抛错会拖垮整个任务列表。PR-G 在这里按 Run 接住：这一份列成只读一行「这份制作由更新的 Nomi 创建」（词典中英两份），其余照常。
    - 卡、落地、调度器、单点生成拿到的都是这个错误，也就无从动作。
  - **已落节点的单点生成**也走这里：绑定了制作镜头的节点，画布单节点生成在准入时「批之前，什么都没写」就先往所属的制作 Run 写认领：`appIntegrationCanvasShot.ts:311` 调 `claimBoundProductionShot`（`electron/capabilityCore/canvasShotHandover.ts:94-118`），它经 `executeOn`（`appIntegrationCanvasShot.ts:228-245`）先 `read` 再 `execute`，在这之后才取厂商、提交。已读码证实：`read` 一抛，认领这一步就把整次单点生成拒掉，零批准、零供应商请求；`read` 若回 `null` 则悄悄放行（上一条硬要求的由来）。验收 #32 钉住。
  - 第二个读方 `electron/productionRun/submissionIntent.ts:64`、`:109` 今天用 `=== PRODUCTION_RUN_SCHEMA_VERSION` 严格相等，同一 PR 改成调判定函数。它服务应用级的 intent Run，不会含首帧项。
- 反例（验收 #16）：①版本 2 的 Run 在含 PR-1 的构建里执行一条不动计划的命令（如 `bind-shot-nodes`），run、事件、快照三处仍是 2；②同一份 Run 在「含 PR-G、不含 PR-1」的构建里执行任何命令都被拒，盘上字节逐字节不变；③版本 1 的 Run 照常读写（所有现存 Run）；④首帧项全被改稿删掉以后，推导回到 1——内容里已没有新形状，老读方能正确消费，这是有意的。

**删掉的**（同 PR 删旧）：
- PR-0：`multiShotCanvasLanding.ts:243` 写死的 `edges: []`，以及 `:245` 那条和事实不符的注释（「参考边同屏可见」）。
- PR-0（合议第 11 条）：「新批量能力只进语义调度器」这层过期的归属声明。它和 `canvasHandOver.ts` 头注「D2 第③步：一台发动机」打架。读码找到不止一处：
  - `src/workbench/generationCanvas/runner/generationRunWaves.ts:19-20`（合议点名的那句）；
  - `src/workbench/generationCanvas/runner/generationRunController.ts:352-357`（同一句的长版）；
  - `docs/plan/2026-08-25-p4-s7-legacy-converge.md:68`、`:101`（出处）：计划文档是历史记录，不改原文，在这两行后各补一句「已被 D2『一台发动机』取代，见 `electron/capabilityCore/canvasHandOver.ts` 头注」。
  - 只删「归属」那层意思。「不另起派发循环」那句有 `check:batch-machines` 守着、仍然成立，保留。
- PR-0：两份视觉锚种类表里的死值 prop 不再按节点种类认（§1.5）。
- PR-2：
  - `generationDraftAdmission.ts:24-42` 的 `anchorReferenceDemandsForShot`、`draftCanvasLanding.ts:158-172` 的复制（准入改成按计划项和落地后的输入问 `modeForInputs`）；
  - `generationPlanPatch.ts:75` 没人传的 `extraReferenceDemands`；
  - 技能 `SKILL.md:80`、`:143`、`:148` 和 `storyboardLauncher.ts:57` 里「必须显式选吃图方式」。
- 第一版卡里的 `planned` 引用、检查点扩成员、`gateRowsFor` 扩联合：全部只对调度器成立，挪到「外部宿主路径」，本系列不做。

**以前定过什么**：
- **09-30 合同**（`storyboard.shot-outbound`）原文：「以前这里还会……按 anchorIds 把定妆卡连成参考边——行上既看不到追加的字，也看不到那张图……追加与自动连图已整段删除」。判定：依据是「行上看不见」，范围是文稿行，**仍然成立，不动**。Agent 画布节点不在它范围内，在画布上看得见的就是边。
- **`reference.auto-mention`**（10-05 用户原话「小张图出来了，就加一个 @ 到小张后面」）：画布那一半用边，已登记。本系列照它做。
- **W2 冻结门**（harness S2b）：依据是「视觉参考卡没定妆，下游不发」，仍然成立，A1 直接用它。
- **11-22 复盘**（`docs/engineering/direction-checks/2026-11-22-draft-receipt-truth.md`）：起草拒收「显式吃图方式缺槽」。要防的结果仍然成立，判据换成「计划项 + 落地后的输入」。PR-2 在该文件尾部写明哪条判据被取代。
- **08-25 P4 S7 冻结**（`docs/plan/2026-08-25-p4-s7-legacy-converge.md:68`）：「新批量能力只进语义调度器」。依据是当时 GUI 批量是旧机器、要迁到语义运行时。D2「一台发动机」把应用内付费卡执行改回画布发动机，这条依据已经不在。PR-0 删过期句（见上「删掉的」）。
- **06-13 道具映射成 image**（提交 22da34db4）：依据只是「没有道具节点种类、先不崩」，不是「道具不用过目」。§1.5。

证据命令（第 2 段）：
- `pnpm run check:concept-owners`、`check:self-written`、`check:skill-tool-binding`；
- `git grep -n "edges: \[\]" src/workbench/capability/multiShotCanvasLanding.ts`，应为空；
- `git grep -n "anchorReferenceDemandsForShot\|anchorDemandsForDraftShot"`，PR-2 后应为空。
- `git grep -n "PRODUCTION_RUN_SCHEMA_VERSION"`，PR-G 后应为空；`git grep -n "schemaVersion === \|schemaVersion !== " electron/productionRun/` 不再出现 Run 版本的比较。
- `git grep -n "semantic scheduler\|只进语义调度器" src/workbench/generationCanvas/runner/`，PR-0 后应为空。
- `git grep -n "mode: 'first_frame'" src/workbench/capability/multiShotCanvasLanding.ts src/workbench/generationCanvas/agent/storyboardPlan.ts`，PR-1 后应为空。

## ★4 全状态

| 状态 | 用户看到什么 |
|---|---|
| 空 | 不适用 |
| 起草中 | 同今天 |
| 成功（起草） | 第一稿收下；画布出现锚卡、首帧图、视频和连线；回执逐镜说首帧来源和要不要等定妆 |
| 待批（有角色/场景/道具锚） | 锚行可发；依赖它的行写「在等参考卡定妆」，合成一条（★1b (c)） |
| 锚在出图 | 进度条「正在发出」；其余行等着 |
| 锚出完、等定妆 | 卡是等待态，不是故障态（★1b (d)，样张定）；主按钮带人去参考卡 |
| 定妆后 | 剩下的行可发，主按钮「生成 N 个 · 约 ¥X」（量词按样张） |
| 首帧在出图 | 视频节点等上游 |
| 生成中（视频） | 同今天 |
| 失败（起草） | 只剩「i2v、什么都没计划」一种 |
| 失败（锚） | 视频仍被拦；在参考卡上重出，单独确认一次 |
| 失败（首帧） | 视频被 `upstream_not_ready` 拦下，不裸发；卡上那一行写原因 |
| 去掉锚行 | 依赖它的视频被拦（角色/场景/道具都是 `anchor_not_frozen`，§1.5），不会不带锚就发出去 |
| 部分成功 | 起草：整批拒，一次列全。生成：失败只挡依赖它的那几镜 |
| 取消 | 卡上取消：没交的不交，已交的照常结清 |
| 直接生成档 | 有角色/场景/道具锚时，锚交完就停，出价退回给人等定妆（★1 已知坑；验收 #26） |
| 能力不可用 | 关键帧的图片模型没接：起草时查表就拒，指向 `list_models` |
| 数据撑开 | 40 镜 + 10 锚 + 40 首帧 = 90 行；等定妆的提示合成 1 条；最长行名「镜头 40 首帧」/ "Shot 40 keyframe" |

## 5 中途表

每格写三件事：看到什么 · 花费 · 回执在哪。

| 状态 \ 打断 | 取消卡 | 关窗 | 断网 | 重启 | 连点 |
|---|---|---|---|---|---|
| 锚已交、在出图 | 锚照常出完 · 只付锚 · 卡和节点 | 节点运行记录照常收尾 · 同左 · 重开后节点 | 交不出去的锚停在失败 · 按回执结清 · 节点失败卡 | 同关窗 | 同一次出价不重复批（手势收据） |
| 等定妆 | 卡收起，锚图留着 · 不扣 · 节点 | 定妆标记存在节点 meta 里，重开还在 · 不扣 · 节点 | 不影响定妆；按生成时要网 · 不扣 · 卡上原因 | 同关窗 | 定妆只记一次 |
| 首帧和视频两波在跑 | 没交的不交（视频那一波还没封，不批）· 只付已交的 · 卡 | 同今天的画布批量 | 同今天 | 同今天 | 同今天 |

花费一栏只写「批没批、交没交」，不写不扣费断言。真窗口打断**未验证**。

## 6 外部数据与失败

| 来源 | 规范 | 我们的偏差 | 失败时用户看到什么 |
|---|---|---|---|
| 锚和首帧的图片模型（例 `gpt-image-2@apimart`） | 供应商官方文档 | 结果落成本地素材 | 那一行失败；依赖它的行被拦 |
| 视频的首帧槽和参考槽（例 `doubao-seedance-2.0@apimart`） | 供应商官方文档 | 派发时上传本地素材，把可达地址封进合同 | 上传失败：这一镜没发；供应商拒：失败行 |
| 首帧边 + 锚边同挂一个视频 | `modeForInputs` 现算 | 量具核过：1 首帧 + 2 参考 → `omni`，收 3/3（`gauge-report.md:12`） | 模型不收这种组合：卡上 `reference_combination_invalid` |
| Agent 写的草稿 | `writeVerbs.ts` Schema | 锚 id 只认同 Run 里的视觉锚 | 不认的 id 不建边，回执写明 |

## ★7 性能

**每镜多一个节点的成本**（协调第 2 项要的）：
- **钱**：每镜多一张首帧图。13 镜就是 13 张，按图片模型的单价计（价读价目唯一主人（主进程按最终请求体报价，D-1215-price-owner-by-request））。卡上逐行印价，总价进主按钮。这是创作者原话要的（「先出首帧图片，再用它生成这一镜的视频」）。
- **钱的最坏情况**（合议第 13 条）：**N 张首帧 + N 段不带首帧的视频**。会出现在：退回到不含门的老版本（v0.25.x）再批一份已起草、未落画布的首帧草稿，或外部宿主路径在拒封之前的老版本上批（★9「退回老版本」表）。这时首帧照价出，视频按文生照价出，首帧的钱全白花。本系列在新版里让它造不出来：同版发首帧项的生产方和消费方，读到不认得的版本整份只读，外部宿主对含首帧项的 Run 拒封。退回 v0.25.x 的那一块拦不住，写进发版说明（合议第 3 条）。
- **画布**：40 镜 + 10 锚的最坏情况：
  - 节点从 50 到 90；
  - 边从 0 到 40 条 first_frame + 锚边。每镜平均引用 2 个锚时约 80 条，上限是 40 × 10 = 400 条。
- **卡**：
  - 行从 50 到 90；
  - 卡开着时，画布每变一次，`handOverPrecheck` 和 `planGenerationScope` 就整算一遍（`handOverPrecheck.ts` 注释「卡在渲染期每次画布变都会问」）。`dependencyWaves` 大约是 O(边数 + 波数 × 节点数)，90 节点在预算内（推断）。
- **主进程**：不变，执行在画布。

预算（默认）：点击到可见反馈 ≤100ms；平移帧间隔 p95 ≤33ms；打开到能操作 ≤1s @100 节点。

| 场景 id | 规模 | 预算 | 基线 | 对本改动 |
|---|---|---|---|---|
| `canvas-pan-mixed-media` | 96 图 + 96 视频 / 384 边 | 33 | 10.3（Win i9，10-16） | 90 节点、≤400 边，在已测规模内；未重测 |
| `canvas-create-node-burst-300` | 300 图 + 连建 | 100 | 无 | 落地一次建 90 节点；未测 |
| `canvas-undo-landed-200` | 200 节点 | 100 | 17.7（M5，11-23） | 规模内；未重测 |
| 新增：付费卡 90 行 + 画布连续变动 | 90 行 | 100 | 无 | 第 2 段在 `tests/ux/perf.e2e.mjs` 加场景参数；不自写剖析器 |

闲时成本：卡关着时不算。全部**未验证**，PR 交 `perf-scenario：<id> 中位数 / p95 / 预算`。

## 8 真实条件

Windows、英文界面（★1b 各条 en）、最小窗口（90 行卡）、真规模（13 镜 + 5 锚）、干净安装、键盘全程：全部 unverified。
真付费：unverified，由协调跑三阶梯（免费演练 → 1 锚 1 镜 → 13 镜）。

## 拍板图清单

还没出样张。付费外观随用户已批的 1a/1b/1c 一起出，清单落 `docs/design/boards/<日期>/agent-anchor-keyframe-spend.board.json`。价格一律画价目唯一主人的几种结果（已知 / 下限 / 未知带原因，带 asOf），不自造。要画的元素：
- 首帧行名（「镜头 N 首帧」）和价；
- 混合量词；
- 「N 段在等参考卡定妆」合成行；
- 等定妆的等待态，以及带人去参考卡的主按钮；手势档（视频行 `blocked`）和策略档（出价退回、视频行 `notSent` 码 `anchor_not_frozen`）两种来路画同一张，不出「再试一次」；
- 定妆后的主按钮；
- 撑开到 90 行；
- **「先只出首帧」次要动作**（合议第 10 条，交用户看样张时定）：默认仍是一次手势、两波（主按钮）。次要动作只交首帧项，视频留在卡上等下一下。依据：LTX「分镜批了再出动态」（★0 第 1 条）、LibTV 图与视频各一键（★0 第 4 条）；首帧系统性跑偏（画风、构图整体不对）时，一下两波会白花 N 段视频。样张要画：次要动作的位置和文案、按了以后卡的样子（首帧在出、视频行等着、主按钮变「生成 N 段视频 · 约 X」）。不定的话：用户不要，就只留主按钮。
- 道具图节点上的「定妆」文字钮（§1.5，小改动，协调自批，与角色卡同样子）；
- en 版。

旧功能去处：被拦行的逐条红字提示合成一条；等定妆时不再进故障态。

### 功能分类
- [x] 新界面 / 改交互
- [x] 花钱
- [x] 长跑 / 可打断
- [x] Agent 行为
- [x] 大数据量 / 画布 / 长列表
- [x] 生成效果
- [x] 数据格式
- [x] 新增功能 / 性能

## ★9 验收与回滚

### PR 顺序，以及每个 PR 合入后 main 的行为

**PR-0 先合，不等 L-ux-spend PR-A**（协调 D-1215-keyframe-1c-AE D 项：先止住白花锚钱；PR-A 合入时锚行换价读法）；PR-W 与 PR-1 起排在 PR-A 之后。系列内顺序：**PR-0 → PR-G → PR-1 → PR-2**，另有界面 PR-W（卡的等待态，★1b (c)(d)）随样张。版本号由内容推导（★3「Run 版本从内容推导」）：PR-G 建推导（恒为 1）和读上限 1；PR-1 让推导认出首帧项（→ 2），上限抬到 2；PR-2 不碰版本，内容里有了首帧项就自然写 2。无论撤到哪一步，都不会出现「读得进却消费不了」。

| 顺序 | PR | 内容 | 合入后 main 的行为 | 会不会「收了首帧项却不排、不绑」 |
|---|---|---|---|---|
| 1 | **PR-0 止血**（不依赖关键帧计划项） | ⓪ **先跑免费探针**（合议第 7 条）：角色/场景节点、带 `anchorKind:'prop'` 的道具图节点挂 Agent Run 镜头，出图、回绑、跟随投影走一遍；外部宿主起草「锚 + 引用它的一镜」→ 批 → 看视频请求（合议第 4 条）。不过就停、回协调；① Run 计划存锚种类和视觉锚 id（起草、改稿两条写入；改稿命令要带上信封里的 `anchorIds`，★2「依赖单源」）；② 主进程落地投影带上它们；③ 渲染层落地：锚落成角色/场景节点，道具落成带 `anchorKind:'prop'` 的图片节点；建好节点后，同一撤销步里按落地指纹连「锚 → 视频」参考边（Agent 这次加的连、这次删的拆、没变的不动，★2「依赖单源」；种类走 `resolveMentionReference`，准入走 `edgeAdmission`，只调用不改）；④ 被认回的文稿节点不建边；⑤ `anchorKindToNodeKind` 搬成共享单源；⑥ 探针证实外部宿主也白花后，调度器对「计划里有锚依赖」的 Run **拒封**，一个语义码，人看的文案进词典中英两份；⑦ `reference.auto-mention` 登记补一句；⑧ 视觉锚判定改为 `visualAnchorKindOf`，道具也过定妆（§1.5）；⑨ 落地结果 placed 态带回连上的边，回执读边（合议第 9 条）；⑩ 删过期的「新批量能力归语义调度器」（合议第 11 条，三处） | 应用内：有角色/场景/道具锚的 Agent 草稿，锚先出，人定妆后再按一下，视频带锚的真地址发出；无锚不变。卡上被拦的行先用现有文案（逐条红字、锚发出后的故障态），PR-W 换掉。外部宿主：带锚的草稿不再由调度器封，要在 Nomi 画布上生成；无锚的不变 | 不涉及：这一步还没有首帧项 |
| — | **PR-W 卡的等待态**（界面，随样张） | ★1b (c)(d)：被拦提示合成一条、等定妆是等待态（手势档的 `blocked` 和策略档退回的 `notSent` 同一态）、主按钮带人去参考卡；价读价目唯一主人（主进程按最终请求体报价，D-1215-price-owner-by-request）；验收 #33 | 卡不再在等定妆时画成故障，也不再让人白按「再试一次」 | 不涉及 |
| 2 | **PR-G 读 Run 版本门**（小 PR） | 推导函数 + 读上限 1 + 判定函数；8 处写入点改调推导、删常量；`executeBatchUnlocked` 按盘上版本拒写；`read` / `rebuild` 不交出不认得的 Run；`submissionIntent.ts:64`、`:109` 改调判定函数；任务中心一句「由更新的 Nomi 创建」（词典中英两份） | 所有现存 Run 都是版本 1，行为不变 | 不涉及 |
| 3 | **PR-1 关键帧消费方** | ① 计划项类型加 `role:'keyframe', forShotId`（判别联合 + zod）；② 推导加「有首帧项 → 2」，读上限抬到 2；③ 从 `buildShotRowNodes` 抽出首帧投影函数，文稿与 Agent 落地共用（合议第 8 条）；落地建首帧节点和 first_frame 边，锚改连首帧；④ 卡上首帧行跟着视频行勾，`presentationScope` 加首帧随行规则（合议第 12 条），量词和行名按样张；⑤ ⑥ 的拒封判据把首帧项也算作依赖（同一个判据，不另起） | 没有生产方，任何 Run 都不含首帧项、推导都是 1，行为同 PR-0。新代码只在夹具 Run 上测到 | 不会：没人产首帧项 |
| 4 | **PR-2 关键帧生产方** | ① 起草准入展开关键帧计划项（提示词用共享的 `compileShotOutbound(…,'keyframe')`）；② 回执、技能文本、拒收提示；③ 删 ★3 列的旧推导。**不碰版本** | 第一稿收下，画布 N 组「首帧 → 视频」，一下两波，视频带首帧；有锚时先定妆 | 不会：消费方（落地建边、画布按边分波）在 PR-1 已就位；外部宿主拒封 |
| 另线 | 外部宿主路径（调度器）真正做通 | 见文末任务卡草稿 | — | PR-0 ⑥ 的拒封保证它在另线完成前不会白花 |

**发版捆绑**（合议第 1、3 条）：
- PR-0 不等样张，先合进 main；但**含 PR-0 的发版必须同版含 PR-W**。理由：PR-0 让「锚出完、视频等定妆」成为常态，没有 PR-W 时卡在这一刻被画成故障（★1b (d)），正常使用会被当成坏了。
- PR-G、PR-1、PR-2 可以和 PR-0 同版发，也可以晚，不为「手动退回 v0.25.x」硬让 PR-1/PR-2 晚一版。同版发时不存在「含 PR-G 不含 PR-1」的公开版本；退回是少见路径，按小应用原则写说明，不写代码。

PR-2 合并的前提：
- 付费外观样张（随 1a/1b/1c）已经用户批过；
- PR-A、PR-W 已在 main；
- 量具 J1–J4b 在 main 上。

### 回滚

- 按 PR revert，**先撤生产方，消费方留着**：
  - 撤 PR-2：不再产首帧项。构建里还有 PR-1（认到 2），已起草、版本 2 的 Run 照常落地、照边分波消费。
  - 撤 PR-1（必须先撤 PR-2）：构建里还有 PR-G（认到 1），版本 2 的 Run 读不出、写不进，不出卡、不落地、不派发，单点生成也被拒在批准之前，一分钱不花；盘上字节不变，再装回 PR-1 即恢复。
  - 撤 PR-G（必须先撤 PR-1、PR-2）：没有版本 2 的写方，也没有读方，等于回到 PR-0。
  - 撤 PR-0：锚回到图片节点、不建边，出血回来；外部宿主恢复封带锚的 Run。已经落下的角色节点和边留在画布上照常能用（都是老形状）。道具图节点 meta 里的 `anchorKind` 无人读，回到不过定妆。
- 没有数据迁移。
### 退回老版本时，老版本读到新形状会做什么（按执行方分开）

已核：v0.25.0 有同一台画布发动机、同一道冻结门（v0.25.0 `generationShotScope.ts:359` 与 main 同一行 `source?.visualAnchor && !source.frozen`）、同一个 hand-over 意图（v0.25.0 的 `generationShotScope.ts:237`、`handOverPrecheck.ts:34`、`productionHandOverShotsOp.ts:16-19`）。它读 Run 时只取原始 `schemaVersion`，不核对（v0.25.0 `productionRunRepository.ts:186`）。它的落地仍是 `edges: []`（v0.25.0 `multiShotCanvasLanding.ts:241`）。

| 退回时的状态 | v0.25.0 会做什么 | 钱 |
|---|---|---|
| PR-0 的形状已落画布（角色节点 + 锚边） | 发动机照边分波、照冻结门拦。视频等定妆，带锚发出 | 正确 |
| 带关键帧的草稿，已在新版落画布（首帧节点 + first_frame 边已在） | 卡把首帧项当普通图片行列出，带价、看得见。按下后画布按边分波：首帧先出，视频带首帧（推断：未知角色在卡上的行名和价未实跑） | 正确 |
| 带关键帧的草稿，起草了但还没落画布（落地失败或还没对账） | v0.25.0 对账时落地不建边：首帧图照价出，视频不带首帧发出 | **首帧白花**。窄：应用内起草通常当场落地 |
| 只有 PR-0 新增的 Run 字段（`anchorIds`、`anchorKind`） | 忽略未知字段，落地不建边，行为同今天 | 同今天（出血），不比今天更糟 |
| 外部宿主路径 | 老版本调度器没有 PR-0 ⑥ 的拒封，会照今天封：带锚的视频不带锚；带首帧项的把首帧当图片镜、视频当文生视频封进第一下 | 首帧白花、锚白花。只发生在「外部宿主 + 新版起草 + 退回老版本再批」，读码推断 |

退回到「含 PR-G、不含 PR-1」的版本：版本 2 的 Run 读不出、写不进，上表后三行都不会发生；它对版本 2 的 Run 执行任何命令都被拒，不会把 2 降回 1（验收 #16 ②）。

**新形状能不能让老版本拒读**（任务书第 4 项）：
- **v0.25.x 拒不了**：它没有任何检查版本的抓手，读码确认。它写一次还会把版本盖回 1（`envelopeFor` 盖常量）。
- PR-G 只保护「退回到已含 PR-G 的版本」。合议第 3 条已定：**不为这条让 PR-1/PR-2 晚一版**，四个 PR 可以同版发。
- 剩下的风险只在「手动退回 v0.25.x」：上表第 3、5 行的首帧白花（最坏 N 张首帧 + N 段不带首帧的视频，★7）。发版说明写：「退回 0.25 前，先把未生成的首帧草稿生成完或删掉；外部宿主不要在 0.25 上批这类草稿」。

### 先修靶子

量具和演练文件归 L-keyframe-gauge，本卡不碰。要它们同步的地方：
- J4b 剧本加「定妆 → 再按生成」一步（合议第 6 条已定，转量具线）；道具锚的剧本同样要定妆；
- J4a 依赖的 `referenceSlots` 签名，等参考图投影线合并后同步。

### 冻结验收清单（反例 → 期望 → 证据）

| # | 反例或检查 | 期望 | 证据 |
|---|---|---|---|
| 1 | 什么都不做 | J1 红，或者 J2/J4b 红 | 今天的量具结果 |
| 2 | 为了不被拒，把视频改成 t2v | J3 红 | 量具 |
| 3 | 关掉起草期校验 | 「i2v、什么都没计划」的单测必须被拒 | 单测 |
| 4 | Agent 先停下问人 | `draftCalls=0`，判红 | 量具 |
| 5 | PR-0：带锚，i2v 和 t2v 两个变体 | 定妆后视频出站请求带锚产物的地址 | 免费执行测试（探针形状，夹具供应商） |
| 6 | PR-0：文本锚、找不到的锚 id | 不建边 | 单测 |
| 7 | PR-0：被认回的文稿节点（Run id = 方案 id） | 零锚边 | 单测 |
| 8 | PR-0：锚出图后画布自动引用又跑一次 | 每对「锚 → 视频」恰好一条边 | 免费执行测试 |
| 9 | PR-0：卡上去掉锚行 | 视频被拦（`anchor_not_frozen`，三种视觉锚都一样），夹具零视频请求 | 免费执行测试 |
| 10 | PR-0 第一步免费探针：角色/场景节点、带 `anchorKind:'prop'` 的道具图节点挂 Run 镜头 | 出图后结果回绑到节点，Run 跟随投影不报错。不过就停 | 免费探针（★2 不知道 1，合议第 7 条） |
| 11 | PR-0：老用户夹具 `v0.24.1-storyboard` | 文稿节点零锚边，出站参考逐字节不变 | `shotOutbound.parity.test.ts` + 夹具 |
| 12 | 一下批完首帧和视频 | 视频那一波派发时才封，合同里有首帧图的真素材；首帧失败时视频被拦 | 免费执行测试 |
| 13 | 只修准入、不修落地 | J2 红 | 量具 |
| 14 | 已挂素材 + i2v、无关键帧（真实任务 3） | 收下，不多建首帧图，1 下 | 单测 + 演练 |
| 15 | 外部宿主批「含锚依赖」或「含首帧项」的 Run | 前提：PR-0 免费探针先证实今天外部宿主批了也白花锚的钱（视频请求不带锚）。然后：拒封，一个语义码，人看的文案词典中英两份都有，不批任何一镜；无锚、无首帧项的 Run 照常封；升级前批过的旧卡（没存锚 id）不受影响 | 探针记录 + 单测（PR-0 锚、PR-1 首帧项各一条）+ 词典 zh/en 键齐 |
| 16 | 版本门（合议 7'） | ①含 PR-1 的构建对版本 2 的 Run 执行一条不动计划的命令（`bind-shot-nodes`），run、事件、快照三处仍是 2；②「含 PR-G、不含 PR-1」的构建对它执行任何命令都被拒，盘上字节逐字节不变，读不出、不出卡、不落地；③「含 PR-1、不含 PR-2」照常消费；④版本 1 的 Run 照常；⑤`submissionIntent` 的读走同一个判定函数 | 单测走 `executeBatchUnlocked`，断言三处版本 + 字节比对；回放两种构建各一条 |
| 17 | 报价 | 卡上逐行带价，价全部来自价目唯一主人（卡里没有第二处算价）；量词不把图算成「段」；等定妆的提示合成 1 条 | 免费走查读卡（样张批了以后） |
| 18 | 批准次数 | 等于 §1.4 的表 | 免费走查 |
| 19 | 文稿路径不退 | `storyboardPlan.test.ts`、对等测试全过 | 单测 |
| 20 | 付费一次 | J1–J4b 绿，视频带首帧和锚 | 协调跑付费脚本 |
| 21 | PR-0：角色锚出图后，桥在视频提示词补 @ | 补在锚名字后面；同一对只一条边；Run 跟随投影不冲掉这枚 @ | 免费执行测试 |
| 22 | PR-0：道具锚（合议第 14 条） | 道具锚也被定妆门拦：第一下只出道具图，视频行 `anchor_not_frozen`；定妆后第二下视频带道具图发出。PR-2：只有关键帧、没有锚的一下两波，第二波在按下时已入队，桥不改它们的提示词，视频合同里的提示词等于批准时冻住的那份 | 免费执行测试 |
| 23 | PR-1：角色锚 + 关键帧，视频模型能同时放首帧和参考 / 放不下 | 能放：多一条锚 → 视频参考边，第二下卡上的方式和价按此现算；放不下：不多边。两种都钉住 | 单测 + 免费执行测试 |
| 24 | PR-1：角色锚 + 关键帧，第一下的卡 | 首帧行码 `anchor_not_frozen`、视频行码 `upstream_not_ready`（传染），卡上合成同一句「在等参考卡定妆」 | 单测（样张批了以后） |
| 25 | PR-0 合并前实测，手势档（合议 5'） | 卡上「生成」交出的只有可发的锚行（`agentPanelSpendCard.ts` 的 sendable）；被定妆门拦的视频行留在 `undecided`，**不**经 `canvasHandOver` 头注④记成 `not_sent`，卡不进「没发出去」、不退回；锚出图、定妆后同一张卡继续按 | 免费执行测试（夹具供应商），读出价状态 |
| 26 | PR-0 合并前实测，策略档（合议 5'） | 读码：策略档交的是**全部** `undecided`（`generationTransportAdapters.ts:453`），被拦的视频在渲染层预检跳过，经头注④记 `not_sent`、码 `anchor_not_frozen`，出价退回给人（这就是合议第 5 条「停在定妆」；5' 的字面期望在这一档不成立，见待拍板表 E 项）。PR-0 只钉三件：锚照常交出、出图；被拦的视频零供应商请求；定妆后这些镜可再交（`not_sent` 可再交，`appIntegrationSpendConfirm.ts:189`）。卡上怎么画不在 PR-0 钉（今天是「没发出去 / 再试一次」），归 #33 | 免费执行测试 |
| 27 | PR-1：已有结果的首帧不重出（合议第 12 条） | ①首帧已出、改稿只动视频 → 这一次出价只摆视频，首帧节点零新请求，视频带已有首帧发出；②点名首帧项 → 首帧重出（钉住 hand-over `settledWithResult:"checked"` 的本义）；③首帧上次失败 → 随视频一起摆上来 | 单测（`presentationScope`）+ 免费执行测试 |
| 28 | PR-0：落地指纹（合议第 9 条） | ①创作者删掉一条锚边，再跑一次 Run 跟随投影，边数不变；②改稿给已有的镜加一个**已有的**锚（两端都不是新建），这条边连上，视频带锚发出；③改稿删掉一个锚 id，这条边拆掉；④改稿只动提示词，锚边一条不动；⑤老项目夹具（节点指纹里没有锚一项）再落地，边数不变 | 免费执行测试 |
| 29 | PR-0：回执读边（合议第 9 条） | 准入拒掉或种类放不下、没连上的边，回执不说「等定妆」/「带上了」；回执里每一句都能在 placed 态的 `edges` 里找到对应 | 单测 |
| 30 | PR-1：首帧投影一个函数（合议第 8 条） | 同一组输入，文稿和 Agent 两个调用方产出的首帧节点除 metadata 外逐字段相等；`mode: 'first_frame'` 只出现在这个函数里 | 单测 + git grep |
| 31 | PR-0：文稿道具锚不受 §1.5 影响 | 老用户夹具里文稿落的道具图节点（带 `referenceSheet`、不带 `anchorKind`）判定仍不是视觉锚，不出「定妆」钮，文稿批量行为逐字节不变 | 单测 + 夹具 |
| 32 | PR-G：已落节点的单点生成（合议 7'） | 「含 PR-G、不含 PR-1」的构建里，绑在版本 2 Run 上的节点点生成：在准入认领那一步被拒，零批准、零供应商请求、盘上字节不变 | 免费执行测试 |
| 33 | PR-W：策略档退回的等定妆（合议 5'，★1b (d)） | 出价退回后，`notSent` 且码为 `anchor_not_frozen`（或由它传染的 `upstream_not_ready`）的行与手势档一样画成等待态：不出「没发出去」标题、不出「再试一次」，主按钮带人去待定妆的参考卡；定妆后回到可发。zh/en 截图亲眼看 | 单测（`projectSpendCard`）+ 截图 |

这一类会从哪些入口和形状回来：
- draft_shots 新建、改稿；
- 外部 MCP 宿主；
- 文稿方案被 Agent 认领；
- 新手引导落地；
- 将来的尾帧、参考视频。都表达成边，走同一个落地。

**真实场景复现**：
- 用户那次：#1922 付费评论 7673374729（`evidence/paid-1922/`）。
- 免费复现：`zz-probe-anchor-run.probe.mjs`（`probe2.log`）。画布 0 条边，视频请求不带任何参考，**已复现**。
- 修好的判据：同一探针下，定妆后视频请求带锚的产物。

**独立验收**：第 2 段由另一条线按上表一次核完。

## 外部宿主路径（调度器）：只记录，本系列不做

- 判定：`isSemanticMultiShotRun`（`productionRunDriverOps.ts:88`）→ `kickBatchSchedulerForRun`。只有外部 MCP 宿主批准，以及升级前批过的旧卡走这条路。
- 这条路在第一下把所有勾选的镜头一起封（`mcpGenerationMultiShot.ts:550`）。锚检查点是不批钱的免费门（`anchorCheckpoint.ts:6-13`）。所以封视频合同的时候，锚的产物还不存在。推断这条路同样出血，未实跑。
- 第一版卡的路 A（检查点成员扩成「前置图」、过目那一下批下一层、`planned` 引用、`gateRowsFor` 扩联合）只对这条路成立，留给另一条线。
- 免费探针**挪进 PR-0 第一步**（合议第 4 条）：外部宿主起草「锚 + 引用它的一镜」→ 批 → 看视频请求。证实白花才拒封；若调度器其实带上了锚，就不拒封，回协调。
- 本系列只做拒封：PR-0 ⑥ 对含锚依赖的 Run，PR-1 ⑤ 把首帧项并进同一个判据。理由见 ★2 不知道 5：落地分不出将来谁执行，调度器又不读边，不拒封就会显示一套、发送一套。拒封是一个语义码，人看的文案进词典中英两份。

**做通外部宿主的任务卡草稿**（合议第 4 条要「现在就建」；子线不建卡，草稿交协调登记）：

> 标题：外部宿主（MCP）批的分镜草稿，锚和首帧真的进视频请求
> 目标：外部宿主批一份「锚 + 关键帧 + N 镜」的草稿，视频请求带上锚的产物和本镜首帧，钱不白花；之后撤掉 PR-0 ⑥ / PR-1 ⑤ 的拒封。
> 现状：调度器第一下把勾选的镜一起封（`electron/capabilityCore/mcpGenerationMultiShot.ts:550`），锚检查点不批钱（`electron/productionRun/anchorCheckpoint.ts:6-13`），封视频时锚的产物还不存在；调度器不读画布边。本系列只做了拒封。
> 先答的问题：外部宿主的 Run 交给画布发动机执行（和应用内同一台），还是让调度器分层封（检查点批下一层、`planned` 引用、`gateRowsFor` 扩联合）？推荐先评估前者，一台发动机、少一套分波。
> 验收判据：同一份草稿外部宿主批完，视频请求带锚和首帧的真地址；拒封码 `generation_needs_canvas` 不再出现；无锚草稿行为不变。
> 依赖：本系列 PR-0 ~ PR-2 合入；PR-0 第一步的外部宿主探针记录。

## 调用方表

| 文件:行 | 用途 | 改不改、哪个 PR |
|---|---|---|
| `electron/shared/generationShotEnvelope.ts:22-34` | 一镜信封（整只搬，5 处投影自动带上） | **改**：PR-0 信封改成按 `role` 判别的联合（锚支带 `anchorKind`，视频支带 `anchorIds`），`generationShotEnvelopeOf` 按支整只搬，键名常量取并集、编译期断言守；PR-1 加 keyframe 支（★3） |
| `electron/shared/contracts/productionRunTypes.ts:12`、`:297-313` | 版本常量；计划项类型（手抄信封） | **改**：PR-0 改成 `GenerationShotEnvelope & {…}`；PR-G 删常量、加推导和读上限；PR-1 推导认首帧项 |
| `electron/productionRun/productionRunRepository.ts:98-101`、`:287-307`、`:326`、`:347`、`:373`、`:404`、`:460`、`:474`、`:530-597` | 快照封装、读咽喉、8 处版本写入点、写咽喉 | **改**：PR-G（写入点改调推导；`executeBatchUnlocked` 按盘上版本拒写；`read` / `rebuild` 不交出不认得的 Run）。PR-0 不碰：锚字段经信封自动落盘（`:452` 已用 `generationShotEnvelopeOf`） |
| `electron/productionRun/submissionIntent.ts:64`、`:109` | 第二个读 Run 版本的地方 | **改**：PR-G 改调判定函数 |
| `electron/capabilityCore/generationDraftAdmission.ts:24-42`、`:95` | 起草准入 | **改**：PR-0 解析锚 id、写锚种类；PR-2 展开关键帧、删锚需求推导 |
| `electron/capabilityCore/generationPlanPatch.ts:75`、`:143`、`:273` | 改稿准入 | **改**：PR-0 改稿把解析后的 `anchorIds` 交给 `patch`（★2「依赖单源」）；PR-2 删 `extraReferenceDemands` |
| `electron/productionRun/multiShotCanvasLanding.ts:44`、`:175-196`、`:234-236`、`:321` | 主进程落地投影（类型手抄信封） | **改**：PR-0 类型改成组合信封，带锚 id 和锚种类；PR-1 带 `forShotId` |
| `electron/shared/canvas/materializeShotCandidate.ts` | 落地线类型 | **改**：PR-0、PR-1 |
| `src/workbench/capability/multiShotCanvasLanding.ts:52-80`、`:181-262` | 渲染层落地 | **改**：PR-0 锚节点种类、道具 `anchorKind` meta、锚边（调落地指纹）、回报连上和拆掉的边；PR-1 调首帧投影函数 |
| `electron/shared/agentLane/draftCanvasLanding.ts:24`、`:42-47`、`:158-172`、`:195-200` | 落地结果形状、回执 | **改**：PR-0 placed 态加 `edges`，回执读边；PR-2 首帧那一句、删锚需求复制 |
| `electron/productionRun/canvasLandingHost.ts:89` | 写落地结果 | **改**：PR-0 写 `edges` |
| `src/workbench/capability/landedShotIntent.ts` | 落地指纹（候选变新时只写 Agent 真改的） | **改**：PR-0 指纹加「上次连过的锚 id」，按差连 / 拆锚边（合议第 9 条） |
| `electron/capabilityCore/generationOperationTypes.ts:20`、`:81` | 草稿镜类型（手抄信封）；草稿存储的 `patch` 签名 | **改**：PR-0 改成组合信封类型；`patch` 带上信封的 `anchorIds` |
| `electron/productionRun/productionGenerationOperationStore.ts:125-155` | 应用内改稿命令 | **改**：PR-0 命令载荷带 `anchorIds` |
| `electron/productionRun/productionGenerationPlanEdits.ts:97-129` | `generation.patch` 的 reducer | **改**：PR-0 把 `anchorIds` 写到这一镜（信封上，不进候选），revision 照旧 +1 |
| `electron/capabilityCore/mcpGenerationOperationMemoryStore.ts:44-59` | 内存草稿存储的 `patch` | **改**：PR-0 同上 |
| `electron/capabilityCore/appIntegrationCanvasShot.ts:228-245`、`:311`；`electron/capabilityCore/canvasShotHandover.ts:94-118` | 单点生成认领（`executeOn` 先读后写） | **不改**；PR-G 的 `read` 抛错在这里自然拒掉单点生成（★3，验收 #32） |
| `electron/productionRun/productionRunRepository.ts:633-640` | `listRuns` | **改**：PR-G 逐个接住 `run_schema_too_new`，列成只读一行 |
| `src/workbench/generationCanvas/agent/storyboardPlan.ts:156-165`、`:266-352` | `anchorKindToNodeKind`；`buildShotRowNodes` | **改**：PR-0 把 `anchorKindToNodeKind` 搬进 `anchorBibleKeys.ts`，这里改为调用方；PR-1 抽出首帧投影函数，这里改为调用方 |
| `src/workbench/generationCanvas/model/anchorBibleKeys.ts:18-44` | 渲染层视觉锚判定、锚 meta 键 | **改**：PR-0 收 `anchorKindToNodeKind`、加 `visualAnchorKindOf` 和 `ANCHOR_META_KEYS.anchorKind` |
| `electron/capabilityCore/anchorBible.ts:39-60` | 主进程视觉锚判定（镜像） | **改**：PR-0 同一提交加 `visualAnchorKindOf` |
| `electron/capabilityCore/canvasGraph.ts:219-225` | 主进程建节点时打参考卡标记 | **改**：PR-0 按 `visualAnchorKindOf` 推 |
| `src/workbench/generationCanvas/fixation/freezeAnchor.ts:77-94` | 定妆钮 | **不改**：读同一判定，道具图节点自动出钮 |
| `src/workbench/generationCanvas/agent/storyboardAnchorPolicy.ts:66-80` | 锚连首帧还是视频 | **搬**：PR-1 搬成共享，两条落地共用 |
| `src/workbench/generationCanvas/agent/`（新文件，暂名 `shotKeyframeProjection.ts`） | 首帧投影一个函数 | **新**：PR-1 |
| `electron/productionRun/productionGenerationPresentationEdits.ts:66-80` | 这一次出价摆哪几项 | **改**：PR-1 首帧随行规则（合议第 12 条） |
| `src/workbench/generationCanvas/model/canvasReferenceConnection.ts:62-83` | 选边的种类 | **不改**，PR-0 调用（合议第 15 条） |
| `electron/shared/canvas/edgeAdmission.ts` | 边准入 | **不改**，PR-0 调用（参考图投影线的文件，合议第 15 条） |
| `src/workbench/generationCanvas/store/canvasAutoReference.ts` | 画布自动引用 | **原则上不改**；PR-0 测与它不重边、不冲 @。测出种类不一样才改这里（已有同源边只补 @），不在落地里绕 |
| `electron/shared/agentCapabilities/generationShotScope.ts:232-238`、`:342-385` | hand-over 意图、分波、冻结门 | **不改**（`settledWithResult:"checked"` 留着，是「点名重出就真重出」的保证） |
| `src/workbench/production/handOverPrecheck.ts:33-37` | 被拦原因 | **不改** |
| `src/workbench/ai/v4/agentPanelSpendCard.ts:253`、`:207-210`、`:330-342`、`:366` | 卡的等待态、量词、被拦提示 | **改**：PR-W（等待态、合并提示）；PR-1（首帧行、量词）。价只读 `deriveShotPrice` |
| `src/i18n/locales/agentPanelV4.ts:551-552`、`:587-588`、`:625-650`、`:1275` 一带 | 卡的文案；失败码话术 | **改**：PR-W、PR-1 随样张；PR-0 加外部宿主拒封码的中英两句 |
| `electron/shared/contracts/shotPricingRule.ts:44`、`:93` | 一镜多少钱 | **不改**（L-ux-spend PR-A 的主人，本系列只读） |
| `electron/capabilityCore/appIntegrationCanvasShot.ts:19-20`、`:324-391` | 头注；画布逐节点封 | **不改**（不变量） |
| `src/workbench/generationCanvas/runner/runProjectDelivery.ts:156` | 批准时冻输入 | **不改** |
| `electron/capabilityCore/generationTransportAdapters.ts:446-462` | 直接生成档 | **不改**；★4 写清会停，验收 #26 钉住 |
| `electron/capabilityCore/mcpGenerationMultiShot.ts:47-56`、`:63`、`:93`、`:535-560` | 草稿镜类型（手抄信封）；调度器可封范围 | **改**：PR-0 类型改成组合信封；探针证实后，含锚依赖的 Run 拒封；PR-1 同一判据并进首帧项 |
| `src/workbench/generationCanvas/runner/generationRunWaves.ts:19-20` | 按波执行的头注 | **改注释**：PR-0 删「new batch capabilities belong to the semantic scheduler」（合议第 11 条）；代码不动 |
| `src/workbench/generationCanvas/runner/generationRunController.ts:352-357` | 同一句的长版 | **改注释**：PR-0 删「新批量能力……只进语义调度器」那层，保留 `check:batch-machines` 那句 |
| `docs/plan/2026-08-25-p4-s7-legacy-converge.md:68`、`:101` | 那句的出处 | **补一句**：PR-0 写「已被 D2 一台发动机取代」，不改原文 |
| `electron/capabilityCore/mcpGenerationVideoResolve.ts:334` | 拒收提示 | **改**：PR-2 一句 |
| `skills/workbench-storyboard-planner/SKILL.md:80`、`:143`、`:148`；`storyboardLauncher.ts:57` | 技能文本 | **改**：PR-2 删 |
| `docs/engineering/concept-owners/reference.auto-mention.json` | 概念登记 | **改**：PR-0 notes 补 Agent 画布落地属于画布那一半 |
| referenceBindings 全部调用方（★2 列表） | 文稿行参考 | **不改** |

### PR-0 文件清单（回协调用）

产品代码（22 个；标「重叠」的是别的线大概率也改的，开工前对清单）：
- 信封与类型：
  - `electron/shared/generationShotEnvelope.ts`（判别联合）
  - `electron/shared/contracts/productionRunTypes.ts`（组合信封类型。**重叠**：PR-G 改同文件的版本常量，PR-A 若动价格类型也可能在此）
  - `electron/capabilityCore/generationOperationTypes.ts`（组合信封类型、`patch` 签名）
  - `electron/capabilityCore/mcpGenerationMultiShot.ts`（组合信封类型；拒封那一段等外部宿主探针证实后才写）
- 起草与改稿写入：
  - `electron/capabilityCore/generationDraftAdmission.ts`
  - `electron/capabilityCore/generationPlanPatch.ts`
  - `electron/productionRun/productionGenerationOperationStore.ts`
  - `electron/productionRun/productionGenerationPlanEdits.ts`
  - `electron/capabilityCore/mcpGenerationOperationMemoryStore.ts`
- 落地与回执：
  - `electron/productionRun/multiShotCanvasLanding.ts`
  - `electron/shared/canvas/materializeShotCandidate.ts`
  - `electron/shared/agentLane/draftCanvasLanding.ts`
  - `electron/productionRun/canvasLandingHost.ts`
  - `src/workbench/capability/multiShotCanvasLanding.ts`
  - `src/workbench/capability/landedShotIntent.ts`（落地指纹加锚 id）
- 视觉锚判定（道具过定妆）：
  - `electron/capabilityCore/anchorBible.ts`
  - `electron/capabilityCore/canvasGraph.ts`
  - `src/workbench/generationCanvas/model/anchorBibleKeys.ts`
  - `src/workbench/generationCanvas/agent/storyboardPlan.ts`（只删 `anchorKindToNodeKind`、改为调用方）
- 只改注释（合议第 11 条）：
  - `src/workbench/generationCanvas/runner/generationRunWaves.ts`
  - `src/workbench/generationCanvas/runner/generationRunController.ts`
- 文案：
  - `src/i18n/locales/agentPanelV4.ts`（拒封码中英两句。**重叠**：PR-A 改价格文案、PR-W 改卡文案都在这个文件）

文档与登记：
- `docs/engineering/concept-owners/reference.auto-mention.json`
- `docs/plan/2026-08-25-p4-s7-legacy-converge.md`（补一句）

测试：上面各文件旁的 `*.test.ts`，加免费探针与执行测试（验收 #5–#11、#21、#22、#25、#26、#28、#29、#31）。

明确不碰：`canvasReferenceConnection.ts`、`edgeAdmission.ts`（参考图投影线）、`shotPricingRule.ts`（PR-A）、`generationShotScope.ts`、`productionRunRepository.ts`（PR-G；锚字段经 `:452` 的整只 spread 自动落盘，已读码核过）、`agentPanelSpendCard.ts`（PR-W）、量具和演练文件（L-keyframe-gauge）。

## 合议已定（原待拍板 1–6）

| # | 事 | 定了什么 |
|---|---|---|
| 1 | PR-0 要不要等付费外观样张 | 不等，先合进 main；含 PR-0 的发版要等 PR-W（等待态）同版 |
| 2 | Agent 路比文稿路多一道过目 | 本系列不动文稿路；不对称进 TODO（草稿见下） |
| 3 | PR-G 要不要比 PR-2 早一个发版 | 不要。同版可发，发版说明写退回 v0.25.x 的风险 |
| 4 | 外部宿主拒封 | 先免费探针证实再拒封；文案词典中英两份；做通的任务卡草稿见「外部宿主路径」节 |
| 5 | 直接生成档停在定妆 | 接受（三种视觉锚都停） |
| 6 | 量具 J4b 加定妆一步 | 转 L-keyframe-gauge |

## 待协调拍板（本轮新出的，带推荐和代价）

| # | 事 | 推荐 | 代价 / 理由 |
|---|---|---|---|
| A | 合议第 12 条「已有结果的首帧不重出，靠 `settledWithResult:"checked"`」与代码相反 | **不靠范围表**：PR-1 在 `presentationScope` 一处加首帧随行规则（首帧项随视频进出价，当且仅当自己还没有成功结果），范围表不动，验收 #27 三条测试 | 读码：hand-over 这一格 `checked` = 交过去的已有结果也重跑（`generationShotScope.ts:237`、`:248-256`）；不重出由「这次出价摆了哪几项」决定（`productionGenerationPresentationEdits.ts:66-80`、`appIntegrationSpendConfirm.ts:189`）。改范围表会让「点名重出视频」不再重出，且违反表注「入口里不许再有分支」。代价：出价范围多一条规则，只认首帧项 |
| B | 合议第 14 条落法：道具锚也过定妆 | **改视觉锚判定**为 `visualAnchorKindOf`（image + meta `anchorKind:'prop'` 算道具），两份镜像同提交改，PR-0 因此多 2 个文件（`anchorBible.ts`、`canvasGraph.ts`；`anchorBibleKeys.ts` 本来就要改） | 依据只有「没有道具节点种类、先不崩」（§1.5）。不改共享的 `anchorKindToNodeKind`（会连文稿路一起改），不新注册节点种类（新可见卡，要样张）。代价：Agent 道具图节点多一个「定妆」钮（小界面，协调自批）；文稿道具与 Agent 道具在定妆上不对称，并进 2' 的 TODO |
| C | 合议第 11 条范围：同一句过期声明还在两处 | **一起处理**：`generationRunController.ts:352-357` 删同义那层；计划文档 `2026-08-25-p4-s7-legacy-converge.md:68`、`:101` 补「已被取代」一句 | 只删 `generationRunWaves.ts` 那句，另一半还在打架。`check:batch-machines` 那句仍成立，保留 |
| D | PR-0 要不要提前于 PR-A | **由协调定**；本卡照字面排在 PR-A 之后 | PR-0 不碰价格格子（锚行价沿用现有读法），技术上不依赖 PR-A。提前的好处：白花锚钱早一版止住；代价：PR-A 合入时锚行要跟着换读法（PR-A 本来就要全换） |
| E | 合议 5' 的字面期望在策略档不成立 | **推荐**：接受策略档退回（这就是合议第 5 条已接受的「停在定妆」），不改交接语义；把「`notSent` 且码为 `anchor_not_frozen`」并进 PR-W 的等待态，PR-0 只钉「锚照常交、视频零请求、定妆后可再交」 | 读码：策略档交出全部 `undecided`（`generationTransportAdapters.ts:453`），被拦的视频经头注④记 `not_sent`，卡按 `notSent` 画「没发出去 / 再试一次」（`agentPanelSpendCard.ts:102`、`:215-221`），没定妆时再按还是被拦，不花钱但白按。另一条路是让策略档也只交 sendable，要改交接与回合收尾（`:442-462`），收益只是少一次退回，不推荐。代价：PR-W 范围多一态，样张多画一种来路 |

## 交协调登记的两段草稿（子线不建卡）

**TODO 草稿（合议 2'）**：
> 文稿方案路的锚不过定妆（Agent 路过）——用 0.25 反馈与轨迹数「锚坏白花 N 段」的实际发生率：从 R2 轨迹里找「文稿批量出锚 → 同批视频 → 随后重出锚或删视频」的会话数；>0 即开设计卡，判据只能基于行上看得见的绑定（不得恢复从 `anchorIds` 推等待，09-30 合同）。范围含文稿道具锚（§1.5 的不对称）。复查：0.25 数据到齐后第一次周检。

**外部宿主任务卡草稿（合议第 4 条）**：见上「外部宿主路径」节引文。
