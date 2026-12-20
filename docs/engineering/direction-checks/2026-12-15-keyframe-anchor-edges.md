# 方向检查：分镜起草时，本镜的关键帧不算视频镜头的输入（2026-12-15）

线：L-agent-keyframe-ref 第 1 段（只写文档）。基线 `origin/main` = b40678e8e。证据统一存在 `/Users/aoqimin/Nomi-coord/tmp/keyframe-ref/evidence/`。
触发条件：交接处 agent-writes-params 14 天内第 N 次 fix（N 怎么数见 §1 末尾），同时这条线派到了第 3 轮及以上。
第 1b 段第二版（同日）改了四处：§2 的执行路、§5、§6、§7。原因是应用内主路的执行方是画布发动机，不是调度器。配套设计卡同步重写。
第 1c 段（同日，盲审合议 16 条，结论「改后采纳」）改了 §5、§6、§7：版本从内容推导、首帧投影一个函数、依赖落地后以边为准、道具锚也过定妆、过期的「新批量能力归语义调度器」随 PR-0 删、外部宿主先探针再拒封、系列排在价格单主人 PR-A 之后。逐条落点见设计卡文首对照表。

**这一处的全图**：`docs/plan/2026-11-16-agent-writes-params-seam.md`（在 `docs/engineering/seams.json` 的 `agent-writes-params` 下；owner 一栏写的是「未定（方向待用户定：模型只有一个把手，Agent 只说意图，宿主用面板同一组档案函数落参数）」）。
注意：这个交接处登记的路径前缀**不含** `electron/capabilityCore/generationDraftAdmission.ts`、`mcpGenerationVideoResolve.ts`、`generationPlanPatch.ts`，也不含两条落画布路径。所以起草准入本身被改了多少次，交接处的计数器看不见（见 §4）。

### 0. 一句话根因

「这一镜计划里会有哪些输入」没有唯一主人。技能文本、起草准入、回执、Run 计划落盘、两条落画布路径各自推一份，只有文稿方案那条落地（`buildShotRowNodes`）把本镜关键帧当成视频的首帧输入。所以起草准入拿「现在已挂上的参考图」去核「这一镜打算从自己的首帧图起步」这个意图，判它缺图。反过来，就算准入放过，Run 计划落盘时也只存候选，关键帧和锚的意图在那一步整个丢掉，后面的回执、落地、执行都看不到。

### 1. 归类表：bug → 直接原因 → 类

起草写参数这条路（模型面 → 起草准入 → 回执 → 落画布）上，2026-11-16 交接处全图建立以来的 fix 提交如下。`git log` 的范围是 writeVerbs、draftShotsProjection、generationDraftAdmission、mcpGenerationVideoResolve、generationPlanPatch、semanticGenerationCandidate、laneToolInputBoundary、draftCanvasLanding、mcpGenerationTools、mcpGenerationMultiShot、generationPlanSchemas 和分镜技能 SKILL.md，共 13 个。

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| 7edc48c68（11-16）外部 Agent 交卡后正式生成 | 门和起草读的是启动时的模型表快照 | 无关（目录读取） |
| 4ee3ca180（11-17）参数值进门统一类型 | 30 处各自转类型 | 同交接处，另一类（参数值多家） |
| **61194e769（11-22）起草拒收显式吃图方式缺槽** | 显式 `modeId` 吃图但没挂图时，草稿静默变成文生；修法是起草期用 `validateModeConstraints` 核「现在已挂的参考 + 同批锚」，喂不饱就拒 | **本类起点**：拿执行期的槽判据核起草意图。反例 B 只放行了同批视觉锚，**漏了本镜关键帧这个形状** |
| 6b5fa9f61（11-23）只报已确认落位 | 回执说落了，画布没落 | 本类的另一面：回执、落地、准入三方不一致 |
| 24b2904b8（11-23）只起草不生成 | 生成暂停没被遵守 | 无关 |
| ca6be3e8b（11-24）声明的供应商与 Wan 线名 | 方式 / 变体在规划里没带住 | 近邻（方式身份） |
| 49d8597b4（11-28）重名 modeId、整批原子改 | 方式归属表片面 | 近邻（方式身份） |
| 734869b38（11-28）modeId 查目录、保留 storyboard carrier | 分镜字段在投影里丢失 | **本类**：分镜字段过一层就丢一个 |
| 14e4aa21f（12-06）手建方案经文稿解析 | 方案的家认错 | 近邻（方案的家有两个） |
| 41f991431（12-09）花钱准入、D2 参考范围交接 | 参考范围交接 | 近邻（参考归属） |
| 8787a8606（12-10）面板走查回归 | 界面 | 无关 |
| 429d1de70（12-13）闭合错误投影、重试熔断 | 拒收后怎么展示、怎么不死循环 | 下游：处理的是被拒之后，不是不该拒 |
| dcea01d3e（12-13，#1922）技能改教模型面字段名 | 技能文本和模型面 Schema 是两份真相 | **本类**：技能文本是「一镜怎么写」的又一个家 |
| **今天（#1922 付费）** | 13 镜 `modeId:"i2v"` 加本镜关键帧，起草准入判「got 0 reference(s)」 | **本类** |

