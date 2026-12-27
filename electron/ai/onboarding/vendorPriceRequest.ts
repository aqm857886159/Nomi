import type { CatalogState, HttpOperation, Model, Vendor } from '../../catalog/types'
import type { TaskRequest } from '../../taskTypes'
import { billingKindForTaskKind, selectExecutableModel, selectTaskMapping } from '../../catalog/types'
import { modelReferenceSelection } from '../../catalog/modelCatalogListing'
import { applyHeadlessParamDefaults, variantFromRequestExtras } from '../../catalog/taskParams'
import { buildProfileHttpRequest } from '../../catalog/profileHttpRequest'
import { parsePriceSnapshot, snapshotModelId, type SnapshotRequestShape, type VendorPriceSnapshot } from '../../catalog/priceSnapshotShape'
import priceSnapshotJson from '../../catalog/priceSnapshot.json'
import { applyRequestTransformSync } from '../../tasks/requestTransforms'
import { isJsonRecord } from '../../jsonUtils'
import type { PriceUnknownReason, VendorPriceQuery, VendorPriceRequest } from '../../shared/contracts/vendorPricePreview'
import { projectChannelFacts, resolveModelArchetype } from '../../shared/modelArchetypes'
import { SEED_AUDIO_15_MODEL, seedAudioBillingTier, seedAudioReserveSeconds } from '../../shared/audioCapabilities/seedAudio15WireFacts'
import { sampleBillingRequest } from '../../shared/videoCapabilities/sampleMode'
import { FLUX_3_VIDEO_ARCHETYPE, MUSE_VIDEO_EXT_ARCHETYPE } from '../../shared/videoCapabilities/museFluxVideo'
import { SEEDREAM_55_4K_SIZES, SEEDREAM_55_MODEL } from '../../shared/imageCapabilities/seedream55WireFacts'
import { FLUX_3_VIDEO_SAMPLE_ARCHETYPE } from '../../shared/videoCapabilities/flux3VideoSample'
import { autoTierCeiling } from '../../shared/videoCapabilities/paramConstraints'
import { modelKindForTaskKind } from '../../shared/capabilityModeManifest'
import { builtinVendorKeyOfKey } from '../../shared/builtinVendorIdentity'

const defaultSnapshotFile = parsePriceSnapshot(priceSnapshotJson)
const seedream55Exact4K = new Set(SEEDREAM_55_4K_SIZES.values())
const isOmni12 = (modelId: string) => modelId === 'gemini-omni-1.2-flash' || modelId === 'gemini-omni-1.2-flash-ext'

function resolveSnapshot(vendorKey: string, snapshot?: VendorPriceSnapshot | null): VendorPriceSnapshot | null {
  if (snapshot !== undefined) return snapshot
  return defaultSnapshotFile.vendors[builtinVendorKeyOfKey(vendorKey)] ?? null
}

/**
 * 请求体里会进约价查询的键：它们的值改变价格，由下面 priceQueryFromFinalRequest 逐个读出来。
 * 首尾帧、角色图和普通参考图统一计张，`content` 还可能包含音视频；
 * `layer_decomposition` / `layer_decomposition_options` 读成图层分离的开关与层数上限。
 */
export const PRICE_QUERY_KEYS: ReadonlySet<string> = new Set([
  'model', 'n', 'count', 'quality', 'resolution', 'duration', 'size', 'audio', 'generate_audio',
  'image_urls', 'images', 'content', 'first_frame_image', 'last_frame_image', 'image_with_roles',
  'layer_decomposition', 'layer_decomposition_options',
])
/** 任何模型上都不改价、约价时直接忽略的键（内容本身、随机种子、水印、比例）。 */
export const PRICE_IGNORED_KEYS: ReadonlySet<string> = new Set(['prompt', 'negative_prompt', 'aspect_ratio', 'seed', 'watermark'])
/**
 * 只在核过该模型官方计费段之后才忽略的键：计费公式没列它、或明说不计费。
 * 按发给供应商的线上模型名登记（规范化之后的 body.model），不按目录里的 modelKey。
 * 别的模型带同名键时仍按该键的常规分类处理。
 */
