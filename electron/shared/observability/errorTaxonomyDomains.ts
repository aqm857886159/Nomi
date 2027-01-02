import { CAPABILITY_TRANSPORT_PUBLIC_ERROR_CODES, type CapabilityTransportPublicErrorCode } from '../surfacePortBinding'
import type { CapabilityProjectedCode } from '../agentCapabilities/capabilityErrorProjection'
import { INTEGRATION_ERROR_CODES } from '../integrationContract'
import type { GenerationErrorAction, NomiProblemClass } from './errorTaxonomy'

// 每类的主动作 + 次动作都写在表里（2026-09-29 起）。次动作默认是「另一个最可能有用的」：主动作不是重试 →
// 次给重试（想试还能试，不堵死用户）；主动作就是重试 → 次给换模型（等不及就换一家）。下面三个常量就是这条
// 默认；不走默认的类（fix-model-kind、model-retired）在表里直接写出来，不在函数里另开例外。
/** `actionContext`：同一个动作按原因换一个更准的按钮字（i18n 的 context 后缀；动作和去处不变）。 */
export type GenerationErrorActions = Readonly<{ primary: GenerationErrorAction; secondary: GenerationErrorAction | null; unchangedResend: UnchangedResend; actionContext?: string }>
/** 什么都不改原样再发一次会怎样（漏填类型检查就红；批量重试只读它）：同一份请求 / 仍停在本机，改好才发得出 /
 * 画布会截掉超上限参考再发 / 本来就不给原样重发。 */
export type UnchangedResend = 'same-request' | 'stops-here' | 'trimmed-request' | 'not-offered'
const RETRY_FIRST: GenerationErrorActions = { primary: 'retry', secondary: 'switch-model', unchangedResend: 'same-request' }
const SWITCH_FIRST: GenerationErrorActions = { primary: 'switch-model', secondary: 'retry', unchangedResend: 'same-request' }
const ACCESS_FIRST: GenerationErrorActions = { primary: 'open-model-access', secondary: 'retry', unchangedResend: 'same-request' }
const TOP_UP_FIRST: GenerationErrorActions = { primary: 'top-up', secondary: 'retry', unchangedResend: 'same-request' }
// 发出之前就拦下的原因，按一条规矩给不给「重试」：同一份请求，人去别处修好（密钥、发布、脚本、接入）以后原样再发就能成的，
// 次按钮留「重试」；得改这个节点自己的内容才能成的（参考超上限 / 发不出），不给。人已经修好了，按钮字是「重试」不是「仍要重试」。
function fixElsewhere(primary: GenerationErrorAction, actionContext = 'fixElsewhere'): GenerationErrorActions {
  return { primary, secondary: 'retry', unchangedResend: 'stops-here', actionContext }
}

/**
 * 上游码**点名了某个参数**（OpenAI 兼容一族的错误码：哪个参数值不合法 / 不认识 / 缺了 / 不支持）。
 * 只有这些码才算「参数不被接受」的证据；`invalid_request_error` 这类 type 只说「请求有问题」，不算。
 * 传输层（vendorFailure 归 input 类）与原因层（generationFailureDetect 的 parameterNamed）都读这一份。
 */
export const PARAMETER_REJECTION_CODES = [
  'invalid_value',
  'unknown_parameter',
  'missing_required_parameter',
  'unsupported_value',
  'unsupported_parameter',
  'string_above_max_length',
] as const

/** 供应商说「现在太忙、等一等」的错误码：免费接着问，不算失败。认码只在这里加。 */
export const BUSY_ERROR_CODES: ReadonlySet<string> = new Set([
  '1002', // 秘塔 / MiniMax 并发或频率超限
  'rate_limit_exceeded',
  'rate_limit_error',
  'rate_limit',
  'too_many_requests',
  'slow_down',
  'throttling',
  'throttled',
  'throttling_exception',
  'concurrency_limit_exceeded',
  'concurrent_limit_exceeded',
  'too_many_concurrent_requests',
  'max_concurrency_exceeded',
  'concurrent_requests_exceeded',
])

/**
 * 服务商原话放哪：`details` = 只在折叠的「技术详情」里（默认，2026-12-07 Slice 3）；`body` = 卡片正文里标明
 * 「服务商原话」露出来。只有服务商回了 4xx、我们又说不出比它更准的原因的两类用 `body`（2026-12-16 部分撤回
 * Slice 3）：这时它的原话就是创作者唯一能照着改的依据，收进详情等于什么都没告诉他。
 */
export type ProviderQuotePlacement = 'body' | 'details'

