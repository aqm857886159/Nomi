// 「照这条片子拍的新片」在拆解表里长什么样：哪几个画布节点是照着它的哪几镜写的。
// 新的一镜就是画布上那个节点，这里只把它们按新片次序排到原片旁边，不另存一份——节点改了、删了、撤销回来，表跟着变。
import { canDropShot, isDroppedShot, shotLearnedFrom } from '../../../../../electron/shared/canvas/remake'
import { readShotTable } from '../../../../../electron/shared/canvas/shotTable'
import { isShotStillNode, visualAnchorKindOf } from '../../../../../electron/shared/visualAnchorKind'
import { mentionAsFileName, projectPromptForDisplay } from '../../../../../electron/shared/storyboard/promptMentions'
import { referenceAssetKindForNode, type ReferenceAssetKind } from '../../agent/referenceEdgeCapability'
import { materializationOperationOf } from '../../agent/materializationStamp'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../../model/generationCanvasTypes'
import { carriedReferences, shotsLeftWithoutReferences, type CarriedReference } from '../../model/referenceInputSlots'
import { isPaintedReference } from '../../spend/filmCost'
import { readDurationSeconds } from '../../../generation/list/generationListMediaFacts'
import type { ShotTableRowView } from './selectShotTableRows'

/** 带着的一件参考、它在画布上叫什么（没起名、或直接放进格子里的没有名字），是不是他自己给的（不是这里画出来的）。 */
export type NamedReference = CarriedReference & Readonly<{ name?: string; given: boolean; sourceKind?: ReferenceAssetKind }>

// 入槽种类照旧用于提示词编号。视频接力也占首帧图槽，但它的源不能当产品图补给别的镜。
export function isReferencePicture(reference: NamedReference): boolean {
  return reference.kind === 'image' && (reference.sourceKind ?? reference.kind) === 'image'
}

export function givenPictures(shot: Pick<RemadeShot, 'dropped' | 'references'>): readonly NamedReference[] {
  return shot.dropped ? [] : shot.references.filter((reference) => reference.given && isReferencePicture(reference))
}

export type RemadeShot = Readonly<{
  node: GenerationCanvasNode
  /** 新片里的第几镜（表里写给人看的那个号）；划掉一镜，别的号不变。 */
  number: number
  /** 它照着的那几镜，按原片次序；空 = 原片里没有、自己加的。 */
  source: readonly ShotTableRowView[]
  references: readonly NamedReference[]
  /** 给这一镜画的静帧（它的第一眼）；没写就没有。它不算「带着的参考」：带没带产品图不看它。 */
  still?: GenerationCanvasNode
  /** 为了拍这一镜用到的画布图：它带的参考、它的静帧、静帧照着画的那几张。算钱从这里找要画的图。 */
  pictures: readonly string[]
  /** 提示词里 @ 着的参考换成名字之后，给人读的那一段。 */
  text: string
  /** 这条新片里有名有姓的（人物、产品），整条片子一份：只出声、没露面的那一镜也认得出是谁在说。 */
  cast: readonly string[]
  /** 在新片里占几秒（可能比拍出来的短：多拍的剪掉）。 */
  duration?: number
  /** 助手写在这一镜上的话：第一行砍掉的是什么，第二行最大的改动。 */
  note?: string
  /** 他说「不拍了」。 */
  dropped: boolean
  /** 还没拍过、也不在拍：这时候才能划掉。 */
  unshot: boolean
  /** 新片别的镜带了产品图，它没带图；没有产品图时才按缺参考提醒。 */
  bare: boolean
}>

const NONE: readonly RemadeShot[] = []
const EMPTY_REMAKE_NODES: readonly GenerationCanvasNode[] = Object.freeze([])
const EMPTY_REMAKE_EDGES: readonly GenerationCanvasEdge[] = Object.freeze([])

