// 节点参数控件的**纯模型逻辑**（从 NodeParameterControls.tsx 抽出 —— Rule 12/M5：让组件文件净减、
// 关注点分离）。这里只有数据塑形：把 catalog/档案 meta 解析成可渲染的控件 / 参考槽描述，
// 不含 React、不碰 store。组件只负责把这些描述画出来 + 收事件。
import {
  catalogDurations,
  formatVideoOptionLabel,
  parseModelParameterControls,
  parseImageModelCatalogConfig,
  parseVideoModelCatalogConfig,
  type ImageModelCatalogConfig,
  type ImageModelControlBinding,
  type ModelParameterControl,
  type VideoModelCatalogConfig,
  type VideoModelControlBinding,
} from '../../../../config/modelCatalogMeta'
import { parameterReferenceModelIdentity } from '../../../../../electron/shared/contracts/parameterReferenceContract'
import { OUTPUT_COUNT_KEYS } from '../../../../../electron/shared/contracts/vendorPricePreview'
import { normalizeOrientation, type Orientation } from '../../../../utils/orientation'
import { ASPECT_EXPLICIT_META_KEY } from '../../../../../electron/shared/canvas/aspectExplicit'
import { EVERY_VARIANT, rescopeArchetypeVariant, type ModelArchetype } from '../../../../../electron/shared/modelArchetypes'
import { parametersAfterEdit, parametersAfterModelSwitch } from '../../../../../electron/shared/videoCapabilities/resolveModelParams'
import { admitNumber, parseControlInput } from '../../../../../electron/shared/videoCapabilities/paramValue'
import { isComfyuiVendorKey } from '../../model/comfyuiVendor'
import {
  ASPECT_RATIO_META_KEYS,
  normalizeAspectRatioToWH,
} from '../../../../../electron/shared/aspectRatioValue'
import {
  ASPECT_RATIO_ALIAS_KEY, isAspectSeedControl, type AspectSeedControl,
} from '../../../../../electron/shared/canvas/videoAspectSeed'
import { resultUrl } from '../../runner/referenceUrl'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import {
  isParameterReferenceControl,
  usesExplicitParameterReferenceDeclarations,
  type ImageUrlSlot,
} from '../../model/parameterReferenceSlots'
import type { WorkbenchAssetDto } from '../../../api/assetUploadApi'

export type SelectOption = string | {
  value: string | number
  label: string
  priceLabel?: string
}

export type DynamicCatalogControl = {
  key: string
  label: string
  binding:
    | ImageModelControlBinding
    | VideoModelControlBinding
    | 'parameter'
  options: SelectOption[]
  defaultValue?: string | number | boolean
}

export type DynamicParameterControl = ModelParameterControl & {
  binding: 'parameter'
}

export type DynamicModelControl = DynamicParameterControl | DynamicCatalogControl

/**
 * 这个模型是不是「用户导入的 ComfyUI 工作流」。
 *
 * 判据取 meta.comfyWorkflowImport 这个键是否存在——它只由导入流程写入，内置档案模型不会有。
 * 用途：这类模型的参数名是工作流作者随手起的（采样步数 / 帧率 / Float (duration)…），
 * 底栏摘要 pill 把当前值串起来会显示成 `15 · 24`，没人认得出那是自己导入时勾的东西
 * （群反馈 2026-08-20 G2#433）——所以要换成「工作流参数 · N 项」这种报名字的写法。
 */
export function isImportedComfyWorkflowModel(meta: unknown): boolean {
  return Boolean(meta && typeof meta === 'object' && 'comfyWorkflowImport' in (meta as Record<string, unknown>))
}

export function shouldUseVideoFrameSlotFallback(input: {
  isVideoLike: boolean
  modelImageUrlSlots: readonly ImageUrlSlot[]
  vendor?: string | null
}): boolean {
  if (!input.isVideoLike || input.modelImageUrlSlots.length > 0) return false
  // ComfyUI imported workflows are graph-defined: 媒体输入已作为 image-url 参数逐条声明，
  // 由上面的通用 buildImageUrlSlots 出槽。没声明就是真的没有——
  // 猜首/尾帧只会造出无效请求（ComfyUI 侧根本没有「首帧/尾帧」这两个概念）。
  // 判据走前缀（isComfyuiVendorKey），不能写字面量 === 'comfyui-local'：第 2+ 台实例的 key 是
  // `comfyui-local-{slug}`，字面量只保得住第一台 —— 第二台起的**文生视频**工作流会在这里被判成
  // 「不是 ComfyUI」→ 凭空补出首/尾帧参考槽 → 用户被诱导连一张图 → 提交时 runtime 以「没有图生视频通道」
  // 拒发，正好把 2026-08-24 那条死锁在第二台机器上原样复活。
  if (isComfyuiVendorKey(input.vendor)) return false
  return true
}

