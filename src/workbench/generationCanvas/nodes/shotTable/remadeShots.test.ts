import { describe, expect, it } from 'vitest'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../../model/generationCanvasTypes'
import { rowsLeftOut, selectRemadeShots } from './remadeShots'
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
    expect(rowsLeftOut(rows, remade).map(row => row.id)).toEqual(['r1', 'r4'])
  })

  it('别的镜都带着产品图、只有它没带：标出来；谁都没带就不标', () => {
    const nodes = [product, shot('a', 1, ['r1']), shot('b', 2, ['r2'])]
    expect(selectRemadeShots('table', rows, nodes, [carry('a')]).map(item => item.bare)).toEqual([false, true])
    expect(selectRemadeShots('table', rows, nodes, []).map(item => item.bare)).toEqual([false, false])
  })

  it('连着的产品图还没出来也算带着，不误报', () => {
    const waiting = { ...product, status: 'running' as const, result: undefined }
    const [a] = selectRemadeShots('table', rows, [waiting, shot('a', 1, ['r1'])], [{ ...carry('a') }])
    expect(a.references.map(reference => reference.url)).toEqual([null])
  })
})
