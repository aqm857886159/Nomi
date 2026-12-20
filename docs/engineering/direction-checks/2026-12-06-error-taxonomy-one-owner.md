# 方向检查：错误分类与问题详情收口唯一主人（RW）

**这一处的全图在哪**：`docs/engineering/seams.json:141-160` 已登记交接处 `upstream-error-reason`（「上游错误 → 创作者看见的原因」，全图 `docs/plan/2026-11-22-gen-chain-s4.md`）；全仓错误注册表与 12 处调用方对照真源见 `docs/research/2026-12-05-o-loop/registry-map.md`。

> 前序复盘：`docs/engineering/direction-checks/2026-11-18-failure-classify-one-home.md` 当时定稿「抽纯共享叶子收进 `electron/shared/generationFailure.ts`（33 档）」。之后 14 天内该文件又出现 5 个 `fix`（`fix-churn.mjs` 实测下一刀为第 6 个），整条 `upstream-error-reason` 交接处 14 天内累计修补 14 次，`electron/shared/vendorFailure.ts` 亦命中 14 天第 3 个 `fix`。本文交代为什么换掉 `2026-11-18` 的落点、三条路线对比及传输层边界。

### 0. 一句话根因

`2026-11-18` 只把分散的自由文本正则与 33 档旧枚举搬进了 `generationFailure.ts` + `generationFailureKinds.ts`、靠门岗 AST 后扫防绕过，既未在源头收成闭合的 `{ class, code }` 契约、也未清零全仓并存的离散码表（基础扫描 19 项包含在扩展扫描 27 项内，广义扫描 30 项 + 3 处公开集合共 33 项），导致上游新错误形态一来仍只能在 33 档与检测器里打补丁。

### 1. 归类表：bug → 直接原因 → 类

| 提交 / bug | 直接原因 | 类 |
|---|---|---|
| `e00f4dff1`（2026-11-22，`gen-chain-s4`） | 上游 403/429 余额码曾被状态码表猜成 `auth`/`quota`，改到 `vendorFailure.ts` 后 `generationFailure.ts:223` 的 `detectBalance` 纯文本检测仍保留「等 S7 删」 | 传输结构与自由文本判据双轨并存 |
| `5d08ae050` / `44415ef64`（2026-11-27，`fix(error)`） | 上游诊断/HTML/栈帧漏进可读报错或 Agent 未知错误，只得连续收紧 `generationFailureDetect.ts` 技术报文正则边界并修 `generationFailure.ts` | 靠正则猜原始文本区分业务话与技术壳 |
| `49bdfd822`（2026-11-28，`fix(agent)`） | HTTP 200 SSE 流内报错与输出截断丢失结构字段，必须在 `generationFailure.ts` 与 `vendorFailure.ts` 补协议分支 | 缺统一问题详情载体与协议投影边界 |
| `b88e4c82c`（2026-12-02，PR `#1764` / 关联 `#1762`） / `4ccad68cc`（2026-12-06，`#78`） | 参考/恢复语义变化再次改到 `generationFailure.ts` 的分类优先级与证据保留 | 判定优先级与恢复证据硬编码在 33 档旧链 |
| 离散码表并发漂移（`registry-map.md` #10/#12/#20/#21/#22） | `src/workbench/ai/agentFailureDiagnostics.ts:1`（正则猜大类）、`electron/telemetry/telemetryEvents.ts:59`、`electron/shared/contracts/telemetry.ts:35,57,65,99` 等各自维护失败枚举 | 无全局注册表唯一主人与扫描门岗 |

### 2. 为什么这一类会一直出现

