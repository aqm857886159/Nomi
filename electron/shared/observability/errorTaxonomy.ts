// Stable problem identities and their creator-facing recovery decisions.
import { CAPABILITY_TRANSPORT_PUBLIC_ERROR_CODES } from '../surfacePortBinding'
import { INTEGRATION_ERROR_CODES } from '../integrationContract'
import type { GenerationFailureEvidence } from '../generationFailureDetect'
import type { ShotClaimReason } from '../decideShotClaim'
import type { VendorErrorCategory } from '../vendorFailure'

export type NomiProblemClass = 'ours' | 'vendor' | 'account' | 'network' | 'content' | 'user' | 'unknown'

export type GenerationErrorAction = 'retry' | 'switch-model' | 'switch-same-capability' | 'open-model-access' | 'fix-model-kind' | 'reconcile' | 'view-task' | 'open-recoverable' | 'release-regenerate'

// 每类的主动作 + 次动作都写在表里（2026-09-29 起）。次动作默认是「另一个最可能有用的」：主动作不是重试 →
// 次给重试（想试还能试，不堵死用户）；主动作就是重试 → 次给换模型（等不及就换一家）。下面三个常量就是这条
// 默认；不走默认的类（fix-model-kind、model-retired）在表里直接写出来，不在函数里另开例外。
type GenerationErrorActions = Readonly<{ primary: GenerationErrorAction; secondary: GenerationErrorAction | null }>
const RETRY_FIRST: GenerationErrorActions = { primary: 'retry', secondary: 'switch-model' }
const SWITCH_FIRST: GenerationErrorActions = { primary: 'switch-model', secondary: 'retry' }
const ACCESS_FIRST: GenerationErrorActions = { primary: 'open-model-access', secondary: 'retry' }


/** Each persisted generation reason has one attribution, translation stem and recovery action pair. */
function generation<const C extends NomiProblemClass>(problemClass: C, copyKey: string, actions: GenerationErrorActions, vendorSide: boolean) {
  return { class: problemClass, copyKey, actions, vendorSide }
}
const GENERATION = {
  auth: generation('account', 'auth', ACCESS_FIRST, true),
  balance: generation('account', 'balance', ACCESS_FIRST, true),
  quota: generation('vendor', 'quota', RETRY_FIRST, true),
  'poll-timeout': generation('network', 'pollTimeout', RETRY_FIRST, true),
  network: generation('network', 'network', RETRY_FIRST, true),
  'model-config': generation('user', 'modelConfig', ACCESS_FIRST, false),
  'model-kind-mismatch': generation('ours', 'modelKindMismatch', { primary: 'fix-model-kind', secondary: 'switch-model' }, false),
  'model-not-open': generation('account', 'modelNotOpen', ACCESS_FIRST, true),
  'model-unavailable-upstream': generation('vendor', 'modelUnavailableUpstream', { primary: 'switch-same-capability', secondary: 'switch-model' }, true),
  'model-retired': generation('user', 'modelRetired', { primary: 'switch-model', secondary: null }, false),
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
  input: generation('user', 'input', RETRY_FIRST, true),
  'output-truncated': generation('vendor', 'outputTruncated', RETRY_FIRST, false),
  'output-unreadable': generation('ours', 'outputUnreadable', { primary: 'retry', secondary: null }, false),
  'submission-unknown': generation('unknown', 'submissionUnknown', { primary: 'release-regenerate', secondary: 'reconcile' }, false),
  'submission-not-sent': generation('ours', 'submissionNotSent', RETRY_FIRST, false),
  'output-retrieval-failed': generation('ours', 'outputRetrievalFailed', { primary: 'view-task', secondary: null }, false),
  'retrieval-incomplete': generation('unknown', 'retrievalIncomplete', { primary: 'view-task', secondary: null }, false),
  'local-processing': generation('ours', 'localProcessing', { primary: 'retry', secondary: null }, false),
  'local-refusal': generation('user', 'localRefusal', { primary: 'view-task', secondary: null }, false),
  unknown: generation('unknown', 'unknown', RETRY_FIRST, false),
} as const

