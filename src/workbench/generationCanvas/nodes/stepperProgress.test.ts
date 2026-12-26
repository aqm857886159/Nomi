import { describe, expect, it } from 'vitest'
import { computeGenerationStepperProgress } from './buildContactSheetNode'
import { QUICK_ACTION_META_KEY } from '../quickActions/deriveFromNode'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

const mediaNode = (overrides: Partial<GenerationCanvasNode> = {}): Pick<GenerationCanvasNode, 'kind' | 'status' | 'result' | 'meta'> => ({
  kind: 'image',
  status: 'idle',
  meta: {},
  ...overrides,
})

const completedShot = (id: string): Pick<GenerationCanvasNode, 'kind' | 'status' | 'result' | 'meta'> => mediaNode({
  status: 'success',
  result: { id, type: 'image', url: `nomi-local://asset/p/${id}.png`, createdAt: 1 },
})

describe('computeGenerationStepperProgress (Items 69 & 41/u3-55)', () => {
  it('excludes idle quick-action derived cards and contact-sheet overview cards from inflating the denominator', () => {
    const shot1 = completedShot('s1')
    expect(computeGenerationStepperProgress([shot1])).toBe('1/1')

    const upscaleIdle = mediaNode({
      meta: { [QUICK_ACTION_META_KEY]: { id: 'upscale', sourceNodeId: 's1' } },
    })
    const outpaintIdle = mediaNode({
      meta: { [QUICK_ACTION_META_KEY]: { id: 'outpaint', sourceNodeId: 's1', promptReady: true } },
    })
    const contactSheet = mediaNode({
      status: 'success',
      result: { id: 'contact-sheet-100', type: 'image', url: 'nomi-local://asset/p/sheet.png', createdAt: 2 },
      meta: { source: 'contact-sheet' },
    })
    const legacyContactSheet = mediaNode({
      status: 'idle',
      result: { id: 'contact-sheet-99', type: 'image', url: 'nomi-local://asset/p/old-sheet.png', createdAt: 1 },
    })

    expect(computeGenerationStepperProgress([shot1, upscaleIdle, outpaintIdle, contactSheet, legacyContactSheet])).toBe('1/1')
  })

  it('still counts normal blank generation shots in the denominator and keeps 4/4 when regenerate fails on a good image', () => {
    const shots = [completedShot('s1'), completedShot('s2'), completedShot('s3'), {
      ...completedShot('s4'),
      error: 'No model connected',
    }]
    expect(computeGenerationStepperProgress(shots)).toBe('4/4')

    const normalBlankVideo = mediaNode({ kind: 'video', status: 'idle' })
    expect(computeGenerationStepperProgress([...shots, normalBlankVideo])).toBe('4/5')
  })
})
