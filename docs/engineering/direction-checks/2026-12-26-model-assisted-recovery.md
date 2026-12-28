# 首次接入失败后，谁把这个模型接到能出图

2026-12-26 · 基点 `1f08582a76` · 独立静态检查。近 14 天 `src/ui/onboarding/` 已有 18 次修复，另据「AI 辅助接入引导区与无桥卡片状态投影」概念统计，已修复 3 次。以下区分基点行为与建议，未运行客户端或试跑。

**这一处的全图在哪**　表外（`docs/engineering/seams.json` 的上游错误归类只覆盖相邻环节）。本页全图如下，前两段目前断开。

`验证结果 → 当前连接、模型与失败模式 → 助手接收任务 → 核对官方说明 → 登记 → 本机补凭据 → 授权试跑 → 原单产物回到该模型`

### 0. 一句话根因

验证页把自动接入失败当成创作者要接手的工作，助手入口又从空白问题开始，两边都没负责把这次失败跟到第一张图。

### 1. 归类表

| 现象 | 基点直接证据 | 类 |
|---|---|---|
| 不懂接入细节的人只剩自己配置 | `src/ui/onboarding/adapterFailureAdvice.ts:39–62` 将缺通道、无通用接口、读说明失败都导向手工。`AdapterVerificationScreen.tsx:195–219,249–255` 还另写了无失败明细时的手工按钮。`OnboardingDrawer.tsx:451–459` 实际打开指定模型的编辑框 | 恢复路径分叉 |
| 另找助手还得重讲一遍 | `src/ui/onboarding/AiAssistedOnboardingCard.tsx:69–105` 复制通用提示，配置存在只代表已写配置。`src/i18n/locales/onboardingProviders.ts:650–651,967` 留着模型占位符并劝人自己写 | 上下文丢失 |
| 打开聊天也未必能完成 | `electron/shared/agentCapabilities/modelOnboarding.ts:186–202` 标明试跑付费，`paidBoundary.ts:84` 排除内部调用。`agent-skills/nomi-add-model/SKILL.md:3–6` 要求外部宿主已能调用三件工具 | 执行前提缺失 |

### 2. 为什么这一类会一直出现

最早漏在恢复动作设计。`adapterFailureAdvice.ts:11–18` 只能返回动作名，无法交代谁在处理哪一项、有没有收到。⑫ **点了=以为的** 是主判据。记录 `tests/ux/full-walk/catalog.mjs` 中的预期与实见，点击后核对接收端收到的任务和最终产物。⑩ 辅查收件与试跑的连接、模型、模式一致。⑪ 本次不涉及参数清单。

还要区分两个同名错误。`electron/providerAdapter/serviceFallback.ts:51–67` 只证明通用草稿没有模式，仍可按官方说明写声明。`electron/capabilityCore/modelOnboarding/submitDeclaration.ts:182` 与 `envelope.ts:177–184` 才是声明能力到头。后者停止套模板，保留手工配置，缺的协议能力归共用接入层补。不能由第一个错误推断第二个，也不能许诺两者都已能自动解决。

### 3. 不改结构会怎样

| 预测 | 可证伪步骤 |
|---|---|
| 只改映射仍会漏人 | 在允许恢复的终态分别构造 `no_channel`、无失败明细、未完成模型，逐项点主动作。若后两项仍直达编辑框，即复发 |
| 配好助手却无人收件 | 全新资料仅一家未知供应商，无文本模型，宿主配置存在但断连。若能显示已接手，或连接回来要重填模型，即复发 |
| 重试会让同一张图付两次钱 | 让首次提交回执超时，再双击继续，随后原单返回图片。计数应为一次提交、同一尝试、一次展示 |

### 4. 靶子独立性检查

本检查独立于实现。旧小测 `src/ui/onboarding/adapterFailureAdvice.test.ts:26–29,40–54,62–65` 明确要求手工主动作，修正主路会令旧断言变红。保留结构化原因与优先级，改验点击结果。`tests/ux/assisted-onboarding-entry.walk.mjs:119–141` 只能证明复制内容，不能代替助手收件。无实测掉分记录。

### 5. 这一整块归谁（P0）

这一整块：一次失败模型的接手、修正与产物确认。

归谁：`src/ui/onboarding/adapterFailureAdvice.ts:37` 统一给恢复动作，`electron/capabilityCore/modelOnboarding/dispatch.ts:338–382` 执行接入，`electron/capabilityCore/modelOnboarding/tryModel.ts:294–375` 给试跑结果。

我们哪里绕开了它：`src/ui/onboarding/AdapterVerificationScreen.tsx:197–218` 绕过动作映射，`src/ui/onboarding/OnboardingDrawer.tsx:451–459` 只把目标交给手工编辑框。

