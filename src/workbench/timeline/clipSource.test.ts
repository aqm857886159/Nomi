import { describe, expect, it } from 'vitest'
import type { GenerationCanvasNode, GenerationNodeResult } from '../generationCanvas/model/generationCanvasTypes'
import { assetSourceId, clipSource, clipSourceNode, clipTake } from './clipSource'

const take = (id: string, extra: Partial<GenerationNodeResult> = {}): GenerationNodeResult => ({ id, type: 'video', url: `nomi-local://asset/p/${id}.mp4`, createdAt: 1, ...extra })
const node: GenerationCanvasNode = { id: 'n1', kind: 'video', title: 'n1', position: { x: 0, y: 0 }, history: [take('old'), take('mid', { providerUrl: 'https://cdn.example.com/mid.mp4' })], result: take('now') }

describe('where a clip comes from', () => {
  it('tells a canvas node from a library asset, and says nothing for clips without a source', () => {
    expect(clipSource({ sourceNodeId: 'n1' })).toEqual({ kind: 'canvas-node', nodeId: 'n1' })
    expect(clipSource({ sourceNodeId: assetSourceId('assets/a:b.mp4') })).toEqual({ kind: 'asset', assetId: 'assets/a:b.mp4' })
    expect(clipSource({ sourceNodeId: '' })).toBeNull()
  })

  it('finds the node only for clips that came from one', () => {
    expect(clipSourceNode({ sourceNodeId: 'n1' }, [node])).toBe(node)
    expect(clipSourceNode({ sourceNodeId: 'asset:n1' }, [node])).toBeUndefined()
    expect(clipSourceNode({ sourceNodeId: 'gone' }, [node])).toBeUndefined()
  })

  it('names the take by its file address, also when only the provider address was kept', () => {
    expect(clipTake({ sourceNodeId: 'n1', url: 'nomi-local://asset/p/old.mp4' }, node)?.id).toBe('old')
    expect(clipTake({ sourceNodeId: 'n1', url: 'https://cdn.example.com/mid.mp4' }, node)?.id).toBe('mid')
    expect(clipTake({ sourceNodeId: 'n1', url: 'nomi-local://asset/p/now.mp4' }, node)?.id).toBe('now')
  })

  it('does not guess: an address no take has is unknown, not the newest take', () => {
    expect(clipTake({ sourceNodeId: 'n1', url: 'nomi-local://asset/p/lost.mp4' }, node)).toBeUndefined()
    expect(clipTake({ sourceNodeId: 'n1' }, node)).toBeUndefined()
  })
})