export function imageCatalogReferenceSlot(config: ImageModelCatalogConfig | null): ImageUrlSlot[] {
  return config?.supportsReferenceImages
    ? [{ key: 'referenceImageUrl', label: '参考图', group: 'reference' }]
    : []
}

export function getSlotNodeRef(meta: Record<string, unknown>, paramKey: string): string {
  const direct = readMeta(meta, paramKey + '_nodeRef')
  if (direct) return direct
  if (paramKey === 'firstFrameUrl') return readMeta(meta, 'firstFrameRef')
  if (paramKey === 'lastFrameUrl') return readMeta(meta, 'lastFrameRef')
  if (paramKey === 'referenceImageUrl' || paramKey === 'imageUrl') return readMeta(meta, 'referenceImageRef')
  return ''
}

export function getSlotThumbUrl(meta: Record<string, unknown>, paramKey: string, nodes: GenerationCanvasNode[]): string {
  const direct = readMeta(meta, paramKey)
  if (direct) return direct
  const nodeRef = getSlotNodeRef(meta, paramKey)
  if (!nodeRef) return ''
  return resultPreviewUrl(nodes.find((n) => n.id === nodeRef))
}

const DURATION_ALIASES = ['durationSeconds', 'videoDuration', 'duration', 'video_duration', 'length', 'clip_length']
const RESOLUTION_ALIASES = ['resolution', 'videoResolution', 'video_resolution', 'output_resolution', 'outputResolution', 'resolution_type', 'mode', 'upscale_factor']
// `quality` has the same paid/output role as resolution, but it is an
// independently selectable catalog parameter. Keep it out of the
// equivalence map so dedupe does not erase a model's resolution control.
const RESOLUTION_ROLE_ALIASES = [...RESOLUTION_ALIASES, 'quality']
const FORMAT_ALIASES = ['output_format', 'outputFormat', 'format', 'image_format']

function buildAliasMap(groups: string[][]): Record<string, string[]> {
  const map: Record<string, string[]> = {}
  for (const group of groups) {
    for (const key of group) {
      map[key] = group.filter((k) => k !== key)
    }
  }
  return map
}

const PARAMETER_CONTROL_BINDING_KEYS: Record<string, string[]> = buildAliasMap([
  [...ASPECT_RATIO_META_KEYS],
  DURATION_ALIASES,
  RESOLUTION_ALIASES,
  FORMAT_ALIASES,
])

/**
 * 控件的**语义角色**——「这个声明出来的参数，在人话里叫什么」。
 *
 * 这不是新词表：上面那三组别名（比例 / 时长 / 清晰度）和 catalog 的 `binding` 早就是本仓
 * 「哪个键表示哪件事」的唯一出处（去重、写回多键、视频比例默认覆盖都读它）。这里只是把
 * 「读得出角色」这件事显式命名并导出，让底栏「哪几个参数直接露出」也走同一份声明，
 * 而不是在 UI 里再抄一张 `['aspect_ratio','duration','resolution']`（R14.1：同一语义只能有一个 owner）。
 *
 * 刻意不收 `format`：输出格式（png/jpg）既不影响画面也不影响价格，它是长尾。
 */
export type ParameterRole = 'aspect' | 'duration' | 'resolution' | 'quantity'

const PARAMETER_ROLE_BY_KEY: Record<string, ParameterRole> = {
  ...Object.fromEntries(ASPECT_RATIO_META_KEYS.map((key) => [key, 'aspect' as const])),
  ...Object.fromEntries(DURATION_ALIASES.map((key) => [key, 'duration' as const])),
  // 自接与音效控件的秒数也按时长显示，不能把它们当成旧项目的同名存储字段去删。
  seconds: 'duration', duration_seconds: 'duration', duration_sec: 'duration', durationSec: 'duration',
  ...Object.fromEntries(RESOLUTION_ROLE_ALIASES.map((key) => [key, 'resolution' as const])),
  ...Object.fromEntries(OUTPUT_COUNT_KEYS.map((key) => [key, 'quantity' as const])),
}

const PARAMETER_ROLE_BY_BINDING: Partial<Record<DynamicCatalogControl['binding'], ParameterRole>> = {
  aspectRatio: 'aspect',
  imageSize: 'aspect',
  size: 'aspect',
  durationSeconds: 'duration',
  resolution: 'resolution',
  // orientation 不给角色：它和比例是同一件事的另一种说法，档案两个都声明时由去重决定留哪个，
  // 角色表再认它一次就会出现两枚说同一件事的 chip。
}