export type GenerationReason = keyof typeof GENERATION
type GenerationIdentity<K extends GenerationReason = GenerationReason> = {
  [R in K]: { readonly class: (typeof GENERATION)[R]['class']; readonly code: `generation.${R}` }
}[K]
export type NomiProblemIdentity = GenerationIdentity | DomainProblemIdentity
export type NomiProblemCode = NomiProblemIdentity['code']
export const GENERATION_REASONS = Object.keys(GENERATION) as readonly GenerationReason[]
export function isVendorSideKind(kind: GenerationReason): boolean { return GENERATION[kind].vendorSide }
export function actionsOfKind(kind: GenerationReason): GenerationErrorActions { return GENERATION[kind].actions }

/** 镜头被占用的原因 → 词条键 + 动作（原 shotClaimCopy）。 */
export type ShotClaimCopy = {
  key: 'queued' | 'awaitingConfirmation' | 'inFlight' | 'needsReconcile'
  action: 'view-task' | 'reconcile'
}
const SHOT_CLAIM_COPY_BY_REASON: Partial<Record<ShotClaimReason, ShotClaimCopy>> = {
  queued: { key: 'queued', action: 'view-task' },
  awaiting_confirmation: { key: 'awaitingConfirmation', action: 'view-task' },
  in_flight: { key: 'inFlight', action: 'view-task' },
  needs_reconcile: { key: 'needsReconcile', action: 'reconcile' },
}
export function shotClaimCopy(reason: ShotClaimReason | undefined): ShotClaimCopy | undefined {
  return reason ? SHOT_CLAIM_COPY_BY_REASON[reason] : undefined
}

/** 词条插值值：普通字符串，或「这是一个模型类别，投影时翻成人话」。 */
export type FailureCopyParam = string | { readonly modelKind: string }
/** 一句话：要么是 i18n 词条键 + 插值，要么是从原文里抠出来的文字（认不出的失败标题等）。 */
export type FailureText = { readonly key: string; readonly params?: Readonly<Record<string, FailureCopyParam>> } | { readonly text: string }

type GenerationPresentation = {
  kind: GenerationReason
  primary: GenerationErrorAction
  secondary: GenerationErrorAction | null
  vendorSide: boolean
  /** The local capability core cannot accept a retrieval query yet. */
  capabilityCoreUnavailable?: true
  reason: FailureText
  hint: FailureText
  /** 清洗过的供应商原话（有来源证据才有）；与 reason 相同的情况由投影按翻译后的 reason 去掉。 */
  providerMessage?: string
  /** 只有通用未知原因，无可展示的具体说明。 */
  unknownWithoutDetail?: true
  modelKindFix?: { modelKey: string; registered: string; requested: string }
  /** 去掉 IPC 外壳 / 码标记 / 旧 `→ hint` 尾巴后的原文（空原文时为 ''，投影补占位词条）。 */
  raw: string
  /** 确证过的公开错误码（只来自 code 字段或原文里的整词码），没有 = null。 */
  publicCode: string | null
}

/** Low-cardinality problem type, localizable title/detail, and actionable recovery.
 * The attributed quote and raw evidence stay local to the presentation. */
export type NomiProblemDetails = NomiProblemIdentity & GenerationPresentation & {
  readonly titleKey: string
  readonly reasonKey: string
  readonly hintAction: GenerationErrorAction
}

function keyOf(kind: GenerationReason, part: string): string {
  return `generationCommon.observability.error.${GENERATION[kind].copyKey}.${part}`
}

/** 每一类失败的原因 / 说明词条（只返回键）；投影层（界面 i18n）翻译它。 */
export function failureCopyOf(kind: GenerationReason, params?: Record<string, FailureCopyParam>): { reason: FailureText; hint: FailureText } {
  // 本机处理失败：生产者写的那句人话就是标题（带 detail 才用 reasonWithDetail）。
  const reasonPart = kind === 'local-processing' && params?.detail ? 'reasonWithDetail' : 'reason'
  // 认不出的失败：服务商给了错误码就把码带进说明（不编原因，码是用户和我们排查的入口）。
  const hintPart = kind === 'unknown' && params?.code ? 'hintWithCode' : 'hint'
  return {
    reason: { key: keyOf(kind, reasonPart), ...(params ? { params } : {}) },
    hint: kind === 'submission-unknown' ? { text: '' } : { key: keyOf(kind, hintPart), ...(params ? { params } : {}) },
  }
}

