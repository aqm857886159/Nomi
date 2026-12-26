# docs/plan 索引地图
- [画布日志原样写，读回来先把关，坏掉的项目能补的补回来](2026-12-24-canvas-log-as-is.md) — 强退或重载后重开，图和字都和停手时一样；分两刀。🚧
- [全图：创作者改了一下，到关掉再打开还是那样](2026-12-24-draft-to-saved-map.md) — 每一站谁写、改没改内容、断了会怎样。🚧
- [MCP 与内置助手的工具失败恢复](2026-12-16-mcp-self-healing-errors.md) — 字段纠错、项目会话恢复与真实模型对照。🚧
- [0.25 切版条件：可观测闭环 O-loop（埋点 · 失败反馈 · 标准化错误 · 用户反馈 → R2）](2026-12-05-o-loop-observability-standard.md) — 目标、S1–S10 标准（含默认开启、Agent 轨迹与告知）、M1–M11 指标与量具、T1–T8 测试、七关流程和发版后分诊节奏。🚧
- [「更新版本」弹窗与 UpdatedCard 改版（U1）](2026-11-29-update-dialog-u1.md) — 540px 版头聚焦 + 分组卡片流 + 单行紧凑信任条 + 全五态与 UpdatedCard 胶囊回执，同步清零本簇设计系统与 zIndex 绕开基线。🚧
- [设计系统防绕开门岗 + 底座手写件统一 + 确定性设计流程](2026-11-29-ds-bypass-gates.md) — 三道只减不增设计系统门岗、6 处手写层级迁刻度、任务中心/生成列表/定稿锁底座统一与四条确定性设计筛子（PR #1755）。🚧
- [去掉强调色描边：普查 + 样张 + 落地结果（蓝色只留主按钮 / 链接 / 进度 / 连线握把）](2026-10-10-no-accent-outline.md) — 241 处普查分 8 类、样张八格、落地记录；门岗 `check:tokens` 第 7 类棘轮。
- [模型契约跨字段约束](2026-09-08-model-contract-cross-field-limits.md) — Hailuo 1080p/时长与 H3 混合参考总量。
- [阶段 5b：目录活性 reconcile](2026-09-08-catalog-liveness-reconcile.md) — 自动禁用、保留配置、周探针与明暗样张。
- [全仓架构治理定稿：单一事实、单向投影、入口收敛](2026-09-26-architecture-single-owner-governance.md) — 生命周期 owner、durable commit、迁移/回滚矩阵、vertical pilot 与真实验收门。
- [画布认领 / 删节点命令号带「第几次」（发动机收敛第 0 步）](2026-10-05-canvas-claim-attempt-id.md) — 双扣路径 6 的修复设计卡与中途表。
- [发动机收敛：现状核查与第一刀施工计划](2026-10-05-engine-convergence-cut1.md) — 花钱入口地图、09-26 方案对账、双扣地图核实（含新缺口）、画布付费并进 ProductionRun 的分步计划与岔路。
- [Agent 工具预算：逐工具列账 / stage_shot 措辞瘦身（导演台工具按场景常驻已撤出）](2026-10-09-agent-tool-budget.md) — 设计卡 + 方向检查（③ 撤出的类根因与重做方向）+ pi 0.85.1 核实。
- [架构方案质量清单与逐条审查](2026-09-26-architecture-solution-quality-checklist.md) — 16 项方案标准与当前方案的逐项结论。
- [Phase 0：全仓架构账本与迁移准入](2026-09-26-phase-zero-architecture-ledger.md) — 606 份契约卫生、七个结构簇、owner 决策、依赖 DAG 与 Phase 1 放行条件。
- [Phase -1：真实对象与生命周期账本执行计划](2026-09-26-phase-minus-one-lifecycle-ledger.md) — 入口矩阵、生命周期账本、提交边界、入口对账和恢复探针。

> 方案/执行文档按**主题**分组的查找表。文件本身保持平铺（彼此有大量路径互链，移动会断链），本表负责「按主题/状态秒定位」。
> 本索引仍有历史存量缺口；查不到时必须继续全量搜索。`check:docs-index` 保证缺口只减不增。
> 跨阶段总纲另见 [`docs/superpowers/plans/`](../superpowers/plans/)；当前主文档是 [Nomi 统一 Agent 总体方案](../superpowers/plans/2026-08-24-unified-agent-master-plan.md)。
> 新增 plan 时**顺手在本表对应主题下加一行**。
> 状态图例：✅ 已交付 ｜ 🚧 进行中 ｜ ⏳ 已拍板·未开工 ｜ 🧊 暂缓/远期 ｜ 📋 方案待拍板 ｜ ⛔ 已废弃 ｜ 📎 交接/日志
> 📋/⏳/🚧 会进交付账本现役区并被每日提醒（`pnpm run ledger:brief`；账本是本地视图，不进 git）；🧊 列出但不催；无标记 = 未登记存量，不打扰。

## 总收敛与交付主轴

| 文件 | 一句话 | 状态 |
|---|---|---|
| [2026-12-16-spend-a3-migration-design-card.md](2026-12-16-spend-a3-migration-design-card.md) | **A3 附属付费口迁入 ProductionRun**。浏览器读图、工作流认证和模型试跑共用提交与确认流程，断线后可核对原单。 | 🚧 |
| [带日期欠账的提醒与夜跑追责](2026-12-16-dated-debts-pr-scope.md) | 提交检查只提醒，合并与开场列出过期项，夜跑按日期判红 | 🚧 |
| [2026-09-08-vacuous-waitforfunction-sweep.md](2026-09-08-vacuous-waitforfunction-sweep.md) | 清扫七处 async 空等待，测试等待门岗覆盖 walk/e2e 并提供 R17 红证 | ✅ |
| [2026-09-08-mcp-tool-refs-catalog-detection.md](2026-09-08-mcp-tool-refs-catalog-detection.md) | 工具引用按对象结构选择 Agent/MCP 目录；含 R17 红绿证据 | 📎 |
| [2026-09-07-generation-strategy-resolver.md](2026-09-07-generation-strategy-resolver.md) | **生成策略解析器**：生成前按真实模型档案裁决每一镜的时长/参数上限，给出「必须合并 / 必须拆条」建议并一键采纳，落画布前再过一道闸；纯函数引擎 + GUI 审阅面板 + 行内警示 + 内外同源的 `resolve` 能力契约。附录 G 记 2026-09-07 接手 PR #573 的返工（判断有两份答案那一族根因） | 🚧 |
| [2026-09-07-model-generation-core-path.md](2026-09-07-model-generation-core-path.md) | **生成主干道**：fake-ip（198.18/15）下「钱扣了、片取不回」的类根因修——出站判据收成唯一 owner + `check:outbound-policy` 棘轮、fake-ip 凭阳性证据放行（探不到就 fail-closed）、删 `LAB_ALLOW_LOCALHOST` 逃生口、错误说人话、已付费落 `recoverable` 走免费重拉不再二次扣费、`deepseek-v3.2-think` 实测下架 + LLM 进模型雷达；文末列了 6 条未做（提交侧未接入 / 退役自动探测 / 零额度夹具 / 轮询活性 / 洗白点盘点） | 🚧 |
| [2026-09-07-rules-round2-adversary-inventory.md](2026-09-07-rules-round2-adversary-inventory.md) | **规则第二轮：把「先查别人」做成机器强制**——反方 agent 机器强制进 R27 手册 §16 + `check:prior-art`、依赖能力清单自动生成 + 框架边界 advisory 启发式、钩子随 checkout 生效不再靠 install、根因流程三条（症状聚类 / `invariant_owner_layer` / R14.2 审计三条） | 🚧 |
| [2026-09-06-agent-architecture-master-plan.md](2026-09-06-agent-architecture-master-plan.md) | **Agent 架构总体方案**（配套评审 [`docs/audit/2026-09-06-agent-architecture-review.md`](../audit/2026-09-06-agent-architecture-review.md)）：「我们接了 pi 但没在用 pi」——有序 parts 通道、工具契约不再对模型说谎、pi 关掉的重试/思考/价格三样各给归属；P0–P3 分阶段、三条 R3 岔路（转录真相源 / 工具收敛度 / MCP 对等）、六角色评审与在途分支合流顺序；**⛔ 2026-09-07 被 [2026-09-07-agent-runtime-rebuild.md](2026-09-07-agent-runtime-rebuild.md) 取代（用户改判重做）** | ⛔ |
| [2026-09-05-gpt-discussion-consolidation.md](2026-09-05-gpt-discussion-consolidation.md) | GPT 讨论梳理：统一 Agent/画布/视频拆解表/Skill 聚合的现状对账、三项被推翻旧结论与待拍板入口 | 📋 |
| [2026-09-05-nomi-unified-agent-canvas-skill-collection.md](2026-09-05-nomi-unified-agent-canvas-skill-collection.md) | 统一 Agent、画布与 Skill 聚合区的需求入口、母表和总体方案索引 | 📋 |
| [2026-09-04-nomi-convergence-execution-plan.md](2026-09-04-nomi-convergence-execution-plan.md) | **Nomi 收敛总执行方案**：以 M0–M5 为主轴，统一 Agent/MCP/分镜表/画布/视频/TikHub/真实 Provider/持久化/重启/视觉和 PR 收敛门槛；current baseline `origin/main@8ff53610`，#471 UI 合同与 #474 Skill 修复已合入但主轴未毕业 | 🚧 |
| [2026-09-05-m0-m5-vertical-spine-status.md](2026-09-05-m0-m5-vertical-spine-status.md) | **M0–M5 真实垂直脊梁状态台账**：同一自然用户任务的红测、真实 Electron、Codex Host/MCP、持久化/重启、视觉、packaged 与合入证据边界 | 🚧 |
| [2026-09-05-m0-live-certification-audit.md](2026-09-05-m0-live-certification-audit.md) | M0 MCP live certification 审计：中转站文档/API key 接入边界与真实调用证据 | 🚧 |
| [2026-09-05-real-video-export-restart.md](2026-09-05-real-video-export-restart.md) | 真实视频生成→剪辑→预览→导出→关闭重启恢复旅程与证据门 | 🚧 |
| [2026-11-02-storyboard-only-what-works.md](2026-11-02-storyboard-only-what-works.md) | 分镜控件收敛：逐镜模型、整片画幅、选中只交给 Agent 或删除；设计卡、删旧方向和验收反例 | 🚧 |
| [2026-09-05-storyboard-two-state-generation-design.md](2026-09-05-storyboard-two-state-generation-design.md) | **分镜 v6 双状态生成设计**：编辑态能力槽、生成态结果卡、模型参考矩阵、自动引用、迁移与真实验收 | 📋 |
| [2026-09-05-storyboard-table-v6-design-contract.md](../design/2026-09-05-storyboard-table-v6-design-contract.md) | **分镜表 v6 设计合同**（方向 A，用户已拍板）：信息架构、行/锚状态表、参考列规则+六档案槽矩阵、旧版 15 条功能对账、token/选择器契约草案、不做项与验收清单；样张 `docs/design/mockups/2026-09-05-storyboard-table-v6/` | 📋 |
| [2026-09-06-storyboard-v6-feedback-rework.md](2026-09-06-storyboard-v6-feedback-rework.md) | 分镜表 v6 五条用户反馈返工：删展开与编辑字段、参数网格、参考堆、播放旅程、剧本来源设计 | 🚧 |
| [2026-09-07-storyboard-table-node.md](2026-09-07-storyboard-table-node.md) | **分镜表节点（画布上的表格表示版）**：一个 `shot_table` kind、两套列集、两个 owner（分镜来源读穿投影 `storyboardDesignsByDocumentId`，拆解来源节点自持事实列）；含现役右栏摩擦实核截图、九列 ↔ 引擎字段逐一映射（拆解侧零缺口 / 回写分镜侧六项无家）、「节拍/情绪」三档对比（推荐受控枚举列）、六 PR 切法与四条 R13 走查清单 | 📋 |
| [2026-09-05-gpt-discussion-consolidation.md](2026-09-05-gpt-discussion-consolidation.md) | GPT 讨论梳理：统一 Agent / 画布 / 视频拆解表 / Skill 站的现状对账与拍板记录 | 📋 |
| [2026-09-05-editing-panel-design-contract.md](../design/2026-09-05-editing-panel-design-contract.md) | **剪辑面设计合同**：布局 C′ + 时间轴补齐 11 条（用户 09-05 拍板），四路实施任务书依据 | ⏳ |
| [2026-09-04-main-convergence-follow-ups.md](2026-09-04-main-convergence-follow-ups.md) | Main 收敛后续明细；历史执行拆解，状态以总方案和 current-main 审计为准 | 📎 |
| [2026-09-05-agent-host-gate-removal.md](2026-09-05-agent-host-gate-removal.md) | **常驻 Agent 拆发布闸**：删掉默认关的 `agentHostPreference` 与设置页开关，Agent 对所有用户无条件常驻，未完成处改用 header Beta 徽标明说；根因是「用户用的产品」与「测试跑的产品」分叉的并行版 | 🚧 |
| [2026-09-05-agent-ui-a-composer.md](2026-09-05-agent-ui-a-composer.md) | Agent UI A 段：composer 五按钮调序、模式弹层收敛、运行呼吸光与分镜入口 | 🚧 |
| [2026-09-06-agent-panel-v4-lab.md](2026-09-06-agent-panel-v4-lab.md) | Agent 面板 v4 设计实验室阶段一：真实组件、44 个夹具状态、逐板截图对账，不接线 | ✅ |
| [2026-09-06-agent-panel-v4-wiring.md](2026-09-06-agent-panel-v4-wiring.md) | Agent 面板 v4 阶段二·接线：v4 每构件 ← 宿主字段映射表、8 条宿主缺字段、47 文件 4880 行删除清单、20+ 走查迁移面，含**待拍板 5 条** | 📋 |
| [2026-09-06-agent-panel-v4-real-use-fixes.md](2026-09-06-agent-panel-v4-real-use-fixes.md) | **Agent 面板 v4 打包版真实使用一批修复**（PR #558）：收据两栏落真实入参/真实回执、同名连调折行 + 失败原因说人话、工具参数容忍模型二次序列化的 JSON 文本（唯一 owner，删两份私有拷贝）、上下文窗口一手文档表、模型弹层每类一行、分镜「不吃参考的是模式」；含**三处过渡补丁**（阶段 2 工具契约重做时删）+ 与 #566 pi 一致性核对的工具层逐项对照 | ✅ |
| [2026-09-06-agent-tool-layer-root-fix.md](2026-09-06-agent-tool-layer-root-fix.md) | **Agent 工具层根修**：回合有序 parts 流（`turnSeq`）、可行动工具错误 + 边界容忍、工具契约收敛（合并同 schema 的 `nomi_canvas_plan`/`edit`、拆 9 分支 union、补描述/示例/枚举）、一次写对率评测；上游证据 `docs/audit/2026-09-06-agent-tool-layer-audit.md`（真机 `canvas.write` 18 次调用 0 次通过）；**⛔ 2026-09-07 被 [2026-09-07-agent-runtime-rebuild.md](2026-09-07-agent-runtime-rebuild.md) 取代（用户改判重做）** | ⛔ |
| [2026-09-07-agent-runtime-rebuild.md](2026-09-07-agent-runtime-rebuild.md) | **Agent 运行时重做方案**（用户 09-06 拍板「整体错了就重做」）：重做/保留七对七边界、以 pi lane 为运行时与转录真相源的九层目标架构、模型优先工具契约规范、切换同 commit 删旧与旧数据分档迁移、8 条验收门、6 阶段与在途分支处置、**3 条待拍板岔路**、两条重做期门岗草案 | 📋 |
| [2026-09-07-agent-rebuild-stage3-5-deep-plan.md](2026-09-07-agent-rebuild-stage3-5-deep-plan.md) | **Agent 重做 · 阶段 3/4/5 深度方案**：审批停在 `before_tool` 里等的状态机（三家参考实现逐层对照、插话/追问/下一轮与审批并存、崩溃恢复按 0.85.1 `resume()` 实核）、三份落盘迁移三档 + 待删 58 文件按行为域分组（3 个无承接点：排队暂停 / 撤销收据 / 任务卡）、影子比对六行判据、切换原子性裁决（原子 PR + 四个零行为前置 PR）、一个描述符两个 profile 的同源投影 + S12 schema 子集、目录活性探针与退役禁用、技能注入；Anthropic 文档逐条对照、五处返工风险各配零额度探针、harness A/B 更新判断（继续 A + 三条翻 B 触发）、**3 条待拍板岔路** | 📋 |
| [2026-09-05-editing-panel-t1.md](2026-09-05-editing-panel-t1.md) | T1 面板系统、属性面板、transport 与 layout capability | 🚧 |
| [2026-09-05-resident-composer-receipt-fix.md](2026-09-05-resident-composer-receipt-fix.md) | 常驻 Agent 收据旅程修复：删掉旅程对模式弹层审批入口的依赖，改用真实审批卡/拒绝/收据断言 | ✅ |
| [2026-09-05-proposal-transition-table.md](2026-09-05-proposal-transition-table.md) | **Agent Host proposal 转换表**：(来源域×目标域×状态×动作) 做成显式数据表，reducer 只查表，拒绝带格子坐标；`document→canvas` 是显式关闭格 | ✅ |
| [2026-09-04-workbench-skill-picker-fix.md](2026-09-04-workbench-skill-picker-fix.md) | Workbench Agent Skill 选择器共享可选性边界修复：恢复 storyboard planner 的真实菜单选择与 Host 请求链路 | ✅ |
| [2026-09-03-open-work-ledger.md](2026-09-03-open-work-ledger.md) | 全量开工账本历史快照；只用于追溯，不覆盖总方案的当前状态 | 📎 |
| [../architecture-review/2026-09-05-agent-mcp-architecture-review.md](../architecture-review/2026-09-05-agent-mcp-architecture-review.md) | **Agent 与 MCP 架构评审**：五个质疑（两张嘴 / 审批过度通用 / MCP 按内部机制命名 / 每轮失忆 / 接模型主路径顺序）逐条 file:line 证实或推翻，含 6 角色评审与 R3 决策对比表；docs-only 待拍板 | 📋 |

## 模型接入 / Onboarding（最大簇）

