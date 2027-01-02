// Stable problem identities and their creator-facing recovery decisions.
import { isMissingTaskId } from '../nomiErrorCodes'
import type { GenerationFailureEvidence } from '../generationFailureDetect'
import type { ShotClaimReason } from '../decideShotClaim'
import type { VendorErrorCategory } from '../vendorFailure'
import {
  GENERATION,
  domainClassOf,
  projectDomainProblem,
  type DomainProblemIdentity,
  type GenerationErrorActions,
  type NomiWireCode, type ProviderQuotePlacement, type UnchangedResend,
} from './errorTaxonomyDomains'

export {
  LANE_ERROR_CODES,
  GenerationResolveErrorCode,
  projectDomainProblem,
  TIKHUB_ERROR_KINDS,
  PROJECT_TRASH_FAILURE_REASONS,
  isToolHintCode,
  isDomainWireCode,
  SAFE_CANVAS_READ_CODES,
  POLICY_CODES,
  CLOSED_TRAJECTORY_TOOL_FAILURE_CODES,
  EXISTING_CONNECTION_ERROR_CODES,
} from './errorTaxonomyDomains'

export type {
  LaneErrorCode,
  LaneToolOwnFailureCode,
  LaneFailureCode,
  LaneToolDisplayCode,
  DomainProblemIdentity,
  BrowserCaptureErrorCode,
  VideoDepthErrorCode,
  ExistingConnectionErrorCode,
  RemovalFailureCode,
  ModelListFailureKind,
  LocalSpeechFailureReason,
  AdapterCompileFailureReason,
  TikhubErrorKind,
  ProjectTrashFailureReason,
  GenerationProblemCode,
  JianyingFailureCode,
  AdmissionRejectionCode,
  ToolHintCode,
  PublicToolCode,
} from './errorTaxonomyDomains'

export type NomiErrorCode = NomiWireCode

export type NomiProblemClass = 'ours' | 'vendor' | 'account' | 'network' | 'content' | 'user' | 'unknown'

export type GenerationErrorAction = 'retry' | 'switch-model' | 'switch-same-capability' | 'open-model-access' | 'top-up' | 'fix-model-kind' | 'reconcile' | 'view-task' | 'open-recoverable' | 'release-regenerate' | 'open-script' | 'edit-references'

export type GenerationReason = keyof typeof GENERATION
type GenerationIdentity<K extends GenerationReason = GenerationReason> = {
  [R in K]: { readonly class: (typeof GENERATION)[R]['class']; readonly code: `generation.${R}` }
}[K]
export type NomiProblemIdentity = GenerationIdentity | DomainProblemIdentity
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
/**
 * 一句话：要么是 i18n 词条键 + 插值，要么是从原文里抠出来的文字（认不出的失败标题等）。
 * `ours`：这句是主进程照自己的词典写好的（已经是界面语言），可以摆进正文；没标的只给不怕原文的界面看。
 */
export type FailureText = { readonly key: string; readonly params?: Readonly<Record<string, FailureCopyParam>> } | { readonly text: string; readonly ours?: true }

