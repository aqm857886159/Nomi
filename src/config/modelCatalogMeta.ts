import { normalizeOrientation, type Orientation } from '../utils/orientation'
import { normalizeVideoResolution } from '../utils/videoGenerationSpec'
import i18n from '../i18n'
import type {
  ModelParameterControl,
  ModelParameterControlOption,
  ModelParameterControlType,
} from '../../electron/shared/videoCapabilities/types'

export type {
  ModelParameterControl,
  ModelParameterControlOption,
  
} from '../../electron/shared/videoCapabilities/types'

type UnknownRecord = Record<string, unknown>

type VideoModelDurationOption = {
  value: number | string
  label: string
  priceLabel?: string
}

type VideoModelSizeOption = {
  value: string
  label: string
  orientation?: Orientation
  aspectRatio?: string
  priceLabel?: string
}

type VideoModelOrientationOption = {
  value: Orientation
  label: string
  size?: string
  aspectRatio?: string
}

type VideoModelResolutionOption = {
  value: string
  label: string
  priceLabel?: string
}

type ImageModelAspectRatioOption = {
  value: string
  label: string
}

type ImageModelSizeOption = {
  value: string
  label: string
  priceLabel?: string
}

type ImageModelResolutionOption = {
  value: string
  label: string
  priceLabel?: string
}

export type ImageModelControlBinding = 'aspectRatio' | 'imageSize' | 'resolution'

type ImageModelControlOptionSource = 'aspectRatioOptions' | 'imageSizeOptions' | 'resolutionOptions'

type ImageModelControlConfig = {
  key: string
  label: string
  binding: ImageModelControlBinding
  optionSource: ImageModelControlOptionSource
}

export type ImageModelCatalogConfig = {
  defaultAspectRatio?: string
  defaultImageSize?: string
  aspectRatioOptions: ImageModelAspectRatioOption[]
  imageSizeOptions: ImageModelSizeOption[]
  resolutionOptions: ImageModelResolutionOption[]
  controls: ImageModelControlConfig[]
  supportsReferenceImages?: boolean
  supportsTextToImage?: boolean
  supportsImageToImage?: boolean
}

export type VideoModelControlBinding = 'durationSeconds' | 'size' | 'resolution' | 'orientation'

type VideoModelControlOptionSource =
  | 'durationOptions'
  | 'sizeOptions'
  | 'resolutionOptions'
  | 'orientationOptions'

type VideoModelControlConfig = {
  key: string
  label: string
  binding: VideoModelControlBinding
  optionSource: VideoModelControlOptionSource
}

export type VideoModelCatalogConfig = {
  defaultDurationSeconds?: number | string
  defaultSize?: string
  defaultResolution?: string
  defaultOrientation?: Orientation
  durationOptions: VideoModelDurationOption[]
  sizeOptions: VideoModelSizeOption[]
  resolutionOptions: VideoModelResolutionOption[]
  orientationOptions: VideoModelOrientationOption[]
  controls: VideoModelControlConfig[]
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asTrimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function asPositiveNumber(value: unknown): number | null {
  const num = asFiniteNumber(value)
  return num !== null && num > 0 ? num : null
}

/**
 * 只要求是有限数（允许 0 与负数）——用于参数边界这类合法取值可以为 0 / 负的字段。
 * 空串与纯空白必须挡掉：`Number('')` 是 0，放行就等于把「没填」当成「下界 0」。
 */
function asFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value !== 'string' || value.trim() === '') return null
  const num = Number(value)
  return Number.isFinite(num) ? num : null
}

function asOptionalBoolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined
}

function asControlScalar(value: unknown): string | number | boolean | undefined {
  if (typeof value === 'string') return value
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'boolean') return value
  return undefined
}

function normalizeCompactString(value: unknown): string {
  return asTrimmedString(value).replace(/\s+/g, '')
}

