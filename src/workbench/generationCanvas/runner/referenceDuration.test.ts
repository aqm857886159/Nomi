import { describe, expect, it, vi } from 'vitest'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { resolveGenerationReferences } from './generationReferenceResolver'
import { buildCatalogTaskRequest } from './catalogTaskActions'
import { measureDuration } from '../../../media/measuredReferenceDurations'

// 单测环境里 <video> 读不出时长：探针换成固定的数，量的是哪个地址、量到之后发什么照真的走。
vi.mock('../../../media/videoDurationProbe', () => ({ readVideoDurationSeconds: async () => 6 }))

const kling = 'kling-v4'
const position = { x: 0, y: 0 }
function media(id: string, seconds?: number, type: 'video' | 'audio' = 'video', name = id): GenerationCanvasNode {
  return {
    id, title: id, kind: 'asset', position, meta: { videoDuration: 60, durationSeconds: 60 },
    result: {
      id: 'result-' + id, type, assetId: name, createdAt: 1, durationSeconds: seconds,
      url: 'nomi-local://asset/p/' + name + (type === 'video' ? '.mp4' : '.wav'),
    },
  }
}

function prepare(modelKey: string, modeId: string, connected: GenerationCanvasNode[], unrelated: GenerationCanvasNode[] = []) {
  const target: GenerationCanvasNode = {
    id: 'target', kind: 'video', title: '', prompt: 'A quiet sunrise', position,
    meta: { modelKey, modelVendor: 'apimart', archetype: { id: modelKey, modeId, modeChosenBy: 'human' } },
  }
  const nodes = [...unrelated, ...connected, target]
  const edges = connected.map(({ id }, order) => ({ id: 'e-' + id, source: id, target: target.id, mode: 'reference' as const, order }))
  const references = resolveGenerationReferences(target, { nodes, edges })
  expect(references.archetypeMode?.mode.id).toBe(modeId)
  return () => buildCatalogTaskRequest(target, { references }).request.extras
}

describe('measured media on the exact inputs sent by the canvas', () => {
  it('sums only the retained Kling videos and checks each audio separately', () => {
    const ref = (...sources: GenerationCanvasNode[]) => prepare(kling, 'reference', sources)
    const v = media('v', 15)
    const boundary = ref(v, media('w', 15), media('a', 5, 'audio'), media('b', 30, 'audio'))()
    expect(boundary?.archetypeInput).toMatchObject({ video_urls: [v.result!.url, media('w').result!.url] })
    expect(boundary).not.toHaveProperty('referenceDurations')
    expect(ref(v, media('w', 15.01), media('unknown'))).toThrow(/30/)
    expect(ref(v, media('a', 4.99, 'audio'))).toThrow(/5/)
    expect(ref(v, media('a', 30.01, 'audio'))).toThrow(/30/)
    const many = Array.from({ length: 5 }, (_, index) => media('v' + index, 6))
    expect(ref(...many, media('unused', 45))()?.archetypeInput).toMatchObject({ video_urls: many.map(n => n.result!.url) })
  })

  it('retains a measured duration when a second card for the same video has no receipt', () => {
    const known = media('known', 31, 'video', 'same')
    const oldCopy = media('copy', undefined, 'video', 'same')
    expect(prepare(kling, 'reference', [known, oldCopy])).toThrow(/30/)
    expect(prepare(kling, 'reference', [oldCopy, known])).toThrow(/30/)
  })

  it('refuses a selected video with conflicting measured durations instead of dropping its limit', () => {
    const video = media('v', 31, 'video', 'same')
    const close = media('close', 31.01, 'video', 'same')
    expect(prepare(kling, 'reference', [video, close])).toThrow(/30/)
    expect(prepare(kling, 'reference', [close, video])).toThrow(/30/)
    const conflict = media('conflict', 31.1, 'video', 'same')
    expect(prepare(kling, 'reference', [video, conflict])).toThrow(/时长记录不一致/)
    expect(prepare(kling, 'reference', [conflict, video])).toThrow(/时长记录不一致/)
    expect(prepare(kling, 'reference', [media('near', 29.95, 'video', 'same'), media('limit', 30, 'video', 'same')])).not.toThrow()
  })

  it('measures the original when two records disagree and sends with the measured seconds', async () => {
    const request = prepare(kling, 'reference', [media('two', 5, 'video', 'disputed'), media('other', 8, 'video', 'disputed')])
    const address = media('two', 5, 'video', 'disputed').result!.url!
    expect(request).toThrow(/时长记录不一致/)
    await measureDuration({ address, kind: 'video_ref' })
    expect(request()).toMatchObject({ referenceVideoSeconds: { [address]: 6 } })
  })

  it('keeps the edit minimum separate from extension and the provider’s trimming rule', () => {
    expect(prepare(kling, 'edit', [media('v', 2.99)])).toThrow(/3/)
    expect(prepare(kling, 'edit', [media('v', 3)])).not.toThrow()
    expect(prepare(kling, 'edit', [media('v', 31)])).not.toThrow()
    expect(prepare(kling, 'extend', [media('v', 2)])).not.toThrow()
  })

  it('checks both Omni channels and both source modes against the current result only', () => {
    for (const model of ['gemini-omni-1.2-flash', 'gemini-omni-1.2-flash-ext']) {
      for (const mode of ['edit', 'extend']) {
        expect(prepare(model, mode, [media('v', 15.01)])).toThrow(/15/)
        expect(prepare(model, mode, [media('v', 15)])).not.toThrow()
      }
    }
    const omni = 'gemini-omni-1.2-flash'
    const current = media('v')
    current.history = [media('old', 33).result!]
    expect(prepare(omni, 'edit', [current], [media('other', 45, 'video', 'v')])).not.toThrow()
    expect(prepare(omni, 'edit', [media('bad', Infinity)])).not.toThrow()
    const fallback = media('fallback', 50)
    fallback.history = [media('version', 50).result!]
    fallback.result = undefined
    fallback.kind = 'video'
    expect(prepare(omni, 'edit', [fallback])).not.toThrow()
    const estimated = media('plan', 50)
    delete estimated.result!.assetId
    expect(prepare(omni, 'edit', [estimated])).not.toThrow()
    expect(prepare(omni, 'edit', [media('a', 18), media('copy', 8, 'video', 'a')])).toThrow(/时长记录不一致/)
  })
})
