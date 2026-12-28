import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { V4ModelTrigger } from './AgentPanelV4ModelTrigger'
vi.mock('react-i18next', async (importOriginal) => ({ ...(await importOriginal<typeof import('react-i18next')>()), useTranslation: () => ({ t: (key: string) => key }) }))

describe('model button level text', () => {
  it('reads the button-only short level key, never the menu full-name key', () => {
    for (const level of ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const) {
      const html = renderToStaticMarkup(React.createElement(V4ModelTrigger, {
        modelLabel: 'GPT-6.1 Sol',
        thinking: { supportedLevels: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'], level, canTurnOff: false },
        open: false,
      }))
      expect(html).toContain(`agentPanelV4.thinkingShort.${level}`)
      expect(html).not.toContain('agentPanelV4.thinkingLevels.')
    }
  })

  it('names the whole model and level for screen readers even when the family is not written', () => {
    const html = renderToStaticMarkup(React.createElement(V4ModelTrigger, {
      modelLabel: 'Claude Sonnet 5.5',
      thinking: { supportedLevels: ['off', 'xhigh'], level: 'xhigh', canTurnOff: true },
      open: false,
    }))
    expect(html).toContain('aria-label="Claude Sonnet 5.5 · agentPanelV4.thinkingShort.xhigh"')
  })

  it('writes the full name before the row is measured (first paint, server render)', () => {
    const html = renderToStaticMarkup(React.createElement(V4ModelTrigger, { modelLabel: 'Claude Sonnet 5.5', open: false }))
    expect(html).toContain('data-v4-model-name="Claude Sonnet 5.5">Claude Sonnet 5.5<')
    expect(html).not.toContain('data-identity-icon="model"')
  })

  it('renders a compact 16px brand icon when modelIcon is provided alongside the model name and level', () => {
    const html = renderToStaticMarkup(React.createElement(V4ModelTrigger, {
      modelLabel: 'GPT-6.3 Astra',
      modelIcon: { kind: 'model', src: 'openai.svg', monochrome: true, fallback: 'G' },
      thinking: { supportedLevels: ['low', 'medium', 'high'], level: 'high', canTurnOff: false },
      open: false,
    }))
    expect(html).toContain('data-identity-icon="model"')
    expect(html).toContain('data-identity-icon-face="logo"')
    expect(html).toContain('size-4')
    expect(html).toContain('data-v4-model-level="high"')
  })
})
