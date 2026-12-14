import { semanticCanvasNodeSnapshotFromGraph } from '../../../../electron/shared/canvas/canvasNodeScopeSnapshot'
import { withAssetLocalizationFeedback } from './assetLocalizationFeedback'
import { getDesktopBridge } from '../../../desktop/bridge'
import {
  type TaskKind,
  type TaskRequestDto,
  type TaskResultDto,
  fetchWorkbenchTaskResultByVendor,
  pollCanvasShotRun,
  runWorkbenchTaskByVendor,
  runWorkbenchTextTaskStream,
  submitCanvasShotRun,
} from '../../api/taskApi'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { ResolvedGenerationReferences } from './generationReferenceResolver'
import { resolveGenerationReferences } from './generationReferenceResolver'
import { readParameterReferenceSlots } from '../model/parameterReferenceSlots'
import { getGenerationNodeExecutionKind } from '../model/generationNodeKinds'
import { applyRelayFirstFrame } from './relayFrameResolver'
import { narrateProgress, type GenerationProgressPhase, type ProgressNarrationContext } from '../../observability/narrate'
import { buildArchetypeInputParams, currentArchetypeVariant, fixDropdownsBeforeSend, orderedSentImageReferenceUrls, orderedSentMediaReferenceUrls, sendArchetypeMode, uploadPlacementForMode, type ArchetypeMode, type ModelArchetype } from '../nodes/controls/archetypeMeta'
import { projectPromptForSend } from '../../assets/promptMentions'
import { normalizeReferenceListMeta } from '../nodes/controls/referenceList'
import {
  type CatalogTaskActionOptions,
  type CatalogTaskRunOptions,
  asFiniteNumber,
  asTrimmedString,
  readStringArray,
  resolveTaskArchetype,
  resolveExecutableNodeFromCatalog,
  resolveTaskKind,
  selectedModelKey,
  selectedVendor,
  uniqueStrings,
} from './catalogTaskResolve'
import { promptRequiredForNode } from './promptRequirement'
import { normalizeCatalogTaskResults, type GenerationNodeResults } from './catalogTaskResultParse'
import { landTaskResults } from './landTaskResults'
import {
  LocalTaskCancelledError,
  isTaskCancelRequested,
  onTaskCancelRequested,
  unwatchComfyuiProgress,
  watchComfyuiProgress,
} from './localTaskControl'
import { isComfyuiVendorKey } from '../model/comfyuiVendor'
import { productionMetaOf } from '../model/productionMeta'
import { RecoverableTimeoutError, isRecoverableTimeoutError, type RecoverableTimeoutDetail } from './recoverableTimeout'
import {
  awaitUnlessCancelled,
  awaitWithinPhase,
  createPhaseClock,
  describePhaseSilence,
  isGenerationPhaseStalledError,
  type PhaseClock,
  type PhaseWaitGuard,
} from './generationPhaseDeadline'
import { parseVendorErrorFromMessage } from '../../../../electron/shared/generationFailureWire'
import { collectLocalAssetUrls } from './referenceUrl'
import { readParameterReferenceContract } from '../../../../electron/catalog/parameterReferenceContract'
import { GENERIC_REFERENCE_KEYS } from '../../../../electron/shared/modelArchetypes/referenceKeys'
import { effectiveModeParams } from '../../../../electron/shared/modelArchetypes/modeParams'
import { SAMPLE_FINAL_MODE_ID } from '../../../../electron/shared/videoCapabilities/sampleMode'
import { isTerminalTaskStatus } from '../../../../electron/shared/taskStatus'
import { modelText } from '../../ai/systemPrompt/modelText'

// 重导出：实现已拆到 catalogTaskResolve（节点→vendor/model/kind 选择）与
// catalogTaskResultParse（raw/asset/failure/provenance 解析），但 catalogTaskActions
// 对外公共导出面保持不变，外部 import 路径无需改动。
export type { CatalogTaskActionOptions, CatalogTaskRunOptions } from './catalogTaskResolve'
export { normalizeCatalogTaskResults, type GenerationNodeResults } from './catalogTaskResultParse'

// 任务已提交(付费已发生)后，查结果连续失败多久就放弃轮询、落「可找回」态（不重发，给「重新拉取」入口）。
// 短于此 = 网络抖动，免费重试查询；长于此 = 上游/网络持续不可达，没必要干等到硬超时(视频 20min)空耗。
const POLL_FAILURE_GRACE_MS = 45000

// 文本 kind(与 catalogTaskResultParse 的 TEXT_TASK_KINDS 同语义):一律走文本流式门(nomi:tasks:text:*)。
// 画布文本不进 Run、不要授权(generationNodeLedger):走哪扇门只看 kind,不看调用方要不要逐字——
// 2026-10-21 之前「没给 onTextDelta 就走一次性 nomi:tasks:run」,改写选区因此撞上令牌付费闸、每次都失败。
const TEXT_STREAM_KINDS = new Set<TaskKind>(['chat', 'prompt_refine', 'image_to_prompt'])

// Imported Comfy media inputs are exact keyed parameters. Unique-slot uploads
// still persist these generic aliases for old projects/non-Comfy consumers, but
// none of them may cross the Comfy request boundary and become a second wire.
// A declared slot key always wins even if it happens to share a legacy name.
const COMFY_PARAMETER_GENERIC_REFERENCE_KEYS = new Set([...GENERIC_REFERENCE_KEYS, 'archetypeInput', 'activeAssetUrls'])

function comfyParameterContract(meta: Record<string, unknown>) {
  const contract = readParameterReferenceContract(meta)
  return contract && isComfyuiVendorKey(contract.vendorKey) ? contract : null
}

