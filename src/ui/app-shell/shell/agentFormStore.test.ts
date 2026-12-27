import { beforeEach, describe, expect, it } from 'vitest'
import {
  AGENT_FORM_DEFAULTS, EDGE_GAP, FLOAT_MIN, carryAgentToCanvas, chooseAgentPlacement, clampRect, collapseAgent, defaultFloatRect, machineHold, openAgent,
  setAgentWindowNarrow, shownForm, useAgentFormStore,
} from './agentFormStore'
import { useAgentFormViewStore } from './agentFormViewStore'

describe('Agent 三形态的几何（10-08 外壳重设计；收起 = 顶栏 Nomi 入口，2026-11-22）', () => {
  it('默认：画布 / 列表收起（顶栏入口）、点开停靠右侧，创作、分镜、预览开着停靠', () => {
    expect(AGENT_FORM_DEFAULTS).toEqual({
      creation: { placement: 'dock', collapsed: false },
      storyboard: { placement: 'dock', collapsed: false },
      generation: { placement: 'dock', collapsed: true },
      preview: { placement: 'dock', collapsed: false },
    })
  })

  it('默认浮窗贴右下、约半屏高，整块在内容区里', () => {
    const area = { width: 1210, height: 760 }
    const rect = defaultFloatRect(area)
    expect(rect.x + rect.width).toBe(area.width - EDGE_GAP)
    expect(rect.y + rect.height).toBe(area.height - EDGE_GAP)
    expect(rect.height).toBeGreaterThanOrEqual(Math.round(area.height * 0.5))
  })

  it('窗口缩小后浮窗被夹回可见区（旧位置在屏外也回得来）', () => {
    const rect = clampRect({ x: 1400, y: 900, width: 400, height: 420 }, { width: 900, height: 600 })
    expect(rect.x + rect.width).toBeLessThanOrEqual(900)
    expect(rect.y + rect.height).toBeLessThanOrEqual(600)
    expect(rect.x).toBeGreaterThanOrEqual(0)
  })

  it('内容区比浮窗最小尺寸还小时，浮窗收到内容区那么大，不出界', () => {
    const rect = clampRect({ x: 0, y: 0, width: 400, height: 420 }, { width: 280, height: 300 })
    expect(rect.width).toBe(280)
    expect(rect.height).toBe(300)
    expect(FLOAT_MIN.width).toBeGreaterThan(280)
  })

})

describe('正聊着切到画布，对话跟过来（2026-12-27）', () => {
  const stored = () => useAgentFormStore.getState().bySurface
  beforeEach(() => {
    useAgentFormStore.setState(useAgentFormStore.getInitialState(), true)
    useAgentFormViewStore.setState(useAgentFormViewStore.getInitialState(), true)
  })

  it('那一页开着、聊过：画布跟着开；没聊过、或那一页收着：画布全宽', () => {
    expect(shownForm('generation')).toBe('collapsed')
    carryAgentToCanvas('creation', true)
    expect(shownForm('generation')).toBe('dock')
    carryAgentToCanvas('creation', false)
    expect(shownForm('generation')).toBe('collapsed')
    collapseAgent('creation')
    carryAgentToCanvas('creation', true)
    expect(shownForm('generation')).toBe('collapsed')
  })

  it('跟过来一个字节不存：连「回到对话」、⌘J 也不把它记成开着', () => {
    const before = stored()
    carryAgentToCanvas('creation', true)
    machineHold('generation', 'collapsed')
    expect(shownForm('generation')).toBe('collapsed')
    openAgent('generation')
    expect(shownForm('generation')).toBe('dock')
    expect(stored()).toBe(before)
    chooseAgentPlacement('generation', 'float')
    expect(shownForm('generation')).toBe('float')
    expect(stored().generation).toMatchObject({ placement: 'float', collapsed: true })
  })

  it('他在画布上一按收起，再切过来还是收着；自己点开才又开着', () => {
    carryAgentToCanvas('creation', true)
    collapseAgent('generation')
    expect(shownForm('generation')).toBe('collapsed')
    carryAgentToCanvas('creation', true)
    expect(shownForm('generation')).toBe('collapsed')
    openAgent('generation')
    expect(shownForm('generation')).toBe('dock')
    expect(stored().generation.collapsed).toBe(false)
  })

  it('窄窗：点开着的浮窗跟过来还是浮窗；下次那边收着就不跟；拉宽回停靠', () => {
    setAgentWindowNarrow(true)
    openAgent('creation')
    carryAgentToCanvas('creation', true)
    expect(shownForm('generation')).toBe('float')
    collapseAgent('creation')
    carryAgentToCanvas('creation', true)
    expect(shownForm('generation')).toBe('collapsed')
    openAgent('creation')
    carryAgentToCanvas('creation', true)
    setAgentWindowNarrow(false)
    expect(shownForm('generation')).toBe('dock')
  })
})