export const PRICE_IGNORED_KEYS_BY_WIRE_MODEL: Readonly<Record<string, ReadonlySet<string>>> = {
  // wan3.0-video/generation.md: "Billing remains based on duration and resolution."
  'wan3.0-video': new Set(['generation_type']),
  // wan3.0-video/generation.md: "Both models accept exactly the same request parameters."
  'wan3.0-video-prime': new Set(['generation_type']),
  // magi-2/generation.md: "All three generation modes use the same per-second rate."
  'magi-2': new Set(['omni_reference_task_type']),
  // Omni 1.2 Ext 的系统指令不改变清晰度和计费秒数。
  'gemini-omni-1.2-flash-ext': new Set(['system_prompt']),
  // HappyWan：model_parameters（generate_audio / seed / output_format）不改 credits 单价。
  'happywan': new Set(['model_parameters']),
  // Seedance 2.5：seconds × resolution tier；nsfw_check 审核接口不计费；output_format / return_last_frame 不在计费因素里。
  'seedance-2.5': new Set(['output_format', 'return_last_frame', 'nsfw_check']),
  // Seedance 2.6：2026-12-20 核官方文档 /en/api-reference/videos/seedance-2-6/generation.md Billing ——
  // 「reserves an amount using the per-second rate for the resolution; requests with reference videos use the input tier」，成功后按
  // completion_tokens（输出）结算：计费因素只有清晰度、秒数、参考视频（首尾帧由快照 imageRefKeepsTier 控制）。
  // nsfw_check 只写了 false 不产生审核费，不登记（false 已单独放行）；web_search 由价目行 unquotableFlags 管（开了不报价）。
  'seedance-2-6': new Set(['output_format', 'return_last_frame', 'omni_reference_task_type']),
  // 2026-12-19 核对官方 URL：electron/shared/modelArchetypes/seedream5Pro.ts:47
  // /en/api-reference/images/seedream-5-0-pro/generation.md — jpeg / png 不改档价，仅关闭审核时明确无审核费。
  'seedream-5-0-pro': new Set(['output_format']),
  // 2026-12-20 核 /images/seedream-5-5/generation.md，输出像素档和输入张数计价。
  'seedream-5-5': new Set(['output_format']),
  // /images/flux-3-image{,-klein}/generation.md 的 Resolution and billing：只按 resolution 逐张计费。
  'flux-3-image': new Set(['grounding']),
  'flux-3-image-klein': new Set(['steps', 'output_format']),
  // /images/gemini-nano-banana-3/generation.md：Ext 按分辨率逐张计费，搜索开关单独查价。
  'gemini-nano-banana-3-ext': new Set(['output_format', 'thinking_level']),
  // 计费说明：complexity 无单独费用；output_format (png/jpeg/webp 静态图) 与 moderation (low/auto) 不在 size_quality_token_formula 计费因子里。
  'gpt-image-2.6-flare': new Set(['complexity', 'output_format', 'moderation']),
  'gpt-image-2.6-sunburst': new Set(['complexity', 'output_format', 'moderation']),
}
/** 尚未核清计费方式的键。禁止常规报价，能确认基础输出档的请求只供粗估。 */
export const PRICE_UNQUOTABLE_KEYS: Readonly<Record<string, string>> = {
  generation_type: '除已核官方计费说明的模型外，未明写是否影响计费（仅作粗估）',
  task: '子任务类型（如 upscale），未单独核清计费差异前仅作粗估',
  omni_reference_task_type: '改变计费秒数或触发输入档（edit / extend / reference），除已明写同价模型外仅作粗估',
  audio_setting: '声音来源选项，文档未明写是否改价（origin 需带参考视频），仅作粗估',
  output_format: '除已核计费页的模型外未核过各模型输出格式是否改价',
  nsfw_check: '计费文档说不清开启后审核费：只有 false 不调用审核接口（priceQueryFromFinalRequest 里单独放行）；已核模型已按模型登记',
  enable_gif: 'Veo 3.1 GIF 输出开关（与 1080p/4k 互斥）：只有 false 为官方默认输出（priceQueryFromFinalRequest 里单独放行）',
  return_last_frame: '除已核模型外未核过计费页',
  mode: 'std / pro 档位仅用于匹配公开参考价',
  grounding: '联网检索开关，计费页未核过',
  steps: '采样步数，计费页未核过',
  document_urls: '文档会占用附件额度，尚未核定其费用',
  extend_from_task_id: '历史视频的计费规则未核定，仅已核过的型号可以按来源视频询价',
  source_task_id: '来源任务未说明时长。再生成变换有独立计价行时只用它定位来源',
  background: '图片只有 auto 才不改价（priceQueryFromFinalRequest 里单独放行），其余值会改价',
  draft: '普通样片投影到父行，FLUX 3 Video 用独立样片单价，其他带 draft 的请求体不报价',
  draft_from_task_id: '转正片单独全价收费，请求体不含原片时长和是否续拍，不按默认时长报价',
  safety_tolerance: 'FLUX 3 Video 默认档之外未列出单独费率，仅按基础档粗估',
  draft_task_id: '样片转成片：按 token 单价结算（priceQueryFromFinalRequest 单独认这个键，给 token 原因），不进约价查询',
  thinking_level: '推理思考档位影响 reasoning tokens 用量，按实际 token 结算',
  media_resolution: '参考图细节档位决定每张输入图 token 数',
  google_search: '联网检索按次单独计费',
  google_image_search: '搜图按次单独计费',
  image_search: 'Ext 搜图开关同时启用搜图与联网检索，按次单独计费',
  enhance_prompt: '提示词增强路由至其他通道，当前公开价目未列出单独定价',
  moderation: '内容审核严格度（除已核无单独费用模型外其余模型未核过计费页）',
  complexity: '规划复杂度（除已核无单独费用模型外其余模型未核过计费页）',
  mask_url: '局部重绘蒙版输入计入图像输入 token 且按像素面积结算',
  markup_url: '涂抹标注叠加层可能额外产生文本 token 消耗',
}

