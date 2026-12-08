import { describe, expect, it } from 'vitest'
import { isApimartKeyCandidate } from '../../../electron/shared/contracts/vendorAccountBalance'
import { en, zhCN } from '../../i18n/resources'
import { normalizeApimartKeyInput } from '../../ui/onboarding/useApimartVerification'
import { normalizeSettingsInitialTab } from './useSettingsDialogController'

describe('normalizeSettingsInitialTab', () => {
  it('accepts every settings destination, including the canonical models home', () => {
    for (const tab of ['file', 'models', 'ai', 'automation', 'general', 'about'] as const) {
      expect(normalizeSettingsInitialTab(tab)).toBe(tab)
    }
  })

  it('falls back to general for unknown external event details', () => {
    expect(normalizeSettingsInitialTab('model-catalog')).toBe('general')
    expect(normalizeSettingsInitialTab(undefined)).toBe('general')
  })

  it('keeps UX-A10 onboarding panel label aligned with About row title in both locales', () => {
    expect(zhCN.onboarding.panelLabel).toBe(zhCN.settings.about.onboardingRowTitle)
    expect(en.onboarding.panelLabel).toBe(en.settings.about.onboardingRowTitle)
  })

  it('strips whitespace and Bearer prefix from pasted APIMart keys (UX-A9)', () => {
    expect(normalizeApimartKeyInput('  Bearer  sk-1234567890abcdef  ')).toBe('sk-1234567890abcdef')
    expect(normalizeApimartKeyInput('bearer sk-1234567890abcdef')).toBe('sk-1234567890abcdef')
    expect(isApimartKeyCandidate(normalizeApimartKeyInput('  Bearer sk-1234567890abcdef ')!)).toBe(true)
    expect(isApimartKeyCandidate('   ')).toBe(false)
  })
})