type GenerationPresentation = {
  kind: GenerationReason
  primary: GenerationErrorAction
  secondary: GenerationErrorAction | null
  actionContext?: string
  blockedSampleResolution?: string
  /** 见 errorTaxonomyDomains.UnchangedResend。 */
  unchangedResend: UnchangedResend
  vendorSide: boolean
  /** The local capability core cannot accept a retrieval query yet. */
  capabilityCoreUnavailable?: true
  reason: FailureText
  hint: FailureText
  /** 清洗过的供应商原话（有来源证据才有）；与 reason 相同的情况由投影按翻译后的 reason 去掉。 */
  providerMessage?: string
  /** 有原话时它放哪（GENERATION 表的 quote 列）：正文露出，或只进技术详情。投影据此二选一，同一句原话只出现一处。 */
  providerMessagePlacement?: ProviderQuotePlacement
  /**
   * 说明里提到的东西必须在同一个界面上找得到。request-rejected 的说明全靠原话撑，所以按「原话在哪」分三句，各跟各的界面走：
   * - `hint`：不提任何界面元素，哪儿都成立（toast、悬停）；
   * - `quoteHint`：紧挨正文原话那句，可以叫人照原话改——投影只把它和原话捆在一起交出去（`bodyQuote.hint`）；
   * - `detailsHint`：原话只在「技术详情」里的界面（`describeSurfaceFailure` 的调用方都带 ErrorDetailsDisclosure）指过去。
   */
  quoteHint?: FailureText
  detailsHint?: FailureText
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
  const reasonPart = kind === 'local-processing' && params?.detail ? 'reasonWithDetail'
    // 结果不明里的一种：对方回了话、没给单号，照实说。
    : kind === 'submission-unknown' && params?.noTaskId ? 'reason_noTaskId' : 'reason'
  // 认不出的失败：服务商给了错误码就把码带进说明（不编原因，码是用户和我们排查的入口）。
  // 真取不回来：带上服务商名，说清楚去哪家后台找。
  const hintPart = kind === 'unknown' && params?.code ? 'hintWithCode'
    : (kind === 'output-retrieval-failed' || kind === 'retrieval-incomplete') && params?.provider ? 'hintWithProvider'
    : 'hint'
  return {
    reason: { key: keyOf(kind, reasonPart), ...(params ? { params } : {}) },
    hint: kind === 'submission-unknown' ? { text: '' } : { key: keyOf(kind, hintPart), ...(params ? { params } : {}) },
  }
}

type Draft = Omit<GenerationPresentation, 'publicCode'>

