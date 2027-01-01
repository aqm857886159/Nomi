import { OUTPUT_COUNT_KEYS, taskRequestOutputCount } from '../../../../electron/shared/contracts/vendorPricePreview'
import { aspectRatioControlKey, imageDimensionRatio, isAutoOptionValue, parseAspectRatioValue } from '../../../../electron/shared/aspectRatioValue'
import { builtinVendorKeyOfKey } from '../../../../electron/shared/builtinVendorIdentity'
import { semanticCanvasNodeSnapshotFromGraph, UI_RUNTIME_META_KEYS } from '../../../../electron/shared/canvas/canvasNodeScopeSnapshot'
import { MODE_SWITCH_NOTICE_META_KEY } from '../store/canvasModeChoiceForget'
import { NARROWED_MODE_GUIDANCE_DISMISSED_META_KEY } from '../nodes/controls/narrowedModeGuidance'
import { matchApprovedRequest } from '../../../../electron/shared/canvas/approvedRequest'
import { withAssetLocalizationFeedback } from './assetLocalizationFeedback'
import { getDesktopBridge } from '../../../desktop/bridge'
import i18n from '../../../i18n'
import { translateModelDisplayText } from '../../../i18n/modelDisplayText'
import { admitNumber } from '../../../../electron/shared/videoCapabilities/paramValue'
import { referenceDurationIssue, type ReferenceCounts } from '../../../../electron/shared/videoCapabilities/crossFieldConstraints'
import { measureDuration } from '../../../media/measuredReferenceDurations'
import {
  type TaskKind,
  type TaskRequestDto,
  type TaskResultDto,
  pollCanvasShotRun,
  runWorkbenchTaskByVendor,
  runWorkbenchTextTaskStream,
  submitCanvasShotRun,
} from '../../api/taskApi'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { ResolvedGenerationReferences } from './generationReferenceResolver'
import { referenceAssetsForRequest, resolveGenerationReferences } from './generationReferenceResolver'
import { readParameterReferenceSlots } from '../model/parameterReferenceSlots'
import { getGenerationNodeExecutionKind } from '../model/generationNodeKinds'
import { applyRelayFirstFrame } from './relayFrameResolver'
import { narrateFailureText, narrateProgress, type ProgressNarrationContext, type RunLifecyclePhase } from '../../observability/narrate'
import { buildArchetypeInputParams, currentArchetypeVariant, projectModeParameters, orderedSentMediaReferenceUrls, sendArchetypeMode, sentReferenceCounts, sentReferenceSlots, type ArchetypeMode, type ModelArchetype } from '../nodes/controls/archetypeMeta'
import { attachmentTaskInput } from '../nodes/controls/archetypeModePresentation'
import { numberPromptReferences, projectPromptForSend, type PromptReference } from '../../assets/promptMentions'
import { normalizeReferenceListMeta } from '../nodes/controls/referenceList'
import { declaredReferenceArrays } from '../../../../electron/shared/capabilityModeManifest'
import { assertReferenceCapacity } from '../../../../electron/shared/generationDefiniteSendRefusal'
import { tagNomiError } from '../../../../electron/shared/nomiErrorCodes'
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
import { catalogReferenceSelection, projectReferenceFields, type CatalogReferenceSelection } from './catalogReferenceSelection'
import { promptRequiredForNode } from './promptRequirement'
import { normalizeCatalogTaskResults, type GenerationNodeResults } from './catalogTaskResultParse'
import { landTaskResults } from './landTaskResults'
import {
  LocalTaskCancelledError,
  onTaskCancelRequested,
  unwatchComfyuiProgress,
  watchComfyuiProgress,
} from './localTaskControl'
import { isComfyuiVendorKey } from '../model/comfyuiVendor'
import { productionMetaOf } from '../model/productionMeta'
import { RecoverableTimeoutError, type RecoverableTimeoutDetail } from './recoverableTimeout'
import {
  awaitWithinPhase,
  createPhaseClock,
  describePhaseSilence,
  type PhaseClock,
  type PhaseWaitGuard,
} from './generationPhaseDeadline'
import { waitForCatalogTaskResult } from './catalogTaskPolling'
import type { TaskCancelRoute } from '../model/taskCancelRoute'
import { isLocalTaskJobId } from '../../../../electron/shared/contracts/localTaskJobId'
import { collectLocalAssetUrls, resultUrl } from './referenceUrl'
import { hasIndexedStoryboardFrames } from '../../../../electron/shared/storyboard/shotFrameResolver'
import { mapReferenceMentions } from '../../../../electron/shared/canvas/canvasReferenceUrl'
import { readParameterReferenceContract } from '../../../../electron/catalog/parameterReferenceContract'
import { GENERIC_REFERENCE_KEYS } from '../../../../electron/shared/modelArchetypes/referenceKeys'
import { effectiveModeParams, type ModeParamsSelection } from '../../../../electron/shared/modelArchetypes/modeParams'
import { SAMPLE_FINAL_MODE_ID, sampleSourceTaskId } from '../../../../electron/shared/videoCapabilities/sampleMode'
import { sampleByTaskId } from '../model/sampleFacts'
import { modelText } from '../../ai/systemPrompt/modelText'
import { withRegionPaint } from '../regionEdit/regionEdit'
import { referenceBarName } from '../nodes/referencePicture'
import { referencePictureRef } from '../../../../electron/shared/referenceFailure'