/** 档案没有声明这个角色 → null（调用方据此「没有的不显示」，而不是补一个默认值假装有）。 */
export function parameterControlRole(control: DynamicModelControl): ParameterRole | null {
  if (!isParameterControl(control)) return PARAMETER_ROLE_BY_BINDING[control.binding] ?? null
  if (!parameterIsAspectAlias(control) && ASPECT_RATIO_META_KEYS.includes(control.key as typeof ASPECT_RATIO_META_KEYS[number])) return 'resolution'
  return PARAMETER_ROLE_BY_KEY[control.key] ?? null
}

/**
 * 参数的**去处**：参数面板，还是底栏「高级设置」（用户 2026-11-14 定稿，画板 T / 便签「规则」）。
 *
 * 进高级设置的只有五类——种子、水印、输出格式、提交前内容审核、返回尾帧；其余都在面板里，拿不准的也在面板里；
 * 影响价钱的永远在面板里。归属按参数的**语义**（键名，和上面比例 / 时长 / 清晰度那几组别名同一层），
 * 不按模型、不按供应商：同一个键在哪个模型里都去同一个地方（`parameterPlacement.test.ts` 全目录钉住）。
 * 面板和高级设置都只从 `parameterPlacement` 读，没有第二份。
 */
export type AdvancedParameterClass = 'seed' | 'watermark' | 'outputFormat' | 'moderation' | 'returnLastFrame'

export const ADVANCED_CLASS_BY_KEY: Readonly<Record<string, AdvancedParameterClass>> = {
  seed: 'seed',
  watermark: 'watermark',
  ...Object.fromEntries(FORMAT_ALIASES.map((key) => [key, 'outputFormat' as const])),
  nsfw_check: 'moderation',
  moderation: 'moderation',
  enable_safety_checker: 'moderation',
  return_last_frame: 'returnLastFrame',
}

/** 影响价钱：比例 / 时长 / 清晰度 / 数量这几个角色，或者任何一个选项带价签。 */
export function parameterAffectsPrice(control: DynamicModelControl): boolean {
  if (parameterControlRole(control) !== null) return true
  return isParameterControl(control) && control.options.some((option) => Boolean(option.priceLabel))
}

export function advancedParameterClass(control: DynamicModelControl): AdvancedParameterClass | null {
  if (!isParameterControl(control) || parameterAffectsPrice(control)) return null
  return ADVANCED_CLASS_BY_KEY[control.key] ?? null
}

export function parameterPlacement(control: DynamicModelControl): 'panel' | 'advanced' {
  return advancedParameterClass(control) ? 'advanced' : 'panel'
}

/** 这一项此刻不是默认值（高级设置收着时图标上那个小点，画板 T3）。默认 = 不看节点存的值时它会是什么。 */
export function controlDiffersFromDefault(control: DynamicModelControl, meta: Record<string, unknown>): boolean {
  if (!isParameterControl(control)) return catalogControlInitialValue(control, meta) !== catalogControlInitialValue(control, {})
  // 开关没声明默认时读出来是空串，和「关」是同一个意思。
  const read = (source: Record<string, unknown>): string => {
    const value = controlInitialValue(control, source)
    return control.type === 'boolean' && value === '' ? 'false' : value
  }
  return read(meta) !== read({})
}

export function readMeta(meta: Record<string, unknown> | undefined, key: string): string {
  const value = meta?.[key]
  return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
}

export function nodeSelectedModelAddress(meta: Record<string, unknown> | undefined) {
  return parameterReferenceModelIdentity(meta)
}

function readStringArray(meta: unknown, key: string): string[] {
  if (!meta || typeof meta !== 'object') return []
  const value = (meta as Record<string, unknown>)[key]
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
}

function readDurationOptions(meta: unknown): SelectOption[] {
  if (!meta || typeof meta !== 'object') return []
  const items = (meta as Record<string, unknown>).durs
  if (!Array.isArray(items)) return []
  return items.flatMap(item => {
    if (!item || typeof item !== 'object') return []
    const { key, label, priceLabel, price } = item
    return typeof key === 'number' || typeof key === 'string'
      ? [{ value: key, label, priceLabel: priceLabel ?? price }] : []
  })
}