**「第几刀」怎么数**：任务书写第 14 刀，我没找到能复现 14 的算法，给出两个能复现的数。
- 按交接处前缀用 `seamFixCommits` 算 14 天窗口，是 **18** 个（脚本 `/private/tmp/claude-501/s/098721816668/scratchpad/seamcount.mjs`）。除了上表里也出现的那几个，其余是推理档位、会话落盘、MCP 签名、走查回归这类，跟本类无关（按提交标题和改动文件判断，没逐条读正文）。
- 按上表手挑的起草路径文件算，是 **13** 个。
- 13 加今天这次刚好 14，可能只是巧合，不作推断。真正属于本类（「一镜的输入和意图有好几个家」）的是 61194e769、6b5fa9f61、734869b38、dcea01d3e 加今天，**共 5 次**。

### 2. 为什么这一类会一直出现

结构层的原因：同一件事实「这一镜到发送时会有哪些输入」有 7 个家，每次 fix 只把其中一个家对齐到当时撞上的形状。

| 家 | 位置 | 关键帧算不算视频的输入 | 锚算在谁头上 |
|---|---|---|---|
| ① 技能文本 | `skills/workbench-storyboard-planner/SKILL.md:80`、`:142-143` 教「引用了视觉锚就必须显式选吃图方式」；`:130` 教「新建时别编锚 id，回读后再补 anchorIds」 | 文字说系统会自动连 first_frame（`:76-81`） | 视频 |
| ② 起草准入 | `electron/capabilityCore/generationDraftAdmission.ts:24-42`，经 `mcpGenerationVideoResolve.ts:311-340` | **不算** | 视频 |
| ③ 改草稿准入 | `electron/capabilityCore/generationPlanPatch.ts:143`；`extraReferenceDemands` 唯一的调用点 `:273` **从来不传** | 不算 | **锚也不算** |
| ④ 回执 | `electron/shared/agentLane/draftCanvasLanding.ts:158-172`（是 ② 的私有复制），`:209` 处读的是工具结果里的 `operation.shots` | 不算 | 代码上算在视频头上；**实际一个也算不到**，因为它读的 shots 已经没有 storyboard 字段（见 ⑦）。探针二回执逐镜 `references=0`、`effectiveMode=t2v` |
| ⑦ Run 计划落盘 | `electron/productionRun/productionRunRepository.ts:452` 只存 `generationShotEnvelopeOf`（`electron/shared/generationShotEnvelope.ts:50-57`：shotId/role/included/title）加 candidate；类型 `electron/shared/contracts/productionRunTypes.ts:296` 的 `ProductionGenerationShot` 本来就没有 storyboard 字段 | **整个丢掉** | **整个丢掉** |
| ⑤ 文稿方案落地 | `src/workbench/generationCanvas/agent/storyboardPlan.ts:266-352`（`:348` 连 first_frame 边）加 `storyboardAnchorPolicy.ts:66-68` | **算**（建首帧图节点和边） | 有关键帧时落在**首帧图**上 |
| ⑥ 画布 Agent 落地 | `electron/productionRun/multiShotCanvasLanding.ts:248` 起 → `src/workbench/capability/multiShotCanvasLanding.ts:52` 起 | **整个丢掉**（线类型里没有 storyboard 字段，上游 ⑦ 也已经丢了） | **锚的边也丢掉** |