| 文件 | 一句话 | 状态 |
|---|---|---|
| [2026-09-22-vendor-connection-identity.md](2026-09-22-vendor-connection-identity.md) | **连接身份 = 域名 + 连接名**（issue #831）：中转站同一 Base URL 卖三个分组，加第二条连接会把第一条的名字和 Key 当场顶掉。身份派生收成唯一 owner `connectionVendorKey.ts`，「这是不是某个内置家」收进 `builtinVendorIdentity` + `check:builtin-vendor-literals` 棘轮；结构评审见 [`docs/audit/2026-09-22-model-integration-layer-structure.md`](../audit/2026-09-22-model-integration-layer-structure.md) | ✅ |
| [2026-09-11-comfyui-certification-wiring.md](2026-09-11-comfyui-certification-wiring.md) | **ComfyUI 接入主链阻断**：认证服务的三样运行时依赖被写成 optional、注册处零参构造，于是能力挂得上、真调用必炸且被 catch 洗成中性码 —— ComfyUI 实例永远停在「未启用」；接上依赖后又露出第二跳（上游任务编号被算了两遍，闸问的是没有的那一份）。修法：必填契约 + 装配收口 + 编号只有一个答案；本机真 ComfyUI 验收到真出图（[证据](2026-09-11-comfyui-cert-evidence/)）| 🚧 |
| [2026-09-11-ai-assisted-onboarding-entry.md](2026-09-11-ai-assisted-onboarding-entry.md) | **「用 AI 帮我接入」入口**：把「让你已经在用的 AI 助手替你接模型」这条路搬到模型设置页顶部，并补上缺的那半——任务提示词 + 标准 frontmatter 的 [`agent-skills/nomi-add-model/SKILL.md`](../../agent-skills/nomi-add-model/SKILL.md)；设计定稿 [2026-09-11-ai-assisted-onboarding-entry.md](../design/2026-09-11-ai-assisted-onboarding-entry.md)、先查别人 [prior-art.md](../research/2026-09-11-ai-assisted-onboarding-entry/prior-art.md) | ✅ |
| [2026-06-07-model-onboarding-final-plan.md](2026-06-07-model-onboarding-final-plan.md) | **模型接入最终方案**（R7 定稿，审计+设计+计划）— 本簇主文档 | ✅ |
| [2026-08-30-runway-seedance25-onboarding.md](2026-08-30-runway-seedance25-onboarding.md) | Runway Seedance 2.5 接入与分镜设置（源分支只含文档、未合并；配套指南带「未发布」横幅）| 📋 |
| [2026-08-15-model-integration-no-dead-end-master-plan.md](2026-08-15-model-integration-no-dead-end-master-plan.md) | 模型接入「不留死路」总纲：事实源 manifest + 能力契约 + 旅程矩阵 | 🚧 |
| [2026-09-03-self-hosted-relay-conformance-harness.md](2026-09-03-self-hosted-relay-conformance-harness.md) | **自建中转一致性台架**：CI 里起一个**严格的**假中转，驱动真实接入→认证→生成全链路。严格度锚定 2026-09-03 真机实测（用错端点/无图/图太小/multipart 无字节 四条拒绝规则），把「用户接入」这条唯一没有反馈回路的路径接上回路 | 📋 |
| [2026-09-06-vendor-preference-auto-fallback.md](2026-09-06-vendor-preference-auto-fallback.md) | S-01/S-02 供应商偏好与自动切换：能力槽下的模型身份候选链、有限回退、费用与收据闸门 | 📋 |
| [2026-09-02-docaudit-kie-apimart.md](2026-09-02-docaudit-kie-apimart.md) | KIE + APIMart 官方文档全量对账、映射合同覆盖与未封印模型验收 | ✅ |
| [2026-09-02-runway-model-identity-workflow.md](2026-09-02-runway-model-identity-workflow.md) | **一个模型一个档案主人**（PR #310 挂起的「单独立项裁决」）：删平台档案 runway-video，10 个 Runway 模型改挂真模型档案；补齐供应商特化三轴（参数/transport/模式可见性）；selectTaskMapping 停止借用别的模式的线缆 | ✅ |
| [2026-09-03-veo31-panel-crash.md](2026-09-03-veo31-panel-crash.md) | Runway Veo 3.1 节点生成面板 React #185 无限渲染循环：自动元数据写回边界与零额度 Electron 回归走查 | ✅ |
| [2026-09-03-mcp-integration-q8-seams.md](2026-09-03-mcp-integration-q8-seams.md) | Q8：MCP 接入面按「确定性归我们，情境性归模型」收敛为 5 个 T14 action，并补接入管理后端动词 | 🚧 |
| [2026-09-03-mcp-elicitation-e2e-reachability.md](2026-09-03-mcp-elicitation-e2e-reachability.md) | MCP elicitation-first e2e 接入 package script、Quality Gate 与 desktop RC，防止关键 started 断言成为无人执行的文档 | ✅ |
| [2026-09-03-mcp-remaining-holes.md](2026-09-03-mcp-remaining-holes.md) | #202 余账与群反馈非 UI 修洞班 | 🚧 |
| [2026-08-15-model-access-exhaustive-user-journeys.md](2026-08-15-model-access-exhaustive-user-journeys.md) | 模型接入全集用户旅途测试：能力面逐维度真实 UI 往返旅程矩阵 | 🚧 |
| [2026-08-28-conversational-model-integration-verification.md](2026-08-28-conversational-model-integration-verification.md) | 对话式模型接入与认证闭环：J0–J5 真实验收和发布记录 | 🚧 |
| [2026-08-30-unified-model-integration-certification.md](2026-08-30-unified-model-integration-certification.md) | 旗舰供应商、模型扩充与统一认证流程（官方合同→零费用仿真→认证账本） | 🚧 |
| [2026-08-31-provider-model-expansion-certification.md](../superpowers/plans/2026-08-31-provider-model-expansion-certification.md) | Superpowers 执行计划：旗舰模型合同、Runway/KIE/fal、生产 canary 与 PR 交付 | 🚧 |
| [2026-08-30-provider-model-expansion-and-runtime.md](2026-08-30-provider-model-expansion-and-runtime.md) | 旗舰供应商与统一运行时扩充的早期范围（已被统一认证计划取代） | ⛔ |
| [2026-08-30-issue-237-onboarding.md](2026-08-30-issue-237-onboarding.md) | Issue #237：OpenAI-compatible 图片请求根因修复、匿名上传分诊与英文接入入口 | 🚧 |
| [2026-08-31-asset-upload-routing.md](2026-08-31-asset-upload-routing.md) | 本地图片/视频/音频统一上传路由、供应商上传 API 与可选 R2 relay | 🚧 |
| [2026-09-01-provider-proxy-and-onboarding-hardening.md](2026-09-01-provider-proxy-and-onboarding-hardening.md) | #258 拆项①③：per-connection provider proxy（全局默认+单点覆盖，私网 bypass+凭据脱敏）+ onboarding 加固（抽 useOnboardingConnectionTest、CodexLocalImageCard 静默失败修复） | 🚧 |
| [2026-09-02-docaudit-b.md](2026-09-02-docaudit-b.md) | DOCAUDIT-B：fal/Runway/MiniMax/ElevenLabs 等非 KIE/APIMart 官方合同、零成本模式干跑与付费封印 | 🚧 |
| [2026-09-01-credential-config-at-rest-encryption.md](2026-09-01-credential-config-at-rest-encryption.md) | 可携带凭据的连接配置（proxyUrl 的 user:pass、extraHeaders 的 Authorization）升到与 API key 同级的 safeStorage 加密落盘层 + 字段分级守卫（P2 类级修） | 🚧 |
| [2026-08-31-agent-material-channels-and-local-endpoints.md](2026-08-31-agent-material-channels-and-local-endpoints.md) | A+B 计划：素材获取三通道分工 + 本地文本模型通用端点（P0 本地模型卡已随 #281 落地；#223 前提已被 M 线取代，见文首现状标注） | 📋 |
| [2026-09-01-pr258-derived-directions-eval.md](2026-09-01-pr258-derived-directions-eval.md) | #258 拆项评估定稿：①provider proxy 🟢（已随 #282 落地）②即梦 CLI 模型面 🟡（后被 v1.4.17 对齐 #291 取代其结论）③onboarding 加固 🟢（已随 #282 落地） | 📎 |
| [2026-09-01-pr271-feedback-share-center-eval.md](2026-09-01-pr271-feedback-share-center-eval.md) | #271 反馈分享中心拆项评估：三方向全 🟢、外发面克制可辩护；按四步收口后已合入（provider 泄露路径证实并修复） | 📎 |
| [2026-09-01-video-deconstruction-v1.md](2026-09-01-video-deconstruction-v1.md) | 拆解视频 v1 面板方案：一条参考视频→结构化分镜表→勾选镜头逐个落画布+自动编组→用这套结构起稿；含与 Agent 面板的右槽共存契约（③合流终局+过渡期互斥 R-C-1~7） | 🚧 |
| [2026-09-06-video-deconstruction-table-node.md](2026-09-06-video-deconstruction-table-node.md) | **视频拆解表节点重做实施计划**：D-2=A，表是画布节点；行内关键帧、选行生成、Agent 投影、ProductionRun 接口与旧右槽/铺图同 commit 删除 | ⏳ |
| [2026-09-02-canvas-media-derived-persistence-performance.md](2026-09-02-canvas-media-derived-persistence-performance.md) | 画布媒体派生尺寸回填性能回归修复：隔离运行时测量，避免视口揭示触发项目持久化 | ✅ |
| [2026-09-01-tikhub-connector-v1.md](2026-09-01-tikhub-connector-v1.md) | TikHub 数据 connector v1：分享链接→无水印直链→喂现有拆解引擎（native-api / BYO-key / effect=spend / AssetSourceEvidence） | 🚧 |
| [2026-09-02-director-console-v2.md](2026-09-02-director-console-v2.md) | 导演台 V2：完整的 3D 导演台独立节点 `director`（视口 / 片段时间轴 / 机位与录制运镜 / 角色骨骼 IK / 泼溅与全景 / 出片 / AI 搭场景 / 手机虚拟相机 / 偏好与帮助）；§7 分期表记 S0–S9 每期落地与走查证据 | 🚧 |
| [2026-09-03-director-cutover-gate.md](2026-09-03-director-cutover-gate.md) | 导演台 V2 切换门：切 V1 还是再养一期的取舍、切换前必补的 G1–G5（scene3d 数据迁移 / agent 工具重定向 / 真机走查 / V1 独有能力盘点 / 上架）、同一 PR 的删旧步骤；待用户拍板 | 🚧 |
| 2026-09-03 | [导演台外壳对齐参考产品](2026-09-03-director-chrome-parity.md) | 顶栏 / 左栏 / 底栏 / 时间轴 / 机位 HUD / 骨骼页与参考产品逐区对账并改齐 | 已实现（工作区未提交） |
| [2026-09-07-director-functional-interaction-audit.md](2026-09-07-director-functional-interaction-audit.md) | 导演台全区域复核与根因修复，保存冷重开、实际输出和交互闭环已验证 | ✅ 本地验收，未提交 |
| [2026-09-07-director-mobile-monitor.md](2026-09-07-director-mobile-monitor.md) | 无线监视画面、录制回执、断线清理与服务生命周期 | ✅ 本地验收，未提交 |
| [2026-09-07-director-spark-retirement.md](2026-09-07-director-spark-retirement.md) | Spark 卸载排空异步排序后释放资源，保留真实依赖红绿回归 | ✅ 本地验收，未提交 |
| [2026-09-07-director-pip-lifecycle.md](2026-09-07-director-pip-lifecycle.md) | PiP 冷挂载及显隐测量生命周期，实际窗口像素红绿验收 | ✅ 本地验收，未提交 |
| [2026-06-07-apimart-curated-onboarding.md](2026-06-07-apimart-curated-onboarding.md) | 策展两家(kie+apimart)一键接入；战略从「通用接入」转向 | ✅ |
| [2026-06-06-universal-model-onboarding.md](2026-06-06-universal-model-onboarding.md) | 「描述符+通用解释器接长尾」研究稿 | ⛔ |
| [2026-05-30-onboarding-schema-first-extraction.md](2026-05-30-onboarding-schema-first-extraction.md) | 参数抽取从 curl-only 升级为 schema-first | ⛔ |
| [2026-06-06-wire-protocol-onboarding-fix.md](2026-06-06-wire-protocol-onboarding-fix.md) | 接入格式全链路统一，根治「第3协议被 IPC 吞掉」 | 📋 |
| [2026-06-07-onboarding-panel-redesign.md](2026-06-07-onboarding-panel-redesign.md) | 接入面板重设计（折叠摘要卡） | 🚧 |
| [2026-06-07-p0-kie-video-execution.md](2026-06-07-p0-kie-video-execution.md) | P0：kie 主路做到极致（含视频） | ⛔ |
| [2026-06-07-p1-async-task-foundation.md](2026-06-07-p1-async-task-foundation.md) | P1：异步任务底座（存盘+后台轮询+重启续跑） | ⛔ |
| [2026-06-08-vendor-switch-archetype-migration.md](2026-06-08-vendor-switch-archetype-migration.md) | 断开供应商后老节点自动迁移到同款模型 | 📋 |
| [onboarding-baseurl-entry.md](onboarding-baseurl-entry.md) | 手填供应商为主、读文档为辅 | 🚧 |
| [onboarding-form-restructure.md](onboarding-form-restructure.md) | 加模型弹窗减负 + 适配式入口重组 | ⛔ |
| [onboarding-form-design-polish.md](onboarding-form-design-polish.md) | 加模型表单设计打磨（对照设计系统） | ⛔ |
| [onboarding-form-simplify.md](onboarding-form-simplify.md) | 表单优化（降噪+自动拉模型+预设） | ⛔ |
| [v0.8-model-onboarding-redesign.md](v0.8-model-onboarding-redesign.md) | v0.8 接入重做（Lab-First + Agent + 强约束） | 📎 |
| [v0.8-onboarding-design-principles.md](v0.8-onboarding-design-principles.md) | v0.8 Onboarding Agent 设计原则 | 📎 |

## 模型档案 / Archetype

| 文件 | 一句话 | 状态 |
|---|---|---|
| [2026-06-05-model-archetype-seedance-happyhorse.md](2026-06-05-model-archetype-seedance-happyhorse.md) | 模型档案层+模式原语，接入 Seedance/HappyHorse | ⛔ |
| [2026-06-06-image-archetypes.md](2026-06-06-image-archetypes.md) | 把图像模型接入「模型档案」体系 | ⛔ |

## 生成画布 / 节点系统

| 文件 | 一句话 | 状态 |
|---|---|---|
| [2026-09-22-deconstruction-node-terminal-state.md](2026-09-22-deconstruction-node-terminal-state.md) | **拆解中断后分镜表节点不再永远停在「进行中」**（T-ED-06 发版前阻断）：拆到一半关 app 再打开，节点永久停在「本地找切点 / 0 镜」——根因不是没人收敛，是快照那趟收敛完又被事件尾巴重放原样盖回去。终态判定收成唯一 owner `deconstructionLifecycle`（在飞登记与渲染进程同寿命），两条读路径共用同一个收敛且**重放之后再问一次**；状态词表加 `interrupted` / `cancelled`，新增取消入口。真机冷重启走查 `tests/ux/deconstruction-interrupted-recovery.walk.mjs`（零成本） | 🚧 |
| [2026-09-22-shot-cut-truncation.md](2026-09-22-shot-cut-truncation.md) | **切点超上限不再按时间砍掉后半条片子**：120 刀上限原先按时间 `slice(0,120)`，6 分钟快剪片只拆出前 15% 却看不出来；改成按分数抬阈值压（全片覆盖 14.6% → 96.4%）+ ≤2 帧去重，联系表改按整数 pts 点名选帧、行数收成单一 owner。类根因「给全了没有」提升为 shared 层必填 `ShotCutCoverage`；实测证据 [`docs/evidence/2026-09-22-shot-cut-truncation/`](../evidence/2026-09-22-shot-cut-truncation/README.md)。§9 分镜表节点提示待拍板 | 🚧 |
| [2026-09-11-canvas-migration-audit.md](2026-09-11-canvas-migration-audit.md) | **React Flow 迁移逐项等价审计**（OLD `8f9365aeb` vs main）：46 项交互逐条对照，列出 6 项无人拍板的改动与 6 项丢失；③ 表按用户影响排序，是各条回填轨的裁决依据 | 📎 |
| [2026-09-08-canvas-undo-barrier-sweep.md](2026-09-08-canvas-undo-barrier-sweep.md) | 独立边模式、断线、节点锁手势的撤销边界与同族扫描 | 📎 |
| [2026-09-06-agent-artifact-node.md](2026-09-06-agent-artifact-node.md) | **AI 手艺产物节点（agent-artifact）**：承载 SVG / 动态 HTML / 表格 / Markdown / 3D 摆位等不调模型的产物；meta.artifact 不扩 result 闭集、HTML 沙箱 allow-scripts、动作复用 FloatingToolbarShell；v1 已落地（Agent 交付落盘/渲染/下载/复制/SVG 固化为参考图），3D 视口截图与手艺选择决策树 = 下一刀 | 🚧 |
| [2026-09-06-depth-video-canvas-node.md](2026-09-06-depth-video-canvas-node.md) | **本机跑深度视频当动作参考**（Depth Anything V2 Small，WebGPU 渲染层推理、ffmpeg 抽帧合成、权重按需下载校验）；2026-09-07 用户两次拍板后收成「选中视频 → 浮条『提取深度』→ 点了直接跑 → 旁边长出一张带出身的普通视频卡」，无面板无参数，骨架链已随 mode 一起删 | ✅ |
| [2026-09-06-canvas-frame-tool.md](2026-09-06-canvas-frame-tool.md) | **框工具（Frame）第一档**：现役 Group 进化成 Frame——`frameBounds` 从没人读变成真相之一（框只长不缩）、左下工具簇加「框」钮 + F 画框、拖进=入组拖出=退组（拖动中就给计数预览）、头部带说明与 ⋯ 菜单（生成整框 / 整框进时间轴 / 折叠 / 解散）；旧组按包围盒回填一次 | 🚧 |
| [2026-09-06-ui-shell-version-dialog-node-empty.md](2026-09-06-ui-shell-version-dialog-node-empty.md) | P-01 新版本弹窗与 C-01 生成画布节点共享空态（设计实验室先行） | ✅ |
| [2026-09-05-canvas-walkthrough-stage-width.md](2026-09-05-canvas-walkthrough-stage-width.md) | 常驻 Agent 面板压窄画布后：自动让位改走自家调度器并合成目标、懒加载节点就地 Suspense、NaN 视口拒收（#488 走查挖出的新卡被面板遮住 + 画布随机整片空白）；走查层由同分支 `_canvasHit.mjs` 收口 | ✅ |
| [2026-09-03-narrowed-mode-guidance-dismiss.md](2026-09-03-narrowed-mode-guidance-dismiss.md) | 收窄模式指路提示的节点级关闭与项目持久化 | 🚧 |
| [2026-08-13-video-deconstruction-storyboard-table.md](2026-08-13-video-deconstruction-storyboard-table.md) | **视频拆解→分镜表→复刻生成**（表格=节点组的视图，非新数据模型；含 gemini/whisper 实测契约） | 📋 |
| [2026-08-09-canvas-ux-feedback-round.md](2026-08-09-canvas-ux-feedback-round.md) | 画布体验反馈第 1 轮迭代（Windows 顶栏/视频工具栏并排等，样张阶段） | |
| [2026-08-26-hyperframes-canvas-motion-node.md](2026-08-26-hyperframes-canvas-motion-node.md) | HyperFrames 画布节点集成研究（动效/字幕节点抽象，研究稿） | |
| [2026-06-06-composable-node-execution-plan.md](2026-06-06-composable-node-execution-plan.md) | **生成节点→「档案声明+通用原语组装」执行计划**（C0–C4 已落地） | ✅ |
| [2026-06-06-composable-node-roadmap.md](2026-06-06-composable-node-roadmap.md) | 同上的路线图+现状盘点(带 file:line) | ✅ |
| [2026-06-06-HANDOFF.md](2026-06-06-HANDOFF.md) | 生成节点「通用化」项目交接 | 📎 |
| [2026-06-06-P0-P1-execution-log.md](2026-06-06-P0-P1-execution-log.md) | 通用素材系统 P0+P1 执行日志 | 📎 |
| [2026-06-06-reference-at-and-sources.md](2026-06-06-reference-at-and-sources.md) | 通用「素材引用」系统（非 Seedance 专用） | ⛔ |
| [2026-08-27-react-flow-canvas-complete-migration.md](2026-08-27-react-flow-canvas-complete-migration.md) | **生成画布迁至 React Flow 单内核**（R21）：删旧 renderer、无并行版/无 fallback；配套不变量测试 | ✅ |
| [2026-08-27-canvas-card-stack.md](2026-08-27-canvas-card-stack.md) | **画布结果卡组与编组交互**：多版本堆叠、复制变体、收起/展开编组与关系线 | ✅ |
| [2026-08-28-pr216-real-canvas-merge-gate.md](2026-08-28-pr216-real-canvas-merge-gate.md) | **PR 216 合入闸**：生产入口几何修复 + 真实 Electron 画布分层验收 + CI 证据 | 🚧 |
| [2026-08-08-canvas-drag-pan-and-quiet-render.md](2026-08-08-canvas-drag-pan-and-quiet-render.md) | **画布手势现行契约**：拖=平移 / Shift=框选 / 滚轮锚光标；平移零重绘、边标签按选中显示、拖节点收浮层（推翻 08-07 selection-first）| ✅ |
| [2026-08-09-prompt-paste-node-duplication.md](2026-08-09-prompt-paste-node-duplication.md) | 外部提示词粘贴进编辑器时不再误触画布节点粘贴兜底 | ✅ |
| [2026-08-31-canvas-paste-routing-root-cause.md](2026-08-31-canvas-paste-routing-root-cause.md) | 画布复制节点后粘贴优先恢复内部节点；仅系统剪贴板明确带外部媒体时才走网页媒体下载（根因修复） | ✅ |
| [2026-09-01-canvas-drag-perf-eval-v2.md](2026-09-01-canvas-drag-perf-eval-v2.md) | **画布拖动性能 eval v2 + 修复路线**（B 案已拍板）：三腿基线 prod/dev/throttle、画布外重渲染探针、拖/平移比值指纹；S3 订阅细粒度化 → S4 拖动几何下放 RF 内核 | 🚧 |
| [2026-09-03-model-change-undo.md](2026-09-03-model-change-undo.md) | 模型切换后 Cmd/Ctrl+Z 的编辑器焦点归属与画布撤销根因修复 | ✅ |
| [2026-09-02-canvas-projection-sync-regression.md](2026-09-02-canvas-projection-sync-regression.md) | S4 回归修复：保留非受控 React Flow 内核并补齐 mount 后业务节点投影的单向同步 | 🚧 |
| [2026-08-09-windows-drag-floating-surfaces.md](2026-08-09-windows-drag-floating-surfaces.md) | Windows 顶部浮层避开自绘窗口栏与功能顶栏拖拽区 | ✅ |
| [2026-08-09-batch-dock-terminal-dismiss.md](2026-08-09-batch-dock-terminal-dismiss.md) | 批量生成全部完成后隐藏“生成全部 0 个”底栏 | ✅ |
| [2026-08-13-batch-dock-timeline-occlusion.md](2026-08-13-batch-dock-timeline-occlusion.md) | 批量生成底栏避让时间轴把手并支持按当前批次隐藏 | ✅ |
| [2026-08-09-canvas-performance-benchmark.md](2026-08-09-canvas-performance-benchmark.md) | **画布性能基准**：大量图片/视频 + 高频微操作，统一采样交互、渲染、媒体和内存指标 | ✅ |
| [2026-08-07-generation-canvas-gesture-semantics.md](2026-08-07-generation-canvas-gesture-semantics.md) | selection-first 手势 + 操作帮助面板（手势那半已被 08-08 推翻，帮助面板/纯模型仲裁保留）| ⛔ |
| [2026-06-06-drop-and-wire-execution.md](2026-06-06-drop-and-wire-execution.md) | 拖入/连线→参考（drop-and-wire） | 🧊 |
| [2026-07-04-scene3d-reference-pack.md](2026-07-04-scene3d-reference-pack.md) | Scene3D 导演参考包：白膜置景/运镜首尾帧/录 take → 目标视频参考槽 | ⛔ |
| [2026-05-31-asset-node-and-canvas-perf.md](2026-05-31-asset-node-and-canvas-perf.md) | 素材节点(≠生成节点) + A1.5 组件抽取 | ✅ |
| [2026-05-31-canvas-image-resize-crop.md](2026-05-31-canvas-image-resize-crop.md) | 画布图片等比缩放+裁剪（Figma 式） | 📋 |
| [2026-05-31-three-canvas-bugs.md](2026-05-31-three-canvas-bugs.md) | 修三个生成画布 bug | ⛔ |
| [c5-text-node.md](c5-text-node.md) | C5 文本节点→文档编辑器 | ⛔ |
| [v0.8-card-cleanup-execution.md](v0.8-card-cleanup-execution.md) | v0.8 节点卡片瘦身 | 📎 |
| [file-preview.md](file-preview.md) | 本地文件预览（画布旁点开就看） | 🚧 |

