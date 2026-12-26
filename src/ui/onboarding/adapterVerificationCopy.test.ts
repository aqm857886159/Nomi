import { describe, expect, it } from 'vitest'
import { enOnboardingProviders, zhOnboardingProviders } from '../../i18n/locales/onboardingProviders'

describe('adapter request-format user-facing copy', () => {
  it.each([
    ['zh-CN', zhOnboardingProviders],
    ['en', enOnboardingProviders],
  ])('%s reports real terminal outcomes instead of pretending every run just saved models', (_locale, translations) => {
    const copy = translations.adapterVerification
    expect(copy.stage.completed.toLocaleLowerCase()).toContain(localeWord(_locale, 'completed'))
    expect(copy.stage.cancelled.toLocaleLowerCase()).toContain(localeWord(_locale, 'cancelled'))
    expect(copy.stage.timed_out.toLocaleLowerCase()).toContain(localeWord(_locale, 'timedOut'))
    expect(copy.availabilitySummary).not.toContain(localeWord(_locale, 'stillUsable'))
    expect(copy.action.manualSetup).toBe(localeWord(_locale, 'manualSetup'))
    expect(copy.action.askAssistant).toBe(_locale === 'zh-CN' ? '让助手接上' : 'Set up with an assistant')
  })

  // 3D 经通用中转接入时零通道，用户此前拿到的是一句生英文技术串。它必须①是本地化的
  // ②说清这不是他的错 ③**指出真的走得通的那条路**——3D 不是接不了，是走另一条路接。
  // 只断言「这个 key 存在」是不够的：一句本地化但没指路的话，读起来照样是「坏了」。
  it.each([
    ['zh-CN', zhOnboardingProviders],
    ['en', enOnboardingProviders],
  ])('%s tells the user which route actually works instead of leaving a dead end', (_locale, translations) => {
    const { why, noContract, unfinishedModel, stage, failedBadge } = translations.adapterVerification
    expect(why.noGenericContract).toMatch(_locale === 'zh-CN' ? /助手/ : /assistant/)
    for (const line of [...Object.values(why), noContract, unfinishedModel, stage.needs_ai, failedBadge]) {
      expect(line).not.toMatch(/契约|脚本|JSON|\bscript\b|\bcontract\b|request format/i)
    }
  })
})

function localeWord(locale: string, key: 'completed' | 'cancelled' | 'timedOut' | 'stillUsable' | 'manualSetup'): string {
  const values = {
    'zh-CN': { completed: '完成', cancelled: '停止', timedOut: '超时', stillUsable: '仍可使用', manualSetup: '我自己接' },
    en: { completed: 'complete', cancelled: 'stopped', timedOut: 'timed out', stillUsable: 'still usable', manualSetup: 'Set up myself' },
  } as const
  return values[locale as keyof typeof values][key]
}