function parameterContractRequestMeta(meta: Record<string, unknown>): Record<string, unknown> {
  const contract = comfyParameterContract(meta)
  if (!contract) return meta
  const declaredKeys = new Set(contract.slots.map((slot) => slot.key))
  return Object.fromEntries(Object.entries(meta).filter(([key]) =>
    declaredKeys.has(key) || !COMFY_PARAMETER_GENERIC_REFERENCE_KEYS.has(key)))
}

function parameterReferenceInputs(
  meta: Record<string, unknown>,
  references: Partial<ResolvedGenerationReferences>,
): Record<string, string | null> {
  return Object.fromEntries(readParameterReferenceSlots(meta)
    .filter((slot) => Object.prototype.hasOwnProperty.call(references.parameterReferenceUrls ?? {}, slot.key))
    .map((slot) => [slot.key, references.parameterReferenceUrls![slot.key]]))
}

function usesComfyParameterContract(meta: Record<string, unknown>): boolean {
  return Boolean(comfyParameterContract(meta))
}

// 本地进程/队列后端：codex(`codex exec $imagegen`,官方 smoke 就 ~75s)、本地 ComfyUI 队列(可达数分钟)——
// 都跑在用户机器上,时延本质是「秒级到分钟级」且方差大,不能和「秒级返回的云图像 API」共用 2min 硬超时:
// 否则本地图还在生成就被判超时落「可找回」,用户体验成「Codex 生图拉取步骤超时」(群反馈 2026-07-30 的根因)。
// 判据用 vendor key(稳定:codex-local/comfyui-local 都是 local:// 或本机 127.0.0.1 后端)。
// ComfyUI 单列走前缀判据:第 2+ 台实例的 key 是 `comfyui-local-{slug}`,放进定值集合只覆盖得了第一台,
// 用户加第二台机器就会被云 API 的 2min 硬超时腰斩。
const SLOW_LOCAL_BACKENDS = new Set(['codex-local', 'antigravity-cli'])

// 轮询按「后端时延」而非「视频 vs 图像」分档:慢道 = 视频 ∪ 本地进程后端。这样本地生图(codex/comfyui)
// 不再被云 API 的 2min 硬超时腰斩,而 codex 进程真跑完(成功/失败)时 query 立即返回终态、循环自然结束,
// 故放宽硬超时纯为「等它跑完」、不会平白多等(查结果免费、不重发、不二次扣费)。
export function isSlowLaneBackend(kind: TaskKind, vendor: string): boolean {
  return kind === 'text_to_video' || kind === 'image_to_video'
    || SLOW_LOCAL_BACKENDS.has(vendor) || isComfyuiVendorKey(vendor)
}

/** 轮询预算(ms):慢道(视频/本地进程后端)5min 软 / 20min 硬;快道云 API 2min 软=硬。 */
export function resolvePollBudget(kind: TaskKind, vendor: string): { softMs: number; hardMs: number } {
  return isSlowLaneBackend(kind, vendor)
    ? { softMs: 300000, hardMs: 1200000 }
    : { softMs: 120000, hardMs: 120000 }
}

/**
 * 轮询**间隔**(ms)：慢道 3s、快道 1.5s。分档判据复用 isSlowLaneBackend，不另立第二套。
 *
 * 3s 不是拍脑袋：厂商文档明写「将任务查询间隔分散到 3 至 5 秒以上，避免所有任务在同一时刻轮询」
 * （2026-07-31 Seedance 2.0 交付文档 §5.1，见 docs/plan/2026-07-31-seedance-api-contract-reconciliation.md）。
 * 只放慢慢道：视频/本地后端本身就是分钟级，1.5s→3s 用户零感知；云图像是秒级返回的，
 * 拉长立刻被察觉成「慢了」。对所有 vendor 生效——礼貌轮询不是给某一家开的小灶。
 *
 * 无头/MCP 那条循环在主进程（electron/capabilityCore/core.ts），跨进程边界 import 不到这里，
 * 那边是**配对常量、改一处必改另一处**（同 vendorFailure 的 MARKER 约定）。
 */
export function resolvePollIntervalMs(kind: TaskKind, vendor: string): number {
  return isSlowLaneBackend(kind, vendor) ? 3000 : 1500
}

/**
 * 抖动幅度 ±30%。批量生成时最多 8 个节点在同一 tick 起跑（runGenerationNodesBatch 的 worker 池），
 * 不抖动它们就**永远同相位**，对上游状态端点是「每个间隔一次 8 连发」的脉冲——正是上面那份文档
 * 点名要避免的模式。抖动把同一批请求摊进整个间隔窗口。
 */
const POLL_JITTER_RATIO = 0.3

/** 连续 429 的退避封顶(ms)。没有封顶的话久限流会把间隔滚到分钟级，白白拖长「出片了但界面没反应」。 */
const POLL_BACKOFF_CAP_MS = 30000

/**
 * 下一次查询前该等多久 = 基准间隔 × 429 连击退避（2^n），再叠 ±30% 抖动，最后封顶。
 *
 * 以前 429 被空 catch 吞掉、下一轮照原节奏再敲——上游说「太频繁」我们还加倍撞，只会撞得更狠。
 * `random` 注入以便直测（默认 Math.random）。
 */
export function nextPollDelayMs(
  baseMs: number,
  rateLimitStreak: number,
  random: () => number = Math.random,
): number {
  const backoffMs = rateLimitStreak > 0 ? baseMs * 2 ** rateLimitStreak : baseMs
  const jitter = 1 + (random() * 2 - 1) * POLL_JITTER_RATIO
  return Math.max(1, Math.min(Math.round(backoffMs * jitter), POLL_BACKOFF_CAP_MS))
}

/**
 * 这次查询失败是不是「被限流」。优先信 structured（VendorRequestError 经 IPC 标记穿透的事实，
 * 429 → category quota），拿不到再退回文案。**只有它才触发退避**：普通网络抖动退避会平白拖慢出片。
 */