/** Each persisted generation reason has one attribution, translation stem and recovery action pair. */
function generation<const C extends NomiProblemClass>(problemClass: C, copyKey: string, actions: GenerationErrorActions, vendorSide: boolean, quote: ProviderQuotePlacement = 'details') {
  return { class: problemClass, copyKey, actions, vendorSide, quote }
}
// 同一段脚本再跑还会卡住。是否已经发出影响付款提示，两种情况都先改脚本。
const STALLED_SCRIPT = generation('user', 'customScriptFailed', { primary: 'open-script', secondary: null, unchangedResend: 'not-offered' }, false)

export const GENERATION = {
  auth: generation('account', 'auth', ACCESS_FIRST, true),
  balance: generation('account', 'balance', TOP_UP_FIRST, true),
  quota: generation('vendor', 'quota', RETRY_FIRST, true),
  'poll-timeout': generation('network', 'pollTimeout', RETRY_FIRST, true),
  network: generation('network', 'network', RETRY_FIRST, true),
  'network-not-ready': generation('network', 'networkNotReady', { primary: 'retry', secondary: null, unchangedResend: 'same-request' }, false),
  // 请求出了门（或证明不了没出门）、回复没收全：连接断了、等太久、说到一半停了。
  'no-complete-reply': generation('network', 'noCompleteReply', RETRY_FIRST, true),
  'model-config': generation('user', 'modelConfig', ACCESS_FIRST, false),
  'model-kind-mismatch': generation('ours', 'modelKindMismatch', { primary: 'fix-model-kind', secondary: 'switch-model', unchangedResend: 'not-offered' }, false),
  'model-not-open': generation('account', 'modelNotOpen', ACCESS_FIRST, true),
  'model-unavailable-upstream': generation('vendor', 'modelUnavailableUpstream', { primary: 'switch-same-capability', secondary: 'switch-model', unchangedResend: 'not-offered' }, true),
  'model-retired': generation('user', 'modelRetired', { primary: 'switch-model', secondary: null, unchangedResend: 'not-offered' }, false),
  'image-route-disabled': generation('account', 'imageRouteDisabled', ACCESS_FIRST, true),
  'account-gate': generation('account', 'accountGate', ACCESS_FIRST, true),
  'content-policy': generation('content', 'contentPolicy', RETRY_FIRST, true),
  'input-image-blocked': generation('content', 'inputImageBlocked', SWITCH_FIRST, true),
  'asset-upload-failed': generation('network', 'assetUploadFailed', RETRY_FIRST, false),
  'asset-too-large': generation('user', 'assetTooLarge', SWITCH_FIRST, true),
  'asset-invalid': generation('user', 'assetInvalid', RETRY_FIRST, false),
  'reference-unfetchable': generation('network', 'referenceUnfetchable', RETRY_FIRST, false),
  'reference-not-in-use': generation('ours', 'referenceNotInUse', RETRY_FIRST, false),
  'aspect-ratio-unsupported': generation('user', 'aspectRatioUnsupported', RETRY_FIRST, false),
  'outbound-blocked-credential-origin': generation('account', 'outboundBlockedCredentialOrigin', ACCESS_FIRST, false),
  'credential-redirect': generation('account', 'credentialRedirect', ACCESS_FIRST, false),
  server: generation('vendor', 'server', RETRY_FIRST, true),
  // 服务商的码点名了参数：原样重发必然再被拒 → 主动作不是「重试」（确定性失败给「换个模型」，见文件头那条默认）；改好参数再点次动作「重试」。
  input: generation('user', 'input', SWITCH_FIRST, true, 'body'),
  // 服务商回了 4xx 却没点名参数：原因我们不知道，谁的问题也不知道（可能是参数，也可能是我们发错了请求）→ class unknown，
  // 不猜「参数不被接受」；主动作同样不是「重试」（原样重发多半还是被拒，红色重试等于暗示重试能好）。
  'request-rejected': generation('unknown', 'requestRejected', SWITCH_FIRST, true, 'body'),
  'output-truncated': generation('vendor', 'outputTruncated', RETRY_FIRST, false),
  'output-unreadable': generation('ours', 'outputUnreadable', { primary: 'retry', secondary: null, unchangedResend: 'same-request' }, false),
  'submission-unknown': generation('unknown', 'submissionUnknown', { primary: 'release-regenerate', secondary: 'reconcile', unchangedResend: 'not-offered' }, false),
  // 确认请求没有发出时，重试不会重复提交，主动作是「重试」（RETRY_FIRST）。
  // 缺少密钥、模型未发布等已识别的本机配置问题由下方各自的 fixElsewhere 引导修正。
  'submission-not-sent': generation('ours', 'submissionNotSent', RETRY_FIRST, false),
  'output-retrieval-failed': generation('ours', 'outputRetrievalFailed', { primary: 'view-task', secondary: null, unchangedResend: 'not-offered' }, false),
  'retrieval-incomplete': generation('unknown', 'retrievalIncomplete', { primary: 'view-task', secondary: null, unchangedResend: 'not-offered' }, false),
  'local-processing': generation('ours', 'localProcessing', { primary: 'retry', secondary: null, unchangedResend: 'same-request' }, false),
  'local-refusal': generation('user', 'localRefusal', { primary: 'view-task', secondary: null, unchangedResend: 'not-offered' }, false),
  'api-key-missing': generation('account', 'apiKeyMissing', fixElsewhere('open-model-access', 'apiKey'), false),
  'model-not-published': generation('user', 'modelNotPublished', fixElsewhere('open-model-access', 'publish'), false),
  'reference-limit-exceeded': generation('user', 'referenceLimitExceeded', { primary: 'edit-references', secondary: null, unchangedResend: 'trimmed-request' }, false),
  'reference-unsendable': generation('user', 'referenceUnsendable', { primary: 'switch-model', secondary: 'edit-references', unchangedResend: 'stops-here' }, false),
  'custom-script-failed': generation('user', 'customScriptFailed', fixElsewhere('open-script'), false),
  'custom-script-stalled-local': STALLED_SCRIPT,
  'custom-script-stalled': STALLED_SCRIPT,
  'model-disabled': generation('user', 'modelDisabled', fixElsewhere('open-model-access'), false),
  // 名单停住的模型：去模型接入没有可打开的东西，重试还会停在这里，能接着做的只有换一个。
  'model-paused': generation('ours', 'modelPaused', { primary: 'switch-model', secondary: null, unchangedResend: 'not-offered' }, false),
  'unfit-model': generation('user', 'unfitModel', { primary: 'switch-model', secondary: null, unchangedResend: 'not-offered' }, false),
  'price-changed': generation('user', 'priceChanged', RETRY_FIRST, false),
  'request-header-invalid': generation('account', 'requestHeaderInvalid', fixElsewhere('open-model-access'), false),
  'connector-invalid': generation('user', 'connectorInvalid', fixElsewhere('open-model-access'), false),
  unknown: generation('unknown', 'unknown', RETRY_FIRST, false),
} as const