/** 只取跟这张拆解表的重拍有关的节点（表自身、照它拍的镜、镜的参考与静帧、静帧的参考），供表格收窄订阅。 */
export function selectTableRemakeNodes(
  tableNodeId: string,
  nodes: readonly GenerationCanvasNode[],
  edges: readonly GenerationCanvasEdge[],
): readonly GenerationCanvasNode[] {
  const mineIds = new Set<string>()
  for (const node of nodes) {
    if (shotLearnedFrom(node.meta)?.tableNodeId === tableNodeId) mineIds.add(node.id)
  }
  if (!mineIds.size) return EMPTY_REMAKE_NODES
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const keep = new Set<string>([tableNodeId, ...mineIds])
  const stillIds = new Set<string>()
  for (const edge of edges) {
    if (!mineIds.has(edge.target)) continue
    keep.add(edge.source)
    if (isShotStillNode(byId.get(edge.source))) stillIds.add(edge.source)
  }
  if (stillIds.size) {
    for (const edge of edges) {
      if (stillIds.has(edge.target)) keep.add(edge.source)
    }
  }
  return nodes.filter((node) => keep.has(node.id))
}

/** 只取连到这张拆解表重拍镜头或其静帧上的边：别处改连线不触发这张表重画。 */
export function selectTableRemakeEdges(
  tableNodeId: string,
  nodes: readonly GenerationCanvasNode[],
  edges: readonly GenerationCanvasEdge[],
): readonly GenerationCanvasEdge[] {
  const mineIds = new Set<string>()
  for (const node of nodes) {
    if (shotLearnedFrom(node.meta)?.tableNodeId === tableNodeId) mineIds.add(node.id)
  }
  if (!mineIds.size) return EMPTY_REMAKE_EDGES
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const targets = new Set<string>(mineIds)
  for (const edge of edges) {
    if (mineIds.has(edge.target) && isShotStillNode(byId.get(edge.source))) targets.add(edge.source)
  }
  const kept = edges.filter((edge) => targets.has(edge.target))
  return kept.length ? kept : EMPTY_REMAKE_EDGES
}

/**
 * 「照这条片子拍」这趟流程自己加到画布上的卡：照着拆的每一镜，和同一份方案里给它们画的人、物、静帧。
 * 它们在拆解表里每一镜旁边都列着，画布不用再指一次路。
 * 方案是先画人、后写镜：镜还没写下来那一会儿，画布上有拆好的片子，这几张人物卡就先算这一趟的。
 */
export function remakeFlowNodeIds(nodes: readonly GenerationCanvasNode[]): ReadonlySet<string> {
  const plans = new Map<string, GenerationCanvasNode[]>()
  for (const node of nodes) {
    const plan = materializationOperationOf(node)
    if (plan) plans.set(plan, [...(plans.get(plan) ?? []), node])
  }
  const filmTaken = nodes.some((node) => node.kind === 'shot_table' && Boolean(readShotTable(node.meta)?.rows.length))
  const mine = [...plans.values()].filter((cards) => cards.some((card) => shotLearnedFrom(card.meta))
    || (filmTaken && cards.every((card) => visualAnchorKindOf(card) !== null || isShotStillNode(card))))
  return new Set(mine.flat().map((card) => card.id))
}

/** 同一部新片的镜号由整张表给，划掉的镜仍占原位。对话里的单拍、续拍沿用这个号。 */
function orderedShots(tableNodeId: string, nodes: readonly GenerationCanvasNode[]) {
  const mine = nodes.flatMap((node) => {
    const learned = shotLearnedFrom(node.meta)
    return learned?.tableNodeId === tableNodeId ? [{ node, learned }] : []
  })
  // 新片次序 = 镜头落到画布时拿到的序号，和排进时间轴用的是同一个。
  mine.sort((left, right) => (left.node.shotIndex ?? Number.MAX_SAFE_INTEGER) - (right.node.shotIndex ?? Number.MAX_SAFE_INTEGER))
  return mine.map(({ node, learned }, index) => ({ node, learned, number: index + 1 }))
}