function readDefaultParam(meta: unknown, key: string): string {
  if (!meta || typeof meta !== 'object') return ''
  const defaultParams = (meta as Record<string, unknown>).defaultParams
  if (!defaultParams || typeof defaultParams !== 'object') return ''
  const value = (defaultParams as Record<string, unknown>)[key]
  return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
}

export function resultPreviewUrl(node: GenerationCanvasNode | undefined): string {
  // URL 口径单源 referenceUrl.resultUrl（本地持久文件优先，providerUrl 兜底）——显示 / 槽解析 / 生成
  // 收集三处必须同一份，否则「显示有、生成兜不到」（#4）与「过期临时链发给服务商」两类 bug 复发。
  return resultUrl(node?.result) || resultUrl(node?.history?.[0])
}

export function assetUrl(asset: WorkbenchAssetDto): string {
  const data = asset.data && typeof asset.data === 'object' && !Array.isArray(asset.data)
    ? asset.data as Record<string, unknown>
    : {}
  const url = typeof data.url === 'string' ? data.url.trim() : ''
  if (url) return url
  const imageUrl = typeof data.imageUrl === 'string' ? data.imageUrl.trim() : ''
  if (imageUrl) return imageUrl
  return typeof data.thumbnailUrl === 'string' ? data.thumbnailUrl.trim() : ''
}

export function optionValue(option: string | { value: string | number | boolean }): string {
  return typeof option === 'string' ? option : String(option.value)
}

export function optionLabel(option: SelectOption): string {
  if (typeof option === 'string') return option || '自动'
  return formatVideoOptionLabel(option.label, option.priceLabel)
}

export function controlValueToString(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value)
  return ''
}

export function dropdownFallbackChange(control: ModelParameterControl, meta: Record<string, unknown>) {
  if ((control.type !== 'select' && control.type !== 'number') || !(control.key in meta)) return undefined
  const { changes } = parametersAfterEdit([control], meta)
  return changes.find((change) => change.to !== undefined)
}

/** 原声需要视频。只有档案明确声明了参考限制时才拦，不能按同名参数猜其他渠道的语义。 */
export function missingOriginalAudio(control: DynamicModelControl, meta: Record<string, unknown>): boolean {
  return isParameterControl(control) && control.key === 'audio_setting' && meta[control.key] === 'origin'
    && Boolean(control.optionConstraints?.some(rule => 'slotEmpty' in rule.when && rule.when.slotEmpty === 'video_ref'))
    && dropdownFallbackChange(control, meta)?.to === 'auto'
}

export function controlInitialValue(control: ModelParameterControl, meta: Record<string, unknown>): string {
  // 缺参考时原选项不能发。高亮尚未采用的唯一备选会让单选按钮吃掉这次点击。
  const requiresSlot = control.type === 'select' && control.optionConstraints?.some(rule => 'slotEmpty' in rule.when)
  const current = requiresSlot ? meta[control.key] : dropdownFallbackChange(control, meta)?.to ?? meta[control.key]
  if (typeof current !== 'undefined') return controlValueToString(current)
  if (typeof control.defaultValue !== 'undefined') return controlValueToString(control.defaultValue)
  const firstOption = control.options[0]
  return firstOption ? controlValueToString(firstOption.value) : ''
}

/** 控件声明了「自动」档（时长 -1 = 交给模型自选），当前值正是它：面板点亮「自动」、摘要说「自动」，哪儿都不印 -1。 */
export function isAutoTierValue(control: ModelParameterControl, value: string): boolean {
  return control.autoValue !== undefined && value === controlValueToString(control.autoValue)
}

export function catalogControlInitialValue(control: DynamicCatalogControl, meta: Record<string, unknown>): string {
  const current = meta[control.key]
  if (typeof current !== 'undefined') return controlValueToString(current)
  if (typeof control.defaultValue !== 'undefined') return controlValueToString(control.defaultValue)
  const firstOption = control.options[0]
  return firstOption ? optionValue(firstOption) : ''
}

export function isParameterControl(control: DynamicModelControl): control is DynamicParameterControl {
  return control.binding === 'parameter'
}

function controlEquivalentKeys(key: string): string[] {
  return [key, ...(PARAMETER_CONTROL_BINDING_KEYS[key] || [])]
}

/**
 * 这几个键名**本身不说明**它管的是比例：`size` 在一家是 `16:9`，在另一家是 `720P` / `2K` / `1024x1024`。
 * 它们只有在选项真是比例时才和 `aspect_ratio` / `ratio` 是同一件事（判据是比例的唯一 owner
 * `electron/shared/aspectRatioValue.ts` 的 `optionsAreAspectRatios`，这里不另写一份）。
 * 以前按键名一律算比例：Agnes 视频 2.5 的清晰度叫 `size`、比例叫 `aspect_ratio`，去重把比例控件吞掉，
 * 用户在节点底栏和付费卡上都选不到比例（铁律 ⑪ 首跑 LAW11-ALIAS-DEDUPE）。
 */
