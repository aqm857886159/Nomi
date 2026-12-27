import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import type { GenerationCanvasState } from '../generationCanvas/store/canvasStoreTypes'
import { isShotNumberedNode } from '../generationCanvas/model/shotNumbering'
import { listStableNodeMediaResults } from '../generationCanvas/model/nodeResultLifecycle'
import { readNodeMediaAspectRatio } from '../generationCanvas/nodes/nodeSizing'

/**
 * 剪辑页左栏「镜头」页签的数据源：画布上**已出片**的镜头。
 *
 * 为什么在剪辑页需要它：剪辑页此前够不着画布——一键拼片只能整体排一次，
 * 之后想单独补一个镜头进成片就没路了（只能切回生成页拖）。
 *
 * 口径：
 * - 只收有产物（result.url）且产物是图/视频的节点——音频不在这里（配乐在最左边的「素材」）。
 * - 镜号直接读 node.shotIndex（存储身份，见 shotNumbering 头注释），**绝不按位置重排自造编号**；
 *   没领号的节点（参考卡/首帧图/非分镜分类）不显示号，但仍可入轨。
 * - 排序：挂在分镜里的镜头按镜号在前；没挂的散卡，视频在前、图片在后（剪的时候先找片子），各自保持原来的先后
 *   （有存储号的按号，没号的按画布 y/x）。存储号每张卡都会自动领，**不等于**归进了分镜。
 */
export type CanvasShotSource = {
  nodeId: string
  /** 内部排序键（画布全局镜号）。**不显示**：给人看的号只来自 storyboardShotLabel（见 `storyboard`）。 */
  shotIndex: number | null
  /** 这个节点挂在哪份分镜的哪一镜（给显示用的编号从这里解析）；没挂 = 没有镜号。 */
  storyboard: { designId: string; shotId: string } | null
  label: string
  mediaType: 'image' | 'video'
  /** 格子封面用（视频优先缩略图，缺则让封面组件自己抽帧）。 */
  thumbnailUrl: string
  url: string
  /** 它自己多宽比多高；画布还没量过就没有。 */
  ratio: number | null
  /** 视频多长；图片没有。 */
  seconds: number | null
  /** 这一镜出过几版。 */
  versions: number
}

function resultMediaType(node: GenerationCanvasNode): 'image' | 'video' | null {
  const type = node.result?.type
  if (type === 'image' || type === 'video') return type
  return null
}

/** 分镜里的镜头 → 散着的视频 → 散着的图片。 */
function shotRank({ storyboard, shotIndex, mediaType }: CanvasShotSource): number {
  if (storyboard && shotIndex !== null) return 0
  return mediaType === 'video' ? 1 : 2
}

export function selectCanvasShotSources(nodes: readonly GenerationCanvasNode[]): CanvasShotSource[] {
  const sources: Array<CanvasShotSource & { y: number; x: number }> = []
  for (const node of nodes) {
    const mediaType = resultMediaType(node)
    if (!mediaType) continue
    const url = typeof node.result?.url === 'string' ? node.result.url.trim() : ''
    if (!url) continue
    const numbered = isShotNumberedNode(node)
    const shotIndex = numbered && typeof node.shotIndex === 'number' ? node.shotIndex : null
    const designId = typeof node.meta?.storyboardDesignId === 'string' ? node.meta.storyboardDesignId : ''
    const shotId = typeof node.meta?.shotId === 'string' ? node.meta.shotId : ''
    sources.push({
      nodeId: node.id,
      shotIndex,
      storyboard: designId && shotId ? { designId, shotId } : null,
      label: node.title?.trim() || '',
      mediaType,
      thumbnailUrl: typeof node.result?.thumbnailUrl === 'string' ? node.result.thumbnailUrl.trim() : '',
      url,
      ratio: readNodeMediaAspectRatio(node),
      seconds: mediaType === 'video' && node.result?.durationSeconds ? node.result.durationSeconds : null,
      versions: listStableNodeMediaResults(node).length,
      y: node.position?.y ?? 0,
      x: node.position?.x ?? 0,
    })
  }
  sources.sort((left, right) => {
    const leftRank = shotRank(left)
    const rightRank = shotRank(right)
    if (leftRank !== rightRank) return leftRank - rightRank
    if (left.shotIndex !== right.shotIndex) return (left.shotIndex ?? Infinity) - (right.shotIndex ?? Infinity)
    if (left.y !== right.y) return left.y - right.y
    if (left.x !== right.x) return left.x - right.x
    return left.nodeId.localeCompare(right.nodeId)
  })
  return sources.map(({ y: _y, x: _x, ...source }) => source)
}

