import { describe, expect, it } from 'vitest'
import { shotLearnedFromSchema } from '../storyboard/shotFields'
import { planShotSchema } from '../storyboard/storyboardPlanSchema'
import { storyboardAuthorFieldsSchema } from './generationPlanSchemas'
import { toPublishedJsonSchema } from './modelVisibleJsonSchema'
import { addShotsSchema, updateShotsSchema } from './verbs/writeVerbs'

const referenceBindings = { image_ref: [{ url: 'nomi-local://asset/p/assets/hero.jpg', anchorId: 'hero' }] }
const autoReferenced = ['hero']
const common = { enabled: true, prompt: 'Hero at dawn', modeId: 'i2i' }
const keyframe = { ...common, modelKey: 'gpt-image-2', modelVendor: 'apimart', params: { n: 1 }, referenceBindings }

describe('storyboard keyframe fields at the editor, host and model boundaries', () => {
  it('keeps the declared descriptions when partial wraps fields that were already optional', () => {
    expect(toPublishedJsonSchema(storyboardAuthorFieldsSchema)).toMatchObject({
      properties: {
        sceneId: { description: planShotSchema.shape.sceneId.description },
        learnedFrom: { description: shotLearnedFromSchema.description },
      },
    })
  })

  it('retains both auto-reference ledgers in a saved shot, without giving either to an author', () => {
    const frameSource = { kind: 'generate' as const, prompt: common.prompt, modeId: common.modeId, modelKey: keyframe.modelKey, modelVendor: keyframe.modelVendor, params: keyframe.params, referenceBindings, autoReferenced }
    const shot = { index: 1, prompt: 'Pan', durationSec: 5, anchorIds: ['hero'], autoReferenced, frames: [{ id: 'frame-1', source: frameSource }] }
    expect(planShotSchema.parse(shot)).toEqual(shot)
    expect(storyboardAuthorFieldsSchema.safeParse({ autoReferenced }).success).toBe(false)
    expect(storyboardAuthorFieldsSchema.safeParse({ keyframe: { ...common, autoReferenced } }).success).toBe(false)
  })

  it('keeps bindings on the host and exposes first-frame prompts and model names to shot writers', () => {
    expect(storyboardAuthorFieldsSchema.parse({ keyframe })).toEqual({ keyframe })
    const firstFrameModel = 'gpt-image-2@apimart'
    const shot = { prompt: 'Pan', firstFramePrompt: common.prompt }
    const draft = { media: 'video', shots: [shot], firstFrameModel }
    const item = { shotId: 's1', firstFramePrompt: common.prompt, firstFrameModel }
    expect(addShotsSchema.parse(draft)).toEqual(draft)
    expect(updateShotsSchema.parse({ items: [item] })).toEqual({ items: [item] })
    for (const extra of [{ autoReferenced }, { keyframe: { ...keyframe, autoReferenced } }, { referenceBindings }]) {
      expect(addShotsSchema.safeParse({ ...draft, shots: [{ ...shot, ...extra }] }).success).toBe(false)
      expect(updateShotsSchema.safeParse({ items: [{ ...item, ...extra }] }).success).toBe(false)
    }
  })
})