/** 视频参考键：触发 hasVideoInput 与 hasVideoReference。 */
const PRICE_VIDEO_INPUT_KEYS: ReadonlySet<string> = new Set([
  'video_url', 'video_urls', 'reference_video', 'reference_video_urls',
])
/** 音频参考键：只设 hasVideoInput（非图片媒体标记），不触发视频参考专属的 v2v / refvideo 档位。 */
const PRICE_AUDIO_INPUT_KEYS: ReadonlySet<string> = new Set([
  'audio_url', 'audio_urls', 'reference_audio', 'reference_audio_url', 'reference_audio_urls',
])
/** 视频和音频参考只设置 hasVideoInput，不计入图片张数。 */
const PRICE_MEDIA_INPUT_KEYS: ReadonlySet<string> = new Set([
  ...PRICE_VIDEO_INPUT_KEYS,
  ...PRICE_AUDIO_INPUT_KEYS,
])
const hasMediaValue = (value: unknown): boolean => Array.isArray(value) ? value.length > 0 : value !== undefined && value !== null && value !== ''

const CONTENT_IMAGE_TYPES = new Set(['image_url', 'input_image', 'image'])
const CONTENT_VIDEO_TYPES = new Set(['video_url', 'input_video', 'video'])
const CONTENT_MEDIA_TYPES = new Set([...CONTENT_VIDEO_TYPES, 'audio_url', 'input_audio', 'audio'])

/** 约价怎么对待一个请求体的键。unclassified = 没人登记过，目录新加了键会落到这里。 */
export type PriceKeyClass = 'query' | 'ignored' | 'unquotable' | 'unclassified'
export function classifyPriceKey(wireModel: string, key: string, snapshot?: VendorPriceSnapshot | null): PriceKeyClass {
  if (PRICE_QUERY_KEYS.has(key) || PRICE_MEDIA_INPUT_KEYS.has(key)) return 'query'
  // 2026-12-25 核 /en/api-reference/videos/happywan/generation.md：dynamic_range 仅 happywan-prime 支持。
  if (wireModel === 'happywan-prime' && key === 'dynamic_range') return 'query'
  if (key === 'extend_from_task_id' && isOmni12(wireModel)) return 'query'
  if (wireModel === FLUX_3_VIDEO_ARCHETYPE.id && (key === 'mode' || key === 'draft')) return 'query'
  if (PRICE_IGNORED_KEYS.has(key)
      || PRICE_IGNORED_KEYS_BY_WIRE_MODEL[wireModel]?.has(key)
      || snapshot?.requestShape?.ignoredKeys?.includes(key)) return 'ignored'
  const row = snapshot?.models[snapshotModelId(snapshot, wireModel)]
  if (row?.billing === 'per-unit' && (key in (row.flagSurcharges ?? {}) || row.unquotableFlags?.includes(key))) {
    return 'query'
  }
  return key in PRICE_UNQUOTABLE_KEYS ? 'unquotable' : 'unclassified'
}

/**
 * 2026-12-25 核 /en/api-reference/videos/happywan/generation.md：
 * dynamic_range 仅 happywan-prime 支持（sdr / hdr），且 hdr 须显式配 resolution="4K"（不得回落到 mode）。
 * 在模板省略、选项裁剪或粗估兜底之前校验原始请求（含 archetypeInput）。
 */
export function validateDynamicRangeRequest(
  modelId: string,
  params: Readonly<Record<string, unknown>> | undefined,
): PriceUnknownReason | null {
  if (!params) return null
  const nested = isJsonRecord(params.archetypeInput) ? params.archetypeInput : undefined
  const rawDynamicRange = params.dynamic_range !== undefined ? params.dynamic_range : nested?.dynamic_range
  if (rawDynamicRange === undefined) return null
  if (modelId !== 'happywan-prime' || typeof rawDynamicRange !== 'string') return 'not-listed'
  const normalizedRange = rawDynamicRange.trim().toLowerCase()
  if (normalizedRange !== 'sdr' && normalizedRange !== 'hdr') return 'not-listed'
  if (normalizedRange === 'hdr') {
    const rawResolution = params.resolution !== undefined ? params.resolution : nested?.resolution
    if (typeof rawResolution !== 'string' || rawResolution.trim().toLowerCase() !== '4k') return 'not-listed'
  }
  return null
}

/** 图层分离请求读出的层数上限（含底图）：开关真为 true、选项里有正整数上限才算；否则 null（不是图层分离或读不清 → 不报价）。 */
function layerSplitMaxImages(body: Record<string, unknown>): number | null | undefined {
  if (body.layer_decomposition === undefined) return undefined
  const options = body.layer_decomposition_options
  const max = isJsonRecord(options) ? Number(options.max_images) : NaN
  return body.layer_decomposition === true && Number.isSafeInteger(max) && max >= 1 ? max : null
}

/** 询价的结局：能问价目的请求；或这次请求的形状本身就让价算不出（带着原因，不是沉默）。 */
export type PriceQueryOutcome = { query: VendorPriceQuery } | { reason: PriceUnknownReason }