## Agent / Harness / 助手

- [2026-09-08-lane-tool-parallelism-and-approval-default.md](2026-09-08-lane-tool-parallelism-and-approval-default.md) — 读并行、lane 写 FIFO 与审批默认 project+confirm；真实撤销清单、pi 预检顺序、验收门及未发布 issue 草稿（方案）。

| 文件 | 一句话 | 状态 |
|---|---|---|
| [2026-10-02-acp-agent-host.md](2026-10-02-acp-agent-host.md) | **右侧面板做开放宿主**：内置 pi 不动，用户自己的 Codex / Gemini / Claude Agent 经 ACP 接入；session/new 交出 Nomi 的 MCP，外部 Agent 的生成先建节点 + 连线、出付费卡即返回；七片切片与待核实清单 | ⏳ |
| [2026-09-04-mcp-semantic-operation-matrix.md](2026-09-04-mcp-semantic-operation-matrix.md) | MCP 语义操作矩阵：document/canvas 真实生产链路 H/B/E/T/N、scoped V8 收据与 timeline/media/export blocked evidence | ✅ |
| [2026-09-05-resident-composer-receipt-fix.md](2026-09-05-resident-composer-receipt-fix.md) | main 红修复：Resident composer 收据旅程改走真实审批流（PR #507） | ✅ |
| [agent-compaction-runtime-projection.md](agent-compaction-runtime-projection.md) | Agent compaction runtime 元数据的 Host 状态、持久化、恢复与 renderer 投影契约 | 🚧 |
| [2026-09-04-agent-usage-ledger-rebaseline-followup.md](2026-09-04-agent-usage-ledger-rebaseline-followup.md) | #452 rebaseline follow-up：Host usage persistence/projection 与生成 approval receipt 的 projectRevision C9 防漂移 | ✅ |
| [2026-09-02-mcp-testnet-l1-handshake.md](2026-09-02-mcp-testnet-l1-handshake.md) | MCP 测试网第 1 片：真实 stdio L1 握手六条回归、tools/list payload 棘轮与 listChanged A1 | 🚧 |
| [2026-09-05-mcp-tool-refs-blindspot.md](2026-09-05-mcp-tool-refs-blindspot.md) | `check:mcp-tool-refs` 扩展调用形态与 docs 可执行示例扫描，清理无 runner 的退役生成走查 | ✅ |
| [2026-09-02-mcp-l2-journeys.md](2026-09-02-mcp-l2-journeys.md) | MCP 测试网第 2 片：C7-C12 真实语义生成、断连回收、产物审片与导出对账 | ✅ |
| [2026-08-25-p4-anchor-checkpoint-approval-card.md](2026-08-25-p4-anchor-checkpoint-approval-card.md) | P4 锚定妆照检查点的渲染层审批卡（#155 §8.5 两条腿之二；样张已拍板、方案未入库）| 📋 |
| [2026-09-01-agent-m0-baseline-freeze.md](2026-09-01-agent-m0-baseline-freeze.md) | M0 基线冻结：owner map、50 项工具映射、旧路径、schema-v3 草案、红灯与 PR 切片 | ⏳ |
| [2026-09-03-m1-contract-coverage-gap-remediation.md](2026-09-03-m1-contract-coverage-gap-remediation.md) | M1 转发壳删除后暴露的 rc-01/02/05/06 覆盖缺口：逐条核实的真实覆盖表、4 条缺失不变量（含 rc-05 脱敏安全项、rc-06 `execution_settled` 代码中不存在）与返还顺序 | ⏳ |
| [2026-09-02-m2-generation-semantic-slice-1.md](2026-09-02-m2-generation-semantic-slice-1.md) | M2 第一片：generation plan/status 语义模型面与 Host-only 闸门排除 | 🚧 |
| [2026-09-03-agent-ui-p0-exception-states-impl.md](2026-09-03-agent-ui-p0-exception-states-impl.md) | Agent 界面 P0 异常态：折叠、错误、加载和空状态在 v3.1 常驻壳内的实现与验收 | ✅ |
| [2026-09-04-agent-ui-computable-conformance.md](2026-09-04-agent-ui-computable-conformance.md) | #315/#438 Agent UI 设计到运行时的可计算合同：source metadata、真实 Electron DOM/computed-style 测量、mismatch report 与三项偏差修复 | 🚧 |
| [2026-09-02-m2-editing-semantic-slices.md](2026-09-02-m2-editing-semantic-slices.md) | M2 第二片：timeline/media/export 语义面、MCP 可达性与 Host 审批 | 🚧 |
| [2026-09-02-m2-canvas-vertical-slice-3.md](2026-09-02-m2-canvas-vertical-slice-3.md) | M2 第三片：canvas + document 语义 MCP 面、租约边界与 ProductionRun 退役收口 | 🚧 |
| [2026-09-01-m1-round2-host-runtime.md](2026-09-01-m1-round2-host-runtime.md) | M1 round-2：Host/runtime 切片移植计划（Project Agent 执行协调器 + 常驻壳 transport） | ⏳ |
| [2026-09-01-m1-final-assembly-closure.md](2026-09-01-m1-final-assembly-closure.md) | M1 终装收口：ProductionRun legacy 保留、RL2 投影修复、Pi 岛边界、lint 与全量 gates | ✅ |
| [2026-08-29-agpl-only-no-cla.md](2026-08-29-agpl-only-no-cla.md) | **只发布 AGPL-3.0-only，不要求 CLA**：统一贡献、分发和 AGPL 合规服务边界 | ✅ |
| [2026-08-29-cla-signature-ledger.md](2026-08-29-cla-signature-ledger.md) | CLA 签名账本与受保护主分支解耦（历史方案，已废弃） | ⛔ |
| [2026-08-29-creation-selection-persistence.md](2026-08-29-creation-selection-persistence.md) | 创作区失焦后保留待替换文本的视觉选区 | ✅ |
| [2026-08-29-creative-capability-catalog-and-prompt-system.md](2026-08-29-creative-capability-catalog-and-prompt-system.md) | 浏览器、素材、Prompt、Skill 与 Pi 生态的统一创作能力目录方案 | 📎 |
| [2026-08-29-capability-system-mockup-and-baseline.md](2026-08-29-capability-system-mockup-and-baseline.md) | 能力目录、Agent 预检、素材权利交互样张与 J1-J10 基线 | 📎 |
| [2026-08-28-reference-media-mentions.md](2026-08-28-reference-media-mentions.md) | 图片/视频/音频 @ 引用统一：候选、真实参考槽、编辑器与发送投影 | ✅ |
| [2026-08-27-root-cause-remediation-and-media-boundary-fixes.md](2026-08-27-root-cause-remediation-and-media-boundary-fixes.md) | Comfy/custom-call 媒体契约根因修复 + 可执行根因合同门禁 | ✅ |
| [2026-08-27-single-source-semantics-gate.md](2026-08-27-single-source-semantics-gate.md) | ProjectAgent 统一前置：AST 语义词表门岗 + R14.1 单一 owner 审计 | ✅ |
| [2026-06-09-agent-harness-architecture.md](2026-06-09-agent-harness-architecture.md) | **Agent Harness 架构定义与演进** — 本簇主文档 | 📋 |
| [2026-06-21-self-improving-harness-loop.md](2026-06-21-self-improving-harness-loop.md) | **自我改进 harness 闭环**：AI 扮用户跑测试→量化诊断→修→重跑；架构铁律=查agent≠修agent(治自偏)；指标分三层(客观脊梁/半客观校准/主观人锚)；扩现有评测体系；不训模型/不碰GPU | 📋 |
| [2026-06-10-nomi-harness-requirements.md](2026-06-10-nomi-harness-requirements.md) | Harness 需求真相源 | 📋 |
| [2026-06-10-nomi-harness-framework-research.md](2026-06-10-nomi-harness-framework-research.md) | Harness 框架选型调研（三路并行 agent） | 📋 |
| [2026-06-10-nomi-harness-teardown-reference-pool.md](2026-06-10-nomi-harness-teardown-reference-pool.md) | Harness 拆解+参考池定稿 | 📋 |
| [2026-06-07-agent-harness-hardening-plan.md](2026-06-07-agent-harness-hardening-plan.md) | Agent Harness 硬化（Tier 1+2） | 🚧 |
| [agent-foundation.md](agent-foundation.md) | Agent 底座能力规格（Foundation Spec） | 📋 |
| [2026-06-01-agent-system-review.md](2026-06-01-agent-system-review.md) | Agent 系统梳理 + 4 个问题处理 | 📎 |
| [2026-06-06-unified-agent-merge.md](2026-06-06-unified-agent-merge.md) | 合并创作 agent 与画布 agent（草案） | 📋 |
| [agent-merge-architecture.md](agent-merge-architecture.md) | 两个 Agent 合并：修幻影工具+架构对齐（历史架构，已由 pi SDK 运行时取代） | ⛔ |
| [2026-06-07-assistant-consolidation-plan.md](2026-06-07-assistant-consolidation-plan.md) | 助手面板收敛（双面板→单上下文助手） | ⛔ |
| [2026-06-07-assistant-mockup-implementation.md](2026-06-07-assistant-mockup-implementation.md) | 助手面板对齐样张（R8 实现规范） | ⛔ |
| [2026-06-09-创作AI附件与对话体验.md](2026-06-09-创作AI附件与对话体验.md) | 创作 AI 助手：多格式附件+对话升级 | 📋 |
| [2026-08-27-skills-knowledge-distribution.md](2026-08-27-skills-knowledge-distribution.md) | **Skills 知识分发**：导入对齐 Agent Skills 标准（Phase 0 已交付）+ 渐进披露从「只给外部」接给内嵌 agent；实测每轮固定开销 ≈9,000 tokens 且不参与预算 | 🚧 |
| [2026-09-07-skill-format-convergence.md](2026-09-07-skill-format-convergence.md) | **技能格式收敛**：删掉 `skill.json`，frontmatter 成为唯一 owner（pi / Claude Code / Codex 早已收敛成一份，Nomi 是唯一多一份文件的人）；逐字段对照与死字段清理、用户目录一次性迁移、`check:skills-format` 门岗让 pi 自己的加载器给我们判分 | 🚧 |
| [2026-09-07-builtin-skill-library.md](2026-09-07-builtin-skill-library.md) | **内置技能库扩充**：调研 `shuohao-skills`/`drama-skills` 等短剧全链路 skill 仓库，发现它们的核心卖点（脚本强查质量门）在 Nomi 无 Bash 工具的 Agent 里跑不了；改为只摘方法论（MiniMax H3 提示词写法是真空白、其余多为经验数字补丁），推荐 1 新建+4 增强共 5 项，触发机制四栏对照（官方/shuohao/我们/偏差理由） | 📋 |
| [2026-09-07-skill-catalog-registry.md](2026-09-07-skill-catalog-registry.md) | **创作资产 Registry 立项**：skill/effect-pack/lora 三类 + 统一外层分型接入 + 内置策展区/开放目录两区治理；收录格式 v0（对外只认 SKILL.md）+ 校验器对齐 agentskills.io + 采集管线（github+huggingface source，57 skill 种子已核验）+ 网页聚合站 v1；HF LoRA 扫描已定收录策略。调研在 `docs/research/2026-09-07-skill-ecosystem-catalog/` | 📋 |
| [2026-08-27-unified-tool-surface.md](2026-08-27-unified-tool-surface.md) | **内外工具面统一**：对外 22 个 `nomi_*` vs 内嵌 17 个，6 处同事两名、确认面两套——违反 master plan「不造第二套」北极星；三方案待拍板 | 📋 |
| [2026-08-30-agent-canvas-interaction-expansion.md](2026-08-30-agent-canvas-interaction-expansion.md) | #194 补全画布引用、多媒体、双轴模式与结果回画布（方案与样张完成，待生产实现） | ✅ |
| [2026-09-06-opt-in-frequency-telemetry.md](2026-09-06-opt-in-frequency-telemetry.md) | T-01/T-02 opt-in 频率遥测：默认关闭、事件白名单、本地可见可删，与 autoUpdater 解耦 | 📋 |
| [2026-09-06-mcp-key-window-front-and-host-config-toast.md](2026-09-06-mcp-key-window-front-and-host-config-toast.md) | MCP 凭据请求自动前台打开模型接入页，宿主配置修复后提示重启 | ✅ |

## 时间轴 / 预览 / 导出

| 文件 | 一句话 | 状态 |
|---|---|---|
| [2026-05-24-production-video-export-execution-plan.md](2026-05-24-production-video-export-execution-plan.md) | 成片视频导出实施计划 | ⛔ |
| [2026-06-03-timeline-interaction-rework.md](2026-06-03-timeline-interaction-rework.md) | 时间轴交互层重做 | 📋 |
| [2026-06-04-timeline-wysiwyg-and-export.md](2026-06-04-timeline-wysiwyg-and-export.md) | P2 预览=成片(WYSIWYG) + P3 导出能力 | 📋 |
| [2026-06-21-blender-3d-render-lane.md](2026-06-21-blender-3d-render-lane.md) | **Blender 3D 渲染 lane**：AI 生资产→headless Blender 渲简单镜头→进时间轴，补「跨镜一致+真相机控制」；范围狠砍(不碰绑骨/动画/GUI/捆绑) | 📋 |
| [2026-08-28-editing-engine-review.md](2026-08-28-editing-engine-review.md) | Editing engine build-vs-buy review and open-source research | 🚧 |
| [2026-08-28-editing-engine-uplift.md](2026-08-28-editing-engine-uplift.md) | P0 timeline kernel and Agent editing control plane | 🚧 |
| [2026-08-28-timeline-visual-feedback.md](2026-08-28-timeline-visual-feedback.md) | Timeline source-window and transition support feedback | 🚧 |
| [2026-09-05-timeline-placement-strategy.md](2026-09-05-timeline-placement-strategy.md) | 时间轴 P0 落位、默认 fit、轨道滚动与字幕不重叠 | 🚧 |
| [2026-09-15-generation-layout-timeline-spans-bottom.md](2026-09-15-generation-layout-timeline-spans-bottom.md) | **生成面外壳修回旧设计**（T-RL-06 + T-ED-01）：时间轴回 `col-span-full` 横贯底部、AI 面板被顶上去右下角不空；收起钮移出滚动区带文案、默认高度由「两条主轨」派生；结构测试 + 四态走查锁住容器关系 | 🚧 |

## 项目库 / 素材库 / Workspace / 左面板

| 文件 | 一句话 | 状态 |
|---|---|---|
| [2026-09-03-creative-resource-chain-epic.md](2026-09-03-creative-resource-chain-epic.md) | **创作资源链 Epic 切片**：来源记录、Agent 浏览器工具、智能库视图、统一扩展合同四个 P0 切片（待拍板） | 📋 |
| [2026-08-31-library-discovery-slice.md](2026-08-31-library-discovery-slice.md) | **非 Agent 资源库发现优化**：四库各自有家，共用搜索/确定性分类与素材真实媒体路径 | 🚧 |
| [2026-09-02-cross-device-sync-execution.md](2026-09-02-cross-device-sync-execution.md) | **跨设备继续创作执行方案**：设置归位、外部同步客户端边界、项目打开前就绪检查与真实任务验收 | 🚧 |
| [2026-09-04-cross-device-min-energy-redesign.md](2026-09-04-cross-device-min-energy-redesign.md) | **跨设备继续编辑最低能量轨迹**：设置归位、三步同步说明与双机真实验收边界 | 🚧 |
| [2026-05-31-workspace-folder-projects-implementation-plan.md](2026-05-31-workspace-folder-projects-implementation-plan.md) | 任意文件夹 Workspace 项目实施 | ⛔ |
| [2026-05-31-merge-workspace-feature.md](2026-05-31-merge-workspace-feature.md) | 把 workspace 文件管理合并进 main | ⛔ |
| [2026-05-31-left-panel-material-redesign.md](2026-05-31-left-panel-material-redesign.md) | 左面板重做：分类/素材双 Tab | 📋 |
| [2026-05-31-library-search-cost-fixes.md](2026-05-31-library-search-cost-fixes.md) | 30秒体验/假搜索/花费徽章 三处修复 | ⛔ |
| [2026-08-30-library-discovery-optimization.md](2026-08-30-library-discovery-optimization.md) | 跨项目工作流与素材库发现体验：搜索、分类、居中详情与原样复制边界 | 📋 |
| [2026-06-08-custom-categories-and-chat-polish.md](2026-06-08-custom-categories-and-chat-polish.md) | 自定义分类+聊天气泡统一+右键菜单瘦身 | 🧊 |

