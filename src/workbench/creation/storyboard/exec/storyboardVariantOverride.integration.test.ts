// 画布上那张节点换了档位：方案与画布谁说了算、采用和放弃各写回哪里。模型清单走真的（隔壁那份把清单换成了空的）。
import { beforeEach, describe, expect, it } from 'vitest'
import { useWorkbenchStore } from '../../../workbenchStore'
import { useGenerationCanvasStore } from '../../../generationCanvas/store/generationCanvasStore'
import type { PlanShot, StoryboardPlan } from '../../../generationCanvas/agent/storyboardPlan'
import { effectiveShotValue } from '../shotRow/shotRowModel'
import { resolveStoryboardOverride } from './storyboardOverrideActions'

const shot: PlanShot = { index: 3, shotId: 's3', prompt: '傍晚', durationSec: 5, anchorIds: [] }
const plan: StoryboardPlan = { title: '故事', anchors: [], shots: [shot] }
const node = () => useGenerationCanvasStore.getState().nodes[0]
beforeEach(() => {
  useWorkbenchStore.getState().hydrateWorkbenchDocuments([{ id: 'doc', version: 1, title: '故事', contentJson: { type: 'doc', content: [] }, updatedAt: 1 }], 'doc')
  useWorkbenchStore.getState().hydrateStoryboardDesigns({ doc: [{ id: 'design', documentId: 'doc', title: plan.title, plan, committed: false, status: 'draft', sourceDocumentUpdatedAt: 1, createdAt: 1, updatedAt: 1 }] })
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [{ id: 'n3', kind: 'video', title: '第三镜', position: { x: 0, y: 0 }, prompt: '傍晚', meta: { shotId: 's3', storyboardDesignId: 'design' } }], edges: [], groups: [], selectedNodeIds: [] })
})

describe('画布上换了档位', () => {
  const variantOf = () => (node().meta?.archetype as { variantId?: string } | undefined)?.variantId
  const seedance: PlanShot = { ...shot, modelKey: 'doubao-seedance-2.0', modelVendor: 'apimart', modeId: 't2v', variantId: 'mini', params: { resolution: '480p' } }
  const savedVariant = () => useWorkbenchStore.getState().storyboardDesignsByDocumentId.doc[0].plan.shots[0].variantId
  /** 方案里写 `variantId` 那一档，节点按它落好，创作者再在画布上换成标准档。 */
  function pickedStandardOnCanvas(variantId: string | undefined) {
    useWorkbenchStore.getState().setStoryboardPlan({ ...plan, shots: [{ ...seedance, variantId }] }, 'doc', 'design')
    const current = node()
    useGenerationCanvasStore.getState().updateNode('n3', { meta: { ...current.meta, archetype: { ...(current.meta?.archetype as object), variantId: 'standard' } } })
    expect(node().meta?.overriddenFields).toEqual(['variantId'])
    expect(effectiveShotValue({ ...seedance, variantId }, node(), 'variantId')).toBe('standard')
  }

  it('方案改别的，画布上选的档位不动', () => {
    pickedStandardOnCanvas('mini')
    useWorkbenchStore.getState().setStoryboardPlan({ ...plan, shots: [{ ...seedance, prompt: '清晨' }] }, 'doc', 'design')
    expect(node().prompt).toContain('清晨')
    expect(variantOf()).toBe('standard')
  })
  it('采用 = 写进方案', () => {
    pickedStandardOnCanvas('mini')
    resolveStoryboardOverride('n3', 'variantId', 'adopt')
    expect(savedVariant()).toBe('standard')
    expect(variantOf()).toBe('standard')
    expect(node().meta?.overriddenFields).toEqual([])
  })
  it('放弃 = 回到方案写的那一档，参数和方式不动', () => {
    pickedStandardOnCanvas('mini')
    resolveStoryboardOverride('n3', 'variantId', 'discard')
    expect(variantOf()).toBe('mini')
    expect(savedVariant()).toBe('mini')
    expect(node().meta).toMatchObject({ resolution: '480p', archetype: { modeId: 't2v' }, overriddenFields: [] })
  })
  it('方案没写档位：放弃 = 回到这个模型的默认档，不把画布上那一档留下', () => {
    pickedStandardOnCanvas(undefined)
    resolveStoryboardOverride('n3', 'variantId', 'discard')
    expect(variantOf()).toBeUndefined()
    expect(savedVariant()).toBeUndefined()
  })
})
