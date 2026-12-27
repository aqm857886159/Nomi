// 「改一块」：在一张出好的图上框一块、写一句，照点下去那一刻的那一版改，原位多一版。
//
// 这里是唯一的主人：框的坐标、哪些模型改得了一块、圈图怎么画、发出去的那次执行长什么样，都从这里来。
// 圈和那句话是这一次运行的输入（`RegionEditRequest`，随运行走），不写进节点：节点自己的提示词、参考、模型一个字不动，
// 所以下一次整张重画照旧，不会带着上次的圈发出去。
import type { ModelOption } from '../../../config/models'
import type { AreaBox } from '../../../../electron/shared/agentCapabilities/areaEdit'
import type { ArchetypeRegionEdit, ModelArchetype } from '../../../../electron/shared/modelArchetypes/types'
import { ASPECT_RATIO_META_KEYS } from '../../../../electron/shared/aspectRatioValue'
import { modesInTask } from '../../../../electron/shared/modelArchetypes/modeForInputs'
import { GENERIC_REFERENCE_KEYS } from '../../../../electron/shared/modelArchetypes/referenceKeys'
import { modelText } from '../../ai/systemPrompt/modelText'
import { getGenerationNodeExecutionKind } from '../model/generationNodeKinds'
import type { GenerationCanvasNode, GenerationNodeResult } from '../model/generationCanvasTypes'
import { resultIdentity } from '../model/nodeResultLifecycle'
import { applyHumanModeChoice } from '../nodes/controls/archetypeMeta'
import { readModeChannelBody, type VendorMappingsReader } from '../nodes/controls/useChannelCreateBody'
import { resolveArchetypeForOption } from '../nodes/nodeModelArchetype'
import { resolveTaskArchetype } from '../runner/catalogTaskResolve'

/** 框的位置，按图的宽高算 0–1：画布放大缩小、换窗口、换张大小不同的图，都是同一块。 */
export type RegionRect = Readonly<{ x: number; y: number; width: number; height: number }>
export type PixelSize = Readonly<{ width: number; height: number }>

/** 一次「改一块」要发的全部：点下去那一刻冻住，之后换主图、改模型、改提示词都不影响它。 */
export type RegionEditRequest = Readonly<{
  source: Readonly<{ resultId: string; url: string } & PixelSize>
  rect: RegionRect
  text: string
  /** 这一次用的模型和参数（写字框里选的，不是节点自己的）。 */
  meta: Readonly<Record<string, unknown>>
  paint: Readonly<Pick<ArchetypeRegionEdit, 'key' | 'paint'> & { url: string }>
}>

/** 一次只要一张；比例固定跟原图（留着卡上选的比例，新旧两版就对不上）；台词只跟着整张画走。 */
const DROPPED_META_KEYS: ReadonlySet<string> = new Set(['n', 'dialogue', ...ASPECT_RATIO_META_KEYS])

/** 框最小占图宽 / 高的这么多：再小连一行小字都圈不住。 */
export const MIN_REGION_SIDE = 0.02

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value))

/** 从按下到松开两点收成一块：往哪个方向拖都行，出界的收回图里；太小（只是点了一下）→ null。 */
export function regionFromDrag(from: Readonly<{ x: number; y: number }>, to: Readonly<{ x: number; y: number }>): RegionRect | null {
  const [left, right] = [clamp(Math.min(from.x, to.x), 0, 1), clamp(Math.max(from.x, to.x), 0, 1)]
  const [top, bottom] = [clamp(Math.min(from.y, to.y), 0, 1), clamp(Math.max(from.y, to.y), 0, 1)]
  const rect = { x: left, y: top, width: right - left, height: bottom - top }
  return rect.width >= MIN_REGION_SIDE && rect.height >= MIN_REGION_SIDE ? rect : null
}

const thousandth = (value: number): number => Math.round(clamp(value, 0, 1) * 1000) / 1000

/** 同一块换成「左上右下」：助手读到的、写回来的都是这个形状（见 `areaEdit.ts`）。 */
export function boxFromRegion(rect: RegionRect): AreaBox {
  return { left: thousandth(rect.x), top: thousandth(rect.y), right: thousandth(rect.x + rect.width), bottom: thousandth(rect.y + rect.height) }
}

export const regionFromBox = (box: AreaBox): RegionRect | null => regionFromDrag({ x: box.left, y: box.top }, { x: box.right, y: box.bottom })

/** 框在原图上的像素：向外取整（宁可多圈一个像素，不把边上那一笔字切掉）。 */
export function regionPixels(rect: RegionRect, size: PixelSize): { x: number; y: number; width: number; height: number } {
  const x = Math.floor(clamp(rect.x, 0, 1) * size.width)
  const y = Math.floor(clamp(rect.y, 0, 1) * size.height)
  return {
    x, y,
    width: Math.max(1, Math.ceil(clamp(rect.x + rect.width, 0, 1) * size.width) - x),
    height: Math.max(1, Math.ceil(clamp(rect.y + rect.height, 0, 1) * size.height) - y),
  }
}