export function isRateLimitedPollError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '')
  const structured = parseVendorErrorFromMessage(message)
  if (structured) return structured.httpStatus === 429 || structured.category === 'quota'
  return /(^|\D)429(\D|$)/.test(message) || /rate limit|too many requests/i.test(message)
}

function buildReferenceExtras(
  meta: Record<string, unknown>,
  references: Partial<ResolvedGenerationReferences>,
  sendMode: { archetype: ModelArchetype; mode: ArchetypeMode } | null,
): Record<string, unknown> {
  const parameterInputs = parameterReferenceInputs(meta, references)
  const exactComfyParameters = usesComfyParameterContract(meta)
  const referenceImages = uniqueStrings([
    ...readStringArray(meta.referenceImages),
    ...(references.referenceImages || []),
  ])
  const styleReferenceImages = uniqueStrings([
    ...readStringArray(meta.styleReferenceImages),
    ...(references.styleReferenceImages || []),
  ])
  const characterReferenceImages = uniqueStrings([
    ...readStringArray(meta.characterReferenceImages),
    ...(references.characterReferenceImages || []),
  ])
  const compositionReferenceImages = uniqueStrings([
    ...readStringArray(meta.compositionReferenceImages),
    ...(references.compositionReferenceImages || []),
  ])
  // 认得档案的模型 → renderer 据**当前模式**把参考值打成完整 snake input（含 per-mode enum），放进
  // extras.archetypeInput，runtime 原样铺进 params（M1/M2/M3）。别的模式的残留键根本不进结果（互斥）。
  // 认不出 → 现有无条件带首/尾帧（非档案模型走老路）。
  if (sendMode) {
    const { mode } = sendMode
    // 档案节点的上传图只住节点那一份有序参考列表（旧的 meta.referenceImages 已在 readReferenceList 里归一进去），
    // 这里的 referenceImages 只剩画布边——上传图由 buildArchetypeInputParams 按当前方式落槽，和参考行同一个推导。
    const edgeReferenceImages = uniqueStrings(references.referenceImages || [])
    const edgeReferences = {
      firstFrameUrl: asTrimmedString(references.firstFrameUrl) || null,
      lastFrameUrl: asTrimmedString(references.lastFrameUrl) || null,
      referenceImages: edgeReferenceImages,
      referenceVideos: references.referenceVideos || [],
      referenceAudios: references.referenceAudios || [],
    }
    const archetypeInput = buildArchetypeInputParams(meta, mode, {
      ...edgeReferences,
      // 切片1：把画布边产出的实时参考图喂进档案 image 槽（此前只读 meta，边的角色图被丢）。
      // B4：连线进来的视频/音频参考喂进 video_ref/audio_ref 槽（此前只收 meta 上传）。
      referenceVideos: references.referenceVideos || [],
      referenceAudios: references.referenceAudios || [],
    })
    // 标准参考面（camelCase firstFrameUrl/lastFrameUrl/referenceImages）**与档案投影并存**——
    // electron 侧的标准键（reference_images/chat_image_parts/image_url…）由它派生，通用中转模板
    // 只认标准键。旧实现档案分支把 firstFrameUrl/lastFrameUrl 丢掉、archetypeInput 独占参考通道 →
    // 中转上撞档案名的模型改图不带图/i2v 首帧到不了 wire（2026-07-24 群反馈根因）。
    // M2 互斥同样约束标准面：首/尾帧只在**当前模式声明了对应槽**时才带（活边优先、meta 兜底），
    // 否则「首帧模式残留尾帧」的 §2 坑2 会从标准键复活（kie 同名 token 渲进 body）。
    const declared = new Set((mode.slots || []).map((slot) => slot.kind))
    // 发出去哪些参考，只问一个主人：上传图按 uploadPlacementForMode（→ placeUploadedImages）落槽，和参考行同一个推导；
    // 连线按 references。首 / 尾帧：连线优先，否则是参考列表里落进这一格的那张上传图。
    const placement = uploadPlacementForMode(meta, mode, edgeReferences)
    const uploadIn = (kind: string) => {
      const slotIndex = (mode.slots || []).findIndex((slot) => slot.kind === kind)
      return slotIndex >= 0 ? placement.bySlot[slotIndex]?.[0] ?? '' : ''
    }
    const firstFrameUrl = declared.has('first_frame') ? asTrimmedString(references.firstFrameUrl) || uploadIn('first_frame') : ''
    const lastFrameUrl = declared.has('last_frame') ? asTrimmedString(references.lastFrameUrl) || uploadIn('last_frame') : ''
    const sourceVideoUrl = declared.has('source_video')
      ? asTrimmedString(references.referenceVideos?.[0]) || asTrimmedString(meta.sourceVideoUrl)
      : ''
    // 数组参考（图 / 视频 / 音频）的标准面 = archetypeInput 那几个数组槽**同一份**有序列表（连线在前、上传按当前方式落槽、
    // 截到槽上限；orderedSentMediaReferenceUrls 的图片部分同样走 uploadPlacementForMode）。当前方式没有这种槽 → 空 → 不发。
    const sent: Record<'image' | 'video' | 'audio', string[]> = { image: [], video: [], audio: [] }
    for (const ref of orderedSentMediaReferenceUrls(meta, mode, {
      image: edgeReferenceImages,
      video: references.referenceVideos || [],
      audio: references.referenceAudios || [],
    })) sent[ref.kind].push(ref.url)
    const within = (values: unknown, allowed: readonly string[]) => {
      const kept = uniqueStrings(readStringArray(values).filter((url) => allowed.includes(url)))
      return kept.length ? kept : undefined
    }
    // 请求组装先整包 `...meta`（别的参数照带），所以**通用参考键全集**（GENERIC_REFERENCE_KEYS，热修 #1279 的唯一键表）
    // 先一律置 undefined，再只填上面推导出的在用值——漏写的键默认是「不发」。这不是第二份「在用」判断：值全部来自
    // 同一个推导函数，键表只决定「哪些键算参考、要清」。显式参数参考槽（参数契约声明的键）是另一条通道，不在这里清。
    const declaredParameterKeys = new Set(Object.keys(parameterInputs))
    const cleared = Object.fromEntries([...GENERIC_REFERENCE_KEYS]
      .filter((key) => !declaredParameterKeys.has(key))
      .map((key) => [key, undefined]))
    const derived = {
      ...cleared,
      // 上传白名单由 buildCatalogTaskRequest 按清过的 extras 重算；meta 里若躺着旧的一份，不许它顶替。
      activeAssetUrls: undefined,
      referenceImages: sent.image.length ? sent.image : undefined,
      referenceImageUrls: within(meta.referenceImageUrls, sent.image),
      referenceVideoUrls: within(meta.referenceVideoUrls, sent.video),
      referenceAudioUrls: within(meta.referenceAudioUrls, sent.audio),
      firstFrameUrl: firstFrameUrl || undefined,
      lastFrameUrl: lastFrameUrl || undefined,
      sourceVideoUrl: sourceVideoUrl || undefined,
      archetypeInput,
      styleReferenceImages: within(styleReferenceImages, sent.image),
      characterReferenceImages: within(characterReferenceImages, sent.image),
      compositionReferenceImages: within(compositionReferenceImages, sent.image),
    }
    return exactComfyParameters ? { ...derived, ...parameterInputs } : { ...parameterInputs, ...derived }
  }

  const firstFrameUrl = asTrimmedString(references.firstFrameUrl) || asTrimmedString(meta.firstFrameUrl)
  const lastFrameUrl = asTrimmedString(references.lastFrameUrl) || asTrimmedString(meta.lastFrameUrl)
  // 连线进来的视频参考：档案分支喂进 video_ref 槽，**无档案分支此前整个丢掉** ——
  // ComfyUI 导入的工作流正是无档案，于是「补帧 / 视频超分 / 视频去背景」这类图
  // 连了视频也永远收不到（electron 侧 referenceInputParams 据此派生 source_video_url）。
  const referenceVideoUrls = uniqueStrings(references.referenceVideos || [])
  const derived = {
    ...(referenceImages.length ? { referenceImages } : {}),
    ...(referenceVideoUrls.length ? { referenceVideoUrls } : {}),
    ...(firstFrameUrl ? { firstFrameUrl } : {}),
    ...(lastFrameUrl ? { lastFrameUrl } : {}),
    ...(styleReferenceImages.length ? { styleReferenceImages } : {}),
    ...(characterReferenceImages.length ? { characterReferenceImages } : {}),
    ...(compositionReferenceImages.length ? { compositionReferenceImages } : {}),
  }
  return exactComfyParameters ? { ...derived, ...parameterInputs } : { ...parameterInputs, ...derived }
}

