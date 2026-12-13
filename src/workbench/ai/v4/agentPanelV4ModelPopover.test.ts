import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { V4ModelPopover } from './AgentPanelV4Composer'
import type { V4ModelRow } from './AgentPanelV4ModelPopover'
import { chatModelBrandIcon } from '../../../config/modelFamilyIcons'

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (key: string) => key }),
}))

describe('Option M1 model popover (single-level tabbed switcher)', () => {
  it('renders a compact 328px tabbed switcher with zero nested NomiSelect dropdowns', () => {
    const rows: V4ModelRow[] = [
      {
        kind: 'chat',
        slot: 'chat',
        group: 'agent',
        name: 'GPT-6.1 Sol',
        selectedValue: 'gpt-6.1-sol',
        options: [
          {
            value: 'gpt-6.1-sol',
            label: 'GPT-6.1 Sol',
            icon: chatModelBrandIcon({ label: 'GPT-6.1 Sol', modelKey: 'gpt-6.1-sol' }),
            description: 'APIMart · Vision',
            trailing: '2 credits',
          },
        ],
      },
      { kind: 'image', slot: 'image', group: 'generation', name: 'auto', empty: 'unavailable' },
      { kind: 'video', slot: 'video', group: 'generation', name: 'auto', empty: 'unavailable' },
    ]
    const html = renderToStaticMarkup(React.createElement(V4ModelPopover, { rows }))
    expect(html).toContain('w-[328px] max-w-full')
    expect(html).toContain('data-v4-popover="model"')
    expect(html).toContain('data-board="agent.model-menu.grid"')
    expect(html).toContain('role="tablist"')
    for (const slot of ['chat', 'image', 'video']) expect(html).toContain(`data-v4-model-row="${slot}"`)
    expect(html).not.toContain('data-nomi-select')
    expect(html).toContain('data-identity-icon="model"')
    expect(html).toContain('APIMart · Vision')
    expect(html).toContain('2 credits')
    expect(html).toContain('text-nomi-accent')
    expect(html).toContain('data-v4-model-connect="true"')
    expect(html).toContain('data-v4-model-assisted="true"')
  })

  it('renders inline reasoning pills inside the chat tab when >= 2 levels exist and hides them otherwise', () => {
    const withReasoning: V4ModelRow[] = [
      { kind: 'chat', slot: 'chat', group: 'agent', name: 'GPT-6.1 Sol', options: [{ value: 'sol', label: 'GPT-6.1 Sol' }], selectedValue: 'sol' },
      {
        kind: 'reasoning',
        slot: 'reasoning',
        group: 'agent',
        name: 'high',
        heading: 'hint',
        board: 'agent.model-menu.reasoning-row',
        selectedValue: 'high',
        options: [
          { value: 'low', label: 'Low' },
          { value: 'medium', label: 'Medium' },
          { value: 'high', label: 'High' },
        ],
      },
      { kind: 'image', slot: 'image', group: 'generation', name: 'auto', empty: 'unavailable' },
    ]
    const html = renderToStaticMarkup(React.createElement(V4ModelPopover, { rows: withReasoning }))
    expect(html.match(/data-board="agent\.model-menu\.reasoning-row"/g)).toHaveLength(1)
    expect(html).toContain('role="radiogroup"')
    expect(html).toContain('data-v4-thinking-option="high"')
    expect(html).toContain('aria-checked="true"')
    // Reasoning row is inline in chat tab, NOT a separate top-level tab.
    expect(html).not.toContain('data-v4-model-tab="reasoning"')

    const withoutReasoning = withReasoning.filter((row) => row.kind !== 'reasoning')
    const htmlWithout = renderToStaticMarkup(React.createElement(V4ModelPopover, { rows: withoutReasoning }))
    expect(htmlWithout).not.toContain('data-board="agent.model-menu.reasoning-row"')
  })

  it('shows inline search only when a tab has more than 8 models', () => {
    const makeOptions = (count: number) =>
      Array.from({ length: count }, (_, index) => ({ value: `m${index}`, label: `Model ${index}` }))
    const eight = renderToStaticMarkup(
      React.createElement(V4ModelPopover, {
        rows: [{ kind: 'chat', slot: 'chat', group: 'agent', name: 'Model 0', selectedValue: 'm0', options: makeOptions(8) }],
      }),
    )
    expect(eight).not.toContain('data-v4-model-search="true"')

    const nine = renderToStaticMarkup(
      React.createElement(V4ModelPopover, {
        rows: [{ kind: 'chat', slot: 'chat', group: 'agent', name: 'Model 0', selectedValue: 'm0', options: makeOptions(9) }],
      }),
    )
    expect(nine).toContain('data-v4-model-search="true"')
  })

  it('pins Auto as the first row with description on generation default tabs', () => {
    const html = renderToStaticMarkup(
      React.createElement(V4ModelPopover, {
        rows: [
          {
            kind: 'image',
            slot: 'image',
            group: 'generation',
            name: 'Auto',
            selectedValue: '',
            options: [
              { value: '', label: 'Auto', description: 'Auto: Nano Banana 2' },
              {
                value: 'm0',
                label: 'GPT Image 2',
                icon: chatModelBrandIcon({ label: 'GPT Image 2', modelKey: 'gpt-image-2' }),
                description: 'Text-to-Image / Edit · up to 4K',
              },
            ],
          },
        ],
      }),
    )
    expect(html).toContain('data-v4-model-auto="true"')
    expect(html).toContain('tabler-icon-sparkles')
    expect(html).not.toContain('tabler-icon-focus-2')
    expect(html).toContain('Auto: Nano Banana 2')
    expect(html).toContain('Text-to-Image / Edit · up to 4K')
    expect(html.indexOf('data-v4-model-auto="true"')).toBeLessThan(html.indexOf('GPT Image 2'))
  })
})