// 重导出：实现已拆到 catalogTaskResolve（节点→vendor/model/kind 选择）与
// catalogTaskResultParse（raw/asset/failure/provenance 解析），但 catalogTaskActions
// 对外公共导出面保持不变，外部 import 路径无需改动。
export type { CatalogTaskActionOptions, CatalogTaskRunOptions } from './catalogTaskResolve'
export { type GenerationNodeResults } from './catalogTaskResultParse'

// 文本 kind(与 catalogTaskResultParse 的 TEXT_TASK_KINDS 同语义):一律走文本流式门(nomi:tasks:text:*)。
// 画布文本不进 Run、不要授权(generationNodeLedger):走哪扇门只看 kind,不看调用方要不要逐字——
// 2026-10-21 之前「没给 onTextDelta 就走一次性 nomi:tasks:run」,那样发的文本会撞上令牌付费闸、每次都失败。
const TEXT_STREAM_KINDS = new Set<TaskKind>(['chat', 'prompt_refine', 'image_to_prompt'])

// 请求侧额外剥离的界面提示与布局键（在 canvasNodeScopeSnapshot 的 UI_RUNTIME_META_KEYS 基础上追加）。
// 两份名单刻意不合并：UI_RUNTIME_META_KEYS 参与旧版本（0.25.2 / 0.26）落盘范围快照的跨版本比对，
// 改它会导致升级后把未改动的旧任务误判为「这一镜改过」；发请求侧只剥界面记号，不影响快照兼容性。
const REQUEST_STRIPPED_UI_META_KEYS = [
  ...UI_RUNTIME_META_KEYS,
  'resultStackSide',
  'userResized',
  MODE_SWITCH_NOTICE_META_KEY,
  NARROWED_MODE_GUIDANCE_DISMISSED_META_KEY,
] as const

function stripRequestUiMeta(meta: Record<string, unknown>): Record<string, unknown> {
  const copy = { ...meta }
  for (const key of REQUEST_STRIPPED_UI_META_KEYS) delete copy[key]
  return copy
}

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