/** 素材没存成的原因，创作者的下一步各不相同：换一条、等网络好、腾空间、换小一点的。 */
export const ASSET_IMPORT_FAILURE_REASONS = [
  'unsupported-kind',
  'no-disk-space',
  'decode-failed',
  'over-hard-cap',
  'unreadable-photo',
  'link-expired',
  'link-unreachable',
  'project-not-writable',
  'source-unreadable',
  'media-write-failed',
  'import-failed',
] as const

/**
 * lane 命令可能失败的全部原因。**新增一种失败必须在这里加一个码**，并在
 * `src/i18n/locales/agentLaneError.ts` 里给出两种语言的文案 + `LANE_ERROR_TEXT_KEY` 的整键
 * ——少一样，渲染层类型检查当场红。
 *
 * 键表住渲染层而不是这里，是因为**整键字面量**才是死键门岗认的精确引用：
 * 在这边拼 `agentLaneError.${code}` 会被判成「覆盖整个命名空间的动态前缀」，
 * 那等于主动放弃整个命名空间的死键检测（`scripts/check-i18n-dead-keys.ts` 的判据）。
 *
 * 码的形状（`agent_lane_*` / `project_*`）与主进程既有的 throw 字面量一致，因此
 * `laneErrorCodeOf` 认得出它们，不需要把几十处 throw 全改一遍。
 */