/** 这个档案里「给图改图」的那个方式（放大、拆图层也收图，但它们不听一句话）。 */
export function regionEditModeOf(archetype: ModelArchetype | null | undefined, vendor: string | null = null) {
  return archetype
    ? modesInTask(archetype, { kind: 'image_edit', vendor }).find((mode) => mode.id !== 'upscale' && !mode.layerSplit)
    : undefined
}

/**
 * 这个模型在它所接的那一家能不能只改一块：档案声明收哪张圈图，**并且**这家发出去的请求体真读那个键，**并且**改图没有挂
 * 自定义调用脚本（脚本读不到圈图）。渠道查不到就当不能——点了要花一次钱，宁可说「只能整张改」，也不发出一次没带圈的整张重画。
 */
export function regionEditSpecOf(option: ModelOption | null | undefined, readMappings: VendorMappingsReader): ArchetypeRegionEdit | null {
  if (!option?.vendor) return null
  const archetype = resolveArchetypeForOption(option, { variantId: undefined, modelId: option.modelKey })
  const mode = regionEditModeOf(archetype, option.vendor)
  const spec = archetype?.regionEdit
  if (!spec || !mode || option.customCallScriptModes?.includes(mode.id)) return null
  const wire = readModeChannelBody(option.vendor, option.modelKey || option.value, 'image_edit', mode.id, readMappings)
  return wire?.wireParamKeys.includes(spec.key) ? spec : null
}

/** 放图的卡：自己会出图的，和导进来的素材（素材卡不会出图，改一块借写字框里选的模型）。 */
const holdsPicture = (kind: GenerationCanvasNode['kind']): boolean => kind === 'asset' || getGenerationNodeExecutionKind(kind) === 'image'

/** 这张卡眼下这一版能不能拿来改一块：是放图的卡、当前这一版是图。 */
export function regionEditSourceOf(node: Pick<GenerationCanvasNode, 'kind' | 'result'>): GenerationNodeResult & { url: string } | null {
  const result = node.result
  if (!holdsPicture(node.kind) || result?.type !== 'image' || !result.url?.trim()) return null
  return result as GenerationNodeResult & { url: string }
}

type PaintContext = Pick<CanvasRenderingContext2D, 'fillStyle' | 'strokeStyle' | 'lineWidth' | 'fillRect' | 'clearRect' | 'strokeRect'>

/** 圈图画法，三种各照官方要求（见 `ArchetypeRegionEdit`）。画布刚建好时是全透明的。 */
export function drawRegionPaint(context: PaintContext, paint: ArchetypeRegionEdit['paint'], rect: RegionRect, size: PixelSize): void {
  const box = regionPixels(rect, size)
  if (paint === 'outline') {
    // 线画在框外沿、贴边时收回图里：圈住的内容不被线盖住，四条边也都看得见。
    const line = Math.max(3, Math.round(Math.min(size.width, size.height) * 0.006))
    const [left, top] = [Math.max(line / 2, box.x - line / 2), Math.max(line / 2, box.y - line / 2)]
    const right = Math.min(size.width - line / 2, box.x + box.width + line / 2)
    const bottom = Math.min(size.height - line / 2, box.y + box.height + line / 2)
    context.strokeStyle = '#ff0000'
    context.lineWidth = line
    context.strokeRect(left, top, right - left, bottom - top)
    return
  }
  context.fillStyle = '#000000'
  context.fillRect(0, 0, size.width, size.height)
  if (paint === 'erase') {
    context.clearRect(box.x, box.y, box.width, box.height)
    return
  }
  context.fillStyle = '#ffffff'
  context.fillRect(box.x, box.y, box.width, box.height)
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => (typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('region paint: empty data url')))
    reader.onerror = () => reject(reader.error ?? new Error('region paint: read failed'))
    reader.readAsDataURL(blob)
  })
}

/** 只有几条直边、和原图同尺寸的 PNG，几 KB；异步编码不冻主线程，就地带着走，不落进项目素材。 */
export async function paintToPng(paint: ArchetypeRegionEdit['paint'], rect: RegionRect, size: PixelSize): Promise<string> {
  let blob: Blob | null = null
  if (typeof OffscreenCanvas !== 'undefined') {
    const offscreen = new OffscreenCanvas(size.width, size.height)
    const context = offscreen.getContext('2d')
    if (!context) throw new Error('region paint: no 2d context')
    drawRegionPaint(context, paint, rect, size)
    blob = await offscreen.convertToBlob({ type: 'image/png' })
  } else {
    const canvas = document.createElement('canvas')
    canvas.width = size.width
    canvas.height = size.height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('region paint: no 2d context')
    drawRegionPaint(context, paint, rect, size)
    blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  }
  if (!blob) throw new Error('region paint: png encode failed')
  return blobToDataUrl(blob)
}