function parseExplicitParameterControlType(value: unknown): ModelParameterControlType | null {
  const raw = asTrimmedString(value).toLowerCase()
  if (raw === 'number' || raw === 'integer' || raw === 'float') return 'number'
  if (raw === 'boolean' || raw === 'bool' || raw === 'switch' || raw === 'checkbox') return 'boolean'
  if (raw === 'text' || raw === 'string' || raw === 'input' || raw === 'textarea') return 'text'
  if (
    raw === 'image-url' ||
    raw === 'imageurl' ||
    raw === 'image_url' ||
    raw === 'image-ref' ||
    raw === 'image-reference'
  )
    return 'image-url'
  if (raw === 'select') return 'select'
  return null
}

function parseParameterControlType(value: unknown): ModelParameterControlType {
  return parseExplicitParameterControlType(value) ?? 'select'
}

function parseParameterControlOption(value: unknown): ModelParameterControlOption | null {
  const scalar = asControlScalar(value)
  if (typeof scalar !== 'undefined') return { value: scalar, label: String(scalar) }
  if (!isRecord(value)) return null
  const optionValue = asControlScalar(value.value ?? value.key)
  if (typeof optionValue === 'undefined') return null
  const label = asTrimmedString(value.label) || String(optionValue)
  const priceLabel = asTrimmedString(value.priceLabel ?? value.price)
  return {
    value: optionValue,
    label,
    ...(priceLabel ? { priceLabel } : {}),
  }
}

function parseParameterControl(value: unknown): ModelParameterControl | null {
  if (!isRecord(value)) return null
  const key = asTrimmedString(value.key ?? value.name ?? value.binding ?? value.field)
  if (!key) return null
  const label = asTrimmedString(value.label) || key
  const type = parseParameterControlType(value.type)
  const options = Array.isArray(value.options)
    ? value.options
        .map(parseParameterControlOption)
        .filter((item): item is ModelParameterControlOption => item !== null)
    : []
  const defaultValue = asControlScalar(value.defaultValue ?? value.default)
  // 边界可以是 0 甚至负数（CFG min=0、denoise 0–1、shift 可负），只有步长必须为正。
  // 此前 min/max 也走 asPositiveNumber，把 0 和负值当非法丢掉，控件就失去了下界。
  const min = asFiniteNumber(value.min) ?? undefined
  const max = asFiniteNumber(value.max) ?? undefined
  const step = asPositiveNumber(value.step) ?? undefined
  const placeholder = asTrimmedString(value.placeholder)
  return {
    key,
    label,
    type: type !== 'image-url' && options.length > 0 ? 'select' : type,
    ...((value.mediaKind === 'image' || value.mediaKind === 'video' || value.mediaKind === 'audio')
      ? { mediaKind: value.mediaKind }
      : {}),
    options: dedupeByValue(options),
    ...(typeof defaultValue !== 'undefined' ? { defaultValue } : {}),
    ...(typeof min === 'number' ? { min } : {}),
    ...(typeof max === 'number' ? { max } : {}),
    ...(typeof step === 'number' ? { step } : {}),
    ...(placeholder ? { placeholder } : {}),
  }
}

export function parseModelParameterControls(meta: unknown): ModelParameterControl[] {
  if (!isRecord(meta)) return []
  const source = Array.isArray(meta.parameterControls)
    ? meta.parameterControls
    : Array.isArray(meta.parameters)
      ? meta.parameters
      : []
  return dedupeByValue(
    source
      .map(parseParameterControl)
      .filter((item): item is ModelParameterControl => item !== null)
      .map((item) => ({ ...item, value: item.key })),
  ).map(({ value: _value, ...item }) => item)
}

/**
 * Contract consumers must not infer a complete declaration from the lenient
 * catalog reader above. A declaration is atomic: exactly one source field is
 * present, every entry parses, and normalized keys are unique.
 */