const KEYS_NAMING_NO_ROLE = new Set(['size', 'imageSize', 'videoSize', 'video_size', 'image_size'])

function parameterIsAspectAlias(control: ModelParameterControl): boolean {
  if (!ASPECT_RATIO_META_KEYS.includes(control.key as typeof ASPECT_RATIO_META_KEYS[number])) return false
  if (!KEYS_NAMING_NO_ROLE.has(control.key)) return true
  return isAspectRatioControl({ ...control, binding: 'parameter' })
}

/** 控件的比例身份只由 shared 的值/标签语义判据决定，键名本身不作判断。 */
export function isAspectRatioControl(control: DynamicModelControl): boolean {
  return isAspectSeedControl(toAspectSeedControl(control))
}

/** 保留目录控件的别名写法，档案控件和盘上连线交给同一个默认值规则。 */
export function toAspectSeedControl(control: DynamicModelControl): AspectSeedControl {
  return {
    key: control.key,
    binding: control.binding,
    defaultValue: control.defaultValue,
    options: control.options.map(option => typeof option === 'string'
      ? { value: option } : { value: option.value, text: option.label }),
    ...(!isParameterControl(control) ? {
      catalogPatch: (value: string) => defaultPatchForCatalogControl({ ...control, defaultValue: value }),
    } : {}),
  }
}

/**
 * 一个档案参数控件和哪些键是同一件事：别名表给出候选，`size` 一类还要看选项是不是比例。
 * 两个方向都要收：选项不是比例的 `size` 只认它自己；名字就说明是比例的键（`aspect_ratio` / `ratio`…）
 * 也不再把 `size` 一类算进同伙——那几个键是不是比例，只由它们**自己的选项**说了算。
 * 两个都真是比例的控件（`size` 选项是 16:9…，又有 `aspect_ratio`）仍在 `aspect_ratio` 这些键上重叠，照旧去重。
 */
function parameterEquivalentKeys(control: ModelParameterControl): string[] {
  if (!ASPECT_RATIO_META_KEYS.includes(control.key as typeof ASPECT_RATIO_META_KEYS[number])) return controlEquivalentKeys(control.key)
  if (!parameterIsAspectAlias(control)) return [control.key]
  if (KEYS_NAMING_NO_ROLE.has(control.key)) return controlEquivalentKeys(control.key)
  return controlEquivalentKeys(control.key).filter((key) => !KEYS_NAMING_NO_ROLE.has(key))
}

function controlStoredKeys(control: DynamicModelControl): string[] {
  if (isParameterControl(control)) return parameterEquivalentKeys(control)
  if (control.binding === 'aspectRatio') return ['aspect_ratio', 'aspectRatio', 'aspect', 'size', 'imageSize']
  if (control.binding === 'imageSize') return ['imageSize', 'size']
  if (control.binding === 'durationSeconds') return ['durationSeconds', 'videoDuration']
  if (control.binding === 'size') return ['aspect_ratio', 'aspectRatio', 'videoSize', 'size', 'aspect']
  if (control.binding === 'resolution') return ['resolution', 'videoResolution']
  return [control.key]
}

function hasControlForAnyKey(existingKeys: Set<string>, keys: readonly string[]): boolean {
  return keys.some((key) => existingKeys.has(key))
}

function optionDefaultValue(options: readonly SelectOption[], preferred: string | number | boolean | undefined): string | number | boolean | undefined {
  if (typeof preferred !== 'undefined' && String(preferred).trim()) return preferred
  const firstOption = options[0]
  return typeof firstOption === 'undefined' ? undefined : optionValue(firstOption)
}

function optionListHasValues(options: readonly SelectOption[]): boolean {
  return options.length > 0
}

function catalogImageOptions(
  config: ImageModelCatalogConfig | null,
  source: 'aspectRatioOptions' | 'imageSizeOptions' | 'resolutionOptions',
): SelectOption[] {
  if (!config) return []
  if (source === 'aspectRatioOptions') return config.aspectRatioOptions
  if (source === 'resolutionOptions') return config.resolutionOptions
  return config.imageSizeOptions
}

