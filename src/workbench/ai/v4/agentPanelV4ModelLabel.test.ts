import { describe, expect, it } from 'vitest'
import { fullNameFits, modelWithoutFamily, nameRoom } from './agentPanelV4ModelLabel'

const measure = (text: string): number => Array.from(text).length * 7

describe('model button name', () => {
  it('drops the whole family, never part of it, and keeps what tells two models apart', () => {
    expect(['Gemini 4 Neon', 'GPT-6.1 Sol', 'GPT-6.1 Terra', 'DeepSeek V4.1 Flash', 'Claude Sonnet 5.5'].map(modelWithoutFamily))
      .toEqual(['4 Neon', '6.1 Sol', '6.1 Terra', 'V4.1 Flash', 'Sonnet 5.5'])
    expect(['Kimi', 'o5-mini', 'Qwen3.7-Max'].map(modelWithoutFamily)).toEqual(['Kimi', 'o5-mini', 'Qwen3.7-Max'])
  })

  it('writes the full name only when all of it fits', () => {
    const need = measure('Gemini 4 Neon') + 0.5
    expect(fullNameFits('Gemini 4 Neon', need - 0.01, measure)).toBe(false)
    expect(fullNameFits('Gemini 4 Neon', need, measure)).toBe(true)
    expect(fullNameFits('Gemini 4 Neon', undefined, measure)).toBe(true)
  })

  it('reads the same room with the full or the short name, so the decision cannot flip itself', () => {
    const max = 176
    // 挤：钮 126 里名字只分到 84（全名要 91）；换成短的 42 以后钮缩成 84，空档多出 42。
    expect(nameRoom({ name: 84, spare: 0, button: 126 }, max)).toBe(84)
    expect(nameRoom({ name: 42, spare: 42, button: 84 }, max)).toBe(84)
    // 碰上限：空档再宽，钮也只能长到上限。
    expect(nameRoom({ name: 134, spare: 80, button: 176 }, max)).toBe(134)
    expect(nameRoom({ name: 42, spare: 172, button: 84 }, max)).toBe(134)
  })
})
