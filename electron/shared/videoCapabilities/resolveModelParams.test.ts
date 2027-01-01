import { describe, expect, it } from 'vitest'
import { parametersAfterEdit, parametersAfterModelSwitch, parametersAfterModeSwitch, parametersForPlannedNode, plannedShotDuration, reviewShotParameters } from './resolveModelParams'
import type { ModelParameterControl } from './types'

const controls: ModelParameterControl[] = [
  { key: 'duration', label: 'Duration', type: 'number', min: 4, max: 15, defaultValue: 6, options: [] },
  { key: 'quality', label: 'Quality', type: 'select', defaultValue: '720p', options: [{ value: '720p', label: '720p' }] },
  { key: 'steps', label: 'Steps', type: 'select', defaultValue: 5, options: [{ value: 5, label: '5' }] },
  { key: 'sound', label: 'Sound', type: 'boolean', defaultValue: false, options: [] },
  { key: 'optional', label: 'Optional', type: 'select', options: [{ value: 'yes', label: 'yes' }] },
]
const range = { min: 4, max: 15 }

describe('resolveModelParams / existing policies', () => {
  it('uses the nearest available value without filling absent keys or changing unrelated meta', () => {
    const previousParams = { duration: 20, steps: '5', optional: 'bad', keep: 1 }
    const result = parametersAfterEdit(controls, previousParams)
    expect(result.params).toEqual({ duration: 15, steps: 5, keep: 1 })
    // 存的 '5' 经值门就是档位 5：同一个值换成内部类型，不算「被改成默认」。
    expect(result.changes.map(change => change.key)).toEqual(['duration', 'optional'])
    expect(previousParams).toEqual({ duration: 20, steps: '5', optional: 'bad', keep: 1 })
    const valid = { steps: 5 }
    expect(parametersAfterEdit(controls, valid).params).toBe(valid)
  })

  it('breaks ties down even in descending lists and never treats auto as a nearby tier', () => {
    const duration: ModelParameterControl = { key: 'duration', label: 'Duration', type: 'select', defaultValue: 8, autoValue: -1, options: [8, -1, 4].map(value => ({ value, label: String(value) })) }
    for (const [requested, accepted] of [[6, 4], [0, 4], [-1, -1], [15, 8]]) {
      const result = parametersAfterEdit([duration], { duration: requested })
      expect(result.params.duration).toBe(accepted)
    }
  })

  it('a stored "8" on a numeric 5/8 select is the 8 the creator picked, not a reset to the default 5', () => {
    // 修前：严格 includes 判 "8" 不在 [5, 8] 里 → 换成默认 5（行上显示 8、发出 5 的那一类）。"8s" 门不认，照旧按政策换默认。
    const duration: ModelParameterControl = { key: 'duration', label: 'Duration', type: 'select', defaultValue: 5, options: [{ value: 5, label: '5' }, { value: 8, label: '8' }] }
    expect(parametersAfterEdit([duration], { duration: '8' }))
      .toEqual({ params: { duration: 8 }, changes: [] })
    expect(parametersAfterEdit([duration], { duration: '8s' }).params).toEqual({ duration: 5 })
  })

  it('mixed selects from user catalogs keep a value whose number matches an option (Agent and send-review policies)', () => {
    // 主分支按字符串形比，这两条政策下 "5" 和档位 5 算同一档、留着；门里改严格比较后由值门把它落到那一档，不掉成默认。
    const mixed: ModelParameterControl = { key: 'steps', label: 'Steps', type: 'select', defaultValue: 'auto', options: [{ value: 5, label: '5' }, { value: 'auto', label: 'auto' }, { value: 10, label: '10' }] }
    const textFirst: ModelParameterControl = { key: 'frames', label: 'Frames', type: 'select', defaultValue: 'auto', options: [{ value: 'auto', label: 'auto' }, { value: '5', label: '5' }] }
    for (const resolve of [parametersForPlannedNode, reviewShotParameters]) {
      const result = resolve([mixed, textFirst], { steps: '5', frames: 5 })
      expect(result.params).toMatchObject({ steps: 5, frames: '5' })
      expect(result.changes.filter(change => change.reason === 'param.value')).toEqual([])
    }
  })

  it('bounds numeric agent values, admits numeric strings as the declared number, fills defaults and ignores unknown keys', () => {
    const result = parametersForPlannedNode(controls, { duration: 3, steps: '5', quality: null, sound: 'yes', unknown: 1 })
    expect(result.params).toEqual({ duration: 4, quality: '720p', steps: 5, sound: false })
    expect(result.changes.filter(change => change.reason === 'param.value').map(change => change.key)).toEqual(['duration', 'quality', 'sound'])
  })

  it('resets only previous stored keys, fills target defaults, and preserves unrelated meta', () => {
    expect(parametersAfterModelSwitch(controls, { duration: 20, quality: 'bad', old: 1, keep: 2 }, ['duration', 'quality', 'old'].map(key => ({ key, storedKeys: [key], aspect: false }))).params)
      .toEqual({ keep: 2, duration: 6, quality: '720p', steps: 5, sound: false })
  })

  it('uses the new mode default for an old default, keeps explicit values and omits source-follow values', () => {
    const old = [controls[0]!, { ...controls[2]!, options: [5, 8, 10].map(value => ({ value, label: String(value) })) }]
    const next = [{ ...controls[0]!, defaultValue: undefined, omitToFollowSource: true as const }, { ...old[1]!, defaultValue: 8 }]
    expect(parametersAfterModeSwitch(old, next, { duration: 12, steps: '5', keep: 1 })).toEqual({ params: { steps: 8, keep: 1 }, changes: [
      { key: 'duration', from: 12, to: undefined, reason: 'reset', details: {} },
      { key: 'steps', from: '5', to: 8, reason: 'reset', details: {} },
    ] })
    expect(parametersAfterModeSwitch(old, next, { steps: 10, keep: 1 }).params).toEqual({ steps: 10, keep: 1 })
  })

  it('transfers the same selection across a declared mode key change and retires the old key', () => {
    const resolution: ModelParameterControl = { key: 'resolution', label: 'Resolution', type: 'select', options: ['1K', '2K', '4K'].map(value => ({ value, label: value })), defaultValue: '2K' }
    const nextResolution = { ...resolution, key: 'resolution_type', defaultValue: '1K' }
    const duration = controls[0]!
    const nextDuration = { ...duration, key: 'durationSeconds', defaultValue: 4 }
    expect(parametersAfterModeSwitch([resolution, duration], [nextResolution, nextDuration], { resolution: '4K', duration: 12, videoDuration: 17, keep: 1 }).params)
      .toEqual({ resolution_type: '4K', durationSeconds: 12, videoDuration: 17, keep: 1 })
    expect(parametersAfterModeSwitch([resolution, duration], [nextResolution, nextDuration], { resolution: '2K', duration: 6 }).params)
      .toEqual({ resolution_type: '1K', durationSeconds: 4 })
  })

  it('retains an explicit aspect across a shape key change', () => {
    const size: ModelParameterControl = { key: 'size', label: 'Aspect', type: 'select', options: ['1:1', '9:16', '16:9'].map(value => ({ value, label: value })), defaultValue: '1:1' }
    const ratio = { ...size, key: 'ratio', defaultValue: '16:9' }
    expect(parametersAfterModeSwitch([size], [ratio], { size: '1:1', aspect_ratio: '1:1' }, { explicitAspect: true }).params)
      .toEqual({ ratio: '1:1', aspect_ratio: '1:1' })
  })

  it('keeps encoded legacy defaults opaque, including their stored aliases', () => {
    const storedDefaults = { durationSeconds: 5, videoDuration: 5 }
    expect(parametersAfterModelSwitch([{ key: 'length', storedDefaults }], { keep: 1 }).params)
      .toEqual({ keep: 1, durationSeconds: 5, videoDuration: 5 })
    expect(storedDefaults).toEqual({ durationSeconds: 5, videoDuration: 5 })
  })

  it('review preserves issue ordering, scalar gates, unknown keys and duration override', () => {
    const result = reviewShotParameters(controls, { unknown: 1, quality: '4k', duration: 99, sound: 'bad', optional: null }, range, 3)
    expect(result.params).toEqual({ quality: '720p', sound: false, duration: 4 })
    expect(result.changes.map(change => change.reason)).toEqual(['param.unknown', 'param.value', 'param.value', 'duration.clamped'])
    expect(result.changes[0]?.details).toEqual({ key: 'unknown' })
  })

  it.each([Number.NaN, Number.POSITIVE_INFINITY, 3, 20, 7.49, 7.51])('uses existing range semantics for %s', duration => {
    const result = reviewShotParameters(controls, { duration }, range, duration)
    expect(result.params.duration).toBe(Number.isFinite(duration) ? Math.min(15, Math.max(4, Math.round(duration))) : 4)
  })

  it('keeps the shorter tie after replacing integer options with a range', () => {
    for (const limits of [range, { ...range, enum: [7, 8] }]) {
      expect(reviewShotParameters(controls, { duration: 7.5 }, limits, 7.5).params.duration).toBe(7)
    }
  })

  it('keeps review nearest-enum ties and one-sided numeric range behavior', () => {
    const numberControls: ModelParameterControl[] = [
      { key: 'steps', label: 'Steps', type: 'number', options: [{ value: 4, label: '4' }, { value: 8, label: '8' }], defaultValue: 4 },
      { key: 'count', label: 'Count', type: 'number', options: [], min: 2 },
    ]
    const result = reviewShotParameters(numberControls, { steps: 6, count: 1 }, { min: 4, max: 8, enum: [4, 8] }, 6)
    expect(result.params).toEqual({ steps: 4, count: 2, duration: 4 })
  })

  it('places semantic aspect through aspectRatioValue before agent validation', () => {
    const ratio: ModelParameterControl = { key: 'size', label: 'Aspect', type: 'select', options: [{ value: '16:9', label: '16:9' }, { value: '9:16', label: '9:16' }], defaultValue: '16:9' }
    expect(parametersForPlannedNode([ratio], {}, '9:16').params).toEqual({ size: '9:16' })
  })

  it('keeps deterministic planner range at the existing 4–15 seconds', () => {
    expect(plannedShotDuration(1)).toBe(4)
    expect(plannedShotDuration(12)).toBe(12)
    expect(plannedShotDuration(20)).toBe(15)
  })
})