type Draft = Omit<GenerationPresentation, 'publicCode'>

function reportFor(kind: GenerationReason, raw: string, providerMessage?: string, params?: Record<string, FailureCopyParam>): Draft {
  return {
    kind, raw, ...failureCopyOf(kind, params), ...actionsOfKind(kind), vendorSide: isVendorSideKind(kind),
    ...(providerMessage ? { providerMessage } : {}),
    ...(kind === 'unknown' && !providerMessage ? { unknownWithoutDetail: true } : {}),
  }
}

const TRANSPORT_REASON = {
  auth: 'auth', balance: 'balance', quota: 'quota', input: 'input', server: 'server',
  network: 'network', timeout: 'network', unknown: null,
} as const satisfies Record<VendorErrorCategory, GenerationReason | null>

function localRefusal(reason: FailureText, hint: FailureText, raw: string, actions: GenerationErrorActions): Draft {
  return { kind: 'local-refusal', reason, hint, vendorSide: false, raw, ...actions }
}

function choosePresentation(facts: GenerationFailureEvidence): Draft {
  const { raw, transport, outboundCode, providerMessage } = facts
  const local = (kind: GenerationReason, params?: Record<string, FailureCopyParam>) => reportFor(kind, facts.displayRaw, undefined, params)
  const reported = (kind: GenerationReason) => reportFor(kind, facts.displayRaw, providerMessage)
  if (transport.code === 'core_starting') {
    return {
      ...localRefusal({ text: facts.localReason }, { text: '' }, raw, actionsOfKind('local-refusal')),
      capabilityCoreUnavailable: true,
    }
  }
  const missingImageReference = facts.missingImageReference
  if (missingImageReference) {
    return {
      kind: 'input',
      reason: { key: missingImageReference === 'image_edit' ? 'generationCommon.composer.imageConnectionRequired' : 'generationCommon.composer.videoFirstFrameRequired' },
      hint: { text: '' },
      // 本机在发请求前的护栏：请求没出门，说不上是哪家供应商拒了什么。
      vendorSide: false,
      raw,
      ...actionsOfKind('input'),
    }
  }
  switch (outboundCode) {
    case 'model-config':
    case 'reference-not-in-use':
    case 'aspect-ratio-unsupported':
    case 'outbound-blocked-credential-origin':
    case 'credential-redirect':
    case 'output-unreadable':
    case 'submission-unknown':
    case 'output-retrieval-failed':
      return local(outboundCode)
  }
  if (facts.retrievalStage) {
    return reported('retrieval-incomplete')
  }
  if (outboundCode === 'local-processing') {
    // 第一行 = 生产者写的那句人话（标题）；其余行是技术细节，只进「技术详情」。先切行再剥码——剥码会把换行压成空格。
    const detail = facts.localDetail
    return local('local-processing', detail ? { detail } : undefined)
  }
  if (facts.modelRetired) return local('model-retired')
  const kindMismatch = facts.modelKindMismatch
  if (kindMismatch) {
    const params = {
      model: kindMismatch.model,
      registered: { modelKind: kindMismatch.registered },
      requested: { modelKind: kindMismatch.requested },
    }
    return {
      ...local('model-kind-mismatch', params),
      modelKindFix: {
        modelKey: kindMismatch.model,
        registered: kindMismatch.registered,
        requested: kindMismatch.requested,
      },
    }
  }
  if (transport.code === 'submission_not_sent' && outboundCode !== 'asset-invalid' && outboundCode !== 'asset-upload-failed' && outboundCode !== 'asset-too-large') {
    return local(transport.reason === 'connect_failed' ? 'network' : 'submission-not-sent')
  }
  if (facts.noTextBrain) return local('model-config')
  if (facts.accountGate) {
    return reported('account-gate')
  }
  if (facts.modelUnavailable) {
    return reported('model-unavailable-upstream')
  }
  if (facts.modelNotOpen) {
    return reported('model-not-open')
  }
  if (facts.imageRouteDisabled) {
    return reported('image-route-disabled')
  }
  if (facts.balance) {
    return reported('balance')
  }
  if (outboundCode === 'asset-invalid') return local('asset-invalid')
  if (outboundCode !== 'asset-too-large' && facts.contextLengthExceeded) {
    return {
      ...reportFor('input', facts.fullDisplayRaw, providerMessage),
      reason: { key: 'generationCommon.observability.error.contextLengthExceeded.reason' },
      hint: { key: 'generationCommon.observability.error.contextLengthExceeded.hint' },
    }
  }
  if (facts.assetTooLarge) return assetFailure('asset-too-large', facts)
  if (facts.assetUploadFailed) return assetFailure('asset-upload-failed', facts)
  if (facts.referenceUnfetchable) {
    return reported('reference-unfetchable')
  }
  const moderated = facts.moderated
  if (moderated === 'request') {
    return { ...reported('content-policy'), reason: { key: keyOf('content-policy', 'requestReason') }, hint: { key: keyOf('content-policy', 'requestHint') } }
  }
  if (moderated) {
    return reported(moderated === 'image' ? 'input-image-blocked' : 'content-policy')
  }
  if (facts.openRefusal) {
    return localRefusal(
      { key: 'generationCommon.observability.error.nodeInFlight.reason' },
      { text: '' },
      raw,
      { primary: 'release-regenerate', secondary: 'reconcile' },
    )
  }
  if (transport.code === 'canvas_consent_predates_upgrade') {
    return localRefusal(
      { key: 'generationCommon.observability.error.consentPredatesUpgrade.reason' },
      { key: 'generationCommon.observability.error.consentPredatesUpgrade.hint' },
      raw,
      { primary: 'retry', secondary: null },
    )
  }
  if (transport.code === 'director_preview_blocked') {
    return localRefusal(
      { key: transport.reason === 'failed' ? 'director.agent.spendBlockedFailed' : 'director.agent.spendBlockedRendering' },
      { key: 'generationCommon.observability.error.previewBlocked.hint' },
      raw,
      actionsOfKind('local-refusal'),
    )
  }
  const claimReason = transport.code === 'production_shot_claimed' ? transport.reason : undefined
  const claim = shotClaimCopy(claimReason as Parameters<typeof shotClaimCopy>[0])
  if (claim) {
    return localRefusal(
      { key: `generationCommon.observability.error.shotClaimed.${claim.key}.reason` },
      claimReason === 'needs_reconcile' ? { text: '' } : { key: `generationCommon.observability.error.shotClaimed.${claim.key}.hint` },
      raw,
      {
        primary: claimReason === 'needs_reconcile' ? 'release-regenerate' : claim.action,
        secondary: claimReason === 'needs_reconcile' ? 'reconcile' : null,
      },
    )
  }
  if (['generation_input_changed', 'storyboard_content_conflict'].includes(transport.code ?? '')
    || facts.storyboardChanged) {
    return { ...local('local-refusal'), reason: { key: 'generationCommon.observability.error.storyboardContentChanged' }, primary: 'retry', secondary: null }
  }
  const category = transport.category
  if (category && Object.prototype.hasOwnProperty.call(TRANSPORT_REASON, category)) {
    const kind = TRANSPORT_REASON[category as VendorErrorCategory]
    if (kind) return reportFor(kind, facts.fullDisplayRaw, providerMessage)
  }
  if (facts.webMediaDownloadFailed) {
    return {
      kind: 'unknown',
      reason: { key: 'generationCommon.observability.error.webMedia.reason' },
      hint: { key: 'generationCommon.observability.error.webMedia.hint' },
      vendorSide: false,
      raw,
      ...actionsOfKind('unknown'),
    }
  }
  const kind = facts.legacyKind
  if (kind) return reported(kind)
  const params = facts.unknownParams
  const unknown = reportFor('unknown', facts.displayRaw, providerMessage, params)
  const detail = facts.readableDetail
  if (!detail) return facts.hasUpstream ? { ...unknown, vendorSide: true } : unknown
  return {
    kind: 'unknown', raw, ...actionsOfKind('unknown'), vendorSide: facts.hasUpstream,
    reason: detail.title ? { text: detail.title } : unknown.reason,
    hint: { key: keyOf('unknown', params ? 'detailHintWithCode' : 'detailHint'), ...(params && { params }) },
    ...(!detail.title && { providerMessage: detail.text }),
  }
}

