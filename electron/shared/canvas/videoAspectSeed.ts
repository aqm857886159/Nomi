// 渲染层和关着的项目读取同一份画布事实。这里只认输入、档案控件和用户标记，既不取目录也不改图。
import {
  aspectRatioControlKey, aspectRatioParameter, deriveVideoAspectDefault, imageDimensionRatio, isAutoOptionValue,
  normalizeAspectRatioToWH, parseAspectRatioValue, sameAspectRatio, type AspectRatioControlLike, type VideoAspectInputs,
} from '../aspectRatioValue'
import { ASPECT_EXPLICIT_META_KEY } from './aspectExplicit'

type AspectNode = { id: string; kind: string; meta?: Record<string, unknown>; result?: unknown }
type AspectEdge = { source: string; target: string; mode?: string }
export type AspectSeedControl = AspectRatioControlLike & {
  binding?: string
  /** 旧目录控件还要写一组兼容键。普通档案参数只写真实键和画幅别名。 */
  catalogPatch?: (value: string) => Record<string, unknown>
}

function hasImageResult(node: AspectNode): boolean {
  const result = node.result
  return Boolean(result && typeof result === 'object' && 'type' in result && result.type === 'image')
}

/**
 * 节点 meta 上承载画面比例的那个值：按 ASPECT_RATIO_META_KEYS（shared 那一份比例键）顺序，第一个能解析成比例的
 * （非比例的 size 值如 "2K" 跳过）。读不到（未选模型 / 该模型无比例参数）返回 null。
 *
 * 「节点此刻是什么比例」只有这一个读法：画布节点形状（`readNodeAspectRatio`）和生成列表、指向元素、付费卡摘要上印的
 * 那几个字（`generation/list/generationListMediaFacts.readAspect`）都读它。以前后者自己只认 `aspect_ratio`，Seedance 这类
 * 把比例放在 `size` / `ratio` 上的模型，卡上的摘要就漏了比例（2026-10-24，铁律 ⑩ 矩阵改读卡的读口之后抓到）。
 */
export function nodeAspectRatioValue(node: AspectNode | undefined): string | null {
  const meta = node?.meta;
  if (!meta || typeof meta !== "object") return null;
  return aspectRatioParameter(meta, "display") ?? null;
}

/** 节点当前选定的画面比例（数值，宽 / 高）。读法见 `nodeAspectRatioValue`。 */
export function readNodeAspectRatio(node: AspectNode): number | null {
  const value = nodeAspectRatioValue(node);
  return value === null ? null : parseAspectRatioValue(value);
}

/**
 * 这种边算不算「比例规则要看的输入」（首帧 / 尾帧 / 参考；角色参考、风格参考、构图参考不算）。
 * 唯一判据：collectInputAspectRatios 数哪些边、连线时新边要不要触发重算（store/canvasConnectDerivations）都问它。
 */
const INPUT_EDGE_MODES = new Set<string>(["first_frame", "last_frame", "reference"]);
export function isAspectInputEdgeMode(mode: string | undefined): boolean {
  return INPUT_EDGE_MODES.has(String(mode || ""));
}

/** 采集节点已连接输入（首帧/尾帧/参考）的上游比例（可读的）。供 preferredVideoAspect 用。 */
export function collectInputAspectRatios(
  nodeId: string,
  edges: readonly AspectEdge[],
  nodes: readonly AspectNode[],
): number[] {
  return edges
    .filter((e) => e.target === nodeId && isAspectInputEdgeMode(e.mode))
    .map((e) => nodes.find((n) => n.id === e.source))
    .filter((n): n is AspectNode => Boolean(n))
    .map((n) => readNodeAspectRatio(n) ?? (hasImageResult(n)
      ? parseAspectRatioValue(imageDimensionRatio(n.meta?.imageWidth, n.meta?.imageHeight)) : null))
    .filter((r): r is number => r !== null);
}

export const ASPECT_RATIO_ALIAS_KEY = 'aspect_ratio'

export function isAspectSeedControl(control: AspectSeedControl): boolean {
  return control.binding === 'aspectRatio' || aspectRatioControlKey([control]) === control.key
}