function catalogVideoOptions(
  config: VideoModelCatalogConfig | null,
  source: 'durationOptions' | 'sizeOptions' | 'resolutionOptions' | 'orientationOptions',
): SelectOption[] {
  if (!config) return []
  if (source === 'durationOptions') return config.durationOptions
  if (source === 'resolutionOptions') return config.resolutionOptions
  if (source === 'orientationOptions') return config.orientationOptions
  return config.sizeOptions
}

function imageBindingDefaultValue(
  config: ImageModelCatalogConfig,
  binding: ImageModelControlBinding,
): string | undefined {
  if (binding === 'aspectRatio') return config.defaultAspectRatio
  if (binding === 'imageSize') return config.defaultImageSize
  return undefined
}

function videoBindingDefaultValue(
  config: VideoModelCatalogConfig,
  binding: VideoModelControlBinding,
): string | number | undefined {
  if (binding === 'durationSeconds') return config.defaultDurationSeconds
  if (binding === 'size') return config.defaultSize
  if (binding === 'resolution') return config.defaultResolution
  return config.defaultOrientation
}

function defaultImageCatalogControls(config: ImageModelCatalogConfig | null): DynamicCatalogControl[] {
  if (!config) return []
  const controls: DynamicCatalogControl[] = [
    {
      key: 'aspect_ratio',
      label: '比例',
      binding: 'aspectRatio',
      options: config.aspectRatioOptions,
      defaultValue: optionDefaultValue(config.aspectRatioOptions, config.defaultAspectRatio),
    },
    {
      key: 'resolution',
      label: '清晰度',
      binding: 'resolution',
      options: config.resolutionOptions,
      defaultValue: optionDefaultValue(config.resolutionOptions, undefined),
    },
  ]
  return controls.filter((control) => optionListHasValues(control.options))
}

function defaultVideoCatalogControls(config: VideoModelCatalogConfig | null): DynamicCatalogControl[] {
  if (!config) return []
  const controls: DynamicCatalogControl[] = [
    {
      key: 'durationSeconds',
      label: '时长',
      binding: 'durationSeconds',
      options: config.durationOptions,
      defaultValue: optionDefaultValue(config.durationOptions, config.defaultDurationSeconds),
    },
    {
      key: 'aspect_ratio',
      label: '画幅',
      binding: 'size',
      options: config.sizeOptions,
      defaultValue: optionDefaultValue(config.sizeOptions, config.defaultSize),
    },
    {
      key: 'resolution',
      label: '分辨率',
      binding: 'resolution',
      options: config.resolutionOptions,
      defaultValue: optionDefaultValue(config.resolutionOptions, config.defaultResolution),
    },
  ]
  return controls.filter((control) => optionListHasValues(control.options))
}

function explicitImageCatalogControls(config: ImageModelCatalogConfig | null): DynamicCatalogControl[] {
  if (!config) return []
  return config.controls.flatMap((control): DynamicCatalogControl[] => {
    const options = catalogImageOptions(config, control.optionSource)
    if (!options.length) return []
    return [{
      key: control.key,
      label: control.label,
      binding: control.binding,
      options,
      defaultValue: optionDefaultValue(options, imageBindingDefaultValue(config, control.binding)),
    }]
  })
}

function explicitVideoCatalogControls(config: VideoModelCatalogConfig | null): DynamicCatalogControl[] {
  if (!config) return []
  return config.controls.flatMap((control): DynamicCatalogControl[] => {
    const options = catalogVideoOptions(config, control.optionSource)
    if (!options.length) return []
    return [{
      key: control.key,
      label: control.label,
      binding: control.binding,
      options,
      defaultValue: optionDefaultValue(options, videoBindingDefaultValue(config, control.binding)),
    }]
  })
}

// Only hide internal transport/plumbing keys (callback/webhook URLs scraped
// from flat vendor catalogs), never legitimate optional user inputs like
// `lyrics`, `bpm`, `seed`, `sound_tempo`, or relay `voice` (LAW11-EMPTY-INPUT).
const PLUMBING_INPUT_KEY_RE = /^(?:callback|callback_?url|webhook|webhook_?url|notify_?url)$/i

function isPlumbingInputControl(control: ModelParameterControl): boolean {
  if (control.type !== 'text' && control.type !== 'number') return false
  if (control.options.length > 0) return false
  return PLUMBING_INPUT_KEY_RE.test(control.key.trim())
}

function dedupeParamControls(controls: ModelParameterControl[]): ModelParameterControl[] {
  const usedKeys = new Set<string>()
  return controls.filter((control) => {
    const keys = parameterEquivalentKeys(control)
    if (hasControlForAnyKey(usedKeys, keys)) return false
    keys.forEach((k) => usedKeys.add(k))
    return true
  })
}

