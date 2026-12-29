import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => (options ? `${key}:${JSON.stringify(options)}` : key),
  }),
}))

import { V4Thinking } from './AgentPanelV4Message'

describe('V4Thinking status presentation (#387)', () => {
  it('clears stale retry visuals when thinking is settled or cancelled (streaming=false)', () => {
    const html = renderToStaticMarkup(
      <V4Thinking
        label="agentPanelV4.thinkingLabel"
        meta=""
        streaming={false}
        retry={{ attempt: 2, maxAttempts: 4, nextAttemptAt: Date.now() + 5_000 }}
      />,
    )
    expect(html).toContain('agentPanelV4.thinkingDone')
    expect(html).not.toContain('data-retrying="true"')
    expect(html).not.toContain('agentPanelV4.retryingIn')
    expect(html).not.toContain('font-nomi-mono')
  })

  it('omits the empty trailing metadata span during live retry countdown and renders it when meta is present', () => {
    const retryingHtml = renderToStaticMarkup(
      <V4Thinking
        label="agentPanelV4.thinkingLabel"
        meta="4s"
        streaming={true}
        retry={{ attempt: 1, maxAttempts: 3, nextAttemptAt: Date.now() + 3_500 }}
      />,
    )
    expect(retryingHtml).toContain('data-retrying="true"')
    expect(retryingHtml).toContain('agentPanelV4.retryingIn')
    expect(retryingHtml).not.toContain('font-nomi-mono')

    const timedHtml = renderToStaticMarkup(
      <V4Thinking label="agentPanelV4.thinkingLabel" meta="4s" />,
    )
    expect(timedHtml).toContain('font-nomi-mono')
    expect(timedHtml).toContain('4s')
  })
})
