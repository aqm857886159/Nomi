import { describe, expect, it } from 'vitest'
import { familyRoom, showModelFamily, splitModelName } from './agentPanelV4ModelLabel'

// 等宽量字：每个字 7，省略号 9。「Cl…」= 23，「Claude」= 42。
const measure = (text: string): number => Array.from(text).reduce((sum, char) => sum + (char === '…' ? 9 : 7), 0)

describe('model button family name', () => {
  it('hides the whole family when the room cannot hold two letters + …, and keeps it one step wider', () => {
    const [family, rest] = splitModelName('Claude Sonnet 5.5')
    const need = measure('Cl…') + 0.5
    expect(showModelFamily(family, rest, need - 0.01, measure)).toBe(false)
    expect(showModelFamily(family, rest, 5.77, measure)).toBe(false)
    expect(showModelFamily(family, rest, need, measure)).toBe(true)
    expect(showModelFamily(family, rest, measure('Claude') + 10, measure)).toBe(true)
  })

  it('keeps a short family whole when it fits even if「two letters + …」would not', () => {
    const [family, rest] = splitModelName('GL 5.3')
    expect(showModelFamily(family, rest, measure('GL') + 0.5, measure)).toBe(true)
    expect(showModelFamily(family, rest, measure('GL') - 1, measure)).toBe(false)
  })

  it('never hides a one-word name or before the row is measured', () => {
    expect(showModelFamily('Kimi', '', 0, measure)).toBe(true)
    expect(showModelFamily('Claude', ' Sonnet 5.5', undefined, measure)).toBe(true)
  })

  it('reads the same room with the family shown or hidden, so the decision cannot flip itself', () => {
    const max = 176
    // 挤：钮 136 里家族名只分到 6；藏起来后钮缩成 130，空档多出 6。
    expect(familyRoom({ family: 6, spare: 0, button: 136 }, max)).toBe(6)
    expect(familyRoom({ family: 0, spare: 6, button: 130 }, max)).toBe(6)
    // 碰上限：钮 176 里家族名分到 10，空档很宽；藏起来后钮 166，空档再宽也只能还给钮 10。
    expect(familyRoom({ family: 10, spare: 80, button: 176 }, max)).toBe(10)
    expect(familyRoom({ family: 0, spare: 90, button: 166 }, max)).toBe(10)
    // 宽：家族名整段在，空档还有富余。
    expect(familyRoom({ family: 42, spare: 50, button: 120 }, max)).toBe(92)
  })
})