执行也有两条路（第 1b 段更正；第 1 段写错了）：
- **应用内全部走画布发动机**：Agent 付费卡点「生成」、「直接生成」档、创作者在画布上点生成，都是这一台（`electron/capabilityCore/canvasHandOver.ts` 头注「D2 第③步：一台发动机」；渲染层 `src/workbench/capability/productionHandOverShotsOp.ts`）。它按画布上的边分波，能解析 first_frame，有定妆门（`generationShotScope.ts:342-385`）。
  - 已验证：量具 `probe2.log`，锚和视频两笔都是 `engine:"canvas"`。
  - 量具「不知道 1」场景 B 证明，首帧图先出、视频带首帧，在一次批准里能走通。
- **批次调度器只服务外部 MCP 宿主，以及升级前批过的旧卡**（`decideShotClaim.ts` 的 lastShotEngine 注释）。第 1 段写的「Agent 调 generate 走调度器」，对应用内主路不成立。
- 所以出血的真正位置在**落地**：`src/workbench/capability/multiShotCanvasLanding.ts:243` 写死 `edges: []`。发动机只认边，没有边，锚的产物就进不了视频请求（已验证：`probe2.log` 视频请求不带任何参考，画布 0 条边）。

这 7 个家互相矛盾。① 一边要求新建时不写锚 id，一边要求写了视觉锚就必须用吃图方式。② 和 ③ 又要求吃图方式此刻就喂饱。真模型照 ① 写出「i2v + 关键帧 + 暂无 anchorIds」，被 ② 拒（推断：真模型的入参原文没留下，依据是拒收从 `shots[5]` 起、模型事后的说法和创作者原话）。拒收文案本身只给两种补法：挂参考，或者 `omit modeId for text generation`（`mcpGenerationVideoResolve.ts:334`），等于把模型往文生视频上推。模型照做改成 t2v，并对创作者说「系统会自动把关键帧以 first_frame 连到视频」，可 ⑥ 根本不建关键帧。

任务书的问题是：是不是「起草时的意图」和「执行时才有的素材」被同一个校验当成了同一种状态？**是，但只答对了一半**。另一半是意图根本没被带到执行。只放宽 ②，第一稿会被收下，但关键帧在 ⑦ 落盘时就静默丢了，⑥ 落不出首帧节点，镜头按 `canvas.send-mode` 现算变成文生视频。这正是任务书要防的那个「全部拦下」反例，只是换成系统自己替模型做了。

还有一处概念冲突：`canvas.send-mode` 的主人 `electron/shared/modelArchetypes/modeForInputs.ts:1-6` 写明「方式不是存着的真相……节点上存着的 modeId 只是偏好」。② 却把起草时写下的 `modeId` 当硬要求，拿此刻的输入去核。这就是绕开主人的地方。

#### 三条体验铁律

| 铁律 | 类根因要回答的问题 | 最小证据 |
|---|---|---|
| ⑩ 说的=摆的 | 关键帧、锚的意图，在草稿、画布节点和边、执行请求三站是否一致？ | **今天不一致**。免费探针中，i2v 加锚的第一稿被收下，回执逐镜写 `effectiveMode=t2v (文生视频), references=0`，画布 18 个节点、0 条边、0 个首帧图节点（`evidence/probe-anchor-i2v/keyframe-i2v-anchor-probe.json`）。付费那次模型说「系统会自动连 first_frame」，画布上同样没有首帧节点（`evidence/paid-1922/01-storyboard-draft-after-turn.png`） |
| ⑪ 能选到 | 关键帧作为首帧输入，是否在 Agent、画布、分镜、批量各入口都选得到？ | 文稿方案入口选得到（⑤），画布 Agent 入口选不到（⑥） |
| ⑫ 点了=以为的 | 本段不改可点的东西 | 不适用：只写文档 |

### 3. 不改结构的话，接下来会冒出什么