export const LANE_ERROR_CODES = [
  /** 这个构建没有把 lane 桥暴露给渲染层（浏览器实验室 / 未打包）。 */
  'agent_lane_bridge_absent',
  /** 这个窗口没有打开的对话——命令无处可去。 */
  'agent_lane_closed',
  /** 整条 lane IPC 已随 app 退出注销。 */
  'agent_lane_disposed',
  /** 对话正在开/关的中途；命令没有确定的归属。 */
  'agent_lane_opening',
  /** 另一个窗口正持有这个项目的对话。 */
  'agent_lane_owner_mismatch',
  /** 命令说的那条对话已经被换掉/关掉了（切项目、切对话）。 */
  'agent_lane_workspace_stale',
  /** 过桥的命令本身解不出来（形状/长度/字符集）。 */
  'agent_lane_invalid_command',
  /** 同一个 requestId 的单发请求已经在跑。 */
  'agent_lane_request_duplicate',
  /** 模型侧回了 error 但没给任何可读原因。 */
  'agent_lane_provider_error',
  /** 本地没有可用的文本模型。 */
  'agent_lane_model_unconfigured',
  /** 这条消息引用的技能已经不在了。 */
  'agent_skill_unavailable',
  'agent_skill_version_changed',
  'agent_lane_input_reference_invalid',
  /** Stop cancelled this input before pi accepted it. The unsent draft remains editable. */
  'agent_lane_input_cancelled',
  'agent_lane_original_media_unavailable',
  /** 这次要发的附件，文件已经不在项目里了（以前发过的不走这里：那条照发、照实说）。 */
  'agent_lane_attachment_gone',
  /** 这次要发的附件没读到，不知道文件还在不在。 */
  'agent_lane_attachment_unread',
  /** 这句话里 @ 的素材没有对应的附件。 */
  'project_agent_attachment_invalid',
  /** 项目身份在命令飞行途中变了（切项目/重新绑定）。 */
  'project_binding_stale',
  /** 拿不到项目目录。 */
  'project_identity_unavailable',
  /** 项目 Agent 这一侧整体不可用。 */
  'project_agent_unavailable',
  /** 面板点进了一条盘上已经没有的对话（列表过期）。 */
  'agent_lane_conversation_missing',
  'agent_lane_conversation_private_access',
  'agent_lane_conversation_damaged',
  /** 「新建对话」撞上同名的一条——静默打开旧的会让他以为自己在白纸上开始。 */
  'agent_lane_conversation_exists',
  /** 要删的正是当前这条。 */
  'agent_lane_conversation_in_use',
  /** 这一轮还在跑，换模型、整理前面的对话都得先停。 */
  'agent_lane_busy_running',
  /** 前面的对话还太短，或者刚整理过，没有可整理的。 */
  'agent_lane_tidy_nothing',
  /** 创作者点了「现在整理」，没整理成（诊断串里是真正的原因）。 */
  'agent_lane_tidy_failed',
  /** 答的那张审批卡已经不在等了（切走/超时/已答过）。 */
  'agent_lane_approval_missing',
  /** 兜底：没被上面任何一条认领的失败。**它的诊断串不是给用户看的**。 */
  'agent_lane_execute_failed',
] as const

export type LaneErrorCode = (typeof LANE_ERROR_CODES)[number]

/**
 * lane 工具**自己**产出的失败码（不含从域里流过来的传输码）。
 *
 * 传输那一族的唯一值源在 `surfacePortBinding.ts`（C4）；这里只列 lane 工具这一层自有的。
 * 两者合起来就是「面板需要有一句本地话」的闭合集合，由渲染层类型检查逐码核对。
 *
 * 码不在这个集合里时（域里还有大量更专门的码），面板退到 `unknown` 那一条——
 * 它是本语言的一句人话，**不带码**（码是给排查看的，不是给创作者看的），也**绝不是**模型收到的那段英文散文。
 */
export const LANE_TOOL_OWN_FAILURE_CODE_LIST = [
  "tool_arguments_invalid",
  "tool_execution_failed",
  "tool_timed_out",
  "wrong_verb",
  "generation_surface_unavailable",
  "task_reference_required",
  "generation_operation_not_found",
  "production_run_not_found",
  "generation_execution_failed",
  // 与上面那条的区别是**事实**，不是措辞：账本里没有任何一份提交意图落过盘，
  // 所以「没发起」是可验证的，不是安慰话。分两个码，是因为用户下一步该做的事不一样：
  // 一个是「改一下再按」，另一个是「先去核对，别再付一次」。
  "generation_cancelled",
  "generation_not_started",
  "generation_provider_unavailable",
  // 查或停的时候读不到「有没有在跑的」：不是没有，也不是停了。
  "generation_state_unreadable",
  // 准入层（模型档案）拒收入参的粗码。它不是 lane 自己铸的，但它是 Agent 起草时**最常见**的失败
  // （11-07 用户反馈「经常参数不合法」）；不在这张表里时面板只能落到兜底那一句。
  "generation_input_invalid",
  // 入参边界：同一工具自上次成功以来连败 3 次后又被调用，这一次没执行、这一轮结束（`laneToolInputBoundary.mts`）。
  "tool_retry_stopped",
  // 导出被拒：没有任务。为什么由信封里的 `creatorSentence` 说。
  "export_not_started",
  // 下面几条是拦下，不是坏了：他说先不生成、没权限动那个文件、没等到他点头、没地方问他、3D 预演还没好。
  "generation_held_by_user",
  "coding_access_denied",
  "generation_approval_unavailable",
  "question_has_no_one_to_ask",
  "director_preview_pending",
  "generation_unconfirmed",
  "generation_declined",
] as const;

