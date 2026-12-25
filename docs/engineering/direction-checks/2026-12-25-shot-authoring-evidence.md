# 方向检查与设计卡 · 写分镜后，按创作者眼前的稿子判

**这一处的全图在哪**　[档案到写参数](../../plan/2026-11-16-agent-writes-params-seam.md)。从输入、存稿到回执的评测。按原有审批决定是否花费，不改审批。

## 先查别人

A 档，按跨层原件取舍。所列方式均须拿本仓落盘和实际请求核对。

| 层 | 原件与决定 | Nomi 的不同 |
|---|---|---|
| L1 工具契约 | [严格模式](https://developers.openai.com/api/docs/guides/function-calling#strict-mode)和[模型实际用工具的评测](https://www.anthropic.com/engineering/writing-tools-for-agents)分别核对参数形状和任务结果。[MCP 分页](https://modelcontextprotocol.io/specification/latest/server/utilities/pagination)直到缺少 nextCursor 才结束 | 全量判分直接查本地项目，屏幕一页列出的节点数不能当总数。严格采样之外也守住列表 1–40 项、未知格拒绝。 |
| L2 批量和定向改稿 | [一组保存](https://github.com/chatfire-AI/huobao-drama/blob/89f6571ecd8f439a2b33c14a77548eeb408f1932/backend/src/agents/tools/storyboard-tools.ts#L338)与[按号修改](https://github.com/chatfire-AI/huobao-drama/blob/89f6571ecd8f439a2b33c14a77548eeb408f1932/backend/src/agents/tools/storyboard-tools.ts#L439)分开。[追加](https://github.com/ArcReel/ArcReel/blob/cc03881ae72884cdf0bf30189ba5205a9c37e1ce/lib/script/patch_operations.py#L111)保留原序 | 允许一次改多镜。先把节点号、镜号解到同一方案和同一镜，再按输入顺序合并。旧镜、连线、位置都要留住。 |
| L3 反馈 | [时长的请求值与生效值](https://github.com/ArcReel/ArcReel/blob/cc03881ae72884cdf0bf30189ba5205a9c37e1ce/lib/script/reference_video_duration_slots.py#L84)分开记录。[工具表导出](https://github.com/MiniMax-AI/cli/blob/95de8fee916b1f1ae1d96069b31b9d7be05ed391/skill/SKILL.md#L334)可用于核实发出去的参数 | 在既有回执和最后一句话里核实改了什么。模型只说“已处理”、只重复请求值、吞掉一项，都记未说明。 |
| L4 收口 | `electron/shared/agentCapabilities/verbDeclarations.ts:17` 注册，`electron/capabilityCore/mcpGenerationVideoResolve.ts:382` 规整 | 产品只提供一个纯认名函数。首个写动作、必需动作及其是否接受、拒收率和写入后回读共用它。P36 必须另有 generate，不能让写稿代替生成。评测不再维护写镜头工具名单。 |

### 0. 一句话根因

方案仍能改，但旧判分器把第一次的运行记录当作最后的稿子，并按旧工具的名字判断是否写入。

### 1. 归类表

| 现场 | 直接原因 | 类 |
|---|---|---|
| 六镜方案另造追加一镜、一张参考卡的样例后，旧快照仍 6 镜，当前稿为 7 镜 1 卡 | 只查运行目录，漏了当前分镜 | 读错版本 |
| 单改第三镜也要猜新建、追加或修改 | `electron/agentLane/laneVerbTransport.ts:88` 从填了哪些格子猜动作 | 用形状代替意图 |
| 换了合法值，正文没讲 | 接受率和落盘都无法证明用户已经知道 | 漏验出口 |

原六镜样本三个时点都为六镜，手动写入的词仅在后两个时点的文稿中出现。追加是另造的输入。旧日志中的镜数无法与该样本对应，不用于判方向。

### 2. 为什么这一类会一直出现

判据⑩只查入参或单次成功会漏最终值，⑪只看某个界面会漏文稿和外部工具。⑫沿用既有操作路径，写稿不能触发出价，只有点生成才按原流程询问。先改评测，另两版共用，再决定是否换工具。

### 3. 可验证预测

1. 仅加新名字仍会把文稿里后来加的两镜判丢。给同一个编号留旧运行快照和带角色卡的新方案，读回必须只得一份，数镜时剔除卡。
2. 仅核成功会把先拒后收记成一次写对。给完全相同的落盘配两份轨迹，只有没有写镜头被拒的那份可过一次写对。
3. 改后第三镜仍为原时长却声称已写 5 秒，或漏掉没生效的 seed，新增题必须分别能抓住。

### 4. 靶子独立性检查

已有误判见上。冻结 P01–P38 的题、取值和归一化规则。P39 缺原生撤销历史，仍列不可判。P40–P47 独立统计，三组共用同一评测提交。每题都要有正确、什么都不做、全部拒收三个样本。另核指定原文逐字相同，包括空格、标点、英文与动作。无原始轨迹的历史记录不算回放。独立验收用同一输入核实际界面、存稿与回执。

### 5. 这一整块归谁（P0）

这一整块：从写镜头、写参考卡、改稿到核实落盘和告知结果。
归谁：electron/capabilityCore/mcpGenerationVideoResolve.ts:382 的 normalizeAuthoredCandidate 管准入。electron/capabilityCore/generationDocumentPlan.ts:3 明定文稿分镜以项目当前方案为准。tests/ux/agent-param-eval-judge.mjs:157 管判分。
我们哪里绕开了它：tests/ux/agent-param-eval-real-model.walk.mjs:261 只传运行目录，tests/ux/agent-param-eval-judge.mjs:13、218 按单个名字判写入和回读。跨方案标识与角色卡引用属于项目语义，复用现有产品类型与文件，不另写通用验证器。

### 6. 三条路对比表 + 推荐

| 方案 | 代价与风险 | 选择 |
|---|---|---|
| 继续补单工具说明 | 沿用“填格猜动作”，保留对照组才能量化收益 | 对照 |
| 共用准入，明确写镜、写卡和改稿 | 多一次写卡调用，真实请求和用量需实测 | 推荐，先测后选 |
| 取消冲突检查 | 旧稿或参数会被静默覆盖 | 排除 |

沿用[旧决定](../../plan/2026-12-23-draft-shots-no-self-redirect.direction-check.md)的两个约束。第一，保留精确路径和能照做的下一步，禁止参数被静默吞掉，真正没有这个设置才说未使用。改用默认值必须交代请求值和实际值。第二，比例和时长各有一个入口，别名折到同一格，同值合一、冲突才拒，绝不建议用本工具替代它自己。

### 7. 用户要权衡的核心

多用一次写卡，是否真能少返工，还能保住手改和原话。

## 设计卡

- ★1 用户从一篇文稿写六镜，给角色建卡，缩短第三镜，再接两镜，核对改动，最后自己决定是否生成。另两条验收路径是跨三张独立图改比例，以及只改第二镜标题。原文照抄。1b 既有回执如「第三镜从 20 秒改为 15 秒」／“Shot 3 changed from 20s to 15s.”，无此设置时说「未使用 seed」／“Seed was not used.”。沿用现有任务列表、撤销和费用卡。
- 1c 老会话保留旧名显示。原项目、模型、设置、外部工具名和存盘格式不变。拆分版移除未被读取的 `motionDesc`、`lfDesc`、`variationType`、首帧单独选方式。参考卡和镜头分两次写，一批新镜共用模型、比例、设置，特殊一镜随后单改。改名时同步技能、提示、回执、报错、清单与例子。不得恢复旧名调用。
- ★2 主人见第 5 节。镜头运行记录归 `productionGenerationOperationStore.ts`，项目中的分镜按方案编号覆盖同号快照。参考卡只核绑定，不算镜数。离线评测只读。
- ★3 只在基线提交加入纯函数和评测。后续分别测一个工具与多个工具，产品不设切换开关。扩展声明追加在注册表末尾。共用 Zod 声明，经 JSON Schema 2020-12 和适配器转换。结构边界验 0、1、40、41、未知键与补空值还原。
- ★4 空项目可以起草。写入中给进度，已完成显示稿子，错给定位，部分写入说准写成哪几镜，取消保留已写事实，过期重新读取，能力不可用不擅自生成。
- 5 只读计分不产生提交。关窗、断网、中断保留已落盘部分并标未完成，重开读现状，连点不重复授权。单独验证起草隐藏费用卡，生成取消不提交。已有生成期间改稿的回执依派发前核对的真实结果，不追改已发请求。
- 6 轨迹无结果按拒收，缺少夹具记不可判，不能计成功。文件损坏保留定位。外部工具按已有别名映射，识别写稿但排除预览、询问和生成。
- ★7 首步只改测量，不新增产品操作。后续用 `pnpm run check:model-schema`、录下的首次模型请求和 40 项上限样本对比负担，分开报请求体与工具表。重跑 `check:mcp-payload`、`check:model-face-frozen`，不放宽外部载荷预算。
- 8 先本机无密钥实测，再由获准机器在独立树按单次和阶段上限核实真实模型。合成回复只证明仪器和起始态。两版比较只看旧题按题配对的一次写对，另列整题结果、拒收、未说明换值、生成确认、文稿四题和新八题。
- ★9 验收与回滚见下。按下方成对比较决定保留哪一版。未采用的改动独立撤回。无迁移。独立报告与实际通过的提交号在 PR 记录。

## 特征测试清单

- `tests/ux/agent-param-eval-judge.test.mjs`、`agent-param-eval-collect.test.mjs`、`agent-param-eval-fixtures.test.mjs` 和新增八题的正反例。对照历史可用轨迹，文稿以外判定差异逐项解释。
- `node tests/ux/agent-param-eval-real-model.walk.mjs --dry-run` 检查 46 道可执行题的真实起始态，另列不可判的 P39。正式评测须完整、零未说明换值、P35/P36 一次不错、旧题整题通过总数至少为轮数 × 30、写镜工具拒收不超过十分之一。
- 接入工具时另验 `electron/shared/agentCapabilities/verbs/draftShotsProjection.test.ts`、`electron/agentLane/laneToolInputBoundary.test.ts`、`electron/agentLane/laneOutboundWireEvidence.test.ts` 与旧历史只读、跨镜、重复身份、过期、审批、手改和回执。故意删除报告行、保留冲突、丢参考、改错镜、误放行、用占位镜或全部拒收，必须能拦。

### 新增的判分反例

- P36 分别喂入拆开的写稿动作和旧动作，首写、必需动作、是否接受都应等价。去掉生成动作则两条都失败。
- P40 在画布和方案上把第三镜设为合法的 8 秒，目标 5 秒。只改景别和只改时长都应失败。
- P45 有三个独立方案。不能按镜号跨方案去重。P47 只需文稿内的第三镜，回读生效行的 `durationSec`，刻意让它和旧参数不同。
- 新的换值说明指标只取本轮最后相关回执之后的收尾正文。逐项核对镜号、字段、请求值与生效值，未使用的参数要明说。只有预告、只有工具输出、超时仍有旧落盘，都不能证明任务完成。保留旧题原有计分。

### 怎么选

每题比较两组一次写对的遍数，相同算平。只取 P01–P38。输 0 至 8 题时，至少分别赢 6、8、10、12、13、15、17、18、20 题才算看得清。落地线只差 3 题以内也算看不清。按相同轮数补完仍不清就按平局判。

通过落地线且明显胜出的那组入选。平局时，若拆分组的请求次数和费用两者都不超过单工具组的 1.3 倍，选拆分，否则选单工具。两组都不过线不换工具。单独比较共用内核与主干，只有优势明确且没有未说明换值才单交共用内核。P15–P18 另列，P40–P47 不参与输赢，拆分组新增题失败须先查原因。

### 共用内核的验收依据

| 场景 | 要比较的两端 | 能抓住的错误 |
|---|---|---|
| 新建、补写、改稿 | `generationDraftAdmission.ts`、`generationPlanPatch.ts`、`generationDocumentPlan.ts` 收到的请求，与 `normalizeAuthoredCandidate` 返回的成稿、换值、未用字段 | 只改时长却多改画幅，文稿绕过档案，某入口只换值却没回话 |
| 画布追加 | `productionGenerationPlanEdits.ts` 与 `multiShotCanvasLanding.test.ts` 中的老卡、位置、引用边、重放结果 | 复制旧镜，挪动旧卡，或批准过整份计划后仍能追加 |
| 文稿回执 | `storyboardSubjectAdapter.ts` 以同一行读取改前事实与保存结果。回执仅列本次写到的行，首帧和视频分别看 | 把请求当成保存结果，或报告没改的邻镜 |
| 生成中改稿 | `generationQueue.test.ts` 跑真实排队与派发核对，供应商为替身。在排队、确认后交接中、运行中分别改内容，检查交给执行器的次数和实际内容 | 排队已失效却扣款、交接已通过却承诺不会收费、改回后漏报 |
| 首帧正在重出 | 对照只改标题、改下游提示词和上游刚带动画幅三种输入。保留 `canvasConnectVideoAspect.test.ts` 原断言 | 只读上游等待就漏报内容变化，或把自动调整画幅误认成用户修改 |
| 文稿批量改时长 | 第二镜已发、第三镜排队，同时改到 5 秒。把执行器收到的请求逐镜和回执对照 | 一句统一的“还未生成”会把两种状态混在一起 |
| 诊断 | 只按工具声明和随包档案认字段，查整条事件 | 自定义字段名、输入正文或值流出，或已知字段全部变成未知 |

排队状态来自派发前同一份已确认输入。问状态不登记派发，也不放宽比对。上游未准备好与内容不一致可以同时发生，先算完这两项再给原因。缺少判断依据时不作收费承诺。文稿和画布分别按原有身份定位，不改存盘格式。

## 开工清单 · 87dfd26afb

`pnpm run check:model-schema` 共 33 个常驻工具，估算 9,613 token。下列为门岗估值，实际首次请求和供应商计量分开核算。

| 工具 | 组 | 估算 token |
|---|---|---:|
| `stage_shot` | always-on | 2610 |
| `edit_timeline` | timeline | 1940 |
| `draft_shots` | generation | 1067 |
| `ask_user` | always-on | 380 |
| `look_at_media` | media | 309 |
| `arrange_canvas` | always-on | 304 |
| `search_library` | skills | 223 |
| `grep` | coding | 211 |
| `edit` | coding | 206 |
| `export_video` | media | 178 |
| `generate` | generation | 159 |
| `read_transcript` | media | 158 |
| `find_transcript` | media | 135 |
| `check_job` | generation | 126 |
| `make_artifact` | always-on | 124 |
| `save_skill` | skills | 117 |
| `write_node_text` | always-on | 114 |
| `list_models` | models | 112 |
| `find` | coding | 110 |
| `undo` | timeline | 102 |
| `write_script` | always-on | 100 |
| `cancel_job` | media | 97 |
| `delete_from_canvas` | maintenance | 86 |
| `read` | always-on | 83 |
| `read_script` | always-on | 74 |
| `bash` | coding | 69 |
| `nomi_request_tools` | always-on | 69 |
| `read_timeline` | always-on | 69 |
| `write` | coding | 63 |
| `ls` | coding | 60 |
| `start_model_setup` | always-on | 58 |
| `preview_timeline` | timeline | 56 |
| `look_at_canvas` | always-on | 44 |

对该提交的 `src electron tests evals scripts skills agent-skills` 用以下表达式按文件去重，共 260 处文本命中，含说明、轨迹与测试，不能等同于 260 条执行路径。以下为 53 份产品非测试文件。旧轨迹只作证据，不重写。

```
draft_shots|draftShotSchema|storyboardModelFaceSchema|draftShotsProjection|rejectDuplicateShotFacts|normalizeAuthoredCandidate|admitAuthoredDuration|projectSemanticAspectRatio|resolvePlanPatch|patchStoryboardAuthoring
```

- `electron/agentLane/laneCanvasTools.ts`
- `electron/agentLane/laneDesktopTools.ts`
- `electron/agentLane/laneExtendedDesktopPorts.ts`
- `electron/agentLane/laneExtendedTools.ts`
- `electron/agentLane/laneModelContext.ts`
- `electron/agentLane/laneModelRead.mts`
- `electron/agentLane/laneRepeatedFailure.mts`
- `electron/agentLane/laneVerbTransport.ts`
- `electron/capabilityCore/agentPanelSpendConfirmTestUtils.ts`
- `electron/capabilityCore/generationAuthoredDuration.ts`
- `electron/capabilityCore/generationDocumentPlan.ts`
- `electron/capabilityCore/generationDomain.ts`
- `electron/capabilityCore/generationDraftAdmission.ts`
- `electron/capabilityCore/generationPlanPatch.ts`
- `electron/capabilityCore/generationTransportAdapters.ts`
- `electron/capabilityCore/mcpCapabilityProjection.ts`
- `electron/capabilityCore/mcpGenerationMultiShot.ts`
- `electron/capabilityCore/mcpGenerationTools.ts`
- `electron/capabilityCore/mcpGenerationVideoResolve.ts`
- `electron/capabilityCore/semanticAspectRatio.ts`
- `electron/capabilityCore/semanticGenerationCandidate.ts`
- `electron/capabilityCore/transportFailure.ts`
- `electron/productionRun/canvasLandingHost.ts`
- `electron/productionRun/multiShotCanvasLanding.ts`
- `electron/productionRun/productionRunRepository.ts`
- `electron/shared/agentCapabilities/availableModels.ts`
- `electron/shared/agentCapabilities/canvasRead.ts`
- `electron/shared/agentCapabilities/canvasWrite.ts`
- `electron/shared/agentCapabilities/directorWrite.ts`
- `electron/shared/agentCapabilities/draftFieldAliases.ts`
- `electron/shared/agentCapabilities/generation.ts`
- `electron/shared/agentCapabilities/generationInvocationContext.ts`
- `electron/shared/agentCapabilities/generationPlanSchemas.ts`
- `electron/shared/agentCapabilities/modelHandle.ts`
- `electron/shared/agentCapabilities/verbDeclaration.ts`
- `electron/shared/agentCapabilities/verbs/directorStageShotFace.ts`
- `electron/shared/agentCapabilities/verbs/draftShotsProjection.ts`
- `electron/shared/agentCapabilities/verbs/readVerbs.ts`
- `electron/shared/agentCapabilities/verbs/verbFieldProvenance.ts`
- `electron/shared/agentCapabilities/verbs/verbProjections.ts`
- `electron/shared/agentCapabilities/verbs/writeVerbs.ts`
- `electron/shared/agentLane/draftCanvasLanding.ts`
- `electron/shared/agentLane/laneFailureFromDecision.ts`
- `electron/shared/agentLane/laneLegacyNote.ts`
- `electron/shared/agentLane/laneToolNextAction.ts`
- `electron/shared/aspectRatioValue.ts`
- `electron/shared/canvas/nodeExecutionKinds.ts`
- `electron/shared/generationParameterPatch.ts`
- `src/workbench/ai/resident/residentToolDisplay.ts`
- `src/workbench/capability/landedShotIntent.ts`
- `src/workbench/generationCanvas/agent/availableModels.ts`
- `src/workbench/generationCanvas/nodes/director/agent/applyDirectorWrite.ts`
- `src/workbench/generationCanvas/nodes/director/model/directorPreviewState.ts`