function assetFailure(kind: 'asset-too-large' | 'asset-upload-failed', facts: GenerationFailureEvidence): Draft {
  const draft = reportFor(kind, facts.displayRaw)
  const hint = facts.assetHint
  return hint === undefined ? draft : { ...draft, hint: { text: hint } }
}

/** The class and stable code are derived together from one registered reason. */
function generationIdentity<K extends GenerationReason>(kind: K): GenerationIdentity<K> {
  return { class: GENERATION[kind].class, code: `generation.${kind}` } as GenerationIdentity<K>
}

export function decideProblem(facts: GenerationFailureEvidence): NomiProblemDetails {
  let draft = choosePresentation(facts)
  if (draft.kind === 'unknown' && facts.transient) {
    draft = reportFor('network', draft.raw, draft.providerMessage)
  }
  // Preserve the decoded machine identity even when several codes share one UI card.
  const identity = facts.outboundCode ? projectDomainProblem('nomi', facts.outboundCode)
    : facts.publicCode ? projectDomainProblem('mcp', facts.publicCode)
    : generationIdentity(draft.kind)
  return {
    ...draft, ...identity, publicCode: facts.publicCode,
    titleKey: 'key' in draft.reason ? draft.reason.key : keyOf(draft.kind, 'reason'),
    reasonKey: 'key' in draft.hint ? draft.hint.key : keyOf(draft.kind, 'hint'),
    hintAction: draft.primary,
  }
}

