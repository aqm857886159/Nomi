import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MantineProvider } from '@mantine/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { DreaminaMemberCard, type DreaminaStatus } from './DreaminaMemberCard'

const initialLocale = i18n.language
afterEach(async () => {
  vi.unstubAllGlobals()
  await i18n.changeLanguage(initialLocale)
})

function renderCard(loggedIn: DreaminaStatus['loggedIn'], installed = true, connectionStatus?: DreaminaStatus['connectionStatus']) {
  const status = { installed, loggedIn, notMaestroVip: false, totalCredit: null, vipLevel: '', connectionStatus }
  return renderToStaticMarkup(
    <MantineProvider><DreaminaMemberCard status={status} detailMode onChanged={vi.fn()} /></MantineProvider>,
  )
}

describe('DreaminaMemberCard', () => {
  it('uses the catalog outcome over an immediate positive account probe', async () => {
    vi.stubGlobal('window', { nomiDesktop: { dreamina: {} } })
    await i18n.changeLanguage('en')
    const checking = renderCard(true, true, 'checking')
    expect(checking).toContain(i18n.t('common.checking'))
    const unknown = renderCard(true, true, 'unknown')
    expect(unknown).toContain(i18n.t('onboardingProviders.dreamina.status.unverified'))
    const disconnected = renderCard(true, true, 'unreachable')
    expect(disconnected).toContain(i18n.t('onboardingProviders.dreamina.status.loginRequired'))
    expect(disconnected).not.toContain(i18n.t('onboardingProviders.dreamina.loggedInTitle'))
  })

  it.each(['zh-CN', 'en'])('%s · 状态未知只能重试，已确认的状态各自提供正确入口', async (locale) => {
    vi.stubGlobal('window', { nomiDesktop: { dreamina: {} } })
    await i18n.changeLanguage(locale)
    for (const installed of [true, false]) {
      const unknown = renderCard(null, installed)
      expect(unknown).toContain(i18n.t('onboardingProviders.dreamina.status.unverified'))
      expect(unknown).toContain(i18n.t('common.retry'))
      expect(unknown).not.toContain(i18n.t('onboardingProviders.dreamina.login'))
      expect(unknown).not.toContain(i18n.t('onboardingProviders.dreamina.install'))
      expect(unknown).not.toContain(i18n.t('onboardingProviders.dreamina.logout'))
    }
    expect(renderCard(false)).toContain(i18n.t('onboardingProviders.dreamina.login'))
    expect(renderCard(true)).toContain(i18n.t('onboardingProviders.dreamina.logout'))
    expect(renderCard(false, false)).toContain(i18n.t('onboardingProviders.dreamina.install'))
  })
})