| 预测 | 怎么验证 |
|---|---|
| 只在 ② 里把关键帧算进去（沿原方向），付费 `firstDraftAccepted` 会变绿，但画布仍是 13 个纯视频节点、0 个首帧图，回执仍写 `effectiveMode=t2v`，创作者点生成拿到的是文生视频 | 跑 `evidence/keyframe-i2v-probe.walk.mjs`（免费），看 `canvas.storyboardKeyframeNodes` 是否为 0、回执的 `effectiveMode` |
| 今天就已经存在：Agent 起草的视觉锚在画布 Agent 路径上一条边都不连，角色一致性靠不住。下一个用户报告会是「锚没连上 / 人物每镜不一样」 | **已验证**（量具线免费实核）：`probe2.log` 中画布 0 条边，视频出站请求没有任何参考键，锚图白出；量具 J4a、J4b 今天红（`gauge-report.md` §4、§6） |
| 真模型照技能先建、后补 anchorIds 时，改草稿准入（③）不算锚，补 anchorIds 加 i2v 的那一步也会被 `mode_input_missing` 拒 | 免费夹具：先建草稿，再用 `operationId` 加 `shotId` 补 `{anchorIds, modeId:"i2v"}`，看是否被拒（**未验证**，按代码推断：`generationPlanPatch.ts:273` 不传 `extraReferenceDemands`） |

### 4. 靶子独立性检查

- 量具 `tests/ux/_agentStoryboardDraftSteps.mjs` 和两条走查是 #1922 那条线写的。
- **免费演练测不到这一类**：剧本写的是 `taskKind:'text_to_video'`，没写 `modeId`（`tests/ux/agent-storyboard-draft-real.rehearsal.walk.mjs:21-28`）。今天原样跑一次是绿的：1 次起草、0 次拒、`firstDraftAccepted=true`，回执逐镜 `effectiveMode=t2v`（`evidence/rehearsal.log`）。
- **判分会给「全部拦下」记通过**：`scoreDraftTrace` 只数拒收次数和回合是否成功，不看关键帧是否落成首帧节点和边、视频方式是否被降成文生。付费那次真模型降成 t2v，量具记的是 `turnSucceeded=true`。
- 这个交接处的计数前缀漏掉了起草准入的三个文件（见文首），所以 61194e769 这一刀的后续没被计进热点。
- 先修靶子：量具加两项判据（见设计卡 ★9），免费演练改成真模型的写法（i2v 加关键帧，加一个带锚的变体），再动产品代码。

### 5. 这一整块归谁（P0）