export type LaneToolOwnFailureCode = (typeof LANE_TOOL_OWN_FAILURE_CODE_LIST)[number];
/** 面板须逐码提供本地文案的工具失败。 */
export type LaneToolDisplayCode = CapabilityTransportPublicErrorCode | LaneToolOwnFailureCode;
/** 面板上有一句话的全部失败码。lane 自己抛或拒绝时只能用这里面的：新码不先登记就编译不过。 */
export type LaneFailureCode = LaneToolDisplayCode | CapabilityProjectedCode;

/** 信封错误码（稳定字符串；渲染层按 code 映射 i18n 文案，message 只作开发者兜底）。 */
export const GenerationResolveErrorCode = {
  /** 请求形状非法（projectId/shot 缺失、非数组等）。 */
  InputInvalid: "generation_input_invalid",
  /** 当前没有打开项目，或请求的 projectId 与 committed selection 不一致（切了项目/旧标签页）。 */
  ProjectStale: "project_binding_stale",
  /** 能力核未启动 / planning seam 未装配。 */
  CoreUnavailable: "generation_core_unavailable",
  /** seam 返回形状异常（防御性；正常不应发生）。 */
  InvalidResult: "generation_resolve_invalid_result",
  /** 其它未分类失败（携带原始 code 时优先用原始 code）。 */
  Failed: "generation_resolve_failed",
} as const;

function classifyCodes<const Code extends string, const Class extends NomiProblemClass>(
  codes: readonly Code[], problemClass: Class,
): Readonly<Record<Code, Class>> {
  return Object.fromEntries(codes.map(code => [code, problemClass])) as Record<Code, Class>
}

function codeKeys<const Table extends object>(table: Table): readonly (keyof Table & string)[] {
  return Object.keys(table) as (keyof Table & string)[]
}

const MCP_NOT_FOUND = ['node_not_found', 'unknown_node_kind', 'invalid_edge_mode', 'document_not_found', 'export_job_not_found', 'project_not_found'] as const
const MCP_SESSION = ['project_session_unavailable', 'project_selection_denied', 'lease_required', 'lease_invalid',
  'lease_expired', 'lease_revoked', 'project_scope_changed'] as const
const MCP_APPROVAL = ['human_approval_required', 'receipt_invalid', 'receipt_expired'] as const

const ADMISSION_CLASSES = {
  unknown_parameter: 'user',
  parameter_type_mismatch: 'user',
  parameter_not_in_enum: 'user',
  parameter_out_of_range: 'user',
  missing_required_parameter: 'user',
  unknown_variant: 'user',
  mode_input_missing: 'user',
} as const

const MCP_HINT_CLASSES = {
  ...classifyCodes(CAPABILITY_TRANSPORT_PUBLIC_ERROR_CODES, 'ours'),
  mcp_connection_unauthenticated: 'account',
  ...ADMISSION_CLASSES,
  ...classifyCodes(INTEGRATION_ERROR_CODES, 'user'),
  integration_owner_mismatch: 'account',
  node_not_found: 'user',
  unknown_node_kind: 'ours',
  invalid_edge_mode: 'user',
  document_not_found: 'user',
  export_job_not_found: 'user',
  contract_invalid: 'user',
  ambiguous_model_vendor: 'user',
  unknown_model_identity: 'user',
  generation_input_invalid: 'user',
  asset_not_localized: 'user',
  capability_input_invalid: 'user',
  media_not_found: 'user',
  renderer_or_provider_unknown: 'unknown',
} as const