export function parseModelParameterControlsAtomic(meta: unknown): ModelParameterControl[] | null {
  if (!isRecord(meta)) return null
  const hasParameterControls = Object.prototype.hasOwnProperty.call(meta, 'parameterControls')
  const hasParameters = Object.prototype.hasOwnProperty.call(meta, 'parameters')
  if (hasParameterControls === hasParameters) return null
  const source = hasParameterControls ? meta.parameterControls : meta.parameters
  if (!Array.isArray(source)) return null
  const controls: ModelParameterControl[] = []
  const keys = new Set<string>()
  for (const value of source) {
    if (!isRecord(value)) return null
    if (Object.prototype.hasOwnProperty.call(value, 'type') && parseExplicitParameterControlType(value.type) === null) return null
    if (Object.prototype.hasOwnProperty.call(value, 'mediaKind')
      && value.mediaKind !== 'image' && value.mediaKind !== 'video' && value.mediaKind !== 'audio') return null
    const control = parseParameterControl(value)
    if (!control || keys.has(control.key)) return null
    keys.add(control.key)
    controls.push(control)
  }
  return controls
}

function parseImageAspectRatioOption(value: unknown): ImageModelAspectRatioOption | null {
  if (typeof value === 'string') {
    const normalized = normalizeCompactString(value)
    if (!normalized) return null
    return { value: normalized, label: normalized }
  }
  if (!isRecord(value)) return null
  const aspectRatio = normalizeCompactString(value.value ?? value.aspectRatio ?? value.aspect_ratio)
  if (!aspectRatio) return null
  const label = asTrimmedString(value.label) || aspectRatio
  return {
    value: aspectRatio,
    label,
  }
}

function parseImageSizeOption(value: unknown): ImageModelSizeOption | null {
  if (typeof value === 'string') {
    const normalized = normalizeCompactString(value)
    if (!normalized) return null
    return { value: normalized, label: normalized }
  }
  if (!isRecord(value)) return null
  const size = normalizeCompactString(value.value ?? value.size ?? value.imageSize ?? value.image_size)
  if (!size) return null
  const label = asTrimmedString(value.label) || size
  const priceLabel = asTrimmedString(value.priceLabel ?? value.price)
  return {
    value: size,
    label,
    ...(priceLabel ? { priceLabel } : {}),
  }
}

function parseImageResolutionOption(value: unknown): ImageModelResolutionOption | null {
  if (typeof value === 'string') {
    const normalized = normalizeCompactString(value)
    if (!normalized) return null
    return { value: normalized, label: normalized }
  }
  if (!isRecord(value)) return null
  const resolution = normalizeCompactString(
    value.value ?? value.resolution ?? value.imageResolution ?? value.image_resolution,
  )
  if (!resolution) return null
  const label = asTrimmedString(value.label) || resolution
  const priceLabel = asTrimmedString(value.priceLabel ?? value.price)
  return {
    value: resolution,
    label,
    ...(priceLabel ? { priceLabel } : {}),
  }
}

function parseImageControlBinding(value: unknown): ImageModelControlBinding | null {
  const raw = asTrimmedString(value).toLowerCase()
  if (!raw) return null
  if (raw === 'aspectratio' || raw === 'aspect' || raw === 'ratio') {
    return 'aspectRatio'
  }
  if (raw === 'imagesize' || raw === 'size' || raw === 'outputsize' || raw === 'dimensions') {
    return 'imageSize'
  }
  if (raw === 'resolution' || raw === 'imageresolution' || raw === 'outputresolution') {
    return 'resolution'
  }
  return null
}

function defaultImageControlLabel(binding: ImageModelControlBinding): string {
  if (binding === 'aspectRatio') return i18n.t('runtime.modelCatalog.control.aspectRatio')
  if (binding === 'resolution') return i18n.t('runtime.modelCatalog.control.resolution')
  return i18n.t('runtime.modelCatalog.control.size')
}

function defaultImageControlOptionSource(binding: ImageModelControlBinding): ImageModelControlOptionSource {
  if (binding === 'aspectRatio') return 'aspectRatioOptions'
  if (binding === 'resolution') return 'resolutionOptions'
  return 'imageSizeOptions'
}