/**
 * 出高清那一次的请求（样片两步的第二步）：只带样片号和目标清晰度，提示词为空、参考一律不带——
 * 供应商要求「不重发继承字段」，样片的提示词、参考、时长都由样片号带过去。身份读被执行的节点
 * （控制器已把它换成样片那一行，见 sampleFinalExecutionNode），方式是档案的出高清方式，任务种类照那个方式。
 */
function buildSampleFinalRequest(
  node: GenerationCanvasNode,
  sampleFinal: NonNullable<CatalogTaskActionOptions['sampleFinal']>,
): { vendor: string; request: TaskRequestDto } {
  const vendor = selectedVendor(node)
  const modelKey = selectedModelKey(node)
  const archetype = resolveTaskArchetype(parameterContractRequestMeta(node.meta || {}))
  const final = archetype?.sampleOf?.final
  if (!vendor || !modelKey || !archetype || !final) throw new Error('这条样片的模型认不出来了，出不了高清。')
  const selection = { archetype, modeId: final.id }
  const stored = { draft_task_id: sampleFinal.draftTaskId, resolution: sampleFinal.resolution }
  const params = fixDropdownsBeforeSend(selection, effectiveModeParams({ ...selection, stored }).params)
  return {
    vendor,
    request: {
      kind: (final.transportTaskKind ?? 'text_to_video') as TaskKind,
      prompt: '',
      extras: {
        ...params,
        archetype: { id: archetype.id, modeId: final.id },
        modelKey,
        modelAlias: modelKey,
        modelVendor: vendor,
        vendor,
        nodeId: node.id,
        nodeKind: node.kind,
      },
    },
  }
}