1. **为什么换掉 `2026-11-18` 的落点**：`2026-11-18` 把判据收进 `electron/shared/generationFailure.ts:339`（`decideGenerationFailure`）和 `electron/shared/generationFailureKinds.ts:6-73`（33 档 `GenerationErrorKind`），但存在三处结构缺陷——① **仍依赖自由文本与旁路门岗后扫**：`generationFailure.ts:205-254,317` 仍排队调用 `generationFailureDetect.ts:1-539` 做关键词/正则嗅探，再用 `check-concept-owners` 的 `failure-decision-bypass` AST 扫描事后拦截出口改判，无法在类型层物理阻断新分支；② **与全仓外部/局部错误注册表并存**：全仓扩展扫描命中 27 份导出错误枚举（含基础扫描 19 项及 `generationFailureKinds.ts` 本身；广义 30 项 + 3 处公开集合共 33 项，`registry-map.md` §1–2），`AgentFailureCategory`、遥测枚举与连接器各自为政；③ **缺乏唯一标准的问题详情契约**：画布、Agent 面板（`F-E-2`）、接入探测（`F-E-3`）、遥测与反馈仍消费不同形状，没有 RFC 9457 五字段语义收口。因此本次**同 commit 删掉** `generationFailure.ts` 与 `generationFailureKinds.ts`（以及 `#10`/`#12`/`#20`），改为唯一主人 `electron/shared/observability/errorTaxonomy.ts`（闭合 `{ class, code }` + RFC 9457 `NomiProblemDetails`）配 `scripts/check-error-registries.mjs` 硬门岗。
2. **传输层边界（`registry-map.md` #31，第 73 行）**：`electron/shared/vendorFailure.ts:10` 的 `VendorErrorCategory`（8 码）**保留为传输层协议**，只负责把 HTTP 状态码、上游 `error.code`/`error.type` 等协议事实归一；进入 `electron/shared/observability/errorTaxonomy.ts` 时，**只从 `VendorErrorCategory`（及既有结构化码）投影成闭合 `{ class, code }`，不另读原文、不另写正则**。
3. **三条体验铁律（类根因落点）**：落到 **⑫ 点了=以为的**——创作者在画布、分镜、任务中心、内置助手与外部助手（MCP）看到的原因与可点下一步动作必须同源；只要仍允许出口或正则各自猜错，同一失败在各面板仍会给出不同归因与恢复按钮（⑩ 意图参数、⑪ 模型参数清单不直接适用本类）。

### 3. 不改结构的话，接下来会冒出什么（2–3 个可验证预测）

| 预测 | 怎么验证（命令或步骤） |
|---|---|
| 1. 不删 `generationFailure.ts` / `generationFailureKinds.ts` 而继续沿原方向打补丁，新增一个任务入口（如接入探测 `F-E-3` 或新遥测事件）仍会写出第 28+ 份失败枚举或正则猜类 | 在 `origin/main` 跑 `registry-map.md` §1 扩展 `git grep` 命令（`[^A-Za-z]|$`）及 `pnpm run check:error-registries`（Slice 1 落门岗后在旧 main 上必红） |
| 2. 若 `errorTaxonomy.ts` 跨过 `VendorErrorCategory` 边界再去读原文或写正则，同一组 HTTP 状态码/上游码与自由文本将再次发生优先级冲突（复演 `403` 余额被正则抢判） | 在分类单测里输入带 `VendorErrorCategory` 的载荷与含干扰词原文，验证 `{ class, code }` 只由传输层类别/确证码投影得出 |
| 3. 若不迁全 `generationFailure` 的 12 个非测试调用方并留 `re-export` 兼容壳，新老导入长期双轨并存，继续触发 `fix-churn` 热点计数 | 运行 `git grep -l -E "generationFailure['\"]" origin/main -- src electron ':!*test*' ':!*spec*'` 核对迁前 12 文件、迁后必须为 0 |

### 4. 靶子独立性检查

- **独立性与先例**：现有行为基线由五出口对拍 `src/workbench/observability/failureExits.parity.test.ts`、三门归一语料 `electron/vendor/vendorFailureCorpus.test.ts` 及全部既有文案/动作单测钉住；`2026-11-18` 搬家时已确认无「修对了反而掉分」的先例。
- **Slice 1 双反例判据（`7454816053` §三 ★9）**：①「什么都不做」必红——`check:error-registries` 在未收口前的 `main` 上运行必红；②「全部拦下」必红——把所有失败都归入 `unknown` 的实现，分类与五出口对拍单测必红；③ 现有失败文案快照在 Slice 1 切接期保持逐条不变（界面变更归 Slice 3）。

