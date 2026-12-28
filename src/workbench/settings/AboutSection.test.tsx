import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createReactTestRenderer, type TestHostNode } from '../ai/v4/testReactRenderer'
import { zhCommunity } from '../../i18n/locales/community'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => {
      if (key === 'about.feedbackShare') return '反馈'
      if (key === 'feedbackReport.title') return '反馈'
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
  DesignButton: ({ children, onClick, ...rest }: { children?: React.ReactNode; onClick?: () => void; [key: string]: unknown }) =>
    React.createElement('button', { type: 'button', onClick, ...rest }, children),
  NomiLoadingMark: () => React.createElement('span'),
  NomiLogoMark: () => React.createElement('span'),
  NomiWordmark: () => React.createElement('span', null, 'Nomi'),
  StatusBadge: ({ children }: { children?: React.ReactNode }) => React.createElement('span', null, children),
}))

vi.mock('../../ui/app-shell/useUpdater', () => ({
  useUpdater: () => ({ supported: false, canCheckUpdates: false, phase: 'idle', appInfo: { version: '0.24.1', platform: 'darwin', arch: 'arm64' } }),
}))

vi.mock('../onboarding/OnboardingChecklist', () => ({
  OnboardingChecklistSection: () => React.createElement('div', { 'data-onboarding-checklist': true }),
}))

vi.mock('../onboarding/onboardingProgress', () => ({
  useOnboardingProgress: () => ({ doneCount: 0, total: 4 }),
}))

vi.mock('../../ui/community/FeedbackReportCard', () => ({
  FeedbackReportCard: () => React.createElement('div', { 'data-feedback-card': true }),
}))

vi.mock('./SettingsPrimitives', () => ({
  SettingsPageHeader: ({ title, onBack }: { title?: React.ReactNode; onBack?: () => void }) =>
    React.createElement(
      'header',
      { 'data-settings-header-title': String(title ?? '') },
      onBack ? React.createElement('button', { type: 'button', 'data-header-back': true, onClick: onBack }, 'back') : null,
    ),
  SettingsGroup: ({ children }: { children?: React.ReactNode }) => React.createElement('section', null, children),
  SettingsRow: ({ title, onClick, dataAttrs }: { title?: React.ReactNode; onClick?: () => void; dataAttrs?: Record<string, string> }) =>
    React.createElement('button', { type: 'button', onClick, ...dataAttrs }, title),
}))

import { closeWhatsNew, useUpdateStore } from '../../ui/app-shell/updateStore'
import { AboutSection } from './AboutSection'

type AnyProps = Record<string, unknown> & { children?: React.ReactNode }
type Host = TestHostNode & { type: string }

function collectText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (!node) return ''
  if (Array.isArray(node)) return node.map(collectText).join('')
  if (React.isValidElement(node)) return collectText((node.props as AnyProps).children)
  return ''
}

describe('AboutSection inline FeedbackShareContent integration', () => {
  let hosts: Host[]
  let renderer: ReturnType<typeof createReactTestRenderer<Host>>

  const tick = () => new Promise<void>((resolve) => { setImmediate(resolve) })
  const settle = async () => {
    for (let i = 0; i < 6; i += 1) {
      await tick()
      renderer.flushPassiveEffects()
    }
  }

  const findLatest = (predicate: (host: Host) => boolean): Host => {
    const hit = [...hosts].reverse().find(predicate)
    if (!hit) throw new Error('Matching host not found')
    return hit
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

  it('keeps About mounted when replaying the installed version without a new update check', async () => {
    const onClose = vi.fn()
    renderer.render(<AboutSection onClose={onClose} />)
    await settle()
    const entry = findLatest((h) => h.type === 'button' && collectText((h.props as AnyProps).children) === 'updateReminder.showcase.title')
    ;(entry.props as { onClick: () => void }).onClick()
    expect(useUpdateStore.getState().replay?.version).toBe('0.24.1')
    closeWhatsNew()
    expect(useUpdateStore.getState().replay).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('keeps home -> feedback -> home -> share -> home -> about transitions intact and re-enters at home', async () => {
    renderer.render(React.createElement(AboutSection, { onClose: () => undefined }))
    await settle()

    // Enter feedback from About
    const feedbackEntry = findLatest((h) => h.type === 'button' && collectText((h.props as AnyProps).children) === '反馈')
    ;(feedbackEntry.props as { onClick: () => void }).onClick()
    await settle()

    const feedbackRoot = () => findLatest((h) => h.type === 'div' && 'data-feedback-share-content' in (h.props as AnyProps))
    expect((feedbackRoot().props as AnyProps)['data-feedback-page']).toBe('home')

    // home -> feedback
    const reportBtn = findLatest((h) => h.type === 'button' && collectText((h.props as AnyProps).children).includes(zhCommunity.reportProblem))
    ;(reportBtn.props as { onClick: () => void }).onClick()
    await settle()
    expect((feedbackRoot().props as AnyProps)['data-feedback-page']).toBe('feedback')

    // Back from feedback -> home
    ;(findLatest((h) => h.type === 'button' && 'data-header-back' in (h.props as AnyProps)).props as { onClick: () => void }).onClick()
    await settle()
    expect((feedbackRoot().props as AnyProps)['data-feedback-page']).toBe('home')

    // home -> share
    const shareBtn = findLatest((h) => h.type === 'button' && collectText((h.props as AnyProps).children).includes(zhCommunity.shareNomi))
    ;(shareBtn.props as { onClick: () => void }).onClick()
    await settle()
    expect((feedbackRoot().props as AnyProps)['data-feedback-page']).toBe('share')

    // Back from share -> home -> about
    ;(findLatest((h) => h.type === 'button' && 'data-header-back' in (h.props as AnyProps)).props as { onClick: () => void }).onClick()
    await settle()
    expect((feedbackRoot().props as AnyProps)['data-feedback-page']).toBe('home')
    ;(findLatest((h) => h.type === 'button' && 'data-header-back' in (h.props as AnyProps)).props as { onClick: () => void }).onClick()
    await settle()

    // Back on About main page; toggle onboarding then re-enter feedback -> starts at home
    const onboardingEntry = findLatest((h) => h.type === 'button' && 'data-about-onboarding-entry' in (h.props as AnyProps))
    ;(onboardingEntry.props as { onClick: () => void }).onClick()
    await settle()
    ;(findLatest((h) => h.type === 'button' && 'data-header-back' in (h.props as AnyProps)).props as { onClick: () => void }).onClick()
    await settle()

    const feedbackEntryAgain = findLatest((h) => h.type === 'button' && collectText((h.props as AnyProps).children) === '反馈')
    ;(feedbackEntryAgain.props as { onClick: () => void }).onClick()
    await settle()
    expect((feedbackRoot().props as AnyProps)['data-feedback-page']).toBe('home')
  })
})
