# 设计卡｜一份报价，一次授权，逐项核销

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

```
改动名：Pricing / Spend 单主人　线/负责人：H2 #4，Mac1 发起盲审　类别：[花钱][长跑][可打断][其他]
```

**单向门，按 [Mac1 裁决 #7881809564](https://github.com/aqm857886159/Nomi/pull/2133#issuecomment-7881809564) 修订，待协调复核。** [裁决 #7880482347](https://github.com/aqm857886159/Nomi/pull/1924#issuecomment-7880482347)与[审计 #7880306800](https://github.com/aqm857886159/Nomi/pull/1924#issuecomment-7880306800)。本卡决定「这次请求获准了吗」，[Run 卡](2026-12-20-design-card-spend-run-state-machine.md)决定「发到了哪一步」。Spend 的逐行核销与 Run 的预留、派发意图写进同一事件批。审批和预算从事件重放，只有 Run 事务能签发派发凭据。

## ★0 先查别人

- [PayPal Orders](https://developer.paypal.com/api/orders/v2) · 最适合本题，订单、用户确认、授权、捕获可按同一身份核对 · 确认展示、批准、核销分阶段，不能拿展示结果派发。
- [Stripe 幂等请求](https://docs.stripe.com/api/idempotent_requests) · 同键要比参数，过保留期可能被当成新请求 · 确认本地留核销凭据，换参数重新报价。
- [Zod](https://zod.dev/basics) · 解析结果分成功与失败，类型可由 schema 推导 · 改为边界先解析再交唯一主人，删手写平行 DTO。
- 实装 → npm 与更改记录为 [Zod 3.25.76 → 4.6.7](https://github.com/colinhacks/zod/releases/tag/v4.6.7)、[MCP server 2.3.0 → 2.6.0](https://github.com/modelcontextprotocol/typescript-sdk/releases/tag/v2.6.0)、[React Flow 13.1.0 → 13.1.0](https://github.com/xyflow/xyflow/releases/tag/%40xyflow/react%4013.1.0)、[Mantine 8.3.18 → 9.9.1](https://github.com/mantinedev/mantine/releases/tag/9.9.1)。现版足够用 strict、safeParse 与 infer。沿用[节点订阅](https://reactflow.dev/api-reference/hooks/use-nodes-data)、[现有布局](https://mantine.dev/styles/responsive/)和协议适配，升级不能提供逐镜授权。

出口：[Stripe 取消条件](https://docs.stripe.com/api/payment_intents/cancel) · 按当前阶段决定可否取消 · 确认待批可撤、过期可重新出价、在途只能查原单，禁止用取消重置额度。

### 功能分类
- [ ] 新界面 / 改交互
- [x] 花钱
- [x] 长跑 / 可打断
- [x] Agent 行为
- [x] 大数据量 / 画布 / 长列表
- [ ] 生成效果
- [x] 数据格式
- [x] 新增功能 / 性能

## ★1 用户怎么用

当我给三镜产品片改时长时，我想看清这批条件，只生成选中的镜头，以便控制每次提交。① 打开报价 ② 核对模型、变体、比例、时长、清晰度与参考 ③ 勾两镜 ④ 改其中一镜 ⑤ 核对刷新后的逐项和总计再确认 ⑥ 看收据，另行决定剩余一镜。另一条真任务是干净安装后不建项目，用自己的连接试跑一次，杀进程再打开，查回原单。人工对两条真任务逐步记预期 → 实际。保留已有直接生成、人工确认和本地执行策略，不改定价或以估价承诺结算。已知坑是无报价与合法的未知价容易被混用，前者不可签发，后者必须有明确范围。

| 目标 → 信号 → 指标 | 量具与目标，基线待原版同任务回放 |
|---|---|
| 可用 → 正确批准到达发送口 → 应发项提交率 | `tests/ux/agent-spend-confirm-executes.walk.mjs` 与出站记录，100% |
| 一致 → 卡、批准和报文同一版本 → 逐项吻合率 | `tests/ux/agent-spend-per-shot.walk.mjs` 加主进程逐项摘要对照，100% |
| 安全 → 未选、撤回或旧授权出站 → 越权提交率 | `tests/ux/agent-spend-confirm-then-close.walk.mjs` 加下表并发故障注入，0% |

## ★1b 连带界面

发送键、批量条、Agent 卡和 MCP 回执显示同一版本的逐项估计、分单位小计与未知项数。试跑、认证、拆解显示本次范围。任务中心和错误卡按 Run 区分待确认、已提交和结果待核。不得用未知冒充零，未决定项保留。

## ★1c 老用户

原项目、模型目录、连接设置、授权偏好和入口保留。升级先停新领用，按项目绑定或本机操作身份逐笔读旧资料，原文件留底。签发与核销有以下四类去向。

| 升级前 | 升级后、失败出口与降级 |
|---|---|
| 正在看卡或已选未批准 | 保留草稿和逐镜选择，重开时按当前请求刷新，旧窗口迟到答复失效。等人不强制关卡，报价时效和等人时长分开 |
| `electron/spendQuote.ts:8-9` 与 `electron/spendGrant.ts:47-51` 的内存项 | 进程退出后无可靠余额，绝不从客户端 ID 复活。未发项在原入口重新报价确认，已发项只查原单。无项目试跑沿用原意图与尝试身份找回，缺证据走 Run 的「旧版未证实」 |
| 计划旧信封、已批准 gate、部分消费、多轮补批 | 经 `electron/shared/productionSpendAuthority.ts:33-43` 把旧信封归回对应门，按 job 摘要逐轮核项目代次、批准收据、请求、额度和已领记录。完整且仍在同意期的未发项沿用，缺证据仅冻结有疑义项，先查是否已发，确认未发才请重新批准。历史展示不签发 |
| 已接单、结果未知、损坏或未来版本 | 保留旧任务号和消费证据，接续查单，未知不自动补发。坏项保留原文和诊断，其他项可用。降级能读原项目及旧快照，先停派发并对账，不能把旧余额或可重放的快照交给旧执行器 |

`upgrade-path` 必跑 `tests/fixtures/old-user-data/runs/v0.24.0-canvas-unknown/`、`tests/fixtures/old-user-data/runs/v0.24.0-canvas-interrupted/`，再用真实旧版生成待批、部分消费、补批和试跑中断资料并记录版本、动作和发送日志。内存项用真旧进程退出再开，禁止手写余额。逐项比对重启两次及回退演练，缺样本不切换。

## ★2 谁说了算与调用方表

**主进程 Spend** 在 `electron/spendQuote.ts` 生成不可变报价，在 `electron/spendConfirmGrant.ts` 统一询问、批准、撤销与核销判定。Run 仓库只在提交事务内应用这份判定，持久化后才能派发。沿用 `spend.price-estimate-keys`、`production.spend-approval-binding`、`production.dispatch-consent`，重定 `spend.approval-decision` 与 `production.dispatch-authorization-scope` 的重复裁决。到期由主人失效未用许可，已发由 Run 跟到底。

全卡行号以 #2133 修订前的 `62f044299` 为准。用 `node scripts/door-map.mjs mintSpendGrant quoteSpendLine prepareSpendQuote authorizationGateForJob` 加 IPC 和依赖注入反查。

| 调用方与现门 | 合并后允许做什么 |
|---|---|
| `src/workbench/generationCanvas/spend/useNodePricePreview.ts:66-109`、`src/workbench/generationCanvas/components/useBatchPlanCost.ts:12-13`、`src/workbench/ai/v4/useAgentPanelSpendCard.ts:112` → `electron/ai/onboarding/onboardingIpc.ts:84-89` | 仅交最终请求和选择，读同一整批投影。删渲染层独立拼总计和跨版本混合，预览无签发权 |
| `src/workbench/generationCanvas/spend/spendConfirm.ts:236-252`、`electron/tasks/taskIpcHandlers.ts:53-101` | 渲染层只投影是否应问及用户选择。画布 consent、withdraw、submit 共用主进程同意与报价绑定，客户端布尔值不能绕过核销 |
| `electron/ai/onboarding/vendorPricePreview.ts:271-304`、`electron/spendQuote.ts:15-37`、`electron/shared/contracts/vendorPriceTotals.ts:91` | 复用 quoteFinalRequest、别名解析及 sumPricesByUnit，一次固定目录版本。参考价查询不入授权 |
| `electron/ai/onboarding/onboardingIpc.ts:69-71`、`electron/preload.ts:237-239`、`electron/capabilityCore/liveGenerationRuntime.ts:90-106` → `electron/ai/onboarding/vendorPricePreview.ts:223-237` | 设置页参考规格只展示。现有逐镜预算和发送键共用 `resolveEffectiveCatalogPricing`。保留该计算核，删除各入口自行选目录版本、重新组装候选报价的分支 |
| `src/workbench/ai/v4/useAgentPanelSpendCard.ts:255-308` → `src/workbench/production/productionRunApi.ts:25-30` → `electron/preload/runtimeBridge.ts:75-81` → `electron/productionRun/productionActionIpc.ts:90-125` | hand-over-spend、discard-spend、remove-spend-shot、restore-spend-shot 分别交接、撤整批、去掉、恢复。四口统一校验项目、operationId、quoteId、交接修订与镜头范围，不允许复活旧决定 |
| `electron/capabilityCore/appIntegrationSpendConfirm.ts:180-192`、`electron/productionRun/productionGenerationOperationStore.ts:156-259`、`electron/productionRun/productionRunIpc.ts:66` | 卡身份比较、待批失效、封存、任务中心 gate.decide 均交给同一授权核。整批撤销只停止未领部分，已受理单由 Run 收尾 |
| `electron/capabilityCore/appIntegration.ts:308`、`electron/productionRun/shotPricing.ts:37-40`、`electron/capabilityCore/generationGateProjections.ts:178-207` | 保留展示与账本两种投影，只有可入账的目录价转换为已知上限。删除外层再加总，锚点和未知项也从同一批读 |
| `electron/capabilityCore/runOwnedGenerationGateAuthority.ts:80-175`、`electron/productionRun/productionRunApprovalReceipt.ts:150`、`electron/shared/agentCapabilities/directGenerationBrakes.ts:223` | Nomi 手势、外部挑战答复和现有策略只产决定证据。MCP 不能自报批准，直接生成仍受停机、范围和重试限制 |
| `electron/productionRun/productionGenerationSeal.ts:23-41`、`electron/productionRun/prepareProductionGenerationAuthorization.ts:106-121`、`electron/productionRun/productionGenerationSubmission.ts:191-241` | 封存、续批、派发按同一受批项查授权。沿用 `electron/shared/productionSpendAuthority.ts:64-75` 的 job 绑定，最新摘要只作调度轮次 |
| `electron/browser/prompt/browserPromptExtractionRun.ts:89`、`electron/video/deconstructSpend.ts:38-54` → `electron/spendConfirmGrant.ts:62-87` | 提示词提取、转写、视频拆解逐段列调用次数，原有手势或询问阈值只决定证据来源，同走报价领取 |
| `electron/capabilityCore/modelOnboarding/tryModel.ts:267-286`、`electron/integrationCertification/integrationSession.ts:391`、`electron/integrationCertification/integrationSessionRuntimeInstall.ts:42-43` | 删除可选报价和裸节点签发。认证、试跑统一按请求授权，前单未知须先本人解除、再另批 |
| `src/workbench/api/taskApi.ts:153-155` → `src/desktop/bridge.ts:282` → `electron/preload/runtimeBridge.ts:97-98` → `electron/tasks/taskIpcHandlers.ts:31-36` | 由 [#2126](https://github.com/aqm857886159/Nomi/pull/2126) 先删 `nomi:tasks:grant-spend` 全链。此基线仍有定义，切换前核对已删，旧客户端无兼容铸币口 |
| `electron/tasks/taskSpend.ts:7-44`、`electron/capabilityCore/canvasTransportProvider.ts:172-173` → `electron/runtime.ts:336-438` | 随 Run 卡切换共享出口，删 `TOKEN_ADMISSION` 和空闸 `RUN_APPROVED_ADMISSION`。付费提交只认 Run 事务签发的本次品牌凭据，本地和真实缓存命中单列 |
| `electron/productionRun/productionGenerationHistory.ts:61-70`、`electron/productionRun/multiShotBatchScheduler.ts:148`、`electron/parity/generationParityTestUtils.ts:170` | 历史查询与调度轮次只读授权，验证辅助也要走新边界，删除测试用的裸签发 |

## ★3 源头无错与单源演进

### 无项目调用只归 Run 仓库「本机操作」

默认 `projectDir` 找不到目录会抛 `Production project not found`（`electron/productionRun/productionRunRepository.ts:200-202`、`electron/productionRun/productionRunRepository.ts:217-220`）。但试跑已有落点。`electron/capabilityCore/modelOnboarding/tryModel.ts:196-200` 用 `getSettingsRoot()` 下的 `app-executions`，`electron/productionRun/submissionIntent.ts:77-82` 通过 `projectDirResolver` 把这个内部身份映射到同一 Run 仓库，按 scope 派生 runId。

把这个约定变成「项目」和「本机操作」两种显式作用域。主进程按入口选定，禁止把项目失联当成本机操作。试跑保留旧路径、意图号和尝试号，接入认证按会话与幂等键区分，无项目的提示词提取也归本机操作。共用 Run 日志、锁、审批、预算和查单，不建新存储、不造用户项目。迁入后认证流程只读 Run 派发结果。现有认证铸币点服务 ComfyUI 候选测试（`electron/integrationCertification/integrationSession.ts:390-436`），是否免核销仍看可信的 `local` 判定，不能凭无项目免核销。

### 「问人确认」归主进程待批准阶段，核销不弹卡

当前 `electron/spendGrant.ts:165-186` 先验令牌，报价未覆盖本次调用才由 `electron/tasks/taskSpend.ts:17-28` 弹卡。**在 `electron/spendConfirmGrant.ts` 统一调用 `requestRendererDecision('spend.confirm', …)`**（复用 62–81 行询问，删 83–87 行铸币）。首次需问或派发前发现换参、变价、额度不足时，只把该行交回待批准阶段。刷新报价、等本人确认后重新核对目标、修订和手势，再交 Run 认领。核销只返回已覆盖或需重报的判定。拒绝、关窗、迟到答复均不发。已覆盖行、有效策略与阈值内手势按原范围执行。浏览器提取每次问，未知单重做即使全自动也须先本人解除、再另批。

**禁止整批余额换成单行。** `electron/spendGrant.ts:180-182` 把报价换成 `[charge]` 并重置各桶余额和未知次数。改为只撤销变更行未领的旧额度，追加该行新修订与批准。其他行的可用次数、单位分桶、未知名额、已用额和在途责任逐项不变，过期不补回已用次数。

### 报价与认领

- 在 `electron/shared/contracts/spendQuote.ts:9-19` 以唯一 Zod 定义 **SpendQuoteSchema / SpendGrantSchema**（拟定名）替代平行类型，经 `z.infer` 派生。IPC、外部工具、目录与旧盘入口先分版本再 strict 解析。请求只收意图、目标和参数，未知字段、重复行 ID、空集合、非有限或负数、非法单位、跨项目引用拒绝。授权结构只允许主进程从已验证的存储读取，结构合法本身没有授权效力。
- 报价固定项目 UUID 与代次或本机操作意图、批次、逐项 ID、模型与变体、最终参数及参考摘要、目录版本、已选范围、次数、有效期。区分本地、已知、未知和无法解析。未知须有明确的未知项范围，不能跨单位、跨目标挪用。只有可信 `local` 免核销，填零不等于本地。
- `SpendGrant` 必须引用唯一报价修订与批准证据。禁止 `quote?`、空节点通配及 UI 传入余额。按目标、行 ID、请求摘要匹配，不能借同批同模型另一行的额度。原报价和令牌各 30 分钟，派发同意窗口 10 分钟（`electron/shared/productionDispatchConsent.ts:22-37`）。删令牌后报价期限与派发同意仍分开核，续同意不补预算。
- 以授权 ID、行、尝试去重。仅证实未写出可冲回一次，未知保持占用。持久审批、预留和核销按 Run 卡 ★3 重放。移除 `electron/spendGrant.ts:19-28` 的独立余额，`electron/shared/productionSpendAuthority.ts` 保留只读迁移与查询。

### 同一提交删净令牌路径

#2126 先删 `grant-spend`。随后在切换 Run 共享付费出口的同一个提交中完成以下三项。

1. 删 `docs/engineering/concept-owners/spend.pending-identity.json` 中的 `legacy-spend-ports` 例外及仅为旧口保留的许可，保留 `spend.pending-identity` 的待决身份职责。
2. 删试跑、认证及注入、验证辅助的所有无报价 `mintSpendGrant` 入口，连同带报价铸币、`confirmSpendAndMintGrant`、令牌核销及默认准入一起退役。提示词提取、拆解和转写改交逐项请求。`electron/video/deconstructVideo.ts:413` 和 `electron/video/understanding.ts:413` 保留取消语义，移除令牌依赖。
3. `scripts/spend-token-doors.mjs:34-99` 当前有 5 个 `mints`、10 个 `forwards`。同时修改 `electron/spendTokenDoors.census.test.ts:18-35` 与 `judgeSpendTokenDoors`（`scripts/spend-token-doors.mjs:115-148`），要求**实际铸币口与令牌角色均为 0，留 1 扇就红**。不能只验登记吻合、改名、标作 `known-gap` 或清空扫描目标。用恢复一扇旧口作反例，合法 Run 和本地调用作正例。

## ★4 全状态与逐迁移判据

空选保留未决定项。加载时旧估计不可确认。成功给逐项回执，失败指出可修改项，部分成功保留余项。取消中禁止新领用，过期可刷新再确认。能力不可用时可切换已连接模型并重算。最大批量逐项可展开，最长中英模型与影响价格的参数可换行，文案走 i18n。

逐行在真实批准收据、持久记录和出站口核验。第一种变体保留旧行为或跳过该步，第二种恒拒合法输入。

| 迁移 | 什么都不做红 | 全部拦下红 | 通过（绿） |
|---|---|---|---|
| 请求 → 报价 | 伪总计或坏行可上卡 | 合法混合单位无预览 | 整批同版本、按单位分桶、未知保留，零生成请求 |
| 报价 → 待确认 | 删选或换参仍能签旧批 | 有效两镜不能进入确认 | 只展示所选两镜的新条件，第三镜仍可选 |
| 待确认 → 去掉／恢复一镜 | 被去掉项仍能发，恢复却沿用过期报价 | 无法恢复合法镜头 | 去掉即撤出范围，可恢复再报价。全部去掉时仍可恢复或显式撤回 |
| 待确认 → 批准 | 伪回执、旧挑战或双击多签 | 真手势或合法策略签不出 | 一行一份范围，重复答复同收据 |
| 待确认／已批未领 → 撤销 | 迟到答复仍放行 | 撤回后无法重新选 | 旧授权失效，重选得到新报价 |
| 过期／变价 → 重新确认 | 旧身份能发变更请求 | 刷新确认仍无法生成 | 仅换该行，其他行仍能按原额度发，已领不复活 |
| 已批同意到期 → 续同意 | 旧时间可发或续期补回已用次数 | 原条件不变的未发项仍无法续 | 只更新经确认的未发项同意证据，原消费和责任不变 |
| 批准 → 认领 | 并发超用、挪桶、换目标仍过 | 正确 job 无法领取 | 同一尝试一条持久认领，未勾选项零次 |
| 认领 → 已发／待核 | 超时重领或漏记责任 | 有效提交没有出站 | 实发一次，查单不再核销，未知不释放 |
| 认领 → 证实未写出 | 额度永占或重复归还 | 合法下一次被拒 | 原子冲回一次，仍受范围、次数和时限约束 |
| 崩溃 → 恢复认领／待核 | 从令牌字符串重铸或放回未知余额 | 真持久授权无法继续 | 完整受批未发项可续，已领项从 Run 证据恢复，不重新认领 |
| 已发 → 对账／结清 | 迟到结果再扣或抹去历史 | 合法回执无法结束 | 原尝试一次结清，余项按原计划继续 |
| 本地／缓存 → 直接返回 | 伪本地或旧缓存越权 | 可信本地执行也断供 | 真实本地或同请求缓存返回，付费出站与核销均为零 |

## 5 中途表

各格为所见 · 花费 · 回执。「未发」无新增提交，「占用」可能已计费，不承诺退还，「原单」按原单结算。

| 状态 | 停 | 关窗 | 断网 | 重启 | 连点 |
|---|---|---|---|---|---|
| 空／报价／待批 | 撤回·未发·卡 | 草稿·未发·卡 | 待刷新·未发·卡 | 重报价·未发·卡 | 同版·未发·卡 |
| 已批未领 | 撤销·未发·门 | 查同意期·未发·门 | 保留·未发·门 | 核范围·未发·门 | 单领·至多一单·门 |
| 已领／取消中／未知 | 停余项·占用·Run | 接续·占用·Run | 待核·占用·Run | 查原单·占用·Run | 同回执·占用·Run |
| 过期／拒绝／不可用 | 留稿·未发·卡 | 留稿·未发·卡 | 待刷新·未发·卡 | 重选·未发·卡 | 一次刷新·未发·卡 |
| 成功／部分／失败 | 留结果·原单·收据 | 可查·原单·收据 | 显示已知·原单·收据 | 对账·原单·收据 | 只读·原单·收据 |

## 6 外部数据与失败

`electron/ai/onboarding/vendorPricePreview.ts:271-304` 的 `unknown` 与 `null`（如不走公开价目）不能当零价。输入不可解析时先报错，不能签发。用户输入和 IPC 按 ★3 校验，外部挑战只认本次绑定。供应商超时无跨平台幂等保证，提示查原单，不归咎密钥。确认前后各注入一次目录更新。

## ★7 性能

`tests/perf/scenarios/` 登记中位 / p95（ms）为 `gate-live-catalog-40-shots` 单次读 0.6 / 0.6，预算 5。`spend-rows-expand-hover-40`（200 节点、40 镜）39.2 / 47.8，提议预算 100。`send-cost-param-update` 128.7 / 132.4，提议预算 200。改参、勾选、撤销及确认先给 ≤100 ms、p95 ≤150 ms 的反馈，交互期间超过 50 ms 长任务为零。以 `pnpm run perf:scenarios -- --id spend-rows-expand-hover-40` 同法复跑三项并扩充并发认领，超预算不合。

## 8 真实条件

Windows、英文、最小窗口、真规模、干净安装、真付费、键盘全程均为 unverified。拍板图清单：不适用，复用现有卡与失败入口，不增改布局。

## ★9 验收与回滚

**两条必过，按供应商实际收到的付费提交计数，查单单列。**

- **逐镜确认。** 三镜勾两镜，改其中一镜参数后确认。出站恰好 2 次（`outbound === 2`），请求摘要逐一等于确认卡上那两行，未选镜零次。第三镜另行确认后恰好再加 1 次（累计 3）。旧摘要发出、未变行丢失、余额被重置或全拦均红。
- **无项目防锁死。** 干净安装、不建项目，试跑一次，出站恰好 1 次（`outbound === 1`）。杀进程重开不重发，累计仍为 1，能查到原单。零出站、重复提交或原单找不到均红。

非实现线按表逐门注入假授权、旧版本、跨项目、换参、迟到和并发。`pnpm exec vitest run electron/spendGrant.test.ts electron/tasks/taskSpend.test.ts electron/spendQuoteSites.test.ts electron/productionRun/shotPricing.test.ts electron/spendTokenDoors.census.test.ts` 在改前留底，删除旧模块时同迁用例。中英走查 ★1，⑩ 所说与选中一致，⑪ 未知价模型仍可选，⑫ 只发所批，Agent 意图逐镜对照。逃逸项附补齐提交。回滚停新领用，封存认领、核对原单后 revert 实现提交，不能恢复裸令牌通道或旧余额。

## 独立验收

实施 PR 按四类独立验收，非实现线附编号、HEAD、报告链接和每行双红及正例。专用工作树先免费演练 `tests/ux/agent-spend-per-shot.walk.mjs`，核拟定产物标记 `h2-spend-owner-v1` 后由协调设单次硬上限，最小样本跑 `tests/ux/agent-spend-per-shot-real.paid.mjs`，界面、收据、供应商账一致才扩大。提交 `upgrade-path`、`spend-walks`、`spend-fault-injection`、`spend-paid-sample`、`run-e2e-chain`、`agent-intent-eval`、`perf-scenario`，均未在设计阶段冒充通过。
