import { describe, expect, it } from 'vitest'

import type { StoryboardPatchShotsInput } from './storyboardPatchShots'
import {
  previewStoryboardPatchShots,
  StoryboardPatchShotsError,
} from './storyboardPatchShots'
import type { StoryboardPlan } from './storyboardPlan'
import { hasOpeningGeneratedFrame } from '../../../../electron/shared/storyboard/shotFrames'

const basePlan: StoryboardPlan = {
  title: '雨夜追凶',
  anchors: [],
  shots: [
    { index: 1, shotKind: 'image', durationSec: 5, anchorIds: ['hero'], prompt: '' },
    {
      index: 2,
      shotKind: 'video',
      durationSec: 8,
      anchorIds: ['hero'],
      prompt: '跟拍',
      promptSegments: [{ key: 'shotSize', start: 0, end: 2 }],
      params: { aspect_ratio: '16:9', quality: 'high' },
      modelKey: 'old-model',
      modelVendor: 'old-vendor',
      modeId: 'old-mode',
    },
    { index: 3, durationSec: 5, anchorIds: [], prompt: '远景' },
  ],
}

function input(input: Omit<StoryboardPatchShotsInput, 'operation'>): StoryboardPatchShotsInput {
  return { operation: 'patch_shots', ...input }
}

