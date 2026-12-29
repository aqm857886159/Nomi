import { describe, expect, it } from 'vitest'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../../model/generationCanvasTypes'
import { withShotDropped } from '../../../../../electron/shared/canvas/remake'
import { selectRemadeShots, selectTableRemakeEdges, selectTableRemakeNodes } from './remadeShots'
import type { ShotTableRowView } from './selectShotTableRows'

const rows: ShotTableRowView[] = [1, 2, 3, 4].map(index => ({ id: `r${index}`, index, prompt: '' }))
const shot = (id: string, shotIndex: number, rowIds: string[], extra: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode => ({
  id, kind: 'video', title: id, prompt: id, position: { x: 0, y: 0 }, status: 'idle', shotIndex, ...extra,
  meta: { modelKey: 'seedance-2', modelVendor: 'apimart', learnedFrom: { tableNodeId: 'table', rowIds }, ...extra.meta },
})
const product: GenerationCanvasNode = { id: 'product', kind: 'asset', title: '', prompt: '', position: { x: 0, y: 0 }, status: 'success', result: { id: 'p', type: 'image', url: 'nomi-local://p.png', createdAt: 1 } }
const carry = (target: string): GenerationCanvasEdge => ({ id: `e-${target}`, source: 'product', target, mode: 'reference' })

describe('照这条片子拍的新片', () => {
  it('没有哪个节点照着这张表写：空，表和从前一样', () => {
    expect(selectRemadeShots('table', rows, [product, shot('other', 1, ['r1'], { meta: { learnedFrom: { tableNodeId: 'another', rowIds: ['r1'] } } })], [])).toEqual([])
  })

  it('按新片次序排，配上它学的那几镜；自己加的一镜没有原片', () => {
    const remade = selectRemadeShots('table', rows, [shot('b', 2, []), shot('a', 1, ['r3', 'r2', 'gone'])], [])
    expect(remade.map(item => [item.node.id, item.number, item.source.map(row => row.id)])).toEqual([['a', 1, ['r2', 'r3']], ['b', 2, []]])
  })

  it('别的镜都带着产品图、只有它没带：标出来；谁都没带就不标', () => {
    const nodes = [product, shot('a', 1, ['r1']), shot('b', 2, ['r2'])]
    expect(selectRemadeShots('table', rows, nodes, [carry('a')]).map(item => item.bare)).toEqual([false, true])
    expect(selectRemadeShots('table', rows, nodes, []).map(item => item.bare)).toEqual([false, false])
  })

  it('划掉的一镜留在原位、号不变，也不算「没带图」的那一镜', () => {
    const table = { id: 'table', kind: 'shot_table', title: '', prompt: '', position: { x: 0, y: 0 }, meta: withShotDropped({}, 'b', true) } as GenerationCanvasNode
    const nodes = [table, product, shot('a', 1, ['r1']), shot('b', 2, ['r2']), shot('c', 3, [])]
    const remade = selectRemadeShots('table', rows, nodes, [carry('a')])
    expect(remade.map(item => [item.number, item.dropped, item.unshot, item.bare])).toEqual([[1, false, true, false], [2, true, true, false], [3, false, true, true]])
  })

  it('秒数按片子里占多久算，不按拍了多久；@ 的参考写它的名字', () => {
    const url = 'nomi-local://p.png'
    const named = { ...product, title: '知时' }
    const [a] = selectRemadeShots('table', rows, [named, shot('a', 1, ['r1'], { prompt: `@[asset:${encodeURIComponent(url)}] 立在台面上`, meta: { duration: 4, learnedFrom: { tableNodeId: 'table', rowIds: ['r1'], seconds: 2.5 } } })], [carry('a')])
    expect([a.duration, a.text, a.references.map(reference => reference.name)]).toEqual([2.5, '知时 立在台面上', ['知时']])
  })

  it('这一镜的静帧单独放，不冒充产品图：只连了静帧的一镜照样提醒没带图；算钱时静帧和它照着的人物图都在', () => {
    const still = { id: 'still', kind: 'image', title: '', prompt: '第一眼', position: { x: 0, y: 0 }, status: 'idle', meta: { anchorKind: 'frame' } } as GenerationCanvasNode
    const edges = [carry('a'), carry('still'), { id: 'e-still', source: 'still', target: 'b', mode: 'reference' as const }]
    const remade = selectRemadeShots('table', rows, [product, still, shot('a', 1, ['r1']), shot('b', 2, ['r2'])], edges)
    expect(remade.map(item => [item.still?.id, item.references.length, item.bare, item.pictures])).toEqual([[undefined, 1, false, ['product']], ['still', 0, true, ['still', 'product']]])
  })

  it('连着的产品图还没出来也算带着，不误报', () => {
    const waiting = { ...product, status: 'running' as const, result: undefined }
    const [a] = selectRemadeShots('table', rows, [waiting, shot('a', 1, ['r1'])], [{ ...carry('a') }])
    expect(a.references.map(reference => reference.url)).toEqual([null])
  })

  it('重拍订阅只收这张表有关的节点与边，无关卡和无关边不进来', () => {
    const table = { id: 'table', kind: 'shot_table', title: '', prompt: '', position: { x: 0, y: 0 }, meta: {} } as GenerationCanvasNode
    const still = { id: 'still', kind: 'image', title: '', prompt: '', position: { x: 0, y: 0 }, status: 'idle', meta: { anchorKind: 'frame' } } as GenerationCanvasNode
    const unrelated = { id: 'unrelated', kind: 'image', title: '无关卡', prompt: '', position: { x: 0, y: 0 }, status: 'idle' } as GenerationCanvasNode
    const otherShot = shot('other', 1, ['r1'], { meta: { learnedFrom: { tableNodeId: 'another', rowIds: ['r1'] } } })
    const myShot = shot('mine', 1, ['r1'])
    const edges: GenerationCanvasEdge[] = [
      carry('still'),
      { id: 'e-still-to-mine', source: 'still', target: 'mine', mode: 'reference' },
      { id: 'e-other', source: 'unrelated', target: 'other', mode: 'reference' },
    ]
    const allNodes = [table, product, still, myShot, unrelated, otherShot]
    expect(selectTableRemakeNodes('table', allNodes, edges).map(item => item.id)).toEqual(['table', 'product', 'still', 'mine'])
    expect(selectTableRemakeEdges('table', allNodes, edges).map(edge => edge.id)).toEqual(['e-still', 'e-still-to-mine'])
    expect(selectTableRemakeNodes('empty-table', allNodes, edges)).toEqual([])
    expect(selectTableRemakeEdges('empty-table', allNodes, edges)).toEqual([])
  })
})
