# 【伙伴 · O-loop · G1】全仓错误注册表、调用方、脱敏器与老数据映射对照清单

- **日期**：`2026-12-06`
- **核对基线**：`origin/main`（全部命令在仓库根目录可直接重跑，零仓外依赖）

---

## 1. 可重跑 `git grep` 命令（使用 `([^A-Za-z]|$)`，实测结果精确对账）

> 说明：`git grep -E` 下 `\b` 在部分实现/边界中会漏匹配或返回 0，统一使用 `([^A-Za-z]|$)` 作为单词右边界。

```bash
# 1. §2 原式精确扫描（命中 19 个文件）
git grep -l -E "export (const|type|enum) [A-Za-z]*(ErrorCode|ErrorKind|FailureKind|FailureCode)s?([^A-Za-z]|$)" origin/main -- src electron ':!*test*' ':!*spec*' | sort
# -> 19

# 2. 扩展扫描（含 ErrorCategory / FailureReason / ProblemCode，命中 27 个文件）
git grep -l -E "export (const|type|enum) [A-Za-z0-9_]*(ErrorCode|ErrorKind|FailureKind|FailureCode|ErrorCategory|FailureReason|ProblemCode)s?([^A-Za-z]|$)" origin/main -- src electron ':!*test*' ':!*spec*' | sort
# -> 27

# 3. 广义扩展扫描（含 FailureCategory / ErrorReason / ConfigReadFailureReason 等，命中 30 个文件）
git grep -l -E "export (const|type|enum) [A-Za-z0-9_]*(Error|Failure|Problem)(Code|Kind|Category|Reason|Type)s?([^A-Za-z]|$)" origin/main -- src electron ':!*test*' ':!*spec*' | sort
# -> 30

# 4. Slice 1 须同步切接的 generationFailure 非测试调用方（命中 12 个文件）
git grep -n -E "generationFailure['\"]" origin/main -- src electron ':!*test*' ':!*spec*'
# -> 12 个文件
```

---

## 2. 19 项（+14 扩展项 = 33 项）错误注册表处置对照表

### 2.1 §2 原式扫描命中的全部 19 个文件