/**
 * 一次约价请求「选中的那份参数」：目录行、映射找好，默认值补完（只补这一次）。
 * 价目主人两步走、同一个来源：用户目录价按 `request.extras` 算（键就是创作者选参数时的那些名字，和封印的合同参数同一套）；
 * 要问官方价目时再把**同一个** `request` 渲染成发给供应商的报文（报文键各家写法不同，只给官方价目读）。
 */
export type PriceSelection = {
  vendorKey: string
  builtinVendor: string
  kind: NonNullable<ReturnType<typeof modelKindForTaskKind>>
  vendor: Vendor
  model: Model
  operation: HttpOperation
  /**
   * `filled: true`：默认值补完，`request.extras` 就是渲染报文时 `buildProfileHttpRequest` 吃进去的那一个对象（发送口补的同一份）。
   * `filled: false`：草稿还凑不成一次能发的请求（缺必需输入等，补默认值那一步拒了）——真发也发不出去，没有「发送口那一份」；
   * `request` 原样是创作者已选的参数，只够按用户目录价「按已选参数估」，官方价目问不了（`auto-param`）。
   */
  request: TaskRequest
  filled: boolean
}

/** 发出去那一刻的最终请求体（模板渲染之后）与它属于的目录行——官方价目报价的唯一输入。 */
export type FinalPriceRequest = {
  vendorKey: string
  builtinVendor: string
  kind: 'image' | 'video' | 'audio'
  model: Model
  /** 计价身份通常为线上型号。再生成的报文沿用父型号，计价仍认操作自己的行。 */
  modelId: string
  request: TaskRequest
  /** 渲染好、并经 `requestShape.allowedTransforms` 允许的变换规范化后的请求体。 */
  body: Record<string, unknown>
  roughOnlyTransform?: true
}

const SEED_AUDIO_QUOTE_KEYS = new Set([
  'model', 'task_type', 'prompt', 'output_format', 'watermark', 'audio_urls', 'image_urls', 'video_urls', 'audio_config', 'include', 'dubbing_config',
])

/** 生成档用产品页六分钟上限做预扣。分离和配音没有公布时长上限，不编一个时长，答「价目里没有这组选项」。 */
function seedAudioPriceOutcome(vendorKey: string, body: Record<string, unknown>): PriceQueryOutcome {
  if (body.model !== SEED_AUDIO_15_MODEL || !Object.keys(body).every(key => SEED_AUDIO_QUOTE_KEYS.has(key))) return { reason: 'not-listed' }
  const audioTier = seedAudioBillingTier(body)
  const durationSec = seedAudioReserveSeconds(audioTier)
  if (!audioTier || durationSec == null) return { reason: 'not-listed' }
  return {
    query: {
      vendorKey, modelId: SEED_AUDIO_15_MODEL, kind: 'audio', count: 1, referenceCount: 0,
      audioTier, durationSec, hasVideoInput: Array.isArray(body.video_urls) && body.video_urls.length > 0,
    },
  }
}

/**
 * 价目主人第 ① 步「查身份」：这次请求是哪一行目录——和执行时挑模型是同一个函数（`selectExecutableModel`：
 * 同一家、启用、类别对得上，精确模型号优先、再认别名），所以报的价和真发的永远是同一行。只认身份，不看映射——
 * 用户在目录里填的价只认这一行，和这次请求能不能被目录模板渲染（自定义调用、没有映射、文本 / 读图类别）无关。
 */
export function priceModelOf(payload: VendorPriceRequest, catalog: CatalogState): Model | null {
  const vendorKey = payload?.vendorKey
  const request = payload?.request
  const modelKey = request?.extras?.modelKey
  if (typeof vendorKey !== 'string' || typeof modelKey !== 'string' || typeof request?.kind !== 'string') return null
  return selectExecutableModel(catalog.models, vendorKey, modelKey, billingKindForTaskKind(request.kind)) ?? null
}

/**
 * 价目主人第 ② 步「定参数」的映射那一半：在 ① 查到的那一行上找映射，补完默认值，得到选中的那份参数（`PriceSelection`）。
 * 不是目录能渲染的请求（没这家 / 自定义调用 / 多步流程 / 非媒体类别 / 没映射）→ null；补默认值被拒 → `filled: false`。
 */