export function buildCatalogTaskRequest(
  node: GenerationCanvasNode,
  options: CatalogTaskActionOptions = {},
): { vendor: string; request: TaskRequestDto } {
  if (options.sampleFinal) return buildSampleFinalRequest(node, options.sampleFinal)
  // 出高清方式只从「出高清」那一下进来（带样片号、过第二次确认）；节点上万一留着这个方式，普通发送一律不发。
  if ((node.meta?.archetype as { modeId?: unknown } | undefined)?.modeId === SAMPLE_FINAL_MODE_ID) throw new Error('sample_final_needs_draft')
  const vendor = selectedVendor(node)
  if (!vendor) throw new Error('请先在模型管理里选择一个可用模型')
  const modelKey = selectedModelKey(node)
  if (!modelKey) throw new Error('请先选择模型')
  const rawPrompt = asTrimmedString(node.prompt)
  // 需不需要提示词按模型派生（promptRequirement 单源）：处理类 ComfyUI 工作流（去背景/超分/补帧）
  // 本就没有提示词槽，此前这里无条件抛一句英文 'prompt is required' 把整类工作流堵死。
  const references = options.references || {}
  if (!rawPrompt && promptRequiredForNode(node, vendor, references)) throw new Error('请先写点提示词再生成。')

  const kind = resolveTaskKind(node, references)
  const rawMeta = parameterContractRequestMeta(node.meta || {})
  // 这次按哪种方式发：画布路由解析参考时现算过一次（references.archetypeMode）；没经画布解析（只有这个节点）就按节点自己的输入现算。
  // 定下的方式随这次请求带走（archetype.modeId），参数只问方式参数 owner（effectiveModeParams）——节点上存的偏好和参数原样不动。
  const sendArchetype = resolveTaskArchetype(rawMeta)
  const sendMode = sendArchetype
    ? { archetype: sendArchetype, mode: sendArchetypeMode(sendArchetype, node, references) }
    : null
  // 旧节点的「先放一边」按节点**记着的**方式判（readParkedReferences 读 archetype.modeId）。下面要把这次真发的方式写进
  // archetype.modeId，所以先把参考落成规范形（先放一边的记进列表），再换 modeId——否则旧首尾帧节点按全能参考发时，
  // 旧界面看不见的残留参考图被发出去、看得见的首帧反而不发（2026-11-12 方式现算后，参考行和请求两边对不上）。
  const listMeta = sendMode ? normalizeReferenceListMeta(rawMeta, sendMode.mode) ?? rawMeta : rawMeta
  const modeSelection = sendMode
    ? { archetype: sendMode.archetype, variantId: currentArchetypeVariant(sendMode.archetype, listMeta)?.id, modeId: sendMode.mode.id }
    : null
  const meta = modeSelection
    ? {
      ...fixDropdownsBeforeSend(modeSelection, effectiveModeParams({ ...modeSelection, stored: listMeta }).params),
      archetype: { ...(rawMeta.archetype as object), id: modeSelection.archetype.id, modeId: modeSelection.modeId },
    }
    : rawMeta
  // @ 内联引用投影(R6 单源 · option 2):把 prompt 里的 @[asset:url] 标记转成 @imageN，
  // N = url 在「连线在前+上传」有序数组里的位置——**与实际发送的 reference_image 数组逐位一致**。此前只读
  // meta.referenceImageUrls，把连线进来的参考图当成「不在数组里」直接把 @ 标记删成空串（连线图 @ 不到/被
  // 删空的根因）。纯文字 prompt 无标记 → 原样(no-op)。无档案模型回退旧口径（仅上传）。
  const orderedReferenceUrls = sendMode
    ? orderedSentImageReferenceUrls(meta, sendMode.mode, references.referenceImages || [])
    : readStringArray(meta.referenceImageUrls)
  const orderedPromptReferences = sendMode
    ? orderedSentMediaReferenceUrls(meta, sendMode.mode, {
      image: references.referenceImages || [],
      video: references.referenceVideos || [],
      audio: references.referenceAudios || [],
    })
    : orderedReferenceUrls
  const prompt = projectPromptForSend(rawPrompt, orderedPromptReferences)
  // 站位构图参考：出关键帧时把 staging 灰模图当「构图蓝图」而非编辑底图——照站位/姿势/机位，
  // 但写实重渲染，别照搬灰模 3D 外观（评测发现 image_edit 直喂会出 CGI 感）。只对图像生成加。
  const renderedPrompt =
    references.stagingComposition && (kind === 'text_to_image' || kind === 'image_edit')
      ? modelText`${prompt}\n\n（构图参考仅用于确定人物站位、各自姿势和镜头机位；请据此完全写实地重新渲染人物与场景——真实皮肤/衣物/光影，不要保留参考图里灰色人偶或 3D 渲染的外观。）`
      : prompt
  // Production QA targeted retries carry a short, machine-authored correction directive.
  // Keep it out of the node's durable prompt (the original remains inspectable) and append it
  // only to this submission so a retry fixes the flagged axis without rewriting the storyboard.
  const promptSuffix = asTrimmedString(options.promptSuffix)
  const finalPrompt = promptSuffix ? `${renderedPrompt}\n\n${promptSuffix}` : renderedPrompt
  const width = asFiniteNumber(meta.width)
  const height = asFiniteNumber(meta.height)
  const steps = asFiniteNumber(meta.steps)
  const cfgScale = asFiniteNumber(meta.cfgScale)
  const seed = asFiniteNumber(meta.seed)
  const referenceExtras = buildReferenceExtras(meta, references, sendMode)
  const productionMeta = productionMetaOf(node)
  const extras = {
    ...meta,
    ...(productionMeta?.runId ? { productionRunId: productionMeta.runId } : {}),
    ...(productionMeta?.shotId ? { productionShotId: productionMeta.shotId } : {}),
    modelKey,
    modelAlias: asTrimmedString(meta.modelAlias) || modelKey,
    nodeId: node.id,
    nodeKind: node.kind,
    // 提交幂等键：随 extras 下到主进程 runTask，同键提交内核 at-most-once（堵「丢回执→重试→二次下单」）。
    ...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
    // S8 缓存语义:节点血统里已出过图(result 或 history,含「基于此重生成」副本)→
    // 再点生成=用户要重抽 → 强制重跑绕指纹缓存;首次生成/批量补跑同配方命中缓存
    // 秒回零花费(防双击/重复受理重复扣费)。路由旗标,不进指纹。
    ...(node.result || (node.history && node.history.length > 0) ? { forceRerun: true } : {}),
    ...referenceExtras,
  }
  const activeAssetUrls = Array.from(collectLocalAssetUrls(extras))
  const exactParameterInputs = usesComfyParameterContract(meta)
    ? parameterReferenceInputs(meta, references)
    : {}

  return {
    vendor,
    request: {
      kind,
      prompt: finalPrompt,
      ...(typeof seed === 'number' ? { seed } : {}),
      ...(typeof width === 'number' ? { width } : {}),
      ...(typeof height === 'number' ? { height } : {}),
      ...(typeof steps === 'number' ? { steps } : {}),
      ...(typeof cfgScale === 'number' ? { cfgScale } : {}),
      // 主进程根据这个 allowlist 只上传仍然活跃的本地素材；过期/残留引用不再把生成卡死。
      extras: {
        ...extras,
        ...(activeAssetUrls.length ? { activeAssetUrls } : {}),
        ...exactParameterInputs,
      },
    },
  }
}