const DOMAIN_PROBLEM_CLASSES = {
  update: { connection: 'network', server: 'vendor', manifest: 'vendor', unknown: 'unknown' },
  export: { media: 'user', filesystem: 'user', encoding: 'ours', unknown: 'unknown' },
  host: { crashed: 'ours', unresponsive: 'ours' },
  jianying: { not_installed: 'user', drafts_unavailable: 'user', busy: 'user', asset_missing: 'user', asset_unreadable: 'user', disk_full: 'user', cancelled: 'user', failed: 'unknown' },
  lane: {
    ...classifyCodes(LANE_ERROR_CODES, 'ours'),
    agent_lane_provider_error: 'vendor',
    agent_lane_model_unconfigured: 'user',
    agent_lane_input_reference_invalid: 'user',
    agent_lane_input_cancelled: 'user',
    agent_lane_original_media_unavailable: 'user',
    agent_lane_attachment_gone: 'user',
    agent_lane_attachment_unread: 'user',
    project_agent_attachment_invalid: 'user',
    agent_lane_conversation_exists: 'user',
    agent_lane_conversation_in_use: 'user',
    agent_lane_busy_running: 'user',
    agent_lane_tidy_nothing: 'user',
    agent_lane_execute_failed: 'unknown',
  } satisfies Record<LaneErrorCode, NomiProblemClass>,
  laneTool: {
    ...classifyCodes(LANE_TOOL_OWN_FAILURE_CODE_LIST, 'ours'),
    tool_arguments_invalid: 'user',
    tool_execution_failed: 'unknown',
    tool_timed_out: 'network',
    wrong_verb: 'user',
    task_reference_required: 'user',
    generation_cancelled: 'user',
    generation_not_started: 'user',
    generation_provider_unavailable: 'vendor',
    generation_input_invalid: 'user',
    export_not_started: 'user',
    generation_held_by_user: 'user',
    coding_access_denied: 'account',
    question_has_no_one_to_ask: 'user',
    director_preview_pending: 'user',
    generation_declined: 'user',
  } satisfies Record<LaneToolOwnFailureCode, NomiProblemClass>,
  resolve: {
    [GenerationResolveErrorCode.InputInvalid]: 'user',
    [GenerationResolveErrorCode.ProjectStale]: 'user',
    [GenerationResolveErrorCode.CoreUnavailable]: 'ours',
    [GenerationResolveErrorCode.InvalidResult]: 'ours',
    [GenerationResolveErrorCode.Failed]: 'unknown',
  },
  nomi: {
    'model-config': GENERATION['model-config'].class,
    'asset-too-large': GENERATION['asset-too-large'].class,
    'asset-upload-failed': GENERATION['asset-upload-failed'].class,
    'asset-invalid': GENERATION['asset-invalid'].class,
    'reference-not-in-use': GENERATION['reference-not-in-use'].class,
    'aspect-ratio-unsupported': GENERATION['aspect-ratio-unsupported'].class,
    'outbound-blocked-credential-origin': GENERATION['outbound-blocked-credential-origin'].class,
    'credential-redirect': GENERATION['credential-redirect'].class,
    'output-unreadable': GENERATION['output-unreadable'].class,
    'submission-unknown': GENERATION['submission-unknown'].class,
    'output-retrieval-failed': GENERATION['output-retrieval-failed'].class,
    'local-processing': GENERATION['local-processing'].class,
    'api-key-missing': GENERATION['api-key-missing'].class,
    'model-not-published': GENERATION['model-not-published'].class,
    'reference-limit-exceeded': GENERATION['reference-limit-exceeded'].class,
    'reference-unsendable': GENERATION['reference-unsendable'].class,
    'custom-script-failed': GENERATION['custom-script-failed'].class,
    'custom-script-stalled-local': GENERATION['custom-script-stalled-local'].class,
    'custom-script-stalled': GENERATION['custom-script-stalled'].class,
    'model-disabled': GENERATION['model-disabled'].class,
    'model-paused': GENERATION['model-paused'].class,
    'unfit-model': GENERATION['unfit-model'].class,
    'price-changed': GENERATION['price-changed'].class,
    'request-header-invalid': GENERATION['request-header-invalid'].class,
    'network-not-ready': GENERATION['network-not-ready'].class,
    'connector-invalid': GENERATION['connector-invalid'].class,
    'reference-missing': GENERATION.input.class,
    'retrieval-query': 'unknown',
    'retrieval-parse': 'vendor',
    'retrieval-download': 'network',
    'retrieval-timeout': 'network',
    'retrieval-unavailable': 'user',
  },
  capture: {
    forbidden: 'account',
    'not-found': 'user',
    'html-not-media': 'vendor',
    'unrecognized-media': 'ours',
    'too-large': 'user',
    timeout: 'network',
    'blocked-by-client': 'user',
    'mse-stream': 'user',
    'black-frame': 'user',
    network: 'network',
    unknown: 'unknown',
  },
  videoDepth: {
    'source-unavailable': 'user',
    'source-unmeasurable': 'user',
    'over-budget': 'user',
    'model-download-failed': 'network',
    'webgpu-unavailable': 'user',
    'inference-failed': 'ours',
    'media-failed': 'ours',
    'already-running': 'user',
  },
  transcript: {
    asset_not_found: 'user',
    ambiguous_asset: 'user',
    unsupported_media: 'user',
    invalid_range: 'user',
    invalid_query: 'user',
    transcribe_unavailable: 'ours',
    cancelled: 'user',
  },
  connection: {
    CONNECTION_NOT_FOUND: 'user',
    BASE_URL_MISSING: 'user',
    CREDENTIAL_MISSING: 'account',
    MODEL_LIST_UNAVAILABLE: 'vendor',
    NO_MODELS_SELECTED: 'user',
    RUN_NOT_FOUND: 'user',
    RUN_ACTIVE: 'user',
    RUN_MODELS_MISSING: 'user',
    START_FAILED: 'unknown',
  },
  providerRemoval: {
    stale_fingerprint: 'user',
    not_found: 'user',
    invalid_scope: 'user',
    approval_required: 'user',
    declined: 'user',
    cancelled: 'user',
  },
  modelList: {
    unsupported: 'vendor',
    auth: 'account',
    rate_limit: 'vendor',
    network: 'network',
    invalid_response: 'vendor',
    upstream: 'vendor',
    redirect: 'account',
  },
  speech: {
    'unsupported-platform': 'user',
    'download-failed': 'network',
    'checksum-mismatch': 'ours',
    'disk-full': 'user',
    'extract-failed': 'ours',
    'engine-start-failed': 'ours',
    'chunk-failed': 'ours',
    'empty-result': 'unknown',
    'audio-unreadable': 'user',
    cancelled: 'user',
  },
  adapter: {
    no_generic_contract: 'user',
    docs_not_understood: 'ours',
  },
  tikhub: {
    'missing-key': 'account',
    auth: 'account',
    quota: 'account',
    'not-found': 'user',
    'unsupported-platform': 'user',
    'no-play-url': 'vendor',
    'rate-limited': 'vendor',
    upstream: 'vendor',
    'no-route': 'network',
    'bad-response': 'vendor',
  },
  trash: {
    permission: 'account',
    'no-trash': 'user',
    'in-use': 'user',
    unknown: 'unknown',
  },
  draft: {
    unknown_model: 'user',
    model_paused: 'ours',
    no_default_model: 'user',
    mode_not_in_model: 'user',
    ratio_not_in_mode: 'user',
    duration_not_in_mode: 'user',
    reference_over_capacity: 'user',
    reference_role_not_in_mode: 'user',
    needs_canvas: 'user',
    parameter_not_allowed: 'user',
  },
  admission: ADMISSION_CLASSES,
  // Historical feedback trace reasons remain readable in their original wire format.
  trace: {
    'context-overflow': 'vendor', 'stream-cut': 'network', 'output-truncated': 'vendor',
    'model-timeout:first-response': 'network', 'model-timeout:first-token': 'network', 'model-timeout:idle': 'network',
    auth: 'account', balance: 'account', 'rate-limit': 'vendor', timeout: 'network', network: 'network',
    'protocol-error': 'vendor', 'upstream-4xx': 'vendor', 'upstream-5xx': 'vendor',
    'provider-error': 'vendor', 'run-failed': 'unknown', 'tool-failed': 'unknown',
  },
  trajectory: {
    approval_denied_by_policy: 'account',
    approval_denied_by_user: 'user',
    tool_cancelled: 'user',
    unknown_tool: 'user',
    tool_failed: 'unknown',
    unknown_tool_failure: 'unknown',
  },
  mcp: {
    ...classifyCodes(MCP_NOT_FOUND, 'user'),
    ...classifyCodes(MCP_SESSION, 'user'),
    ...classifyCodes(MCP_APPROVAL, 'user'),
    ...MCP_HINT_CLASSES,
    legacy_path_forbidden: 'user',
    not_ready: 'ours',
    capability_cancelled: 'user',
    capability_authority_invalid: 'account',
    capability_timeout: 'network',
  },
} as const satisfies Readonly<Record<string, Readonly<Record<string, NomiProblemClass>>>>

