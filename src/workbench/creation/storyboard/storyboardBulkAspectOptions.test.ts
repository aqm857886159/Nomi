import { expect, it } from 'vitest'
import { NEWAPI_IMAGE_CREATE_OP } from '../../../../electron/catalog/newapiTransport'
import { vendorMappingsReader } from '../../generationCanvas/nodes/controls/useChannelCreateBody'
import type { ModelOption } from '../../../config/models'
import type { StoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import { projectAspectOptions, storyboardBulkAspectOptions } from './storyboardBulkAspectOptions'

it('film aspect retains the catalog intersection, current value, and model-default option', () => {
  const models: ModelOption[] = [
    { value: 'seedance-2-5', modelKey: 'bytedance/seedance-2-5', vendor: 'kie', label: 'Video A', kind: 'video' },
    { value: 'veo-3-1', modelKey: 'veo-3.1', vendor: 'kie', label: 'Video B', kind: 'video' },
  ]
  const plan: StoryboardPlan = { title: 'Film', anchors: [], aspectRatio: '4:3', shots: models.map((model, index) => ({ index: index + 1, shotKind: 'video', durationSec: 5, prompt: 'Shot', anchorIds: [], modelKey: model.modelKey, modelVendor: model.vendor })) }
  const derived = projectAspectOptions(plan, [], models)
  expect(derived).toEqual(['16:9', '9:16'])
  expect(storyboardBulkAspectOptions(derived, '4:3', '自动').map(option => option.value)).toEqual(['', '16:9', '9:16', '4:3'])
  expect(plan.aspectRatio).toBe('4:3')
  expect(plan.shots.every(shot => shot.params === undefined)).toBe(true)
})

it('derives the image choices from the active route without rewriting an old selection', () => {
  const modelKey = 'nano-banana-2'
  const vendor = 'local-image'
  const models: ModelOption[] = [{ value: modelKey, modelKey, vendor, label: modelKey, kind: 'image' }]
  const plan: StoryboardPlan = { title: 'Film', anchors: [], aspectRatio: '4:1', shots: [{
    index: 1, shotKind: 'image', durationSec: 5, prompt: 'Shot', anchorIds: [], modelKey, modelVendor: vendor,
  }] }
  const reader = vendorMappingsReader([{ modelKey, vendorKey: vendor, enabled: true,
    modeId: 't2i', taskKind: 'text_to_image', create: NEWAPI_IMAGE_CREATE_OP }])
  expect(projectAspectOptions(plan, models, [])).toContain('4:1')
  const narrowed = projectAspectOptions(plan, models, [], reader)
  expect(narrowed).toContain('16:9')
  expect(narrowed).not.toContain('4:1')
  expect(storyboardBulkAspectOptions(narrowed, '4:1', '自动')).toContainEqual({ value: '4:1', label: '4:1', disabled: true })
  expect(plan.aspectRatio).toBe('4:1')
})

it('a saved pixel-written film aspect stays selectable next to the ratio it means, and is not rewritten', () => {
  const models: ModelOption[] = [{ value: 'veo3.1', modelKey: 'veo3.1', vendor: 'runway', label: 'Veo', kind: 'video' }]
  const plan: StoryboardPlan = { title: 'Film', anchors: [], aspectRatio: '1280:720', shots: [{
    index: 1, shotKind: 'video', durationSec: 8, prompt: 'Shot', anchorIds: [], modelKey: 'veo3.1', modelVendor: 'runway',
  }] }
  const derived = projectAspectOptions(plan, [], models)
  expect(derived).toEqual(['16:9', '9:16', '1280:720'])
  expect(storyboardBulkAspectOptions(derived, '1280:720', '自动')).toContainEqual({ value: '1280:720', label: '1280:720' })
  expect(plan.aspectRatio).toBe('1280:720')
})

it('自动那一档写当前语言的字，存的值不变', () => {
  expect(storyboardBulkAspectOptions(['adaptive', '16:9'], '', '自动')).toContainEqual({ value: 'adaptive', label: '自动' })
  expect(storyboardBulkAspectOptions(['16:9'], 'auto', 'Auto')).toContainEqual({ value: 'auto', label: 'Auto', disabled: true })
})