/**
 * 单镜 Run 路的「交」：与 runWorkbenchTaskByVendor 同形，主进程按这一次运行记录号建 / 认这个 Run。
 * 批量卡上的这一镜在轮到它之前被去掉 / 整批 × 了（主进程回 `canvas_generation_withdrawn`）：没交、没花钱，按取消收尾。
 */
function canvasRunSubmitter(
  nodeId: string,
  runRecordId: string,
  resendDecisionId?: string,
  scopeSnapshot?: string,
): NonNullable<CatalogTaskRunOptions['runTask']> {
  return async (vendor, request, projectId) => {
    if (!projectId) throw new Error('canvas generation requires a project')
    try {
      return await submitCanvasShotRun({
        projectId,
        nodeId,
        runRecordId,
        vendor,
        request,
        ...(resendDecisionId ? { resendDecisionId } : {}),
        ...(scopeSnapshot ? { scopeSnapshot } : {}),
      })
    } catch (error) {
      if (String(error instanceof Error ? error.message : error).includes('canvas_generation_withdrawn')) throw new LocalTaskCancelledError()
      throw error
    }
  }
}

/** 单镜 Run 路的「查」：每一次都经这个 Run（出片那一次主进程把它记进 Run）。 */
function canvasRunFetcher(runRecordId: string): NonNullable<CatalogTaskRunOptions['fetchTaskResult']> {
  return async (payload) => {
    const projectId = asTrimmedString(payload.projectId)
    const result = projectId ? await pollCanvasShotRun({ projectId, runRecordId }) : null
    if (!result) throw new Error(`canvas generation run not found: ${runRecordId}`)
    return { vendor: asTrimmedString(payload.vendor), result }
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => globalThis.setTimeout(resolve, ms))
}

async function waitForCatalogTaskResult(
  vendor: string,
  request: TaskRequestDto,
  initialResult: TaskResultDto,
  options: CatalogTaskRunOptions,
  guard: PhaseWaitGuard,
  receipt: RecoverableTimeoutDetail,
): Promise<TaskResultDto> {
  if (isTerminalTaskStatus(initialResult.status)) return initialResult
  // 基准间隔按后端分档（慢道 3s / 快道 1.5s，见 resolvePollIntervalMs）；每轮实际等待还要叠
  // 429 退避与 ±30% 抖动（nextPollDelayMs）。options.pollIntervalMs 覆盖时仍走抖动/退避，
  // 但测试给 1ms 时抖动后仍是 1ms 量级，不影响既有用例。
  const pollIntervalMs = options.pollIntervalMs ?? resolvePollIntervalMs(request.kind, vendor)
  // 软超时：到点不报错，只把文案切成「仍在生成·已超常规时长」，后台继续等（慢道 5min→续拉到 hard）。
  // 硬超时：真停，抛可找回错误（慢道=视频/本地进程后端 20min；快道云 API 2min）。
  // 分档见 resolvePollBudget：按后端时延分,不再把本地生图(codex/comfyui)当快道云 API 腰斩。
  // options.pollTimeoutMs 覆盖时 soft=hard（测试可控）。
  const budget = resolvePollBudget(request.kind, vendor)
  const softTimeoutMs = options.pollTimeoutMs ?? budget.softMs
  const hardTimeoutMs = options.pollTimeoutMs ?? budget.hardMs
  const startedAt = Date.now()
  const fetchResult = options.fetchTaskResult || (options.canvasRun ? canvasRunFetcher(options.canvasRun.runRecordId) : fetchWorkbenchTaskResultByVendor)

  // ⚠️ 钱安全铁律：到这里 runTask 已成功、付费已发生(initialResult.id 是真任务)。本轮询【只查不提交】，
  // 且查结果失败【绝不】能冒泡出去——否则会落进外层 runGenerationNode 的重试循环重新 runTask 二次扣费
  // (单确认最多 ×3/节点、批量再乘节点数 = 用户报「平台冒出很多视频、被扣费」的根因)。查结果是免费的：
  // 抖动就免费重试查询；持续失败超 grace(或到硬超时) → 落可找回态(不重发)。recoverable 在外层不触发重试。
  // 落可找回时，最后一次查结果若是失败的，把那次失败原样交出去（它说得出下一步），不一律说「超时」。
  const recoverableTimeout = (lastError?: unknown) => new RecoverableTimeoutError(receipt, { lastError })
  let current = initialResult
  let pollFailureStreakStartedAt: number | null = null
  let lastPollError: unknown
  // 连续被限流的次数 → 指数退避的指数。查成功或换成别的失败原因即复位。
  let rateLimitStreak = 0
  const cancelNodeId = asTrimmedString(request.extras?.nodeId)
  while (!isTerminalTaskStatus(current.status)) {
    // P 轨遮罩取消：/interrupt 已发（免费幂等），这里把免费轮询也即刻停掉，不等 20min 硬超时。
    if (cancelNodeId && isTaskCancelRequested(cancelNodeId)) throw new LocalTaskCancelledError()
    const elapsedMs = Date.now() - startedAt
    if (elapsedMs > hardTimeoutMs) {
      // 超时≠失败：上游可能仍在跑/已出片 → 抛可找回错误，节点落 recoverable，给「重新拉取」入口。
      // 最后一次查结果成功（只是还没跑完）时 lastPollError 已清空，这才是真的「超时」。
      throw recoverableTimeout(lastPollError)
    }
    // S2:每个轮询 tick 回报进度(人话 + 已等秒数),不再静默吞掉 status。软超时后切「仍在生成·已超常规时长」。
    // 这一报同时给阶段时钟重新起算：下面这一次查结果的时限从这里开始（generationPhaseDeadline）。
    const overSoft = elapsedMs > softTimeoutMs
    const currentPercent = typeof current.progressPercent === 'number' && Number.isFinite(current.progressPercent)
      ? current.progressPercent
      : undefined
    options.onProgress?.({
      phase: overSoft ? 'still-generating' : 'generating',
      message: narrateProgress(overSoft ? 'still-generating' : 'generating', { elapsedMs }),
      ...(currentPercent !== undefined ? { percent: currentPercent } : {}),
      taskId: initialResult.id,
    })
    await awaitUnlessCancelled(delay(nextPollDelayMs(pollIntervalMs, rateLimitStreak, options.pollRandom)), guard.cancelled)
    try {
      // 这次查结果有时限（这一格的时限；主进程开始落地时换成落地的时限），用户点停止也立刻不再等。
      const response = await awaitWithinPhase(fetchResult({
        taskId: initialResult.id,
        vendor,
        taskKind: request.kind,
        prompt: request.prompt,
        modelKey: asTrimmedString(request.extras?.modelKey) || null,
        projectId: options.projectTarget.projectId,
      }), guard)
      if (cancelNodeId && isTaskCancelRequested(cancelNodeId)) throw new LocalTaskCancelledError()
      current = response.result
      if (!isTerminalTaskStatus(current.status) && typeof current.progressPercent === 'number' && Number.isFinite(current.progressPercent)) {
        const afterElapsedMs = Date.now() - startedAt
        const afterOverSoft = afterElapsedMs > softTimeoutMs
        options.onProgress?.({
          phase: afterOverSoft ? 'still-generating' : 'generating',
          message: narrateProgress(afterOverSoft ? 'still-generating' : 'generating', { elapsedMs: afterElapsedMs }),
          percent: current.progressPercent,
          taskId: initialResult.id,
        })
      }
      pollFailureStreakStartedAt = null // 查成功 → 重置失败连击计数
      lastPollError = undefined
      rateLimitStreak = 0
    } catch (error) {
      if (error instanceof LocalTaskCancelledError) throw error
      // 时限到了（这次查结果一直没回音）：已经是结论，不当成一次可以再查的抖动——
      // 再发一次只会在同一个卡住的地方再压一个请求。
      if (isRecoverableTimeoutError(error) || isGenerationPhaseStalledError(error)) throw error
      // 查结果失败：免费重试(下一轮再查)，绝不冒泡触发重发。持续失败超 grace 或已到硬超时 → 落可找回。
      // 被限流才累计退避；别的失败（网络抖动等）复位，否则一次抖动就把间隔滚上去、白拖出片。
      rateLimitStreak = isRateLimitedPollError(error) ? rateLimitStreak + 1 : 0
      lastPollError = error
      const now = Date.now()
      if (pollFailureStreakStartedAt == null) pollFailureStreakStartedAt = now
      if (now - pollFailureStreakStartedAt > POLL_FAILURE_GRACE_MS || now - startedAt > hardTimeoutMs) {
        throw recoverableTimeout(error)
      }
      // 仍在 grace 内：回报「仍在生成」(对用户=后台还在等)，继续下一轮免费查询。
      options.onProgress?.({
        phase: 'still-generating',
        message: narrateProgress('still-generating', { elapsedMs: now - startedAt }),
        taskId: initialResult.id,
      })
    }
  }
  return current
}