/**
 * lane 命令可能失败的全部原因。**新增一种失败必须在这里加一个码**，并在
 * `src/i18n/locales/agentLaneError.ts` 里给出两种语言的文案 + `LANE_ERROR_TEXT_KEY` 的整键
 * ——少一样 `check:error-surface` 当场红。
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
  /** 项目身份在命令飞行途中变了（切项目/重新绑定）。 */
  'project_binding_stale',
  /** 拿不到项目目录。 */
  'project_identity_unavailable',
  /** 项目 Agent 这一侧整体不可用。 */
  'project_agent_unavailable',
  /** 面板点进了一条盘上已经没有的对话（列表过期）。 */
  'agent_lane_conversation_missing',
  /** 「新建对话」撞上同名的一条——静默打开旧的会让他以为自己在白纸上开始。 */
  'agent_lane_conversation_exists',
  /** 要删的正是当前这条。 */
  'agent_lane_conversation_in_use',
  /** 这一轮还在跑，换模型得先停。 */
  'agent_lane_busy_running',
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
 * 两者合起来就是「面板需要有一句本地话」的闭合集合，由 `check:error-surface` 规则④ 逐条比对。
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
  "generation_not_started",
  "generation_provider_unavailable",
  // 准入层（模型档案）拒收入参的粗码。它不是 lane 自己铸的，但它是 Agent 起草时**最常见**的失败
  // （11-07 用户反馈「经常参数不合法」）；不在这张表里时面板只能落到兜底那一句。
  "generation_input_invalid",
  // 入参边界：同一工具自上次成功以来连败 3 次后又被调用，这一次没执行、这一轮结束（`laneToolInputBoundary.mts`）。
  "tool_retry_stopped",
] as const;

export type LaneToolOwnFailureCode = (typeof LANE_TOOL_OWN_FAILURE_CODE_LIST)[number];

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

const MCP_NOT_FOUND = ['node_not_found', 'unknown_node_kind', 'invalid_edge_mode', 'document_not_found', 'project_not_found'] as const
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
  ...ADMISSION_CLASSES,
  ...classifyCodes(INTEGRATION_ERROR_CODES, 'user'),
  integration_owner_mismatch: 'account',
  node_not_found: 'user',
  unknown_node_kind: 'ours',
  invalid_edge_mode: 'user',
  document_not_found: 'user',
  contract_invalid: 'user',
  ambiguous_model_vendor: 'user',
  unknown_model_identity: 'user',
  generation_input_invalid: 'user',
  asset_not_localized: 'user',
  capability_input_invalid: 'user',
  renderer_or_provider_unknown: 'unknown',
} as const