function parseImageControlOptionSource(
  value: unknown,
  binding: ImageModelControlBinding,
): ImageModelControlOptionSource {
  const raw = asTrimmedString(value).toLowerCase()
  if (raw === 'aspectratiooptions' || raw === 'aspectratio' || raw === 'ratio') {
    return 'aspectRatioOptions'
  }
  if (raw === 'imagesizeoptions' || raw === 'imagesize' || raw === 'size' || raw === 'outputsize') {
    return 'imageSizeOptions'
  }
  if (raw === 'resolutionoptions' || raw === 'resolution' || raw === 'outputresolution') {
    return 'resolutionOptions'
  }
  return defaultImageControlOptionSource(binding)
}

function parseImageControlConfig(key: string, value: unknown): ImageModelControlConfig | null {
  if (typeof value === 'string') {
    const binding = parseImageControlBinding(value)
    if (!binding) return null
    return {
      key: key || binding,
      label: defaultImageControlLabel(binding),
      binding,
      optionSource: defaultImageControlOptionSource(binding),
    }
  }
  if (!isRecord(value)) return null
  const binding = parseImageControlBinding(value.binding ?? value.field ?? value.modelField ?? key)
  if (!binding) return null
  const label = asTrimmedString(value.label) || defaultImageControlLabel(binding)
  return {
    key: asTrimmedString(value.key) || key || binding,
    label,
    binding,
    optionSource: parseImageControlOptionSource(value.optionSource ?? value.options ?? value.source, binding),
  }
}

function parseImageControlConfigs(root: UnknownRecord): ImageModelControlConfig[] {
  const controlsSource = Array.isArray(root.controls) ? root.controls : []
  const controlsFromArray = controlsSource
    .map((value, index) => parseImageControlConfig(`control_${index + 1}`, value))
    .filter((item): item is ImageModelControlConfig => item !== null)
  if (controlsFromArray.length) {
    return dedupeByValue(controlsFromArray.map((item) => ({ ...item, value: item.key }))).map(
      ({ value: _value, ...rest }) => rest,
    )
  }

  const mappingSource = isRecord(root.controlMappings)
    ? root.controlMappings
    : isRecord(root.controlMap)
      ? root.controlMap
      : null
  if (!mappingSource) return []
  return Object.entries(mappingSource)
    .map(([key, value]) => parseImageControlConfig(key, value))
    .filter((item): item is ImageModelControlConfig => item !== null)
}

/** 旧目录的两个入口共用。自动档只认明列的字面值，半秒不能截断成 0。 */
function parseDurationOption(item: unknown): VideoModelDurationOption | null {
  const option = isRecord(item) ? item : undefined
  const raw = option ? option.value ?? option.duration ?? option.seconds : item
  const automatic = raw === -1 || raw === '-1' || (typeof raw === 'string' && raw.toLowerCase() === 'auto')
  const value = automatic ? raw : asPositiveNumber(raw)
  if (value == null) return null
  const label = asTrimmedString(option?.label) || (automatic ? i18n.t('generationCommon.parameters.auto') : `${value}s`)
  const priceLabel = asTrimmedString(option?.priceLabel ?? option?.price)
  return { value, label, ...(priceLabel ? { priceLabel } : {}) }
}

export function catalogDurations(source: readonly unknown[], preferred: unknown) {
  const durationOptions = dedupeByValue(source.map(parseDurationOption).filter((item): item is VideoModelDurationOption => item !== null))
  const selected = durationOptions.find(item => String(item.value) === String(preferred))?.value
  const positive = asPositiveNumber(preferred)
  // 旧目录没指定默认值时仍以原来的第一档正秒数起步；补全可选项不能替用户改选自动。
  const first = durationOptions[0]?.value
  const fallback = (typeof first === 'string' || first === -1)
    ? durationOptions.find(item => typeof item.value === 'number' && item.value > 0)?.value : undefined
  return { durationOptions, defaultDuration: selected ?? positive ?? fallback }
}

