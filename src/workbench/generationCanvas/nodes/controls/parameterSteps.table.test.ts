import { expect, it } from 'vitest'
import { everyBuiltInArchetype } from '../../../../../electron/shared/modelArchetypes/entry'
import { declaredStep, fitsRange } from './parameterPresentation'

// 步长对不上上下限或默认值，滑杆和输入框就一个数都收不进去（音量 0.1–10 默认步长 1 时整个改不动）。
it('every built-in numeric parameter has its bounds and default on the step grid', () => {
  const off = new Set<string>()
  for (const archetype of everyBuiltInArchetype()) {
    for (const mode of archetype.modes) {
      for (const params of [mode.params, ...Object.values(mode.vendorParams ?? {})]) {
        for (const param of params) {
          const { min, max, defaultValue } = param
          if (param.type !== 'number' || param.options.length || min === undefined || max === undefined) continue
          const step = declaredStep(param)
          const marks = [max, ...(typeof defaultValue === 'number' && defaultValue >= min && defaultValue <= max ? [defaultValue] : [])]
          if (step === undefined || marks.some(mark => !fitsRange(mark, { min, max, step } as Parameters<typeof fitsRange>[1]))) {
            off.add(`${archetype.id}.${param.key} ${min}..${max} default ${String(defaultValue)} step ${String(step)}`)
          }
        }
      }
    }
  }
  expect([...off]).toEqual([])
})

// 连续强度（上下限都不超过 1）要是一格吃掉整段，滑杆就剩两个按钮。
it('every built-in unit-interval parameter has at least ten steps', () => {
  const coarse = new Set<string>()
  for (const archetype of everyBuiltInArchetype()) {
    for (const mode of archetype.modes) {
      for (const params of [mode.params, ...Object.values(mode.vendorParams ?? {})]) {
        for (const param of params) {
          const { min, max } = param
          if (param.type !== 'number' || param.options.length || min === undefined || max === undefined) continue
          if (Math.abs(min) > 1 || Math.abs(max) > 1) continue
          const step = declaredStep(param)
          if (step === undefined || (max - min) / step < 10 - 1e-8) coarse.add(`${archetype.id}.${param.key} ${min}..${max} step ${String(step)}`)
        }
      }
    }
  }
  expect([...coarse]).toEqual([])
})