export function selectPriceRequest(
  payload: VendorPriceRequest,
  catalog: CatalogState,
  selectedModel: Model | null = priceModelOf(payload, catalog),
): PriceSelection | null {
  const vendorKey = payload?.vendorKey
  const original = payload?.request
  if (typeof vendorKey !== 'string' || !original || !selectedModel || selectedModel.customCall) return null
  const kind = modelKindForTaskKind(original.kind)
  if (!kind || selectedModel.kind !== kind) return null
  const vendor = catalog.vendors.find(row => row.key === vendorKey && row.enabled)
  if (!vendor) return null
  // 只投影计费请求，点头和发送仍认原目录行。选映射和补默认值都要用同一份计费身份。
  // FLUX 样片有独立费率。用子行渲染保留 draft 或 draft_from_task_id，再由原变换归一到父行。
  const fluxSample = builtinVendorKeyOfKey(vendorKey) === 'apimart' && selectedModel.modelKey === FLUX_3_VIDEO_SAMPLE_ARCHETYPE.id
  const sample = kind === 'video' && !fluxSample ? sampleBillingRequest(original, resolveModelArchetype(selectedModel, {
    variant: every => variantFromRequestExtras(every, original.extras, selectedModel.modelKey),
  })) : null
  const request = sample ?? original
  const model = sample ? priceModelOf({ vendorKey, request }, catalog) : selectedModel
  if (!model || model.customCall || !isJsonRecord(request.extras)) return null
  const selection = request.extras.archetype
  const mode = isJsonRecord(selection) ? selection.modeId : request.extras.modeId
  const modeId = typeof mode === 'string' ? mode : undefined
  const mapping = selectTaskMapping(catalog.mappings, vendorKey, request.kind, model.modelKey, modeId)
  if (!mapping?.create || mapping.create.process) return null
  const found = { vendorKey, builtinVendor: builtinVendorKeyOfKey(vendorKey), kind, vendor, model, operation: mapping.create }
  try {
    const extras = applyHeadlessParamDefaults(request.extras, modelReferenceSelection(vendorKey, model, request.kind, modeId), mapping.create.defaultParams, mapping.create.body)
    return { ...found, request: { ...request, extras }, filled: true }
  } catch {
    // 草稿没填全（缺必需输入等）：这次的选项还凑不成一次能发的请求，只留创作者已选的参数。
    return { ...found, request, filled: false }
  }
}

/**
 * 选中的参数按真发同一条路径渲染一次（只跑模板，apiKey 为空、渲染出的报文不发送）；没填全、地址不合法或模板渲染不出 → null。
 * 约价里只有这一处调 `buildProfileHttpRequest`（生成入口登记表 `scripts/generation-entrances-ledger.json` 记的就是这一处）。
 */
function renderSelection(selection: PriceSelection): ReturnType<typeof buildProfileHttpRequest> | null {
  if (!selection.filled || !URL.canParse(selection.vendor.baseUrlHint || '')) return null
  try {
    return buildProfileHttpRequest({ vendor: selection.vendor, model: selection.model, operation: selection.operation, apiKey: '', request: selection.request })
  } catch {
    return null
  }
}

/** A catalog image rate prices each output requested by the rendered image mapping. */
export function catalogPriceSelection(selection: PriceSelection) {
  const rendered = renderSelection(selection)
  const count = selection.kind === 'image' && isJsonRecord(rendered?.body)
    ? priceOutputCount(rendered.body) : 1
  return { partial: rendered === null, count }
}

/**
 * 把选中的参数渲染成发给供应商的最终请求体（和真发同一条渲染路径 `buildProfileHttpRequest`，不另拼一份、不再补默认值），
 * 并按入仓快照对请求形状的要求核对：允许的变换、声明的端点、同源 POST、`body.model` 是线上型号名。
 * 过不了（非声明端点 / 非允许变换 / 非受支持的媒体类别）→ null：官方价目套不上；模板渲染不出来 → `auto-param`。
 */
export function renderSelectionForSnapshot(
  selection: PriceSelection,
  snapshot: VendorPriceSnapshot,
): FinalPriceRequest | { reason: PriceUnknownReason } | null {
  const { vendorKey, builtinVendor, kind, vendor, model, operation, request } = selection
  if (kind !== 'image' && kind !== 'video' && kind !== 'audio') return null
  if (kind === 'audio' && !snapshot.requestShape?.endpoints?.audio) return null
  if (!selection.filled) return { reason: 'auto-param' }
  const shape: SnapshotRequestShape = snapshot.requestShape ?? {}
  const transform = operation.request_transform
  const roughOnlyTransform = transform && shape.roughOnlyTransforms?.includes(transform)
  if (transform && !roughOnlyTransform && !shape.allowedTransforms?.includes(transform)) return null
  if (!URL.canParse(vendor.baseUrlHint || '')) return null
  // 画布询价在 IPC 前清空提示词。只给要求非空提示词的 FLUX 生成模板一个本地占位，
  // 保留实际变换及校验。转正片模板没有 prompt，原请求、目录自填价和发送口都不改。
  const maskedPrompt = builtinVendor === 'apimart' && kind === 'video'
    && (model.modelKey === FLUX_3_VIDEO_ARCHETYPE.id || model.modelKey === FLUX_3_VIDEO_SAMPLE_ARCHETYPE.id)
    && isJsonRecord(operation.body) && 'prompt' in operation.body && request.prompt === ''
  const rendered = renderSelection(maskedPrompt ? { ...selection, request: { ...request, prompt: '…' } } : selection)
  // 模板渲染不出来：这次的选项还凑不成一次可问价的请求。
  if (!rendered) return { reason: 'auto-param' }
  try {
    const url = new URL(rendered.url)
    if (rendered.method !== 'POST' || url.origin !== new URL(vendor.baseUrlHint!).origin) return null
    const allowedEndpoints = shape.endpoints
    if (allowedEndpoints) {
      const paths = allowedEndpoints[kind]
      if (!paths || !paths.includes(url.pathname)) return null
    }
    const transformed = transform
      ? applyRequestTransformSync(transform, rendered.body, { baseUrl: vendor.baseUrlHint ?? '', request })
      : rendered.body
    const body = maskedPrompt && isJsonRecord(transformed) ? { ...transformed, prompt: '' } : transformed
    if (!isJsonRecord(body) || typeof body.model !== 'string' || !body.model.trim()) return { reason: 'not-listed' }
    // 两种来源共用模板。按源文件提交时，最终报文里已经没有任务号。
    const modelId = isJsonRecord(operation.body) && 'source_task_id' in operation.body ? model.modelKey : body.model
    if (modelId !== body.model && (!transform || !snapshot.models[modelId])) return { reason: 'not-listed' }
    return { vendorKey, builtinVendor, kind, model, modelId, request, body, ...(roughOnlyTransform ? { roughOnlyTransform: true } : {}) }
  } catch {
    // 模板渲染不出来：这次的选项还凑不成一次可问价的请求。
    return { reason: 'auto-param' }
  }
}