### 5. 这一整块归谁（P0）

这一整块：全仓失败分类、闭合 `{ class, code }` 遥测/诊断标签、RFC 9457 问题详情契约及各出口投影（含 `VendorErrorCategory` 传输层归一边界）。
归谁：语义标准遵循 RFC 9457 Problem Details（https://www.rfc-editor.org/rfc/rfc9457.html）与 OpenTelemetry `error.type` 规范（https://opentelemetry.io/docs/specs/semconv/attributes-registry/error/）；本仓既有传输层协议边界归 `electron/shared/vendorFailure.ts:10`（`VendorErrorCategory`），旧判据暂居 `electron/shared/generationFailure.ts:339` 与 `electron/shared/generationFailureKinds.ts:6`（O-loop Slice 1 同 commit 删掉并迁入唯一主人 `electron/shared/observability/errorTaxonomy.ts`；不引入 Sentry/OTel 运行时 SDK，守住 `docs/engineering/self-written.json` 的 `telemetry-pipeline` 全闭合白名单底线）。
我们哪里绕开了它：`electron/shared/generationFailure.ts:205-254,317` 在 `structured?.category` 之外继续调用 `generationFailureDetect.ts:1-539` 对原文做自由文本正则猜错，并与 `electron/shared/generationFailureKinds.ts:6-73`（33 档）、`electron/telemetry/telemetryEvents.ts:59`、`electron/shared/contracts/telemetry.ts:35,57,65,99`（27 项扩展扫描枚举）及 `src/workbench/ai/agentFailureDiagnostics.ts:1`（`AgentFailureCategory` 正则猜类，命中 30 项广义扫描；连同 3 处公开集合共 33 项）并存；`src/workbench/observability/classifyError.ts:6`、`narrate.ts:84-89` 等 12 个非测试文件仍绑定旧 `generationFailure` 导出，缺少 `check:error-registries` 在源头阻断第二套码表。

### 6. 三条路对比表 + 推荐

| 选项 | 做什么 | 代价 | 选了以后同一类还会不会出现、从哪出现 | 风险 | 推荐 |
|---|---|---|---|---|---|
| 沿原方向修（`7454816053` §一 路线 A） | 保留 `generationFailure.ts`（33 档）、分散码表与正则检测器，只在 9 事件与局部枚举上继续补分支 | 单次改动小 | **会继续出现**：自由文本正则与多套局部枚举并存，每新增上游报错或面板表面就会再修一轮 | 继续维持 14 天 14 次高频返工与规则漂移 | 否 |
| 换一种做法：引入第三方 SDK（`7454816053` §一 路线 B） | 引入 OTel / Sentry SDK（https://github.com/getsentry/sentry-electron）接管错误归类与遥测采集上报 | 接入与包体积改造大；需改动既有出站管道 | 通用采集字典无法在编译期物理阻断提示词/本机路径外泄 | 破坏 `hasExactKeys` + `isPrimitive` 物理白名单可自证承诺及 `self-written.json` 边界 | 否 |
| **换一种做法 + 先删再合并（`7454816053` §一 路线 C）** | 路线 C 整体先删再合并、按 `7454816053` §二 2.3 分片并在每片各自同 commit 删旧不留壳：Slice 1 同 commit **新建** `electron/shared/observability/errorTaxonomy.ts`（对齐 RFC 9457 https://www.rfc-editor.org/rfc/rfc9457.html 五字段与 OTel `error.type` https://opentelemetry.io/docs/specs/semconv/attributes-registry/error/ 低基数 `{ class, code }`）与 `scripts/check-error-registries.mjs`，同 commit 删掉 `generationFailure.ts`、`generationFailureKinds.ts`（33 档）、`#10`/`#12`/`#20` 并全量切接 12 个调用方；**保留** `electron/shared/vendorFailure.ts:10` 为传输层协议边界，`errorTaxonomy.ts` 只从它投影、不另读原文不写正则；Slice 2 同 commit 删 5 套遥测旧枚举（`#21`/`#22`），Slice 3 同 commit 删 `NodeFailureDetails.tsx` | 一次性切接 12 个调用方并更新 `diagnostics.generation-error-copy.json`、`production.shot-generation-ownership.json`、`model-call.failure.json` | **不会再从双轨/第二码表出现**：`{ class, code }` 闭合类型 + `check:error-registries` + `check:concept-owners` 源头拦死新增离散码表与绕过正则 | 切接期需用五出口对拍表与已有单测锁死界面现有文案快照不变 | **是（推荐）** |
| 删掉（最小可删边界，随路线 C 执行） | 最小可删单位：`electron/shared/generationFailure.ts`、`electron/shared/generationFailureKinds.ts`（33 档）、`#10` `onboardingBridgeTypes.ts:119`、`#12` `canvasReadSurfaceRegistry.ts:17`、`#20` `agentFailureDiagnostics.ts:1`（禁留 `re-export` 与别名）；**不可删**：错误分类与恢复动作本身及 `VendorErrorCategory` 传输层归一（否则退回裸英文与误重试）；老用户已落盘历史遥测枚举与反馈 `errorCode`（含历史 33 档失败码）在 `intake:radar` 聚合边界按单源历史映射表（`registry-map.md` §4 表 A，`aggregate.mjs`）归入 `{ class, code }`，已有失败文本展示兼容留在导出边界、Slice 1 不改现有文案快照 | 零兼容壳，须同步完成 12 个调用方迁移 | 单独只删不立唯一主人会丢失失败归因与动作；配合路线 C 同 commit 执行则彻底收口 | 误删 `VendorErrorCategory` 传输映射或遗漏 12 个调用方之一会导致编译/运行断裂 | 随路线 C 同 commit 执行 |

