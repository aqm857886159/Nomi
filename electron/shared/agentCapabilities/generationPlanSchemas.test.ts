import { describe, expect, it } from 'vitest'
import { planShotSchema } from '../storyboard/storyboardPlanSchema'
import { storyboardAuthorFieldsSchema, storyboardModelFaceSchema } from './generationPlanSchemas'

const referenceBindings = { image_ref: [{ url: 'nomi-local://asset/p/assets/hero.jpg', anchorId: 'hero' }] }
const autoReferenced = ['hero']
const common = { enabled: true, prompt: 'Hero at dawn', modeId: 'i2i' }
const keyframe = { ...common, modelKey: 'gpt-image-2', modelVendor: 'apimart', params: { n: 1 }, referenceBindings }

describe('storyboard keyframe fields at the editor, host and model boundaries', () => {
  it('retains both auto-reference ledgers in a saved shot, without giving either to an author', () => {
    const shot = { index: 1, prompt: 'Pan', durationSec: 5, anchorIds: ['hero'], autoReferenced, keyframe: { ...keyframe, autoReferenced } }
    expect(planShotSchema.parse(shot)).toEqual(shot)
    for (const schema of [storyboardAuthorFieldsSchema, storyboardModelFaceSchema]) {
      expect(schema.safeParse({ autoReferenced }).success).toBe(false)
      expect(schema.safeParse({ keyframe: { ...common, autoReferenced } }).success).toBe(false)
    }
  })

  it('accepts ordered host bindings and preserves the draft_shots model name and mode', () => {
    expect(storyboardAuthorFieldsSchema.parse({ keyframe })).toEqual({ keyframe })
    const draft = { keyframe: { ...common, model: 'gpt-image-2@apimart' } }
    expect(storyboardModelFaceSchema.parse(draft)).toEqual(draft)
    expect(storyboardModelFaceSchema.safeParse({ keyframe: { ...draft.keyframe, referenceBindings } }).success).toBe(false)
  })
})