function parseSizeOption(value: unknown): VideoModelSizeOption | null {
  if (typeof value === 'string') {
    const normalized = normalizeCompactString(value)
    if (!normalized) return null
    return { value: normalized, label: normalized }
  }
  if (!isRecord(value)) return null
  const size = normalizeCompactString(value.value ?? value.size)
  if (!size) return null
  const label = asTrimmedString(value.label) || size
  const aspectRatio = asTrimmedString(value.aspectRatio ?? value.aspect_ratio)
  const priceLabel = asTrimmedString(value.priceLabel ?? value.price)
  const orientationRaw = value.orientation ?? value.direction
  const orientation = typeof orientationRaw === 'undefined' ? undefined : normalizeOrientation(orientationRaw)
  return {
    value: size,
    label,
    ...(orientation ? { orientation } : {}),
    ...(aspectRatio ? { aspectRatio } : {}),
    ...(priceLabel ? { priceLabel } : {}),
  }
}

function parseOrientationOption(value: unknown): VideoModelOrientationOption | null {
  if (typeof value === 'string') {
    const normalized = normalizeOrientation(value)
    return {
      value: normalized,
      label:
        normalized === 'portrait'
          ? i18n.t('runtime.modelCatalog.control.portrait')
          : i18n.t('runtime.modelCatalog.control.landscape'),
    }
  }
  if (!isRecord(value)) return null
  const orientationRaw = value.value ?? value.orientation
  if (typeof orientationRaw === 'undefined') return null
  const normalized = normalizeOrientation(orientationRaw)
  const label =
    asTrimmedString(value.label) ||
    (normalized === 'portrait'
      ? i18n.t('runtime.modelCatalog.control.portrait')
      : i18n.t('runtime.modelCatalog.control.landscape'))
  const size = asTrimmedString(value.size).replace(/\s+/g, '')
  const aspectRatio = asTrimmedString(value.aspectRatio ?? value.aspect_ratio)
  return {
    value: normalized,
    label,
    ...(size ? { size } : {}),
    ...(aspectRatio ? { aspectRatio } : {}),
  }
}

function parseResolutionOption(value: unknown): VideoModelResolutionOption | null {
  if (typeof value === 'string') {
    const normalized = normalizeVideoResolution(value)
    if (!normalized) return null
    return { value: normalized, label: normalized }
  }
  if (!isRecord(value)) return null
  const resolution = normalizeVideoResolution(value.value ?? value.resolution)
  if (!resolution) return null
  const label = asTrimmedString(value.label) || resolution
  const priceLabel = asTrimmedString(value.priceLabel ?? value.price)
  return {
    value: resolution,
    label,
    ...(priceLabel ? { priceLabel } : {}),
  }
}

function parseControlBinding(value: unknown): VideoModelControlBinding | null {
  const raw = asTrimmedString(value).toLowerCase()
  if (!raw) return null
  if (raw === 'duration' || raw === 'durationseconds' || raw === 'videoDurationSeconds'.toLowerCase()) {
    return 'durationSeconds'
  }
  if (raw === 'size' || raw === 'videosize' || raw === 'ratio' || raw === 'aspectratio') {
    return 'size'
  }
  if (raw === 'resolution' || raw === 'videoresolution' || raw === 'outputresolution') {
    return 'resolution'
  }
  if (raw === 'orientation' || raw === 'direction') {
    return 'orientation'
  }
  return null
}

function defaultControlLabel(binding: VideoModelControlBinding): string {
  if (binding === 'durationSeconds') return i18n.t('runtime.modelCatalog.control.duration')
  if (binding === 'resolution') return i18n.t('runtime.modelCatalog.control.resolution')
  if (binding === 'orientation') return i18n.t('runtime.modelCatalog.control.orientation')
  return i18n.t('runtime.modelCatalog.control.frame')
}

function defaultControlOptionSource(binding: VideoModelControlBinding): VideoModelControlOptionSource {
  if (binding === 'durationSeconds') return 'durationOptions'
  if (binding === 'resolution') return 'resolutionOptions'
  if (binding === 'orientation') return 'orientationOptions'
  return 'sizeOptions'
}

function parseControlOptionSource(value: unknown, binding: VideoModelControlBinding): VideoModelControlOptionSource {
  const raw = asTrimmedString(value).toLowerCase()
  if (raw === 'durationoptions' || raw === 'duration') return 'durationOptions'
  if (raw === 'resolutionoptions' || raw === 'resolution' || raw === 'outputresolution') {
    return 'resolutionOptions'
  }
  if (raw === 'orientationoptions' || raw === 'orientation') return 'orientationOptions'
  if (raw === 'sizeoptions' || raw === 'size' || raw === 'ratio' || raw === 'aspectratio') {
    return 'sizeOptions'
  }
  return defaultControlOptionSource(binding)
}