type DomainClasses = typeof DOMAIN_PROBLEM_CLASSES
type ProblemDomain = keyof DomainClasses
type DomainWireCode<D extends ProblemDomain> = keyof DomainClasses[D] & string

type DomainProjection<D extends ProblemDomain, C extends DomainWireCode<D> = DomainWireCode<D>> = {
  [K in C]: { readonly class: DomainClasses[D][K]; readonly code: `${D}.${K}` }
}[C]

export type DomainProblemIdentity = {
  [D in ProblemDomain]: DomainProjection<D>
}[ProblemDomain]

/** Project only an already-decoded, closed wire code. Identical spellings in different protocols retain their identity. */
export function projectDomainProblem<D extends ProblemDomain, C extends DomainWireCode<D>>(domain: D, wireCode: C) {
  // The class and code come from this exact table cell, including when the caller has a union of wire codes.
  return { class: DOMAIN_PROBLEM_CLASSES[domain][wireCode], code: `${domain}.${wireCode}` } as DomainProjection<D, C>
}

/** Look up a serialized identity using the same table that assigned its class. */
export function domainClassOf(code: string): NomiProblemClass | undefined {
  const index = code.indexOf('.')
  const domain = code.slice(0, index)
  const wire = code.slice(index + 1)
  if (index < 1 || !Object.prototype.hasOwnProperty.call(DOMAIN_PROBLEM_CLASSES, domain)) return undefined
  const table: Readonly<Record<string, NomiProblemClass>> = DOMAIN_PROBLEM_CLASSES[domain as ProblemDomain]
  return Object.prototype.hasOwnProperty.call(table, wire) ? table[wire] : undefined
}

