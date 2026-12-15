import { describe, expect, it } from 'vitest'
import { isVisualAnchor } from './storyboard/storyboardPromptCompiler'
import { visualAnchorKindOf, visualAnchorKindOfPlan, VISUAL_ANCHOR_KINDS } from './visualAnchorKind'

describe('视觉锚判定只有一份：计划层与节点层同一个概念的两层', () => {
  it('计划层：角色 / 场景 / 道具算，style 与文本载体不算；与分镜表的 isVisualAnchor 同答案', () => {
    for (const kind of ['character', 'scene', 'prop', 'style'] as const) {
      for (const carrier of ['visual', 'text'] as const) {
        const expected = carrier === 'visual' && kind !== 'style' ? kind : null
        expect(visualAnchorKindOfPlan({ kind, carrier })).toBe(expected)
        expect(isVisualAnchor({ kind, carrier })).toBe(expected !== null)
      }
    }
    expect(visualAnchorKindOfPlan({ kind: 'character' })).toBe('character')
    expect(visualAnchorKindOfPlan(undefined)).toBeNull()
    expect([...VISUAL_ANCHOR_KINDS].sort()).toEqual(['character', 'prop', 'scene'])
  })

  it('节点层：文稿落的道具图（不带 anchorKind）不算视觉锚，Agent 落的道具图（带）才算——这是与计划层唯一的差别（验收 #31）', () => {
    expect(visualAnchorKindOfPlan({ kind: 'prop', carrier: 'visual' })).toBe('prop')
    expect(visualAnchorKindOf({ kind: 'image', meta: { referenceSheet: true } })).toBeNull()
    expect(visualAnchorKindOf({ kind: 'image', meta: { anchorKind: 'prop' } })).toBe('prop')
    expect(visualAnchorKindOf({ kind: 'prop' })).toBeNull()
  })
})