function parseControlConfig(key: string, value: unknown): VideoModelControlConfig | null {
  if (typeof value === 'string') {
    const binding = parseControlBinding(value)
    if (!binding) return null
    return {
      key: key || binding,
      label: defaultControlLabel(binding),
      binding,
      optionSource: defaultControlOptionSource(binding),
    }
  }
  if (!isRecord(value)) return null
  const binding = parseControlBinding(value.binding ?? value.field ?? value.modelField ?? key)
  if (!binding) return null
  const label = asTrimmedString(value.label) || defaultControlLabel(binding)
  return {
    key: asTrimmedString(value.key) || key || binding,
    label,
    binding,
    optionSource: parseControlOptionSource(value.optionSource ?? value.options ?? value.source, binding),
  }
}

function parseVideoControlConfigs(root: UnknownRecord): VideoModelControlConfig[] {
  const controlsSource = Array.isArray(root.controls) ? root.controls : []
  const controlsFromArray = controlsSource
    .map((value, index) => parseControlConfig(`control_${index + 1}`, value))
    .filter((item): item is VideoModelControlConfig => item !== null)
  if (controlsFromArray.length)
    return dedupeByValue(controlsFromArray.map((item) => ({ ...item, value: item.key }))).map(
      ({ value: _value, ...rest }) => rest,
    )

  const mappingSource = isRecord(root.controlMappings)
    ? root.controlMappings
    : isRecord(root.controlMap)
      ? root.controlMap
      : null
  if (!mappingSource) return []
  return Object.entries(mappingSource)
    .map(([key, value]) => parseControlConfig(key, value))
    .filter((item): item is VideoModelControlConfig => item !== null)
}