const DOMAIN_PROBLEM_CLASSES = {
  lane: {
    ...classifyCodes(LANE_ERROR_CODES, 'ours'),
    agent_lane_provider_error: 'vendor',
    agent_lane_model_unconfigured: 'user',
    agent_lane_input_reference_invalid: 'user',
    agent_lane_input_cancelled: 'user',
    agent_lane_original_media_unavailable: 'user',
    agent_lane_conversation_exists: 'user',
    agent_lane_conversation_in_use: 'user',
    agent_lane_busy_running: 'user',
    agent_lane_execute_failed: 'unknown',
  } satisfies Record<LaneErrorCode, NomiProblemClass>,
  laneTool: {
    ...classifyCodes(LANE_TOOL_OWN_FAILURE_CODE_LIST, 'ours'),
    tool_arguments_invalid: 'user',
    tool_execution_failed: 'unknown',
    tool_timed_out: 'network',
    wrong_verb: 'user',
    task_reference_required: 'user',
    generation_not_started: 'user',
    generation_provider_unavailable: 'vendor',
    generation_input_invalid: 'user',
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
    no_default_model: 'user',
    mode_not_in_model: 'user',
    ratio_not_in_mode: 'user',
    duration_not_in_mode: 'user',
    reference_over_capacity: 'user',
    reference_role_not_in_mode: 'user',
    parameter_not_allowed: 'user',
  },
  admission: ADMISSION_CLASSES,
  trajectory: {
    approval_denied_by_policy: 'account',
    approval_denied_by_user: 'user',
    tool_cancelled: 'user',
    surface_authority_denied: 'account',
    coding_access_denied: 'account',
    unknown_tool: 'user',
    question_has_no_one_to_ask: 'user',
    director_preview_pending: 'user',
    generation_held_by_user: 'user',
    tool_failed: 'unknown',
    unknown_tool_failure: 'unknown',
  },
  mcp: {
    ...classifyCodes(CAPABILITY_TRANSPORT_PUBLIC_ERROR_CODES, 'ours'),
    ...classifyCodes(MCP_NOT_FOUND, 'user'),
    ...classifyCodes(MCP_SESSION, 'user'),
    ...classifyCodes(MCP_APPROVAL, 'user'),
    ...MCP_HINT_CLASSES,
    mcp_connection_unauthenticated: 'account',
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
  return { class: DOMAIN_PROBLEM_CLASSES[domain][wireCode], code: `${domain}.${wireCode}` } as
    DomainProjection<D, C>
}

export type NomiErrorCode = DomainWireCode<'nomi'>

export type BrowserCaptureErrorCode = DomainWireCode<'capture'>

export type VideoDepthErrorCode = DomainWireCode<'videoDepth'>

export type ExistingConnectionErrorCode = DomainWireCode<'connection'>

export type ModelListFailureKind = DomainWireCode<'modelList'>

export type LocalSpeechFailureReason = DomainWireCode<'speech'>

export type AdapterCompileFailureReason = DomainWireCode<'adapter'>

export type TikhubErrorKind = DomainWireCode<'tikhub'>
export const TIKHUB_ERROR_KINDS = codeKeys(DOMAIN_PROBLEM_CLASSES.tikhub)

export type ProjectTrashFailureReason = DomainWireCode<'trash'>
export const PROJECT_TRASH_FAILURE_REASONS = codeKeys(DOMAIN_PROBLEM_CLASSES.trash)

export type GenerationProblemCode = DomainWireCode<'draft'>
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
export const PUBLIC_ERROR_CODES: readonly PublicToolCode[] = [...codeKeys(DOMAIN_PROBLEM_CLASSES.mcp)].sort()

export const CLOSED_TRAJECTORY_TOOL_FAILURE_CODES: ReadonlySet<string> = new Set<string>([
  ...CAPABILITY_TRANSPORT_PUBLIC_ERROR_CODES, ...LANE_TOOL_OWN_FAILURE_CODE_LIST,
  ...codeKeys(DOMAIN_PROBLEM_CLASSES.trajectory),
])

export const EXISTING_CONNECTION_ERROR_CODES = codeKeys(DOMAIN_PROBLEM_CLASSES.connection)