/** 给模型的那句话：说清圈的意思、只动哪里。创作者写的原样放进去。 */
export function regionEditPrompt(paint: ArchetypeRegionEdit['paint'], text: string): string {
  return paint === 'outline'
    ? modelText`第一张图上用红框圈出了一块。只改红框圈住的地方：${text}。红框外的一切保持原样，成图里不要留下红框。`
    : modelText`只改蒙版标出的那一块：${text}。蒙版外的一切保持原样。`
}

export type RegionEditBlock = 'no-picture' | 'too-large' | 'too-small'

/** 这张图的大小，这个模型收不收。 */
export function regionEditSizeBlock(spec: ArchetypeRegionEdit, size: PixelSize): 'too-large' | 'too-small' | null {
  const pixels = size.width * size.height
  if (spec.maxSourcePixels && pixels > spec.maxSourcePixels) return 'too-large'
  return spec.minSourcePixels && pixels < spec.minSourcePixels ? 'too-small' : null
}

/** 成图和原图一样大的模型，价按面积落这两档（官方：1024 × 1024 以内算 1K，再大算 2K）。 */
const sourceTier = (size: PixelSize): string => size.width * size.height <= 1024 * 1024 ? '1K' : '2K'

/** 点下去那一刻：把那一版、圈、那句话、模型和参数冻成一次请求。冻不成就说为什么，不退成整张重画。 */
export function freezeRegionEdit(
  input: Readonly<{ node: GenerationCanvasNode; size: PixelSize | null; rect: RegionRect; text: string; meta: Record<string, unknown>; spec: ArchetypeRegionEdit }>,
  render: (paint: ArchetypeRegionEdit['paint'], rect: RegionRect, size: PixelSize) => string,
): RegionEditRequest | RegionEditBlock {
  const { node, size, rect, spec } = input
  const source = regionEditSourceOf(node)
  if (!source || !size) return 'no-picture'
  const block = regionEditSizeBlock(spec, size)
  if (block) return block
  return {
    source: { resultId: resultIdentity(source), url: source.url, width: size.width, height: size.height },
    rect,
    text: input.text.trim(),
    meta: spec.keepsSourceSize ? { ...input.meta, resolution: sourceTier(size) } : input.meta,
    paint: { key: spec.key, paint: spec.paint, url: render(spec.paint, rect, size) },
  }
}

/**
 * 真正去跑的那个节点：身份、位置还是这张卡，输入换成这一次的——源图只有冻住的那一版（必须是第一张，圈图按它对位），
 * 模型和参数用写字框里选的，一次一张，方式固定是「给图改图」（卡上选过「放大」也不跟着走）。节点自己的连线、参考、提示词都不带。
 */
export function regionEditExecutionNode(node: GenerationCanvasNode, request: RegionEditRequest): GenerationCanvasNode {
  const { source, paint, text } = request
  const kept = Object.fromEntries(Object.entries(request.meta).filter(([key]) => !DROPPED_META_KEYS.has(key) && !GENERIC_REFERENCE_KEYS.has(key)))
  const archetype = resolveTaskArchetype(kept)
  const rawVendor = typeof kept.modelVendor === 'string' && kept.modelVendor.trim()
    ? kept.modelVendor.trim()
    : typeof kept.vendor === 'string' && kept.vendor.trim()
      ? kept.vendor.trim()
      : null
  const mode = regionEditModeOf(archetype, rawVendor)
  const meta = archetype && mode ? applyHumanModeChoice(kept, archetype, mode.id) : kept
  return {
    ...node,
    kind: getGenerationNodeExecutionKind(node.kind) === 'image' ? node.kind : 'image',
    prompt: regionEditPrompt(paint.paint, text),
    references: [],
    result: { id: source.resultId, type: 'image', url: source.url, createdAt: 0 },
    meta: { ...meta, referenceImageUrls: [source.url], imageWidth: source.width, imageHeight: source.height },
  }
}

/** 把圈图放进已经建好的那份改图请求：和参考图同一个地方（`archetypeInput`），主进程照参考图上传、照线缆对账。 */
export function withRegionPaint<T extends { extras?: Record<string, unknown> }>(request: T, paint: RegionEditRequest['paint']): T {
  const input = (request.extras?.archetypeInput ?? {}) as Record<string, unknown>
  return { ...request, extras: { ...request.extras, archetypeInput: { ...input, [paint.key]: paint.url } } }
}