export type NomiWireCode = DomainWireCode<'nomi'>

export type BrowserCaptureErrorCode = DomainWireCode<'capture'>

export type VideoDepthErrorCode = DomainWireCode<'videoDepth'>

export type TranscriptErrorCode = DomainWireCode<'transcript'>

export type ExistingConnectionErrorCode = DomainWireCode<'connection'>

export type RemovalFailureCode = DomainWireCode<'providerRemoval'>

export type ModelListFailureKind = DomainWireCode<'modelList'>

export type LocalSpeechFailureReason = DomainWireCode<'speech'>

export type AdapterCompileFailureReason = DomainWireCode<'adapter'>

export type TikhubErrorKind = DomainWireCode<'tikhub'>
export const TIKHUB_ERROR_KINDS = codeKeys(DOMAIN_PROBLEM_CLASSES.tikhub)

export type ProjectTrashFailureReason = DomainWireCode<'trash'>
export const PROJECT_TRASH_FAILURE_REASONS = codeKeys(DOMAIN_PROBLEM_CLASSES.trash)

export type JianyingFailureCode = DomainWireCode<'jianying'>

export type GenerationProblemCode = DomainWireCode<'draft'>
/** @internal 只给测试用 */
export const GENERATION_PROBLEM_CODE_LIST = codeKeys(DOMAIN_PROBLEM_CLASSES.draft)

export type AdmissionRejectionCode = DomainWireCode<'admission'>
export const ADMISSION_REJECTION_CODES = codeKeys(DOMAIN_PROBLEM_CLASSES.admission)

export type ToolHintCode = keyof typeof MCP_HINT_CLASSES
export function isToolHintCode(code: string): code is ToolHintCode {
  return Object.prototype.hasOwnProperty.call(MCP_HINT_CLASSES, code)
}

export type PublicToolCode = DomainWireCode<'mcp'>
export function isDomainWireCode<D extends ProblemDomain>(domain: D, code: string | undefined): code is DomainWireCode<D> {
  return code !== undefined && Object.prototype.hasOwnProperty.call(DOMAIN_PROBLEM_CLASSES[domain], code)
}

export const SAFE_CANVAS_READ_CODES: ReadonlySet<PublicToolCode> = new Set<PublicToolCode>([
  ...CAPABILITY_TRANSPORT_PUBLIC_ERROR_CODES, ...MCP_NOT_FOUND,
])

export const POLICY_CODES: ReadonlySet<PublicToolCode> = new Set<PublicToolCode>([
  ...ADMISSION_REJECTION_CODES, 'contract_invalid', 'unknown_model_identity', 'ambiguous_model_vendor', 'generation_input_invalid',
  ...SAFE_CANVAS_READ_CODES, ...MCP_SESSION, ...INTEGRATION_ERROR_CODES, ...MCP_APPROVAL,
  'mcp_connection_unauthenticated', 'legacy_path_forbidden', 'not_ready',
])
/** @internal 只给测试用 */
export const PUBLIC_ERROR_CODES: readonly PublicToolCode[] = [...codeKeys(DOMAIN_PROBLEM_CLASSES.mcp)].sort()

export const CLOSED_TRAJECTORY_TOOL_FAILURE_CODES: ReadonlySet<string> = new Set<string>([
  ...CAPABILITY_TRANSPORT_PUBLIC_ERROR_CODES, ...LANE_TOOL_OWN_FAILURE_CODE_LIST,
  ...codeKeys(DOMAIN_PROBLEM_CLASSES.trajectory),
])

export const EXISTING_CONNECTION_ERROR_CODES = codeKeys(DOMAIN_PROBLEM_CLASSES.connection)
