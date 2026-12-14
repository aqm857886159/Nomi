import { describe, expect, it } from 'vitest'
import type { StoryboardPlan } from '../../../generationCanvas/agent/storyboardPlan'
import { applyShotRowPatch } from './applyShotRowPatch'

const basePlan = (): StoryboardPlan => ({
  title: 'Patch test',
  anchors: [],
  shots: [
    {
      index: 1,
      shotId: 'shot-1',
      shotKind: 'image',
      durationSec: 3,
      anchorIds: [],
      modelKey: 'nano-banana',
      modeId: 'edit',
      prompt: 'Close-up of @Hero and @Props',
      referenceBindings: {
        image_ref: [
          { url: 'nomi-local://asset/p/assets/hero.png', name: 'Hero' },
          { url: 'nomi-local://asset/p/assets/props.png', name: 'Props' },
        ],
      },
    },
  ],
})

describe('applyShotRowPatch', () => {
  it('preserves referenceBindings and promptSegments when prompt is updated in the same patch', () => {
    const plan = basePlan()
    const next = applyShotRowPatch(plan, 0, {
      prompt: 'Close-up of @Hero',
      promptSegments: [{ key: 'shotSize', start: 0, end: 8 }],
      referenceBindings: {
        image_ref: [{ url: 'nomi-local://asset/p/assets/hero.png', name: 'Hero' }],
      },
    })

    expect(next.shots[0]?.prompt).toBe('Close-up of @Hero')
    expect(next.shots[0]?.promptSegments).toEqual([{ key: 'shotSize', start: 0, end: 8 }])
    expect(next.shots[0]?.referenceBindings).toEqual({
      image_ref: [{ url: 'nomi-local://asset/p/assets/hero.png', name: 'Hero' }],
    })
  })

  it('clears referenceBindings when prompt unbinds the last @ chip', () => {
    const plan = basePlan()
    const next = applyShotRowPatch(plan, 0, {
      prompt: 'Empty street',
      referenceBindings: {},
    })

    expect(next.shots[0]?.prompt).toBe('Empty street')
    expect(next.shots[0]?.referenceBindings).toEqual({})
  })

  it('delegates non-prompt patches directly via updateShotAt', () => {
    const plan = basePlan()
    const next = applyShotRowPatch(plan, 0, { durationSec: 8 })
    expect(next.shots[0]?.durationSec).toBe(8)
    expect(next.shots[0]?.referenceBindings?.image_ref).toHaveLength(2)
  })
})
