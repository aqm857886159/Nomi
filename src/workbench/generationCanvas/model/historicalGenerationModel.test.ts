import fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import { historicalGenerationModel } from './historicalGenerationModel'
import type { GenerationCanvasNode, GenerationNodeResult, GenerationNodeRunRecord } from './generationCanvasTypes'

const model = (modelKey: string, vendor: string, time: number, versionNo?: number): GenerationNodeResult => ({
  id: `result-${time}`, type: 'image', createdAt: time, versionNo,
  provenance: { modelKey, provider: vendor, timestamp: time, params: { extras: { modelKey, modelVendor: vendor, archetype: { modeId: 't2i', variantId: 'fast' } } } },
})

const successful = (id: string, time: number, modelKey: string, vendorKey: string, resultIds?: string[]): GenerationNodeRunRecord => ({
  id, status: 'success', startedAt: time, updatedAt: time, attempt: { modelKey, vendorKey }, resultIds,
})

describe('historical generation model addresses', () => {
  it('keeps the last successful exact connection despite a newer failed run and mixed visible versions', () => {
    const old = model('old', 'apimart', 1, 9)
    const chosen = model('gpt-image-2', 'apimart--mini', 3)
    const intermediate = model('intermediate', 'apimart', 2, 11)
    const failed: GenerationNodeRunRecord = { ...successful('failed', 4, 'new', 'openai'), status: 'error' }
    const runs = [failed, successful('chosen', 3, 'gpt-image-2', 'apimart--mini', [chosen.id])]
    const node = { status: 'error' as const, result: old, history: [chosen, intermediate], runs }
    const expected = { modelKey: 'gpt-image-2', modelVendor: 'apimart--mini', modeId: 't2i', variantId: 'fast', source: 'receipt' }
    expect(historicalGenerationModel(node)).toMatchObject(expected)
    expect(historicalGenerationModel({ ...node, result: intermediate, history: [old, chosen], runs: [...runs].reverse() })).toMatchObject(expected)
    expect(historicalGenerationModel({ ...node, history: [old], runs })).toMatchObject({ modelKey: 'gpt-image-2', modelVendor: 'apimart--mini', source: 'receipt' })
    expect(historicalGenerationModel({ runs: [successful('legacy', 3, 'gpt-image-2', 'apimart--mini')], status: 'error' })).toMatchObject({ modelKey: 'gpt-image-2', modelVendor: 'apimart--mini' })
  })

  it('does not assemble a different model and vendor from disagreeing incomplete records', () => {
    const result: GenerationNodeResult = { id: 'result', type: 'image', createdAt: 1, provenance: {
      modelKey: 'older-model', provider: 'openai', timestamp: 1,
      params: { extras: { modelKey: 'newer-model' } },
    } }
    const node = { result, meta: { modelKey: 'newer-model', modelVendor: 'apimart' } }
    expect(historicalGenerationModel(node)).toMatchObject({ modelKey: 'newer-model', modelVendor: undefined, source: 'unknown' })
    expect(historicalGenerationModel({ status: 'success' })).toMatchObject({ source: 'unknown' })
    expect(historicalGenerationModel({ status: 'idle' })).toBeNull()
  })

  it('reads real resaved area-edit receipts and preserves absent identity in the old robot example', () => {
    const fixture = (name: string): GenerationCanvasNode[] => JSON.parse(fs.readFileSync(name, 'utf-8')).payload.generationCanvas.nodes
    const area = fixture('tests/fixtures/old-user-data/projects/v0.25.1-area-edit-resaved/project/.nomi/project.json')
      .find(node => node.status === 'recoverable')!
    const before = structuredClone(area)
    // The second output is a successful area edit using Flare; the older result provenance still names Seedream.
    expect(historicalGenerationModel(area)).toMatchObject({ modelKey: 'gpt-image-2.6-flare', modelVendor: 'apimart', modeId: undefined, source: 'receipt' })
    expect(area).toEqual(before)
    const robot = fixture('tests/fixtures/old-user-data/projects/v0.18.0-robot-example/userData/Nomi Projects/robot-example/.nomi/project.json')
      .find(node => node.kind === 'video')!
    expect(historicalGenerationModel(robot)).toMatchObject({ modelKey: undefined, modelVendor: undefined, source: 'unknown' })
  })
})
