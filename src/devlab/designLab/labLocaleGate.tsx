// 实验室格子里「这一格用哪种语言」的小闸：切完语言之前不举就绪旗，否则截到的是上一格的语言。
// 只给"同一屏里某几格要英文"这种场景用；整屏固定语言的屏不需要它。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import i18n, { getAppLocale, type AppLocale } from '../../i18n'
import { holdDesignLabReady } from './labReadyHold'

/**
 * Apply a cell's declared locale without overriding the orphan-lines harness's
 * per-round locale switch (`?orphan=1` + `window.__designLabSetLocale`), and
 * without firing redundant `changeLanguage` calls when already active.
 */
export function applyLabLocale(locale: AppLocale): AppLocale {
  if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('orphan') === '1') {
    return getAppLocale()
  }
  if (getAppLocale() !== locale) void i18n.changeLanguage(locale)
  return locale
}

export function LabLocaleGate({ locale, children }: { locale: 'zh-CN' | 'en'; children: React.ReactNode }): JSX.Element {
  const { i18n } = useTranslation()
  const [applied, setApplied] = React.useState(i18n.language === locale)
  React.useLayoutEffect(() => {
    if (i18n.language === locale) { setApplied(true); return undefined }
    setApplied(false)
    const release = holdDesignLabReady(`lab-locale:${locale}`)
    void i18n.changeLanguage(locale).then(() => { setApplied(true); release() })
    return release
  }, [i18n, locale])
  return <>{applied ? children : null}</>
}