这一整块：分镜计划里一镜的输入投影（关键帧、视觉锚、已挂素材 → 这一镜的节点、连线、发送方式），以及起草准入、回执、落画布对它的共用
归谁：我们唯一的主人有两处，一是发送方式按输入现算 `electron/shared/modelArchetypes/modeForInputs.ts:194`（`modeForInputs`，概念 `canvas.send-mode`）加槽判据 `electron/shared/videoCapabilities/crossFieldConstraints.ts:93`；二是计划镜到节点和边的投影，现在只在渲染层 `src/workbench/generationCanvas/agent/storyboardPlan.ts:266`（`buildShotRowNodes`，含 `:348` 的 first_frame 边）。分镜是领域本身，没有现成库可接。第 1c 段定：首帧投影从 `buildShotRowNodes` 抽成一个函数，文稿与 Agent 落地共用（合议第 8 条）；落地以后依赖的主人是画布上的边，Run 计划里的锚 id 和首帧项只作落地输入（合议第 9 条）；一镜多少钱的主人是 `deriveShotPrice`（L-ux-spend PR-A）
我们哪里绕开了它：`electron/capabilityCore/generationDraftAdmission.ts:24` 自己推锚需求、不算关键帧；`electron/shared/agentLane/draftCanvasLanding.ts:158` 复制了一份；`electron/capabilityCore/mcpGenerationVideoResolve.ts:376` 把起草时的 `modeId` 当硬要求，用此刻已挂的参考去核（违背 `modeForInputs.ts:1-6`「存着的 modeId 只是偏好」）；`electron/productionRun/productionRunRepository.ts:452` 落 Run 计划时只存候选，把关键帧和锚的意图整个丢掉；`electron/productionRun/multiShotCanvasLanding.ts:248` 和 `src/workbench/capability/multiShotCanvasLanding.ts:52` 这条落地因此也不建首帧节点和锚的边，`:243` 干脆写死 `edges: []`，而画布发动机只认边。技能 `skills/workbench-storyboard-planner/SKILL.md:80`、`:143` 教模型必须显式选吃图方式。（第 1 段这里还写了「Run 调度没有首帧层」。那只对外部宿主路径成立，应用内主路不经过调度器。）
另一个已有主人被绕开：`reference.auto-mention` 已登记「画布那一半用边」（`docs/engineering/concept-owners/reference.auto-mention.json`）。Agent 画布落地是画布节点，却没有按画布那一半建边
还有两处主人声明过期或缺位（第 1c 段读码）：
- Run 版本号没有主人：`envelopeFor` 每次写都盖常量（`productionRunRepository.ts:98-101`，8 处写入点），任何旧构建写一次就把新版本降回去。改为从内容一处推导，写口按盘上版本拒写（合议 7'）。
- 「新批量能力只进语义调度器」（`generationRunWaves.ts:19-20`、`generationRunController.ts:352-357`，出处 `docs/plan/2026-08-25-p4-s7-legacy-converge.md:68`）与 D2「一台发动机」打架，随 PR-0 删（合议第 11 条）。
- 道具锚不过定妆的依据只是「当时没有道具节点种类、先不崩」（提交 22da34db4），不是产品决定。视觉锚判定改为 `visualAnchorKindOf`，道具也过定妆（合议第 14 条）。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修 | 在 ② 和 ④ 的锚需求里各加一行：`keyframe.enabled` 算一个 image 需求 | 很小（约 20 行，两处同改） | 会。⑦ 和 ⑥ 仍丢关键帧和锚，模型被收下但画布和执行是文生；③ 照旧不算锚；下一个形状（尾帧、参考视频）再加一行 | 用户看到的结果变差：付费那次至少被拒后知道，修了以后是静默变成 t2v，违反铁律 ⑩ | 否 |
| 换一种做法（第 1b 段第二版，第 1c 段按合议修订） | 依赖只有一种写法：**画布上的边**。<br>① 起草准入一处读锚和关键帧意图：锚种类、视觉锚 id、`role:'keyframe', forShotId` 计划项（判别联合）。<br>② 存进 Run 计划。<br>③ Agent 画布落地只读计划项建节点和边：<br>· 锚落成角色/场景/图片节点，节点种类与文稿路同一个 `anchorKindToNodeKind`，道具图节点带 `anchorKind:'prop'`；<br>· 首帧节点和 first_frame 边由从 `buildShotRowNodes` 抽出的同一个函数产出；<br>· 锚连到首帧，没有首帧就连到视频（同 `storyboardAnchorPolicy`）；连边按现成的落地指纹（`landedShotIntent.ts`）：Agent 这次加的锚连、这次删的拆、没变的不动，创作者删掉的边不补回；改稿命令带上锚 id，改稿给已有的镜加锚也能连上。<br>④ 执行不新写：画布发动机按边分波，角色/场景/道具锚都过现成的定妆门（协调拍板 A1，合议第 14 条）。已有结果的首帧不重出，由出价范围 `presentationScope` 一处保证（合议第 12 条：读码发现范围表 `settledWithResult:"checked"` 的意思相反，交协调定）。<br>⑤ 文稿那一侧不动，仍按 09-30 合同用 referenceBindings。<br>⑥ 技能只说意图。同批删掉 ② 和 ④ 的两份锚需求推导。<br>调度器（外部宿主）另线做，本系列先用免费探针证实它也白花，再让它对含锚依赖或首帧项的 Run 拒封（落地分不出将来谁执行，调度器又不读边）。<br>Run 版本从内容一处推导，读到不认得的版本抛带码错误（不回 `null`，否则单点生成的认领会悄悄放行）、任务列表逐个接住，写口按盘上版本拒写 | 中等。排在价格单主人 PR-A 之后，拆成 PR-0 止血（锚边 + 道具定妆 + 回执读边，先做免费探针，可先合进 main，发版要和卡的等待态 PR-W 同版）→ PR-G 读 Run 版本门 → PR-1 关键帧消费方 → PR-2 关键帧生产方。四个可同版发，退回 v0.25.x 的风险写进发版说明。不加调度层，不改授权不变量，不碰参考图投影线的文件 | 不会从这些家再出现。新形状（尾帧、参考视频）也表达成边，走同一个落地 | 有角色/场景/道具锚时多一步定妆，「直接生成」档会停在定妆，出价退回给人（卡上这一态归 PR-W，不再画成「没发出去 / 再试一次」）；付费卡外观要随 1a/1b/1c 出样张，「先只出首帧」次要动作交用户看样张时定；老草稿锚 id 当初没存，补不出边；最坏情况（只在退回 v0.25.x）是 N 张首帧 + N 段不带首帧的视频 | **推荐** |
| 删掉 | 最小能删的单位：只删起草期的显式方式硬校验（`mcpGenerationVideoResolve.ts:376-377` 那一个分支），方式交回发送时由 `modeForInputs` 现算 | 很小 | 会。11-22 那个原始 bug（回执说吃图、实际文生）回来；关键帧和锚在 ⑥ 上照丢 | 正是任务书点名的「把起草期校验整个关掉」 | 否（但推荐路线里本来就会删掉这个分支的「硬要求」语义，见设计卡 ★3） |