// 对话只读镜号，不逐行重算参考、对白、时长。每版画布里同一张表只排一次。
const numbersByCanvas = new WeakMap<readonly GenerationCanvasNode[], Map<string, number>>()

export function remadeShotNumber(node: GenerationCanvasNode | undefined, nodes: readonly GenerationCanvasNode[]): number | undefined {
  if (node?.kind !== 'video' || !node.meta?.learnedFrom || node.meta.storyboardDesignId !== undefined) return undefined
  let numbers = numbersByCanvas.get(nodes)
  if (!numbers) {
    numbers = new Map()
    numbersByCanvas.set(nodes, numbers)
  }
  if (!numbers.has(node.id)) {
    const learned = shotLearnedFrom(node.meta)
    if (!learned) return undefined
    for (const entry of orderedShots(learned.tableNodeId, nodes)) numbers.set(entry.node.id, entry.number)
  }
  return numbers.get(node.id)
}

export function selectRemadeShots(
  tableNodeId: string,
  rows: readonly ShotTableRowView[],
  nodes: readonly GenerationCanvasNode[],
  edges: readonly GenerationCanvasEdge[],
): readonly RemadeShot[] {
  const mine = orderedShots(tableNodeId, nodes)
  if (!mine.length) return NONE
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const carriedBy = new Map(mine.map(({ node }) => [node.id, carriedReferences(node, nodes, edges)]))
  const cast = [...new Set([...carriedBy.values()].flat().flatMap(({ sourceNodeId }) => {
    const source = sourceNodeId ? byId.get(sourceNodeId) : undefined
    return isShotStillNode(source) ? [] : source?.title?.trim() || []
  }))]
  const shots = mine.map(({ node, learned, number }) => {
    const rowIds = new Set(learned.rowIds)
    const from = (reference: CarriedReference) => reference.sourceNodeId ? byId.get(reference.sourceNodeId) : undefined
    const still = byId.get(edges.find((edge) => edge.target === node.id && isShotStillNode(byId.get(edge.source)))?.source ?? '')
    const carried = carriedBy.get(node.id)!
    const pictures = [...new Set([...carried, ...(still ? [{ sourceNodeId: still.id }, ...carriedReferences(still, nodes, edges)] : [])].flatMap((reference) => reference.sourceNodeId ?? []))]
    const references = carried.filter((reference) => !isShotStillNode(from(reference))).map((reference): NamedReference => {
      const source = from(reference)
      const name = source?.title?.trim()
      const sourceKind = source && referenceAssetKindForNode(source)
      return { ...reference, given: !isPaintedReference(source), ...(name ? { name } : {}), ...(sourceKind ? { sourceKind } : {}) }
    })
    const nameOf = (url: string): string => references.find((reference) => reference.url === url)?.name ?? mentionAsFileName(url)
    const duration = learned.seconds ?? readDurationSeconds(node) ?? undefined
    return {
      node, number, source: rows.filter((row) => rowIds.has(row.id)), references, pictures, cast, ...(still ? { still } : {}),
      text: projectPromptForDisplay(node.prompt ?? '', [], nameOf),
      ...(duration !== undefined ? { duration } : {}), ...(learned.note ? { note: learned.note } : {}),
      dropped: isDroppedShot(node, (id) => byId.get(id)), unshot: canDropShot(node),
    }
  })
  const active = shots.filter((shot) => !shot.dropped)
  const checkPictures = active.some((shot) => givenPictures(shot).length > 0)
  const bare = shotsLeftWithoutReferences(new Map(active.map((shot) => [
    shot.node.id, checkPictures ? shot.references.filter(isReferencePicture) : shot.references,
  ])))
  return shots.map((shot) => ({ ...shot, bare: bare.has(shot.node.id) }))
}