function reportFor(kind: GenerationReason, raw: string, providerMessage?: string, params?: Record<string, FailureCopyParam>): Draft {
  const copy = failureCopyOf(kind, params)
  // request-rejected 的说明全靠原话撑（见 GenerationPresentation.quoteHint）：没有能读的原话（空回包 / 整页 HTML /
  // 只有我们的占位）→ 不提原话；有原话 → 顶层那句不提界面，紧挨原话 / 指向技术详情的两句各跟各的界面走。
  if (kind === 'request-rejected' && !providerMessage) copy.hint = { key: keyOf(kind, 'hintNoDetail') }
  const placedHints = kind === 'request-rejected' && providerMessage
    ? { quoteHint: { key: keyOf(kind, 'hintBesideQuote') }, detailsHint: { key: keyOf(kind, 'hintDetails') } }
    : {}
  return {
    kind, raw, ...copy, ...actionsOfKind(kind), vendorSide: isVendorSideKind(kind),
    ...(providerMessage ? { providerMessage, providerMessagePlacement: GENERATION[kind].quote, ...placedHints } : {}),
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

/** 画布「交」之前的准入拒绝（只在还没发过的那一笔上抛）：原话是内部英文，界面说「没发出去」，原话进技术详情。 */
const NOT_SENT_ADMISSION_CODES: ReadonlySet<string> = new Set([
  'canvas_contract_missing', 'canvas_consent_invalid', 'canvas_consent_node_mismatch', 'canvas_handover_mismatch',
  'canvas_handover_missing', 'generation_policy_not_direct', 'shot_not_landed',
])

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
  switch (outboundCode) {
    // 守卫自己带着的那一个值（服务商名 / 上限 / 发不出的素材 / 脚本原话首行）只进插值，不从句子里抠。
    case 'api-key-missing':
    case 'model-not-published':
    case 'reference-limit-exceeded':
    case 'reference-unsendable':
    case 'custom-script-failed': case 'custom-script-stalled-local': case 'custom-script-stalled':
    case 'model-disabled':
    case 'model-paused':
    case 'unfit-model':
    case 'price-changed':
    case 'request-header-invalid':
    case 'connector-invalid':
      return local(outboundCode, facts.refusalParams)
    case 'submission-unknown':
      return local(outboundCode, isMissingTaskId(raw) ? { noTaskId: '1' } : undefined)
    case 'asset-invalid': {
      const { ref, name, node, ambiguous } = facts.refusalParams
      if (!ref || !name) return local('asset-invalid')
      // 只说是哪一张；怎么办是那颗「去掉这张」键，不写操作说明。
      return {
        ...local('asset-invalid'),
        reason: { key: keyOf('asset-invalid', ambiguous === 'true' ? 'ambiguousNamed' : 'reasonNamed'), params: { ref, name, node: node ?? '' } },
        hint: { text: '' },
      }
    }
    case 'model-config':
    case 'reference-not-in-use':
    case 'aspect-ratio-unsupported':
    case 'outbound-blocked-credential-origin':
    case 'credential-redirect':
    case 'network-not-ready':
    case 'output-unreadable':
      return local(outboundCode)
    case 'output-retrieval-failed':
      return local(outboundCode, facts.refusalParams.provider ? { provider: facts.refusalParams.provider } : undefined)
  }
  // 缺参考图按码认（词条和按钮沿用「参数」那一类）；按字面认只给升级前存下的老卡：没有我们的码、也没有服务商原话。
  const missingImageReference = outboundCode === 'reference-missing' ? facts.refusalParams.mode
    : outboundCode || providerMessage ? null : facts.missingImageReference
  if (missingImageReference) {
    return {
      kind: 'input',
      reason: { key: missingImageReference === 'image_to_video' ? 'generationCommon.composer.videoFirstFrameRequired' : 'generationCommon.composer.imageConnectionRequired' },
      hint: { text: '' },
      // 本机在发请求前的护栏：请求没出门，说不上是哪家供应商拒了什么。连好图再点「重试」就能走，所以主动作仍是重试。
      vendorSide: false,
      raw,
      primary: 'retry',
      secondary: 'switch-model',
      unchangedResend: 'same-request',
    }
  }
  if (facts.retrievalStage) {
    return reportFor('retrieval-incomplete', facts.displayRaw, providerMessage, facts.refusalParams.provider ? { provider: facts.refusalParams.provider } : undefined)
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
  // 守卫给出的码在上面已经说完；素材两类下面还要按上下文超限再分一次，所以放它们过去。
  if ((transport.code === 'submission_not_sent' && !outboundCode?.startsWith('asset-')) || NOT_SENT_ADMISSION_CODES.has(transport.code ?? '')) {
    return local(transport.reason === 'connect_failed' ? 'network' : 'submission-not-sent')
  }
  if (facts.blockedSampleResolution) {
    return {
      ...reportFor('input', facts.fullDisplayRaw, providerMessage),
      primary: 'view-task', secondary: null, unchangedResend: 'not-offered',
      blockedSampleResolution: facts.blockedSampleResolution,
      reason: { key: 'generationCommon.sample.channelLimit' },
      hint: { key: 'generationCommon.sample.channelLimitHint' },
    }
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
      { primary: 'release-regenerate', secondary: 'reconcile', unchangedResend: 'not-offered' },
    )
  }
  if (transport.code === 'canvas_consent_predates_upgrade') {
    return localRefusal(
      { key: 'generationCommon.observability.error.consentPredatesUpgrade.reason' },
      { key: 'generationCommon.observability.error.consentPredatesUpgrade.hint' },
      raw,
      { primary: 'retry', secondary: null, unchangedResend: 'same-request' },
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
        unchangedResend: 'not-offered',
      },
    )
  }
  if (facts.priceChanged) {
    return { ...local('local-refusal'), reason: { key: 'generationCommon.observability.error.generationPriceChanged' }, primary: 'retry', secondary: null, unchangedResend: 'not-offered' }
  }
  if (['generation_input_changed', 'storyboard_content_conflict'].includes(transport.code ?? '')
    || facts.storyboardChanged) {
    return { ...local('local-refusal'), reason: { key: 'generationCommon.observability.error.storyboardContentChanged' }, primary: 'retry', secondary: null, unchangedResend: 'same-request' }
  }
  if (facts.finalRejected) {
    return {
      ...reportFor('input', facts.fullDisplayRaw, providerMessage),
      primary: 'view-task', secondary: null, unchangedResend: 'not-offered',
      reason: { key: 'generationCommon.sample.finalRejected' },
      hint: { key: 'generationCommon.sample.finalRejectedHint' },
    }
  }
  const category = transport.category
  if (category && Object.prototype.hasOwnProperty.call(TRANSPORT_REASON, category)) {
    const kind = TRANSPORT_REASON[category as VendorErrorCategory]
    // 「没发到服务商」只在能证明没出门时才说。证明不了、或者已经收到过字，说的是「没等到完整回复」。
    if (facts.submissionTransport) {
      return local(transport.neverSent ? 'submission-not-sent' : 'submission-unknown')
    }
    if (kind === 'network' && transport.neverSent === false) {
      const report = reportFor('no-complete-reply', facts.fullDisplayRaw)
      return facts.waitingSentence ? { ...report, hint: { text: facts.waitingSentence, ours: true } } : report
    }
    if (kind) return reportFor(kind === 'input' ? inputReason(facts) : kind, facts.fullDisplayRaw, providerMessage)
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

/**
 * 传输层的 `input` 只说「请求被拒了」（400 / 422 / 409 / 业务码一律落这里），不说是谁拒的、为什么。这里按证据说实话：
 * - 服务商根本没回过话（没有状态码、也没有业务码）：请求停在了这台电脑上（发送前的请求头守卫拦下），
 *   不能说「服务商不接受」→ submission-not-sent（12-16 协调第 4 点）；
 * - 回了话、上游码点名了参数 → input（参数不被接受）；
 * - 回了话、没点名参数 → request-rejected：如实说被拒并把原话摆出来。把每个 400 都说成参数问题就是猜
 *   （2026-12-15 秘塔：真原因是我们发的 Idempotency-Key 超长，卡上却叫创作者去查比例 / 尺寸）。
 */
function inputReason(facts: GenerationFailureEvidence): 'input' | 'request-rejected' | 'submission-not-sent' {
  if (!facts.vendorAnswered) return 'submission-not-sent'
  return facts.parameterNamed ? 'input' : 'request-rejected'
}

function assetFailure(kind: 'asset-too-large' | 'asset-upload-failed', facts: GenerationFailureEvidence): Draft {
  const draft = reportFor(kind, facts.displayRaw)
  const hint = facts.assetHint
  return hint === undefined ? draft : { ...draft, hint: { text: hint } }
}

/** The class and stable code are derived together from one registered reason. */
export function generationIdentity<K extends GenerationReason>(kind: K): GenerationIdentity<K> {
  return { class: GENERATION[kind].class, code: `generation.${kind}` } as GenerationIdentity<K>
}

/** 这个问题是不是生成类（动作表 GENERATION 登记过的那一类）。出口按它决定套不套主次表，不自己认码的写法。 */
export function isGenerationIdentity(identity: NomiProblemIdentity): boolean {
  const { code } = identity
  return code.startsWith('generation.') && Object.prototype.hasOwnProperty.call(GENERATION, code.slice('generation.'.length))
}

export function isProblemIdentity(value: unknown): value is NomiProblemIdentity {
  if (!value || typeof value !== 'object' || !('class' in value) || !('code' in value)) return false
  const { code } = value
  if (typeof code !== 'string' || typeof value.class !== 'string') return false
  if (!code.startsWith('generation.')) return domainClassOf(code) === value.class
  const reason = code.slice('generation.'.length)
  return Object.prototype.hasOwnProperty.call(GENERATION, reason) && GENERATION[reason as GenerationReason].class === value.class
}

export function decideProblem(facts: GenerationFailureEvidence): NomiProblemDetails {
  let draft = choosePresentation(facts)
  if (draft.kind === 'unknown' && facts.transient) {
    draft = reportFor('network', draft.raw, draft.providerMessage)
  }
  // Preserve the decoded machine identity even when several codes share one UI card.
  // 缺参考图例外：它借「参数」那张卡，身份跟着卡走（Agent 出错条按 generation.* 给按钮）。
  const identity = facts.outboundCode && facts.outboundCode !== 'reference-missing' ? projectDomainProblem('nomi', facts.outboundCode)
    : facts.publicCode ? projectDomainProblem('mcp', facts.publicCode)
    : generationIdentity(draft.kind)
  return {
    ...draft, ...identity, publicCode: facts.publicCode,
    titleKey: 'key' in draft.reason ? draft.reason.key : keyOf(draft.kind, 'reason'),
    reasonKey: 'key' in draft.hint ? draft.hint.key : keyOf(draft.kind, 'hint'),
    hintAction: draft.primary,
  }
}