推荐「换一种做法」。理由：只有它让三个结果同时成立：第一稿被收下，画布上真有首帧图和 first_frame 边，生成时视频真用首帧图。依赖结果的一方（创作者）多付的是 13 张首帧图的钱，这是他原话要的（「先出首帧图片，再用它生成这一镜的视频」）。

### 7. 用户要权衡的核心

只修拒收，等于把「被拒」换成「静默变成文生视频」。要让第一稿收下、并且真用上关键帧和锚，Agent 起草的分镜就得把它们落成画布上的边。画布发动机本来就按边分波、按定妆门过目，执行这一半一行都不用新写。代价有三：多花首帧图的钱（创作者原话要的）；有角色、场景或道具锚时多一次定妆（协调拍板：锚坏了白花 N 段视频，值得过目；道具不过目没有产品依据）；付费卡外观要随样张改。工作量落在 Run 计划和落地上，不在校验和调度上。
还有一处交用户在看样张时定：付费卡要不要给「先只出首帧」的次要动作。默认是一下出完首帧和视频；首帧整体跑偏时，次要动作能省下 N 段视频的钱，代价是多一个按钮。
（第 1b 段第一版把重心放在「Run 调度加依赖层」，是把执行方认错了，已更正。）

## 特征测试清单（动结构前先锁住）

- 已钉住（免费，今天跑过，证据在 `evidence/`）：
  - 原版演练：`tests/ux/agent-storyboard-draft-real.rehearsal.walk.mjs` 绿（量具缺口的现状）。
  - 探针一 `evidence/keyframe-i2v-probe.walk.mjs`：i2v 加关键帧，没有锚，被拒；改 t2v 后收下，画布 13 个视频、0 个首帧图、0 条边。
  - 探针二（带锚变体，不是付费那次的原样；付费那次推断是镜头没写 `anchorIds`）`evidence/keyframe-i2v-anchor-probe.walk.mjs`：5 个锚加 13 镜 i2v 加 `anchorIds:[anchor-1, anchor-3]` 加关键帧，收下，但画布 18 个节点、0 条边、0 个首帧图，回执逐镜 `effectiveMode=t2v`。同一个探针里，模型自带锚 id（`char-oldman`）在新草稿上被工具边界拒，原文是 `shotId only addresses a shot inside an existing draft`。
- 现有单测（`git grep` 找到的，都不含关键帧形状）：`electron/agentLane/agentSameKernelPokaYoke.test.ts`（锚需求和回执）、`electron/capabilityCore/draftTimeParameterAdmission.test.ts`、`electron/capabilityCore/generationPlanPatch.test.ts`、`electron/parity/modeInputCheck.test.ts`、`src/workbench/generationCanvas/agent/storyboardPlan.test.ts`（文稿方案落首帧节点）。第 2 段动手前，要先把「i2v 加关键帧、无参考」和「i2v、什么都没有」两个形状各写一条现状测试，**未写**（本段不改仓库）。