### 7. 用户要权衡的核心

在不引入第三方遥测 SDK、不改动传输层协议事实边界（`VendorErrorCategory`）和现有失败文案快照的前提下，一次删掉被反复修补的 `generationFailure.ts` 与 33 档 `generationFailureKinds.ts`、把全仓错误码收归唯一的 `errorTaxonomy.ts`（`{ class, code }` + RFC 9457 五字段），用单源类型与门岗替换持续按报错句子打补丁的循环。

## 特征测试清单（动结构前先锁住）

- `src/workbench/observability/failureExits.parity.test.ts`：画布 / 分镜 / 任务中心 / 内置助手 / 外部助手五出口对拍基线（19 组输入，锁住 Slice 1 迁后文案与动作不变）。
- `electron/vendor/vendorFailureCorpus.test.ts`：三扇门归一语料与双反例判别基线（锁住 `VendorErrorCategory` 传输层边界不变）。
- 既有失败分类与出口行为基线：`src/workbench/observability/generationFailureActions.test.ts`、`src/workbench/observability/generationFailureSurfaces.test.tsx`、`src/workbench/observability/retrievalStageClassification.test.ts`、`src/workbench/observability/narrateWithoutTask.test.ts`、`src/workbench/observability/noChargeClaims.test.ts`、`src/workbench/observability/vendorQuoteProvenance.test.ts`、`src/workbench/observability/legacyEvidence.test.ts`、`src/workbench/observability/localProcessingError.test.ts`、`src/workbench/observability/modelKindMismatch.test.ts`、`src/workbench/observability/noTextBrainError.test.ts`、`src/workbench/observability/opaqueFailure.test.ts`、`src/workbench/ai/lane/laneCommandFailure.test.ts`、`src/workbench/creation/storyboard/exec/storyboardFailureCopy.test.ts`、`electron/capabilityCore/mcpToolResults.test.ts`、`electron/capabilityCore/mcpRpcError.test.ts`、`electron/agentLane/fcAgentScenarios.test.ts`。
- 尚待 Slice 1 / 2 / 3 补充钉住（不在本次纯文档 PR 提前写码）：`scripts/check-error-registries.mjs`（Slice 1 新建并验证 `main` 上必红）、`redactKernel` 与遥测白名单（Slice 2）、`ErrorDetailsDisclosure` 与 `F-E-2`/`F-E-3` 界面呈现（Slice 3）。