export function buildDynamicControls(input: {
  parameterControls: ModelParameterControl[]
  imageCatalogConfig: ImageModelCatalogConfig | null
  videoCatalogConfig: VideoModelCatalogConfig | null
  isImageLike: boolean
  isVideoLike: boolean
  explicitMediaParametersOnly?: boolean
}): DynamicModelControl[] {
  const paramControls = dedupeParamControls(
    // image-url-like params render as reference boxes at the top (buildImageUrlSlots),
    // so they must NOT also appear in the bottom value row.
    input.parameterControls.filter((c) => !isParameterReferenceControl(c, input.explicitMediaParametersOnly) && !isPlumbingInputControl(c)),
  )
  const controls: DynamicModelControl[] = paramControls.map((control) => ({
    ...control,
    binding: 'parameter',
  }))
  const usedKeys = new Set(paramControls.flatMap((control) => parameterEquivalentKeys(control)))
  const catalogControls = input.isImageLike
    ? [
        ...explicitImageCatalogControls(input.imageCatalogConfig),
        ...defaultImageCatalogControls(input.imageCatalogConfig),
      ]
    : input.isVideoLike
      ? [
          ...explicitVideoCatalogControls(input.videoCatalogConfig),
          ...defaultVideoCatalogControls(input.videoCatalogConfig),
        ]
      : []

  catalogControls.forEach((control) => {
    const keys = controlEquivalentKeys(control.key)
    if (hasControlForAnyKey(usedKeys, keys)) return
    controls.push(control)
    keys.forEach((key) => usedKeys.add(key))
  })
  return controls
}

export function defaultPatchForCatalogControl(control: DynamicCatalogControl): Record<string, unknown> {
  const value = optionDefaultValue(control.options, control.defaultValue)
  if (typeof value === 'undefined') return {}
  if (control.binding === 'aspectRatio') {
    return {
      [control.key]: value,
      aspect_ratio: value,
      aspectRatio: value,
      aspect: value,
      size: value,
      imageSize: value,
    }
  }
  if (control.binding === 'imageSize') {
    return {
      [control.key]: value,
      imageSize: value,
      size: value,
    }
  }
  if (control.binding === 'durationSeconds') {
    const found = control.options.find(option => optionValue(option) === String(value))
    const raw = typeof found === 'string' ? found : found?.value
    const durationSeconds = typeof raw === 'string' && (raw.toLowerCase() === 'auto' || raw === '-1') ? raw : admitNumber(value)
    if (durationSeconds === undefined) return {}
    return { [control.key]: durationSeconds, durationSeconds,
      ...(typeof durationSeconds === 'number' && durationSeconds > 0 ? { videoDuration: durationSeconds } : {}) }
  }
  if (control.binding === 'size') {
    const nextSize = String(value).trim().replace(/\s+/g, '')
    return {
      [control.key]: nextSize,
      aspect_ratio: nextSize,
      aspectRatio: nextSize,
      videoSize: nextSize,
      size: nextSize,
      aspect: nextSize,
    }
  }
  if (control.binding === 'resolution') {
    return {
      [control.key]: value,
      resolution: value,
      videoResolution: value,
    }
  }
  if (control.binding === 'orientation') {
    return { [control.key]: normalizeOrientation(value as Orientation) }
  }
  return { [control.key]: value }
}

/** Adapt the legacy storage codec without deciding which policy to apply. */
function modelParamControls(controls: readonly DynamicModelControl[]) {
  return controls.map(control => isParameterControl(control)
    ? control
    : { key: control.key, storedDefaults: defaultPatchForCatalogControl(control) })
}

/** 换模型时所有方式（包括不在面板里的）声明过的参数属于模型。目录兼容键也在内。 */
export function declaredNodeModelControls(
  catalogMeta: unknown, archetype: ModelArchetype | null, isImageLike: boolean, isVideoLike: boolean,
): DynamicModelControl[] {
  const every = archetype && rescopeArchetypeVariant(archetype, EVERY_VARIANT)
  return [
    ...buildModelControls(catalogMeta, isImageLike, isVideoLike),
    ...(every?.modes.flatMap(mode => mode.params.map(control => ({ ...control, binding: 'parameter' as const }))) ?? []),
  ]
}