/**
 * Store selector for the preview "Shots" grid (S3 F1 root-cause boundary).
 *
 * WHY THIS EXISTS (P2). `selectCanvasShotSources` sorts un-numbered shots (ref
 * cards / storyboard keyframes / non-`shots`-category media) by live
 * `node.position.y/x`. It therefore MUST read the store's real `state.nodes` —
 * feeding it the position-blind `selectStableCanvasNodes` projection (which
 * reuses a node's pre-drag object across position-only churn) froze the grid
 * order at pre-drag positions forever (S3 REJECT · F1). "A consumer that reads
 * position must not be fed a position-agnostic projection" — so this selector
 * reads `state.nodes` directly.
 *
 * PERF (why we don't simply re-subscribe the raw array). The raw `state.nodes`
 * ref swaps every drag mousemove; subscribing to it would re-render this
 * off-canvas panel on every tick — the exact regression S3 removed. Instead we
 * memoize on the OUTPUT: recompute the source list from the live nodes, but hand
 * back the PREVIOUS array reference whenever the resulting shot list is
 * element-wise unchanged (same ids, order, and display fields). So:
 *  - dragging a numbered shot, or a drag tick that does not reorder the grid →
 *    identical output → `===` previous ref → Zustand's Object.is bails → zero
 *    off-canvas re-render (S3 perf win preserved);
 *  - a drag that actually reorders un-numbered shots (or drag-stop settling) →
 *    a genuinely different list → new ref → the grid re-renders with the new
 *    order (F1 correctness: "order reflects the post-drag position").
 */
type ShotSourcesCache = { sourceRef: readonly GenerationCanvasNode[] | null; result: CanvasShotSource[] }
const shotSourcesCache: ShotSourcesCache = { sourceRef: null, result: [] }

function shotSourcesEqual(a: readonly CanvasShotSource[], b: readonly CanvasShotSource[]): boolean {
  if (a.length !== b.length) return false
  for (let index = 0; index < a.length; index += 1) {
    const left = a[index]
    const right = b[index]
    if (
      left.nodeId !== right.nodeId ||
      left.shotIndex !== right.shotIndex ||
      left.storyboard?.designId !== right.storyboard?.designId ||
      left.storyboard?.shotId !== right.storyboard?.shotId ||
      left.label !== right.label ||
      left.mediaType !== right.mediaType ||
      left.thumbnailUrl !== right.thumbnailUrl ||
      left.url !== right.url ||
      left.ratio !== right.ratio ||
      left.seconds !== right.seconds ||
      left.versions !== right.versions
    ) {
      return false
    }
  }
  return true
}

export function selectCanvasShotSourcesFromStore(
  state: Pick<GenerationCanvasState, 'nodes'>,
): CanvasShotSource[] {
  const nodes = state.nodes
  // Fast path: same source array reference (no store change at all) → reuse.
  if (shotSourcesCache.sourceRef === nodes) return shotSourcesCache.result
  const next = selectCanvasShotSources(nodes)
  shotSourcesCache.sourceRef = nodes
  // Output-stability: keep the previous reference when the visible list is
  // unchanged so a position-only drag tick does not re-render the panel.
  if (!shotSourcesEqual(shotSourcesCache.result, next)) shotSourcesCache.result = next
  return shotSourcesCache.result
}

/** Test-only: reset the selector's output cache so cases don't leak reuse state. */
export function __resetCanvasShotSourcesCacheForTests(): void {
  shotSourcesCache.sourceRef = null
  shotSourcesCache.result = []
}
