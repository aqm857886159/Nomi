import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createReactTestRenderer, type TestHostNode } from '../../workbench/ai/v4/testReactRenderer'
import { zhCommunity } from '../../i18n/locales/community'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => {
      if (key.startsWith('community.')) {
        const sub = key.slice('community.'.length) as keyof typeof zhCommunity
        return zhCommunity[sub] ?? key
      }
      return key
    },
  }),
}))

vi.mock('../../design', () => ({
  ICON_TIERS: { tool: { size: 16, stroke: 1.6 }, corner: { size: 14, stroke: 1.6 } },
  DesignButton: ({
    children,
    onClick,
    leftSection,
    ...rest
  }: {
    children?: React.ReactNode
    onClick?: () => void
    leftSection?: React.ReactNode
    [key: string]: unknown
  }) => React.createElement('button', { type: 'button', onClick, ...rest }, leftSection, children),
}))

vi.mock('./FeedbackReportCard', () => ({
  FeedbackReportCard: ({ request }: { request?: unknown }) =>
    React.createElement('div', { 'data-feedback-card': true, 'data-has-request': Boolean(request) }),
}))

import { FeedbackShareContent } from './FeedbackShareContent'
import type { FeedbackOpenRequest } from './feedbackTypes'

type Page = 'home' | 'feedback' | 'share'
type AnyProps = Record<string, unknown> & { children?: React.ReactNode }
type Host = TestHostNode & { type: string }

function collectText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (!node) return ''
  if (Array.isArray(node)) return node.map(collectText).join('')
  if (React.isValidElement(node)) return collectText((node.props as AnyProps).children)
  return ''
}

describe('FeedbackShareContent controlled & uncontrolled page transitions', () => {
  let hosts: Host[]
  let renderer: ReturnType<typeof createReactTestRenderer<Host>>

  const tick = () => new Promise<void>((resolve) => { setImmediate(resolve) })
  const settle = async () => {
    for (let i = 0; i < 6; i += 1) {
      await tick()
      renderer.flushPassiveEffects()
    }
  }

  const root = (): Host => {
    const found = hosts.find((h) => h.type === 'div' && 'data-feedback-share-content' in (h.props as AnyProps))
    if (!found) throw new Error('FeedbackShareContent root not found')
    return found
  }

  const findButtonByText = (label: string): AnyProps => {
    const found = [...hosts]
      .reverse()
      .find((h) => h.type === 'button' && collectText((h.props as AnyProps).children).includes(label))
    if (!found) {
      throw new Error(`Button with text "${label}" not found (page=${String((root().props as AnyProps)['data-feedback-page'])})`)
    }
    return found.props as AnyProps
  }

  beforeEach(() => {
    hosts = []
    renderer = createReactTestRenderer<Host>({
      createInstance: (type, props) => {
        const host = { type, props } as Host
        hosts.push(host)
        return host
      },
    })
  })

  afterEach(() => {
    renderer.close()
  })

  it('persists controlled page transitions home -> feedback -> share -> home without snapping back', async () => {
    const pageHistory: Page[] = []
    let setControlledPageExternal: ((next: Page) => void) | null = null

    function ControlledHost({ request = null }: { request?: FeedbackOpenRequest | null }) {
      const [page, setPage] = React.useState<Page>('home')
      setControlledPageExternal = setPage
      const handlePageChange = React.useCallback((next: Page) => {
        pageHistory.push(next)
        setPage(next)
      }, [])
      return React.createElement(FeedbackShareContent, {
        request,
        page,
        onPageChange: handlePageChange,
        hideHeader: true,
      })
    }

    renderer.render(React.createElement(ControlledHost))
    await settle()
    expect((root().props as AnyProps)['data-feedback-page']).toBe('home')

    // home -> feedback
    ;(findButtonByText(zhCommunity.reportProblem).onClick as () => void)()
    await settle()
    expect((root().props as AnyProps)['data-feedback-page']).toBe('feedback')

    // feedback -> home (via parent header back)
    setControlledPageExternal!('home')
    await settle()
    expect((root().props as AnyProps)['data-feedback-page']).toBe('home')

    // home -> share
    ;(findButtonByText(zhCommunity.shareNomi).onClick as () => void)()
    await settle()
    expect((root().props as AnyProps)['data-feedback-page']).toBe('share')

    // share -> home (via parent header back)
    setControlledPageExternal!('home')
    await settle()
    expect((root().props as AnyProps)['data-feedback-page']).toBe('home')
    expect(pageHistory).toEqual(['feedback', 'share'])
  })

  it('respects controlled initial page="share" when request is null and still resets on request changes', async () => {
    function ControlledHost({ request = null }: { request?: FeedbackOpenRequest | null }) {
      const [page, setPage] = React.useState<Page>('share')
      return React.createElement(FeedbackShareContent, {
        request,
        page,
        onPageChange: setPage,
      })
    }

    renderer.render(React.createElement(ControlledHost))
    await settle()
    expect((root().props as AnyProps)['data-feedback-page']).toBe('share')

    // Switching request to failure context opens feedback
    renderer.render(React.createElement(ControlledHost, { request: { surface: 'generation', summary: 'failed' } }))
    await settle()
    expect((root().props as AnyProps)['data-feedback-page']).toBe('feedback')

    // Clearing request resets back to home
    renderer.render(React.createElement(ControlledHost, { request: null }))
    await settle()
    expect((root().props as AnyProps)['data-feedback-page']).toBe('home')
  })

  it('handles uncontrolled navigation home -> feedback -> home -> share -> home', async () => {
    renderer.render(React.createElement(FeedbackShareContent))
    await settle()
    expect((root().props as AnyProps)['data-feedback-page']).toBe('home')

    ;(findButtonByText(zhCommunity.reportProblem).onClick as () => void)()
    await settle()
    expect((root().props as AnyProps)['data-feedback-page']).toBe('feedback')

    ;(findButtonByText(zhCommunity.back).onClick as () => void)()
    await settle()
    expect((root().props as AnyProps)['data-feedback-page']).toBe('home')

    ;(findButtonByText(zhCommunity.shareNomi).onClick as () => void)()
    await settle()
    expect((root().props as AnyProps)['data-feedback-page']).toBe('share')

    ;(findButtonByText(zhCommunity.back).onClick as () => void)()
    await settle()
    expect((root().props as AnyProps)['data-feedback-page']).toBe('home')
  })
})
