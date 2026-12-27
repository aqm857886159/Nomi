import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { V4ContextRing } from './AgentPanelV4Context'
import type { ContextUsage } from './agentPanelV4Types'

const labels = { context: 'context', input: 'input', output: 'output', reasoning: 'reasoning', cache: 'cache', threadCost: 'cost', unknown: 'unknown', usedOnly: '{{amount}}' }
const render = (usage: ContextUsage, expanded = false) =>
  renderToStaticMarkup(<V4ContextRing usage={usage} labels={labels} expanded={expanded} />)

describe('V4ContextRing', () => {
  it.each([{}, { max: 200000 }, { input: '0', output: '0', cache: '0', reasoning: labels.unknown, cost: labels.unknown }, { used: 0, max: 200000 }])('omits an empty session %o', (usage) => {
    expect(render(usage)).toBe('')
  })
  it.each([{ used: 1 }, { used: 62400, max: 200000 }, { input: '1' }, { output: '1' }, { reasoning: '1' }, { cache: '1' }, { used: 0, cost: '0.01' }, { cost: 'USD 0.00' }])('shows reported usage %o', (usage) => {
    expect(render(usage)).toContain('data-v4-block="context"')
  })
  it('「现在整理」那一栏只在接了动作时出现；正在整理、助手还在回话时都按不动', () => {
    const words = { remember: 'remember', now: 'tidy now', busy: 'tidying', keepsWords: 'kept', paused: 'paused for now' }
    const withTidy = (state: { busy?: boolean; disabled?: boolean; paused?: boolean }) => renderToStaticMarkup(
      <V4ContextRing usage={{ used: 62400, max: 200000 }} labels={labels} tidy={{ labels: words, onTidy: () => undefined, ...state }} />)
    const buttonOf = (html: string) => /<button[^>]*data-v4-control="tidy-now"[^>]*>.*?<\/button>/s.exec(html)?.[0] ?? ''
    expect(render({ used: 62400, max: 200000 })).not.toContain('tidy-form')
    const idle = buttonOf(withTidy({}))
    expect(idle).toContain(words.now)
    expect(idle).not.toContain('disabled=""')
    const busy = buttonOf(withTidy({ busy: true }))
    expect(busy).toContain(words.busy)
    expect(busy).toContain('disabled=""')
    expect(buttonOf(withTidy({ disabled: true }))).toContain('disabled=""')
    // 暂时停用：钮还在、按不动，底下那行换成为什么；没停就还是原来那句。
    const paused = withTidy({ paused: true })
    expect(buttonOf(paused)).toContain(words.now)
    expect(buttonOf(paused)).toContain('disabled=""')
    expect(paused).toContain(words.paused)
    expect(withTidy({})).not.toContain(words.paused)
  })
  it('preserves the explicitly expanded empty state', () => {
    expect(render({}, true)).toContain('<details')
  })
})