export function videoAspectDefaultPatch(
  controls: readonly AspectSeedControl[],
  input: VideoAspectInputs,
  current?: Record<string, unknown>,
): Record<string, unknown> {
  const choice = deriveVideoAspectDefault(controls, input)
  if (!choice || (current && sameAspectRatio(aspectRatioParameter(current, 'display'), choice.preferred))) return {}
  const control = controls.find(item => item.key === choice.key)!
  if (control.catalogPatch) return control.catalogPatch(String(choice.value))
  const patch: Record<string, unknown> = { [control.key]: choice.value }
  if (control.key !== ASPECT_RATIO_ALIAS_KEY) {
    patch[ASPECT_RATIO_ALIAS_KEY] = normalizeAspectRatioToWH(choice.value) ?? normalizeAspectRatioToWH(choice.text) ?? choice.preferred
  }
  return patch
}

export type VideoAspectSeedInput = {
  nodeId: string
  /** 这次手势之后的画布（连线手势：边已经建上）。 */
  nodes: readonly AspectNode[]
  edges: readonly AspectEdge[]
  /** 这个节点此刻（或即将换上的模型）的参数控件。 */
  controls: readonly AspectSeedControl[]
  /** 节点当前 meta（换模型时是换之前的；用来判「明确选过」与「已经是首选」）。 */
  meta: Record<string, unknown>
  /** 当前或即将生效的档案方式（视频编辑 intent=edit 且控件默认 auto 时不套用 16:9/9:16 覆盖）。 */
  mode?: { intent?: string } | null
  /**
   * 明确选过的比例要不要让：连线 / 切方式让（Q2），选模型 / 新卡不让（换模型本来就重铺全部默认值，新卡没有可让的）。
   */
  respectExplicit: boolean
}

/**
 * 视频编辑方式（intent=edit）且比例控件声明默认自动（auto / adaptive = 跟随原视频）：
 * 让位给档案自己的默认，清掉机器此前铺的 16:9 / 9:16（不写成字面 'auto'，删掉输入退回文生时也不会残留非法 'auto'）。
 */
function editModeAutoAspectClearPatch(input: VideoAspectSeedInput): Record<string, unknown> | null {
  if (input.mode?.intent !== 'edit') return null
  for (const control of input.controls) {
    if (!isAspectSeedControl(control)) continue
    if (control.defaultValue === undefined || !isAutoOptionValue(String(control.defaultValue))) return null
    const keys = control.key === 'aspect_ratio' ? [control.key] : [control.key, 'aspect_ratio']
    const alreadyUnsetOrAuto = keys.every((key) => {
      const value = input.meta[key]
      return value === undefined || isAutoOptionValue(String(value))
    })
    if (input.respectExplicit && alreadyUnsetOrAuto) return {}
    const patch: Record<string, unknown> = {}
    for (const key of keys) patch[key] = undefined
    return patch
  }
  return null
}

/** 把 videoAspectSeedPatch 合并进 meta；值为 undefined 的键显式删除，避免留空属性。 */
export function applyVideoAspectSeed(meta: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const entries = Object.entries(patch)
  if (entries.length === 0) return meta
  const next: Record<string, unknown> = { ...meta }
  for (const [key, value] of entries) {
    if (value === undefined) delete next[key]
    else next[key] = value
  }
  return next
}

export function firstFrameResultAspect(source: AspectNode | undefined): string | null {
  if (!source || !hasImageResult(source)) return null
  const { imageWidth, imageHeight } = source.meta ?? {}
  return imageDimensionRatio(typeof imageWidth === 'string' ? Number(imageWidth) : imageWidth,
    typeof imageHeight === 'string' ? Number(imageHeight) : imageHeight)
}

/** 铺视频比例默认值的那一笔 meta patch；不该改（明确选过 / 已经是首选 / 模型没有对应档）→ 空对象。 */
export function videoAspectSeedPatch(input: VideoAspectSeedInput): Record<string, unknown> {
  if (input.respectExplicit && input.meta[ASPECT_EXPLICIT_META_KEY] === true) return {}
  const editClear = editModeAutoAspectClearPatch(input)
  if (editClear !== null) return editClear
  const firstFrame = input.edges.find(edge => edge.target === input.nodeId && edge.mode === 'first_frame')
  const source = firstFrame && input.nodes.find(node => node.id === firstFrame.source)
  const frame = source && (source.kind === 'image' || hasImageResult(source))
    ? firstFrameResultAspect(source) ?? nodeAspectRatioValue(source) : undefined
  const patch = videoAspectDefaultPatch(input.controls, {
    firstFrame: frame,
    otherRatios: collectInputAspectRatios(input.nodeId, frame === undefined ? input.edges : input.edges.filter(edge => edge !== firstFrame), input.nodes),
  }, input.respectExplicit ? input.meta : undefined)
  if (input.respectExplicit && frame !== undefined && Object.entries(patch).every(([key, value]) => input.meta[key] === value)) return {}
  return patch
}