export function runCatalogGenerationTask(
  node: GenerationCanvasNode,
  options: CatalogTaskRunOptions,
): Promise<GenerationNodeResults> {
  // 这次运行的阶段时钟：每一次报进度都经过它（含主进程「开始落地」的广播），
  // 每一个等主进程的 await 都照它设时限（generationPhaseDeadline）。
  const clock = createPhaseClock()
  const onProgress: NonNullable<CatalogTaskRunOptions['onProgress']> = (progress) => {
    clock.report(progress.phase)
    options.onProgress?.(progress)
  }
  return withAssetLocalizationFeedback({
    projectId: options.projectTarget.projectId, nodeId: node.id,
    subscribe: getDesktopBridge()?.assets?.onLocalizationStarted,
    report: () => onProgress({ phase: 'finalizing', message: narrateProgress('finalizing') }),
  }, () => runCatalogGenerationTaskWithFeedback(node, { ...options, onProgress }, clock))
}

async function runCatalogGenerationTaskWithFeedback(
  node: GenerationCanvasNode,
  options: CatalogTaskRunOptions,
  clock: PhaseClock,
): Promise<GenerationNodeResults> {
  const projectId = options.projectTarget.projectId
  // 服务商受理的回执（taskId）。拿到之前阶段到期只能诚实失败；拿到之后到期落「可找回」（免费重新拉取）。
  let receipt: RecoverableTimeoutDetail | null = null
  const guard: PhaseWaitGuard = {
    clock,
    cancelled: (stop) => onTaskCancelRequested(node.id, () => stop(new LocalTaskCancelledError())),
    recoverable: (phase, stalledMs) => receipt
      ? new RecoverableTimeoutError(receipt, { message: describePhaseSilence(phase, stalledMs) })
      : null,
  }
  // S2 进度报告:每个阶段说人话(narrate 注册表),治"卡 30 秒像死了"(bug② 根因之一:
  // 此前轮询拿到 status 后随手丢弃,且无任何阶段回报)。
  const report = (phase: GenerationProgressPhase, taskId?: string, ctx?: ProgressNarrationContext) =>
    options.onProgress?.({ phase, message: narrateProgress(phase, ctx), ...(taskId ? { taskId } : {}) })
  report('resolving')
  const executableNode = await awaitWithinPhase(resolveExecutableNodeFromCatalog(node, options), guard)
  const currentOptions = options.referenceContext
    ? { ...options, references: resolveGenerationReferences(executableNode, options.referenceContext) }
    : options
  // Resolve video relay only after the final catalog projection; no later graph refresh may replace the extracted frame.
  const references = currentOptions.references
  if (getGenerationNodeExecutionKind(executableNode.kind) === 'video' && references?.relayFromVideoUrl) {
    const videoUrl = references.relayFromVideoUrl
    await awaitWithinPhase(applyRelayFirstFrame(references, projectId), guard)
    for (const slot of readParameterReferenceSlots(executableNode.meta)) {
      // Generic image parameters can inherit explicit first_frame edges; video parameters keep the original clip.
      if (slot.mediaKind !== 'video' && references.parameterReferenceUrls?.[slot.key] === videoUrl) {
        references.parameterReferenceUrls[slot.key] = references.firstFrameUrl || null
      }
    }
  }
  const { vendor, request } = buildCatalogTaskRequest(executableNode, currentOptions)

  // 文本任务 → 走流式通道:逐 token 回调 onTextDelta(调用方要显示才给;改写选区不给、完成后一次性替换),
  // 终态直接返回(文本无轮询,流 resolve 即 succeeded),不走下面的 runTask + 轮询。runTask 覆盖项
  // (测试注入)优先,保持单测可控。
  if (TEXT_STREAM_KINDS.has(request.kind) && !options.runTask) {
    const runTextStream = options.runTextStream || runWorkbenchTextTaskStream
    const onTextDelta = options.onTextDelta
    report('requesting')
    // 流式文本每来一段就是一次进展：计时重新起算——长文本流得久是正常的，一段都不来才是卡住。
    // 点「停止」要真的掐断主进程那条流（不只是渲染层不等了）：停止请求 → abort → 主进程 cancelTextStream。
    const abort = new AbortController()
    const stopListening = onTaskCancelRequested(node.id, () => abort.abort())
    let streamed: TaskResultDto
    try {
      streamed = await awaitWithinPhase(runTextStream(vendor, request, projectId, {
        onDelta: (delta) => {
          clock.heartbeat()
          onTextDelta?.(delta)
        },
        signal: abort.signal,
      }), guard)
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') throw new LocalTaskCancelledError()
      throw error
    } finally {
      stopListening()
    }
    report('finalizing', streamed.id)
    return normalizeCatalogTaskResults(streamed, executableNode, options.onMediaDimensions)
  }

  const scopeSnapshot = options.canvasRun?.scopeSnapshot
    ?? semanticCanvasNodeSnapshotFromGraph(options.referenceContext, executableNode.id)
    ?? undefined
  const runTask = options.runTask || (options.canvasRun
    ? canvasRunSubmitter(executableNode.id, options.canvasRun.runRecordId, options.canvasRun.resendDecisionId, scopeSnapshot)
    : runWorkbenchTaskByVendor)
  report('requesting')
  // ComfyUI 新协议允许客户端预生成 prompt UUID。先登记 WS、再 POST /prompt，极快任务的首事件也有归属；
  // 旧服若忽略该 UUID 并返回另一个 id，下方会切换 watcher，history 轮询始终照常兜底。
  const requestedComfyPromptId = isComfyuiVendorKey(vendor) ? crypto.randomUUID() : ''
  if (requestedComfyPromptId) {
    request.extras = { ...(request.extras ?? {}), comfyPromptId: requestedComfyPromptId }
  }
  let watchedPromptId = ''
  if (requestedComfyPromptId) {
    const registered = await awaitWithinPhase(watchComfyuiProgress({
      promptId: requestedComfyPromptId,
      nodeId: asTrimmedString(request.extras?.nodeId),
      projectId,
      taskKind: request.kind,
      modelKey: asTrimmedString(request.extras?.modelKey) || null,
      vendorKey: vendor,
    }), guard)
    if (registered) watchedPromptId = requestedComfyPromptId
  }
  let initialResult: TaskResultDto
  try {
    initialResult = await awaitWithinPhase(runTask(vendor, request, projectId), guard)
  } catch (error) {
    if (watchedPromptId) unwatchComfyuiProgress(watchedPromptId)
    throw error
  }
  receipt = {
    taskId: initialResult.id,
    vendor,
    taskKind: request.kind,
    modelKey: asTrimmedString(request.extras?.modelKey),
  }
  if (isTaskCancelRequested(asTrimmedString(request.extras?.nodeId))) {
    if (initialResult.id.startsWith('local-')) await getDesktopBridge()?.tasks.cancel?.(initialResult.id)
    throw new LocalTaskCancelledError()
  }
  report('waiting', initialResult.id)
  // 旧 ComfyUI 可能不接受客户端 prompt id：按服务端真实回执切 watcher。
  const comfyWatching = isComfyuiVendorKey(vendor) && Boolean(initialResult.id)
  if (comfyWatching && initialResult.id !== watchedPromptId) {
    if (watchedPromptId) unwatchComfyuiProgress(watchedPromptId)
    const registered = await awaitWithinPhase(watchComfyuiProgress({
      promptId: initialResult.id,
      nodeId: asTrimmedString(request.extras?.nodeId),
      projectId,
      taskKind: request.kind,
      modelKey: asTrimmedString(request.extras?.modelKey) || null,
      vendorKey: vendor,
    }), guard)
    watchedPromptId = registered ? initialResult.id : ''
  }
  let finalResult: TaskResultDto
  try {
    finalResult = await waitForCatalogTaskResult(vendor, request, initialResult, options, guard, receipt)
  } finally {
    if (watchedPromptId) unwatchComfyuiProgress(watchedPromptId)
  }
  report('finalizing', initialResult.id)
  // 规范化 → 按运行提交时固定的项目落地（切项目后结果仍落原项目）→ 图层分离收成一张白板：与找回那条路同一个函数。
  return awaitWithinPhase(landTaskResults(finalResult, executableNode, options.projectTarget, options.onMediaDimensions), guard)
}
