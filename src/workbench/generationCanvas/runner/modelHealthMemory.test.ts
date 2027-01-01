// 健康记忆 + 默认选择避让（2026-07-29 批量体检根治）。
// 保证整类不复发：上游挂掉的模型连败两次后必让出「自动默认」位；成功/过期自动回流；绝不空选。
import { beforeEach, describe, expect, it } from 'vitest'
import {
  isModelRecentlyAiling,
  recordModelFailure,
  recordModelSuccess,
  resetModelHealthMemory,
} from './modelHealthMemory'

const HOUR = 60 * 60 * 1000

describe('modelHealthMemory', () => {
  beforeEach(() => resetModelHealthMemory())

  it('连败 1 次不避让，2 次进入避让期', () => {
    recordModelFailure({ modelKey: 'm-a', vendor: null })
    expect(isModelRecentlyAiling({ modelKey: 'm-a', vendor: null })).toBe(false)
    recordModelFailure({ modelKey: 'm-a', vendor: null })
    expect(isModelRecentlyAiling({ modelKey: 'm-a', vendor: null })).toBe(true)
  })

  it('成功清零：恢复默认资格', () => {
    recordModelFailure({ modelKey: 'm-a', vendor: null })
    recordModelFailure({ modelKey: 'm-a', vendor: null })
    recordModelSuccess({ modelKey: 'm-a', vendor: null })
    expect(isModelRecentlyAiling({ modelKey: 'm-a', vendor: null })).toBe(false)
  })

  it('24h 过期自动回流（上游修好无需手动洗白）', () => {
    const now = 1_700_000_000_000
    recordModelFailure({ modelKey: 'm-a', vendor: null }, now)
    recordModelFailure({ modelKey: 'm-a', vendor: null }, now)
    expect(isModelRecentlyAiling({ modelKey: 'm-a', vendor: null }, now + HOUR)).toBe(true)
    expect(isModelRecentlyAiling({ modelKey: 'm-a', vendor: null }, now + 25 * HOUR)).toBe(false)
  })

  it('空/非法 modelKey 全程静默跳过', () => {
    recordModelFailure({ modelKey: '', vendor: null })
    recordModelFailure(undefined)
    recordModelSuccess(null)
    expect(isModelRecentlyAiling({ modelKey: '', vendor: null })).toBe(false)
    expect(isModelRecentlyAiling(undefined)).toBe(false)
  })
})

it('保持同名但不同连接的健康记录独立', () => {
  resetModelHealthMemory()
  const failing = { modelKey: 'gpt-image-2', vendor: 'kie' }
  recordModelFailure(failing)
  recordModelFailure(failing)
  expect(isModelRecentlyAiling(failing)).toBe(true)
  expect(isModelRecentlyAiling({ modelKey: failing.modelKey, vendor: 'apimart' })).toBe(false)
})