## 应用壳 / 反馈与社区

| 文件 | 一句话 | 状态 |
|---|---|---|
| [2026-09-01-feedback-share-center.md](2026-09-01-feedback-share-center.md) | v0.21 低摩擦反馈与分享中心：私密 Tally 表单、公开 GitHub、自动带入安全运行时上下文 | 🚧 |
| [2026-09-01-storyboard-table-genre-profile.md](2026-09-01-storyboard-table-genre-profile.md) | **分镜表 v5**：场分组+图优先行+结构化提示词（@/骨架段）+行内执行；A 段已合（#330），B-D 分阶段交付；样张 docs/design/mockups/2026-09-01-storyboard-table-image-first.html | 🚧 |
| [storyboard-table-coverage.md](storyboard-table-coverage.md) | 分镜表状态/模型能力/参考素材/比例与批量生成覆盖矩阵及真实验收缺口 | 🚧 |
| [2026-09-02-walkthrough-catalog-seed-version.md](2026-09-02-walkthrough-catalog-seed-version.md) | 隔离走查 catalog 种子按被测 app 版本校验：future seed quarantine + 版本真源单一化，终结「切模型静默失效」假绿 | ✅ |
| [2026-09-03-walkthrough-findings.md](2026-09-03-walkthrough-findings.md) | R13 走查暴露的五项缺陷修复：i18n、历史 ETA、供应商切换 toast 与 ComfyUI/H3 验证 | 🚧 |
| [2026-09-03-m5-packaged-graduation.md](2026-09-03-m5-packaged-graduation.md) | M5 打包真机毕业：零额度 MCP 全链、M0-M4 证据清单与发版前人工 runbook | 🚧 |
| [2026-09-04-real-user-test-contract.md](../qa/2026-09-04-real-user-test-contract.md) | **真实用户测试契约与验收报告模板**：Electron/packaged → H/B/E/T/N → 边界 mock → 持久化/重启 → image2 视觉确认 → changed scope raw V8 | 📋 |
| [2026-09-04-main-convergence-follow-ups.md](2026-09-04-main-convergence-follow-ups.md) | current main 收敛后续：Agent/MCP/storyboard/canvas/同步/live provider/durable handoff/架构三期与 image2 gate | 📋 |

## 性能 / 技术地基 / 巨壳拆分 / 管线

| 文件 | 一句话 | 状态 |
|---|---|---|
| [2026-10-31-diagnostics-jank-timeline.md](2026-10-31-diagnostics-jank-timeline.md) | **诊断包里的卡顿时间线**：本机一份活过重启的滚动文件（主进程停顿 / 窗口无响应 / 界面长帧，只有白名单字段），清单加显卡屏幕与工程体量数字；采样间隔按空闲开销预算量出来取 64ms | 🚧 |
| [2026-09-06-stack-upgrade-react19-aisdk-tailwind4.md](2026-09-06-stack-upgrade-react19-aisdk-tailwind4.md) | **技术栈升级立项**（React 19 · AI SDK · Tailwind 4）：实查纠正三个前提（我们没用 `useChat`，AI SDK 升级与 Agent 面板无因果；目标是 SDK 6 不是 5，7 是 ESM-only 进不来；React 19 捆着 Mantine 8 + R3F 9 两个次级迁移），逐条命中清单（`JSX.Element` 652 处 / AI SDK 仅 8 个生产文件 / Tailwind 132 处类名）、R3 三方案对比与四步执行门 | 📋 |
| [../research/2026-09-08-mantine-8-upgrade-probe.md](../research/2026-09-08-mantine-8-upgrade-probe.md) | **Mantine 7.17.8 → 8 升级探针**（变动四步协议 ①，零改码）：`cssVariablesResolver` 签名一字未改故状态色收口安全；实跑纠正立项书三处（ScrollArea `display:table` 仍在、Mantine `Switch` 我们在用、`Portal.reuseTargetNode` 默认翻转是唯一真行为变更）；**`DesignPagination` 无选中态与 Mantine 无关**——根因是 `src/devlab/designLab.tsx:25` 重复 import `UnstyledButton.css` 盖掉了 Pagination 样式（附阳性对照）；含步骤②的基线预期红清单与真回归判据 | 📋 |
| [2026-06-08-performance-foundation.md](2026-06-08-performance-foundation.md) | 性能地基改造立项 | ⛔ |
| [2026-05-25-phase-e2-completion-and-tech-uplift.md](2026-05-25-phase-e2-completion-and-tech-uplift.md) | Phase E.2 完成 + 技术栈升级(v0.6) | ⛔ |
| [2026-05-31-unify-request-pipeline.md](2026-05-31-unify-request-pipeline.md) | 统一请求构建管线（根治测试过/生产挂） | 📋 |
| [2026-06-04-runtime-split-execution.md](2026-06-04-runtime-split-execution.md) | 增量拆分 electron/runtime.ts（strangler） | 🚧 |
| [2026-08-29-focused-validation-policy.md](2026-08-29-focused-validation-policy.md) | PR `fast/full` 两档验证历史基线（已被 08-30 独立风险面取代） | 📎 |
| [2026-08-30-risk-scoped-validation-evidence.md](2026-08-30-risk-scoped-validation-evidence.md) | **按真实风险拆分 unit/desktop/journey/canvas/performance/package，并用 exact-SHA CI 证据替代合并后第三遍全量测试** | ✅ |
| [2026-09-05-ci-gate-mechanics.md](2026-09-05-ci-gate-mechanics.md) | **CI 门岗机制修法**：三个文档/生成物门（docs-index / doc-status / ledger）降为 advisory 并由 main 上的 docs-autosync 自动补齐；`gates:contracts` 51 个 `&&` 改成「全跑完再汇总」 | ✅ |
| [2026-09-06-logging-and-diagnostics-bundle.md](2026-09-06-logging-and-diagnostics-bundle.md) | **主进程统一落盘日志 + 导出诊断包**：按天滚动/大小上限/保留期的单一文件写手，99 处 console.* 收口到一个类型化出口（提示词/密钥/路径没有参数位），设置「隐私与诊断」里一键打 zip 交给用户自己保存 | 🚧 |
| [2026-09-06-mcp-locale-and-tool-titles.md](2026-09-06-mcp-locale-and-tool-titles.md) | MCP 结果跟随 Nomi 语言，并为九个语义工具补齐中英文人话标题 | 🚧 |
| [2026-08-29-root-cause-contract-v2.md](2026-08-29-root-cause-contract-v2.md) | 根因合同 v2、跨 AI 强制执行与规则收敛 | 🚧 |
| [2026-08-29-git-delivery-integrity.md](2026-08-29-git-delivery-integrity.md) | Git 交付身份、有界远端刷新与 merged-main 单次验收 | ✅ |
| [2026-06-03-styles-css-teardown.md](2026-06-03-styles-css-teardown.md) | styles.css 拆除（死 CSS 清理） | 🚧 |
| [2026-06-06-main-process-proxy.md](2026-06-06-main-process-proxy.md) | 主进程 fetch 走代理（Phase 1 自动探测） | ✅ |
| [2026-06-08-巨壳拆分-B-Scene3D-A-NodeParameterControls.md](2026-06-08-巨壳拆分-B-Scene3D-A-NodeParameterControls.md) | 巨壳拆分：Scene3DFullscreen → NodeParameterControls | ⛔ |
| [2026-06-08-巨壳拆分-任务派发.md](2026-06-08-巨壳拆分-任务派发.md) | 巨壳拆分多窗口任务派发 | 📎 |
| [nomi-select-unify.md](nomi-select-unify.md) | 统一选择面板 NomiSelect 通用组件 | 🧊 |
| [2026-10-24-dmg-install-window.md](2026-10-24-dmg-install-window.md) | **DMG 安装窗口**（拍板 B 镜头飞入）：文本 / 图片 / 视频三张媒体卡沿弧线飞进「应用程序」（媒体轨颜色、画布节点图标，token 渲染 1x+2x）、128 大图标、卷名去架构后缀、卷图标加角标，窗口里中英「第一次打开被拦」提示；派生图过期由 `check:icons` 拦，真 DMG 走查 `tests/ux/dmg-install-window.walk.mjs` | 🚧 |

## 落地页 / 营销

| 文件 | 一句话 | 状态 |
|---|---|---|
| [marketing-gsap-seo.md](marketing-gsap-seo.md) | 落地页 GSAP 轻量动画 + SEO 修补 | ⛔ |
| [2026-08-14-community-qr-refresh.md](2026-08-14-community-qr-refresh.md) | 用户群二维码刷新（版本化缓存文件名，同步 README 与中英文官网） | |
| [2026-09-03-seo-community-surface-alignment.md](2026-09-03-seo-community-surface-alignment.md) | 社区入口对齐 GitHub Discussions + 落地页改用无 .html 干净路由 | ✅ |

## 版本执行 / 交接（跨主题）

| 文件 | 一句话 | 状态 |
|---|---|---|
| [v0.7.1-execution.md](v0.7.1-execution.md) | v0.7.1 卡片可用性修复+媒体轨道抽象+性能 | 📎 |
| [v0.8-execution-token-opt-and-phase-b.md](v0.8-execution-token-opt-and-phase-b.md) | v0.8 Token 优化 + Phase B 接入 | 📎 |
| [v0.8-handoff-2026-05-30.md](v0.8-handoff-2026-05-30.md) | v0.8 用户旅程交接 | 📎 |
| [2026-06-07-backlog-handoff.md](2026-06-07-backlog-handoff.md) | 剩余 backlog 冷启动交接 | 📎 |
| [2026-09-02-english-system-prompts.md](2026-09-02-english-system-prompts.md) | 英文版 AI 系统提示词（含 assets 大条·产物也英文·A/B 已过：不回退） | ✅ |
| [2026-09-02-english-system-prompts.md](2026-09-02-english-system-prompts.md) | 英文版 AI 系统提示词（含 assets 大条·产物也英文·须真实生成 A/B） | 🚧 |
| [2026-09-01-tail-batch.md](2026-09-01-tail-batch.md) | 尾巴批三件：i18n electron 存量烧批（≥60 处走 desktopT）+ pre-push 缺 Ponytail 脚本安全退出 + 手动 `check:handoff` 分支收货工具（不进 gates 链） | ✅ |
| [2026-09-03-open-work-ledger.md](2026-09-03-open-work-ledger.md) | 全量开工账本（2026-09-03）：四档盘点（在飞/待排期/僵尸/已完成）+ 架构线三问详答 | ✅ |
- [2026-09-03 画布连线回归调查与修复](2026-09-03-canvas-connect-regression.md)

- [2026-09-05] [第三刀·投影清零方案](2026-09-05-storyboard-projection-cleanup.md) — 分镜唯一 owner、旧字段一次迁移后丢弃、取证 runner 读 Host snapshot。

- [2026-09-07 设计系统优化](2026-09-07-design-system-optimization.md) — 三路体检后的 A 卫生 / B 补洞 / C 加门岗三档实施，D（组件权威）只出方案。

- [2026-09-07 设计系统：从值的字典升级为组件的权威](2026-09-07-design-system-component-authority.md) — 上游 D 档方案：Menu(77 处/20 文件手写) / Dialog(32 文件) / Spinner 三个缺失原语的 R20 build-vs-buy 判断（结论：**买 Radix，别自研**）、Mantine 与 Radix 的 R29 四列表（最刺眼一格：`nomiTheme.ts:221` 配好了 `Menu` defaultProps 却零调用）、primitive 实验室新抓到的 `DesignPagination` 无选中态与 Mantine 色板旁路、刀 0-4 分阶段路线与影响面、R3 三条路对比、**七条「不做什么」**。

- [2026-09-08 菜单原语现状清单（刀 1 ①）](2026-09-08-menu-primitive-inventory.md) — 17 文件 / **24 个手写菜单**逐个对账（触发·项·分隔线·禁用·定位·避让·风险）：**方向键 0/24**、点外不关 2 个、定位机制 5 套、六处各猜一遍菜单宽高的硬编码常数；A 建议**先迁时间轴右键菜单**（宿主最小、今天最坏）并把 `CanvasToolbar` 挪出刀 1（hover-open + 无触发元素 + file input 三条边界）；B 从真实用法反推 API（含 checkbox/radio/段名/危险项/项内副标题；**子菜单不做**）；C **19 条形态差异只列不改**等用户拍板；附 `AnchoredPopover` 注释按「浮层里放的是什么」划界的写法。（📋 方案待拍板）

- [2026-09-14 品牌图与预置模型清单收成单一登记处（先查别人报告）](2026-09-14-vendor-logo-registry-prior-art.md) — 四份互不认识的「哪张图代表哪个品牌」收成 `VENDOR_LOGOS` 一张表 + `VendorLogoImage` 一个渲染口（照 `src/design/actions.tsx` 的唯一真相源形状）；接入页的模型清单复用既有 `ModelChipGroups`，不写第二个列表组件，数字与列表同源（✅ 已交付）

## 🤖 自动收录（待人工归位）

- [2026-10-04 样张合同必须从真实实验室屏产生](2026-10-04-mockup-real-components-rule.md) — P5/R8 规则、设计 hook 与 `check:mockup-contracts` 门岗收成同一条真实组件 + 真实宿主数据判据；含 HTML 历史基线、整张区域对账与违规夹具红证（🚧 进行中）

> 这些链接由 `.github/workflows/docs-autosync.yml` 在 main 上自动补登，只保证「能被搜到」，
> 不代表已归好类。顺手把某一行挪进上面对应主题的表里即可——挪走后本区自然变短。

- [2026-09-07-skill-import-real-use](2026-09-07-skill-import-real-use.md)
- [2026-09-08-g1-use-case-suite](2026-09-08-g1-use-case-suite.md)
- [2026-09-08-docs-autosync-ci](2026-09-08-docs-autosync-ci.md) — 固定 action PR、默认 token 防循环与 CI 合同修复

- [左侧栏三组设计成文与 shot_table 实施](2026-09-10-left-sidebar-and-shot-table-node.md)
- [shot_table 两来源数据契约](2026-09-10-shot-table-contract.md)
- [内置供应商「填 key 不解锁模型」类根因修复](2026-09-10-vendor-key-publish-class.md) — 发布判据改登记表驱动、验证判据按种子声明分派、装配期三条不变量（🚧 进行中）；先查别人报告在 [../research/2026-09-10-vendor-key-publish-class/prior-art.md](../research/2026-09-10-vendor-key-publish-class/prior-art.md)

- [2026-09-09 Agent 原生剪辑：Nomi 完整可执行方案（A'–G'）](2026-09-09-agent-native-editing-plan.md) — 时间轴 agent 层施工图；配套竞品回应方案包见 [`2026-09-09-competitive-response-plans/INDEX.md`](2026-09-09-competitive-response-plans/INDEX.md)（P0-P2 分期、开工纪律：#646 未过门前不开新战线）；2026-09-11 从竞品研究方案包归档入库
- [2026-09-11 卫生 PR：方案包入库 + ARCHITECTURE-NOW 去过时 + 删两个死控制器](2026-09-11-docs-hygiene.md) — 竞品方案包搬入 `docs/{research,plan,product}`（19 篇）；`docs/ARCHITECTURE-NOW.md` 三行过时描述改写为 pi lane 现役状态；删 `canvasTurnController.ts`/`creationTurnController.ts` 两个零生产引用死控制器（✅ 已交付）
- [2026-09-11 删掉「客户端自报即发放」的付费通道](2026-09-11-remove-legacy-spend-door.md) — 付费放行收敛到主进程收据门一个 owner；删 `gateway.withPreApprovedSpend`、`NOMI_LOOP_SPEND_OK` env 逃生口与线协议上的 `spendConfirmed` 自报位；加源码棘轮测试防复发；根因合同 [`2026-09-11-legacy-spend-door.root-cause.json`](../fixes/2026-09-11-legacy-spend-door.root-cause.json)（✅ 已交付）

- [2026-09-12 接模型验证 run 的失败路径：不许停在中间态](2026-09-12-integration-run-failure-path.md) — 终态写三层保证（同步→退避→errors.jsonl+启动补偿）、deadline 看门狗、certifying 逃生口、逐模型错误原文进 session.read；含 H1/H2 锁审计结论与门表；根因合同 [`2026-09-12-integration-run-failure-path.root-cause.json`](../fixes/2026-09-12-integration-run-failure-path.root-cause.json)，结构评审 [`../audit/2026-09-12-integration-layer-structural-review.md`](../audit/2026-09-12-integration-layer-structural-review.md)（✅ 已交付）

- [2026-09-14 常驻生成面「装没装」收成一个 owner（先查别人报告）](2026-09-14-resident-surface-lifecycle-prior-art.md) — 三份互不知情的 nullable 影子（`main.ts` 的工厂 / `appIntegrationSpendConfirm` 的 `actions` 与 `installFailure`）收成 `residentSurfaceLifecycle` 一个五相 owner；照抄仓内既有「常量派生词表 + 判别联合」形状不造新机制；根因合同 [`2026-09-14-resident-generation-adapter-install.root-cause.json`](../fixes/2026-09-14-resident-generation-adapter-install.root-cause.json)，结构评审 [`../audit/2026-09-14-resident-surface-lifecycle-structure.md`](../audit/2026-09-14-resident-surface-lifecycle-structure.md)（✅ 已交付）