function buildReferenceExtras(
  selection: CatalogReferenceSelection,
  sendMode: { archetype: ModelArchetype; mode: ArchetypeMode } | null,
): { referenceExtras: Record<string, unknown>; promptReferences: PromptReference[] | string[] } {
  const { meta, references } = selection
  const parameterInputs = parameterReferenceInputs(meta, references)
  const withParameterInputs = (derived: Record<string, unknown>) => comfyParameterContract(meta)
    ? { ...derived, ...parameterInputs }
    : { ...parameterInputs, ...derived }
  const collectImages = (key: 'referenceImages' | 'styleReferenceImages' | 'characterReferenceImages' | 'compositionReferenceImages') =>
    uniqueStrings([...readStringArray(meta[key]), ...(references[key] || [])])
  const referenceImages = collectImages('referenceImages')
  const styleReferenceImages = collectImages('styleReferenceImages')
  const characterReferenceImages = collectImages('characterReferenceImages')
  const compositionReferenceImages = collectImages('compositionReferenceImages')
  // 认得档案的模型 → renderer 据**当前模式**把参考值打成完整 snake input（含 per-mode enum），放进
  // extras.archetypeInput，runtime 原样铺进 params（M1/M2/M3）。别的模式的残留键根本不进结果（互斥）。
  // 认不出 → 现有无条件带首/尾帧（非档案模型走老路）。
  if (sendMode) {
    const { mode } = sendMode
    // 档案节点的上传图只住节点那一份有序参考列表（旧的 meta.referenceImages 已在 readReferenceList 里归一进去），
    // 这里的 referenceImages 只剩画布边——上传图由 buildArchetypeInputParams 按当前方式落槽，和参考行同一个推导。
    const edgeReferences = {
      firstFrameUrl: asTrimmedString(references.firstFrameUrl) || null,
      lastFrameUrl: asTrimmedString(references.lastFrameUrl) || null,
      connections: references.connections,
      relayFromVideoUrl: references.relayFromVideoUrl,
      referenceImages: uniqueStrings(references.referenceImages || []),
      referenceVideos: references.referenceVideos || [],
      referenceAudios: references.referenceAudios || [],
    }
    // 档案写槽时会截到上限。上传列表里放不下的图界面会标「不会发」，不算超限；连线的图和视频、声音超了界面标不出来，严格校验的方式在截取前拒发。
    const card = sentReferenceSlots(meta, mode, edgeReferences)
    const custom = sendMode.archetype.family === 'custom-capability'
    if (custom || mode.validateParameters) {
      const inImageSlot = card.slots[mode.slots.findIndex((slot) => slot.kind === 'image_ref')] ?? []
      const overflow = card.unused.filter((url) => !card.parked.includes(url))
      const refs = {
        image: [...edgeReferences.referenceImages, ...inImageSlot, ...(custom ? overflow : [])],
        video: [...edgeReferences.referenceVideos, ...readStringArray(meta.referenceVideoUrls)],
        audio: [...edgeReferences.referenceAudios, ...readStringArray(meta.referenceAudioUrls)],
      }
      for (const { asset, slot } of declaredReferenceArrays(mode)) {
        if (slot.max === undefined) continue
        const count = uniqueStrings(refs[asset]).length
        assertReferenceCapacity(asset, slot.max, count, params => tagNomiError(
          'reference-limit-exceeded',
          narrateFailureText({ key: 'generationCommon.observability.error.referenceLimitExceeded.hint', params }),
          params,
        ))
      }
    }
    const archetypeInput = buildArchetypeInputParams(meta, mode, edgeReferences)
    if (references.referenceDurations) {
      const issue = referenceDurationIssue(mode, archetypeInput, references.referenceDurations)
      if (issue) {
        const params = { media: translateModelDisplayText(issue.label), seconds: issue.seconds }
        const message = {
          referenceTooShort: 'generationCommon.runner.referenceTooShort',
          referenceTooLong: 'generationCommon.runner.referenceTooLong',
          referenceTotalTooLong: 'generationCommon.runner.referenceTotalTooLong',
          referenceDurationConflict: 'generationCommon.runner.referenceDurationConflict',
        } as const
        throw new Error(i18n.t(message[issue.kind], params))
      }
    }
    // 标准参考面（camelCase firstFrameUrl/lastFrameUrl/referenceImages）**与档案投影并存**——
    // electron 侧的标准键（reference_images/chat_image_parts/image_url…）由它派生，通用中转模板
    // 只认标准键。旧实现档案分支把 firstFrameUrl/lastFrameUrl 丢掉、archetypeInput 独占参考通道 →
    // 中转上撞档案名的模型改图不带图/i2v 首帧到不了 wire（2026-07-24 群反馈根因）。
    // M2 互斥同样约束标准面：首/尾帧只在**当前模式声明了对应槽**时才带（活边优先、meta 兜底），
    // 否则「首帧模式残留尾帧」的 §2 坑2 会从标准键复活（kie 同名 token 渲进 body）。
    const declared = new Set((mode.slots || []).map((slot) => slot.kind))
    // 发出去哪些参考、什么顺序、@ 编几号，只问一个主人：卡上那份（sentReferenceSlots）。
    const urlIn = (kind: string) => {
      const slotIndex = mode.slots.findIndex((slot) => slot.kind === kind)
      return slotIndex >= 0 ? card.slots[slotIndex]![0] ?? '' : ''
    }
    const firstFrameUrl = declared.has('first_frame') ? urlIn('first_frame') : ''
    const lastFrameUrl = declared.has('last_frame') ? urlIn('last_frame') : ''
    const sourceVideoUrl = declared.has('source_video') ? urlIn('source_video') : ''
    const promptReferences = numberPromptReferences(orderedSentMediaReferenceUrls(meta, mode, edgeReferences)
      .map(({ kind, url }) => ({ kind, url })))
    const sent: Record<PromptReference['kind'], string[]> = { image: [], video: [], audio: [] }
    for (const { kind, url } of promptReferences) sent[kind].push(url)
    const within = (values: unknown, allowed: readonly string[]) => {
      const kept = uniqueStrings(readStringArray(values).filter((url) => allowed.includes(url)))
      return kept.length ? kept : undefined
    }
    // 请求组装先整包 `...meta`（别的参数照带），所以**通用参考键全集**（GENERIC_REFERENCE_KEYS，热修 #1279 的唯一键表）
    // 先一律置 undefined，再只填上面推导出的在用值——漏写的键默认是「不发」。这不是第二份「在用」判断：值全部来自
    // 同一个推导函数，键表只决定「哪些键算参考、要清」。显式参数参考槽（参数契约声明的键）是另一条通道，不在这里清。
    const declaredParameterKeys = new Set(Object.keys(parameterInputs))
    // 清掉旧请求字段和未选方式的输入。只有当前源视频槽的显式任务号能替代视频。
    const sourceTask = mode.attachmentLimits?.sourceTask
    const taskInput = attachmentTaskInput(mode)
    const taskId = taskInput ? meta[taskInput] : undefined
    const apiOnly = sourceTask
      ? [sourceTask.key, sourceTask.alias, ...sendMode.archetype.modes.map(attachmentTaskInput).filter(key => key !== undefined)]
      : []
    const cleared = Object.fromEntries([...GENERIC_REFERENCE_KEYS, ...apiOnly]
      .filter((key) => !declaredParameterKeys.has(key))
      .map((key) => [key, undefined]))
    // Retain measured playback time only for the final video inputs, outside the wire parameters.
    const videoSeconds = sent.video.flatMap(url => {
      const item = references.referenceDurations?.get(url)
      return item?.kind === 'video_ref' ? [[url, item.seconds] as const] : []
    })
    const derived = {
      ...cleared,
      ...(videoSeconds.length ? { referenceVideoSeconds: Object.fromEntries(videoSeconds) } : {}),
      ...(sourceTask && taskId != null && taskId !== '' ? { [sourceTask.key]: taskId } : {}),
      // 上传白名单由 buildCatalogTaskRequest 按清过的 extras 重算；meta 里若躺着旧的一份，不许它顶替。
      activeAssetUrls: undefined,
      referenceImages: sent.image.length ? sent.image : undefined,
      referenceImageUrls: custom && sent.image.length ? sent.image : within(meta.referenceImageUrls, sent.image),
      referenceVideoUrls: custom && sent.video.length ? sent.video : within(meta.referenceVideoUrls, sent.video),
      referenceAudioUrls: custom && sent.audio.length ? sent.audio : within(meta.referenceAudioUrls, sent.audio),
      firstFrameUrl: firstFrameUrl || undefined,
      lastFrameUrl: lastFrameUrl || undefined,
      sourceVideoUrl: sourceVideoUrl || undefined,
      archetypeInput,
      styleReferenceImages: within(styleReferenceImages, sent.image),
      characterReferenceImages: within(characterReferenceImages, sent.image),
      compositionReferenceImages: within(compositionReferenceImages, sent.image),
    }
    return { referenceExtras: withParameterInputs(derived), promptReferences }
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
  return { referenceExtras: withParameterInputs(derived), promptReferences: readStringArray(meta.referenceImageUrls) }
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
  if (!vendor || !modelKey || !archetype || !final) throw new Error(i18n.t('generationCommon.runner.sampleModelUnknown'))
  const source = sampleByTaskId(node, sampleFinal.draftTaskId)
  if (!source || source.vendorKey !== vendor || source.modelKey !== modelKey || source.archetype.id !== archetype.id
    || sampleSourceTaskId(node.meta) !== sampleFinal.draftTaskId || node.meta?.resolution !== sampleFinal.resolution) {
    throw new Error(i18n.t('generationCommon.sample.sourceMismatch'))
  }
  // 已选定要花钱的成片不能换档。
  if (!source.archetype.sampleOf.spec.finalResolutions.includes(sampleFinal.resolution)) {
    throw new Error(i18n.t('generationCommon.sample.unavailable'))
  }
  const selection = { archetype, modeId: final.id }
  const stored = { draft_task_id: sampleFinal.draftTaskId, resolution: sampleFinal.resolution }
  const params = requestParameters(selection, stored, 'submit')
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

function requestParameters(
  selection: ModeParamsSelection, stored: Record<string, unknown>, purpose: 'price' | 'submit', counts?: ReferenceCounts,
) {
  const effective = effectiveModeParams({ ...selection, stored }).params
  const { params, invalid, unavailable } = projectModeParameters(selection, effective, counts)
  if (unavailable) throw new Error(i18n.t('generationCommon.parameters.chooseBeforeSend'))
  // 自动时长不是负一秒。保留该信号给计价方核对，只有声明了自动档才允许按上限估价。
  if (purpose === 'price' && admitNumber(effective.duration) === -1) return { ...params, duration: -1 }
  if (purpose === 'submit' && invalid && stored[invalid.key] != null) {
    if (invalid.to === undefined) throw new Error(i18n.t('generationCommon.parameters.chooseBeforeSend'))
    throw new Error(i18n.t('generationCommon.parameters.adjustBeforeSend', { from: String(invalid.from), to: String(invalid.to) }))
  }
  return params
}

export function buildCatalogTaskRequest(node: GenerationCanvasNode, options: CatalogTaskActionOptions = {}) {
  return catalogRequest(node, options, 'submit')
}

/** 只为报价预演可选档位。提交入口始终重新读原值，旧项目未确认的建议不能进入创建。 */
export function projectCatalogPrice(node: GenerationCanvasNode, options: CatalogTaskActionOptions) {
  return catalogRequest(node, options, 'price')
}

function catalogTaskInputs(node: GenerationCanvasNode, options: CatalogTaskActionOptions, purpose: 'price' | 'submit') {
  if ((node.meta?.archetype as { modeId?: unknown } | undefined)?.modeId === SAMPLE_FINAL_MODE_ID) {
    throw new Error(i18n.t('generationCommon.sample.sourceMismatch'))
  }
  const vendor = selectedVendor(node)
  if (!vendor) throw new Error(i18n.t('generationCommon.runner.vendorRequired'))
  const modelKey = selectedModelKey(node)
  if (!modelKey) throw new Error(i18n.t('generationCommon.runner.modelRequired'))
  const rawReferences = options.references || {}
  const assets = referenceAssetsForRequest(node, rawReferences, options.referenceContext)
  const rawPrompt = asTrimmedString(node.prompt)
  // 需不需要提示词按模型派生（promptRequirement 单源）：处理类 ComfyUI 工作流（去背景/超分/补帧）
  // 本就没有提示词槽，此前这里无条件抛一句英文 'prompt is required' 把整类工作流堵死。
  const references = rawReferences
  if (!rawPrompt && promptRequiredForNode(node, vendor, references)) throw new Error(i18n.t('generationCommon.runner.promptRequired'))

  const kind = resolveTaskKind(node, references)
  const rawMeta = stripRequestUiMeta(parameterContractRequestMeta(node.meta || {}))
  // 这次按哪种方式发：画布路由解析参考时现算过一次（references.archetypeMode）；没经画布解析（只有这个节点）就按节点自己的输入现算。
  // 定下的方式随这次请求带走（archetype.modeId），参数只问方式参数 owner（effectiveModeParams）——节点上存的偏好和参数原样不动。
  const sendArchetype = resolveTaskArchetype(rawMeta)
  if ((sendArchetype?.sampleOf || sendArchetype?.sampleMode) && sampleSourceTaskId(rawMeta) !== undefined) {
    throw new Error(i18n.t('generationCommon.sample.sourceMismatch'))
  }
  const sendMode = sendArchetype
    ? { archetype: sendArchetype, mode: sendArchetypeMode(sendArchetype, node, references) }
    : null
  // 旧节点的「先放一边」按节点**记着的**方式判（readParkedReferences 读 archetype.modeId）。下面要把这次真发的方式写进
  // archetype.modeId，所以先把参考落成规范形（先放一边的记进列表），再换 modeId——否则旧首尾帧节点按全能参考发时，
  // 旧界面看不见的残留参考图被发出去、看得见的首帧反而不发（2026-11-12 方式现算后，参考行和请求两边对不上）。
  const normalized = sendMode ? normalizeReferenceListMeta(rawMeta, sendMode.mode) : null
  const savedListMeta = normalized && hasIndexedStoryboardFrames(rawMeta) && Array.isArray(rawMeta.referenceImageUrls)
    ? { ...normalized, referenceImageUrls: rawMeta.referenceImageUrls }
    : normalized ?? rawMeta
  const graph = options.referenceContext
  const selection = catalogReferenceSelection(assets, savedListMeta, rawReferences, {
    nodeId: node.id,
    name: (address: string) => referenceBarName(node, graph?.nodes ?? [node], graph?.edges ?? [], referencePictureRef(address)) ?? undefined,
  })
  // 约价是同步的：这里先开量，量到了约价自己重算；提交那条路在造请求前等它量完。
  selection.disputed.forEach(item => void measureDuration(item))
  const listMeta = selection.meta
  const modeSelection = sendMode
    ? { archetype: sendMode.archetype, variantId: currentArchetypeVariant(sendMode.archetype, listMeta)?.id, modeId: sendMode.mode.id }
    : null
  const counts = sendMode ? sentReferenceCounts(listMeta, sendMode.mode, selection.references) : {}
  const meta = modeSelection
    ? {
      ...requestParameters(modeSelection, listMeta, purpose, counts),
      archetype: { ...(rawMeta.archetype as object), id: modeSelection.archetype.id, modeId: modeSelection.modeId },
    }
    : listMeta
  const { referenceExtras, promptReferences } = buildReferenceExtras({ ...selection, meta }, sendMode)
  // Materialize only the projected inputs. Parked or replaced previews never reach this step.
  const parameterKeys = readParameterReferenceSlots(meta).map(slot => slot.key)
  const finalMeta = projectReferenceFields({ ...meta, ...referenceExtras }, parameterKeys, selection.resolve)
  const videoSeconds = finalMeta.referenceVideoSeconds
  if (videoSeconds && typeof videoSeconds === 'object') {
    finalMeta.referenceVideoSeconds = Object.fromEntries(
      Object.entries(videoSeconds).map(([key, seconds]) => [selection.resolve(key), seconds]),
    )
  }
  const exactParameterInputs = comfyParameterContract(meta)
    ? projectReferenceFields(parameterReferenceInputs(meta, selection.references), parameterKeys, selection.resolve)
    : {}
  const boundPrompt = mapReferenceMentions(rawPrompt, selection.bindMention)
  const prompt = projectPromptForSend(boundPrompt, promptReferences)
  // 站位构图参考：出关键帧时把 staging 灰模图当「构图蓝图」而非编辑底图——照站位/姿势/机位，
  // 写实重渲染且说明旧站位图头顶名字只是标注；无烧录标签时附带投影得到的人物左右顺序。只对图像生成加。
  const stagingPositions = references.stagingCharacterPositions?.filter(Boolean).join('；')
  const renderedPrompt =
    references.stagingComposition && (kind === 'text_to_image' || kind === 'image_edit')
      ? modelText`${prompt}\n\n（构图参考仅用于确定人物站位、各自姿势和镜头机位；请据此完全写实地重新渲染人物与场景——真实皮肤/衣物/光影，不要保留参考图里灰色人偶或 3D 渲染的外观。参考图里人物头顶如果有名字，那是标注，不要画进画面。${stagingPositions ? `人物位置：${stagingPositions}。` : ''}）`
      : prompt
  // Production QA targeted retries carry a short, machine-authored correction directive.
  // Keep it out of the node's durable prompt (the original remains inspectable) and append it
  // only to this submission so a retry fixes the flagged axis without rewriting the storyboard.
  const promptSuffix = asTrimmedString(options.promptSuffix)
  const finalPrompt = promptSuffix ? `${renderedPrompt}\n\n${promptSuffix}` : renderedPrompt
  // 请求里字段的先后不变（节点自己的在前、参考的跟在提交字段后面）：同一份内容换个顺序，请求指纹就变了。
  const ordered = (keys: object) => Object.fromEntries(Object.keys(keys).map(key => [key, finalMeta[key]]))
  return { vendor, modelKey, kind, meta: ordered(meta), referenceExtras: ordered(referenceExtras), sendMode, finalPrompt, exactParameterInputs }
}

function catalogRequest(
  node: GenerationCanvasNode, options: CatalogTaskActionOptions, purpose: 'price' | 'submit',
): { vendor: string; request: TaskRequestDto; outputCount?: number } {
  if (options.sampleFinal) return buildSampleFinalRequest(node, options.sampleFinal)
  if (options.regionEdit) {
    // 改一块 = 一次普通的改图请求 + 一张圈图。模型已经不收这张圈图（目录变了、换了家）就不发：发出去会变成没带圈的整张重画。
    const { regionEdit, ...rest } = options
    if (resolveTaskArchetype(parameterContractRequestMeta(node.meta || {}))?.regionEdit?.key !== regionEdit.paint.key) throw new Error(i18n.t('generationCommon.regionEdit.wholeOnly'))
    const built = catalogRequest(node, rest, purpose)
    return { ...built, request: withRegionPaint(built.request, regionEdit.paint) }
  }
  // 出高清方式只从「出高清」那一下进来（带样片号、过第二次确认）；节点上万一留着这个方式，普通发送一律不发。
  const { vendor, modelKey, kind, meta, referenceExtras, sendMode, finalPrompt, exactParameterInputs } = catalogTaskInputs(node, options, purpose)
  const width = asFiniteNumber(meta.width)
  const height = asFiniteNumber(meta.height)
  const steps = asFiniteNumber(meta.steps)
  const cfgScale = asFiniteNumber(meta.cfgScale)
  const seed = asFiniteNumber(meta.seed)
  const productionMeta = productionMetaOf(node)
  const extras: Record<string, unknown> = {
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
  // APIMart GPT 改图省略比例可能回方图。只改本次自动档，首张实发图尺寸未知就仍省略。
  if (kind === 'image_edit' && builtinVendorKeyOfKey(vendor) === 'apimart' && sendMode?.archetype.family === 'gpt-image') {
    const params = sendMode.mode.params
    const key = aspectRatioControlKey(params)
    const control = params.find(param => param.key === key)
    const first = readStringArray(referenceExtras.referenceImages)[0]
    if (first && control && isAutoOptionValue(extras[control.key] ?? control.defaultValue)) {
      const source = options.referenceContext?.nodes?.find(n => n.result?.type === 'image' && resultUrl(n.result) === first)?.meta
      const ratio = parseAspectRatioValue(imageDimensionRatio(source?.imageWidth, source?.imageHeight))
      let best = Infinity
      for (const { value } of control.options) {
        const candidate = parseAspectRatioValue(value)
        if (!ratio || !candidate) continue
        const distance = Math.abs(Math.log(candidate / ratio)) // 横竖互换时裁切损失相同
        if (distance < best) {
          best = distance
          extras[control.key] = value
        }
      }
    }
  }
  delete extras.storyboardFrameOrder
  const activeAssetUrls = Array.from(collectLocalAssetUrls(extras))

  // The confirmation counts only output controls declared by the resolved image mode,
  // plus batch upscale / unmapped custom models via the shared canonical request counter.
  const outputCountControl = sendMode?.archetype.kind === 'image'
    ? sendMode.mode.params.find(param => (OUTPUT_COUNT_KEYS as readonly string[]).includes(param.key))
    : undefined
  const builtRequest: TaskRequestDto = {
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
  }
  const outputCount = taskRequestOutputCount(builtRequest, {
    ...(outputCountControl ? { declaredControlKey: outputCountControl.key } : {}),
    ...(sendMode ? { modeId: sendMode.mode.id } : {}),
  })
  return {
    vendor,
    ...(outputCount > 1 ? { outputCount } : {}),
    request: builtRequest,
  }
}

/** 主进程在供应商收下之前停住了这一笔（不是供应商自己回的「取消」）：按从没发出去收尾。 */
function unlessStoppedInQueue(result: TaskResultDto): TaskResultDto {
  if (result.stoppedInQueue) throw new LocalTaskCancelledError(false, true)
  return result
}

/**
 * 单镜 Run 路的「交」：与 runWorkbenchTaskByVendor 同形，主进程按这一次运行记录号建 / 认这个 Run。
 * 单节点 ↑：这一下点击就是同意，把请求交过去。批量卡上点过头的：请求早就封在主进程，这里只交占位里该填的产物，交不了第二份请求。
 * 批量卡上的这一镜在轮到它之前被去掉 / 整批 × 了（主进程回 `canvas_generation_withdrawn`）：没交、没花钱，按取消收尾。
 */
function canvasRunSubmitter(
  nodeId: string,
  canvasRun: NonNullable<CatalogTaskActionOptions['canvasRun']>,
): NonNullable<CatalogTaskRunOptions['runTask']> {
  return async (vendor, request, projectId) => {
    if (!projectId) throw new Error('canvas generation requires a project')
    const { approved, quoteId, resendDecisionId, ...run } = canvasRun
    const shot = { projectId, nodeId, ...run, vendor, request }
    try {
      if (!approved) return unlessStoppedInQueue(await submitCanvasShotRun({ ...shot, ...(quoteId ? { quoteId } : {}), ...(resendDecisionId ? { resendDecisionId } : {}) }))
      const fill = matchApprovedRequest(approved, request)
      if (!fill) throw new Error('generation_input_changed')
      return unlessStoppedInQueue(await submitCanvasShotRun({ ...shot, fill }))
    } catch (error) {
      if (String(error instanceof Error ? error.message : error).includes('canvas_generation_withdrawn')) throw new LocalTaskCancelledError(false, true)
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
    return { vendor: asTrimmedString(payload.vendor), result: unlessStoppedInQueue(result) }
  }
}

/**
 * 这一次要发的那一份请求，从节点到请求只走这里：对照目录定下发给谁 → 按定下的模型读参考 → 视频接力抽尾帧 → 造请求。
 * 批量卡点头时（`approveCanvasRequests`）和轮到这一镜时造的是同一份，差的只有还没出的那几处占位。
 */
export async function prepareCatalogTaskRequest(
  node: GenerationCanvasNode,
  options: CatalogTaskRunOptions,
  within: <T>(step: Promise<T>) => Promise<T> = (step) => step,
): Promise<{ executableNode: GenerationCanvasNode; vendor: string; request: TaskRequestDto }> {
  const executableNode = await within(resolveExecutableNodeFromCatalog(node, options))
  const currentOptions = options.referenceContext
    ? { ...options, references: resolveGenerationReferences(executableNode, options.referenceContext) }
    : options
  // Resolve video relay only after the final catalog projection; no later graph refresh may replace the extracted frame.
  const references = currentOptions.references
  if (getGenerationNodeExecutionKind(executableNode.kind) === 'video' && references?.relayFromVideoUrl) {
    const videoUrl = references.relayFromVideoUrl
    await within(applyRelayFirstFrame(references, options.projectTarget.projectId, options.lookOnly))
    for (const slot of readParameterReferenceSlots(executableNode.meta)) {
      // Generic image parameters can inherit explicit first_frame edges; video parameters keep the original clip.
      if (slot.mediaKind !== 'video' && references.parameterReferenceUrls?.[slot.key] === videoUrl) {
        references.parameterReferenceUrls[slot.key] = references.firstFrameUrl || null
        const ids = { ...references.parameterReferenceAssetIds }
        if (references.firstFrameAssetId) ids[slot.key] = references.firstFrameAssetId
        else delete ids[slot.key]
        references.parameterReferenceAssetIds = ids
      }
    }
  }
  // 时长记录对不上的那几段先量一遍，下面造请求读量到的数。
  if (references) {
    const assets = referenceAssetsForRequest(executableNode, references, options.referenceContext)
    await within(Promise.all(catalogReferenceSelection(assets, executableNode.meta ?? {}, references).disputed.map(measureDuration)))
  }
  const { vendor, request } = buildCatalogTaskRequest(executableNode, currentOptions)
  return { executableNode, vendor, request }
}

export function runCatalogGenerationTask(
  node: GenerationCanvasNode,
  options: CatalogTaskRunOptions,
): Promise<GenerationNodeResults> {
  // 这次运行的阶段时钟：每一次报进度都经过它（含主进程「开始落地」的广播），
  // 每一个等主进程的 await 都照它设时限（generationPhaseDeadline）。
  const clock = createPhaseClock()
  const onProgress: NonNullable<CatalogTaskRunOptions['onProgress']> = (progress) => {
    // 运行器的心跳换格并重新起算；上游报的数是「还在动」的证据，同一格里重新起算。
    // A queued Run with a polling handle may be accepted while IPC is pending.
    if (progress.heartbeat) clock.report(progress.heartbeat.phase === 'queued' && progress.taskId ? 'waiting' : progress.heartbeat.phase)
    else if (progress.report) clock.heartbeat()
    // 开始落地（结果在往项目里存）就停不了了：运行器在这一报里收回自己声明的停的路，停止钮跟着消失。
    // 三处报「正在保存」（文本流收尾、轮询收尾、主进程开始落地的广播）都经过这里，不会有一处漏收。
    options.onProgress?.(progress.heartbeat?.phase === 'finalizing' ? { ...progress, cancel: null } : progress)
  }
  return withAssetLocalizationFeedback({
    projectId: options.projectTarget.projectId, nodeId: node.id,
    subscribe: getDesktopBridge()?.assets?.onLocalizationStarted,
    report: () => onProgress({ heartbeat: { phase: 'finalizing', message: narrateProgress('finalizing') } }),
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
  const report = (phase: RunLifecyclePhase, identity: { taskId?: string; cancel?: TaskCancelRoute } = {}, ctx?: ProgressNarrationContext) =>
    options.onProgress?.({ ...identity, heartbeat: { phase, message: narrateProgress(phase, ctx) } })
  report('resolving')
  const { executableNode, vendor, request } = await prepareCatalogTaskRequest(node, options, (step) => awaitWithinPhase(step, guard))

  // 文本任务 → 走流式通道:逐 token 回调 onTextDelta(调用方要显示才给),
  // 终态直接返回(文本无轮询,流 resolve 即 succeeded),不走下面的 runTask + 轮询。runTask 覆盖项
  // (测试注入)优先,保持单测可控。
  if (TEXT_STREAM_KINDS.has(request.kind) && !options.runTask) {
    const runTextStream = options.runTextStream || runWorkbenchTextTaskStream
    const onTextDelta = options.onTextDelta
    // 文本流能真停。停的路由运行控制器从排队那一刻起声明（generationRunController），这里只把它接上：
    // 发出去之前已经叫停 → 不发；发出去以后叫停 → abort → 主进程 cancelTextStream（不只是渲染层不等了）。
    report('requesting')
    // 流式文本每来一段就是一次进展：计时重新起算——长文本流得久是正常的，一段都不来才是卡住。
    const abort = new AbortController()
    const stopListening = onTaskCancelRequested(node.id, () => abort.abort())
    let streamed: TaskResultDto
    try {
      if (abort.signal.aborted) throw new LocalTaskCancelledError()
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
    report('finalizing', { taskId: streamed.id })
    return normalizeCatalogTaskResults(streamed, executableNode, options.onMediaDimensions)
  }

  const scopeSnapshot = options.canvasRun?.scopeSnapshot
    ?? semanticCanvasNodeSnapshotFromGraph(options.referenceContext, executableNode.id)
    ?? undefined
  const runTask = options.runTask || (options.canvasRun
    ? canvasRunSubmitter(executableNode.id, { ...options.canvasRun, scopeSnapshot })
    : runWorkbenchTaskByVendor)
  report('requesting')
  // ComfyUI 新协议允许客户端预生成 prompt UUID。先登记 WS、再 POST /prompt，极快任务的首事件也有归属；
  // 旧服若忽略该 UUID 并返回另一个 id，下方会切换 watcher，history 轮询始终照常兜底。
  // 点过头的那一份里已经写着这个号（`approveCanvasRequests`），照它登记。
  const requestedComfyPromptId = isComfyuiVendorKey(vendor)
    ? asTrimmedString(options.canvasRun?.approved?.requests[0].extras?.comfyPromptId) || crypto.randomUUID() : ''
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
  // 旧 ComfyUI 可能不接受客户端 prompt id：按服务端真实回执切 watcher。
  const comfyWatching = isComfyuiVendorKey(vendor) && Boolean(initialResult.id)
  // 这次运行能怎么停，拿到回执这一刻由干活的一方定下：ComfyUI 按 prompt 打断；本机任务按主进程发的任务号取消。
  // 别的供应商没有能停下上游的路（停了钱照花、上游照跑），不声明，停止钮就不出现。
  const cancel: TaskCancelRoute | undefined = comfyWatching ? { via: 'comfyui-interrupt', promptId: initialResult.id }
    : isLocalTaskJobId(initialResult.id) ? { via: 'local-job', jobId: initialResult.id } : undefined
  report('waiting', { taskId: initialResult.id, ...(cancel ? { cancel } : {}) })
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
    finalResult = await waitForCatalogTaskResult(vendor, request, initialResult, options, guard, receipt,
      options.canvasRun ? canvasRunFetcher(options.canvasRun.runRecordId) : undefined)
  } finally {
    if (watchedPromptId) unwatchComfyuiProgress(watchedPromptId)
  }
  report('finalizing', { taskId: initialResult.id })
  // 规范化 → 按运行提交时固定的项目落地（切项目后结果仍落原项目）→ 图层分离收成一张白板：与找回那条路同一个函数。
  return awaitWithinPhase(landTaskResults(finalResult, executableNode, options.projectTarget, options.onMediaDimensions), guard)
}
