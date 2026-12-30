import { describe, expect, it } from 'vitest'
import type { LaneCanvasReference, LanePart } from '../../../../electron/shared/agentLane/laneContracts'
import type { GenerationCanvasNode, GenerationNodeResult } from '../../generationCanvas/model/generationCanvasTypes'
import { resolveResidentSelection } from './residentContextSnapshot'
import { sentCanvasMediaSelector } from './sentCanvasMedia'

const image = (versionNo: number): GenerationNodeResult => ({
  id: 'r' + versionNo, type: 'image', versionNo, createdAt: versionNo,
  url: 'nomi-local://asset/frame-' + versionNo, thumbnailUrl: 'nomi-local://asset/thumb-' + versionNo,
})
const reference = (versionNo: number): LaneCanvasReference => ({
  targetId: 'b', title: 'Same name', canvasResult: { resultId: 'r' + versionNo, versionNo },
})
const card = (result: GenerationNodeResult, history: GenerationNodeResult[]): GenerationCanvasNode => ({
  id: 'b', title: 'Renamed', kind: 'image', position: { x: 0, y: 0 }, result, history,
})
const read = (references: LaneCanvasReference[]) => {
  const parts: LanePart[] = references.map((ref, sequence) => ({
    kind: 'user', text: 'Edit this', sequence, entrySeq: sequence + 1, contentIndex: 0, canvasReferences: [ref],
  }))
  const select = sentCanvasMediaSelector(parts, 'project')
  return (nodes: GenerationCanvasNode[], isReady = true, projectId = 'project') =>
    select({ nodes, projectId, isReady })
}

describe('sent canvas chip media', () => {
  it('keeps the subscribed preview stable on drag but publishes a deleted version', () => {
    const sent = reference(2)
    const lookup = read([sent])
    const old = image(2)
    const main = image(3)
    const current = card(main, [main, old])
    const before = lookup([current])
    expect(before.get(sent)).toBe(old.thumbnailUrl)
    const dragged = { ...current, position: { x: 90, y: 150 } }
    expect(lookup([dragged])).toBe(before)
    const deleted = lookup([{ ...dragged, history: [main] }])
    expect(deleted).not.toBe(before)
    expect(deleted.get(sent)).toBeNull()
    expect(lookup([current]).get(sent)).toBe(old.thumbnailUrl)
  })

  it('switches main, deletes one version, undoes deletion and reopens without changing either sent identity', () => {
    const second = reference(2)
    const third = reference(3)
    const old = image(2)
    const main = image(3)
    const other = { ...card(old, [old]), id: 'a', title: second.title }
    const original = card(main, [main, old])
    const lookup = read([second, third])
    expect(lookup([], false).has(second)).toBe(false)
    expect(lookup([original], true, 'different').has(second)).toBe(false)
    expect(lookup([other, original]).get(second)).toBe(old.thumbnailUrl)
    const switched = card(old, [main, old])
    expect(lookup([switched]).get(third)).toBe(main.thumbnailUrl)
    const remaining = lookup([other, card(main, [main])])
    expect(remaining.get(second)).toBeNull()
    expect(remaining.get(third)).toBe(main.thumbnailUrl)
    expect(lookup([other]).get(second)).toBeNull()
    expect(lookup([structuredClone(original)]).get(second)).toBe(old.thumbnailUrl)
    expect(original.result).toBe(main)
    expect(original.history).toEqual([main, old])
  })

  it('never substitutes a different result, another card, an invented number or an unversioned main', () => {
    const ref = reference(2)
    const unversioned = { targetId: 'b', title: 'Legacy' }
    const lookup = read([ref, unversioned])
    for (const changed of [{ ...image(2), id: 'other' }, { ...image(2), versionNo: 3 }, { ...image(2), versionNo: undefined }]) {
      const media = lookup([card(changed, [changed])])
      expect(media.get(ref)).toBeNull()
      expect(media.has(unversioned)).toBe(false)
    }
    const duplicate = card(image(2), [image(2), image(2)])
    expect(lookup([duplicate]).get(ref)).toBeNull()
    const valid = card(image(2), [image(2)])
    expect(lookup([valid, valid]).get(ref)).toBeNull()
    expect(lookup([]).get(unversioned)).toBeNull()
  })

  it('recognizes a freshly dropped asset card whose result has not been backfilled with versionNo yet, and still marks it deleted once removed', () => {
    const droppedResult: GenerationNodeResult = {
      id: 'asset-node-p3-asset-3',
      type: 'image',
      url: 'nomi-local://project/assets/product-3.png',
      thumbnailUrl: 'nomi-local://project/assets/product-3-thumb.jpg',
      createdAt: 1,
    }
    const droppedCard: GenerationCanvasNode = {
      id: 'node-p3',
      title: 'product-3.png',
      kind: 'asset',
      position: { x: 0, y: 0 },
      result: droppedResult,
      history: [droppedResult],
    }
    // 发出前：composer 用 resolveResidentSelection 给这张刚拖进来的图编成第 1 版。
    const selection = resolveResidentSelection({
      canvas: { nodes: [droppedCard], selectedNodeIds: [droppedCard.id], revision: '1' },
    })
    const handle = selection.snapshot.handles[0]!
    const sent: LaneCanvasReference = {
      targetId: handle.targetId,
      title: handle.display.title,
      ...(handle.canvasResult ? { canvasResult: handle.canvasResult } : {}),
    }
    expect(sent).toEqual({ targetId: 'node-p3', title: 'product-3.png', canvasResult: { resultId: droppedResult.id, versionNo: 1 } })

    // 发出后：同一张卡还在画布上（未重开项目、未补写 versionNo），气泡芯片要显示封面而不是判「已删除」。
    const lookup = read([sent])
    expect(lookup([droppedCard]).get(sent)).toBe(droppedResult.thumbnailUrl)
    // 真把卡或这版删掉时，照旧诚实判 null（已删除）。
    expect(lookup([]).get(sent)).toBeNull()
    expect(lookup([{ ...droppedCard, result: undefined, history: [] }]).get(sent)).toBeNull()
  })
})