function dedupeByValue<T extends { value: string | number | boolean }>(items: T[]): T[] {
  const seen = new Set<string>()
  return items.filter((item) => {
    const key = String(item.value)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function parseImageModelCatalogConfig(meta: unknown): ImageModelCatalogConfig | null {
  if (!isRecord(meta)) return null
  const root = isRecord(meta.imageOptions)
    ? meta.imageOptions
    : isRecord(meta.imageConfig)
      ? meta.imageConfig
      : isRecord(meta.image)
        ? meta.image
        : meta

  const aspectRatioSource = Array.isArray(root.aspectRatioOptions) ? root.aspectRatioOptions : []
  const imageSizeSource = Array.isArray(root.imageSizeOptions)
    ? root.imageSizeOptions
    : Array.isArray(root.sizeOptions)
      ? root.sizeOptions
      : []
  const resolutionSource = Array.isArray(root.resolutionOptions)
    ? root.resolutionOptions
    : Array.isArray(root.outputResolutionOptions)
      ? root.outputResolutionOptions
      : []

  const aspectRatioOptions = dedupeByValue(
    aspectRatioSource
      .map(parseImageAspectRatioOption)
      .filter((item): item is ImageModelAspectRatioOption => item !== null),
  )
  const imageSizeOptions = dedupeByValue(
    imageSizeSource.map(parseImageSizeOption).filter((item): item is ImageModelSizeOption => item !== null),
  )
  const resolutionOptions = dedupeByValue(
    resolutionSource
      .map(parseImageResolutionOption)
      .filter((item): item is ImageModelResolutionOption => item !== null),
  )

  const defaultAspectRatio = normalizeCompactString(root.defaultAspectRatio ?? root.defaultAspect ?? root.aspectRatio)
  const defaultImageSize = normalizeCompactString(
    root.defaultImageSize ?? root.defaultSize ?? root.imageSize ?? root.image_size,
  )
  const controls = parseImageControlConfigs(root)
  const supportsReferenceImages = asOptionalBoolean(root.supportsReferenceImages)
  const supportsTextToImage = asOptionalBoolean(root.supportsTextToImage)
  const supportsImageToImage = asOptionalBoolean(root.supportsImageToImage)

  if (
    !aspectRatioOptions.length &&
    !imageSizeOptions.length &&
    !resolutionOptions.length &&
    !controls.length &&
    !defaultAspectRatio &&
    !defaultImageSize &&
    typeof supportsReferenceImages === 'undefined' &&
    typeof supportsTextToImage === 'undefined' &&
    typeof supportsImageToImage === 'undefined'
  ) {
    return null
  }

  return {
    ...(defaultAspectRatio ? { defaultAspectRatio } : {}),
    ...(defaultImageSize ? { defaultImageSize } : {}),
    aspectRatioOptions,
    imageSizeOptions,
    resolutionOptions,
    controls,
    ...(typeof supportsReferenceImages === 'boolean' ? { supportsReferenceImages } : {}),
    ...(typeof supportsTextToImage === 'boolean' ? { supportsTextToImage } : {}),
    ...(typeof supportsImageToImage === 'boolean' ? { supportsImageToImage } : {}),
  }
}

export function parseVideoModelCatalogConfig(meta: unknown): VideoModelCatalogConfig | null {
  if (!isRecord(meta)) return null
  const root = isRecord(meta.videoOptions)
    ? meta.videoOptions
    : isRecord(meta.videoConfig)
      ? meta.videoConfig
      : isRecord(meta.video)
        ? meta.video
        : meta

  const durationSource = Array.isArray(root.durationOptions) ? root.durationOptions : []
  const sizeSource = Array.isArray(root.sizeOptions) ? root.sizeOptions : []
  const resolutionSource = Array.isArray(root.resolutionOptions)
    ? root.resolutionOptions
    : Array.isArray(root.outputResolutionOptions)
      ? root.outputResolutionOptions
      : []
  const orientationSource = Array.isArray(root.orientationOptions) ? root.orientationOptions : []

  const { durationOptions, defaultDuration } = catalogDurations(durationSource, root.defaultDurationSeconds ?? root.defaultDuration)
  const sizeOptions = dedupeByValue(
    sizeSource.map(parseSizeOption).filter((item): item is VideoModelSizeOption => item !== null),
  )
  const resolutionOptions = dedupeByValue(
    resolutionSource.map(parseResolutionOption).filter((item): item is VideoModelResolutionOption => item !== null),
  )
  const orientationOptions = dedupeByValue(
    orientationSource.map(parseOrientationOption).filter((item): item is VideoModelOrientationOption => item !== null),
  )

  const defaultSize = normalizeCompactString(root.defaultSize)
  const defaultResolution = normalizeVideoResolution(
    root.defaultResolution ?? root.defaultOutputResolution ?? root.outputResolution,
  )
  const defaultOrientationRaw = root.defaultOrientation
  const defaultOrientation =
    typeof defaultOrientationRaw === 'undefined' ? undefined : normalizeOrientation(defaultOrientationRaw)
  const controls = parseVideoControlConfigs(root)

  if (
    !durationOptions.length &&
    !sizeOptions.length &&
    !resolutionOptions.length &&
    !orientationOptions.length &&
    !controls.length &&
    defaultDuration == null &&
    !defaultSize &&
    !defaultResolution &&
    !defaultOrientation
  ) {
    return null
  }

  return {
    ...(defaultDuration != null ? { defaultDurationSeconds: defaultDuration } : {}),
    ...(defaultSize ? { defaultSize } : {}),
    ...(defaultResolution ? { defaultResolution } : {}),
    ...(defaultOrientation ? { defaultOrientation } : {}),
    durationOptions,
    sizeOptions,
    resolutionOptions,
    orientationOptions,
    controls,
  }
}

export function formatVideoOptionLabel(label: string, priceLabel?: string): string {
  const trimmedLabel = label.trim()
  const trimmedPrice = typeof priceLabel === 'string' ? priceLabel.trim() : ''
  if (!trimmedPrice) return trimmedLabel
  return `${trimmedLabel} ${trimmedPrice}`
}
