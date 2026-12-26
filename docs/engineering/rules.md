<!-- 本文件由 scripts/gen-rules-view.mjs 从 docs/engineering/rules.json 生成，请勿手改。 -->

# 规则登记表（视图）

> 正本是 `rules.json`，这里只是好读的版本。改规则改 `rules.json`，再跑 `node scripts/gen-rules-view.mjs`。
> 旧编号（R# / D# / PB# 等）写在每条的「旧号」列，`check:rule-aliases` 保证任何引用都解析得到。为什么有这条：`rule-evidence.md` 同名节。

## 常驻（CLAUDE.md 里就有）（10 条）

| 编号 | 旧号 | 规则 | 防的病 | 执行点 | 负责 | 复查 | 删除条件 |
|---|---|---|---|---|---|---|---|
| P0 只写我们独有的，源头无错优先 | P4 R5.3 R20 | 领域本身（分镜、镜头与制作流程、画布、素材、花钱语义，清单 `docs/engineering/self-written.json`）才自写，通用能力接现成库或标准，自写必登记，理由只认领域约束；与供应商解耦，断层用既有组件补齐。改动先做**源头无错**：认准唯一主人，让错误状态、重复渲染、双轨分叉造不出来，不拿下游报错或重试顶替。 | agent 默认爱造轮子；通用能力被写成供应商专用 | gate:check:self-written(新增未认领模块 + 评估到期真拦、最多续一次 + 已替换要删登记)；gate:scripts/check-direction-trailer.mjs(自写登记 30 天内第 2 个 fix 要带点名该登记的复盘)；coordinator-tool:scripts/self-written-review.mjs(排版本计划时跑，到期清单给用户看)；gate:check:pr-judgement(先查别人：新增或改动自写登记表必查 ≥3 条出处)；hook:self-check(先查别人块) | 协调会话 | 2027-03-10 | check:self-written 完全表达它 |
| P1 加新必删旧，单源演进 | R1 R10 R23 R14.1 R14.2 | 新实现同提交删旧，不留并行版与 fallback；删前先答老用户怎么过。旧决定伤体验或逼人打补丁，就在仓库真源直接换掉，不记**仓外账**。CSS 只写组件 `className`。原来就不写冗余的东西：动手前先看已经有几处。 | 旧路径没删仍能写（最大一类逃逸）；旧决定过时后靠堆补丁或仓外私账维持双轨 | gate:check:pr-judgement(机器产出单文件超 1000 行或合计超 2000 行判红；碰存量路径的 PR 交 upgrade-path 证据)；gate:check:orphan-cables；gate:check:tokens；gate:check:concept-owners(converged 概念换主人未删旧实现报 superseded-owner-retained) | 协调会话 | 2027-03-10 | 出现能自动判「并行实现」的门岗 |
| P2 修根因、改系统 | R21 R21.1 R21.3 PB17 PB10 | 每个问题（bug、回归、红灯、返工、被纠正）想清并**交三层**：①修根因：动码前走 `.agents/skills/root-cause-remediation/SKILL.md`，先写依赖结果的一方要做成什么；②哪一步本该拦住；③改那一步：删掉 > 结构上做不出来 > 门岗自动拦 > 写字。PR 正文写三句：哪一步漏了、改了哪一步、怎么证明会红。 | 同类问题第二次、第三次从别的入口回来；拿事后打补丁或写规则文字替代源头消灭错误路径 | skill:root-cause-remediation；manual | 协调会话 | 2027-03-10 | 不适用 |
| P3 全绿不等于完成 | R13 R32 | 报完成前对照批过的样张逐项核，真截图亲眼看（zh/en）；功能交付跑通真实任务；修用户问题按他的流程与**同等真实条件**，修前复现、修后确认。标明已验证 / 未验证 / 推断，禁 mock 绿灯顶替。付费验证走「免费演练 → 小批量试 → 全量」，设单次硬上限，重跑前先查清根因、验产物含修复标记。创作者花钱只认逐批令牌 `spendConfirmGrant`，密钥存系统 `safeStorage`；评测密钥只放本机受保护环境文件，不进仓。测试：碰扣钱、权限放行、存盘格式、用户文件的反例最多三条，别的只要新测试在主线上是红的。 | CI 全绿但体验不对、半成品被报成完成 | hook:completion-check；gate:test:core-smoke；gate:check:full-walk-catalog；gate:tests/ux/_paidRun.mjs(付费走查开跑前核构建戳与产物标记，不满足拒跑)；gate:check:pr-judgement(用户发现的问题转 fixed 要有 ## 真实场景复现 五行；只查答没答，准不准由验收线判)；template:tests/ux/full-walk/escapeLedger/ | 协调会话 | 2027-03-10 | 不适用 |
| P5 动手前想清楚怎么做到最好 | DC PB13 R13.2 R16 R29 R31 R33.1 R4 R5 R5.2 R5.5 R6 R7 R8 | ①认出用户最终要什么。②找**标杆**：难在哪（不带我们这行的词）→ 找因这件事出名的，**跨界**也行 → 真打开看了，说得出**凭什么说它最好**、**划掉了谁**。小修只核仓内依据；碰核心依赖区先核最新版本，能用原生就删自写。③查全入口、老数据、重复规则。④在修、换、删里挑造不出错的。⑤可见改动先出一个样，由没写这份改动的人批（作者不能自己签）；新功能另过 ★7 性能预算。想清即可，不填表。界面见 `design-pipeline.md`。 | 没想清楚就写，返工与连带面漏掉；闭门设计、重踩别人踩过的坑；实现与获批样张不一致；新功能不量性能，卡顿到用户手里才发现 | template:docs/engineering/design-card.md(分档、★1、★7 性能、★9)；template:docs/engineering/design-pipeline.md；gate:check:pr-judgement(功能分类按路径推下限、验收证据逐项对账、短档由门岗从改动算、perf-scenario 与 upgrade-path 证据、先查别人)；gate:check:perf-scenarios；gate:lint:ci(渲染进程同步 IPC 存量只减不增；store 选择器禁 JSON.stringify)；gate:check:board-parity；gate:check:mockup-contracts；coordinator-tool:scripts/merge-preflight.mjs(同一份判据 + 规则与门岗改动范围)；coordinator-tool:scripts/check-dispatch-brief.mjs(模型可见工具必读)；template:tests/ux/full-walk/catalog.mjs(⑫ click target 对照) | 协调会话 | 2027-01-12 | 门岗能从改动本身判出全部六步 |
| DECIDE 替用户做决策时 | D1 D2 D3 D4 D5 D6 | 从创作者真实摩擦出发：多读多配多学默认砍；追底层「为什么」，先懂原意；极简且诚实：可见坏结果与官方能力修进产品；凭判断快决、敢反驳，不设**数量门槛**。 | 停下来问不该问的、或替用户做了他不会选的 | manual | 用户 | 2027-03-10 | 用户另行决定 |
| AUTO 决策自治 | R3 | 默认自主做到底，界面自己定。有用的**现在就做**，只因依赖别的事才排后。只有这几样停下问用户（给对比与推荐）：定位和产品方向；删功能；发版；对外发的内容（含官网改版）；花钱超出批过的数；要用他的账号；删他的数据等收不回的事；和他亲口说过、点过头的相反（含推翻他点过头的图、两次拍板对不上）。 | 停下来问不该问的，或在该停的地方自己挑了一条 | manual | 用户 | 2027-03-10 | 用户另行决定 |
| PAR 并行纪律 | S-PAR H-PUSH | 独立 worktree 干活，开工先 `pnpm run delivery:preflight`；不在共享主仓切分支，禁直推 `main`，禁 reset、压缩、force-push；**仅落后**主干不用并。 | 多会话踩同一工作树、推送丢提交 | gate:check:fresh-base；hook:pre-push-check；gate:check:push-bypass | 协调会话 | 2027-03-10 | 不适用 |
| COORD 多会话 | S-MS IA R25 R14.3 PB1 PB7 PB14 | 三步：谁做谁跑通 → 协调**最后看一遍** → 合。碰扣钱、权限放行、存盘格式、用户文件的，合之前看；其余**绿了先合**。全绿、该验的验过就跑 `merge:pr`，谁都能合。接活看私有协作仓的 AGENTS.md。 | 两个人同时合撞在一起、没验过就合、各自问用户 | coordinator-tool:scripts/merge-preflight.mjs | 协调会话 | 2027-03-10 | 不适用 |
| R11 交付与状态 | R11.0 R11.1 R19 S-VIO | 合并只认 CI 绿 + `scripts/merge-preflight.mjs` 干净，不跑本机 `pnpm run gates`。**状态词只有**四档：已实现未推送 / 已推送待合入 / 已合入待验证 / 已解决（合后真验过）。 | 把「写了」说成「解决了」 | gate:scripts/pre-push-contracts.mjs(git 的 pre-push 钩子在推送那一刻自动跑的快检)；hook:pre-push-check(跳过 git 钩子的推送记进被推那棵树的绕口日志)；gate:check:push-bypass(没确认的绕口拦下这棵树的下一次推送)；gate:.github/workflows/quality-gate.yml(完整门岗以 CI 为准)；coordinator-tool:scripts/merge-preflight.mjs(合并前扫描)；gate:check:git-delivery；coordinator-tool:delivery:verify-merged | 协调会话 | 2027-03-10 | 不适用 |

## 触发才查（11 条）

| 编号 | 旧号 | 规则 | 防的病 | 执行点 | 负责 | 复查 | 删除条件 |
|---|---|---|---|---|---|---|---|
| RW 反复修先停下看类根因 | R21.2 | 同一处反复修（14 天第 3 个 fix、revert 一个 fix、评测掉分回滚、同一条线派第 3 轮及以上修补、第 3 个特例分支），**停下想类根因**：先写特征测试钉住现状，想清为什么一直冒，在沿原方向、换做法、删掉里选。换或删直接做、事后报。用户看得到的坏结果同一次修进产品，不许只改测试挪走红灯。 | 同一处被反复补，没人回头问方向和靶子对不对（评测靶子由同一条线自己写、本身有错） | coordinator-tool:scripts/fix-churn.mjs；hook:edit-time-reminder；hook:self-check(方向检查块) | 协调会话 | 2027-03-10 | 不适用 |
| R5.1 接模型：官方能力全接 |  | 接入或修改任何生成模型，先按官方现役文档把能力列全（端点、模式、参数、限制、计价、结果形状；文档没写的标「文档未写明」，不许猜），默认全部暴露并能用：改 Nomi 的控件、节点与流程、请求映射、花费预估、预览和测试去适应模型，不把模型**削到现有界面**。对齐最近已接入的型号、不新开机制、不新增控件或参数、节点一次只出一张、默认值够用，都不是砍能力的理由。缺的能力补进同一份内核，不为一家复制第二套（P1）。接入 PR 交矩阵（填 PR 模板里那张表），没交付的写具体原因和后续（issue、PR 或 docs/ 计划）。付费验证的花费只决定封印何时跑，不决定接不接；未获授权不发起付费生成。 | 对过文档却只接到和兄弟型号一样的那一层，官方能力被当成边角丢掉 | hook:model-doc-check；hook:self-check(模型接入块)；gate:check:pr-judgement(模型接入能力矩阵，新档案不能用「不适用」代替)；template:.github/pull_request_template.md | 协调会话 | 2027-03-10 | 能力矩阵门岗完全表达它 |
| R5.4 接框架 / SDK |  | **先出四列表**（模板见 `docs/lessons/framework-research-must-become-gates.md`）+ 参考实现逐层对照，逐字段裁决（一致 / 有意不同且理由是领域约束 / 没想到）。 | 接了框架却只用一半、另写一份 | gate:check:framework-boundary；gate:check:framework-surface | 协调会话 | 2027-03-10 | 门岗完全表达它 |
| R9 巨壳文件 | R12 | 写码前**想清楚分层**；格式化后的代码行（空行和纯注释行不计）650 行起黄牌并点名最大顶层声明，800 行红牌；已超 800 行的文件是债：拆到线下，登记在 debt-lists.json。 | 巨壳文件 | gate:check:filesize | 协调会话 | 2027-03-10 | 不适用 |
| R13.1 走查与 Agent 真任务 | R13.3 R30 | 走查按真实用户路径逐步亲眼看；Agent / 工具 / 契约改动用真实模型跑 2–3 个真任务，写做成没有、哪一步不顺，实验室基线**只证外观**。 | 走查走形式；Agent 改动没用真模型试过 | gate:check:walkthroughs | 协调会话 | 2027-03-10 | 不适用 |
| R15 界面文字双语 |  | 所有用户可见文字走 i18n（zh-CN / en），**两轨都要**真截图。 | 硬编码中文或英文 | gate:check:i18n | 协调会话 | 2027-03-10 | 不适用 |
| R17 加门岗、门岗红了 | R17.0 R17.1 R17.2 R17.3 R18 R26 R28 | 防线建在**最早能拦住**的那层：能让编译器拦的别留给门岗，能让门岗拦的别留给人。新门岗先清零再上线、不建只减不增基线；容量上限默认只许下调，上调须附 increases 台账与协调确认记录（self-written-loc-increase）；debt-lists.json 只登记现有清单、用来清零、不许新增。加规则先验它会红，也验真实样本不误伤；门岗红了先读它红在哪条判据，别抬基线。 | 门岗被基线挤爆、规则只登记不执行 | gate:check:heavy-path；gate:check:test-waits；gate:check:boundaries；gate:check:vocabularies | 协调会话 | 2027-03-10 | 不适用 |
| R22 测试档位 |  | **contracts 常跑**，其余维度按真实风险独立触发；认不出的路径默认跑全量；没有真实资源记 unverified。 | 测试预算与风险错配 | gate:scripts/validation-policy.mjs；gate:check:quality-gate-workflow | 协调会话 | 2027-03-10 | 不适用 |
| R27 派工 | PB2 PB3 PB5 PB6 PB9 PB19 PB19.3a | 任务书写清要做成什么、难在哪、不碰什么、停点；写成一段话，不填表。省 token：不读大文件全文；默认 Sonnet，根因未定、碰钱、结构改动才用 Opus；子 agent 不再派子 agent；长输出落文件**只看摘要**；卡住 3 次停下报告。 | 派工混乱、合并失控 | coordinator-tool:scripts/merge-preflight.mjs；coordinator-tool:scripts/check-dispatch-brief.mjs | 协调会话 | 2027-03-10 | 不适用 |
| R33 一个概念一个主人 | R33.2 R33.3 R33.4 R33.5 | 同一概念同一时段**只归一条** lane；谁说了算动手前想清；登记表 concept-owners/ 由门岗校验（阻断）；推翻旧决定时在对应 <subject>.json 同提交换新 owner（可记 supersedes）并删掉旧主人实现，保留旧实现会报 superseded-owner-retained 阻断。 | 同一概念出现第二个 owner | gate:check:concept-owners；template:docs/engineering/design-card.md | 协调会话 | 2027-03-10 | 不适用 |
| SECRET 密钥 | H-SECRET | 禁 --no-verify、**禁 git add -f**，敏感数据不进 git；提交前敏感数据扫描不得绕过。 | 密钥与隐私数据进入仓库 | hook:secret-guard；hook:commit-bypass-check；gate:check:secrets | 协调会话 | 2027-03-10 | 不适用 |

## 建议档（可以只有人工执行点）（1 条）

| 编号 | 旧号 | 规则 | 防的病 | 执行点 | 负责 | 复查 | 删除条件 |
|---|---|---|---|---|---|---|---|
| R2 界面极简 |  | 每条界面信息问「**有行动价值**吗」，无则删；每屏记信息密度三数。模型参数按 R5.1 全露，不算无行动价值；自家断层用既有组件补齐、删免责条，直接做（P0）；计价、账单、三方、硬件这类外部事实照实标，工程汇报照实标缺口（P3）。 | 界面堆无用信息 | template:docs/engineering/design-pipeline.md | 协调会话 | 2027-03-10 | 并入设计系统文档 |

## 保留号

- R24：PR #223 的能力完整性合同保留号；本仓不定义也不复制，避免与 Agent Host 规则形成第二套旁路