| # | 文件:行（`origin/main` 实核） | 导出符号与规模 | 处置结论 | 唯一目标落点与理由（Slice 1 执行） |
|---:|---|---|---|---|
| **1** | `electron/shared/nomiErrorCodes.ts:15` | `NomiErrorCode`（17 码） | **并入单源** | 领域/IPC 核心机器码并入 `electron/shared/observability/errorTaxonomy.ts` 闭合 `ErrorCode`，保留编码原语与 `NOMI_ERROR_ONLY_BEFORE_SUBMIT`。 |
| **2** | `electron/shared/generationFailureKinds.ts:6,248` | `GenerationErrorKind`（33 码）+ `GENERATION_ERROR_KINDS` | **同 commit 删掉** | **Slice 1 同 commit 直接删除该文件**（连同 `electron/shared/generationFailure.ts`），33 档收敛进 `errorTaxonomy.ts` 唯一 `{ class, code }` 表，零双轨。 |
| **3** | `electron/shared/agentLane/laneErrorCodes.ts:36,84` | `LANE_ERROR_CODES` / `LaneErrorCode`（24 码） | **并入单源** | Agent 命令失败码全量注册进 `errorTaxonomy.ts`。 |
| **4** | `electron/shared/agentLane/laneToolFailureEnvelope.ts:125,147,152` | `LaneToolOwnFailureCode`（13 码）+ `CLOSED_TRAJECTORY_TOOL_FAILURE_CODES` | **并入单源** | Agent 工具失败闭合码并入 `errorTaxonomy.ts`，兼作 `agent.tool.failed` 与 S9 轨迹白名单唯一来源。 |
| **5** | `electron/shared/contracts/browserCaptureError.ts:4` | `BrowserCaptureErrorCode`（10 码） | **并入单源** | 浏览器素材捕捞失败映射入 `{ class, code }`。 |
| **6** | `electron/shared/contracts/tikhubErrorKinds.ts:22,35` | `TIKHUB_ERROR_KINDS` / `TikhubErrorKind`（10 码） | **并入单源** | 分享链接导入失败映射入 `{ class, code }`。 |
| **7** | `electron/shared/canvas/videoDepthRun.ts:54` | `VideoDepthErrorCode`（8 码） | **并入单源** | 视频深度任务失败映射入 `{ class, code }`。 |
| **8** | `electron/shared/videoCapabilities/planResolutionContracts.ts:45` | `GenerationResolveErrorCode`（5 码） | **并入单源** | 分镜执行计划解析失败映射入 `{ class, code }`。 |
| **9** | `electron/providerAdapter/existingConnection.ts:18` | `ExistingConnectionErrorCode`（9 码） | **并入单源** | 已有连接增量接入失败映射入 `{ class, code }`（支撑 `F-E-3`）。 |
| **10** | `src/desktop/onboardingBridgeTypes.ts:119` | `ExistingConnectionErrorCode`（9 码） | **同 commit 删掉** | 与 #9 完全重复定义；Slice 1 同 commit 删掉改为单源导入。 |
| **11** | `electron/ai/onboarding/modelListResponse.ts:4` | `ModelListFailureKind`（7 码） | **并入单源** | 拉取模型列表失败映射入 `{ class, code }`（支撑 `F-E-3`）。 |
| **12** | `electron/capabilityCore/canvasReadSurfaceRegistry.ts:17` | `SurfacePortErrorCode` | **同 commit 删掉** | 纯别名重导出，无存在必要，直接删。 |
| **13** | `electron/capabilityCore/verifiedCapabilityInvocationRuntime.ts:54` | `CapabilityInvocationErrorCode`（4 码） | **同 commit 删掉并改 `Extract`** | 先在 #15 `surfacePortBinding.ts` 把 `CAPABILITY_TRANSPORT_PUBLIC_ERROR_CODES`（原 `ReadonlySet<string>`）改为 `as const` 元组并导出 `CapabilityTransportPublicErrorCode`，再在此处改为 `Extract<CapabilityTransportPublicErrorCode, ...>` 派生。 |
| **14** | `src/workbench/generationCanvas/videoDepth/workerProtocol.ts:20` | `VideoDepthWorkerErrorCode`（4 码） | **局部协议保留（附理由）** | Web Worker ↔ 主线程 `postMessage` 私有协议子集；在 `videoDepthClient.ts` 边界立即转为 `{ class, code }`。 |
| **15** | `electron/shared/surfacePortBinding.ts:417,434,449` | `SurfacePortWireErrorCode`（14 码）+ `CapabilityTransportVerificationErrorCode`（5 码） | **局部协议保留（附理由）** | Electron `MessagePort` 传输线协议码，在工具输出与 UI 出口经线编解码层归入 `{ class, code }`（并补全 #13 类型元组）。 |
| **16** | `electron/export/ffmpegGraphPrimitives.ts:12` | `FfmpegFiltergraphErrorCode`（4 码） | **局部协议保留（附理由）** | FFmpeg 滤镜图内部装配异常枚举；在 `exportJobManager.ts` / `exportApi.ts` 边界立即转为 `{ class, code }`。 |
| **17** | `electron/capabilityCore/rpcError.ts:11,31,38` | `RpcPolicyErrorCode` / `RpcProjectSessionErrorCode` / `RpcPublicErrorCode` | **局部协议保留（附理由）** | 本地 `127.0.0.1` HTTP RPC 策略与 HTTP Status 协议映射；在 `mcpToolErrorResults.ts` 出口收进 `{ class, code }`。 |
| **18** | `electron/shared/integrationContract.ts:37,59` | `INTEGRATION_ERROR_CODES` / `IntegrationErrorCode`（8 码） | **局部协议保留（附理由）** | 外部接入校准状态机乐观锁冲突码，在 MCP/UI 出口转为 `{ class, code }`。 |
| **19** | `src/ui/onboarding/capabilityContractDraft.ts:96` | `CapabilityDraftErrorCode`（17 码） | **局部协议保留（附理由）** | 纯表单字段即时输入校验状态，绑定表单栏红字，非任务执行失败。 |

### 2.2 扩展扫描补充 14 项（#20–#33，覆盖 27/30 扫描增量及 3 处公开码集合）

