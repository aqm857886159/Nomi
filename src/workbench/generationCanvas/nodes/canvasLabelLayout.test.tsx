// @vitest-environment jsdom
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import i18n from '../../../i18n'
import { ShotNumberPill } from '../../generation/list/CanvasListLinks'
import { CanvasArrivalHint } from '../components/CanvasArrivalHint'
import { NodeErrorReport } from './NodeErrorReport'
import { NodeInlineImageTitle } from './NodeImagePreviewActions'
import { NodeLabelRow } from './NodeLabelRow'
import { TechnicalReviewBadge } from './TechnicalReviewBadge'

function render(element: React.ReactElement) {
  const host = document.createElement('div')
  host.innerHTML = renderToStaticMarkup(element)
  return host
}

it('wraps a long unbroken failure in the direct error-card message host', () => {
  const host = render(<NodeErrorReport message={'SpecificProviderFailure'.repeat(10)} onRetry={() => {}} />)
  const message = host.querySelector('[data-generation-message]')!
  expect(message.textContent).toBeTruthy()
  expect(message.classList.contains('min-w-0')).toBe(true)
  expect(message.classList.contains('[overflow-wrap:anywhere]')).toBe(true)
})

it('bounds an English arrival hint and truncates only its label', async () => {
  await i18n.changeLanguage('en')
  const categoryId = 'Long English category '.repeat(12)
  const host = render(<CanvasArrivalHint hint={{ kind: 'category', count: 1, categoryId, nodeIds: ['n'] }} onGo={() => {}} />)
  const hint = host.querySelector('[data-canvas-arrival-hint="right"]')!
  expect(hint.classList.contains('max-w-[calc(100%-32px)]')).toBe(true)
  expect(hint.querySelector('.min-w-0.truncate')?.textContent).toContain(categoryId.trim())
  expect(hint.querySelector('svg')?.classList.contains('shrink-0')).toBe(true)
})

it('lets the title yield before the review badge within the label row', () => {
  const title = 'A very long English shot title '.repeat(10)
  const host = render(<NodeLabelRow reserveTimelineHandle>
    <ShotNumberPill attributes={{ 'data-shot-number': 'true' }}>{title} · Shot 01</ShotNumberPill>
    <NodeInlineImageTitle nodeId="n" value={title} readOnly />
    <TechnicalReviewBadge meta={{ technicalReview: { verdict: 'suspect' } }} />
  </NodeLabelRow>)
  const row = host.querySelector('[data-node-label-row]')!
  expect(row.querySelector('[data-node-inline-title] .truncate')?.textContent).toBe(title)
  expect(row.querySelector('[data-technical-review]')).toBeTruthy()
  expect(row.classList.contains('[&>[data-node-inline-title]]:truncate')).toBe(true)
  expect(row.classList.contains('[&>[data-shot-number]]:truncate')).toBe(true)
  expect(row.classList.contains('[&>[data-technical-review]]:shrink-0')).toBe(true)
  expect(row.classList.contains('[&>*]:max-w-full')).toBe(true)
})