- [2026-09-15 拆解出来的秒数只有一个精度 owner](2026-09-15-shot-seconds-precision.md) — 分镜表时间列显示 `0–1.4681260000000001s` 的类根因：ffmpeg/ffprobe 的原始双精度值一路插值进 i18n，精度三处各发明一套（`0.01` 魔法数 / `toFixed(2)` / `toFixed(1)`）而真正显示的那处一套都没有；新增真相源 `shotTime.ts`（0.1s，理由含与时间轴帧/刻度的核实），在产出边界 `buildShotBoundaries` 与落库读入口 `shotTableFactRowSchema.transform()` 两道边界收口，老项目读取即归一，显示层加响的检测器禁止再写 `toFixed`；根因合同 [`2026-09-15-shot-seconds-precision.root-cause.json`](../fixes/2026-09-15-shot-seconds-precision.root-cause.json)，结构评审 [`../audit/2026-09-15-numeric-contract-structure.md`](../audit/2026-09-15-numeric-contract-structure.md)（✅ 已交付）
- [2026-09-15 接入验证**会话层**的终态保证：借来的保证一定有边界](2026-09-15-integration-session-terminal-guarantee.md) — 09-12 那版只修了 run 层；会话层拥有 `session.stage` 却把终态保证外包给子 run，于是 ComfyUI 会话 / `startHttp` 未返回的窗口 / run 记录已删三种状态照旧永久停在 `certifying` 且 `cancel` 抛异常。修法：认证 deadline 与开跑意图同一次落盘 + **复用** run 层那只 `TerminalReaper`（不新造看门狗）+ cancel 永不抛 + 终态封口防迟到结果复活 + 旧数据按 `updatedAt` 补 deadline；deadline 从批次超时派生并机检（不拍常量）。含 T-MO-07 接续路径；根因合同 [`2026-09-15-integration-session-terminal-guarantee.root-cause.json`](../fixes/2026-09-15-integration-session-terminal-guarantee.root-cause.json)
- [2026-09-15 用户亲手点的那条技能，为什么比模型自己找到的那条弱](2026-09-15-skill-selected-injection.md) — 选中技能的正文注入收成 `buildSelectedSkillPrompt` 一个 owner（交代四句 + 照抄 pi 的 `<skill>` 信封 + 剥掉 41–82% 的 frontmatter 清单），并给身份层加三句「出片原则」；22 句真实模型题库前后对账（选了技能那 11 句「回复里看得出技能被用」7/11 → 9/11，三轮一致），证据在 [`../evidence/2026-09-15-skill-real-run/prompts.md`](../evidence/2026-09-15-skill-real-run/prompts.md) 与 [`principles-hypothesis.md`](../evidence/2026-09-15-skill-real-run/principles-hypothesis.md)；根因合同 [`2026-09-15-selected-skill-injection.root-cause.json`](../fixes/2026-09-15-selected-skill-injection.root-cause.json)
- [2026-09-12 付费出口一律带 grantId —— 先查别人](2026-09-12-run-task-grant-class-prior-art.md) — PR #782 的 R27 报告：仓内四份合同已把「付费放行必须有一张主进程铸的令牌」立成不变量，本次只把最后三个没带令牌的出口接上同一条链；依赖里没有现成的（`extras` 是我们自己的传输层形状），判为领域约束但只许一份 + 硬零门岗 `check:run-task-grant`（✅ 已交付，随 PR #804 带入）
- [2026-09-14 MCP 连接状态必须说真话](2026-09-14-mcp-connection-truthfulness.md) — 读路径零写盘（守卫下沉到唯一写盘门）、NOMI_SETTINGS_DIR 读回校验、按安装痕迹检测客户端（pi 删除、Claude Desktop 补入）、通用配置不带身份、客户端名单唯一 owner `electron/shared/mcpClientRegistry.ts`、可信发起方并进客户端卡；R31 逐家规范对照；根因合同 [`2026-09-14-mcp-connection-truthfulness.root-cause.json`](../fixes/2026-09-14-mcp-connection-truthfulness.root-cause.json)（✅ 已交付）
- [2026-09-18 投影铺开：从一个动词到二十个](2026-09-18-tool-projection-rollout.md) — 模型面不再手写，改成宿主契约 schema 的投影：11 个动词 + `draft_shots` 一份有损投影，`verbFieldMap.ts`（7 种关系 × 4 档来源的 DSL）与 `verbTransportRoutes.ts` 两份共 596 行整个删掉，整条链上只剩 1 条 rename（双域动词的生成域那一半）；外部 MCP 面那 22 行逐字段手抄一并删，门岗从「可构造」升级成「**可填**」。新门 `check:model-face-frozen` 冻住模型看到的工具面（这一刀模型面**逐字节没变**，sha256 对账见 [证据目录](tool-projection-rollout-evidence/README.md)、[真模型 23 轮走查的数字与读法](tool-projection-rollout-evidence/real-model-walkthrough.md)）。明写投影**覆盖不到**的 8 个动词各归谁管；真模型 23 轮整机走查把「落到画布」那一列第一次变成可重跑的脚本（[`tests/ux/agent-storyboard-real-model.walk.mjs`](../../tests/ux/agent-storyboard-real-model.walk.mjs)）。上游：[原型](2026-09-18-tool-projection-cancel-job-prototype.md) / [裁决](2026-09-18-tool-layer-prior-art-verdict.md)；根因合同 [`2026-09-18-verb-transport-translation-derived.root-cause.json`](../fixes/2026-09-18-verb-transport-translation-derived.root-cause.json)（✅ 已交付）
- [2026-09-08-agent-lane-legacy-migration](2026-09-08-agent-lane-legacy-migration.md)
- [2026-09-08-agent-lane-legacy-removal](2026-09-08-agent-lane-legacy-removal.md)
- [2026-09-08-agent-lane-rollback-rehearsal](2026-09-08-agent-lane-rollback-rehearsal.md)
- [2026-09-08-agent-lane-stage4-switch](2026-09-08-agent-lane-stage4-switch.md)
- [2026-09-08-c0-harness](2026-09-08-c0-harness.md)
- [2026-09-08-c0-real-gate](2026-09-08-c0-real-gate.md)
- [2026-09-08-canvas-magnetic-handle](2026-09-08-canvas-magnetic-handle.md)
- [2026-09-08-canvas-three-gestures](2026-09-08-canvas-three-gestures.md)
- [2026-09-08-lane-desktop-read-contracts](2026-09-08-lane-desktop-read-contracts.md)
- [2026-09-08-lane-receipt-undo-wiring](2026-09-08-lane-receipt-undo-wiring.md)
- [2026-09-08-lane-shot-verify-feedback](2026-09-08-lane-shot-verify-feedback.md)
- [2026-09-08-mcp-guidance-publication](2026-09-08-mcp-guidance-publication.md)
- [2026-09-08-pd1-deferred-tools-cache-probe](2026-09-08-pd1-deferred-tools-cache-probe.md)
- [2026-09-08-process-feedback-c1](2026-09-08-process-feedback-c1.md)
- [2026-09-08-reference-image-chain](2026-09-08-reference-image-chain.md)
- [2026-09-08-skill-prompt-curation](2026-09-08-skill-prompt-curation.md)
- [2026-09-08-walkthrough-runtime-diet](2026-09-08-walkthrough-runtime-diet.md)
- [2026-09-09-agent-lane-b1](2026-09-09-agent-lane-b1.md)
- [2026-09-09-agent-lane-c0-red-diagnosis](2026-09-09-agent-lane-c0-red-diagnosis.md)
- [2026-09-09-agent-lane-context-budget](2026-09-09-agent-lane-context-budget.md)
- [2026-09-09-agent-lane-context-contracts](2026-09-09-agent-lane-context-contracts.md)
- [2026-09-09-agent-lane-models-block](2026-09-09-agent-lane-models-block.md)
- [2026-09-09-agent-panel-form](2026-09-09-agent-panel-form.md)
- [2026-09-09-agent-panel-markdown-audit](2026-09-09-agent-panel-markdown-audit.md)
- [2026-09-09-agent-panel-mechanics](2026-09-09-agent-panel-mechanics.md)
- [2026-09-09-agent-process-tone](2026-09-09-agent-process-tone.md)
- [2026-09-09-agent-thinking-overlap](2026-09-09-agent-thinking-overlap.md)
- [2026-09-09-attention-cue-ci-journey](2026-09-09-attention-cue-ci-journey.md)
- [2026-09-09-attention-cue](2026-09-09-attention-cue.md)
- [2026-09-09-b2c-panel-form](2026-09-09-b2c-panel-form.md)
- [2026-09-09-b2d-dismissible-dock](2026-09-09-b2d-dismissible-dock.md)
- [2026-09-09-b2e-streamdown](2026-09-09-b2e-streamdown.md)
- [2026-09-09-c0-budget-50](2026-09-09-c0-budget-50.md)
- [2026-09-09-canvas-acceptance-red](2026-09-09-canvas-acceptance-red.md)
- [2026-09-09-director-chrome-five-clusters](2026-09-09-director-chrome-five-clusters.md)
- [2026-09-09-focus-feel-rule-proposal](2026-09-09-focus-feel-rule-proposal.md)
- [2026-09-09-focus-indication-class](2026-09-09-focus-indication-class.md)
- [2026-09-09-info-density-audit](2026-09-09-info-density-audit.md)
- [2026-09-09-magnetic-walk-contract](2026-09-09-magnetic-walk-contract.md)
- [2026-09-09-node-label-outside](2026-09-09-node-label-outside.md)
- [2026-09-09-notification-inventory](2026-09-09-notification-inventory.md)
- [2026-09-09-notification-policy](2026-09-09-notification-policy.md)
- [2026-09-09-packaged-mcp-smoke-capability-dir](2026-09-09-packaged-mcp-smoke-capability-dir.md)
- [2026-09-09-pr658-ci-repair](2026-09-09-pr658-ci-repair.md)
- [2026-09-09-pr658-ci-round2](2026-09-09-pr658-ci-round2.md)
- [2026-09-09-pr658-click-root-investigation](2026-09-09-pr658-click-root-investigation.md)
- [2026-09-09-pr658-neighbor-placement](2026-09-09-pr658-neighbor-placement.md)
- [2026-09-09-process-feedback-imgfx](2026-09-09-process-feedback-imgfx.md)
- [2026-09-09-process-feedback-real-walk](2026-09-09-process-feedback-real-walk.md)
- [2026-09-09-skill-library-covers-v1](2026-09-09-skill-library-covers-v1.md)
- [2026-09-09-skill-library-ui](2026-09-09-skill-library-ui.md)
- [2026-09-09-skill-ui-b](2026-09-09-skill-ui-b.md)
- [2026-09-09-spend-guard-credentials](2026-09-09-spend-guard-credentials.md)
- [2026-09-09-stage4-main-integration](2026-09-09-stage4-main-integration.md)
- [2026-09-09-storyboard-anchor-policy](2026-09-09-storyboard-anchor-policy.md)
- [README](2026-09-09-storyboard-warning-aggregate-eta/README.md)
- [2026-09-09-sweep-collect](2026-09-09-sweep-collect.md)
- [2026-09-09-sweep-ledger-triage](2026-09-09-sweep-ledger-triage.md)
- [2026-09-09-sweep-state-driven-waits](2026-09-09-sweep-state-driven-waits.md)
- [2026-09-09-toast-action-layout](2026-09-09-toast-action-layout.md)
- [2026-09-09-ux-experience-rubric](2026-09-09-ux-experience-rubric.md)
- [2026-09-09-ux-feel-regression-mechanism](2026-09-09-ux-feel-regression-mechanism.md)
- [2026-09-09-workbuddy-client-profile](2026-09-09-workbuddy-client-profile.md)
- [2026-09-10-agent-draft-single-ledger](2026-09-10-agent-draft-single-ledger.md)
- [2026-09-10-agent-process-thinking-rows](2026-09-10-agent-process-thinking-rows.md)
- [2026-09-10-agent-transcript-merge-skill-evidence](2026-09-10-agent-transcript-merge-skill-evidence.md)
- [2026-09-10-anchor-real](2026-09-10-anchor-real.md)
- [2026-09-10-b1c-fix2-source-tests](2026-09-10-b1c-fix2-source-tests.md)
- [2026-09-10-b5-ci-composition](2026-09-10-b5-ci-composition.md)
- [2026-09-10-b5-density-misc](2026-09-10-b5-density-misc.md)
- [2026-09-10-b6-generation-schema-parity](2026-09-10-b6-generation-schema-parity.md)
- [2026-09-10-b6-mcp-parity](2026-09-10-b6-mcp-parity.md)
- [2026-09-10-b6-mcp-skill-content](2026-09-10-b6-mcp-skill-content.md)
- [2026-09-10-c0-official-planner-gate](2026-09-10-c0-official-planner-gate.md)
- [2026-09-10-creation-columns-implementation](2026-09-10-creation-columns-implementation.md)
- [2026-09-10-creation-columns](2026-09-10-creation-columns.md)
- [2026-09-10-integration-docs-to-compiler](2026-09-10-integration-docs-to-compiler.md)
- [2026-09-10-mcp-receipt-fail-closed](2026-09-10-mcp-receipt-fail-closed.md)
- [2026-09-10-node-composer-placement-variants](2026-09-10-node-composer-placement-variants.md)
- [2026-09-10-permission-model-rework](2026-09-10-permission-model-rework.md)
- [2026-09-10-pr619-finish](2026-09-10-pr619-finish.md)
- [2026-09-10-shot-nodes](2026-09-10-shot-nodes.md)
- [2026-09-10-sidebar-ci-journey](2026-09-10-sidebar-ci-journey.md)
- [2026-09-10-skillui-composer-cifix](2026-09-10-skillui-composer-cifix.md)
- [2026-09-10-skillui-fixed-footer](2026-09-10-skillui-fixed-footer.md)
- [2026-09-10-storyboard-reliability-loop](2026-09-10-storyboard-reliability-loop.md)
- [2026-09-10-storyboard-reliability-rounds-3-5](2026-09-10-storyboard-reliability-rounds-3-5.md)
- [2026-09-10-timeline-toolbar-row-collapse](2026-09-10-timeline-toolbar-row-collapse.md)
- [2026-09-10-trace-log](2026-09-10-trace-log.md)
- [2026-09-10-ux-feedback-triage](2026-09-10-ux-feedback-triage.md)
- [2026-09-11-agent-error-surface](2026-09-11-agent-error-surface.md)
- [2026-09-11-agent-tool-face-implementation](2026-09-11-agent-tool-face-implementation.md)
- [2026-09-11-audio-first-class-reference](2026-09-11-audio-first-class-reference.md)
- [2026-09-11-canvas-migration-backfill](2026-09-11-canvas-migration-backfill.md)
- [2026-09-11-comfyui-dynamic-combo](2026-09-11-comfyui-dynamic-combo.md)
- [2026-09-11-director-lan-pairing-hardening](2026-09-11-director-lan-pairing-hardening.md)
- [2026-09-11-lane-live-vs-snapshot-fix](2026-09-11-lane-live-vs-snapshot-fix.md)
- [2026-09-11-mcp-onboarding-defects](2026-09-11-mcp-onboarding-defects.md)
- [2026-09-11-model-box-tidy](2026-09-11-model-box-tidy.md)
- [2026-09-11-model-onboarding-flow](2026-09-11-model-onboarding-flow.md)
- [2026-09-11-param-panel-flat-options](2026-09-11-param-panel-flat-options.md)
- [2026-09-11-permission-p1-implementation](2026-09-11-permission-p1-implementation.md)
- [2026-09-11-ponytail-adaptive-serial-defer](2026-09-11-ponytail-adaptive-serial-defer.md)
- [2026-09-11-train-tianlinzx](2026-09-11-train-tianlinzx.md)
- [2026-09-12-canvas-lod-screen-size](2026-09-12-canvas-lod-screen-size.md)
- [2026-09-12-canvas-perf-s3-s6](2026-09-12-canvas-perf-s3-s6.md)
- [2026-09-12-gates-risk-tier](2026-09-12-gates-risk-tier.md)
- [2026-09-12-model-availability-single-owner](2026-09-12-model-availability-single-owner.md)
- [2026-09-12-pr764-prior-art](2026-09-12-pr764-prior-art.md)
- [2026-09-12-pr771-prior-art](2026-09-12-pr771-prior-art.md)
- [2026-09-12-sandbox-runtime-packaging](2026-09-12-sandbox-runtime-packaging.md)
- [2026-09-12-storyboard-plan-defaults-passthrough](2026-09-12-storyboard-plan-defaults-passthrough.md)
- [2026-09-12-worktree-pr-census-t01](2026-09-12-worktree-pr-census-t01.md)
- [2026-09-14-agent-tool-face-v2](2026-09-14-agent-tool-face-v2.md)
- [2026-09-14-canvas-media-preview-pipeline](2026-09-14-canvas-media-preview-pipeline.md)
- [2026-09-14-import-progress-reveal](2026-09-14-import-progress-reveal.md)
- [2026-09-14-media-import-single-owner](2026-09-14-media-import-single-owner.md)
- [2026-09-14-settings-remove-redundant-sections](2026-09-14-settings-remove-redundant-sections.md)
- [2026-09-15-feedback-loop](2026-09-15-feedback-loop.md)
- [2026-09-17-asset-publication-identity](2026-09-17-asset-publication-identity.md)
- [2026-09-17-interactive-import-project-context](2026-09-17-interactive-import-project-context.md)
- [2026-09-17-local-transcription](2026-09-17-local-transcription.md)
- [2026-09-17-mcp-launcher-ownership](2026-09-17-mcp-launcher-ownership.md)
- [2026-09-17-pr802-root-causes](2026-09-17-pr802-root-causes.md)
- [2026-09-17-project-surface-session](2026-09-17-project-surface-session.md)
- [2026-09-17-session-revocation-outcomes](2026-09-17-session-revocation-outcomes.md)
- [2026-09-18-agent-model-onboarding](2026-09-18-agent-model-onboarding.md)
- [2026-09-18-agent-storyboard-write-path](2026-09-18-agent-storyboard-write-path.md)
- [2026-09-18-not-dispatched-vs-unknown-submission](2026-09-18-not-dispatched-vs-unknown-submission.md)
- [2026-09-18-portable-skill-tool-binding](2026-09-18-portable-skill-tool-binding.md)
- [2026-09-18-skill-loading-migration](2026-09-18-skill-loading-migration.md)
- [2026-09-18-tool-layer-findings-inventory](2026-09-18-tool-layer-findings-inventory.md)
- [2026-09-18-tool-layer-handoff](2026-09-18-tool-layer-handoff.md)
- [2026-09-18-vendor-upsert-completeness](2026-09-18-vendor-upsert-completeness.md)
- [2026-09-19-competitive-learning-workflow](2026-09-19-competitive-learning-workflow.md)
- [2026-09-19-composer-lifecycle](2026-09-19-composer-lifecycle.md)
- [2026-09-19-core-a-execution](2026-09-19-core-a-execution.md)
- [2026-09-19-core-canvas-ownership](2026-09-19-core-canvas-ownership.md)
- [2026-09-19-core-payment](2026-09-19-core-payment.md)
- [2026-09-19-generation-contract-shapes](2026-09-19-generation-contract-shapes.md)
- [2026-09-19-pi-history-read-side](2026-09-19-pi-history-read-side.md)
- [2026-09-19-skill-reach-audit](2026-09-19-skill-reach-audit.md)
- [2026-09-19-stop-pre-admission](2026-09-19-stop-pre-admission.md)
- [2026-09-20-anchored-popover-escape](2026-09-20-anchored-popover-escape.md)
- [2026-09-20-canvas-image-aspect](2026-09-20-canvas-image-aspect.md)
- [2026-09-20-core-a-restart](2026-09-20-core-a-restart.md)
- [2026-09-20-materialization-viewport](2026-09-20-materialization-viewport.md)
- [2026-09-20-node-prompt-presets](2026-09-20-node-prompt-presets.md)
- [2026-09-20-ponytail-bounded-diff-read](2026-09-20-ponytail-bounded-diff-read.md)
- [2026-09-20-pr828-review-remediation](2026-09-20-pr828-review-remediation.md)
- [2026-09-20-process-motion-probe](2026-09-20-process-motion-probe.md)
- [2026-09-20-shot-number-identity](2026-09-20-shot-number-identity.md)
- [2026-09-20-storyboard-save-minimal](2026-09-20-storyboard-save-minimal.md)
- [2026-09-20-t7-resource-recovery-decision](2026-09-20-t7-resource-recovery-decision.md)
- [2026-09-20-waiting-grid-consistency](2026-09-20-waiting-grid-consistency.md)
- [2026-09-21-agent-plan-one-home](2026-09-21-agent-plan-one-home.md)
- [2026-09-21-alt-drag-duplicate](2026-09-21-alt-drag-duplicate.md)
- [2026-09-21-canvas-shortcut-parity](2026-09-21-canvas-shortcut-parity.md)
- [2026-09-21-composer-overlap-and-editor-echo](2026-09-21-composer-overlap-and-editor-echo.md)
- [2026-09-21-config-never-silently-lost](2026-09-21-config-never-silently-lost.md)
- [2026-09-21-export-text-overlay-cost](2026-09-21-export-text-overlay-cost.md)
- [2026-09-21-mcp-model-onboarding-floor](2026-09-21-mcp-model-onboarding-floor.md)
- [2026-09-21-model-spec-parity](2026-09-21-model-spec-parity.md)
- [2026-09-21-one-generation-engine](2026-09-21-one-generation-engine.md)
- [2026-09-21-storyboard-model-vendor-pair](2026-09-21-storyboard-model-vendor-pair.md)
- [2026-09-21-unknown-price-open-gate](2026-09-21-unknown-price-open-gate.md)
- [2026-09-22-core-flow-smoke-three-defenses](2026-09-22-core-flow-smoke-three-defenses.md)
- [2026-09-22-credential-probe-free](2026-09-22-credential-probe-free.md)
- [2026-09-23-integration-branch-completion-taskbook](2026-09-23-integration-branch-completion-taskbook.md)
- [2026-09-24-comfyui-combo-wire-type](2026-09-24-comfyui-combo-wire-type.md)
- [2026-09-24-group-connection-rings](2026-09-24-group-connection-rings.md)
- [2026-09-24-release-followup-and-batch-rc](2026-09-24-release-followup-and-batch-rc.md)
- [2026-09-24-renderer-failure-log](2026-09-24-renderer-failure-log.md)
- [2026-09-24-stale-tool-name-lists](2026-09-24-stale-tool-name-lists.md)
- [2026-09-24-windows-freeze-waiting-shader](2026-09-24-windows-freeze-waiting-shader.md)
- [2026-09-25-agent-panel-tidy](2026-09-25-agent-panel-tidy.md)
- [2026-09-25-agent-run-landing-state](2026-09-25-agent-run-landing-state.md)
- [2026-09-25-asset-library-and-media-load-fixes](2026-09-25-asset-library-and-media-load-fixes.md)
- [2026-09-25-canvas-follow-hand](2026-09-25-canvas-follow-hand.md)
- [2026-10-05-comprehensive-experience-acceptance](2026-10-05-comprehensive-experience-acceptance.md)
- [2026-11-28-pi-1-7-engine-upgrade](2026-11-28-pi-1-7-engine-upgrade.md)
- [2026-11-28-product-telemetry-funnel-v2](2026-11-28-product-telemetry-funnel-v2.md)
- [2026-11-28-s-g-auto-model-explicit](2026-11-28-s-g-auto-model-explicit.md)
- [README](agent-lane-b1-evidence/README.md)
- [README](agent-lane-b1b-evidence/README.md)
- [README](agent-lane-b1c-evidence/README.md)
- [RAW-CAPTURES](agent-panel-markdown-evidence/RAW-CAPTURES.md)
- [product-sources](agent-panel-markdown-evidence/product-sources.md)
- [README](agent-panel-mechanics-evidence/README.md)
- [README](agent-tool-face-v2-evidence/README.md)
- [r30-summary-before-tool-projection](agent-tool-face-v2-evidence/r30-summary-before-tool-projection.md)
- [r30-summary-model-spec-parity-20260921](agent-tool-face-v2-evidence/r30-summary-model-spec-parity-20260921.md)
- [r30-summary](agent-tool-face-v2-evidence/r30-summary.md)
- [README](anchor-real-evidence/README.md)
- [input](anchor-real-evidence/official/input.md)
- [README](attention-cue-evidence/README.md)
- [README](b2c-form-evidence/README.md)
- [README](b2d-dock-evidence/README.md)
- [RAW-CAPTURES](b2e-streamdown-evidence/RAW-CAPTURES.md)
- [REPORT](b2e-streamdown-evidence/REPORT.md)
- [README](notification-policy-evidence/README.md)
- [process-feedback-ci-round5](process-feedback-ci-round5.md)
- [process-feedback-ci-round6](process-feedback-ci-round6.md)
- [journey-ci-report](process-feedback-evidence/ci-round2/journey-ci-report.md)
- [journey-green-report](process-feedback-evidence/ci-round2/journey-green-report.md)
- [journey-red-report](process-feedback-evidence/ci-round2/journey-red-report.md)
- [red-green](process-feedback-evidence/red-green.md)
- [README](shot-nodes-evidence/README.md)
- [README](skillui-fixed-footer-evidence/README.md)
- [walkthrough](spend-guard-evidence/walkthrough.md)
- [README](storyboard-anchor-policy-evidence/README.md)
- [c0-video-wait-plan](sweep-evidence/c0-video-wait-plan.md)
- [trace](trace-log-evidence/trace.md)
- [2026-09-24-draft-shot-honest-status](2026-09-24-draft-shot-honest-status.md)
- [2026-09-25-canvas-ux-batch](2026-09-25-canvas-ux-batch.md)
- [2026-09-26-asset-name-keeps-extension](2026-09-26-asset-name-keeps-extension.md)
- [2026-09-26-docks-default-collapsed](2026-09-26-docks-default-collapsed.md)
- [2026-09-26-generation-variant-single-owner](2026-09-26-generation-variant-single-owner.md)
- [2026-09-26-inflight-shot-reload-display](2026-09-26-inflight-shot-reload-display.md)
- [2026-09-26-open-fit-on-reopen](2026-09-26-open-fit-on-reopen.md)
- [2026-09-26-storyboard-false-alarms](2026-09-26-storyboard-false-alarms.md)
- [2026-09-27-agent-panel-long-conversation-freeze](2026-09-27-agent-panel-long-conversation-freeze.md)
- [2026-09-27-canvas-media-aspect-from-landing](2026-09-27-canvas-media-aspect-from-landing.md)
- [2026-09-27-promo-0.22-site-readme](2026-09-27-promo-0.22-site-readme.md)
- [2026-09-27-reference-image-markup-false-positive](2026-09-27-reference-image-markup-false-positive.md)
- [2026-09-27-site-media-byte-ranges](2026-09-27-site-media-byte-ranges.md)
- [2026-09-28-apimart-model-health](2026-09-28-apimart-model-health.md)
- [2026-09-28-mcp-background-launch](2026-09-28-mcp-background-launch.md)
- [2026-09-28-production-shot-claim](2026-09-28-production-shot-claim.md)
- [2026-09-28-react19-tiptap-selection](2026-09-28-react19-tiptap-selection.md)
- [2026-09-28-react19-type-baseline](2026-09-28-react19-type-baseline.md)
- [2026-09-28-reference-default-mode](2026-09-28-reference-default-mode.md)
- [2026-09-28-release-audit](2026-09-28-release-audit.md)
- [2026-09-28-site-libraries-seo](2026-09-28-site-libraries-seo.md)
- [2026-09-28-version-cards](2026-09-28-version-cards.md)
- [2026-09-29-apimart-address-editable](2026-09-29-apimart-address-editable.md)
- [2026-09-29-model-identity-merge-and-sora-retirement](2026-09-29-model-identity-merge-and-sora-retirement.md)
- [2026-09-29-production-flow-fixes](2026-09-29-production-flow-fixes.md)
- [2026-09-29-quality-system](2026-09-29-quality-system.md)
- [2026-09-29-stuck-saving-liveness](2026-09-29-stuck-saving-liveness.md)
- [2026-09-30-agent-domain-owners](2026-09-30-agent-domain-owners.md)
- [2026-09-30-generation-failure-truth](2026-09-30-generation-failure-truth.md)
- [2026-09-30-paid-card-per-shot](2026-09-30-paid-card-per-shot.md)
- [2026-09-30-storyboard-outbound-owner](2026-09-30-storyboard-outbound-owner.md)
- [2026-10-01-agent-limits](2026-10-01-agent-limits.md)
- [2026-10-01-generation-result-reasons](2026-10-01-generation-result-reasons.md)
- [2026-10-01-rule-reminders-slimming](2026-10-01-rule-reminders-slimming.md)
- [2026-10-01-tech-stack-line-0.24](2026-10-01-tech-stack-line-0.24.md)
- [2026-10-03-director-3dbox-eval](2026-10-03-director-3dbox-eval.md)
- [2026-10-04-auto-update-check](2026-10-04-auto-update-check.md)
- [2026-10-04-declared-provider-production](2026-10-04-declared-provider-production.md)
- [2026-10-04-director-3dbox-3b-design-card](2026-10-04-director-3dbox-3b-design-card.md)
- [2026-10-04-director-3dbox-assets-a](2026-10-04-director-3dbox-assets-a.md)
- [2026-10-04-director-3dbox-phase3](2026-10-04-director-3dbox-phase3.md)
- [2026-10-04-director-3dbox-phase3a-shell](2026-10-04-director-3dbox-phase3a-shell.md)
- [2026-10-04-director-3dbox-ruler](2026-10-04-director-3dbox-ruler.md)
- [2026-10-04-director-3dbox-s1](2026-10-04-director-3dbox-s1.md)
- [2026-10-04-director-3dbox-s1r3](2026-10-04-director-3dbox-s1r3.md)
- [2026-10-04-director-judge-2a](2026-10-04-director-judge-2a.md)
- [2026-10-04-director-refine-select-to-show](2026-10-04-director-refine-select-to-show.md)
- [2026-10-04-mcp-launcher-relaunch](2026-10-04-mcp-launcher-relaunch.md)
- [2026-10-04-node-quick-actions-batch1](2026-10-04-node-quick-actions-batch1.md)
- [2026-10-04-try-model-async-queued](2026-10-04-try-model-async-queued.md)
- [2026-10-04-unified-undo-design-card](2026-10-04-unified-undo-design-card.md)
- [2026-10-05-agent-aspect-ratio-semantic](2026-10-05-agent-aspect-ratio-semantic.md)
- [2026-10-05-agent-error-honesty-and-language](2026-10-05-agent-error-honesty-and-language.md)
- [2026-10-05-canvas-performance-audit](2026-10-05-canvas-performance-audit.md)
- [2026-10-05-direction-check-i18n-money-copy](2026-10-05-direction-check-i18n-money-copy.md)
- [2026-10-05-director-3dbox-3c-design-card](2026-10-05-director-3dbox-3c-design-card.md)
- [2026-10-05-director-compiler-root-cause](2026-10-05-director-compiler-root-cause.md)
- [2026-10-05-director-stage-model-step2](2026-10-05-director-stage-model-step2.md)
- [2026-10-05-director-stage-truth-step1](2026-10-05-director-stage-truth-step1.md)
- [2026-10-05-draft-revision-merge-params](2026-10-05-draft-revision-merge-params.md)
- [2026-10-05-engine-convergence-cut1-step12-design-card](2026-10-05-engine-convergence-cut1-step12-design-card.md)
- [2026-10-05-engine-convergence-cut1-step34-design-card](2026-10-05-engine-convergence-cut1-step34-design-card.md)
- [2026-10-05-experience-iron-laws-batch1](2026-10-05-experience-iron-laws-batch1.md)
- [2026-10-05-grouping-optimization](2026-10-05-grouping-optimization.md)
- [2026-10-05-i18n-money-gate-and-churn-namespace](2026-10-05-i18n-money-gate-and-churn-namespace.md)
- [2026-10-05-mcp-official-sdk](2026-10-05-mcp-official-sdk.md)
- [2026-10-05-nomi-read-task-target](2026-10-05-nomi-read-task-target.md)
- [2026-10-05-paid-card-in-conversation](2026-10-05-paid-card-in-conversation.md)
- [2026-10-05-param-alias-direction-check](2026-10-05-param-alias-direction-check.md)
- [2026-10-05-parameter-admission-direction-check](2026-10-05-parameter-admission-direction-check.md)
- [2026-10-05-self-written-and-rewrite-trigger](2026-10-05-self-written-and-rewrite-trigger.md)
- [2026-10-05-storyboard-plan-direction-check](2026-10-05-storyboard-plan-direction-check.md)
- [2026-10-05-storyboard-plan-single-owner](2026-10-05-storyboard-plan-single-owner.md)
- [2026-10-05-storyboard-ratio-and-merge](2026-10-05-storyboard-ratio-and-merge.md)
- [2026-10-05-storyboard-row-popups-direction-check](2026-10-05-storyboard-row-popups-direction-check.md)
- [2026-10-05-storyboard-table-structure](2026-10-05-storyboard-table-structure.md)
- [2026-10-05-truthful-failure-copy](2026-10-05-truthful-failure-copy.md)
- [2026-10-05-try-model-submit-budget](2026-10-05-try-model-submit-budget.md)
- [2026-10-06-agent-feedback-batch](2026-10-06-agent-feedback-batch.md)
- [2026-10-06-agent-runtime-lazy-load](2026-10-06-agent-runtime-lazy-load.md)
- [2026-10-06-anchored-popover-focus-direction-check](2026-10-06-anchored-popover-focus-direction-check.md)
- [2026-10-06-claim-release-unsent-attempt-direction-check](2026-10-06-claim-release-unsent-attempt-direction-check.md)
- [2026-10-06-claim-release-unsent-attempt](2026-10-06-claim-release-unsent-attempt.md)
- [2026-10-06-cold-open-direction-check](2026-10-06-cold-open-direction-check.md)
- [2026-10-06-cold-open-perf](2026-10-06-cold-open-perf.md)
- [2026-10-06-director-3dbox-3c-agent-facts-direction-check](2026-10-06-director-3dbox-3c-agent-facts-direction-check.md)
- [2026-10-06-escape-structural-closure](2026-10-06-escape-structural-closure.md)
- [2026-10-06-floating-toolbar-update-loop](2026-10-06-floating-toolbar-update-loop.md)
- [2026-10-06-gate-family-direction-check](2026-10-06-gate-family-direction-check.md)
- [2026-10-06-grouping-direction-check](2026-10-06-grouping-direction-check.md)
- [2026-10-06-grouping-interaction-design](2026-10-06-grouping-interaction-design.md)
- [2026-10-06-mcp-gate-receipt-sealed-revision](2026-10-06-mcp-gate-receipt-sealed-revision.md)
- [2026-10-06-node-quick-actions-round2-direction-check](2026-10-06-node-quick-actions-round2-direction-check.md)
- [2026-10-06-open-mount](2026-10-06-open-mount.md)
- [2026-10-06-open-render](2026-10-06-open-render.md)
- [2026-10-06-reference-upload-channel](2026-10-06-reference-upload-channel.md)
- [2026-10-06-storyboard-batch-select](2026-10-06-storyboard-batch-select.md)
- [2026-10-06-storyboard-editor-portal-focus-direction-check](2026-10-06-storyboard-editor-portal-focus-direction-check.md)
- [2026-10-06-storyboard-reuse-canvas-composer](2026-10-06-storyboard-reuse-canvas-composer.md)
- [2026-10-06-storyboard-reuse-direction-check](2026-10-06-storyboard-reuse-direction-check.md)
- [2026-10-06-test-routing](2026-10-06-test-routing.md)
- [2026-10-06-upscale-capability-design-card](2026-10-06-upscale-capability-design-card.md)
- [2026-10-06-version-cards-direction-check](2026-10-06-version-cards-direction-check.md)
- [2026-10-06-version-cards-reconcile](2026-10-06-version-cards-reconcile.md)
- [2026-10-06-windows-legacy-file-identity-direction-check](2026-10-06-windows-legacy-file-identity-direction-check.md)
- [2026-10-06-windows-legacy-file-identity](2026-10-06-windows-legacy-file-identity.md)
- [2026-10-07-agent-receipts-from-landing-direction-check](2026-10-07-agent-receipts-from-landing-direction-check.md)
- [2026-10-07-agent-receipts-from-landing](2026-10-07-agent-receipts-from-landing.md)
- [2026-10-07-autosave-keeps-rename-direction-check](2026-10-07-autosave-keeps-rename-direction-check.md)
- [2026-10-07-autosave-keeps-rename](2026-10-07-autosave-keeps-rename.md)
- [2026-10-07-canvas-landing-direction-check](2026-10-07-canvas-landing-direction-check.md)
- [2026-10-07-deleted-node-keeps-arriving-outcome](2026-10-07-deleted-node-keeps-arriving-outcome.md)
- [2026-10-07-director-ual-mannequin](2026-10-07-director-ual-mannequin.md)
- [2026-10-07-director-viewport-direction-check](2026-10-07-director-viewport-direction-check.md)
- [2026-10-07-external-write-keeps-landed](2026-10-07-external-write-keeps-landed.md)
- [2026-10-07-ledger-one-file-per-entry](2026-10-07-ledger-one-file-per-entry.md)
- [2026-10-07-money-copy-truth](2026-10-07-money-copy-truth.md)
- [2026-10-07-quit-teardown](2026-10-07-quit-teardown.md)
- [2026-10-07-rc-ref-guard-first](2026-10-07-rc-ref-guard-first.md)
- [2026-10-07-run-pausing-settles](2026-10-07-run-pausing-settles.md)
- [2026-10-07-spend-card-references-one-owner-direction-check](2026-10-07-spend-card-references-one-owner-direction-check.md)
- [2026-10-07-spend-card-references-one-owner](2026-10-07-spend-card-references-one-owner.md)
- [2026-10-07-undo-keeps-landed-results](2026-10-07-undo-keeps-landed-results.md)
- [2026-10-08-canvas-handles](2026-10-08-canvas-handles.md)
- [2026-10-08-canvas-landing-explicit-delete](2026-10-08-canvas-landing-explicit-delete.md)
- [2026-10-08-credential-offline-visible](2026-10-08-credential-offline-visible.md)
- [2026-10-08-gate-family-direction-check](2026-10-08-gate-family-direction-check.md)
- [2026-10-08-generation-list-view.door-map](2026-10-08-generation-list-view.door-map.md)
- [2026-10-08-generation-list-view](2026-10-08-generation-list-view.md)
- [2026-10-08-paid-post-single-exit-direction-check](2026-10-08-paid-post-single-exit-direction-check.md)
- [2026-10-08-paid-post-single-exit](2026-10-08-paid-post-single-exit.md)
- [2026-10-08-pending-spend-direction-check](2026-10-08-pending-spend-direction-check.md)
- [2026-10-08-pending-spend-policy-failure-direction-check](2026-10-08-pending-spend-policy-failure-direction-check.md)
- [2026-10-08-pending-spend-presentation-epoch](2026-10-08-pending-spend-presentation-epoch.md)
- [2026-10-08-production-land-first](2026-10-08-production-land-first.md)
- [2026-10-08-quit-drains-single-owner](2026-10-08-quit-drains-single-owner.md)
- [2026-10-08-shell-redesign](2026-10-08-shell-redesign.md)
- [2026-10-08-shutdown-silent-save](2026-10-08-shutdown-silent-save.md)
- [2026-10-08-spend-walks-direction-check](2026-10-08-spend-walks-direction-check.md)
- [2026-10-08-test-temp-cleanup](2026-10-08-test-temp-cleanup.md)
- [2026-10-08-text-node-structure](2026-10-08-text-node-structure.md)
- [2026-10-08-update-reminder](2026-10-08-update-reminder.md)
- [2026-10-08-vocab-gate-release-base](2026-10-08-vocab-gate-release-base.md)
- [2026-10-09-clip-drop-zoom](2026-10-09-clip-drop-zoom.md)
- [2026-10-09-clip-gesture-ownership](2026-10-09-clip-gesture-ownership.md)
- [2026-10-09-mcp-host-migration-review-direction-check](2026-10-09-mcp-host-migration-review-direction-check.md)
- [2026-10-09-mcp-host-migration](2026-10-09-mcp-host-migration.md)
- [2026-10-09-prepush-hardening](2026-10-09-prepush-hardening.md)
- [2026-10-09-shell-agent-recall-direction-check](2026-10-09-shell-agent-recall-direction-check.md)
- [2026-10-09-video-node-next](2026-10-09-video-node-next.md)
- [2026-10-10-docs-site](2026-10-10-docs-site.md)
- [2026-10-10-edge-validation-all-entries](2026-10-10-edge-validation-all-entries.md)
- [2026-10-10-empty-node-ratios](2026-10-10-empty-node-ratios.md)
- [2026-10-10-group-header-board-parity](2026-10-10-group-header-board-parity.md)
- [2026-10-10-mcp-migration-consent-and-leftovers-direction-check](2026-10-10-mcp-migration-consent-and-leftovers-direction-check.md)
- [2026-10-10-script-network-retry-direction-check](2026-10-10-script-network-retry-direction-check.md)
- [2026-10-10-spend-arbiter](2026-10-10-spend-arbiter.md)
- [2026-10-10-video-clip-direct](2026-10-10-video-clip-direct.md)
- [2026-10-11-canvas-ux-8-issues](2026-10-11-canvas-ux-8-issues.md)
- [2026-10-11-clip-reference](2026-10-11-clip-reference.md)
- [2026-10-11-contextual-node-guidance](2026-10-11-contextual-node-guidance.md)
- [2026-10-11-frame-capture-reference](2026-10-11-frame-capture-reference.md)
- [2026-10-11-node-guidance-direction-check](2026-10-11-node-guidance-direction-check.md)
- [2026-10-11-video-edit-production](2026-10-11-video-edit-production.md)
- [2026-10-12-agent-permission-two-tiers](2026-10-12-agent-permission-two-tiers.md)
- [2026-10-12-canvas-agent-collaboration](2026-10-12-canvas-agent-collaboration.md)
- [2026-10-12-inline-whiteboard](2026-10-12-inline-whiteboard.md)
- [2026-10-12-media-feedback-agent-design-card](2026-10-12-media-feedback-agent-design-card.md)
- [2026-10-12-node-timeline-direction-check](2026-10-12-node-timeline-direction-check.md)
- [2026-10-12-node-timeline-toolbar](2026-10-12-node-timeline-toolbar.md)
- [2026-10-12-reference-entry](2026-10-12-reference-entry.md)
- [2026-10-12-storyboard-plan-open-virtualization](2026-10-12-storyboard-plan-open-virtualization.md)
- [2026-10-16-async-result-retrieval](2026-10-16-async-result-retrieval.md)
- [2026-10-16-canvas-image-preview-contract](2026-10-16-canvas-image-preview-contract.md)
- [2026-10-16-canvas-projection-identity](2026-10-16-canvas-projection-identity.md)
- [2026-10-16-custom-relay-wire-model](2026-10-16-custom-relay-wire-model.md)
- [2026-10-16-director-3dbox-acceptance-fixes-direction-check](2026-10-16-director-3dbox-acceptance-fixes-direction-check.md)
- [2026-10-16-director-3dbox-produce-design-card](2026-10-16-director-3dbox-produce-design-card.md)
- [2026-10-16-director-3dbox-sole-director-direction-check](2026-10-16-director-3dbox-sole-director-direction-check.md)
- [2026-10-16-director-editor-persistence-direction-check](2026-10-16-director-editor-persistence-direction-check.md)
- [2026-10-16-director-preview-stale-gate-direction-check](2026-10-16-director-preview-stale-gate-direction-check.md)
- [2026-10-16-director-produce-direction-check](2026-10-16-director-produce-direction-check.md)
- [2026-10-16-manuscript-plan-own-run](2026-10-16-manuscript-plan-own-run.md)
- [2026-10-16-storyboard-plan-windowing](2026-10-16-storyboard-plan-windowing.md)
- [2026-10-17-telemetry-perf-buckets](2026-10-17-telemetry-perf-buckets.md)
- [2026-10-18-design-lab-macos-ci](2026-10-18-design-lab-macos-ci.md)
- [2026-10-18-null-optional-params](2026-10-18-null-optional-params.md)
- [2026-10-18-shot-table-node](2026-10-18-shot-table-node.md)
- [2026-10-19-agent-read-shot-table](2026-10-19-agent-read-shot-table.md)
- [2026-10-19-composer-b3](2026-10-19-composer-b3.md)
- [2026-10-19-creation-ai-rewrite](2026-10-19-creation-ai-rewrite.md)
- [2026-10-19-deconstruct-transcribe-leg-direction-check](2026-10-19-deconstruct-transcribe-leg-direction-check.md)
- [2026-10-19-deconstruct-transcribe-leg](2026-10-19-deconstruct-transcribe-leg.md)
- [2026-10-19-research-and-metrics-in-flow](2026-10-19-research-and-metrics-in-flow.md)
- [2026-10-21-director-reference-attach-direction-check](2026-10-21-director-reference-attach-direction-check.md)
- [2026-10-21-director-reference-attach](2026-10-21-director-reference-attach.md)
- [2026-10-21-mcp-close-defects-direction-check](2026-10-21-mcp-close-defects-direction-check.md)
- [2026-10-21-mcp-close-defects](2026-10-21-mcp-close-defects.md)
- [2026-10-21-project-library-async](2026-10-21-project-library-async.md)
- [2026-10-21-project-library-direction-check](2026-10-21-project-library-direction-check.md)
- [2026-10-21-select-to-iterate](2026-10-21-select-to-iterate.md)
- [2026-10-21-text-tasks-to-pi-ai](2026-10-21-text-tasks-to-pi-ai.md)
- [2026-10-22-drag-group-frame](2026-10-22-drag-group-frame.md)
- [2026-10-22-focus-keeps-composer-visible](2026-10-22-focus-keeps-composer-visible.md)
- [2026-10-22-landing-defaults](2026-10-22-landing-defaults.md)
- [2026-10-22-mcp-close-residuals](2026-10-22-mcp-close-residuals.md)
- [2026-10-22-packaged-smoke-promise-collected](2026-10-22-packaged-smoke-promise-collected.md)
- [2026-10-22-poll-reupload](2026-10-22-poll-reupload.md)
- [2026-10-22-project-library-gc-race](2026-10-22-project-library-gc-race.md)
- [2026-10-22-redact-owner](2026-10-22-redact-owner.md)
- [2026-10-22-reference-leak-hotfix](2026-10-22-reference-leak-hotfix.md)
- [2026-10-22-retrieval-stage-error-class](2026-10-22-retrieval-stage-error-class.md)
- [2026-10-22-video-ratio-default-owner](2026-10-22-video-ratio-default-owner.md)
- [2026-10-22-walk-verify-build](2026-10-22-walk-verify-build.md)
- [2026-10-23-d2-pointer-spend-card](2026-10-23-d2-pointer-spend-card.md)
- [2026-10-23-nightly-stock-red-triage](2026-10-23-nightly-stock-red-triage.md)
- [2026-10-23-project-delete-to-trash](2026-10-23-project-delete-to-trash.md)
- [2026-10-23-skill-prompt-library-layout](2026-10-23-skill-prompt-library-layout.md)
- [2026-10-23-vendor-scoped-model-id](2026-10-23-vendor-scoped-model-id.md)
- [2026-10-24-asset-library-delete-selected](2026-10-24-asset-library-delete-selected.md)
- [2026-10-24-director-produce-tone-direction-check](2026-10-24-director-produce-tone-direction-check.md)
- [2026-10-24-export-probe-failure](2026-10-24-export-probe-failure.md)
- [2026-10-24-push-gate-ci](2026-10-24-push-gate-ci.md)
- [2026-10-25-agent-context-selection-paging-design-card](2026-10-25-agent-context-selection-paging-design-card.md)
- [2026-10-25-agent-reference-upload-scope](2026-10-25-agent-reference-upload-scope.md)
- [2026-10-25-canvas-mode-follows-inputs](2026-10-25-canvas-mode-follows-inputs.md)
- [2026-10-25-director-walk-ref-delete](2026-10-25-director-walk-ref-delete.md)
- [2026-10-25-filesize-gate-formatted-lines](2026-10-25-filesize-gate-formatted-lines.md)
- [2026-10-25-headless-reference-key-projection](2026-10-25-headless-reference-key-projection.md)
- [2026-10-25-intake-radar-mac](2026-10-25-intake-radar-mac.md)
- [2026-10-25-model-facing-tool-checklist](2026-10-25-model-facing-tool-checklist.md)
- [2026-10-25-outbound-ref-url](2026-10-25-outbound-ref-url.md)
- [2026-10-25-paid-judge-url-compare](2026-10-25-paid-judge-url-compare.md)
- [2026-10-25-video-ratio-tail](2026-10-25-video-ratio-tail.md)
- [2026-10-26-agent-capability-roadmap](2026-10-26-agent-capability-roadmap.md)
- [2026-10-26-onboarding-honest-probe](2026-10-26-onboarding-honest-probe.md)
- [2026-10-27-agent-composer-focus](2026-10-27-agent-composer-focus.md)
- [2026-10-27-agent-persona](2026-10-27-agent-persona.md)
- [2026-10-27-browser-extract-grant](2026-10-27-browser-extract-grant.md)
- [2026-10-27-catalog-dead-model-and-identity](2026-10-27-catalog-dead-model-and-identity.md)
- [2026-10-27-composer-upload-connect](2026-10-27-composer-upload-connect.md)
- [2026-10-27-composer-walk-b3](2026-10-27-composer-walk-b3.md)
- [2026-10-27-deconstruct-cancel](2026-10-27-deconstruct-cancel.md)
- [2026-10-27-image-size-direction-check](2026-10-27-image-size-direction-check.md)
- [2026-10-27-import-transcode](2026-10-27-import-transcode.md)
- [2026-10-27-lane-task-no-money](2026-10-27-lane-task-no-money.md)
- [2026-10-27-provider-onboarding-237](2026-10-27-provider-onboarding-237.md)
- [2026-10-27-shot-scope-undecided-direction-check](2026-10-27-shot-scope-undecided-direction-check.md)
- [2026-10-27-shot-scope-undecided](2026-10-27-shot-scope-undecided.md)
- [2026-10-27-splash-skip-under-topbar](2026-10-27-splash-skip-under-topbar.md)
- [2026-10-27-ui-money-amounts](2026-10-27-ui-money-amounts.md)
- [2026-10-27-unknown-param-keys](2026-10-27-unknown-param-keys.md)
- [2026-10-27-vendor-quote-provenance](2026-10-27-vendor-quote-provenance.md)
- [2026-10-27-vision-capability-declared](2026-10-27-vision-capability-declared.md)
- [2026-10-27-walk-quiet](2026-10-27-walk-quiet.md)
- [2026-10-27-whiteboard-finish](2026-10-27-whiteboard-finish.md)
- [2026-10-28-contracts-speed](2026-10-28-contracts-speed.md)
- [2026-10-28-process-tiering](2026-10-28-process-tiering.md)
- [2026-10-28-short-film-walk](2026-10-28-short-film-walk.md)
- [2026-10-28-sync-landing-not-unknown](2026-10-28-sync-landing-not-unknown.md)
- [2026-10-28-test-temp-reclaim](2026-10-28-test-temp-reclaim.md)
- [2026-10-29-director-layer-in-page.direction-check](2026-10-29-director-layer-in-page.direction-check.md)
- [2026-10-29-director-layer-in-page](2026-10-29-director-layer-in-page.md)
- [2026-10-29-installer-keep-user-files](2026-10-29-installer-keep-user-files.md)
- [2026-10-29-page-layer-tenant-state.direction-check](2026-10-29-page-layer-tenant-state.direction-check.md)
- [2026-10-29-project-location-owner.direction-check](2026-10-29-project-location-owner.direction-check.md)
- [2026-10-29-project-location-owner](2026-10-29-project-location-owner.md)
- [2026-10-29-ready-timeout-fixtures-direction-check](2026-10-29-ready-timeout-fixtures-direction-check.md)
- [2026-10-29-ready-timeout-fixtures](2026-10-29-ready-timeout-fixtures.md)
- [2026-10-29-release-safety-net](2026-10-29-release-safety-net.md)
- [2026-10-29-tool-schema-portable.direction-check](2026-10-29-tool-schema-portable.direction-check.md)
- [2026-10-29-tool-schema-portable](2026-10-29-tool-schema-portable.md)
- [2026-10-29-view-parity-cut1](2026-10-29-view-parity-cut1.md)
- [2026-10-29-view-parity.direction-check](2026-10-29-view-parity.direction-check.md)
- [2026-10-29-whiteboard-cleanup-census](2026-10-29-whiteboard-cleanup-census.md)
- [2026-10-29-whiteboard-session-lifecycle.direction-check](2026-10-29-whiteboard-session-lifecycle.direction-check.md)
- [2026-10-29-whiteboard-session-lifecycle](2026-10-29-whiteboard-session-lifecycle.md)
- [2026-10-30-jank-prevention-cut1](2026-10-30-jank-prevention-cut1.md)
- [2026-10-30-previz-ruler](2026-10-30-previz-ruler.md)
- [2026-10-30-project-save-draft-contract](2026-10-30-project-save-draft-contract.md)
- [2026-10-30-relay-video-onboarding](2026-10-30-relay-video-onboarding.md)
- [2026-10-30-try-model-intent-lock](2026-10-30-try-model-intent-lock.md)
- [2026-10-30-typecheck-selector-js](2026-10-30-typecheck-selector-js.md)
- [2026-10-30-walk-absence-attribution](2026-10-30-walk-absence-attribution.md)
- [2026-10-31-asset-relay-expiry-cleanup](2026-10-31-asset-relay-expiry-cleanup.md)
- [2026-10-31-canvas-detail-admission](2026-10-31-canvas-detail-admission.md)
- [2026-10-31-generation-idle-work](2026-10-31-generation-idle-work.md)
- [2026-10-31-modal-input-priority](2026-10-31-modal-input-priority.md)
- [2026-10-31-run-retrieval-recovery](2026-10-31-run-retrieval-recovery.md)
- [2026-11-01-feedback-delivery](2026-11-01-feedback-delivery.md)
- [2026-11-01-reference-link-delivery](2026-11-01-reference-link-delivery.md)
- [2026-11-01-remove-missing-project-card](2026-11-01-remove-missing-project-card.md)
- [2026-11-02-feedback-followups.direction-check](2026-11-02-feedback-followups.direction-check.md)
- [2026-11-02-feedback-followups](2026-11-02-feedback-followups.md)
- [2026-11-02-generation-lock-exit.direction-check](2026-11-02-generation-lock-exit.direction-check.md)
- [2026-11-02-generation-lock-exit](2026-11-02-generation-lock-exit.md)
- [2026-11-04-preview-narrow-panels](2026-11-04-preview-narrow-panels.md)
- [2026-11-04-protection-exit-question](2026-11-04-protection-exit-question.md)
- [2026-11-04-spend-confirm-first-open](2026-11-04-spend-confirm-first-open.md)
- [2026-11-05-mcp-model-usability](2026-11-05-mcp-model-usability.md)
- [2026-11-07-agent-param-eval](2026-11-07-agent-param-eval.md)
- [2026-11-07-agent-tool-failure-boundary.direction-check](2026-11-07-agent-tool-failure-boundary.direction-check.md)
- [2026-11-07-agent-tool-failure-boundary](2026-11-07-agent-tool-failure-boundary.md)
- [2026-11-07-agent-verbatim-prompt](2026-11-07-agent-verbatim-prompt.md)
- [2026-11-07-catalog-audio-text](2026-11-07-catalog-audio-text.md)
- [2026-11-07-catalog-media-rest](2026-11-07-catalog-media-rest.md)
- [2026-11-07-catalog-media](2026-11-07-catalog-media.md)
- [2026-11-07-pr-body-check-split](2026-11-07-pr-body-check-split.md)
- [2026-11-07-prompt-outbound-description](2026-11-07-prompt-outbound-description.md)
- [2026-11-07-release-core-compare](2026-11-07-release-core-compare.md)
- [2026-11-07-shot-result-ownership.direction-check](2026-11-07-shot-result-ownership.direction-check.md)
- [2026-11-07-shot-result-ownership](2026-11-07-shot-result-ownership.md)
- [2026-11-07-tts-save-expected-kind](2026-11-07-tts-save-expected-kind.md)
- [2026-11-08-agent-model-variant-options](2026-11-08-agent-model-variant-options.md)
- [2026-11-08-generation-request-chain](2026-11-08-generation-request-chain.md)
- [2026-11-08-model-surfaces-board](2026-11-08-model-surfaces-board.md)
- [2026-11-08-reference-mode-projection](2026-11-08-reference-mode-projection.md)
- [2026-11-09-a4d-deferred-entries](2026-11-09-a4d-deferred-entries.md)
- [2026-11-09-agent-auto-model-drafting](2026-11-09-agent-auto-model-drafting.md)
- [2026-11-09-agent-conversation-stick-to-bottom](2026-11-09-agent-conversation-stick-to-bottom.md)
- [2026-11-09-agent-turn-budget](2026-11-09-agent-turn-budget.md)
- [2026-11-09-ci-external-download-cache](2026-11-09-ci-external-download-cache.md)
- [2026-11-09-dispatch-check-shift-left](2026-11-09-dispatch-check-shift-left.md)
- [2026-11-09-gen-chain-s2a](2026-11-09-gen-chain-s2a.md)
- [2026-11-09-main-checkout-follow](2026-11-09-main-checkout-follow.md)
- [2026-11-09-min-window-dialog-clip](2026-11-09-min-window-dialog-clip.md)
- [2026-11-09-model-params-write-time](2026-11-09-model-params-write-time.md)
- [2026-11-09-multi-result-landing](2026-11-09-multi-result-landing.md)
- [2026-11-09-nightly-summary-closure](2026-11-09-nightly-summary-closure.md)
- [2026-11-09-reference-assembly-boundary](2026-11-09-reference-assembly-boundary.md)
- [2026-11-09-rules-three-layer-landing](2026-11-09-rules-three-layer-landing.md)
- [2026-11-09-text-selection-action](2026-11-09-text-selection-action.md)
- [2026-11-12-gen-landing-stall-cut1](2026-11-12-gen-landing-stall-cut1.md)
- [2026-11-12-mode-from-inputs](2026-11-12-mode-from-inputs.md)
- [2026-11-12-mode-params-owner](2026-11-12-mode-params-owner.md)
- [2026-11-13-outbound-address-layer-delete](2026-11-13-outbound-address-layer-delete.md)
- [2026-11-13-save-hotpath-safe-subset](2026-11-13-save-hotpath-safe-subset.md)
- [2026-11-13-save-no-lost-work](2026-11-13-save-no-lost-work.md)
- [2026-11-13-telemetry-refine](2026-11-13-telemetry-refine.md)
- [2026-11-14-agent-form-restructure](2026-11-14-agent-form-restructure.md)
- [2026-11-14-mode-input-check](2026-11-14-mode-input-check.md)
- [2026-11-15-agent-intent-landing](2026-11-15-agent-intent-landing.md)
- [2026-11-15-archetype-bypass-guards](2026-11-15-archetype-bypass-guards.md)
- [2026-11-15-archetype-single-entry](2026-11-15-archetype-single-entry.md)
- [2026-11-15-archetype-wire-defaults-runtime](2026-11-15-archetype-wire-defaults-runtime.md)
- [2026-11-15-archetype-wrong-today](2026-11-15-archetype-wrong-today.md)
- [2026-11-15-onboarding-board](2026-11-15-onboarding-board.md)
- [2026-11-15-paid-rehearsal](2026-11-15-paid-rehearsal.md)
- [2026-11-15-spend-ask-split](2026-11-15-spend-ask-split.md)
- [2026-11-15-tests-off-real-capability-dir](2026-11-15-tests-off-real-capability-dir.md)
- [2026-11-15-verify-driver](2026-11-15-verify-driver.md)
- [2026-11-16-agent-writes-params-seam](2026-11-16-agent-writes-params-seam.md)
- [2026-11-16-external-agent-gate-reach-confirm](2026-11-16-external-agent-gate-reach-confirm.md)
- [2026-11-17-agent-selection-one-home](2026-11-17-agent-selection-one-home.md)
- [2026-11-17-asset-liveness-scan](2026-11-17-asset-liveness-scan.md)
- [2026-11-17-asset-version-structural](2026-11-17-asset-version-structural.md)
- [2026-11-17-bar-yield-measure-drawn](2026-11-17-bar-yield-measure-drawn.md)
- [2026-11-17-cost-step1-estimate](2026-11-17-cost-step1-estimate.md)
- [2026-11-17-declaration-one-home](2026-11-17-declaration-one-home.md)
- [2026-11-17-generation-scope-one-home](2026-11-17-generation-scope-one-home.md)
- [2026-11-17-hosting-setting-only](2026-11-17-hosting-setting-only.md)
- [2026-11-17-model-name-one-home](2026-11-17-model-name-one-home.md)
- [2026-11-17-param-value-type](2026-11-17-param-value-type.md)
- [2026-11-17-remove-node-lock](2026-11-17-remove-node-lock.md)
- [2026-11-17-shot-jobs-one-home](2026-11-17-shot-jobs-one-home.md)
- [2026-11-17-unverified-usable](2026-11-17-unverified-usable.md)
- [2026-11-18-failure-classify-one-home](2026-11-18-failure-classify-one-home.md)
- [2026-11-20-approval-one-home](2026-11-20-approval-one-home.md)
- [2026-11-20-asset-source-one-home](2026-11-20-asset-source-one-home.md)
- [2026-11-20-retry-one-home](2026-11-20-retry-one-home.md)
- [2026-11-21-gate-judgement-gaps](2026-11-21-gate-judgement-gaps.md)
- [2026-11-21-generation-assembly-one-door](2026-11-21-generation-assembly-one-door.md)
- [2026-11-21-prompt-editor-remount](2026-11-21-prompt-editor-remount.md)
- [2026-11-22-dialog-shell-library](2026-11-22-dialog-shell-library.md)
- [2026-11-22-gen-chain-s4](2026-11-22-gen-chain-s4.md)
- [2026-11-22-gpt6-responses](2026-11-22-gpt6-responses.md)
- [2026-11-22-model-meta-declaration](2026-11-22-model-meta-declaration.md)
- [2026-11-22-nomi-entry-topbar](2026-11-22-nomi-entry-topbar.md)
- [2026-11-22-test-world-owner-only](2026-11-22-test-world-owner-only.md)
- [2026-11-23-agent-turn-generation-hold.direction-check](2026-11-23-agent-turn-generation-hold.direction-check.md)
- [2026-11-23-fa-generation](2026-11-23-fa-generation.md)
- [2026-11-24-bounded-cache-lru](2026-11-24-bounded-cache-lru.md)
- [2026-11-24-ci-annotation-platform-noise](2026-11-24-ci-annotation-platform-noise.md)
- [2026-11-24-ci-contracts-worktree-immutability.direction-check](2026-11-24-ci-contracts-worktree-immutability.direction-check.md)
- [2026-11-24-ci-contracts-worktree-immutability](2026-11-24-ci-contracts-worktree-immutability.md)
- [2026-11-24-concurrency-and-file-lease-lock](2026-11-24-concurrency-and-file-lease-lock.md)
- [2026-11-24-fa-step2-rw-and-u2-1](2026-11-24-fa-step2-rw-and-u2-1.md)
- [2026-11-24-fc-declared-provider-and-wan-handles](2026-11-24-fc-declared-provider-and-wan-handles.md)
- [2026-11-24-fc-media-and-lane-timeout-hierarchy](2026-11-24-fc-media-and-lane-timeout-hierarchy.md)
- [2026-11-24-floating-ui-outside-press](2026-11-24-floating-ui-outside-press.md)
- [2026-11-24-k-qa-short-copy](2026-11-24-k-qa-short-copy.md)
- [2026-11-24-mo-motion-slice1-tokens-and-gate](2026-11-24-mo-motion-slice1-tokens-and-gate.md)
- [2026-11-24-nightly-walk-selector-sync-s2](2026-11-24-nightly-walk-selector-sync-s2.md)
- [2026-11-24-nightly-walkthroughs-n1-n2-and-paid-rehearsal.direction-check](2026-11-24-nightly-walkthroughs-n1-n2-and-paid-rehearsal.direction-check.md)
- [2026-11-24-nightly-walkthroughs-n1-n2-and-paid-rehearsal](2026-11-24-nightly-walkthroughs-n1-n2-and-paid-rehearsal.md)
- [2026-11-24-p-retry-policy](2026-11-24-p-retry-policy.md)
- [2026-11-24-t5-onboarding-s6](2026-11-24-t5-onboarding-s6.md)
- [2026-11-24-t5-onboarding-s7a](2026-11-24-t5-onboarding-s7a.md)
- [2026-11-24-t5-onboarding-s7b](2026-11-24-t5-onboarding-s7b.md)
- [2026-11-24-t6a-model-settings-direction-check](2026-11-24-t6a-model-settings-direction-check.md)
- [2026-11-24-t6a-settings-models-and-policy](2026-11-24-t6a-settings-models-and-policy.md)
- [2026-11-24-t8-raw-rename-to-jsonfile](2026-11-24-t8-raw-rename-to-jsonfile.md)
- [2026-11-24-token-semantic-soft-tint-guard](2026-11-24-token-semantic-soft-tint-guard.md)
- [2026-11-24-u2-paid-submission-recovery-verification](2026-11-24-u2-paid-submission-recovery-verification.md)
- [2026-11-24-u2-paid-submission-recovery](2026-11-24-u2-paid-submission-recovery.md)
- [2026-11-24-unified-undo-history](2026-11-24-unified-undo-history.md)
- [2026-11-24-ux-simple-canvas-ux1-direction-check](2026-11-24-ux-simple-canvas-ux1-direction-check.md)
- [2026-11-24-ux-simple-canvas-ux1](2026-11-24-ux-simple-canvas-ux1.md)
- [2026-11-24-ux-simple-preview-ux3](2026-11-24-ux-simple-preview-ux3.md)
- [2026-11-24-ux-simple-storyboard-actions](2026-11-24-ux-simple-storyboard-actions.md)
- [2026-11-24-ux-simple-ux6-direction-check](2026-11-24-ux-simple-ux6-direction-check.md)
- [2026-11-24-ux-simple-ux6](2026-11-24-ux-simple-ux6.md)
- [2026-11-24-validation-scope-fetch-retry](2026-11-24-validation-scope-fetch-retry.md)
- [2026-11-25-canvas-toolbar-more-menu-occlusion](2026-11-25-canvas-toolbar-more-menu-occlusion.md)
- [2026-11-25-nightly-walk-selector-sync-s10](2026-11-25-nightly-walk-selector-sync-s10.md)
- [2026-11-25-nightly-walk-selector-sync-s11](2026-11-25-nightly-walk-selector-sync-s11.md)
- [2026-11-25-nightly-walk-selector-sync-s12](2026-11-25-nightly-walk-selector-sync-s12.md)
- [2026-11-25-nightly-walk-selector-sync-s3](2026-11-25-nightly-walk-selector-sync-s3.md)
- [2026-11-25-nightly-walk-selector-sync-s4](2026-11-25-nightly-walk-selector-sync-s4.md)
- [2026-11-25-nightly-walk-selector-sync-s5](2026-11-25-nightly-walk-selector-sync-s5.md)
- [2026-11-25-nightly-walk-selector-sync-s6](2026-11-25-nightly-walk-selector-sync-s6.md)
- [2026-11-25-nightly-walk-selector-sync-s7](2026-11-25-nightly-walk-selector-sync-s7.md)
- [2026-11-25-nightly-walk-selector-sync-s8](2026-11-25-nightly-walk-selector-sync-s8.md)
- [2026-11-25-nightly-walk-selector-sync-s9](2026-11-25-nightly-walk-selector-sync-s9.md)
- [2026-11-26-apimart-price-keys-direction-check](2026-11-26-apimart-price-keys-direction-check.md)
- [2026-11-26-apimart-price-keys](2026-11-26-apimart-price-keys.md)
- [2026-11-26-direction-check-board-diff](2026-11-26-direction-check-board-diff.md)
- [2026-11-26-direction-check-model-settings-surface](2026-11-26-direction-check-model-settings-surface.md)
- [2026-11-26-direction-check-spend-confirm-title](2026-11-26-direction-check-spend-confirm-title.md)
- [2026-11-26-layer-split](2026-11-26-layer-split.md)
- [2026-11-26-sample-mode](2026-11-26-sample-mode.md)
- [2026-11-27-direction-check-board-claim-push-stage](2026-11-27-direction-check-board-claim-push-stage.md)
- [2026-11-27-direction-check-board-diff-r3](2026-11-27-direction-check-board-diff-r3.md)
- [2026-11-27-paid-result-recovery-foundation](2026-11-27-paid-result-recovery-foundation.md)
- [2026-11-28-canvas-duplicate-surface-direction-check](2026-11-28-canvas-duplicate-surface-direction-check.md)
- [2026-11-28-canvas-duplicate-surface-guard](2026-11-28-canvas-duplicate-surface-guard.md)
- [2026-11-28-cloudflare-worker-free-cpu-budget](2026-11-28-cloudflare-worker-free-cpu-budget.md)
- [2026-11-28-code-smell-census-phase1](2026-11-28-code-smell-census-phase1.md)
- [2026-11-28-direction-check-library-card-actions](2026-11-28-direction-check-library-card-actions.md)
- [2026-11-28-evidence-r2-offload-plan](2026-11-28-evidence-r2-offload-plan.md)
- [2026-11-28-fc-agent-stream-and-param-errors](2026-11-28-fc-agent-stream-and-param-errors.md)
- [2026-11-28-gate-retirement-candidates](2026-11-28-gate-retirement-candidates.md)
- [2026-11-28-legacy-session-format-facts](2026-11-28-legacy-session-format-facts.md)
- [2026-11-28-motion-census-phase1](2026-11-28-motion-census-phase1.md)
- [2026-11-28-q-walk-real-signal](2026-11-28-q-walk-real-signal.md)
- [2026-11-28-selfwritten-network-logging-review](2026-11-28-selfwritten-network-logging-review.md)
- [2026-11-28-sm-durable-atomically](2026-11-28-sm-durable-atomically.md)
- [2026-11-28-task-center-durable-apimart-v2](2026-11-28-task-center-durable-apimart-v2.md)
- [2026-11-28-three-generation-surfaces-parity](2026-11-28-three-generation-surfaces-parity.md)
- [2026-11-28-ux-a3-toast-agent-dock-offset](2026-11-28-ux-a3-toast-agent-dock-offset.md)
- [2026-11-28-ux-a4-defer-first-telemetry-consent](2026-11-28-ux-a4-defer-first-telemetry-consent.md)
- [2026-11-28-ux-a6-preview-inspector-polish](2026-11-28-ux-a6-preview-inspector-polish.md)
- [2026-11-28-ux-a8-library-filter-and-card-actions](2026-11-28-ux-a8-library-filter-and-card-actions.md)
- [2026-11-28-ux-b1-export-cancel-and-resolution](2026-11-28-ux-b1-export-cancel-and-resolution.md)
- [2026-11-28-ux-b3-storyboard-default-aspect](2026-11-28-ux-b3-storyboard-default-aspect.md)
- [2026-11-28-ux-simple-audit-phase1](2026-11-28-ux-simple-audit-phase1.md)
- [2026-12-05-agent-model-thinking](2026-12-05-agent-model-thinking.md)
- [2026-12-05-builtin-reasoning-levels](2026-12-05-builtin-reasoning-levels.md)
- [2026-12-05-retire-old-models](2026-12-05-retire-old-models.md)
- [2026-12-06-site-skill-covers](2026-12-06-site-skill-covers.md)
- [2026-12-06-t-text-preregistration](2026-12-06-t-text-preregistration.md)
- [2026-12-07-site-style-a](2026-12-07-site-style-a.md)
- [2026-12-11-canvas-scope-guard-dispatch-snapshot](2026-12-11-canvas-scope-guard-dispatch-snapshot.md)
- [2026-12-12-foundation-test-reach-direction-check](2026-12-12-foundation-test-reach-direction-check.md)
- [2026-12-12-mcp-project-authoring](2026-12-12-mcp-project-authoring.md)
- [2026-12-13-mcp-real-case-opt](2026-12-13-mcp-real-case-opt.md)
- [direction-check-2026-10-11-document-format-persistence](direction-check-2026-10-11-document-format-persistence.md)
- [2026-12-13-agent-ipc-models-and-error-masking](2026-12-13-agent-ipc-models-and-error-masking.md)
- [2026-12-13-arch-w0a-remote-tristate](2026-12-13-arch-w0a-remote-tristate.md)
- [2026-12-13-arch-w0b-model-facts](2026-12-13-arch-w0b-model-facts.md)
- [2026-12-13-e-edit-slice2b-transcript](2026-12-13-e-edit-slice2b-transcript.md)
- [2026-12-13-meta-rules-wave-a](2026-12-13-meta-rules-wave-a.md)
- [2026-12-13-preview-igpu-stutter](2026-12-13-preview-igpu-stutter.md)
- [2026-12-13-provenance-portal](2026-12-13-provenance-portal.md)
- [2026-12-13-text-wrap-owner](2026-12-13-text-wrap-owner.md)
- [2026-12-13-ui-agent-model-m1-and-inline-error](2026-12-13-ui-agent-model-m1-and-inline-error.md)
- [2026-12-13-ui-settings-and-surface-polish](2026-12-13-ui-settings-and-surface-polish.md)
- [2026-12-15-keyframe-anchor-edges-design-card](2026-12-15-keyframe-anchor-edges-design-card.md)
- [2026-12-15-spend-price-single-owner](2026-12-15-spend-price-single-owner.md)
- [2026-12-16-legacy-spend-ports-inventory](2026-12-16-legacy-spend-ports-inventory.md)
- [2026-12-17-mcp-session-home](2026-12-17-mcp-session-home.md)
- [2026-12-18-agent-task-card-removal](2026-12-18-agent-task-card-removal.md)
- [2026-12-18-progress-by-source](2026-12-18-progress-by-source.md)
- [2026-12-23-export-one-render-path](2026-12-23-export-one-render-path.md)
- [2026-12-23-timeline-look-clips](2026-12-23-timeline-look-clips.md)
- [2026-12-23-timeline-look-states](2026-12-23-timeline-look-states.md)
- [2026-12-24-agent-timeline-tools-flat](2026-12-24-agent-timeline-tools-flat.md)
- [2026-12-24-canvas-text-blocks](2026-12-24-canvas-text-blocks.md)
- [2026-12-24-canvas-text-writing](2026-12-24-canvas-text-writing.md)
- [2026-12-14-seed-audio-1-5](2026-12-14-seed-audio-1-5.md)
- [2026-12-19-task8-gate-decide-id](2026-12-19-task8-gate-decide-id.md)
- [2026-12-20-community-canvas-and-media-requests](2026-12-20-community-canvas-and-media-requests.md)
- [2026-12-20-design-card-h1-composer-container-queries](2026-12-20-design-card-h1-composer-container-queries.md)
- [2026-12-20-design-card-h2-pricing-spend-owner](2026-12-20-design-card-h2-pricing-spend-owner.md)
- [2026-12-20-design-card-h2-project-retire-localstorage](2026-12-20-design-card-h2-project-retire-localstorage.md)
- [2026-12-20-design-card-h2-shot-and-asset-owners](2026-12-20-design-card-h2-shot-and-asset-owners.md)
- [2026-12-20-design-card-spend-run-state-machine](2026-12-20-design-card-spend-run-state-machine.md)
- [2026-12-20-director-popover-modal-guard-direction-check](2026-12-20-director-popover-modal-guard-direction-check.md)
- [2026-12-20-export-self-check](2026-12-20-export-self-check.md)
- [2026-12-20-h4-ci-load-reduction](2026-12-20-h4-ci-load-reduction.md)
- [2026-12-20-h4-ci-throughput-report](2026-12-20-h4-ci-throughput-report.md)
- [2026-12-20-p0-m1-remove-provider-confirm](2026-12-20-p0-m1-remove-provider-confirm.md)
- [2026-12-20-prompt-assist-and-autocomplete](2026-12-20-prompt-assist-and-autocomplete.md)
- [2026-12-20-rough-price-estimate](2026-12-20-rough-price-estimate.md)
- [2026-12-20-self-written-narrowing](2026-12-20-self-written-narrowing.md)
- [2026-12-20-w7-skill-routing-and-tiering](2026-12-20-w7-skill-routing-and-tiering.md)
- [2026-12-21-release-showcase](2026-12-21-release-showcase.md)
- [2026-12-22-agent-actions-from-any-page](2026-12-22-agent-actions-from-any-page.md)
- [2026-12-22-agent-edit-verbs](2026-12-22-agent-edit-verbs.md)
- [2026-12-22-agent-sees-film](2026-12-22-agent-sees-film.md)
- [2026-12-22-canvas-walk-node-hitpoint.direction-check](2026-12-22-canvas-walk-node-hitpoint.direction-check.md)
- [2026-12-22-release-highlights-audit.direction-check](2026-12-22-release-highlights-audit.direction-check.md)
- [2026-12-22-release-nightly-resilience.direction-check](2026-12-22-release-nightly-resilience.direction-check.md)
- [2026-12-22-timeline-single-kernel](2026-12-22-timeline-single-kernel.md)
- [2026-12-23-agent-keeps-creator-words.direction-check](2026-12-23-agent-keeps-creator-words.direction-check.md)
- [2026-12-23-agent-list-models-breaker.direction-check](2026-12-23-agent-list-models-breaker.direction-check.md)
- [2026-12-23-agent-model-index-copy-handle.direction-check](2026-12-23-agent-model-index-copy-handle.direction-check.md)
- [2026-12-23-agent-timeline-no-ask](2026-12-23-agent-timeline-no-ask.md)
- [2026-12-23-agent-trace-g1-g6.direction-check](2026-12-23-agent-trace-g1-g6.direction-check.md)
- [2026-12-23-compaction-summary-output-cap.direction-check](2026-12-23-compaction-summary-output-cap.direction-check.md)
- [2026-12-23-daily-radar-direction-check](2026-12-23-daily-radar-direction-check.md)
- [2026-12-23-draft-shots-no-self-redirect.direction-check](2026-12-23-draft-shots-no-self-redirect.direction-check.md)
- [2026-12-23-h5-window-navigation-direction-check](2026-12-23-h5-window-navigation-direction-check.md)
- [2026-12-23-lane-first-response](2026-12-23-lane-first-response.md)
- [2026-12-23-release-notes-pr-audit.direction-check](2026-12-23-release-notes-pr-audit.direction-check.md)
- [2026-12-23-timeline-follow-shot](2026-12-23-timeline-follow-shot.md)
- [2026-12-23-timeline-keep-unknown](2026-12-23-timeline-keep-unknown.md)
- [2026-12-24-canvas-import-connect-direction-check](2026-12-24-canvas-import-connect-direction-check.md)
- [2026-12-24-chosen-model-is-sent](2026-12-24-chosen-model-is-sent.md)
- [2026-12-25-design-lab-change-review](2026-12-25-design-lab-change-review.md)
- [2026-12-25-metaso-image-uuid-key](2026-12-25-metaso-image-uuid-key.md)
- [2026-12-25-preview-layers-by-row](2026-12-25-preview-layers-by-row.md)