| # | 文件:行 | 符号 | 处置结论 | 理由 |
|---:|---|---|---|---|
| **20** | `src/workbench/ai/agentFailureDiagnostics.ts:1` | `AgentFailureCategory` | **同 commit 删掉** | 正则嗅探 `error.message` 猜测报错大类，违背 S1，Slice 1 删除。 |
| **21** | `electron/telemetry/telemetryEvents.ts:59` | `UpdateFailureReason`（`network\|parse\|other`） | **同 commit 删掉** | 遥测独立升级失败枚举，Slice 2 收进 `{ class, code }` 后删除。 |
| **22** | `electron/shared/contracts/telemetry.ts:35,57,65,99` | `OnboardingFailReason` / `AgentFaultCategory` / `ExportFailureReason` / `GenerationLocalRefusal` | **同 commit 删掉** | 4 套局部遥测失败枚举，Slice 2 收进 `{ class, code }` 后删除。 |
| **23** | `electron/shared/updateReminder.ts:34` | `UpdaterErrorReason`（`offline\|interrupted\|other`） | **保留 UI 话术分流（不混入遥测映射）** | 仅用于更新弹窗前端话术，从未进遥测；对齐单源语意但不与表 A 混淆。 |
| **24** | `electron/shared/generationProblem.ts:45` | `GenerationProblemCode`（8 码） | **并入单源** | 起草/工具入参准入拒绝闭合码，注册为 `{ class, code }`。 |
| **25** | `electron/shared/agentCapabilities/admissionRejectionHints.ts:16` | `AdmissionRejectionCode`（7 码） | **并入单源** | MCP + Agent 参数准入拒绝提示码，并入单源。 |
| **26** | `electron/shared/generationFailureCopy.ts:15,155` | `TOOL_ERROR_CODES` / `TOOL_ERROR_HINT` | **并入单源** | MCP 公开错误码及提示映射，按 S2 对齐。 |
| **27** | `electron/shared/generationFailureWire.ts:257` | `PUBLIC_ERROR_CODES` | **并入单源** | 外部公开错误码聚合集合，对齐单源。 |
| **28** | `electron/localSpeech/localSpeechErrors.ts:16` | `LocalSpeechFailureReason`（10 码） | **并入单源** | 本地转写失败映射入 `{ class, code }`。 |
| **29** | `electron/providerAdapter/types.ts:155` | `AdapterCompileFailureReason`（2 码） | **并入单源** | 适配器编译错误映射入 `{ class, code }`。 |
| **30** | `electron/shared/projectDeleteIntent.ts:38` | `ProjectTrashFailureReason`（4 码） | **并入单源** | 删项目移入回收站失败映射入 `{ class, code }`。 |
| **31** | `electron/shared/vendorFailure.ts:10` | `VendorErrorCategory`（8 码） | **局部协议保留（附理由）** | HTTP 状态码/上游协议事实归一边界，进入 `errorTaxonomy` 立刻转为 `{ class, code }`。 |
| **32** | `electron/logging/diskSafeFailure.ts:22` | `VendorFailureCategory`（8 码） | **局部协议保留（附理由）** | 隔离 `pi` NodeNext 编译岛的零依赖类型镜像。 |
| **33** | `electron/configFileStore.ts:27` | `ConfigReadFailureReason`（`corrupt\|unreadable`） | **局部协议保留（附理由）** | 配置文件底层损坏/不可读隔离锁状态。 |

---

## 3. Slice 1 `generationFailure` 全量 12 个非测试调用方迁移表（`origin/main` 实核）

