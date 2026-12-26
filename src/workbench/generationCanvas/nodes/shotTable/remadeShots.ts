// 「照这条片子拍的新片」在拆解表里长什么样：哪几个画布节点是照着它的哪几镜写的。
// 新的一镜就是画布上那个节点，这里只把它们按新片次序排到原片旁边，不另存一份——节点改了、删了、撤销回来，表跟着变。
import { shotLearnedFromSchema } from '../../../../../electron/shared/storyboard/storyboardPlanSchema'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../../model/generationCanvasTypes'
import { carriedReferences, shotsLeftWithoutReferences, type CarriedReference } from '../../model/referenceInputSlots'
import type { ShotTableRowView } from './selectShotTableRows'

export type RemadeShot = Readonly<{
  node: GenerationCanvasNode
  /** 新片里的第几镜（表里写给人看的那个号）。 */
  number: number
  /** 它照着的那几镜，按原片次序；空 = 原片里没有、自己加的。 */
  source: readonly ShotTableRowView[]
  references: readonly CarriedReference[]
  /** 新片别的镜都带了参考，它一件没带：发之前要看得见。 */
  bare: boolean
}>

const NONE: readonly RemadeShot[] = []

export function selectRemadeShots(
  tableNodeId: string,
  rows: readonly ShotTableRowView[],
  nodes: readonly GenerationCanvasNode[],
  edges: readonly GenerationCanvasEdge[],
): readonly RemadeShot[] {
  const mine = nodes.flatMap((node) => {
    if (!node.meta?.learnedFrom) return []
    const learned = shotLearnedFromSchema.safeParse(node.meta.learnedFrom)
    return learned.success && learned.data.tableNodeId === tableNodeId ? [{ node, rowIds: new Set(learned.data.rowIds) }] : []
  })
  if (!mine.length) return NONE
  // 新片次序 = 镜头落到画布时拿到的序号，和排进时间轴用的是同一个。
  mine.sort((left, right) => (left.node.shotIndex ?? Number.MAX_SAFE_INTEGER) - (right.node.shotIndex ?? Number.MAX_SAFE_INTEGER))
  const shots = mine.map(({ node, rowIds }, index) => ({
    node, number: index + 1, source: rows.filter((row) => rowIds.has(row.id)), references: carriedReferences(node, nodes, edges),
  }))
  const bare = shotsLeftWithoutReferences(new Map(shots.map((shot) => [shot.node.id, shot.references])))
  return shots.map((shot) => ({ ...shot, bare: bare.has(shot.node.id) }))
}

/** 原片里没有哪一镜新片照着它拍的那些行。 */
export function rowsLeftOut(rows: readonly ShotTableRowView[], remade: readonly RemadeShot[]): readonly ShotTableRowView[] {
  const used = new Set(remade.flatMap((shot) => shot.source.map((row) => row.id)))
  return rows.filter((row) => !used.has(row.id))
}