/**
 * 把一次约价请求渲染成按官方价目问价用的最终请求体（选参数 + 渲染两步的合写，测试与「只要询价」的调用方用）。
 * 不是入仓快照能覆盖的连接（无快照 / 自定义调用 / 非声明端点 / 非允许变换）→ null：键上什么都不印，不是估不出；
 * 草稿没填全 / 模板渲染不出来 → `auto-param`。
 */
export function renderFinalPriceRequest(
  payload: VendorPriceRequest,
  catalog: CatalogState,
  snapshot?: VendorPriceSnapshot | null,
): FinalPriceRequest | { reason: PriceUnknownReason } | null {
  if (typeof payload?.vendorKey !== 'string') return null
  const resolvedSnapshot = resolveSnapshot(payload.vendorKey, snapshot)
  if (!resolvedSnapshot) return null
  const selection = selectPriceRequest(payload, catalog)
  if (!selection) return null
  const dynamicRangeError = validateDynamicRangeRequest(selection.model.modelKey, payload.request.extras)
  if (dynamicRangeError) return { reason: dynamicRangeError }
  return renderSelectionForSnapshot(selection, resolvedSnapshot)
}

/** 只有省略数量才表示一份。损坏的数量在常规和粗估路径都不得转成一。 */
function priceOutputCount(body: Record<string, unknown>): number {
  const raw = body.n !== undefined
    ? body.n
    : body.num_images !== undefined
      ? body.num_images
      : body.outputCount !== undefined
        ? body.outputCount
        : body.count
  if (raw === undefined) {
    // 批量放大（upscale）省略 n 时，每张输入图对应一张输出图（1–14 张）。
    if ((body.task === 'upscale' || body.generation_type === 'upscale')
        && Array.isArray(body.image_urls) && body.image_urls.length >= 1) {
      return body.image_urls.length
    }
    return 1
  }
  return typeof raw === 'number' || typeof raw === 'string' ? Number(raw) : NaN
}

/** 未渲染的参数只可用于有明确粗估档的行，不能据此生成正式报价。 */
type SnapshotOnlyPriceRequest = Pick<FinalPriceRequest, 'vendorKey' | 'modelId' | 'kind' | 'body'>

/**
 * 能报价的请求：文生图 / 文生视频、图生视频（带参考图）、改图（带输入图），以及图层分离。
 * 输入图张数和音视频标记交给快照决定档位。仅可粗估的选项随询价标记，无法解析的字段给 `not-listed`。
 */