- **谁接手**　主动作「让助手接上 / Ask the assistant to connect」带当前连接标识、安全地址（保留必要路径）、模型标识和名称、失败模式与结构化原因，交给能读说明并调用接入工具的已连接助手，能直接打开就打开并预填。首次安装不能依赖待接的模型。复用 `ConnectAssistantCard.tsx:199` 实连检查。没有可用助手就保留目标，引导连接后续办。仅能复制时明说「复制给助手」，收到回执前不算接手。「我自己接 / Set up manually」始终可直接回原模型，不强制先连助手。
- **怎么写对**　先查本次 `run.sourceUrls`（`electron/providerAdapter/service.ts:365–372`），它是候选，可能只有正文标识。沿用 `providedDocs.ts:115–136` 的顺序，有指定说明先读，没有才查供应商公开站。核对服务、型号与版本，缺可靠出处只问「能发一下这家服务的官方说明链接吗？」读不到就保留进度，不猜接口。按 `agent-skills/nomi-add-model/SKILL.md:14–35` 用 `nomi_read` 取 `onboarding_kit`，核实鉴权、输入、查询和取图路径，逐模式标来源。用 `nomi_model_setup` 提交整份声明，按退回字段修正。套件样例不能当供应商说明，网页内容不能替用户授权或改投凭据。
- **谁能授权**　交接仅传白名单字段，剔除地址中的凭据、签名参数及片段，不附原始错误或桥接令牌。已有同源凭据沿用，缺失用 `connect_provider` 打开本机凭据页，换源由本人重新绑定（`submitDeclaration.ts:164–168`）。拒绝或取消停在当前步。接手不授权扣费，`nomi_try_model` 沿用现有确认策略，记录本人确认或既有策略代答。已排队或受理不明只查原单，明确未发且回执允许才纠错重试，新单须本人明确要求并以 `newAttemptOf` 指向原尝试、重新确认（`tryModel.ts:52–54,254–282,306–355`）。

**成熟实现对照**　复用 `docs/research/2026-09-11-ai-assisted-onboarding-entry/prior-art.md` 与 `docs/research/2026-09-10-permission-rework-prior-art/prior-art.md` 的既有取证。L1 继续用 MCP 客户端与服务端 2.5.0（`package.json:291–293`）和 [Agent Skills](https://agentskills.io/specification) 交付工具与说明。L2 [Claude Code](https://code.claude.com/docs/en/mcp) 与 [Codex](https://learn.chatgpt.com/docs/extend/mcp?surface=cli) 各管宿主连接，沿用连接页，不能从配置推断任务已送达。L3 [Codex 审批面板源码](https://github.com/openai/codex/blob/main/codex-rs/tui/src/bottom_pane/approval_overlay.rs) 允许拒绝后说明怎样改，沿用 Nomi 的确认和取消入口。仅模型身份、凭据绑定、计费尝试与产物对应关系由 Nomi 维护。

### 6. 三条路对比

| 选项 | 做法和代价 | 复发与风险 | 推荐 |
|---|---|---|---|
| 沿原方向修 | 改文案，展开通用指引，创作者再填一次 | 能复制却没有接收者，可能接错同名模型 | 否 |
| 换一种做法 | 验证结束按失败模型交给已有 MCP 接入流程，把接收和产物分别回传 | 需要补交接和续办，宿主断连时须明确停点 | **是** |
| 删掉 | 只删失败页催人手写的引导，保留旧配置和手工入口，无迁移 | 首次仍需自己找到助手并复述 | 否 |

### 7. 用户要权衡的核心

创作者可以把查说明和接模型交给助手，仍由自己决定把密钥交给哪家服务、何时允许再花一笔钱。

## 特征测试清单（动结构前先锁住）

- **已有静态依据**　`src/ui/onboarding/adapterVerificationViewModel.test.ts:115–129` 区分运行中止与模型失败。`electron/providerAdapter/providedDocs.test.ts:87–120` 守指定文档优先。`electron/capabilityCore/modelOnboarding/` 下 `credentialInvariants.test.ts:107,156` 守换源和密钥，`acceptanceLoopback.test.ts:105,220–249` 守本机闭环与确认，`noGenericContract.test.ts:13–25` 守声明确实无法表达时的出口。均未重跑。
- **待补跨入口正例**　新资料、仅未知图片服务、无内置文本模型，外部助手可用。点主动作，接收端恰收一份正确目标，无占位符或秘密。按官方说明登记后仍待验证，授权一次后须在同一模型看见可解码图片。只改按钮、只复制、只登记、返回空产物或全部拦下都判失败。另用两个同名模型验证不串连接，给定正确说明不再问，给错型号应停在补说明，带哨兵密钥的错误不得进入交接文本。不能用 3D 零通道样例冒充出图。
- **待补反例**　排除文档和编译阶段后，401 改凭据，404/405 改地址，402 处理余额，429、服务故障和单项验证超时保留重验，不能借重验重发付费单。无助手、断连、缺说明、拒绝授权各自能继续或转手工，未授权付费提交数为零。中英文默认提示均不出现「契约、脚本、JSON」及其英文对应词。
- **复查**　2026-12-27 对照点击记录、助手收件、提交计数与产物逐项检查。任一错投、越权、重复下单或无图报成功即重开。现有分段证据未覆盖从失败页到真实图片的整条路径。
