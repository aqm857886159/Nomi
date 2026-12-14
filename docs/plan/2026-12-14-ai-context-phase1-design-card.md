# 《AI 上下文全层治理 · 第 1 期设计卡》

> **改动名**　AI 上下文全层治理第 1 期 · 补齐入口与注册点，删除重复事实和失效方案，恢复文档阻断门  
> **线 / 负责人**　AI 上下文治理线负责实现，Mac 主控负责封存、范围裁决与合入，另一条线负责独立验收  
> **类别**　[其他] [工程基础设施] [开发代理上下文] [新增功能 / 性能]  
> **测量基线提交**　`4ba46d4430dedd40bd2470f52c8f6540f11cd138`  
> **设计核对提交**　`f178e4b90f36897263da01dfece8a8145ae9b172`  
> **前置基线**　#1940 第 0 期盘点及三模型盲测，#1924 第 14、24 轮裁决  
> **效果复查日：2027-01-14**  
> **审批流程：Mac 单向门封存 + 独立盲审**  
> **当前阶段**　设计待封存。已核对仓库现状，尚未实施、删档、重跑盲测或恢复阻断门。

## 一、设计结论

**第 1 期的首要目标是让开发代理从入口找到真正接线的位置。** 同时减少常驻指令中的重复事实，清掉搜索会命中的失效方案，让以后新增的错误引用在合入前被发现。

第 0 期的三个模型都很少引用不存在的符号。差异最大的是能否找全一项能力实际经过的入口、装配点、注册表和使用者。只清理旧文档，没有覆盖本次测量暴露出来的主要缺口。

本期交两项可独立验收的结果。

| 交付 | 做到什么 | 主要判据 |
|---|---|---|
| PR 1A | 从任一受支持的核心子系统入口，找到可核实的注册点、合同与验证入口 | 同题必答锚点精确命中率、留出题表现、接线变异测试、提示字节预算 |
| PR 1B | 方案目录只保留现役方案，机读材料有明确归宿，文档门重新阻断错误 | 引用普查闭合、独立抽检、活索引双向一致、旧工作流退役、阻断门零基线 |

不新增 `check:ai-context-integrity`。不新增手抄事实同步器。不合并子目录指令。不创建历史方案归档目录。不改写 Git 历史。

### 基线身份及证据边界

| 项目 | 测量提交 | 设计核对提交 |
|---|---:|---:|
| Git 跟踪文件 | 15,645 | 15,697 |
| `docs/` 跟踪文件 | 5,171 | 5,182 |
| A 层 | 140 | 140 |
| B 层 | 54 | 54 |
| C 层 | 1,066 | 1,073 |
| D 层 | 4,119 | 4,123 |
| E 层 | 10,266 | 10,307 |
| 子目录 `CLAUDE.md` | 23 | 23 |
| 根因合同 | 1,039 | 1,040 |
| 设计板清单 | 73 | 74 |
| 架构正文 | 50 行、13,039 B、78 个符号锚点 | 相同 |

设计核对提交相对 `f276de20577822f1146d58a464659bfbf6f26bdc` 仅新增 #1940 的五个文件。工作树只读核对前后均干净。本地跟踪引用已移动到 `df9495f411bd`，本卡仍固定采用上述两个提交，避免混用移动基线。

三模型评分、必答锚点覆盖率、30 天归因和在途 PR 名单沿用封存材料。盲测题面与对应评分表未作为这份工作树的跟踪文件提供，不以仓内其他同名评分表替代。下列目标值均为本卡提议的验收阈值，等待封存，不能当作第 0 期实测结果。

---

## 设计卡

### ★0 先查别人