/** 清理换模型前占过的键。方案应用保留明确画幅，手动换模型总按新默认。 */
export function resetNodeParameters(
  meta: Record<string, unknown>, previous: readonly DynamicModelControl[], next: readonly DynamicModelControl[],
  planned?: Record<string, unknown>,
) {
  const keepAspect = planned && meta[ASPECT_EXPLICIT_META_KEY] === true && planned[ASPECT_EXPLICIT_META_KEY] !== true
  const oldKeys = previous.flatMap(control => keepAspect && isAspectRatioControl(control) ? [] : controlStoredKeys(control))
  if (planned && !keepAspect) oldKeys.push(ASPECT_RATIO_ALIAS_KEY)
  if (!planned) oldKeys.push(ASPECT_EXPLICIT_META_KEY)
  return parametersAfterModelSwitch(modelParamControls(next), meta, planned ? oldKeys.filter(key => !(key in planned)) : oldKeys)
}

export function defaultPatchForControls(controls: readonly DynamicModelControl[]): Record<string, unknown> {
  return parametersAfterModelSwitch(modelParamControls(controls)).params
}

/** 档案比例控件除自己的键外还同步这个显示键，换模型时两者一起清理。 */
export { ASPECT_RATIO_ALIAS_KEY }

/** 参数控件点击后的纯 patch；比例标记由组件按 isAspectRatioControl 决定。 */
export function parameterControlChangePatch(control: ModelParameterControl, rawValue: string): Record<string, unknown> {
  const parsed = parseControlInput(control, rawValue)
  const patch: Record<string, unknown> = { [control.key]: parsed }
  const dynamic = { ...control, binding: 'parameter' as const }
  if (!isAspectRatioControl(dynamic)) return patch
  if (control.key === ASPECT_RATIO_ALIAS_KEY) return patch
  const option = control.options.find((candidate) => Object.is(candidate.value, parsed) || String(candidate.value) === rawValue)
  patch[ASPECT_RATIO_ALIAS_KEY] = normalizeAspectRatioToWH(parsed) ?? normalizeAspectRatioToWH(option?.label ?? '') ?? null
  return patch
}

export function buildEffectiveImageCatalogConfig(meta: unknown): ImageModelCatalogConfig | null {
  const parsed = parseImageModelCatalogConfig(meta)
  if (parsed) return parsed
  const legacySizes = readStringArray(meta, 'sizes')
  if (!legacySizes.length) return null
  const defaultImageSize = readDefaultParam(meta, 'size')
  return {
    ...(defaultImageSize ? { defaultImageSize } : {}),
    aspectRatioOptions: [],
    imageSizeOptions: legacySizes.map((value) => ({ value, label: value })),
    resolutionOptions: [],
    controls: [{ key: 'size', label: '比例', binding: 'aspectRatio', optionSource: 'imageSizeOptions' }],
  }
}

export function buildEffectiveVideoCatalogConfig(meta: unknown): VideoModelCatalogConfig | null {
  const parsed = parseVideoModelCatalogConfig(meta)
  if (parsed) return parsed
  const legacyRatios = readStringArray(meta, 'ratios')
  const { durationOptions: legacyDurations, defaultDuration } = catalogDurations(readDurationOptions(meta), readDefaultParam(meta, 'duration'))
  const legacyResolutions = readStringArray(meta, 'resolutions')
  if (!legacyRatios.length && !legacyDurations.length && !legacyResolutions.length) return null
  const defaultSize = readDefaultParam(meta, 'ratio')
  const defaultResolution = readDefaultParam(meta, 'resolution')
  return {
    ...(defaultDuration !== undefined ? { defaultDurationSeconds: defaultDuration } : {}),
    ...(defaultSize ? { defaultSize } : {}),
    ...(defaultResolution ? { defaultResolution } : {}),
    durationOptions: legacyDurations,
    sizeOptions: legacyRatios.map((value) => ({ value, label: value })),
    resolutionOptions: legacyResolutions.map((value) => ({ value, label: value })),
    orientationOptions: [],
    controls: [
      { key: 'durationSeconds', label: '时长', binding: 'durationSeconds', optionSource: 'durationOptions' },
      { key: 'aspect_ratio', label: '画幅', binding: 'size', optionSource: 'sizeOptions' },
      { key: 'resolution', label: '分辨率', binding: 'resolution', optionSource: 'resolutionOptions' },
    ],
  }
}

export function buildModelControls(meta: unknown, isImageLike: boolean, isVideoLike: boolean): DynamicModelControl[] {
  return buildDynamicControls({
    parameterControls: parseModelParameterControls(meta),
    imageCatalogConfig: buildEffectiveImageCatalogConfig(meta),
    videoCatalogConfig: buildEffectiveVideoCatalogConfig(meta),
    isImageLike,
    isVideoLike,
    explicitMediaParametersOnly: usesExplicitParameterReferenceDeclarations(meta),
  })
}
