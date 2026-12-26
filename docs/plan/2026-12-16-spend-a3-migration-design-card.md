# A3 附属付费口迁入 ProductionRun

> 📋 方案待拍板 · 状态由 docs-autosync 自动登记，作者请按实修改

2026-12-16 · 并行线 #2 · 对照基线 978ffb47e · [逐口盘点](2026-12-16-legacy-spend-ports-inventory.md) · 花钱、长跑、可打断

## ★0 先查别人

- [Stripe Payment Intents](https://docs.stripe.com/payments/payment-intents) · 同一笔交易从创建、待确认到结果可追踪，最适合本题，因为断线回来还能找原单，确认前也已经有身份 · 确认先有 ProductionRun.operationId，后有批准，重复查询不再开单。
- [Stripe 幂等请求](https://docs.stripe.com/api/idempotent_requests) · 同键重放返回原结果，检查参数是否一致 · 确认绑定本次请求摘要、模型和尝试，不能拿旧卡批另一份。Nomi 改参重问试跑时只读原单，绝不假定外部供应商支持幂等。
- electron/productionRun/submissionOutbox.ts:300、electron/capabilityCore/canvasTransportProvider.ts:173 · 出站前核 Run、作业和批准，运行时只承接传输 · 确认使用同一出站箱，去掉各口铸币和渲染层授权。
- electron/productionRun/submissionIntent.ts:220、electron/capabilityCore/rendererBridge.ts:154 · 认领时冻结上一笔是否未知，问人等到明确回答或收件窗口消失。原实现认领就记批准，无法从批准记录判断人是否点过 · 改为认领只写待批，未知单重发始终展示专用提醒，确认后才写批准。

出口：electron/shared/productionSubmissionActions.ts:8 · 有任务号就查，明确未送达才有一次有界重试，未知时核对后另开新单 · 确认拒绝、关窗和旧卡失效都不得发出，读图可重新提取，认证可重新发起，试跑沿原单的可用动作继续。

## ★1 用户怎么用

【Mac 协调】#2299 的 PR1 验收目标是只迁移，行为一处不动。沿用 [2026-09-12 接模型没有付费验证的决定](../design/2026-09-11-ai-assisted-onboarding-entry.md)。ComfyUI 整体沿用主线 `local` 报价，认证、工作流试生成和普通档试模型均不弹卡。远端 ComfyUI 要不要问钱另立项交用户拍板。以同一组输入对比主线与本分支的卡数、实际提交数、单镜和混合批量报价，另查待批落盘与任务中心列表。

当我在挑参考图、接工作流或让助手试模型时，我想看清这一次交什么、给谁，确认一次只办这一次，以便断线后仍能核对。① 选择图、工作流或已接模型。② 发起提取、认证或试跑。③ 主进程核对可执行模型和原单。④ 需要时看一张卡，明确接受或取消。⑤ 等回执。⑥ 查看提示词库、认证结果或试跑任务号。⑦ 有疑问先查原单，确需重发才确认新单。

真实任务供独立线复验（人工）：用浏览器中带查询参数的海报原图与局部截图各提取一次；在本机与远端各导入一份有图片输入的 ComfyUI 工作流；用已保存中转凭据做异步试图，提交中断后换提示词重问，再指定新单。PR1 不改画布、视频、价格展示或审批档位。已知坑包括网页可伪造点击、远端工作流也可有本地前缀、已受理后回包丢失。

| 目标 → 信号 | 比例与目标 | 基线及量具 |
|---|---|---|
| 做得成 → 接受后一次交付 | 成功样例中恰好一次提交且得到预期回执的比例 100% | 旧三口均走令牌，按 browserPromptExtraction.ipc.integration、runtimeComfyReconcile、tryModelSubmitBudget 的可控样本计，真实基线未验证 |
| 说得准 → 显示正确对象或风险 | 必问样本卡片与执行对象、风险相符率 100% | 浏览器 IPC 测试和 tryModelIntent.matrix 的卡片、原单夹具 |
| 控制权 → 没批准就不发，重放不增单 | 拒绝、断窗、重放样本新增提交率 0%，确认前已写批准率 0% | 旧试跑 claim 就写 approval.record，读 submissionIntent.test 的盘上记录和本机 HTTP 计数 |

### ★1b 连带界面

沿用中英词条与单一确认宿主。标签页显示忙、取消、失败或已存入库，卡显示真实来源主机、文件名或截图、读图模型。接入页保持认证中、完成或失败。Agent 回执保留 needs_input、still_processing、submission_unknown 和原单动作，未知重发卡提示可能多扣一次。任务列表不增加虚构画布节点，无新通知、撤销或工具。证据见 ★9。

### ★1c 老用户

项目、模型、凭据、审批设置、原入口和认证账不搬。旧试跑仍按原 scope 和原作业号查，读不到保留损坏原件，只能明确要求另开并再次确认。新尝试有自己的 Run，沿原认领记录找到最新单，旧单仍可查。内存令牌跨重启本就失效。降级可打开项目，旧版不认识新尝试的定位信息，回退前要核对未结试跑，勿在旧版重交。人工核查旧记录和重启矩阵，旧版实机降级未验证。

## ★2 谁说了算

- `node scripts/door-map.mjs runTask runWorkbenchTaskByVendor mintSpendGrant confirmSpendAndMintGrant grantSpend` 在主线 `df2d8f92f` 上为 20 写、13 读。按符号追一跳到 GUI、RPC、stdio、CLI、浏览器、认证、视频和 preload。改后 15 写、11 读，合计从 33 降至 26。根因合同另按相同符号集与 scope_paths 统计准入、投影、类型等引用，主线 37 扇（21 写、16 读），改后 49 扇（26 写、23 读）。
- `spend.pending-identity` 由 ProductionRun 持有 projectId + operationId，`productionPendingSpend.ts` 投影并复核卡版本。应用级任务用 app-executions，浏览器项目号只用于追踪。以 `cardHidden: true` 建草稿后，`presentations` 始终为空。项目面板仍只认打开的出价。附属任务由 `projectAppPendingSpendConfirm` 从唯一待批作业读取候选，同一内核生成 `PendingSpendConfirm`。回答前后用 `assertPendingSpendIdentity` 与修订号复核，决定时不撤回从未打开的出价。任务中心从仓库摘要读到隐藏草稿，列表和徽标均不计入。候选绑定执行模型。出价摘要只校验这一版，不能兑换令牌。渲染层只答本次请求。
- `spend.approval-decision` 既有生成门收据和信任档不变。`appSpendDecision.ts` 统一决定是否询问。浏览器读图、上一单未知或需确认的显式新单必问。其余由价目主人给出 `local` 即免问，不限来源，再看全自动策略，其余问一次。沿用 `spend.confirmation-card-mount`，不改画布 `spend.confirmation-requirement`。计价只问 `quoteFinalRequest`，估不出与本机分开。
- 问人无空闲超时。试跑 40 秒只结束等待，后台出站箱记受理，凭任务号轮询。认证由会话看门狗结束等待，已有远端号由 comfyOperationLedger 查历史，重放同一操作不再提交。浏览器由主进程结束请求，提示词库由原 runner 保存。未知保持未知。
- 认证会话同时负责派发和组装对外视图，迁入 Run 后格式化代码从基准 1380 行增到 1393 行。将会话投影和返回类型收进已有的 `integrationSessionRunView.ts`，单次克隆后按原白名单返回。用 `check:filesize` 验证会话文件不超过 1380 行。工作流只显示存在性和字节数，凭据只显示状态和作用域，逐模型结果仍可读。`integrationSession.ts` 保留 `runTask` 调用，付费入口普查仍应为 15 写、11 读。

## ★3 源头无错与单源演进

旧决定见 2026-10-27 浏览器提取与 2026-10-30 试跑认领设计。沿用各口令牌要维护两种身份，直接删闸会失去控制。采用现有应用级 `createSubmissionIntent`、Run 仓库、待批投影、批准记录与出站箱。认领写 authorization_required，禁止在这一步批准。回答后重读同一出价和版本，批准只覆盖这一作业和一次尝试，出站箱核过才把已批准准入和同一请求交给运行时。旧卡、旧单、异步竞争者都拿不到第二次派发。门表只负责发现新旁路。

**结构证明**（PR1）
- 试跑的 intentId 只定位模型下的原单，attemptId 是同一范围内的尝试号。首次尝试沿用原 Run 地址，此后每次尝试用独立 operationId，实际派发号由该 Run 的作业和 attempt 生成。旧版 issued.json 没有 operationId 时读原地址。先封存请求、再原子公布当前 Run，分配中断留下的半写草稿跳过不用。认领目录不可写时返回 claim_unavailable，不向供应商发请求。
- 三个入口只交给共享提交内核一份请求。出价从 Run 投影，回答时在同一把认领锁内重查当前 Run、修订、作业、封存请求摘要和卡版本。拒绝只收口，批准才落 approval.record。提交箱核准计划、模型与作业，maxAttemptsPerJob 为 1，自动重试额度为 0。认证和读图重放已用编号连安全重试都不能分配。
- RunTaskFn 的后两参强制带 RunApprovedAdmission 与绑定幂等键。运行时发出前核对节点号、供应商、模型、任务类型并只准通过一次。认证只在派发时推进 prepared，取消后不得再发。认证沿用价目主人给出的 ComfyUI 整体 local 判定。网页不能决定是否问人。试跑 params 中的授权、路由与候选身份字段不采信。
- 三处均无令牌注入。其余登记为 Run 的入口若重新铸币，或抽出一个无 runTask 的铸币函数，普查都报错。历史测试工具只在测试使用，PR2 删除令牌前还须处理它。

- **A3-PR1** 保留主线 `5c9e65a44` 对 `nomi:tasks:grant-spend` 全链的删除并验证入口未恢复。浏览器每次提取主进程生成新号，必问。认证使用账本原有 canonical runId，认证不按地址另判花费。试跑以原单认领尝试为单位，明确新单和上一笔未知均不得由策略代答。三口不用铸币函数或缺省准入，保留视频唯一旧路。
- **A3-PR2** 迁 `deconstructSpend.ts`、`deconstructVideo.ts`、`understanding.ts`，一批一个 Run，读图每镜与可选转写逐项绑定，每项只派一次，缓存先查，取消后不发剩余项。随后整包删除 `spendConfirmGrant.ts`、`spendGrant.ts`、`spendQuote.ts`、`tasks/taskSpend.ts`，迁出仍需的停止语义和准入类型，`runTask` 准入改必填，删缺省、旧类型与例外。到期日只认概念登记。
- 2026-11-28 的 6c233486e 已删除独立 check-run-task-grant 脚本。以 `taskTypes.ts`、`runtime.ts`、ESLint 的 run-task-grant 选择器和门表普查核查，禁止伪填 grantId。

### 【Mac 协调】已拍板 A · PR2 拆解免问边界（#1924 / 7776782270）

沿用 `electron/shared/canvas/shotTable.ts:186` 的 `DECONSTRUCT_ASK_ABOVE_CALLS = 30`，按实际调用数（N 镜加可选转写）计。PR1 原样保留。PR2 迁入 `ProductionRun` 时，将 30 次分界纳入 Run 批准规则，不另留豁免。

Run 输入类型必须区分发起来源。只有「在 Nomi 内由用户点按钮发起」的拆解请求才能在 30 次以内免问，超过 30 次则整批弹一次确认卡。TypeScript 类型必须让远端发起的请求无法取得免问资格，即使只调用一次也要弹卡。浏览器读图照旧永不免问。

**PR2 必须包含的三条迁移前后对比单测**

1. Nomi 内用户点击发起，`callCount === 30`（29 镜加转写或 30 镜不转写），不弹卡。
2. Nomi 内用户点击发起，`callCount === 31`（30 镜加转写），整批弹一次卡。
3. 远端发起，`callCount === 1`（单独转写），弹卡。

**历史决策依据 · 原 A/B 方案对比**

| 方案 | 创作者得到什么 | 代价 |
|---|---|---|
| A 保留 ≤30 次点击即确认，31 起整批问一次（推荐） | 沿用 2026-10-18「短片不弹，长片才弹」，单独转写与短片不多一步 | 必须确保 Nomi 内主动点击、预先冻结镜数和模型，30 次内也可能包含多笔 |
| B 每批都问一次，删门槛 | 短片也先看调用数和两路模型，防误点更直观 | 每次转写和短片多一步，需改拆解栏说明，推翻旧决定 |

两案都不允许超批或把网页点击当确认。量具为 deconstructSpend、deconstructCancellation 与 understanding 单测。

## ★4 全状态

空闲无卡。加载中按既有入口等结果。成功显示库条目、已认证或试跑产物。失败给原错误与下一步。部分成功保留已受理号，不宣称产物已保存。取消中等待当前动作收尾，已发请求不承诺撤回。过期或被替代的卡不能派发，重开当前操作。能力不可用时按原提示回模型设置补凭据、选可读图模型或打开 Nomi 再确认。最长页名与图名各按 browserPromptExtraction.ts 的 80 字符上限处理，截图走专用词条。最大一次一项、一张提取卡，长模型名沿已有卡布局。证据为 IPC 测试和人工中英走查。

## 5 中途表

每格依次为可见结果、提交风险、回执位置。未发指本次没有提交，已发按供应商结果核对，未知不能承诺退回。

| 状态 | 停 | 关窗 | 断网 | 重启 | 连点 |
|---|---|---|---|---|---|
| 准备 | 取消·未发·入口 | 请求结束·未发·入口 | 校验失败·未发·入口 | 重开·未发·原单 | 认领或忙·不增单·入口 |
| 待批 | 取消·未发·Run | 拒发·未发·Run | 仍可答·答前未发·卡 | 失去原卡·不自动发·原单 | busy 或查单·不增单·卡 |
| 提交中 | 停等待·可能已发·Run | 等回执·可能已发·Run | 待核·未知·Run | 查原单·未知·Run | 试跑与认证查单，读图另问·不自动增单·入口 |
| 已受理 | 停查看·已发·任务号 | 稍后查·已发·任务号 | 待取回·已发·原单 | 恢复查询·已发·任务号 | 查原单或新卡·已发·原单 |
| 终态或取消中 | 保留结果·按原单·库或回执 | 关闭·按原单·回执 | 保留记录·按原单·回执 | 核对·按原单·回执 | 明确新动作·另计·新 Run |

## 6 外部数据与失败

- 网页输入按 [BrowserPromptExtractionRunRequest](../../electron/shared/contracts/browserPromptExtraction.ts) 解析。页内自报地址不可信，转发读 webContents.getURL。缺图或模型拒发，不可信窗口直接拒绝。
- 窗口按 [rendererBridge](../../electron/capabilityCore/rendererBridge.ts) 校验接收方，只认 confirmed 严格为真。消失时读图报 RendererUnavailableError，试跑回 needs_input，ComfyUI 认证无需窗口代答。
- 工作流按 [候选契约](../../electron/tasks/comfyCandidateTest.ts) 校验修订、模型与输出。远端只查已有任务，有号不再创建。试跑按 [提交证据](../../electron/outboundDispatchEvidence.ts) 区分未到、明确拒绝、已受理、未知。断线不能归罪于密钥。
- 磁盘按 [仓库日志](../../electron/productionRun/productionRunRepository.ts) 校验。损坏隔离后新单仍要确认，写不成不发。浏览器图片和工作流媒体只进传输，不存进待批记录。

## ★7 性能

交互性能场景不适用。路径命中 task 与 productionRun，但没有新增交互、列表或逐帧工作。每次一项，避免将原图与认证媒体写进 Run。新增本地持久化有 I/O 成本，未测桌面 p95。试跑等待上限由 tryModelSubmitBudget 的假时钟加回环 HTTP 核实，不能用它推断 UI 耗时。

## 8 真实条件

Windows、英文界面、最小窗口、真实规模、干净安装、真付费、键盘全程均为 unverified。本线只准 Node、Vitest、TypeScript 和静态检查。回环上游与隔离目录验证程序行为，不能替代实机。

## 拍板图清单

不适用。复用同一张确认卡、词条、回执与交互，未新增界面或改布局。

## ★9 验收与回滚

独立验收由【Mac 协调】另派，报告链接待独立线提供。以下为动码前冻结的判据，结果按实际验证回填。什么都不做会在批准时点、门表与新单身份失败，全部拦下会在三口正例失败。

| 反例 | 结果（应满足） | 证据 |
|---|---|---|
| 只认领未回答，或篡改当前出价后再点同意 | 待批无批准，旧卡零派发，任务中心零行 | submissionIntent.test，查日志和 dispatch |
| 重复提交同一认领、不同主机重放、换参重问 | 最多一单，第二次只能观察原回执 | submissionIntent.test、tryModelIntent.matrix |
| 网页伪造来源、子帧、并发、取消、丢窗 | 真实主机、非主帧拒、busy、not-confirmed 或 RendererUnavailableError，零新增请求 | browserPromptExtraction.ipc.integration |
| 原图、截图分别接受，含模型别名 | 两次各有独立 Run，卡与真实模型相符，各一次请求并入库 | 同上，回环 HTTP |
| 回环、局域网、公网、空 baseUrlHint 的 ComfyUI | 四种认证均零卡、各提交一次，同键重放不再提交 | runtimeComfyReconcile、integrationSessionRuntimeInstall |
| 已有远端号后重启 | 只查历史，绝不发第二次创建 | comfyuiIntegrationSession、runtimeComfyReconcile |
| 请求批准、全自动、显式新单、上一笔未知、坏记录 | 非 local 普通策略问一次，全自动首单免问，重发必问且未知用专卡，拒绝 needs_input | tryModelIntent.matrix、tryModelSubmitBudget |
| 旧 IPC、复活铸币、新增未登记门、拿掉视频铸币 | 旧能力消失，门表反例报错，视频现有正例通过 | taskIpcHandlers、runtimeBridge、spendTokenDoors.census、check:concept-owners |
| 忘传准入、重复准入或用其他模型 | 编译或派发前拒，供应商零额外调用 | typecheck、ESLint、submissionIntent.test |

⑩ 所说与实际对象对照卡片和回执。⑪ 模型仍可选，ComfyUI 认证、试生成和普通档首单保持原免问行为。⑫ 无新增按钮，复查原确认、取消、再次发起。中英真实创作链、Agent 意图准确率和 UI 走查均待独立线。没有用户报障或转 fixed 的逃逸项。免费演练标记 `authorization_required` 与 `model-trial-uncertain-prior`，专用工作树 `feat/spend-a3-ports-pr1`。本线付费上限零，后续抽检须另获授权。回滚时按逆序撤回 A3-PR1 改动，先停发核对在途，保留原 Run，禁止重放。

### 功能分类
- [x] 花钱
- [x] 长跑 / 可打断
- [x] Agent 行为
- [x] 新增功能 / 性能
- [ ] 新界面 / 改交互
- [ ] 大数据量 / 画布 / 长列表
- [ ] 生成效果
- [ ] 数据格式

## 验收证据

基线反例单跑 `submissionIntent.test.ts -t "claim is pending"` 失败，未点头时已出现 approval。修后同例验证未批准、一次派发及重放拒绝。中间复验遇到两种磁盘边界，已纳入 tryModelIntent.matrix 的逐写入步骤杀进程测试与首单目录阻塞测试。门岗 `check:concept-owners` 核过 535 个概念。生成入口账与门表均以仓内脚本复算。

并行范围限定：3 份受保护的 retrieval 测试在自身 vi.mock 中保留一个禁止调用的旧 spy。测试专用声明只描述 mockClear 方法，生产模块的导出不存在，真实导出形状由 taskApi.removedGrant.test.ts 守住。禁区开放时应连同旧 spy 一起移除测试声明。另有 10 份历史开发走查脚本直接调过已删除的桥，不能拿来做新验收。后续由付费演练线改用真实 Run 入口，本线不执行这些脚本。

- spend-walks：未验证：本线禁止 UI。
- spend-paid-sample：未验证：本线禁止付费。
- spend-fault-injection：本地 Vitest 见下方对照。含试跑 227 格矩阵、读图 18 例、认证与重启 5 例、门表 10 例。回环供应商、受控目录和 Node 子进程均不产生真实消费。未验证桌面端故障注入。
- run-e2e-chain：未验证：禁止 Electron，仅验证 Node 链。
- agent-intent-eval：未验证：未跑真实模型。
- perf-scenario：不适用：纯后端准入重构，无新交互或既有性能场景改动。

### 2026-12-17 主线与 PR1 实测

`delivery:preflight` 通过时主线为 `fef4244f3`，主线更新后按 `978ffb47e1528a1ef2f738579228e000fc8e6993` 复测。用 `git archive origin/main` 导出独立目录，在两树执行 `pnpm exec vitest run electron/spendPorts.matrix.test.ts electron/tasks/comfyLan.ipc.integration.test.ts --reporter=verbose`。两份用例各树分别通过 14 和 3 例。原始目录地址保留到 HTTP 传输边界，仅访问回环假供应商。模拟窗口通过 rendererBridge 回答，关窗用清空接收方模拟。认证隔离工作流准备和媒体解码，局域网试生成另走真实导入、PNG 校验和候选晋级。

两树各有 6 张卡、14 次创建、2 次 GET，20 格的卡数、意图和 HTTP 请求逐项相同。下表每格为 `spend.confirm 次数 / 创建 POST 数`。查单和取图不产生新单。空地址写入目录后为 null。全自动的两组分别模拟首单已受理和提交后断线。

| 入口与动作 | origin/main | PR1 | 收到的请求 |
|---|---:|---:|---|
| 读图确认 | 1 / 1 | 1 / 1 | POST /v1/chat/completions |
| 读图拒绝 | 1 / 0 | 1 / 0 | 无 |
| 读图关窗 | 1 / 0 | 1 / 0 | 无 |
| 认证 · 127.0.0.1 | 0 / 1 | 0 / 1 | POST /prompt |
| 认证 · 192.168.1.42 | 0 / 1 | 0 / 1 | POST /prompt |
| 认证 · 公网域名 | 0 / 1 | 0 / 1 | POST /prompt |
| 认证 · 空 baseUrlHint | 0 / 1 | 0 / 1 | POST /prompt |
| 试模型 · 普通档 | 1 / 1 | 1 / 1 | POST /jobs |
| 全自动首单 · 已受理 | 0 / 1 | 0 / 1 | POST /jobs |
| 核对已受理原单 | 0 / 0 | 0 / 0 | 无 |
| 非 ComfyUI 已受理后显式新单 · 确认 | 1 / 1 | 1 / 1 | POST /jobs |
| 全自动首单 · 断线 | 0 / 1 | 0 / 1 | POST /jobs |
| 核对结果未知原单 | 0 / 0 | 0 / 0 | 无 |
| 非 ComfyUI 未知后显式新单 · 确认风险 | 1 / 1 | 1 / 1 | POST /jobs |
| 普通档 ComfyUI · 127.0.0.1 | 0 / 1 | 0 / 1 | POST /prompt |
| 普通档 ComfyUI · 192.168.1.42 | 0 / 1 | 0 / 1 | POST /prompt |
| 认领未答 | 0 / 0 | 0 / 0 | 无 |
| 局域网试生成 · comfy-candidate-test | 0 / 1 | 0 / 1 | POST /prompt、GET /history/lan-job、GET /view |
| 局域网任务 · nomi:tasks:run | 0 / 1 | 0 / 1 | POST /prompt |
| 画布单镜、混合报价 | 0 / 0 | 0 / 0 | 无 |

两树单镜均为 `kind=local`、`usd=0`，不印金额。混合两项只有 Relay 的 12 点，未知项为 0，中英文逐字为「12 点」「12 credits」。两树仅为下列两项调整基线测试断言，其余断言相同。

| 迁移项 | origin/main | PR1 |
|---|---|---|
| 认领未答的审批事件 / 审批账 | 1 / 1 | 0 / 0 |
| grant-spend 处理器 / preload 方法 | 有 / 有 | 无 / 无 |

另测交叉场景，在普通档 ComfyUI 已受理后用 `newAttemptOf` 另开一单。回环和局域网主线均为 0 卡、1 POST。按显式新单必问的优先级，PR1 均为 1 卡、确认后 1 POST。`submissionActions` 的 `newAttemptRequiresUserConfirmation` 固定为真。主线试模型经过旧令牌路径后仍按 local 免问。此处两条要求冲突，待协调裁决。

补测同一单的安全重试。显式新单被拒或窗口关闭后，普通调用曾在这两例中各发出 1 次未经答复的 POST。现在认领时把显式新单来源随请求封存，重试仍由 `askForAppSpend` 判断。两例重试各 1 张卡，再次拒绝或关窗后均为 0 次 POST。永久用例见 `submissionIntent.test.ts` 中的 `explicit`。

修前 `ba30f9edd` 的 9 个定向用例中 5 个失败，覆盖三种非回环认证、普通档 ComfyUI 试模型和隐藏草稿。修后 9 项通过。恢复主线的完整自检注释后，`integrationSession.ts` 原始 1298 行，仓库 `analyzeSource` 归一化后 1340 行，主线 1380 行。