| # | 文件路径（`origin/main` 实核） | 当前从 `generationFailure` 导入的导出项 | Slice 1 迁移去向（同 commit 完成） |
|---:|---|---|---|
| **1** | `electron/shared/generationFailureKinds.ts` | `type GenerationErrorDecision`（双向互引） | **直接删除**（33 档并入 `electron/shared/observability/errorTaxonomy.ts`） |
| **2** | `electron/capabilityCore/mcpToolErrorResults.ts` | `confirmPublicError`（`:2`） | 改从 `electron/shared/generationFailureWire`（或 `errorTaxonomy.ts`）导入 |
| **3** | `src/workbench/api/generationTelemetry.ts` | `parseVendorErrorFromMessage`, `type VendorErrorStructuredLite`（`:13`） | 改从 `electron/shared/generationFailureWire`（或 `errorTaxonomy.ts`）导入，同步产出闭合 `{ class, code }` |
| **4** | `src/workbench/api/taskApi.ts` | `stripVendorErrorMarker`（`:10`） | **Slice 1** 改从 `electron/shared/generationFailureWire`（或 `errorTaxonomy.ts`）导入（仅切导入、不改界面行为）；**Slice 3** 再将 `:388` `textTaskFailureText` 接入分类器（`F-E-2`） |
| **5** | `src/workbench/generationCanvas/nodes/NodeGenerationComposer.tsx` | `shotClaimCopy`（`:66`） | 改从 `electron/shared/observability/errorTaxonomy.ts` 导入 |
| **6** | `src/workbench/generationCanvas/runner/catalogTaskActions.ts` | `parseVendorErrorFromMessage`（`:58`） | 改从 `electron/shared/generationFailureWire`（或 `errorTaxonomy.ts`）导入 |
| **7** | `src/workbench/generationCanvas/runner/catalogTaskResultParse.ts` | `formatTaskFailureMessage`（`:14`） | 改从 `electron/shared/generationFailureWire`（或 `errorTaxonomy.ts`）导入 |
| **8** | `src/workbench/generationCanvas/store/nodeRunOutcome.ts` | `recoverableFailureMessage`（`:9`） | 改从 `electron/shared/observability/errorTaxonomy.ts` 导入 |
| **9** | `src/workbench/observability/classifyError.ts` | `decideGenerationFailure`, `isOpenGenerationRefusal`, `type FailureLocale`, `type GenerationFailureDecision`（`:6`） | **修改既有文件**：切接 `errorTaxonomy.ts` 唯一判定入口 `decideProblem()` 与 `NomiProblemDetails` |
| **10** | `src/workbench/observability/generationFailureActions.ts` | `decideGenerationFailure`, `failureActionsFor`（`:2`） | **修改既有文件**：切接 `errorTaxonomy.ts` |
| **11** | `src/workbench/observability/narrate.ts` | `failureCopyOf`, `type FailureText`, `type GenerationErrorAction`, `type GenerationErrorKind`（`:85-89`） | **修改既有文件**：`GenerationErrorKind` 切换为 `NomiProblemCode`（来自 `errorTaxonomy.ts`） |
| **12** | `src/workbench/production/ProductionCanvasLandingHost.tsx` | `decideGenerationFailure`（`:1`） | 改调 `errorTaxonomy.ts`（或既有 `classifyError.ts` 投影） |

---

## 4. 全仓脱敏模块（9 模块 12 核心函数 + 1 标记器 + 4 辅助）与 T5 历史映射概要

- **9 个独立导出模块（12 核心函数）**：① `electron/logging/redact.ts:54,108,127`（`redactLogValue`、`redactField`、`redactError`）；② `electron/ai/requestPipeline.ts:377,404`（`redactRequestSecrets`、`redactHeaders`）；③ `electron/events/redact.ts:29`（`redactDeep`）；④ `electron/providerAdapter/redaction.ts:7`（`redactAdapterSecrets`）；⑤ `electron/networkErrorDetails.ts:64`（`redactNetworkMessage`）；⑥ `electron/parity/outboundRecord.ts:39`（`redactAuthorization`）；⑦ `electron/ai/onboarding/modelListSafety.ts:41`（`modelListErrorRedactor`）；⑧ `electron/diagnostics/catalogRedaction.ts:86`（`redactModelCatalog`）；⑨ `src/workbench/ai/resident/residentToolText.ts:9`（`redactResidentSensitiveText`）。
- **1 位置标记器 + 4 辅助函数**：`electron/agentLane/laneTraceRedaction.mts:1-145`（`LANE_TRACE_REDACTIONS_NOTE`）；`credentialElicitationHttp.ts:30`（`scrub`）、`existingConnection.ts:144`（`scrubCredential`）、`mcpToolResults.ts:311`（`sanitizeArtifactResource`）、`mcpInputValidationDetails.ts:50`（`sanitizeValidationText`）。
- **Slice 2 收口**：全部改调共享纯规则核 `electron/shared/redaction/redactKernel.ts`（补齐邮箱、手机号、带用户名路径转 `~`、URL/Key/Bearer 规则；分离日志 200 字截断与 S9 轨迹正文 4000 字截断）。
- **T5 历史映射分离（表 A vs 表 B）**：
  - **表 A（遥测历史事件与反馈 `errorCode` 实时归并）**：覆盖 `UpdateFailureReason`（`network`/`parse`/`other`，实见于 `tests/fixtures/old-user-data/telemetry/v0.24.1-outbox/telemetry-outbox.json:80-85`）、`OnboardingFailReason`、`AgentFaultCategory`、`ExportFailureReason`、`GenerationLocalRefusal` 及历史 33 档失败码 → 统一归入 6 类 `{ class, code }`；
  - **表 B（仅 UI 弹窗话术，未进历史遥测）**：`UpdaterErrorReason`（`'offline' | 'interrupted' | 'other'`，`electron/shared/updateReminder.ts:34` → `UpdateDialog.tsx`），不与表 A 混表。