| 证据梯队 | 出处与做法 | 对本次决定的影响 |
|---|---|---|
| 有数据的同类研究 | [ETH Zürich SRI Lab · Evaluating AGENTS.md](https://arxiv.org/abs/2602.11988) 在 SWE-bench Lite、AGENTbench 上对比仓库上下文。自动生成的大段介绍使任务成功率平均下降约 3%，推理成本增加约 20%–23%。这是最接近本次问题的受控测量，同时看成功率和成本。 | **改变了**交付目标。删重复事实，按任务提示必要接线，禁止把整个架构表塞进每轮上下文。 |
| 本仓真实测量 | `docs/engineering/ai-context-map.json` 与第 0 期三模型封存结果。模型引用的符号多数存在，必答集合仍然缺项。 | **改变了**主指标。把必答锚点精确命中率置于有效引用率、删档量之前。 |
| 本仓已运行代码 | `scripts/docs-index-lib.mjs#validateArchitectureAnchors`、`scripts/build-capability-index.mjs#buildCapabilityIndex` 已分别承担声明检查和按路径提示。 | **确认了**复用既有门岗及读口。表格结构只解析一次，接线结果按需投影。 |
| 官方机制 | [Claude Code Memory](https://docs.anthropic.com/en/docs/claude-code/memory) 与 [Effective context engineering for AI agents](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents) 说明分层加载、按需检索和减少无关上下文的做法。 | **确认了**保留路径作用域。23 份文件逐份刷新，常驻文件只承担跨目录决定。 |
| 架构实践 | [matklad · ARCHITECTURE.md](https://matklad.github.io/2021/02/06/ARCHITECTURE.html) 用粗粒度地图、稳定符号和跨层边界解释代码位置。 | **确认了**架构表按子系统组织，补装配点、注册关系与不能跨越的边界，删除依赖行号的维护方式。 |
| 本仓反例 | `docs/lessons/stale-directives-outlive-tool-renames.md` 记录旧指令在工具改名后继续生效的问题。`docs/lessons/docs-autosync-cannot-push-protected-main.md` 记录事后补齐链的实际故障。 | **改变了**维护方式。手抄版本和命令表直接删除。方案有效性由单一现役集合表达，取消事后打章。 |
| 本仓保护出口 | `docs/lessons/fail-closed-needs-a-human-exit.md` 要求保护失效时有可执行的恢复路径。 | **确认了**门岗输出所属文件、断开的边、恢复操作。未知结果不得算通过，修复后能直接重跑。 |

出口：`docs/lessons/fail-closed-needs-a-human-exit.md` · 引用或接线无法证明时，报告最小失败单元，允许补正地图、恢复被误删材料或撤销该次变更，再运行原门岗。取消检查可重新发起，不设置等待期，不增加永久放行名单。

**框架边界核对。** 本期改动集中在文档、开发脚本、合同判据和测试。已核对 `docs/engineering/framework-boundaries.json`，不新增产品依赖，不改登记框架的产品实现，不扩大上游包装层。静态分析优先复用 `scripts/door-map.mjs#mapDoorOccurrences` 已使用的 TypeScript 编译器能力。框架登记表只处理证据归宿与真值语义。若实现扩大到核心依赖区，另交已装版本、上游变更及原生能力替代核对，不能借本卡取得升级授权。

### ★1 用户怎么用

#### 使用场景

当开发代理接到跨层修改、评审或故障定位任务时，需要快速判断哪一处真正决定行为、谁负责把它接入系统、有什么现成证据可以验证，以便一次修改覆盖全部有效入口。

1. 从任务涉及的真实文件或概念进入。
2. 读取根指令及该路径实际加载的局部指令。
3. 按最长路径匹配取得子系统、入口、注册点、合同和验证入口。
4. 打开声明和接线位置，核实调用方向、跨进程边界、唯一主人。
5. 查概念登记、门表和现役方案，确认其他消费者及在途范围。
6. 沿同一条证据链实施或评审，运行对应的真实测试。
7. 合入前运行文档门。改名、断线、活索引遗漏与失效引用必须当场可见。

#### 目标 → 信号 → 指标

| 目标 | 可观察信号 | 指标和量具 |
|---|---|---|
| 找全真实接线 | 回答同时给出入口、装配位置和控制行为的声明 | **主指标**。必答锚点精确命中数 / 封存必答数。使用同一份 `questions-clean.md`、`rubric.json`，按模型独立计分 |
| 知道如何跨层追查 | 未见过的子系统也能找到第二层 | 留出题精确命中率、整题严格正确率。独立线封存 Q21–Q30 |
| 不引入虚假确定性 | 引用存在且参与对应行为 | 有效符号锚点数 / 全部符号锚点数。`scripts/docs-index-lib.mjs#hasSymbolDeclaration` 加接线核查 |
| 降低错误上下文造成的返工 | 能说明错误决定依赖了哪一份过时信息 | 严格 A 类根因合同占比、逃逸条目占比。拟扩展 `scripts/eng-metrics.mjs` 的 `--context` 模式 |
| 降低维护开销 | 同一事实只维护一次 | 重复现行版本表、重复命令表、失效注入引用均为零。附录 B 全量清单 |
| 避免治理本身拖慢开发 | 提示按路径出现且不截断关键链 | UTF-8 字节数、CLI 延迟、文档门延迟。既有性能场景体系 |
| 防止删除伤及真实流程 | 历史方案删除后，真实测试仍获得同一份必要数据 | 迁移前后内容摘要、消费者回放、独立删除抽检。附录 C |

#### 第 0 期三模型对账

固定 20 题、73 个必答锚点，评分表全部 135 个锚点通过声明校验。

| 指标 | Claude Sonnet | Codex `gpt-6.3-astra xhigh` | Gemini `gemini-4-neon-high` |
|---|---:|---:|---:|
| 有效符号锚点 | 84/85，98.8% | 149/150，99.3% | 114/114，100.0%，另有 6 个裸路径 |
| **必答锚点精确命中** | **44/73，60.3%** | **68/73，93.2%** | **59/73，80.8%** |
| 严格整题正确 | 3/20，15.0% | 17/20，85.0% | 16/20，80.0% |
| 同文件等价符号宽松正确 | 9/20，45.0% | 未给同口径结果 | 未给同口径结果 |
| 加权结果 | 未给同口径结果 | 18.5/20，92.5% | 18.0/20，90.0% |
| 明确受旧文档误导 | 0 | 0 | 0 |
| 其余观察 | 11 题部分正确，错误路径为零 | 3 题部分正确，含一处易混淆位置 | 4 题部分正确 |

原架构表有 13 个跨层路由、17 个子系统说明行。73 个必答锚点中，19 个逐字出现，7 个只出现文件，47 个连文件也未出现。

已核实，典型漏答中的 `electron/agentLane/laneDesktopRuntime.ts#createDesktopLaneDependencies` 和 `electron/capabilityCore/mcpProtocol.ts#createNomiMcpServer` 原先已经出现在说明正文。仅增加锚点数量仍可能漏答。需要把它们放回对应入口的直接接线关系里。

#### 第 1 期重测目标

第 24 轮锁定同题精确命中率和未见题验证。本卡建议封存以下数值，执行后不得根据成绩向下修改。

| 指标 | Claude | Codex | Gemini | 判定 |
|---|---:|---:|---:|---|
| 同题必答锚点精确命中 | ≥59/73，80.8% | ≥68/73，93.2% | ≥62/73，84.9% | 逐模型硬门 |
| 同题严格整题正确 | ≥12/20 | ≥17/20 | ≥16/20 | 逐模型硬门 |
| 同题有效符号锚点 | ≥98.8% | ≥99.3% | ≥99.0% | 原始分数与四舍五入结果同时交付 |
| 明确旧文档误引 | 0 | 0 | 0 | 硬门 |
| 留出题必答锚点精确命中 | ≥80% | ≥85% | ≥80% | 每个模型单独达标 |
| 留出题严格整题正确 | ≥7/10 | ≥8/10 | ≥7/10 | 每个模型单独达标 |
| 留出题错误接线 | 0 | 0 | 0 | 禁止用存在但无调用关系的符号充数 |

有效引用率允许 Gemini 因样本量变化发生小幅波动。不得以少列锚点提高该比例。主指标、整题正确率和明确误引必须同时过线。

**计分合同**

- 每题只计该题要求的精确 `仓库相对路径#符号`，同题同锚点去重。跨题累计分母固定为 73。
- 同文件其他符号单列宽松分。同名异文件、裸路径和仅出现文件名均不计精确命中。
- 完整答对要求该题必答集合全部命中，且没有与真实接线相矛盾的判断。
- 有效引用、精确命中、整题正确、明确误引四项独立统计。环境失败、超时、取消和没有作答分别留痕。
- 对照组和实验组使用相同题面、权限、工具策略、模型版本、推理档位及预算。按原测量配置复现，Claude 的约 75 次调用作为原始观察值，不能擅自改成三个模型共同的预算。
- 第 0 期固定提交留作历史对照。另取同一产品代码快照，分别挂载旧上下文和第 1 期上下文做配对复测，排除期间 MCP 等产品代码变化造成的混淆。
- 若原评分要求的符号因产品演进消失，报告题目失效，回到固定快照重测。不得现场更换答案或缩小分母。

#### 留出验证 Q21–Q30

独立线在实现前，从真实子系统中抽取 10 项未进入原题面的接线任务。先核代码，再封存题面、答案、判据、提交和摘要。实现线只得到抽样原则。

| 类型 | 题量 |
|---|---:|
| 产品主链跨模块装配 | 3 |
| 同文件注册、显式集合与具名再导出 | 2 |
| IPC 或配置注册表的生产者与消费者 | 2 |
| 工程门岗、发布和测试车道 | 2 |
| 重命名后仍存在同名旧入口的辨别 | 1 |

留出题不复用原题的唯一判分边。题面不暗示目标路径。所有必答锚点须能在封存提交上核实，所有接线须有真实调用或注册证据。地图、局部指令及运行时提示中不得出现题号、答案表、评分字段或按题选择的特殊逻辑。

完成三模型首次作答后才解封评分。若留出题已暴露，再次验证须另封等量新题，原结果仍保留。

#### 三条真实任务

| 真实任务 | 预期闭环 | 验收证据 |
|---|---|---|
| 追查外部工具为什么能看到能力却无法执行 | 从实际 MCP 服务装配追到协议、显式适配器集合和能力边界，区分内部工具列表与外部授权 | `electron/capabilityCore/mcpProtocol.test.ts`、`electron/capabilityCore/mcpCapabilityProjection.test.ts`，另附人工接线核对 |
| 追查分镜落轴后字幕、转场及预览音量的来源 | 从工作区进入落轴入口，辨明规划、采纳、时间轴内核和逐帧计算各自负责的结果 | `src/workbench/generationCanvas/agent/storyboardTimelinePlan.test.ts`、`src/workbench/timeline/kernel/timelineKernel.test.ts`、`src/workbench/timeline/clipAudio.test.ts` |
| 判断一个含中文路径重命名的 PR 会跑哪些检查 | 从 CI 档位入口追到 Git 路径读取、验证策略、PR 证据路由和真素材车道，给出可运行验证入口 | `scripts/validation-policy.node-test.mjs`、`scripts/pr-judgement-lib.node-test.mjs`、`scripts/test-focused.node-test.mjs` |

真实任务验收保留模型实际检索轨迹、首个找到的入口、最终接线和验证结果。不得用预置答案替代模型任务。

#### 不做什么与已知坑

- 不改创作者产品交互、模型能力、消费授权、项目格式或发布流程的业务语义。
- 不把历史资料的搜索命中直接判定为用户问题根因。
- 不把 D 层数量、删除量或输入文本缩短比例当作成功指标。
- 不将所有代码注释、测试夹具、长期研究和复盘材料视作现行指令。
- 不把符号存在等同于行为可达。动态分派、依赖注入与运行条件仍需对应真实测试。
- 不以一次 10 题留出通过宣称统计上已经排除过拟合。
- F 层私有记忆、私有账本及 20 项裁决样本由 Mac 主控自行核查。本期不读取、不收集、不纳入公开仓库。

### ★1b 连带界面

| 出口 | 本期变化 | 保持的合同 |
|---|---|---|
| 编辑前提示 | 首屏显示命中子系统与完整接线 | 直接 owner、框架能力、通用能力仍来自原有登记 |
| 派工简报 | 同一目标路径返回同一条接线 | `scripts/check-dispatch-brief.mjs#briefCapabilityHints` 继续使用唯一能力索引 |
| 本地 CLI | 支持按路径查看入口与注册点，报告真实字节数 | `--path`、位置参数及 `--topic` 原有调用方式保留 |
| SessionStart 与消息钩子 | 删除历史方案提示，保留活规则和运行时数据入口 | 原有触发条件、实际检查动作及失败语义保持 |
| PR / CI | 明确报告断链、缺失文件、遗漏方案与修复路径 | 同一次执行汇总其他门岗结果，不因一项失败丢失其余结果 |
| 月度治理报告 | 分开显示严格归因、运行时陈旧、多源漂移及未知 | 不改变既有工程指标口径 |
| 创作者界面 | 不适用 | 不改 Agent 产品回执、设置页、通知、画布、任务中心或导出界面 |

现有 `scripts/edit-time-reminder.mjs#decideEditTimeReminder` 与派工入口共用 `scripts/build-capability-index.mjs#buildCapabilityIndex`。不允许两个出口自行拼接另一份架构描述。

### ★1c 老用户

| 存量 | 过渡方式 | 失败与回退 |
|---|---|---|
| 创作者项目、模型、凭据、设置 | 不触碰 | 原有版本读写路径不变 |
| 既有子目录指令 | 原路径刷新，保持加载范围 | 可按提交回退，不要求用户重新配置 |
| 旧根因合同和逃逸条目 | 新归因字段可缺省，缺省表示未分类 | 禁止把缺省当作已核实无关 |
| 现有违例记录 | 保留既有字段、计数、日期和状态 | 不批量重写旧记录 |
| 现役方案 | 在新索引正式生效前完成逐项认领 | 不能确认归宿的文件不得进入删除提交 |
| 旧测试和评测夹具 | 移动字节内容时同提交更新全部消费者 | 迁移前后摘要不一致或回放失败，保留原始材料，阻断切换 |
| 退役命令 | 删除旧入口和所有维护中的调用方，在现役命令表注明新查法 | 不保留空壳脚本或静默成功的别名 |

`upgrade-path` 的产品数据迁移部分不适用。本期变更的是工程记录的附加字段。应提交旧合同、旧逃逸条目、旧违例行和既有测试夹具的真实读取证据。

### ★2 谁说了算

#### 概念及唯一主人

| 概念 | 唯一真源 / owner | 允许的消费者 | 保持唯一的机制 |
|---|---|---|---|
| 文件属于哪一层 | `scripts/lib/ai-context-map-lib.mjs#classifyTrackedFile` | 第 0 期盘点、既有文档门 | 首次命中的有序规则只有一份 |
| 现行子系统及接线 | `docs/ARCHITECTURE-NOW.md` 跨层表 | 文档门、能力索引 | 跨层表即数据源，禁止另建映射 JSON |
| 锚点与接线是否合法 | `scripts/docs-index-lib.mjs#validateArchitectureAnchors` | `scripts/check-docs-index.mjs`、审计及测试 | 同一判据，统一诊断 |
| 符号声明 | `scripts/docs-index-lib.mjs#hasSymbolDeclaration` | 架构锚点与引用核对 | 不复制声明正则 |
| 能力提示 | `agent-rules.existing-capability-index`，`scripts/build-capability-index.mjs#buildCapabilityIndex` | 编辑提醒、派工、CLI | 消费者只接收统一投影 |
| 概念登记 | `scripts/concept-registry-lib.mjs#loadConceptRegistry` | 概念门、能力索引 | 不在架构表复制概念登记 |
| 跟踪文件与 Git 路径 | `delivery.tracked-file-list`、`delivery.git-path-listing` | 文档门、盘点、验证策略 | 复用 `scripts/lib/gitPaths.mjs#trackedFiles`、`scripts/lib/gitPaths.mjs#gitPaths` |
| 验证档位 | `delivery.validation-policy`，`scripts/validation-policy.mjs#classifyValidationPolicy` | CI、本地验证、交付检查 | 同一策略核 |
| 测试车道 | `delivery.test-lanes`，`scripts/lib/testLanes.mjs#isDefaultVitestFile` | 测试配置与检查 | 不另抄车道文件集合 |
| 门岗执行 | `delivery.contracts-checkout-integrity`，`scripts/run-gates-contracts.mjs#runGateSuite` | `gates:contracts` | 运行体统一判结果及工作树完整性 |
| 现役方案 | `docs/plan/INDEX.md` | 人工查阅、文档门、方案引用检查 | 文件集合与索引集合双向相等 |
| 根因合同 | `delivery.root-cause-poka-yoke`，`scripts/root-cause-contracts.mjs#validateRootCauseChange` | 根因门与工程统计 | 单条合同记录因果判断 |
| 逃逸状态 | `scripts/escape-ledger-lib.mjs#validateEscapeLedger` | 逃逸门、复查统计 | 原有逐条 JSON 与关联合同 |
| 复发归因 | `delivery.recurrence-metrics`，`scripts/root-cause-contracts.mjs#resolveRecurrenceRef` | 工程统计 | 保持复发关系与上下文归因正交 |
| CI 作业时限 | `ci.job-max-runtime`，`docs/engineering/concept-owners/ci.job-max-runtime.json` | 工作流时限检查 | 删除退役工作流对应的 `write_api` 项 |

现有概念登记位于 `docs/engineering/concept-owners/`。本期新增的文档现役性和接线合同在实施时按概念登记规则补齐 owner 与消费者。不能把拟新增概念写成已经存在的登记。

#### 门表

| 入口 | 使用结果的一方 | 必须看到的结果 |
|---|---|---|
| `scripts/check-docs-index.mjs` | 本地检查与 CI | 相同文件、相同接线产生相同红绿结果 |
| `scripts/build-capability-index.mjs#loadRegistries` | 编辑和派工 | 读到相同架构数据、概念和边界 |
| `scripts/edit-time-reminder.mjs#decideEditTimeReminder` | 首次编辑者 | 命中路径的完整装配链 |
| `scripts/check-dispatch-brief.mjs#briefCapabilityHints` | 派工者 | 与编辑提示一致的接线 |
| `scripts/pr-judgement-lib.mjs#evaluatePrJudgement` | CI 与独立验收 | 只接受有效的方案引用与证据 |
| `scripts/check-board-parity.mjs#listBoardManifests` | 设计板检查 | 保留实际清单及对应样张 |
| `scripts/escape-ledger-lib.mjs#contractErrors` | 逃逸结账 | 关联合同存在，归因一致 |
| `scripts/eng-metrics.mjs#readContracts` | 月度复查 | 缺失、损坏和没有样本可辨别 |
| `scripts/claude-hooks/viol-add.sh` | 高频问题复查 | 新增、累计和状态变更不会丢掉结构化分类 |

**唯一性承诺。** 不建立平行的 `check:ai-context-integrity`。不维护第二份子系统词典、现役方案集合、接线表、盲测答案映射或常驻版本清单。日期、文件消失、没有新记录均不能独立证明任务已完成。

### ★3 源头无错与单源演进

#### ① 入口和接线共用一个数据结构

扩展现有跨层索引，保持五列含义并增加必填的第六列。

```text
目标路径 | 子系统 | IPC / 边界 | 合同 | 验证 | 入口 → 注册点
```

一行解析后必须得到非空范围、非空接线和至少一个可验证入口。接线在解析时即分成普通静态引用与跨边界注册两种形状，由对应证据决定能否成立。

```ts
type Anchor = {
  file: string
  symbol: string
}

type WiringEdge =
  | { kind: 'direct'; from: Anchor; to: Anchor }
  | { kind: 'ipc'; from: Anchor; to: Anchor; channel: string }
  | { kind: 'registry'; from: Anchor; to: Anchor; registry: string }

type NonEmpty<T> = readonly [T, ...T[]]

type ArchitectureRoute = {
  scopes: NonEmpty<string>
  subsystem: string
  boundary: string
  contract: string
  verification: string
  wiring: NonEmpty<WiringEdge>
}
```

以上是拟定数据合同。实现使用现有脚本形态，复用 TypeScript 编译器解析能力，无需增加独立运行服务。

`validateArchitectureAnchors` 负责验证完整表及引用。`buildCapabilityIndex` 只消费同一解析结果。删除其内部按行拆表和拼接行号的旧实现。

#### ② 统一分类，不制造模块循环

第 0 期库已经导入 `hasSymbolDeclaration` 和 `validateArchitectureAnchors`。直接在文档库顶层反向导入该库会产生循环依赖。

采用以下装配方式。

1. `scripts/check-docs-index.mjs` 取得跟踪集合，使用既有 `classifyTrackedFile` 和 `createReferenceScan`。
2. 在该入口把分类结果、文件读取器和扫描结果交给 `validateArchitectureAnchors`。
3. 文档库保持声明和接线判据的 owner，不反向导入依赖自己进行校验的完整审计库。
4. 完整文档校验与单个锚点片段校验显式区分。第 0 期 `scripts/lib/ai-context-map-lib.mjs#symbolExists` 的片段调用不得因缺整张表被误判。
5. 若需要抽离纯分类函数，在 #1940 合入后将原定义整体搬入共享只读模块，同一提交删除原定义，保留原导出入口的唯一引用。不能复制分类名单。

#### ③ 接线有效性

声明存在是必要条件。静态接线还要求入口的可执行语法树实际使用对应的绑定，或存在可核实的跨进程、注册表证据。

- 导入后未使用、只在注释出现、仅类型引用、同名局部变量均不算接线。
- 同文件内常量初始化、函数调用、显式数组成员及 JSX 组件挂载属于可验接线。
- IPC 要核对发送端、注册端、通道和操作方向。
- 注册表要核对实际读取路径、读取结果所用字段及顶部键声明。
- 动态导入只接受静态可解析的字面量和明确导出。无法解析的调用交真实验收，不能冒充已验证静态边。

详细规格见附录 A。

#### ④ 删除重复事实

版本归 `package.json` 与依赖锁，命令定义归 `package.json#scripts`，常用命令说明归 `docs/engineering/commands.md`。其他活文档保留决策依据、不可推导的使用条件和指向主人位置的链接。

保留 `scripts/gen-agents-md.mjs#generate` 这类真正聚合或转换输出的生成器。删除手工重复表，不增加同步这些重复表的工具。

#### ⑤ 现役方案只有一种身份

令：

- `P` 为完成夹具迁移后 Git 跟踪的 `docs/plan/` 下所有方案 Markdown，排除唯一根索引。
- `I` 为根索引解析出的规范化方案目标集合。

必须同时满足：

```text
P = I
每个目标出现一次
所有目标存在且处于允许目录
不存在第二份方案索引
不存在未迁出的机读夹具
不存在遗漏的待处理删除引用
```

`docs/lessons/INDEX.md` 继续承担教训索引。教训不加入方案索引。其他目录的 `INDEX.md`、`docs/README.md` 不再能替一个方案取得现役身份。

#### ⑥ 原子退役旧机制

单一活索引生效的提交中，删除方案状态章要求、补齐工作流、两份冻结基线、交付账本生成器及其全部执行入口。恢复 `check:docs-index` 的阻断身份。

历史里曾选择合入后补齐，用于绕开并行生成物冲突及长期无效告警。新方案删除产生这些冲突的聚合状态和冗余判断，保留可独立合并的现役链接。旧合同和事故证据留在历史或必要的机读记录中，不再承担现行职责。

#### ⑦ `stale-context` 归因合同

严格 A、B1、B2 的定义固定，避免把全部运行时错误都算成文档失效。

| 分类 | 入账条件 | 示例证据 |
|---|---|---|
| A · `stale-context` | 开发、评审或交接明确依赖一条已过期信息，造成错误决定、遗漏或返工 | 读取来源、当时真源、错误决定、修正后行为 |
| B1 · `runtime-stale` | 运行时缓存、快照、异步状态或生命周期陈旧 | 状态版本、实际读取者、失效时机 |
| B2 · `multi-source-drift` | 同一业务事实存在多个可独立修改的来源，并已经漂移 | 两处主人、冲突值、统一后的读口 |
| `other` | 已核对并确认不属于以上类别 | 该次根因摘要 |
| 未分类 | 缺少依据或旧记录没有该字段 | 单独统计，不能记作 `other` |

拟增加可选结构化字段：

```json
{
  "context": {
    "kind": "stale-context",
    "layer": "B",
    "source": "electron/director/CLAUDE.md",
    "authoritative": "electron/director/mobileBridgeIpc.ts#registerDirectorMobileIpc",
    "evidence": "引用已核实的错误决定与修正证据"
  }
}
```

上例仅示意字段形状，不给现有文件追加未经核实的事故归因。

| 接入点 | 实施要求 |
|---|---|
| `scripts/root-cause-contracts.mjs#validateContract`、`scripts/root-cause-contracts.mjs#validateRootCauseChange` | 共用一份分类枚举和结构判据。A 类必须有来源、层、权威依据和因果证据。非法枚举、空证据、错误类型报红 |
| `scripts/new-root-cause-contract.mjs` | 新合同提供显式分类入口，不自动推断或预填无关 |
| `scripts/escape-ledger-lib.mjs#validateEscapeLedger`、`scripts/escape-ledger-lib.mjs#contractErrors` | 支持候选阶段归因，结账后以关联根因合同为准。两边显式分类冲突报红，防止重复维护两个结论 |
| `scripts/claude-hooks/viol-add.sh` | 使用既有 `--class stale-context`，明确同一事件去重和累计规则。保留 `--bump`、`--set`、状态、日期明细和文件锁。不得把旧分类全部替换成新枚举 |
| `scripts/eng-metrics.mjs#parseContractRecord`、`scripts/eng-metrics.mjs#readContracts`、`scripts/eng-metrics.mjs#main` | 增加 `--context` 本地报告。按源分别给出分子、分母、未分类、读失败、覆盖期和重复项。该模式不读远端运行记录，不走 CI 缓存 |
| `scripts/check-root-cause-contracts.node-test.mjs`、`scripts/check-escape-ledger.node-test.mjs`、`scripts/eng-metrics.node-test.mjs` | 覆盖旧形状、新形状、错字段、重复关联、零样本、截断文件及时间窗边界 |

`viol-add.sh` 的记录属于本机材料，只有 Mac 主控可以读取它的真实统计。本期实现及测试使用隔离夹具。公开报告只接收允许公开的汇总结果。

统计必须保留原始合同记录与逃逸记录两个分母。违例命中次数、方向检查、教训和合同不能合并成一个总事故率。

### ★4 全状态

| 状态 | 开发者或验收者看到什么 | 可以继续做什么 |
|---|---|---|
| 空 | 目标没有匹配路由，或统计期没有记录 | 展示无覆盖范围或无样本，继续查概念登记 |
| 加载 | 正在读取跟踪文件、架构和登记表 | 可取消；不输出未完成的结论 |
| 成功 | 命中子系统、整条接线、合同及验证入口 | 打开对应声明和测试 |
| 失败 | 文件、符号、接线类型、失败原因及恢复动作 | 补正相应一处，再运行同一入口 |
| 部分成功 | 可用结果与未知项分开，列出未核实部分 | 继续查无关子系统；完整门岗仍不通过 |
| 取消中 | 本轮尚未完成，旧结果保留原提交身份 | 等待子进程退出后重新运行 |
| 过期 | 显示证据提交和当前提交不一致，或研究债已到期 | 重新核对实际源文件和消费者 |
| 能力不可用 | 缺依赖、缺文件、无 Git 元数据或盲测模型不可用 | 给出恢复依赖、取得指定快照或重启同配置任务的具体入口 |

**最大值。** 任何命中均不能返回半截文件名、截断的符号、无法辨认的通道或半个 UTF-8 字符。

**最长文字。** 覆盖中文路径、目录重名、极长符号、深层目录、多个注册点和手动指定极小预算。机器用相对路径输出，说明文字采用开发工具现有语言风格。

不新增产品界面文案，产品国际化和不可用界面证据不适用。

### 格 5 中途表

本矩阵适用于本地文档门、能力索引和统计。均不触发创作者消费。每格依次说明结果及回执，命令行结果归终端，CI 结果归对应运行记录，盲测回执归独立验收记录。

| 状态 | 停止 | 关窗 | 断网 | 重启 | 连点 / 重复发起 |
|---|---|---|---|---|---|
| 空 | 保持空，终端 | 无残留 | 本地继续 | 重新读取 | 相同输入相同结果 |
| 加载 | 取消，退出码 | 子进程退出，保留已发日志 | 本地继续 | 从头读取指定提交 | 独立只读运行，门岗沿用原锁 |
| 成功 | 已完成，原回执有效 | 结果可按提交重跑 | 结果不变 | 重读当前提交 | 输出一致，不重复写数据 |
| 失败 | 保留首个失败证据 | CI 留原日志 | 本地错误原样保留 | 修复后原命令重跑 | 汇总相同诊断，不扩大影响 |
| 部分成功 | 未完成部分保持未知 | 不生成完整通过回执 | 独立标出外部缺口 | 重新核未完成项 | 同一事件按身份去重 |
| 取消中 | 重复停止幂等 | 不留孤儿进程 | 继续本地清理 | 旧轮仍为取消 | 禁止复制未结束的变更事务 |
| 过期 | 保留原证据身份 | 不自动刷新 | 标明不能核实远端 | 按指定提交重算 | 不合并不同提交回执 |
| 能力不可用 | 立即结束并说明原因 | 无残留 | 本地能力仍可用 | 恢复资源后重跑 | 不自动无限重试 |

删除迁移只在评审过的提交中发生。检查器运行、取消、崩溃或重复执行都不应改动工作树。

模型盲测另由主控按封存预算执行。先离线演练，再小批量验证，最后全量。中断时记录已提交请求及未知状态，禁止自动重复发起未知结果的模型请求。

### 格 6 外部数据与失败

| 来源及规范 | 已知偏差 / 边界 | 失败合同 |
|---|---|---|
| Git 跟踪文件，`scripts/lib/gitPaths.mjs#gitPaths` | 非 ASCII、重命名、被忽略但仍被跟踪的资产 | 使用 NUL 分隔。无法取得集合时直接报未验证 |
| Markdown 表与链接，`scripts/docs-index-lib.mjs#extractLinkTargets` | 相对路径、百分号编码、反斜杠、围栏、注释、标题、图片 | 规范化后核查。无法解释的受管表行必须报错 |
| JS / TS / TSX / MTS / CJS | 同名、别名、再导出、方法、泛型、类型导入、动态导入 | 按声明和绑定核实。语法错误或不支持的接线形状不得静默通过 |
| JSON 登记表 | 缺键、损坏、顶层数组、计划中的证据路径 | 先判断所属 Schema 和字段语义，区分现行证据与待交债 |
| `docs/engineering/framework-boundaries.json` | 有四个尚未形成正文的登记目标 | 由 `scripts/framework-boundary-lib.mjs#evaluateReferenceConformance` 管到期和交付，不伪造对照文档 |
| Shell 钩子 | 环境变量前缀、路径 glob、说明注释、动态输出 | 解析确定性仓内路径，区分运行时数据、命令匹配条件和旧方案指针 |
| [Claude Code 分层指令](https://docs.anthropic.com/en/docs/claude-code/memory) | 目录加载时机与普通 Markdown 不同 | 保留原路径，通过实际入口测试确认加载 |
| 盲测模型及题集 | 模型不可用、权限不一致、答案已暴露 | 本轮标无效，恢复同等条件后重新封存 |
| 私有统计 | 非公开记录无法由公开仓直接证明 | 只收允许公开的独立汇总，未提交则为未知 |

所有检查默认本地只读。环境问题、解析失败、缺少资料和确认没有问题必须分别报告。

### ★7 性能

#### ① 新增了哪些操作

- 首次编辑、派工或 CLI 查询时展开匹配的接线。
- 运行现有文档门时解析受管文件、符号和边。
- 切换现役方案时核对索引与跟踪文件集合。
- 月度执行一次结构化上下文归因统计。

不增加创作者前台操作、画布帧内工作或产品启动任务。

#### ② 最坏规模

采用设计核对提交的真实规模。15,697 个跟踪文件，A/B/C 共 1,267 个文件，D 层 4,123 个文件，74 份设计板清单，1,040 份根因合同。

性能场景补充以下边界。

- 路由表全部范围命中及最长路径。
- 同一声明被多份文档引用。
- 大型 TSX 文件、多层具名导出、多个直接 owner。
- 极小提示预算及默认预算。
- 真实规模两倍的独立压力夹具。压力夹具只用于性能测试，不计真实任务通过。

#### ③ 操作预算

在设计核对提交上，以 Node `v22.23.5`、Darwin arm64、已有依赖重新启动 CLI 子进程，一次预热、20 次测量，按排序第 19 项取 p95。结果仅代表本机当前条件。

| 操作 | 当前中位数 | 当前 p95 | 第 1 期预算 |
|---|---:|---:|---|
| `node scripts/check-docs-index.mjs` | 302.9 ms | 309.0 ms | 中位数 ≤1.5 s，p95 ≤3 s |
| `node scripts/build-capability-index.mjs --path electron/agentLane/laneDesktopRuntime.ts` | 63.4 ms | 75.5 ms | 中位数 ≤100 ms，p95 ≤150 ms |
| 该目标提示体积 | 2,408 B | — | 默认上限 2,500 B，全部命中路径分别校验 |
| 单次能力投影，注册数据已加载 | 未单独测量 | 未单独测量 | p95 ≤10 ms |
| `--context` 完整本地统计 | 尚无该模式 | 尚无该模式 | p95 ≤3 s |

当前文档门实测为失败退出。这里记录的是现有失败路径的执行成本。实施后必须分别交成功路径和失败路径性能证据。

#### ④ 重跑量具

复用 `tests/perf/node-json-bench.mjs`、`tests/perf/scenarios/` 和 `scripts/perf-scenarios-lib.mjs`。拟登记三个场景 ID。

| 拟登记 ID | 输入 | 输出 |
|---|---|---|
| `ai-context-capability-route` | 真实架构路由、编辑命中与极小预算 | 中位数、p95、最大 UTF-8 字节数、完整接线比例 |
| `ai-context-docs-index` | 全量受管文件、正确图和单边断线图 | 中位数、p95、解析文件数、错误数 |
| `ai-context-monthly-metrics` | 真实合同与逃逸目录、隔离违例样本 | 中位数、p95、计数一致率 |

性能超过预算不得合入。优先消除重复读取和重复语法树解析。每次门岗执行按规范路径缓存文件和声明，按模块缓存语法树。能力提示走轻量表格解析，禁止在每次编辑提示时构建全仓 TypeScript Program 或扫描 D 层。

### 格 8 真实条件

| 条件 | 当前证据 | 合入前要求 |
|---|---|---|
| Windows | `unverified` | 路径分隔符、大小写、中文重命名、安装器场景和真实工作流测试 |
| 英文界面 | 不适用，未改变产品界面 | 英文源码标识、Markdown 和错误输出样本 |
| 最小窗口 | 不适用，未增加窗口界面 | 窄终端和长路径仍能定位完整错误 |
| 真规模 | 已只读核对范围和原 CLI 基线 | 新版全量门、性能及引用普查重跑 |
| 干净安装 | `unverified` | 独立干净工作树安装后重复 |
| 真付费 | 产品消费链不适用 | 盲测按独立封存预算执行，单列证据，不触发创作者生成 |
| 键盘全程 | 当前 CLI 已可使用 | 新提示和修复路径均能仅用命令行完成 |
| 三模型真实任务 | 已有第 0 期封存成绩 | 第 1 期同题及留出题均待执行 |
| D 层真实消费者 | 已核对源文件和直接依赖 | 迁移后执行原测试、走查及评测 |

### 拍板图清单

不适用。本期不新增产品界面，不改变布局、视觉元素、按钮行为、菜单或通知。开发代理提示和 CI 诊断属于既有文本出口。

设计板清单及其有效 `preview/`、`source/` 是本期必须保护的输入，不能因本期无需拍板图而删除。

### ★9 验收与回滚

#### 冻结验收清单 G1–G14

| 编号 | 固定判据 | 证据与责任方 |
|---|---|---|
| G1 | 基线身份准确；第 0 期原始盘点、题面和评分摘要保持不变 | 实现线交提交、文件摘要、跟踪计数；独立线核对 |
| G2 | 复用原有分类、文档门和能力读口；无平行检查器或事实同步器 | `scripts/docs-index-lib.mjs`、`scripts/lib/ai-context-map-lib.mjs`、`package.json`、依赖方向核对 |
| G3 | 22 个核心子系统覆盖；每行范围唯一、接线非空、合同和测试真实存在 | `scripts/check-docs-index.node-test.mjs`、`scripts/build-capability-index.node-test.mjs` |
| G4 | 所有声明和静态边可验证；断线、改名、伪注册均报红，正例零误报 | 附录 A 变异测试、真实源文件全量检查 |
| G5 | 编辑、派工及 CLI 同一路由同一结果；默认输出不超过 2,500 B | `pnpm run check:claude-hooks`，按路径输出对账 |
| G6 | 11 处钩子命中逐条结清，23 份局部指令逐份通过，活文档手抄事实清理完成 | 附录 B、钩子测试、`pnpm run check:agents-sync` |
| G7 | 上下文归因写入、旧数据读取、去重、未知和零分母正确 | 根因门、逃逸门、指标单测、隔离违例回放 |
| G8 | D 层每个跟踪文件都有处置，删除有理由、有入边处置、无待认领依赖 | 附录 C 的提交绑定清单及引用普查 |
| G9 | 机读材料的每个消费者在迁移后能取得等价输入 | 内容摘要、真实测试、走查、安装器 16 项场景对账、板清单对账 |
| G10 | 方案文件与单一活索引双向一致；无第二方案索引、未收录项、失效链接和历史兜底 | `pnpm run check:docs-index`，基线为零 |
| G11 | 退役文件及相关入口全部移除；文档门重新阻断；旧告警委派消失 | 附录 C 全文件清单、`pnpm run check:gates-chain`、`pnpm run gates:contracts` |
| G12 | 独立线随机抽取 10 个删除文件，全部确认已落地或失效 | 抽样种子、清单摘要、逐项判据、独立报告 |
| G13 | 三模型同题和留出题达到 ★1 阈值；性能达到 ★7 预算 | 独立盲测原始记录、评分明细、性能场景收据 |
| G14 | 未触碰禁区；干净合并树通过；真实合入提交有交付收据；复查责任明确 | 主控核对范围、CI、`delivery:verify-merged`、复查安排 |

1A 必须通过 G1–G7 及相关的 G13。1B 必须通过 G8–G12，并在最终组合树复验受影响的 G1–G7、G13。G14 分别核对两个实际合入提交。

#### RED → GREEN 反例表

所有变异只在隔离测试工作树或临时夹具中执行，不修改封存基线。

| 反例 | RED 必须发生在何处 | GREEN 正例 |
|---|---|---|
| 校验器直接返回成功 | 非法文件和断边测试未被拒绝 | 正常图通过，坏图失败 |
| 校验器对所有输入返回失败 | 当前真实图和合法夹具无法使用 | 全量真图有效，合法变体无误报 |
| 删除某一跨层行的接线单元格 | 完整性检查失败 | 补回完整接线后通过 |
| 删除整条原有子系统行 | 路由覆盖回归失败 | 保留原范围或交出明确的合并迁移证据 |
| 只改注册函数名，表不改 | 声明校验失败 | 源码、地图、消费者同提交改名 |
| 保留声明和导入，删掉实际注册调用 | 接线校验失败 | 恢复声明作用域内的使用 |
| 只在注释、字符串或类型里保留旧名字 | 绑定检查失败 | 存在真实运行时引用 |
| 导入同名函数但来自另一文件 | 模块解析与身份核对失败 | 明确解析到登记模块 |
| 集合中移走某个适配器，其声明仍在 | 集合初始化检查失败 | 对应注册集合重新包含该绑定 |
| IPC 两端各有声明但通道不同 | 跨边界核对失败 | 发送端与接收端解析到同一通道 |
| 修改 JSON 有效键而读取方仍用原键 | 注册表核对失败 | 实际读取链与现行键一致 |
| 局部指令重新加入脆性源码行号 | A/B/C 治理范围诊断失败 | 完整符号锚点通过 |
| 把比例、网址端口或平台时间误判成代码行号 | 正例测试失败 | 比例和非仓内路径不触发 |
| 清理钩子时删除指纹数据 | 模型文档漂移读取测试失败 | 受保护运行时数据可读 |
| 借现役索引之外的 README 收录旧方案 | 索引双向一致性失败 | 根索引存在唯一对应链接 |
| 根索引含重复、越界、已删除或未跟踪的方案 | 索引身份检查失败 | 规范化后唯一且存在 |
| 删除测试仍读取的方案证据 | 原消费者测试失败 | 迁移后原数据和判据等价 |
| 把所有历史文件一律列为现役 | 删除普查与现役认领检查失败 | 每项有未完成工作或长期规范归属 |
| 把文档门放入 advisory | 门岗身份检查失败 | 断链使 Contracts 真正失败 |
| 删除旧工作流，保留旧 CI 委派 | 注解卫生与门岗测试失败 | 未知旧警告正常交给现行判据处理 |
| 未分类合同全部计入无关 | 统计覆盖率和未知计数错误 | 未分类独立列出 |
| 统计源损坏返回零 | 数据完整性测试失败 | 明确未算成并列损坏文件 |
| 只给盲测已知题返回特殊提示 | 留出题、提示一致性和实现审查失败 | 只按实际文件与概念选择路由 |
| 提示超过预算后裁断第二个符号 | 字节与完整性测试失败 | 收缩低优先级块，保留完整链 |

**误报承诺的适用范围。** 封存正例、真实仓库受管图和已支持语法的回归集，误报率必须为 0%。对任意未来动态 JavaScript 程序无条件保证零误报并不可验证。无法静态证明的接线不得登记为已验证边，应换用可证明的直接装配点并补真实行为测试。

#### 10 篇独立删除抽检协议

1. 实现线先冻结拟删除文件的规范路径集合、原始 blob、删除理由及关联证据。
2. 独立线取得集合摘要后生成不可预知的随机种子，在独立报告中公开种子及抽取结果。
3. 复用 `scripts/lib/ai-context-map-lib.mjs#sampleTrackedFilesDeterministic`，对排序后的拟删叙事文件无放回抽取 10 个。
4. 抽查线直接从删除前提交读取原文，逐篇寻找已合入实现、替代规则、明确撤销或过时依赖的证据。
5. 对每篇复核门岗、测试、账本、教训、模板及打开的任务是否仍需要原文件。
6. 每篇结论只允许已落地、已失效、证据不足。前两类可通过。证据不足即阻断。
7. 任一未通过，整批重新检查并修正删除集合。新集合重新冻结、重新取样，保留之前失败记录。
8. 机读材料全部核对，不以这 10 篇抽检替代。高风险迁移还要逐个回放真实消费者。

#### 盲审与独立验收

Mac 主控在实现开始前封存本卡、量具版本、样本选择、阈值、真实任务、反例及允许范围。

实现线自验后交结果，不向盲测执行者提供答案或历史模型失分位置。独立线账户、会话和验收身份与实现线分离，先使什么都不做和全部拒绝两种变体均失败，再复核冻结清单。

独立报告须含：

- 两个基线提交、实现提交、三模型版本、预算和题面摘要。
- 每题必答集合、命中集合、未命中集合及错误接线。
- 每条反例的实际退出结果和可重放证据。
- 10 篇抽检明细、所有迁移消费者及性能场景。
- 新发现与冻结阻断项分开记录。

**独立验收报告链接**　待独立线交付，分别登记在两个 PR 的 `## 独立验收`。本卡不预填未产生的收据。

#### 硬门 ⑩ / ⑪ / ⑫

| 硬门 | 本期影响 | 对账方式 |
|---|---|---|
| ⑩ 意图与草稿一致 | 不修改产品意图抽取和草稿逻辑 | 保留 `tests/experience-laws/intentShownEqualsDrafted.test.mjs` 和相关评测依赖 |
| ⑪ 参数可达 | 不修改模型参数及创作者选择入口 | 保留 `tests/experience-laws/parameterReachability.test.mjs` 和真实模型档案证据 |
| ⑫ 点击结果符合预期 | 不改产品按钮或交互 | 保留 `tests/ux/full-walk/catalog.mjs`、`tests/ux/full-walk/invariants.mjs` 与依赖样张 |

若删除普查发现这些入口仍读取拟删材料，按 G9 迁移并重跑。不能通过删除测试或缩减覆盖换取通过。

#### 回滚

按 Git 合入提交整体回退。先回 1B，再视需要回 1A。禁止手工恢复旧状态章与新索引并存的中间状态。

以下命令供实际回滚时在独立任务分支执行。`MERGE_1A`、`MERGE_1B` 必须填入交付收据记录的真实合入提交。执行前先确认提交父节点数和当前分支。

```bash
git status --porcelain
git rev-list --parents -n 1 "$MERGE_1B"
git rev-list --parents -n 1 "$MERGE_1A"
```

双亲合并提交按主线第一父节点回退。

```bash
git revert -m 1 "$MERGE_1B"
pnpm run check:gates-chain
pnpm run gates
```

若还需回退 1A：

```bash
git revert -m 1 "$MERGE_1A"
pnpm run check:agents-sync
pnpm run gates
```

单亲合入提交使用对应命令，不指定父节点。

```bash
git revert "$MERGE_1B"
git revert "$MERGE_1A"
```

回滚仍经 PR、独立核对及真实合入收据。1B 回滚前核对其后新建方案和新写入的机读记录，避免恢复旧路径时丢失新资料。旧工作流恢复后不得自动取得新的写入授权。#1421 的外部状态由主控另行裁决，Git 回退不会自动改变 PR 状态。

### 功能分类

按本卡两段组合范围填写。每个 PR 再以 `scripts/pr-judgement-lib.mjs#inferRoutes` 对实际变更文件计算下限。

- [ ] 新界面 / 改交互
- [ ] 隐私告知与更新提醒
- [ ] 花钱
- [ ] 长跑 / 可打断
- [x] Agent 行为
- [ ] 大数据量 / 画布 / 长列表
- [ ] 生成效果
- [x] 数据格式
- [x] 新增功能 / 性能

Agent 行为涉及开发代理提示及 `evals/` 下的实验输入。数据格式涉及工程归因合同和评测夹具。性能涉及能力提示和文档门新增解析能力。若实际迁移修改了测试路由认定的其他产品源文件，按真实路径补交对应类别及证据。

---

## 附录 A　第二层入口与注册点地图

### A.1 表格合同

保留 `docs/ARCHITECTURE-NOW.md` 两部分。

1. **跨层架构索引**承担可解析的范围、接线、边界、合同和验证。
2. **子系统现状**解释架构不变量、容易混淆的行为和必要的跨层背景。已由表格完整表达的路径清单不重复维护。

增加第六列后，推荐的实际 Markdown 行形状如下。

```markdown
| 目标路径 | 子系统 | IPC / 边界 | 合同 | 验证 | 入口 → 注册点 |
|---|---|---|---|---|---|
| electron/agentLane/ electron/shared/agentLane/ src/workbench/ai/ | Agent 会话 | electron/agentLane/laneIpc.ts | electron/shared/agentLane/laneDesktopContracts.ts | electron/agentLane/laneIpc.test.ts | `electron/main.ts#registerIpc` → `electron/agentLane/laneIpc.ts#registerAgentLaneIpc` <br> `electron/main.ts#registerIpc` → `electron/agentLane/laneDesktopRuntime.ts#createDesktopLaneDependencies` |
```

**语法规则**

- `→` 表示左侧声明实际使用右侧声明，包括直接调用、工厂绑定、JSX 挂载、集合注册和明确再导出。
- `⇄` 表示需要额外证据的跨进程或数据登记关系。紧随该边写明 `ipc(...)` 或 `registry(...)`。
- 每个锚点单独使用行内代码。多条链用 `<br>` 分隔。
- 任意相邻两点必须分别可核实。不得用一条直箭头跳过实际存在的中间注册模块。
- 一行至少一条完整链。次要说明不能替代接线。
- 路径使用仓库根相对路径、POSIX 分隔符。精确文件优先，目录以 `/` 结束，最长范围优先。
- 识别指定标题下的指定表头，支持根目录文件、点目录和深层目录。禁止依赖首列一定含 `/` 的旧正则。
- 目标范围不能重复定义。父子目录可以共存，匹配必须唯一。
- 方案状态、提交号、行号及题库答案不属于接线数据。

### A.2 22 个子系统拟登记接线

下表是实现时的逐行核对稿。保留现有 13 行的有效目标范围、合同及验证入口，按下表补充或细分范围。列中的各个代码符号已经在设计核对提交上由现有声明判据复核，并检查相应调用、注册集合、导入或通道。新版全量接线门仍待实现。

为避免把多个无关调用误写成连续调用，同一格的独立路径分行表示。

| 编号 | 子系统与主要范围 | 入口 → 注册点 / 实际使用者 | 核验入口 |
|---|---|---|---|
| A01 | Agent 会话与模型可见工具。`electron/agentLane/`、`electron/shared/agentLane/`、`electron/shared/agentCapabilities/`、`src/workbench/ai/` | `electron/main.ts#registerIpc` → `electron/agentLane/laneIpc.ts#registerAgentLaneIpc`<br>`electron/main.ts#registerIpc` → `electron/agentLane/laneDesktopRuntime.ts#createDesktopLaneDependencies`<br>`electron/shared/agentCapabilities/modelFacingToolRegistry.ts#MODEL_FACING_TOOL_SPECS` → `electron/shared/agentCapabilities/modelFacingToolRegistry.ts#collectSpecs` | `electron/agentLane/laneIpc.test.ts` |
| A02 | MCP 服务与能力投影。`electron/capabilityCore/` | `electron/capabilityCore/mcpHttpServer.ts#createLoopbackMcpHttpSession` → `electron/capabilityCore/mcpProtocol.ts#createNomiMcpServer`<br>`electron/capabilityCore/mcpStdioServer.ts#startMcpStdioServer` → `electron/capabilityCore/mcpProtocol.ts#createNomiMcpServer`<br>`electron/capabilityCore/mcpNodeLauncher.ts#mcp` → `electron/capabilityCore/mcpProtocol.ts#createNomiMcpServer`<br>`electron/capabilityCore/mcpCapabilityProjection.ts#MCP_CAPABILITY_RESOLVER` → `electron/capabilityCore/mcpCapabilityProjection.ts#TIMELINE_EDIT_MCP_ADAPTER` | `electron/capabilityCore/mcpProtocol.test.ts`、`electron/capabilityCore/mcpCapabilityProjection.test.ts` |
| A03 | 文本调用。`electron/ai/`、`electron/textTaskRunner.ts`、`electron/agentLane/laneModelCall.mts` | `electron/main.ts#registerIpc` → `electron/ai/textStreamIpc.ts#registerTextStreamIpc`<br>`electron/textTaskRunner.ts#executeTextTask` → `electron/ai/modelCallBridge.ts#callModelOnce`<br>`electron/agentLane/laneSingleShot.mts#runLaneSingleShot` → `electron/agentLane/laneModelCall.mts#callModelOnce` | `electron/textTaskRunner.test.ts` |
| A04 | O-loop 遥测。`electron/settings/telemetryIpc.ts`、`electron/telemetry/`、`infra/feedback-worker/`、`scripts/lib/intake-radar/` | `electron/settings/registerSettingsIpc.ts#registerSettingsIpc` → `electron/settings/telemetryIpc.ts#registerTelemetryIpc`<br>`electron/agentLane/laneDesktopRuntime.ts#createDesktopLaneDependencies` → `electron/telemetry/recordLaneTrajectory.ts#recordLaneTrajectory` → `electron/telemetry/trajectoryProjection.ts#projectTrajectorySubmission` | `electron/settings/telemetryIpc.test.ts`、`scripts/intake-radar.node-test.mjs` |
| A05 | 设计系统和图标。`src/design/`、`src/vendor/tablerIcons.ts` | `src/design/actions.tsx#WorkbenchIconButton` → `src/design/iconTiers.ts#ICON_TIER_CLASSES` | `src/design/iconTiers.test.ts` |
| A06 | 工作区、创作和分镜宿主。`src/workbench/WorkbenchShell.tsx`、`src/workbench/creation/`、`src/workbench/generation/` | `src/workbench/WorkbenchShell.tsx#WorkbenchShell` → `src/workbench/creation/CreationWorkspace.tsx#CreationWorkspace`<br>`src/workbench/WorkbenchShell.tsx#WorkbenchShell` → `src/workbench/creation/storyboard/StoryboardWorkspace.tsx#StoryboardWorkspace`<br>`src/workbench/WorkbenchShell.tsx#WorkbenchShell` → `src/workbench/generation/GenerationWorkspace.tsx#GenerationWorkspace` | `src/workbench/creation/CreationWorkspace.structure.test.ts` |
| A07 | 生成画布和项目保存。`src/workbench/generationCanvas/`、`electron/projects/` | `src/workbench/generationCanvas/components/GenerationCanvas.tsx#GenerationCanvas` → `src/workbench/generationCanvas/reactFlow/GenerationCanvasReactFlow.tsx#GenerationCanvasReactFlow`<br>`src/workbench/generationCanvas/reactFlow/GenerationCanvasReactFlow.tsx#GenerationCanvasReactFlowInner` → `src/workbench/generationCanvas/reactFlow/GenerationCanvasReactFlowViewport.tsx#GenerationCanvasReactFlowViewport`<br>`electron/main.ts#registerIpc` → `electron/projects/projectsIpc.ts#registerProjectsIpc` | `electron/projects/projectsIpc.test.ts` |
| A08 | 3D 导演台。`src/workbench/generationCanvas/nodes/director/`、`electron/director/` | `src/workbench/generationCanvas/nodes/director/DirectorEditor.tsx#DirectorEditor` → `src/workbench/generationCanvas/nodes/director/directorEditorPersistence.ts#createDirectorEditorPersistence`<br>`electron/main.ts#registerIpc` → `electron/director/mobileBridgeIpc.ts#registerDirectorMobileIpc`<br>`electron/preload/creationBridge.ts#creationBridge` ⇄ `electron/director/mobileBridgeIpc.ts#registerDirectorMobileIpc` `ipc(nomi:director:mobile:start)` | `src/workbench/generationCanvas/nodes/director/directorEditorPersistence.test.ts`、`electron/director/mobileBridgeSecurity.test.ts` |
| A09 | 模型档案与生成解析。`electron/shared/modelArchetypes/`、`electron/shared/videoCapabilities/`、`electron/capabilityCore/generationResolveIpc.ts` | `electron/capabilityCore/generationResolveIpc.ts#installGuiResolveNarrowIpc` → `electron/capabilityCore/generationResolveIpc.ts#registerGenerationResolveIpc`<br>`electron/capabilityCore/mcpGenerationVideoResolve.ts#archetypeAndExplicitModeFor` → `electron/shared/modelArchetypes/index.ts#resolveModelArchetype` → `electron/shared/modelArchetypes/entry.ts#resolveModelArchetype` | `electron/shared/modelArchetypes/archetypeSingleEntry.structure.test.ts`、`electron/capabilityCore/generationResolveIpc.test.ts` |
| A10 | 模型接入与认证。`electron/integrationCertification/`、`electron/providerAdapter/`、`electron/localRuntime/` | `electron/main.ts#registerIpc` → `electron/integrationCertification/integrationSessionIpc.ts#registerIntegrationSessionIpc`<br>`electron/main.ts#registerIpc` → `electron/providerAdapter/ipc.ts#registerProviderAdapterIpc` | `electron/integrationCertification/integrationSession.test.ts` |
| A11 | 资源库、资产接入与上传。`src/workbench/library/`、`electron/assets/`、`electron/catalog/assetLocalization.ts` | `src/workbench/library/libraryAdapters.ts#filterProjectLibraryItems` → `src/workbench/library/libraryDiscovery.ts#matchesLibraryQuery`<br>`electron/catalog/assetTransportDescribe.ts#describeAssetTransportChannels` → `electron/catalog/assetLocalization.ts#resolveAssetIngestionWithFallback`<br>`electron/main.ts#registerIpc` → `electron/assets/assetsIpc.ts#registerAssetsIpc` | `src/workbench/library/libraryDiscovery.test.ts`、`electron/assets/assetsIpc.test.ts` |
| A12 | 分镜规划与采纳。`src/workbench/adoption/`、`src/workbench/generationCanvas/agent/sendStoryboardToTimeline.ts` | `src/workbench/generationCanvas/agent/sendStoryboardToTimeline.ts#sendStoryboardToTimeline` → `src/workbench/generationCanvas/agent/storyboardTimelinePlan.ts#planStoryboardTimeline`<br>`src/workbench/generationCanvas/agent/sendStoryboardToTimeline.ts#sendStoryboardToTimeline` → `src/workbench/adoption/adoptStoryboardBatch.ts#adoptStoryboardBatch` | `src/workbench/generationCanvas/agent/storyboardTimelinePlan.test.ts` |
| A13 | 时间轴、预览、音量与文字。`src/workbench/timeline/`、`src/workbench/preview/` | `src/workbench/WorkbenchShell.tsx#WorkbenchShell` → `src/workbench/preview/PreviewWorkspace.tsx#PreviewWorkspace`<br>`src/workbench/timeline/agent/timelineCapabilityTarget.ts#applyPlan` → `src/workbench/timeline/kernel/timelineKernel.ts#applyTimelineOperations`<br>`src/workbench/preview/previewStageSnapshot.ts#buildPreviewStageRenderKey` → `src/workbench/timeline/clipAudio.ts#clipAudioGainAtFrame` | `src/workbench/timeline/kernel/timelineKernel.test.ts`、`src/workbench/timeline/clipAudio.test.ts` |
| A14 | 导出和媒体工具。`electron/export/`、`electron/shared/contracts/exportTypes.ts` | `electron/main.ts#registerIpc` → `electron/export/exportJobIpc.ts#registerExportJobIpc` | `electron/export/ffmpegFiltergraph.test.ts` |
| A15 | 任务与制作流程。`electron/tasks/`、`electron/productionRun/` | `electron/main.ts#registerIpc` → `electron/tasks/taskIpcHandlers.ts#registerTaskIpcHandlers`<br>`electron/main.ts#registerIpc` → `electron/productionRun/productionRunIpc.ts#registerProductionRunIpc` | `electron/tasks/taskIpcHandlers.test.ts`、`electron/productionRun/productionRunState.test.ts` |
| A16 | 设置、授权与桌面注册。`electron/settings/`、`electron/main.ts` | `electron/main.ts#registerIpc` → `electron/settings/registerSettingsIpc.ts#registerSettingsIpc` → `electron/settings/telemetryIpc.ts#registerTelemetryIpc` | `electron/settings/automationPolicyIpc.test.ts`、`electron/settings/telemetryIpc.test.ts` |
| A17 | PR 分类及证据路由。`scripts/pr-judgement-lib.mjs`、`scripts/pr-judgement-evidence-lib.mjs`、`docs/engineering/test-routing.json` | `scripts/pr-judgement-lib.mjs#evaluatePrJudgement` → `scripts/pr-judgement-lib.mjs#inferRoutes` → `scripts/pr-judgement-evidence-lib.mjs#loadRoutingTable` ⇄ `docs/engineering/test-routing.json#pathRules` `registry(docs/engineering/test-routing.json)` | `scripts/pr-judgement-lib.node-test.mjs`、`scripts/test-focused.node-test.mjs` |
| A18 | Git 变更、验证档位与 Contracts。`scripts/select-quality-gate-profile.mjs`、`scripts/validation-policy.mjs`、`scripts/lib/gitPaths.mjs`、`scripts/run-gates-contracts.mjs` | `scripts/select-quality-gate-profile.mjs#resolveProfileFromEnvironment` → `scripts/select-quality-gate-profile.mjs#changedEntries` → `scripts/lib/gitPaths.mjs#gitNameStatus`<br>`scripts/select-quality-gate-profile.mjs#resolveProfileFromEnvironment` → `scripts/validation-policy.mjs#classifyValidationPolicy`<br>`scripts/run-gates-contracts.mjs#main` → `scripts/run-gates-contracts.mjs#runGateSuite` | `scripts/validation-policy.node-test.mjs`、`scripts/run-gates-contracts.node-test.mjs` |
| A19 | 测试车道与真素材。`vitest.config.ts`、`vitest.realMedia.config.ts`、`scripts/lib/testLanes.mjs` | `vitest.config.ts#findOrphanTests` → `scripts/lib/testLanes.mjs#ruleClaims`<br>`scripts/lib/testLanes.mjs#isDefaultVitestFile` → `scripts/lib/testLanes.mjs#ruleClaims`<br>车道共同声明 `vitest.config.ts#REAL_MEDIA_TESTS`，另按 A.3 的配置投影规则核实默认排除与真素材包含 | `scripts/check-real-media-fixture.node-test.mjs`、`pnpm run test:real-media` |
| A20 | 发布、灰度及应用更新。`scripts/release-rollout.mjs`、`electron/update/` | `scripts/release-rollout.mjs#runRollout` → `scripts/release-rollout.mjs#planMetadata`<br>`electron/main.ts#registerIpc` → `electron/update/autoUpdater.ts#registerUpdaterIpc` | `scripts/release-rollout.node-test.mjs`、`electron/update/autoUpdater.flow.test.ts` |
| A21 | 工程指令、现有能力及概念登记。`scripts/build-capability-index.mjs`、`scripts/edit-time-reminder.mjs`、`scripts/concept-registry-lib.mjs`、`docs/engineering/concept-owners/` | `scripts/edit-time-reminder.mjs#decideEditTimeReminder` → `scripts/build-capability-index.mjs#buildCapabilityIndex`<br>`scripts/build-capability-index.mjs#loadRegistries` → `scripts/build-capability-index.mjs#requireConcepts` → `scripts/concept-registry-lib.mjs#loadConceptRegistry`<br>`scripts/check-concept-owners.mjs#run` → `scripts/concept-registry-lib.mjs#loadConceptRegistry` | `scripts/build-capability-index.node-test.mjs`、`scripts/check-concept-owners.node-test.mjs` |
| A22 | 文档、根因、逃逸与复查。`scripts/docs-index-lib.mjs`、`scripts/check-docs-index.mjs`、`scripts/root-cause-contracts.mjs`、`scripts/escape-ledger-lib.mjs`、`scripts/eng-metrics.mjs` | `scripts/check-docs-index.mjs#archAnchors` → `scripts/docs-index-lib.mjs#validateArchitectureAnchors`<br>`scripts/check-root-cause-contracts.mjs#result` → `scripts/root-cause-contracts.mjs#validateRootCauseChange`<br>`scripts/escape-ledger-lib.mjs#validateEscapeLedger` → `scripts/escape-ledger-lib.mjs#contractErrors`<br>`scripts/eng-metrics.mjs#buildReport` → `scripts/eng-metrics.mjs#readContracts` | `scripts/check-docs-index.node-test.mjs`、`scripts/check-root-cause-contracts.node-test.mjs`、`scripts/check-escape-ledger.node-test.mjs`、`scripts/eng-metrics.node-test.mjs` |

**覆盖保持。** 上表给出主要范围，实施时还要保留原表中的精确例外。例如遥测合同、模型参数入口、导出工具、制作流程类型、模型调用端口及定向测试脚本。把原表每个 scope 的目标解析结果作为迁移测试，任何范围丢失都必须给出新的唯一归宿。

现有“子系统现状”中的其他有效锚点继续保留，包括授权边界、遥测送达、文字坐标、裁剪构图、导出滤镜和制作阶段。扩展路由不意味着删除有用的现状说明。

### A.3 `validateArchitectureAnchors` 校验规格

#### 文件与语法

| 检查 | 规格 |
|---|---|
| 文件身份 | 只认可合法仓库相对路径和跟踪文件；规范化分隔符，拒绝越界、目录冒充文件及符号链接逃逸 |
| Markdown | 解析围栏、注释和行内代码；真实引用与演示文本分开；保留源文件和定位信息用于诊断 |
| 锚点 | 使用既有 `hasSymbolDeclaration`，同一文件一次读取，按文件与符号缓存 |
| 脆性定位 | 拒绝源码路径后接数字行号或行号区间的现行引用，识别完整路径、局部文件名及 Markdown 链接 |
| 整表 | 检查指定表头、列数、范围唯一、非空接线、范围存在、合同与验证文件存在 |
| 行删除 | 保留原有范围回归测试，并对变更前后路由差异进行显式核对 |
| 内容重复 | 相同 scope 不能映射到多个子系统；相同边可由不同合理入口引用，不能复制相互冲突的定义 |
| 诊断 | 返回源文档、子系统、两端锚点、所需关系、实际解析结果和最短修复路径 |

#### 已核实的声明边界

现有 `hasSymbolDeclaration` 对 JSON 顶层键、具名导出、常量、函数、类、部分方法和再导出提供了基础支持。接线检查不能单靠当前正则。

| 实例 | 当前特征 | 处理 |
|---|---|---|
| `electron/shared/agentCapabilities/modelFacingToolRegistry.ts#collectSpecs` | 非导出函数 | 允许文件内声明，验证由真实初始化调用 |
| `electron/capabilityCore/mcpCapabilityProjection.ts#TIMELINE_EDIT_MCP_ADAPTER` | 带类型注解的私有常量 | 核实指定解析器集合包含该绑定 |
| `electron/shared/modelArchetypes/index.ts#resolveModelArchetype` | 具名再导出 | 跟踪到 `entry.ts`，不可直接跳过桶文件 |
| `src/vendor/tablerIcons.ts#Icon360` | `default as` 形式 | 按本地导出名验证，不能误用外部原名 |
| `infra/feedback-worker/src/worker.mjs#fetch` | 对象的异步方法 | 允许方法声明，排除对象调用和同名文本 |
| `electron/main.ts` 的 `registerSyncIpc` | 非导出泛型函数 | 现有声明正则实测未识别。补泛型函数正例，使用编译器声明节点识别 |
| `scripts/check-escape-ledger.mjs` 的解构赋值 | 解构变量不属于当前简单声明形式 | 优先锚定真正的校验函数，必要时支持明确的绑定元素 |
| `vitest.realMedia.config.ts` 的默认导出 | 匿名配置表达式，现有声明判据不承认 `default` 为具名声明 | 不伪造 `#default`。验证配置表达式中的 include 使用和来源 |
| `electron/agentLane/laneSingleShot.mts` | 源文件导入使用编译后的 `.mjs` 名称 | 按现有 TypeScript 模块解析规则对应 `.mts`，保留真实导入证据 |
| `docs/engineering/test-routing.json#pathRules` | JSON 顶层字段 | 继续用自有键存在判据，值为 `false`、`0`、空数组也不能错误判成缺键 |

不得用放宽到任意字符串命中的办法解决声明漏报。已有 78 个架构锚点、封存评分表 135 个锚点与新增地图锚点为回归集合。

#### 普通静态边

校验每一条 `A → B`：

1. 两端锚点均通过声明检查。
2. 获取 A 的声明节点及其实际执行区域。
3. 解析 import、局部绑定、显式再导出、静态字面量动态导入或同文件声明。
4. 确认模块解析后的文件身份等于 B 的文件，绑定的声明身份等于 B 的符号。
5. 确认 A 的执行区域内实际使用该绑定。函数参数、调用参数、集合初始化、运行时对象成员、返回值、JSX 等按语法节点核实。
6. 仅类型导入、未使用导入、普通字符串、注释及错误作用域的同名声明全部排除。
7. 一条链有多个相邻边时，每条独立核验。

对于 `lazyWithChunkBoundary` 等已有懒装配形状，核对入口 JSX 使用的变量、该变量初始化中的字面量模块路径和模块具名默认导出。禁止仅因两个文件互相导入就判通过。

#### IPC 边

以导演台手机桥为实证。

- 发送方 `electron/preload/creationBridge.ts#creationBridge` 中存在 `ipcRenderer.invoke`。
- 接收方 `electron/director/mobileBridgeIpc.ts#registerDirectorMobileIpc` 中存在 `ipcMain.handle`。
- 接收方使用局部常量 `START`，可在同模块解析到 `nomi:director:mobile:start`。
- 两侧操作必须对应，通道须精确一致。
- 接收方注册过程另由 `electron/main.ts#registerIpc` 的直接边覆盖。

只接受可静态确定的值。拼接自运行时用户输入的频道不能凭一段相似文字通过。

#### JSON 与测试配置边

`registry(...)` 需要同时满足：

- 路径由实际读口持有，允许解析同模块顶层常量。
- 读口实际打开并解析该登记表。
- 接线链上存在使用指定键的消费者。
- 目标键属于实际 JSON，校验读取方向和消费者用途。

例如 `scripts/pr-judgement-evidence-lib.mjs#loadRoutingTable` 通过 `ROUTING_FILE` 读取 `docs/engineering/test-routing.json`，`scripts/pr-judgement-lib.mjs#inferRoutes` 消费 `pathRules`。

真素材车道采用同一类配置消费核对。`vitest.config.ts#REAL_MEDIA_TESTS` 在默认配置进入 `test.exclude`，`vitest.realMedia.config.ts` 具名导入同一绑定并用于 `test.include`。任一侧脱离共用常量均报红。该判据附着于 A19 的合同验证，不凭空发明匿名导出的仓内符号。

#### 定义覆盖范围

| 受管对象 | 本期必查项 |
|---|---|
| A1 根指令及聚合输出 | 现行源码锚点、现行规则指针、生成一致性，遵守 #1930 禁区 |
| A2 配置和安装入口 | 注册的钩子路径、文件存在性，由既有钩子门共同验证 |
| A3 注入内容 | `scripts/claude-hooks/` 下脚本与配套文件、`scripts/daily-radar-session.mjs` 及其余注入脚本的实际提示来源 |
| A4 门岗及 Git 提示 | 用户可见修复指令、现行命令和活规则指针 |
| B1 | 全部 23 份 `CLAUDE.md`，按真实加载用途核查 |
| B2 | 开发技能的现行引用及指向存活 owner 的指针，遵守在途文件隔离 |
| C1 | 完整跨层索引、现状正文、全部声明及接线 |
| C2–C5 | 现行规范、工程登记、术语、教训入口和使用文档中的有效引用 |
| D 层例外入口 | `docs/plan/INDEX.md` 的链接、现役性及双向一致性 |

治理范围内的现行指令禁止脆性源码行号。第 0 期的原始测量 JSON、历史数据样本、负例测试和冻结评测材料按数据 Schema 读取，不把其中记录的旧问题再次当成当前指令。

#### 误报控制

第 0 期盘点报告的 A、B、C 层死锚点候选分别为 49、1、1,039。原扫描器用于发现候选，不能把所有候选直接升级为阻断错误。

先区分现行引用、历史证据、运行数据、计划债、外部链接、动态模板和负例。治理文件中的有效源码引用全部进入同一强判据。未支持形状需要明确分类，不能通过添加任意路径白名单消除错误。

### A.4 能力索引同源投影

当前 `scripts/build-capability-index.mjs#loadArchitecture` 通过行号构造 pointer。原 `scripts/build-capability-index.node-test.mjs` 也按行号验证该指针。两者必须在同一次提交迁移。

新投影顺序：

1. 子系统名称、架构文档稳定入口、匹配范围。
2. 与目标最相关的完整入口及注册点。
3. 合同及验证入口。
4. 直接 owner 与边界。
5. 框架能力、邻域概念、通用能力和依赖提示。

同一行存在多条接线时，优先显示直接包含目标文件的链，其次按表内顺序选择。只在剩余预算允许时追加其他完整链。不得根据题号或文件名硬编码例外。

示意输出：

```text
跨层架构 · Agent 会话 · docs/ARCHITECTURE-NOW.md
入口 → 注册点
electron/main.ts#registerIpc
→ electron/agentLane/laneDesktopRuntime.ts#createDesktopLaneDependencies
合同 electron/shared/agentLane/laneDesktopContracts.ts
验证 electron/agentLane/laneIpc.test.ts
```

保持 `scripts/build-capability-index.mjs#DEFAULT_MAX_BYTES` 为 2,500。以 `Buffer.byteLength` 核算最终 UTF-8 字节数，完整结果写入现有 `bytes` 字段。

预算不足时，按既有优先级收缩依赖及非直接提示。关键链不得走普通文本截断逻辑。用户指定的预算连最小完整链都装不下时，只显示能独立成立的稳定文档指针；连指针都放不下则返回空文本，不伪造部分成功。

---

## 附录 B　钩子、局部指令及活文档刷新

### B.1 11 处钩子命中逐条处置

第 0 期 `hookStalePlanOrResearchRefs` 实际包含 11 处命中，其中 3 处目标已不存在，8 处目标存在。存在的目标中有一项属于运行数据。

| 编号 | 来源 | 原目标 | 本期处置 |
|---|---|---|---|
| B01 | `scripts/claude-hooks/completion-check.sh` | `docs/plan/2026-06-17-discipline-system-overhaul.md` | 目标不存在。删历史出处，完成判据指向 `docs/engineering/delivery-and-review.md` |
| B02 | `scripts/claude-hooks/edit-time-reminder.sh` | `docs/research/2026-10-01-ai-collaboration-rules/report.md` | 删除实现来源说明，保留实际规则入口和 `scripts/edit-time-reminder.mjs#decideEditTimeReminder` |
| B03 | `scripts/claude-hooks/handoff-read.sh` | `docs/plan/2026-06-21-context-handoff-and-self-iterating-control-files.md` | 删除历史方案注释，核对当前实际读取合同 |
| B04 | `scripts/claude-hooks/handoff-write.sh` | 同 B03 | 删除历史方案注释，保持与读取方同一交接协议 |
| B05 | `scripts/claude-hooks/pre-push-check.sh` | `docs/plan/2026-10-24-push-gate-ci.md` | 删除设计卡引用，直接指向 `scripts/pre-push-contracts.mjs` 和现行交付规则 |
| B06 | `scripts/claude-hooks/self-check.sh` | `docs/plan/2026-06-17-discipline-system-overhaul.md` | 目标不存在。删除旧重构出处 |
| B07 | `scripts/claude-hooks/self-check.sh` | `docs/plan/2026-06-21-context-handoff-and-self-iterating-control-files.md` | 删除阶段演进说明，保留现行触发职责 |
| B08 | `scripts/claude-hooks/self-check.sh` | `docs/plan/2026-10-01-rule-reminders-slimming.md` | 删除历史搬迁表指针。当前命令入口只指 `docs/engineering/commands.md` |
| B09 | `scripts/claude-hooks/viol-add.sh` | `docs/plan/2026-06-27-self-improving-control-files-mechanism.md` | 目标不存在。删出处，保留真实行格式、并发写和分类合同 |
| B10 | `scripts/daily-radar-session.mjs` | `docs/plan/2026-08-27-vendor-model-radar.md` | 将有效分诊规则收进 `docs/engineering/daily-radars.md`，替换 `MODEL_TRIAGE_PLAN` 的旧语义与输出 |
| B11 | `scripts/daily-radar-session.mjs` | `docs/research/model-radar/doc-fingerprints.json` | **保留运行数据**。由 `scripts/model-doc-drift.ts#FINGERPRINT_TABLE_PATH`、`scripts/model-doc-drift.ts#readFingerprintTable` 证明用途。钩子注释可指向读口 |

验收目标为 **10 处历史指针退出注入面，1 处实际数据依赖继续有效，失效注入引用为零**。不要求扫描器对所有 `research` 字面量返回零。

`stack-currency-check.sh` 对方案路径的匹配属于触发条件，不是指向某篇旧方案的引用。应保留功能并验证新活索引行为。

#### 供应商模型雷达规则迁移

在 `docs/engineering/daily-radars.md` 集中表达：

- 确定性脚本负责发现、归一、差异和覆盖判断。
- 对新出现或尚未覆盖的模型，按值得接入、继续观察、无需处理三类分诊，说明对应创作问题。
- 条目是否已覆盖须结合档案、变体及实际模型标识，不能只看目录行。
- 个别来源抓取失败单列，本轮没有新增和本轮没有查成必须分开。
- 新增候选不直接取得开发授权。确定接入后先交能力合同、档案和分档理由。
- 快照更新沿用现行授权顺序，不恢复已退役的技能和历史报告写入要求。

同步更新 `scripts/daily-radar-session.node-test.mjs` 中匹配旧方案路径的断言，核对 `scripts/model-radar.ts` 旧注释和 `docs/engineering/daily-radars.md` 内两处方案指针。保留 `docs/research/model-radar/` 下的现有数据。

### B.2 23 份子目录 `CLAUDE.md`

**刷新模板**

每份文件保留以下必要信息：

1. 本目录负责的行为，以及与父目录的责任边界。
2. 一条可核实的局部入口与接线。
3. 不能从文件名推导的约束、生命周期或迁移条件。
4. 必要的验证入口和有效父级链接。

删除重复的全仓纪律、手抄依赖版本、完整命令清单、过时演进记录、失效计划、源码行号，以及无需手工维护的逐文件目录镜像。单文件控制在 200 行内，优先减少实际注入字节；禁止通过拼成长行规避目标。

#### 两份特殊位置

| 文件 | 核实结果与刷新方式 |
|---|---|
| `electron/director/CLAUDE.md` | 删除旧局域网配对方案指针。保留同意、连接生命周期和登记职责。用 `electron/main.ts#registerIpc` → `electron/director/mobileBridgeIpc.ts#registerDirectorMobileIpc` 指明生效位置 |
| `evals/t-text/a1-trim-assets/CLAUDE.md` | 这是 T-text 的 A1 实验输入。`evals/t-text/arms.mjs#armOverlay` → `evals/t-text/arms.mjs#armTrees` 直接使用它。更新前先将既有 A1 输入按提交固定，保证原实验可复现，再使当前路径承担刷新后的输入。同步核对该目录 `AGENTS.md`、`evals/t-text/t-text.node-test.mjs` 与 `evals/t-text/tier2.node-test.mjs`。禁止把修改后的输入冒充旧成绩的原始输入 |

#### 导演台 21 份局部指令

下表目录和接线均相对 `src/workbench/generationCanvas/nodes/director/`。每行范围的完整文件名为该目录下的 `CLAUDE.md`。实施时写入可由统一解析器解析的完整仓库路径，或显式规范化后的相对路径。

| 目录 | 建议保留的局部接线 |
|---|---|
| 根目录 | `useMobileCamera.ts#useMobileCamera` → `useMobilePreview.ts#useMobilePreview` |
| `agent/` | `agent/StagingCaptureHost.tsx#StagingCaptureHost` → `agent/DirectorHeadlessCapture.tsx#DirectorHeadlessCapture` |
| `bridge/` | `useDirectorOutputs.ts#useDirectorOutputs` → `bridge/persistOutputs.ts#persistDirectorScreenshot` |
| `migration/` | `migration/migrateScene3dNode.ts#migrateScene3DNode` → `migration/migrateScene3d.ts#migrateScene3DState` |
| `model/` | `model/directorOverviewPose.ts#directorOverviewPose` → `model/vec3.ts#lookAtAngles` |
| `panels/` | `panels/usePanoramaImport.tsx#usePanoramaImport` → `panels/panoramaImport.ts#PANORAMA_IMPORT_MAX_BYTES` |
| `panels/context/` | `panels/context/ContextCard.tsx#ContextCard` → `panels/context/useDismissOnEscape.ts#useDismissOnEscape` |
| `panels/dialogs/` | `panels/dialogs/ActionSelectModal.tsx#ActionSelectModal` → `panels/dialogs/ActionPreview.tsx#ActionPreview` |
| `panels/fields/` | `panels/fields/SliderNumberField.tsx#SliderNumberField` → `panels/fields/useNumberDraft.ts#useNumberDraft` |
| `panels/inspector/` | `panels/inspector/SkeletonTab.tsx#SkeletonTab` → `panels/inspector/PuppetFigure.tsx#PuppetFigure` |
| `panels/outputs/` | `panels/outputs/OutputsPopover.tsx#OutputsPopover` → `panels/Popover.tsx#Popover` |
| `panels/side/` | `panels/side/AssetsDrawer.tsx#AssetsDrawer` → `panels/side/AssetsTab.tsx#AssetsTab` |
| `panels/topbar/` | `panels/topbar/RefineTopBar.tsx#RefineTopBar` → `panels/topbar/ViewMenu.tsx#ViewMenu` |
| `panels/viewport/` | `panels/viewport/DirectorViewport.tsx#DirectorViewport` → `panels/viewport/AspectGuide.tsx#AspectGuide` |
| `scene/` | `scene/DirectorCanvas.tsx#DirectorCanvas` → `scene/entities/DirectorEntities.tsx#DirectorEntities` |
| `scene/capture/` | `scene/capture/CaptureBinder.tsx#CaptureBinder` → `scene/capture/directorCapture.ts#drawLabels` |
| `scene/character/` | `scene/character/useCharacterRig.ts#useCharacterRig` → `scene/character/characterRig.ts#solveCcd` |
| `scene/creation/` | `panels/viewport/DirectorViewport.tsx#DirectorViewport` → `scene/creation/usePathDraw.ts#usePathDraw` |
| `scene/entities/` | `scene/entities/CharacterEntity.tsx#MannequinModel` → `scene/character/characterAsset.ts#prepareCharacterModel` |
| `scene/environment/` | `scene/environment/SparkHost.tsx#SparkHost` → `scene/environment/retireSparkRenderer.ts#retireSparkRenderer` |
| `timeline/` | `timeline/TrackLanes.tsx#TrackLanes` → `timeline/ClipBar.tsx#ClipBar` |

#### 已确认的易错项

- `scene/entities/CLAUDE.md` 把模块和函数用点号连成了一个不存在的文件目标。真实声明是 `src/workbench/generationCanvas/nodes/director/scene/character/characterAsset.ts#prepareCharacterModel`，调用方是 `src/workbench/generationCanvas/nodes/director/scene/entities/CharacterEntity.tsx#MannequinModel`。
- `panels/CLAUDE.md` 当前核对到的数字冒号命中是两处全景图比例 `2:1`。未发现对应的真实源码行号锚点。将比例及尺寸判据指向 `src/workbench/generationCanvas/nodes/director/panels/panoramaImport.ts#PANORAMA_STANDARD_RATIO`，同时加入比例误报正例。
- 导演台根目录与 `scene/environment/CLAUDE.md` 重复记录 Spark、Three 版本要求。依赖值仅保留在 `package.json`，局部文件说明渲染器生命周期和使用边界。
- 导演台根目录有三个旧方案指针，`panels/context/CLAUDE.md` 和 `electron/director/CLAUDE.md` 各有一个。全部换成已经生效的声明、接线和必要约束。
- A1 实验文件含全仓门岗和安装命令。先保全登记实验，再按新一轮输入刷新。不得把实验资产的旧内容无条件当作生产加载指令。

最终检查 23/23 文件路径保留、锚点可核实、无失效方案指针、无重复版本和命令表。不能以删除文件获得通过。

### B.3 C 层手抄事实清单

#### 核对口径

设计核对提交中，`docs/GLOSSARY.md`、`docs/design/nomi-design-system.md`、`docs/engineering-rules.md` 加 `docs/engineering/` 直属 53 份 Markdown，共 56 份。

对上述集合做了两种逐字盘点：

- 扩展名后接源码数字定位的候选，包括裸文件名和 HTML，共 **78 处**。
- `pnpm run` 后接命令名的候选，共 **108 处**，其中命令正本 `docs/engineering/commands.md` 36 处，其余 72 处。

这些是可复查的词法候选数。数字比例、章节号、事故发生时的版本、专属验收命令和重复命令表需要分别判断，禁止按正则全删。

| 文件 | 数字源码定位候选 | `pnpm run` 候选 | 决定 |
|---|---:|---:|---|
| `docs/GLOSSARY.md` | 7 | 0 | 删除过时的 pi SDK 固定版本，逐条改成现行符号与定义边界 |
| `docs/design/nomi-design-system.md` | 61 | 8 | 移除将历史覆盖版本当作当前实现的表达。逐条核对现行组件、已迁移组件和已删除组件，保留设计原则 |
| `docs/engineering-rules.md` | 0 | 12 | 删除执行命令表式重复，保留何时触发及对应规则 owner |
| `docs/engineering/commands.md` | 0 | 36 | 唯一命令说明入口，核对脚本实际存在，清理旧方案出处和重复条目 |
| 其余 52 份工程直属 Markdown | 10 | 52 | 删除重复事实，历史复盘保留原始证据身份，现行入口改为符号 |

值得特别核对的事实：

- 词汇表仍记载 pi SDK `0.85.1`，当前四项 `@earendil-works/pi-*` 依赖在 `package.json` 登记为 `1.10.0`。治理动作是删除手抄版本。
- 设计规范含 `v0.21.0` 的覆盖说明及更早重审记录。当前 `package.json` 版本为 `0.25.0`。保留有必要的重审时间和适用范围，版本演进从发布真源取得。
- 设计规范中的节号不是包版本。不得机械删除诸如多级章节编号。
- `docs/engineering/execution-modes.md` 仍提到 `codex:ledger` 和 `check:codex-ledger`，当前 `package.json#scripts` 没有这两个入口。删除失效操作提示，不创建空命令。
- `docs/engineering/commands.md` 中的 `check:xxx` 是命令模式示意，不能判作缺失的真实脚本。

#### 工程文档的 10 处源码数字定位

| 文件 | 次数 | 处置 |
|---|---:|---|
| `docs/engineering/agent-orchestration-playbook.md` | 2 | 核实现行入口和职责后改为符号 |
| `docs/engineering/direction-check-2026-10-08-test-temp-gate.md` | 1 | 保留误报形状说明，去掉漂移定位 |
| `docs/engineering/direction-check-2026-10-09-copy-literals-in-tests.md` | 1 | 绑定真实测试或历史提交 |
| `docs/engineering/direction-check-2026-10-18-model-catalog-failure-keep.md` | 2 | 绑定现行读取者，已删路径改为历史事实 |
| `docs/engineering/direction-check-validation-policy-2026-10-07.md` | 1 | 绑定测试或策略声明 |
| `docs/engineering/direction-check-vendorhealth.md` | 2 | 绑定实际走查入口 |
| `docs/engineering/perf-scenarios.md` | 1 | 绑定现行锁实现或真实性能场景 |

#### 工程命令候选逐文件盘点

下表相对 `docs/engineering/`，不含唯一命令表。

| 文件 | 次数 | 保留内容 |
|---|---:|---|
| `acceptance-walkthrough-doctrine.md` | 2 | 走查选择条件 |
| `agent-lane-replay-shadow.md` | 1 | 回放约束 |
| `agent-orchestration-playbook.md` | 6 | 派工与升级条件 |
| `agent-worktree-lifecycle.md` | 1 | 生命周期参数及风险 |
| `daily-radars.md` | 4 | 雷达职责与判定规则 |
| `delivery-and-review.md` | 3 | 交付顺序和收据要求 |
| `design-card.md` | 7 | 模板要求和必要证据 ID |
| `direction-check-2026-10-08-test-temp-gate.md` | 1 | 事故复现所需证据 |
| `direction-check-2026-10-10-shell-canvas-chrome.md` | 1 | 同上 |
| `direction-check-2026-10-15-walkthrough-instruments.md` | 1 | 同上 |
| `direction-check-2026-10-22-drag-group-frame.md` | 1 | 同上 |
| `execution-modes.md` | 2 | 删掉不存在的执行入口 |
| `experience-system.md` | 3 | 证据类别和检查职责 |
| `full-walk.md` | 3 | 真实走查先决条件 |
| `perf-scenarios.md` | 15 | 场景参数、量测方法及预算 |
| `rule-enforcement-audit.md` | 1 | 审计结论与历史证据 |

`docs/engineering/rules.md` 是规则视图。若涉及该视图中的现行事实，更新对应真源并按原有生成流程重建。不得手工改生成结果。

以上 52 次与其他文档中的重复出现不能直接等价为 52 个缺陷。验收逐处标记删除、保留专属参数、保留历史复现或转为指针。重复 `{命令名、用途、执行定义}` 表只保留一个主人。

### B.4 四条缺失的框架对照文档

已核对 `docs/engineering/framework-boundaries.json`。四条均在 `referenceConformanceDebt` 数组中，当前路径尚无跟踪正文。

| 登记 ID | 尚未形成的目标 | 登记到期日 |
|---|---|---|
| `xyflow-react` | `docs/research/2026-10-07-xyflow-reference-implementation-conformance.md` | 2026-12-15 |
| `ai` | `docs/research/2026-10-07-vercel-ai-sdk-reference-implementation-conformance.md` | 2026-12-31 |
| `@mantine/core` | `docs/research/2026-10-31-mantine-reference-implementation-conformance.md` | 2026-12-31 |
| `mcp-server` | `docs/research/2026-12-12-mcp-server-reference-conformance.md` | 2026-12-31 |

**处置原则**

1. `referenceConformance.doc` 属于已交付证据，必须存在并通过正文检查。
2. `referenceConformanceDebt[].doc` 是待交付目标，登记它不代表正文已经存在。
3. 在现有框架判据内区分语义，保留 `scripts/framework-boundary-lib.mjs#evaluateReferenceConformance` 的到期检查。
4. 关联的 `plan` 若仍承担现役承诺，收进活索引。若已成为长期规则，先迁入活工程规范并更新登记。
5. 到期前由相应 owner 交真实对照，或按现有规则给出有证据的重新裁决。不得创建空 Markdown、伪造对照内容、删除债记录或无依据改日期。
6. 期末报告分别列出已交、未到期、已到期未交三类。到期未交不得被本次文档治理隐藏。

---

## 附录 C　D 层引用普查、删除与退役

### C.1 先校准母集

| 分桶 | 第 0 期 | 设计核对提交 | 默认审查方向 |
|---|---:|---:|---|
| D1 `docs/plan/` | 1,314 | 1,316 | 现役认领、夹具迁移、历史方案删除 |
| D2 `docs/research/` | 450 | 450 | 运行数据、上游依据和历史研究分流 |
| D3 `docs/audit/` | 276 | 276 | 测试素材、评测来源与历史审计分流 |
| D4 `docs/fixes/` | 1,056 | 1,057 | 硬保留根因合同，单独核实其他材料 |
| D5 `docs/superpowers/` | 53 | 53 | 现役内容迁入唯一方案目录，其余删除 |
| D6 `docs/design/` 历史桶 | 666 | 667 | 保护机读板、有效样张与交互合同 |
| D7 其他历史文档 | 304 | 304 | 逐项保护发布记录、活资产、评测材料和必要证据 |
| **合计** | **4,119** | **4,123** | 以实施提交实际跟踪集合重新核算 |

新增四项分别为两份方案、一个根因合同和一个设计板。不能用第 0 期的分母代替实施时文件清单。

当前 `docs/plan/` 有 1,296 份 Markdown 和 20 份非 Markdown 文件。其中有根索引及一份嵌套索引。`docs/superpowers/plans/` 有 53 份 Markdown，含现有索引。

当前 `scripts/docs-index-lib.mjs#scanDocumentIndex` 的实际结果为 1,520 份受管文档、1,189 份已收录、331 份未收录，旧索引基线 322。当前直接执行 `node scripts/check-docs-index.mjs` 已失败，超出旧基线 9 项，均为方案文档。

这项失败必须在 1B 正式消除。1A 可单独验证接线及受管范围，不得把当前完整文档门报告为绿色。

### C.2 引用普查算法

删除之前完成一次基于 Git 跟踪文件的全量普查，复用 `scripts/lib/ai-context-map-lib.mjs#createReferenceScan`。补足该扫描器无法单独证明的动态消费者。

| 引用来源 | 核查内容 | 判断 |
|---|---|---|
| 门岗和 CI | `package.json`、`scripts/`、`.github/workflows/`、安装脚本、检查器自测 | 运行读取、输出写入、基线、路径触发、注解委派 |
| 工程登记与账本 | `docs/engineering/`、`scripts/boundary-owners-ledger.json`、`docs/fixes/`、逃逸条目 | owner、共享边界、证据、复盘来源、待交约定 |
| 设计和走查 | 设计板、mockup 合同、`tests/ux/`、`src/devlab/` | 真样张、截图、测试目标、运行时目录枚举 |
| 测试与评测 | `src/`、`electron/`、`tests/`、`evals/` | 文件读取、拼接路径、默认路径、环境变量覆盖、写入目录、评测来源 |
| 规则与技能 | 根指令、局部指令、开发技能、教训和实际钩子 | 当前行为指针、已失效说明、原始复盘证据 |
| PR 与在途材料 | `.github/pull_request_template.md`、`scripts/prior-art-lib.mjs#referencedPlans`、在途 PR 文件清单 | 方案、证据、未落地决定、共享文件保护 |
| 发布与用户材料 | 发布说明、网站、媒体、用户文档 | 是否打包、发布、被产品展示或由其他工具消费 |

只读核对已发现，按仓内完整路径字面量初筛，逃逸条目涉及 55 个不同的方案目标，工程文档与登记涉及 121 个，教训涉及 22 个。此口径包含历史引用及说明，尚未展开动态路径，不等于必须永久保留的文件数。

每一条入边分类为以下之一：

- `runtime-read`：运行读取。
- `runtime-write`：运行输出或捕获的默认路径。
- `contract`：门岗、登记、评测或验收所依赖的规范。
- `active-plan`：未完成工作的依赖。
- `historical-evidence`：历史事件的可复查材料。
- `comment`：已失效说明或普通源码注释。
- `unknown`：不能证明实际用途。

`unknown`、未迁出的运行依赖及仍然活跃的规范引用不得直接删除。不存在显式入边也不能单独证明文件失效。

### C.3 硬保留及必须先迁移的材料

| 对象 | 已核实的消费者或用途 | 第 1 期处置 |
|---|---|---|
| `docs/fixes/*.root-cause.json`，当前 1,040 份 | `scripts/check-root-cause-contracts.mjs`、`scripts/root-cause-contracts.mjs#validateRootCauseHistory`、`scripts/eng-metrics.mjs#readContracts` | 全部硬保留。历史合同只处理确有必要的归宿及台账关系，不改写原始归因 |
| `docs/design/boards/**/*.board.json`，当前 74 份 | `scripts/check-board-parity.mjs#listBoardManifests` | 全部硬保留 |
| 设计板 `preview/`、`source/` | `scripts/check-board-parity.mjs#boardDirHasArtboard`；当前分别有 120、285 个跟踪文件 | 保留有效板对应的完整目录及传递依赖。不能只留清单 |
| `docs/design/mockups/contracts/*.intent.mjs`，当前 4 份 | `scripts/check-mockup-contracts.mjs` 及对应测试 | 保留实际契约和所需 mockup |
| `docs/design/mockups/2026-08-15-clip-node-export-workflow.html` 及 `-desktop.png`、`-mobile.png` | `tests/ux/clip-node-clickable-mockup.e2e.mjs`、`scripts/mockup-contracts-baseline.json` | 保留实际交互样张和两份截图 |
| `docs/research/model-radar/` | `scripts/model-radar.ts`、`scripts/model-doc-drift.ts#readFingerprintTable` | 保留 `apimart.json`、`kie.json`、`doc-fingerprints.json`，不把运行快照当历史报告 |
| `docs/research/tikhub-api-notes.md` | `scripts/research/tikhub-search.mjs`、`scripts/research/tikhub-search-lib.mjs` 及竞品调研协议 | 保留现行上游依据 |
| `docs/research/TEMPLATE.md`、`docs/research/TEMPLATE-reference-conformance.md` | 研究和框架对照的输入模板 | 保留 |
| `docs/research/competitive/README.md` | `scripts/skills-format-lib.mjs#PUBLIC_COMPETITIVE_DIR` 约束公开目录 | 保留指路 README，保持现有禁止写入研究正文的约束 |
| 框架与自写登记中的现役对照 | `docs/engineering/framework-boundaries.json`、`docs/engineering/self-written.json` | 逐字段核对。现役证据保留；仍在方案目录的长期规范先迁出再更新引用 |
| `docs/plan/anchor-real-evidence/official-raw-plan.json` | `src/workbench/generationCanvas/agent/storyboardAnchorReal.test.ts` | 先迁入测试夹具，再改读取与捕获路径 |
| `docs/plan/anchor-real-evidence/red.json`、`green.json` | `tests/ux/anchor-real.walk.mjs` | 同批迁入夹具，走查截图输出迁离方案目录 |
| `docs/plan/storyboard-anchor-policy-evidence/defaults-before.json` | `src/workbench/generationCanvas/agent/storyboardDefaults.snapshot.test.ts` | 保留真实旧默认值，迁移读取和重新捕获路径 |
| `docs/plan/agent-lane-b1-evidence/c26-first-call.json` | `tests/agent-runtime/lane-b1-contracts.test.mts` | 迁入测试夹具。同步核对 `tests/agent-runtime/lane-b1-real.electron.mts` 中真实采集输出 |
| `docs/plan/agent-tool-face-v2-evidence/r30-bank.json` | `tests/system/agent-tool-face-real-model.mjs`、`tests/system/agent-tool-face-usecases.json` | 迁移默认题库，保持环境变量覆盖能力，核对 `scripts/check-agent-tool-face-usecases.ts` |
| `docs/audit/2026-08-20-l3-f1-full-journey/08-video-1787216968985.mp4` | `tests/ux/agent-runtime-fixture.mjs` 直接读真实视频 | 硬保留，或等价迁入测试媒体夹具后再删除旧路径 |
| `docs/audit/2026-08-20-l3-f1-full-journey/` 下实际图片 | `tests/ux/canvas-follow-hand/fixture.mjs` 枚举 PNG / JPEG | 该目录当前有 7 个匹配图片文件。迁移时保持原枚举集合、顺序与内容 |
| `docs/audit/2026-09-06-agent-tool-layer-audit.md` | `evals/t-text/tasks-tier2.mjs` 的协议审计来源 | 保留评测输入，或固定到评测快照后迁移 |
| `docs/plan/2026-12-06-t-text-preregistration.md`、`docs/plan/2026-10-04-unified-undo-design-card.md` | `evals/t-text/tasks-tier2.mjs` | 分离在途研究与冻结实验来源。实验输入按原提交固定，不能把新稿作为原始评分材料 |
| `docs/evidence/2026-11-24-ux-preview-ux3/en-light/after-empty-tooltip.png` | `evals/t-text/tasks-tier2.mjs` 的真实图片输入 | 保留对应证据字节及读取方式 |
| `docs/plan/2026-10-29-installer-keep-user-files.md` | `tests/installer/installerScenarios.test.mjs` 读取 16 行场景对应表 | 先迁移独立验收合同，原测试保持对 `tests/installer/scenarios.mjs#SCENARIOS` 的独立校验 |

**重要区别。** 画布跟手夹具读取的是上述审计目录的图片集合，Agent 运行夹具直接读取指定 MP4。二者共享目录但消费内容不同，不能只保留一个视频文件就认定依赖全部闭合。

#### 迁移顺序

1. 为每项读取材料确定新主人。静态输入优先进入 `tests/fixtures/` 的对应领域目录，冻结评测输入进入其评测资产目录。
2. 对原始字节生成摘要，记录旧路径、目标路径、相对引用和消费者。
3. 同一个迁移提交更新读取方、写入方、配置、默认值、环境变量覆盖路径和门岗依赖。
4. 读入数据比对原始摘要，执行真实消费者。输出型截图和采集数据进入既有受控产物目录。
5. 删除相同材料的旧副本。禁止运行时找不到新文件时静默回读旧方案目录。
6. 依赖闭合后才允许删除该目录中的叙事正文。

安装器场景需单独核对以下入口：

- `tests/installer/installerScenarios.test.mjs`
- `tests/installer/scenarios.mjs`
- `tests/installer/windows-installer-scenarios.mjs`
- `scripts/packaging/installer-manifest.test.mjs`
- `scripts/pre-push-scan-guards.mjs`
- `.github/workflows/win-installer.yml`
- `.github/workflows/desktop-rc.yml`

保留 16 项场景的独立预期。不能把预期直接从 `SCENARIOS` 自身生成后再与自身比较。

### C.4 单一现役方案索引

#### 活索引格式

`docs/plan/INDEX.md` 保留必要的人类判断信息，不增加逐篇状态章。

```markdown
# 现役方案

| 方案 | 负责人 | 尚未交付的结果 | 结束判据 |
|---|---|---|---|
```

每行第一列为唯一 Markdown 链接，链接指向同目录或子目录的真实方案。每个目标只能出现一次。其他列为当前工作承诺，不维护已完成历史、进度百分比或自动生成的时间戳。

**现役定义：** 根索引收录的方案始终对应仍需作出的决定或尚需交付的结果。方案工作闭合后，同一提交删除方案和索引行。长期有效的规范先迁入正式主人，必要证据先迁入机读资产目录。

#### 最近修改方案的核查

以测量提交为止，从 `2026-12-10` 起按 Git 修改记录，限定 `docs/plan/` 下仍存在的 Markdown，排除索引，得到以下 11 份候选。修改时间只决定核查顺序。

| 候选文件，均相对 `docs/plan/` | 必查结果 |
|---|---|
| `2026-08-12-provider-integration-discipline.md` | 长期接入纪律是否已有正式主人；有则迁移剩余决定 |
| `2026-12-11-canvas-scope-guard-dispatch-snapshot.md` | 派发快照与保存竞态的实现、测试、未完成动作 |
| `2026-12-12-foundation-test-reach-direction-check.md` | 方向复盘是否仍有待裁决事项，长期判据是否已登记 |
| `2026-12-13-agent-ipc-models-and-error-masking.md` | IPC 与错误处理的交付边界，是否存在剩余任务 |
| `2026-12-13-arch-w0a-remote-tristate.md` | 三态迁移、旧路径移除和剩余消费者 |
| `2026-12-13-arch-w0b-model-facts.md` | 模型事实单源、使用口和旧数据迁移 |
| `2026-12-13-e-edit-slice2b-transcript.md` | 正文显示已交付；须核实合入证据和遗留依赖后决定删除 |
| `2026-12-13-meta-rules-wave-a.md` | 规则与门岗是否已成为正式真源，是否还有未执行事项 |
| `2026-12-13-preview-igpu-stutter.md` | 与预览性能在途工作逐文件核对，防止提前清理 |
| `2026-12-13-provenance-portal.md` | 实际宿主、验证及尚未交付的工作 |
| `2026-12-13-ui-settings-and-surface-polish.md` | 相关 UI 交付、设计板和在途占用 |

设计核对提交另有两份新增候选：

- `docs/plan/2026-12-13-mcp-real-case-opt.md`
- `docs/plan/2026-12-13-ui-agent-model-m1-and-inline-error.md`

此外，所有在途 PR 引用的方案、任何日期仍有未完成承诺的方案、仍为规范唯一来源的方案都必须纳入认领。不能把近期 11 份当作最终现役全集。

#### 每份方案的判定

| 判定 | 必要证据 | 动作 |
|---|---|---|
| 现役 | 具名负责人、具体未交付结果、结束判据、在途占用或持续工作证据 | 纳入唯一索引 |
| 已落地 | 可核对的合入提交、现行 owner 和验证结果，剩余承诺为零 | 删除正文及旧索引引用 |
| 已失效 | 明确撤销、替代规范、依赖退役或已不再成立的产品决定 | 删除正文及旧引用 |
| 长期规范 | 仍然决定当前行为，但不再属于待执行方案 | 同提交迁入正式规范，更新消费者，删除旧正文 |
| 机读夹具 | 测试、评测、走查、运行时或门岗实际读取 | 依 C.3 迁移或硬保留 |
| 未确定 | 证据不足、归属冲突或仍被在途 PR 占用 | 阻断对应删除，不得默认已失效 |

现有嵌套方案索引 `docs/plan/2026-09-09-competitive-response-plans/INDEX.md` 和 `docs/superpowers/plans/INDEX.md` 均须退出方案现役性判定。仍然活跃的条目先进入根索引，不能把嵌套索引本身登记为现役方案。

### C.5 删除理由清单

删除清单为 PR 审计证据，绑定具体 base 和 head。不得作为第二份常驻方案目录、状态账本或新增历史归档。

每条至少包含：

| 字段 | 含义 |
|---|---|
| `baseCommit` | 删除前提交 |
| `path` | 原仓库相对路径 |
| `blob` | 删除前 Git 对象身份 |
| `layer` | 第 0 期分类分桶 |
| `decision` | `landed`、`obsolete`、`migrated`、`active`、`protected`、`unresolved` |
| `reason` | 可由他人复查的具体判定 |
| `proof` | 已合入提交、现行 owner、替代规则、真实消费者或撤销证据 |
| `inbound` | 入边来源、引用类型和处置结果 |
| `destination` | 迁移目标或现役归宿 |
| `batch` | 共用同一理由和证据的批次身份 |
| `review` | 独立复核结论与证据 |

批量删除需要精确展开到每个文件的路径及 blob。共用理由只有在证明整个批次满足同一条件时才可复用。按年份、目录、文件年龄或无人链接统一删除均不合格。

历史合同、方向检查、旧事故记录中需要保留原路径以便追溯的，绑定历史提交语义。不得把已经删除的路径继续当作今天应阅读的活入口。

### C.6 #1421 与 `docs-autosync` 原子退役

#### 删除文件

以下 11 个机制文件和 1 个旧方案索引在切换提交内处理。

| 文件 | 删除理由 |
|---|---|
| `.github/workflows/docs-autosync.yml` | 取消主线事后补齐 |
| `docs/fixes/docs-autosync.node-test.mjs` | 被测发布机制退出 |
| `scripts/repair-doc-gates.mjs` | 不再添加状态章和自动补齐索引 |
| `scripts/repair-doc-gates.node-test.mjs` | 旧修复机制测试退出 |
| `scripts/check-doc-status.mjs` | 逐文件状态章退出 |
| `scripts/doc-status-lib.mjs` | 唯一旧消费者退出后删除 |
| `scripts/doc-status-baseline.json` | 冻结的 `missingStatus` 有 423 项，`deprecatedWithoutReplacement` 为 0 项 |
| `scripts/docs-index-baseline.json` | 冻结的 `unindexedDocuments` 有 322 项 |
| `scripts/build-delivery-ledger.mjs` | 旧方案状态聚合及重复索引生成退出 |
| `scripts/build-delivery-ledger.node-test.mjs` | 旧生成器测试退出 |
| `docs/superpowers/plans/INDEX.md` | 不再存在第二个方案现役入口 |
| `docs/plan/2026-09-09-competitive-response-plans/INDEX.md` | 清除嵌套方案索引，先处理其中仍活跃的目标 |

其中前十项属于工作流及脚本机制，最后两项为旧索引。其余历史方案删除由 C.5 的实际清单决定。

#### 必须更新的文件与实际依赖

| 文件 | 同提交变更 |
|---|---|
| `docs/plan/INDEX.md` | 建立唯一活索引，移除旧状态聚合表达 |
| `scripts/docs-index-lib.mjs` | 调整 `INDEXED_DOC_ROOTS` 和 `scanDocumentIndex` 的现役性语义。保留教训索引和全仓死图校验 |
| `scripts/check-docs-index.mjs` | 删除冻结基线读取、写入、下调和 `--update-baseline` 分支。活索引违规直接失败 |
| `scripts/check-docs-index.node-test.mjs` | 删除对 `2026-09-04-cross-device-min-energy-redesign.md` 的永久收录和状态章断言，改为真实集合双向一致及隔离负例 |
| `scripts/build-capability-index.node-test.mjs` | 已在 1A 删除行号断言。1B 复验文档门和读口同源 |
| `scripts/run-gates-contracts.mjs` | 清理 `ADVISORY_FILL` 的三个旧机器补齐项、旧输出和旧逻辑。保留真实使用的汇总、工作树检查和其他门岗能力 |
| `scripts/run-gates-contracts.node-test.mjs` | 删除读取旧工作流的断言，以及把文档门和账本当作 advisory 示例的测试；增加文档门真实阻断测试 |
| `scripts/check-gates-chain.mjs` | 从 `INTENTIONALLY_OUT_OF_CHAIN` 删除三个旧文档门登记。`check:docs-index` 重新可达，其余两项已不存在 |
| `scripts/gate-slimming.node-test.mjs` | 实际承担门岗退役回归。改掉文档门禁止返回 Contracts、旧命令必须存在等断言 |
| `scripts/block-radar.node-test.mjs` | 删除将 `check:docs-index` 当作 advisory 的模拟，使用独立测试门名 |
| `.github/workflows/quality-gate.yml` | 删除 `Autosync publication regression` 步骤，保留 Contracts 执行体 |
| `scripts/ci-annotation-hygiene.mjs` | 删除旧工作流专用 warning 委派。不得吞掉相同标题的新异常 |
| `scripts/ci-annotation-hygiene.node-test.mjs` | 删除旧委派成功断言，验证无主警告不会被错误委派 |
| `scripts/boundary-owners-ledger.json` | 处理 `unreadable_symbols` 中两条指向退役工作流的记录。按既有 `retirements` 结构保留对应合同和退役理由 |
| `docs/engineering/concept-owners/ci.job-max-runtime.json` | 删除 `write_api` 中对退役工作流的时限登记，保留其他工作流 |
| `package.json` | 删除 `check:doc-status`、`check:ledger`、`gen:ledger`、`ledger:brief`。移除 `check:gates-chain` 中旧修复测试；在 `gates:contracts` 显式加入 `check:docs-index` |
| `eslint-suppressions.json` | 删除 `scripts/check-doc-status.mjs`、`scripts/repair-doc-gates.mjs`、`scripts/repair-doc-gates.node-test.mjs` 的失效条目 |
| `.gitignore` | 处理已退役本地生成物 `docs/DELIVERY-LEDGER.md` 的旧规则。先确认不会暴露已有本地文件，不能删除使用者的本地数据 |
| `docs/engineering/commands.md` | 更新文档门查法、现役方案入口以及失效命令说明 |
| `docs/engineering/delivery-and-review.md` | 删除主线事后补齐说明，写清 PR 阻断和恢复方式 |
| `docs/engineering/experience-system.md` | 删除旧机器补齐主体和相关说明，写清当前告警处置 |
| `docs/engineering/active-lanes.md` | 移除将旧交付账本作为现行查询入口的指引 |
| `scripts/check-workflow-protected-writes.mjs` | 清理已退役工作流的现行示例，保持保护分支写入判据 |
| `scripts/lib/buildInputRefScan.mjs` | 清理已删生成器的现行举例 |
| `scripts/check-fresh-base.mjs` | 保留并行分支历史事故的必要依据，避免把旧基线修复当成现行操作 |
| `docs/lessons/INDEX.md` 及相关教训 | 检查仍指向旧执行入口的维护性链接，已发生事故保留历史身份 |
| `.github/pull_request_template.md` | 普查现役方案和验收入口。当前未发现需要强行引入新索引字段的理由，只有实际失效时才改 |

**核对纠偏。** 当前树没有 `scripts/check-gates-chain.node-test.mjs`。门岗链实际测试入口是 `scripts/gate-slimming.node-test.mjs` 和 `scripts/run-gates-contracts.node-test.mjs`。本期扩展这两份真实测试，不为满足文件名而另建重复测试。

#### 不能误删的同名或相近材料

- `docs/engineering/codex/delivery-ledger.jsonl` 与旧方案生成器是不同数据源，当前最后记录日期为 2026-10-08。本期不因名称相似删除。
- `scripts/codex-ledger-stats.mjs` 及相应测试不属于本次方案自动补齐机制。
- `docs/fixes/2026-09-05-delivery-receipts-docs-autosync.root-cause.json` 和 `docs/fixes/2026-09-08-docs-autosync-ci.root-cause.json` 是历史根因合同，保留。
- `docs/lessons/docs-autosync-cannot-push-protected-main.md` 是历史教训，保留可复查结论。
- `docs/engineering/ai-context-map.json` 是固定测量证据，不能因其中出现退役路径而修改原始结果。
- 其他使用 `baseline`、`ledger`、`advisory` 名称的独立机制逐项核实，不做名称匹配式批量删除。

#### 新阻断门的最终合同

```text
check:docs-index
  ├─ 架构表、受管引用及入口接线
  ├─ 唯一现役方案集合双向一致
  ├─ 教训索引无遗漏
  ├─ 全仓跟踪 Markdown 的本地嵌图存在
  └─ 失败返回非零退出码

gates:contracts
  └─ check:docs-index 为阻断项
```

不保留空基线文件、旧更新参数、旧状态章分支或不执行的工作流占位。最终零基线即当前全部受管对象满足判据。

#1421 由主控在 1B 同一交付中完成退役关闭。PR 正文记录替代措施和关闭关联，合入后核对旧 PR 的真实关闭状态。不得先关闭再等待替代机制，也不能把提交说明当作已关闭收据。

---

## 附录 D　PR 切分、禁区及效果复查

### D.1 推荐切分

#### PR 1A　接线地图、活上下文刷新及归因量具

**交付目标**　代理能从实际任务入口找到决定行为的第二层位置，新的错误接线可被检查，归因数据从本期起可计量。

| 原子提交单元 | 同提交新增与删除 |
|---|---|
| 1A-1 架构表及统一读取 | 新增接线列、表格统一解析、完整性及绑定验证；删除旧按行拆表和行号指针 |
| 1A-2 能力提示 | 同源输出接线并维持字节预算；删除重复的提示拼接和旧位置断言 |
| 1A-3 钩子及 B 层 | 逐项替换历史指针和局部重复事实，保留全部作用域；雷达规则迁入正式主人后删旧读口 |
| 1A-4 C 层 | 删除现行重复版本和命令表，修正数字定位，区分当期对照证据与待交研究债 |
| 1A-5 归因及性能 | 更新根因、逃逸、违例和统计读口；补新旧形状、反例和性能场景 |

1A 不扩大旧冻结基线，不将已知 9 项旧门岗回归藏入新名单，不提前切换方案现役性或删除 #1421。

**退出条件**　接线、提示、局部指令、钩子和首次模型复测通过。原有文档门的已知失败必须单列并指向 1B 的具体处置，不能新增未解释回归。

#### PR 1B　引用普查、现役方案及文档门切换

**交付目标**　旧方案不再干扰当前决策，机器消费的历史证据继续可用，文档错误在 PR 阶段被真实阻断。

| 原子提交单元 | 同提交新增与删除 |
|---|---|
| 1B-1 普查与依赖迁移 | 固定删除母集与证据，为每个夹具迁移同步更新全部读写方并删除旧副本 |
| 1B-2 长期规范归位 | 把仍有效的规范收进唯一工程主人，更新机器登记和当前引用，删除失效方案正文 |
| 1B-3 现役性切换 | **一个提交**完成唯一活索引、未收录方案清理、旧索引删除、#1421 机制退役、冻结基线删除及阻断门恢复 |
| 1B-4 验收证据 | 提交与最终变更集绑定的复核结果，独立抽检和全量真实消费者收据；不新增第二套维护机制 |

1B 的提交顺序是迁移依赖后删除叙事。每一项迁移都在同一提交里删除旧实现。最终方案资格和门岗身份一次切换。

#### 为什么分两个 PR

1. **可判断效果来自哪里。** 先测地图和提示能否补齐第二层，再测删除历史后还能否保持效果。
2. **两种风险的验收方法不同。** 接线靠声明、绑定、模型与性能核对，删除靠引用普查、真实消费者及独立抽检。
3. **避免大规模删除掩盖逻辑错误。** 架构读取、判据和统计代码可单独审查，删除审查能集中看每个文件的归宿。
4. **回滚范围明确。** 发现夹具迁移错误可以回退 1B，保留已证明有效的接线能力。
5. **保持 P1。** 两个 PR 分别拥有完整目标。各自替换的数据结构和旧读口在本提交删除，不存在长期双轨。

不预设需要删掉多少文件。实际删除量由普查结果计算。

### D.2 合入前的红线

| 区域 | 禁区与处理 |
|---|---|
| #1930 | 不改根 `CLAUDE.md` 中该项设计流程裁决，不改 `docs/engineering/design-pipeline.md` 文件顶部对应内容。根指令生成关系保持 |
| #1940 | 第 0 期五份新增文件在其合入前由原线独占。1A 只使用已确认的接口和封存证据，合入后再做确有必要的同源抽离 |
| 产品在途工作 | 不触碰实际文件清单有重叠的实现、测试、板和方案，不按 PR 标题猜测可改范围 |
| #1421 | 作为 1B 明确退役对象处理，不修改其分支历史，不提前关闭 |
| Git 历史 | 不改写历史，不强推，不删除历史对象，不建立仓内历史归档树 |
| F 层 | 仅 Mac 主控自审；公开仓不保存私有内容、地址、凭证或样本原文 |
| 真实评测 | 不用原题答案设计关键词映射，不把旧输入替换后继续沿用旧成绩 |
| 共享工作树 | 实施时从届时允许的最新主线开独立干净工作树，禁止在本次只读核对树直接实施 |

#### 本轮给定的打开 PR 名单

| PR | 分支 / 范围 |
|---|---|
| #1940 | `feat/ai-context-governance-phase0` |
| #1939 | `test/mcp-external-spend-real-paid` |
| #1938 | `fix/astra-preview-playback-smooth` |
| #1937 | `fix/prepush-site-data-trigger` |
| #1936 | `fix/nightly-1121-cluster-f2-frameloop` |
| #1935 | `coord/model-page-v3` |
| #1934 | `fix/save-parity-deterministic-timers` |
| #1932 | `coord/site-qr-single-source` |
| #1931 | `coord/text-wrap-owner` |
| #1924 | 协调方案与裁决 |
| #1922 | `agy/agent-skill-fields` |
| #1920 | `win-ux-audit-board` |
| #1874 | `docs/sponsor-metaso` |
| #1840 | `site-data-sync` |
| #1836 | `settings-bar-census` |
| #1552 | `seo-radar` |
| #1477 | `codex/native-multimodal-input` |
| #1421 | `docs/autosync`，1B 退役对象 |
| #1396 | `windows-release-check` |

上述名单采用本次提供的快照，尚未对远端文件集合重新核实。实施、推送和合入前分别取得实际打开 PR 改动文件集合，与拟改、拟删及拟迁移路径求交。交集未解除的文件不进入任何提交。

特别注意 `package.json`、CI 工作流、预推送扫描、Windows 安装器以及评测输入。若这些共享文件仍在占用，其他无重叠单元照常推进；涉及原子切换的交集未解除时，1B 不得拆掉一半旧机制先行合入。

### D.3 2027-01-14 效果复查门

#### 第 0 期归因基线

统计周期沿用封存记录的 `2026-11-14..2026-12-14` 口径。

| 来源 | 严格 A 基线 | 其他事实 |
|---|---:|---|
| 根因合同 | 6/130，4.62% | B1 运行时陈旧 20，B2 多源漂移 37 |
| 逃逸账本 | 1/33，3.03% | `tests/ux/full-walk/escapeLedger/public-permission-copy.json` |
| 方向检查 | 10/99，10.10% | 辅助观察 |
| 教训 | 1/6，16.67% | 样本很小 |
| Codex 交付账本 | 0/0，无样本 | 记录止于 2026-10-08，不计作零发生率 |

第 0 期的归因结果是已封存人工核实基线。不得声称旧合同已经带有本期新增标签。

#### 复查方法

1. 以合入收据确定 1A 开始生效和 1B 完成切换的准确日期。
2. 在 `2027-01-14` 按同一时区计算最近完整 30 天，明确打印起止边界。建议使用北京时间 `[2026-12-15, 2027-01-14)`，另列实际生效后的暴露天数。
3. 运行扩展后的本地量具。

```bash
node scripts/eng-metrics.mjs --context --from 2026-12-15 --to 2027-01-14 --no-ci
```

4. 根因合同按稳定合同身份去重，逃逸按条目 ID 去重。关联同一个合同的多个逃逸保留各自记录，跨源关联另报。
5. 分别统计 A、B1、B2、其他、未分类、无法读取及缺少日期。不允许把未分类从报告中静默剔除。
6. 方向检查和教训按对应期间的新增记录核对，交出可复查来源及人工归因明细。没有结构化字段时不得声称全部自动归因。
7. 由独立线抽查所有 A 类和随机非 A 类样本，检查是否漏标或错标。
8. 核对架构边的新增、改名与失效情况，复验 23 份路径指令、钩子数据读口及最终文档门。
9. 若期间发生模型版本变化，另列版本差异，不与封存结果直接合并。

#### 预测与重开条件

| 复查项 | 本期预测 | 重开条件 |
|---|---|---|
| 严格 A 根因占比 | 由 4.62% 降至 ≤2.31% | 同口径超过目标，或出现同类重复逃逸 |
| 严格 A 逃逸占比 | 低于 3.03%，期望无新增同类逃逸 | 再次出现已被本期判据覆盖的旧指令误导 |
| 分类覆盖率 | 新增可分类合同和逃逸记录 ≥95% | 覆盖不足或缺失被当作无关 |
| 现役索引 | 方案收录率与反向有效率均为 100% | 任一遗漏、过期状态章重新成为判断来源 |
| 机器依赖 | 迁移后所有受影响测试和真实入口正常 | 发现任一静默减少的测试输入或真实能力 |
| 接线 | 支持的静态边全部通过，正例零误报 | 存在断线仍绿或正确接线被拦 |
| 盲测 | 同题与留出达到 ★1 阈值 | 只在原题改善，留出未达标 |
| 性能 | 达到 ★7 预算 | 持续超预算或关键链遭截断 |

样本量不足、分类覆盖不足或实际生效期过短时，结论记为证据不足，列出后续补测窗口。不能把缺样本宣布为治理成功。

复查失败按 P2 升档。首先检查错误事实是否仍有第二个主人，其次检查入口是否绕开统一读取，最后检查门岗有没有遗漏真实消费形状。优先删除重复路径和修复唯一主人，不追加一串同类特例。

---

## 封存结论

本卡建议批准两段式实施和 G1–G14 冻结验收。

**第 1 期的通过条件是开发代理能更准确地找到真实接线，现役事实可以由机器持续验证，历史清理没有破坏任何仍在工作的消费者。**

已核实两个提交的母集差异、原架构锚点、拟登记代码接线、11 处钩子命中、23 份局部指令、活文档词法候选、旧文档门实际失败及关键机读依赖。完整删除清单、真实模型复测、独立抽检、性能新场景及合入收据尚待实施阶段交付。此次设计核对没有修改仓库文件。