## 12-16 余项：400 猜参数

**现象**：秘塔付费样片（2026-12-15）回 `400 {"error":{"type":"bad_request_error","message":"Idempotency-Key 不能超过 128 个字符 (2013)"}}`——真原因是我们发的请求头超长，卡片却说「参数不被接受 · 请检查比例 / 尺寸」、主按钮红色「重试」。

**为什么 Slice 1 没收住**：Slice 1 只把「传输类别 → 原因」收成一张表（`TRANSPORT_REASON`），表里 `input → input` 原样继承了传输层的「400 / 422 / 409 / 业务码 = input」。传输层的 `input` 只说「请求被拒」，原因层把它读成「参数错」——这是在唯一主人里留下的一处猜。另有第二个家 `electron/agentLane/laneTraceRecorder.mts` 的 `assistantProblem` 自写状态码表（每个 4xx 记成 `input`），轨迹身份和卡片说法分叉。

**改法（源头）**：
- 原因层拆开：服务商回了话（`vendorAnswered`）而码没点名参数（`parameterNamed`，码表 `PARAMETER_REJECTION_CODES` 唯一一份，传输层和原因层共读）→ 新原因 `request-rejected`（class `unknown`，不归给创作者）；点名了才是 `input`。只拆原因，不增传输类别（`generationFailureWire` 里存量载荷的 `category:'input'` 照样能被新规则读对，老卡升级后自动换说法）。
- 两类都是确定性失败：主动作「换个模型」，「重试」降为次动作（同文件头「确定性失败给换个模型」那条规则）。
- 原话放哪成了 `GENERATION` 表的一列（`quote: 'body' | 'details'`），投影只给 `bodyQuote` 或 `providerMessage` 其一——同一句原话不可能同时出现在正文和技术详情。
- 第二个家删掉：`assistantProblem` 的服务商分支改成 `decideProblem(readGenerationFailureEvidence(...))` 的 `{ class, code }` 投影。
- 服务商根本没回过话的 `input`（发送前请求头守卫拦下：没有状态码、没有业务码）→ `submission-not-sent`「这次生成没有发出去」，不再说「服务商不接受其中一项参数」。同一个 `inputReason` 判，不加特例分支。
- 说明里提到的东西必须在同一个界面上找得到：`request-rejected` 有原话时给三句，各跟各的界面走——紧挨正文原话的 `quoteHint`（只和原话捆在一起交出去：`bodyQuote: { text, hint }`），带技术详情的界面（`describeSurfaceFailure` 的调用方：Agent 错误条、SurfaceFailure）用 `detailsHint` 指过去，没有原话也没有技术详情的 toast 用不提界面元素的顶层 `hint`。拿不到原话的界面在类型上就拿不到「照原话改」那句。
- 传输层 `upstreamMsg` 截到 256 字时带「…」（`vendorHttp` 同一个截断点），不再像话没说完。

**部分撤回 2026-12-07 Slice 3「原话只进技术详情」**：只对服务商回了话的 `request-rejected` 与 `input` 两类，原话进卡片正文（标「服务商原话」、默认两行、放不下才给「展开」）。理由：这两类我们说不出比服务商更准的原因，它的原话是创作者唯一能照着改的依据；技术文本过滤（JSON / HTML / 堆栈 / 我们的占位）照旧生效。

**再出现会从哪来**：上游用 `param` 字段而非 `code` 点名参数（OpenAI 式 `code: null, param: 'size'`）。这一刀不读 `param`（`jsonUtils` 在 #1980 的文件清单里）；#1980 已合入，由协调派一刀把 `param` 接进同一张判据（`jsonUtils` 读 `param`，把 OpenAI 式的 400 归到 input）。另一处同类残留：既有几类的说明（如 `localProcessing.hint`「具体原因在下方的技术详情里」）也会进没有技术详情的 toast（浏览器取提示词失败、样片行定稿失败）；这一刀只把 `request-rejected` 做成按界面分句，其余类留给同一套 `detailsHint` 做法收口。
