import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { V4ModelPopover } from './AgentPanelV4Composer'
vi.mock('react-i18next', async (importOriginal) => ({ ...(await importOriginal<typeof import('react-i18next')>()), useTranslation: () => ({ t: (key: string) => key }) }))
describe('model popover content flow', () => {
  it('renders all supplied categories without a redundant heading or fixed width', () => {
    const html = renderToStaticMarkup(React.createElement(V4ModelPopover, { rows: ['chat', 'image', 'video'].map(slot => ({ slot, group: slot === 'chat' ? 'agent' as const : 'generation' as const, name: slot, empty: 'unavailable' })) }))
    for (const slot of ['chat', 'image', 'video']) expect(html).toContain(`data-v4-model-row="${slot}"`)
    expect(html).not.toContain('agentPanelV4.modelHint')
    expect(html).not.toContain('w-[340px]')
  })

  it('draws one divider between what the Agent thinks with and what it generates with, and aligns rows on one grid', () => {
    const rows = [
      { slot: 'chat', group: 'agent' as const, name: 'GPT-6.1 Sol', empty: 'x' },
      { slot: 'reasoning', group: 'agent' as const, name: 'high', heading: 'hint', board: 'agent.model-menu.reasoning-row' as const, empty: 'x' },
      { slot: 'image', group: 'generation' as const, name: 'auto', empty: 'x' },
      { slot: 'video', group: 'generation' as const, name: 'auto', empty: 'x' },
    ]
    const html = renderToStaticMarkup(React.createElement(V4ModelPopover, { rows }))
    expect(html.match(/data-v4-model-divider/g)).toHaveLength(1)
    expect(html.indexOf('data-v4-model-divider')).toBeGreaterThan(html.indexOf('data-v4-model-row="reasoning"'))
    expect(html.indexOf('data-v4-model-divider')).toBeLessThan(html.indexOf('data-v4-model-row="image"'))
    expect(html.match(/data-board="agent\.model-menu\.reasoning-row"/g)).toHaveLength(1)
    expect(html.match(/grid-cols-subgrid/g)).toHaveLength(4)
  })
})