describe('storyboardPatchShots scoped production coverage', () => {
  it('selects every row and preserves existing fields while applying the narrow patch', () => {
    const result = previewStoryboardPatchShots(basePlan, input({
      select: { kind: 'all' },
      patch: { promptAppend: '雨天', shotKind: 'video', durationSec: 10, aspectRatio: '9:16' },
    }))

    expect(result.changedShotIndexes).toEqual([1, 2, 3])
    expect(result.changedFields).toEqual(['prompt', 'shotKind', 'durationSec', 'aspectRatio'])
    expect(result.nextPlan.shots[0]).toMatchObject({ prompt: '雨天', shotKind: 'video', durationSec: 10, anchorIds: ['hero'] })
    expect(result.nextPlan.shots[1]).toMatchObject({
      prompt: '跟拍，雨天',
      shotKind: 'video',
      durationSec: 10,
      anchorIds: ['hero'],
      params: { aspect_ratio: '9:16', quality: 'high' },
    })
    expect(result.nextPlan.shots[2]).toMatchObject({ prompt: '远景，雨天', durationSec: 10 })
    expect(result.nextPlan.shots[1].modelKey).toBe('old-model')
  })

  it('改镜头类型：模型、供应商、档位一起清；只是同一个模型再点一遍，档位还在', () => {
    const shot = { ...basePlan.shots[1], variantId: 'pro' }
    const plan = { ...basePlan, shots: [shot] }
    const select = { kind: 'all' } as const
    const image = previewStoryboardPatchShots(plan, input({ select, patch: { shotKind: 'image' } })).nextPlan.shots[0]
    expect([image.modelKey, image.modelVendor, image.variantId]).toEqual([undefined, undefined, undefined])

    const patch = { shotKind: 'video' as const, promptAppend: '跟拍', modelKey: 'old-model', modelVendor: 'old-vendor' }
    const same = previewStoryboardPatchShots(plan, input({ select, patch })).nextPlan.shots[0]
    expect(same).toMatchObject({ prompt: '跟拍', params: shot.params, modelKey: 'old-model', variantId: 'pro' })
    const other = previewStoryboardPatchShots(plan, input({ select, patch: { ...patch, modelKey: 'new-model' } })).nextPlan.shots[0]
    expect([other.modelKey, other.variantId]).toEqual(['new-model', undefined])
  })

  it('resets incompatible fields on kind change, keeps the shot’s own aspect, then applies explicit overrides', () => {
    const image = { ...basePlan.shots[1], shotKind: 'image' as const, durationSec: 0 }
    const plan = { ...basePlan, shots: [image] }
    const select = { kind: 'all' } as const
    const video = previewStoryboardPatchShots(plan, input({ select, patch: { shotKind: 'video' } })).nextPlan.shots[0]
    expect(video).toMatchObject({ shotKind: 'video', durationSec: 5 })
    expect(video.modelKey).toBeUndefined()
    expect(video.modelVendor).toBeUndefined()
    expect(video.modeId).toBeUndefined()
    expect(video.params).toEqual({ aspect_ratio: image.params?.aspect_ratio })

    const patch = { shotKind: 'video' as const, durationSec: 9, modelKey: 'movie', modelVendor: 'studio', aspectRatio: '9:16' }
    const explicit = previewStoryboardPatchShots(plan, input({ select, patch })).nextPlan.shots[0]
    expect(explicit).toMatchObject({ shotKind: 'video', durationSec: 9, modelKey: 'movie', modelVendor: 'studio' })
    expect(explicit.params).toEqual({ aspect_ratio: '9:16' })
    expect(explicit.modeId).toBeUndefined()

    const keyed = { ...explicit, frames: [{ id: 'frame-1', source: { kind: 'generate' as const, prompt: '首帧' } }] }
    const keyedPlan = { ...plan, shots: [keyed] }
    const unchanged = previewStoryboardPatchShots(keyedPlan, input({ select, patch: { shotKind: 'video' } }))
    expect(unchanged.nextPlan.shots[0]).toEqual(keyed)
    const back = previewStoryboardPatchShots(keyedPlan, input({ select, patch: { shotKind: 'image' } }))
    expect(hasOpeningGeneratedFrame(back.nextPlan.shots[0])).toBe(false)
    expect(back.nextPlan.shots[0].frames).toEqual(keyed.frames)
    expect(back.nextPlan.shots[0].modelKey).toBeUndefined()
  })

  it.each([
    ['', '雨天'],
    ['街口', '街口，雨天'],
    ['街口雨天', '街口雨天'],
    ['雨天街口', '雨天街口，雨天'],
  ])('replays promptAppend once for "%s"', (prompt, expected) => {
    const plan = { ...basePlan, shots: [{ ...basePlan.shots[0], prompt }] }
    const request = input({ select: { kind: 'all' }, patch: { promptAppend: '雨天' } })
    const first = previewStoryboardPatchShots(plan, request).nextPlan
    expect(first.shots[0].prompt).toBe(expected)
    expect(previewStoryboardPatchShots(first, request).nextPlan).toEqual(first)
  })

  it('deduplicates selected indexes, replaces prompt, and clears prompt segment metadata', () => {
    const result = previewStoryboardPatchShots(basePlan, input({
      select: { kind: 'indexes', indexes: [3, 1, 3] },
      patch: { prompt: '新的镜头提示' },
    }))

    expect(result.changedShotIndexes).toEqual([1, 3])
    expect(result.changedFields).toEqual(['prompt'])
    expect(result.nextPlan.shots[0]).toMatchObject({ prompt: '新的镜头提示', anchorIds: ['hero'] })
    expect(result.nextPlan.shots[0].promptSegments).toBeUndefined()
    expect(result.nextPlan.shots[1]).toEqual(basePlan.shots[1])
    expect(result.nextPlan.shots[2]).toMatchObject({ prompt: '新的镜头提示' })
  })

  it('changes model identity with vendor and clears the prior mode', () => {
    const result = previewStoryboardPatchShots(basePlan, input({
      select: { kind: 'indexes', indexes: [2] },
      patch: { modelKey: 'new-model', modelVendor: 'new-vendor' },
    }))

    expect(result.changedFields).toEqual(['modelKey', 'modelVendor'])
    expect(result.nextPlan.shots[1]).toMatchObject({ modelKey: 'new-model', modelVendor: 'new-vendor' })
    expect(result.nextPlan.shots[1].modeId).toBeUndefined()
    expect(result.nextPlan.shots[0]).toEqual(basePlan.shots[0])
  })

  it('fails closed for an empty plan, empty index selection, and out-of-range rows', () => {
    expect(() => previewStoryboardPatchShots(
      { ...basePlan, shots: [] },
      input({ select: { kind: 'all' }, patch: { promptAppend: '不可落地' } }),
    )).toThrowError(StoryboardPatchShotsError)
    expect(() => previewStoryboardPatchShots(
      { ...basePlan, shots: [] },
      input({ select: { kind: 'all' }, patch: { promptAppend: '不可落地' } }),
    )).toThrow(/没有可修改的镜头/)

    expect(() => previewStoryboardPatchShots(
      basePlan,
      input({ select: { kind: 'indexes', indexes: [] } as never, patch: { promptAppend: '无选中' } }),
    )).toThrow(/没有可修改的镜头/)

    expect(() => previewStoryboardPatchShots(
      basePlan,
      input({ select: { kind: 'indexes', indexes: [1.5] }, patch: { promptAppend: '非法镜号' } }),
    )).toThrowError(StoryboardPatchShotsError)

    expect(() => previewStoryboardPatchShots(
      basePlan,
      input({ select: { kind: 'indexes', indexes: [4] }, patch: { promptAppend: '越界' } }),
    )).toThrow(/镜号 4 超出范围/)
  })
})