export function priceQueryFromFinalRequest(final: FinalPriceRequest | SnapshotOnlyPriceRequest, snapshot?: VendorPriceSnapshot | null): PriceQueryOutcome {
  const { vendorKey, modelId, kind, body } = final
  const rendered = 'model' in final ? final : null
  if (kind === 'audio') {
    return rendered && !rendered.roughOnlyTransform && modelId === body.model
      ? seedAudioPriceOutcome(vendorKey, body) : { reason: 'not-listed' }
  }
  const resolvedSnapshot = resolveSnapshot(vendorKey, snapshot)
  // 常规报价只允许「会进查询」或「核过不改价」的键。
  // FLUX 样片转正片按原模式、时长和目标清晰度全价结算，转正片请求本身缺少前两项。
  if (body.draft_from_task_id !== undefined) return { reason: 'not-listed' }
  const apimartVideo = kind === 'video' && builtinVendorKeyOfKey(vendorKey) === 'apimart'
  const omni = apimartVideo && isOmni12(modelId)
  const flux = apimartVideo && modelId === FLUX_3_VIDEO_ARCHETYPE.id
  // Omni 的编辑继承源片时长，续写只计新增秒数。Muse 的同名任务来源没有已核定费率。
  if (omni && body.nsfw_check === true) return { reason: 'not-listed' }
  if (omni && (!rendered || body.omni_reference_task_type === 'edit')) return { reason: 'auto-param' }
  const fromTask = hasMediaValue(body.extend_from_task_id)
  if (fromTask && (!omni || body.omni_reference_task_type !== 'extend')) return { reason: 'not-listed' }
  if (apimartVideo && modelId === MUSE_VIDEO_EXT_ARCHETYPE.id && body.duration === 'auto') return { reason: 'auto-param' }
  // 可灵编辑和带视频参考要另算输入秒数和输入档，普通输出档不能代替。续写仅计新增时长。
  if (apimartVideo && modelId === 'kling-v4') {
    if (body.omni_reference_task_type === 'edit' && body.duration == null) return { reason: 'auto-param' }
    if (body.omni_reference_task_type === 'edit' || (body.omni_reference_task_type === 'reference' && hasMediaValue(body.video_urls))) {
      return { reason: 'not-listed' }
    }
  }
  const videoInput = fromTask || [...PRICE_VIDEO_INPUT_KEYS].some(key => hasMediaValue(body[key]))
  const mediaInput = videoInput || [...PRICE_AUDIO_INPUT_KEYS].some(key => hasMediaValue(body[key]))
  if (flux && (body.mode === 'v2v') !== videoInput) return { reason: 'not-listed' }
  // Seedance 样片转成片按 token 单价结算，用量出完才知道。
  if (typeof body.draft_task_id === 'string' && body.draft_task_id.trim()) return { reason: 'token' }
  const quotable = (key: string) => ['query', 'ignored'].includes(classifyPriceKey(modelId, key, resolvedSnapshot))
    || (key === 'source_task_id' && rendered !== null && modelId !== body.model)
    || (key === 'background' && kind === 'image' && body.background === 'auto')
    || (key === 'nsfw_check' && body.nsfw_check === false)
    || (flux && key === 'safety_tolerance' && body.safety_tolerance === FLUX_3_VIDEO_ARCHETYPE.modes[0]?.params.find(param => param.key === key)?.defaultValue)
    || (key === 'enable_gif' && body.enable_gif === false)
  const row = resolvedSnapshot && resolvedSnapshot.models[snapshotModelId(resolvedSnapshot, modelId)]
  const roughOnly = (row?.billing === 'tiered' || row?.billing === 'token') && row.roughEstimate
  const snapshotOnlyUnit = !rendered && row?.billing === 'per-unit' && row.category === kind
  if (!rendered && !roughOnly && !snapshotOnlyUnit) return { reason: 'not-listed' }
  const unsupported = Object.keys(body).filter(key => !quotable(key))
  // 未核价的来源或附件也不能用只有快照的粗估兜底。
  if (unsupported.some(key => key === 'extend_from_task_id' || key === 'document_urls')) return { reason: 'not-listed' }
  // 仅有快照行的粗估仍不得放行未核价的审核开关或未投影的样片标记。
  if (snapshotOnlyUnit && unsupported.some(key => key === 'nsfw_check' || key === 'draft')) {
    return { reason: 'not-listed' }
  }
  // 仅识别过的输出选项可以按基础档粗估，未知键、审核费和无法解析的输入仍不进入常规报价。
  const assumedOptions = unsupported.length > 0
    && (row?.billing === 'per-unit' || (row?.billing === 'size-quality' && rendered?.roughOnlyTransform))
    && (rendered?.request.kind === 'text_to_image'
        || rendered?.request.kind === 'image_edit'
        || rendered?.request.kind === 'text_to_video'
        || rendered?.request.kind === 'image_to_video')
    && unsupported.every(key => key !== 'nsfw_check' && key !== 'draft' && classifyPriceKey(modelId, key, resolvedSnapshot) === 'unquotable')
  if (unsupported.length && !assumedOptions && !roughOnly && !snapshotOnlyUnit) return { reason: 'not-listed' }

  const imageUrls = body.image_urls
  if (imageUrls !== undefined && !Array.isArray(imageUrls)) return { reason: 'not-listed' }
  const images = body.images
  if (images !== undefined && !Array.isArray(images)) return { reason: 'not-listed' }
  // apimartVideos 的共用模板按模式择一发送帧、角色图或 image_urls。最终报文若有多组，按实发张数累加。
  let frameCount = 0
  for (const frame of [body.first_frame_image, body.last_frame_image]) {
    if (frame == null || frame === '') continue
    if (typeof frame !== 'string') return { reason: 'not-listed' }
    frameCount += 1
  }
  const roleImages = body.image_with_roles
  if (roleImages != null && !Array.isArray(roleImages)) return { reason: 'not-listed' }

  let contentImages = 0
  let contentMedia = false
  let contentVideo = false
  if (body.content !== undefined) {
    if (Array.isArray(body.content)) {
      for (const item of body.content) {
        if (!isJsonRecord(item) || typeof item.type !== 'string') return { reason: 'not-listed' }
        const itemType = item.type.toLowerCase()
        if (itemType === 'text') continue
        if (CONTENT_IMAGE_TYPES.has(itemType)) {
          contentImages += 1
        } else if (CONTENT_MEDIA_TYPES.has(itemType)) {
          contentMedia = true
          if (CONTENT_VIDEO_TYPES.has(itemType)) contentVideo = true
        } else {
          return { reason: 'not-listed' }
        }
      }
    } else if (typeof body.content !== 'string') {
      return { reason: 'not-listed' }
    }
  }
  const referenceCount = (Array.isArray(imageUrls) ? imageUrls.length : 0)
    + (Array.isArray(images) ? images.length : 0)
    + frameCount
    + (Array.isArray(roleImages) ? roleImages.length : 0)
    + contentImages

  const layerMax = layerSplitMaxImages(body)
  if (layerMax === null) return { reason: 'not-listed' }
  const count = priceOutputCount(body)
  if (!Number.isSafeInteger(count) || count < 1) return { reason: 'auto-param' }
  // 不发时长 → 档案的固定出片时长（再无则用快照默认时长）；发了负数 → 看是不是档案声明的「自动」档（-1 = 模型自选），是就按最长秒数给上限。
  const archetype = rendered && kind === 'video' && (body.duration == null || (typeof body.duration === 'number' && body.duration < 0))
    ? resolveModelArchetype(rendered.model, { variant: every => variantFromRequestExtras(every, rendered.request.extras, rendered.model.modelKey) })
    : null
  const channelFacts = archetype && rendered && body.duration == null ? projectChannelFacts(archetype, rendered.builtinVendor) : null
  const autoCeiling = archetype && body.duration != null ? autoTierCeiling(archetype.modes, 'duration', body.duration) : undefined
  const defaults = rendered && row?.billing === 'per-unit' ? row : undefined
  const duration = autoCeiling ?? (body.duration === undefined ? channelFacts?.fixedOutput?.durationSeconds ?? defaults?.defaultDurationSec : body.duration)
  // 视频编辑模式省略 duration 时输出长度取决于源视频，绝不按硬编码 5s 误报。
  if (kind === 'video' && duration === undefined && body.omni_reference_task_type === 'edit') {
    return { reason: 'auto-param' }
  }
  // Seedream 5.5 的 4K 只发官方精确像素。询价从最终尺寸反查，不回填请求或套到分层。
  const exact4K = rendered?.builtinVendor === 'apimart' && kind === 'image' && modelId === SEEDREAM_55_MODEL
    && layerMax === undefined && typeof body.size === 'string' && seedream55Exact4K.has(body.size)
  const resolution = body.resolution === undefined
    ? (exact4K ? '4K' : roughOnly ? body.mode : defaults?.defaultResolution)
    : body.resolution
  // 2026-12-25 核 /en/api-reference/videos/happywan/generation.md：
  // dynamic_range 仅 happywan-prime 支持，且 hdr 须显式配 body.resolution="4K"（排除 body.mode 兜底）。
  const dynamicRangeError = validateDynamicRangeRequest(modelId, body)
  if (dynamicRangeError) return { reason: dynamicRangeError }
  const dynamicRange = typeof body.dynamic_range === 'string' ? body.dynamic_range.trim().toLowerCase() : undefined
  const durationSec = duration == null || duration === 'auto' ? undefined : Number(duration)
  if (durationSec != null && (!Number.isFinite(durationSec) || durationSec <= 0)) return { reason: 'auto-param' }
  const audio = body.generate_audio ?? body.audio
  if (audio != null && typeof audio !== 'boolean') return { reason: 'not-listed' }

  const declaredFlagKeys = row?.billing === 'per-unit'
    ? new Set([...Object.keys(row.flagSurcharges ?? {}), ...(row.unquotableFlags ?? [])])
    : new Set<string>()
  const flags: Record<string, boolean> = {}
  if (flux && body.draft === true) flags.draft = true
  for (const key of declaredFlagKeys) {
    if (!(key in body) || body[key] === undefined) continue
    if (typeof body[key] !== 'boolean') return { reason: 'not-listed' }
    flags[key] = body[key]
  }

  return {
    query: {
      vendorKey, modelId, kind, count, durationSec,
      ...(autoCeiling === undefined ? {} : { durationAuto: true as const }),
      size: typeof body.size === 'string' ? body.size : undefined,
      quality: typeof body.quality === 'string' ? body.quality : undefined,
      resolution: typeof resolution === 'string' ? resolution : undefined,
      ...(dynamicRange ? { dynamicRange } : {}),
      ...(assumedOptions || snapshotOnlyUnit || rendered?.roughOnlyTransform ? { assumedOptions: true } : {}),
      referenceCount, hasAudio: audio ?? undefined,
      hasVideoInput: contentMedia || mediaInput,
      hasVideoReference: contentVideo || videoInput,
      ...(Object.keys(flags).length > 0 ? { flags } : {}),
      ...(layerMax ? { layerSplit: { maxImages: layerMax } } : {}),
    },
  }
}

/** 渲染 + 读成询价（测试与「只要询价」的调用方用）。null = 不是入仓快照能覆盖的连接。 */
export function priceQueryFromRequest(
  payload: VendorPriceRequest,
  catalog: CatalogState,
  snapshot?: VendorPriceSnapshot | null,
): PriceQueryOutcome | null {
  const final = renderFinalPriceRequest(payload, catalog, snapshot)
  if (!final) return null
  return 'reason' in final ? final : priceQueryFromFinalRequest(final, snapshot)
}
