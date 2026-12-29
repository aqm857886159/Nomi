import { describe, expect, it } from 'vitest'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { decodeTimelineGenerationNodeDragPayload, encodeTimelineGenerationNodeDragPayload, markTimelineIncomingAssets, readTimelineIncoming, startGenerationNodeDrag } from './timelineDragPayload'

function node(overrides: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode {
  return {
    id: 'node-1',
    kind: 'video',
    title: 'shot',
    position: { x: 0, y: 0 },
    result: { id: 'old-result', type: 'video', url: 'nomi-local://old.mp4', durationSeconds: 5, createdAt: 1 },
    ...overrides,
  }
}

describe('timeline generation node drag payload', () => {
  it('carries nodeId separately so drop handlers can resolve the latest store node', () => {
    const decoded = decodeTimelineGenerationNodeDragPayload(encodeTimelineGenerationNodeDragPayload(node(), 'result-1'))

    expect(decoded?.nodeId).toBe('node-1')
    expect(decoded?.node.id).toBe('node-1')
    expect(decoded?.resultId).toBe('result-1')
  })

  it('keeps compatibility with old payloads that only serialized node.id', () => {
    const decoded = decodeTimelineGenerationNodeDragPayload(JSON.stringify({ kind: 'generationNode', node: node() }))

    expect(decoded?.nodeId).toBe('node-1')
    expect(decoded?.node.id).toBe('node-1')
  })
})

describe('拖着的时候就知道是哪种、多长', () => {
  /** 浏览器拖动途中只给看 types；松手前读不到内容。 */
  const incoming = (start: (data: DataTransfer) => void) => {
    const types: string[] = []
    start({ setData: (type: string) => { types.push(type.toLowerCase()) } } as unknown as DataTransfer)
    return readTimelineIncoming(types)
  }

  it('镜头：种类和时长都在', () => {
    expect(incoming((data) => startGenerationNodeDrag(data, node()))).toEqual({ kind: 'video', seconds: 5 })
  })

  it('素材：存着时长就带上，没存只有种类，图片按落轨的长度', () => {
    expect(incoming((data) => markTimelineIncomingAssets(data, [{ kind: 'audio', durationSeconds: 91.4 }]))).toEqual({ kind: 'audio', seconds: 91.4 })
    expect(incoming((data) => markTimelineIncomingAssets(data, [{ kind: 'video' }]))).toEqual({ kind: 'video' })
    expect(incoming((data) => markTimelineIncomingAssets(data, [{ kind: 'image' }]))).toEqual({ kind: 'image', seconds: 3 })
  })

  it('一次拖好几份：画面接画面，说的是连起来多长；有一份不知道多长就不说', () => {
    const video = { kind: 'video', durationSeconds: 4 } as const
    expect(incoming((data) => markTimelineIncomingAssets(data, [video, { kind: 'audio', durationSeconds: 60 }, { kind: 'image' }]))).toEqual({ kind: 'video', seconds: 7 })
    expect(incoming((data) => markTimelineIncomingAssets(data, [video, { kind: 'video' }]))).toEqual({ kind: 'video' })
  })

  it('时间轴收不了的不亮落点：三维模型、桌面文件、还没出片的镜头', () => {
    expect(incoming((data) => markTimelineIncomingAssets(data, [{ kind: 'model3d' }]))).toBeNull()
    expect(incoming((data) => startGenerationNodeDrag(data, node({ result: undefined })))).toBeNull()
    expect(readTimelineIncoming(['Files', 'text/plain'])).toBeNull()
  })
})
