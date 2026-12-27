import React from 'react'
import i18n from '../../../i18n'
import { getStarterVideoResolution, subscribeGenerationModelDefaults } from '../model/generationModelDefaults'

export type SendCostUnit = 'credits' | 'cny' | 'usd'

const STORAGE_KEY = 'nomi.sendCostUnit'

function parseUnit(raw: unknown): SendCostUnit | null {
  return raw === 'cny' || raw === 'usd' || raw === 'credits' ? raw : null
}

function readStoredUnit(): SendCostUnit | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null
    return parseUnit(window.localStorage.getItem(STORAGE_KEY))
  } catch {
    return null
  }
}

/** 他自己挑过的那一种；没挑过 = null。 */
let pickedUnit: SendCostUnit | null = readStoredUnit()
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

/** 没挑过时用哪一种：新装的人看他认得的钱（中文界面人民币、英文美元）；老用户照旧是积分。只在读的时候算，不替他写进去。 */
function defaultUnit(): SendCostUnit {
  if (!getStarterVideoResolution()) return 'credits'
  return i18n.language?.startsWith('zh') ? 'cny' : 'usd'
}

export function getSendCostUnit(): SendCostUnit {
  return pickedUnit ?? defaultUnit()
}

export function setSendCostUnit(next: SendCostUnit): void {
  if (next === pickedUnit) return
  pickedUnit = next
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, next)
    }
  } catch {
    // Storage may be unavailable in restricted contexts; in-memory preference still applies.
  }
  emit()
}

function subscribeSendCostUnit(listener: () => void): () => void {
  listeners.add(listener)
  const offDefaults = subscribeGenerationModelDefaults(listener)
  i18n.on('languageChanged', listener)
  return () => {
    listeners.delete(listener)
    offDefaults()
    i18n.off('languageChanged', listener)
  }
}

/** Shared user display unit for the send-button estimate (credits / CNY / USD). */
export function useSendCostUnit(): readonly [SendCostUnit, (unit: SendCostUnit) => void] {
  // 第三参同样是 getSendCostUnit：本应用没有服务端渲染 / 注水，静态渲染（renderToStaticMarkup）也按这份偏好此刻的值出字。
  const unit = React.useSyncExternalStore<SendCostUnit>(subscribeSendCostUnit, getSendCostUnit, getSendCostUnit)
  return [unit, setSendCostUnit] as const
}

export function resetSendCostUnitForTest(unit: SendCostUnit | null = 'credits'): void {
  pickedUnit = unit
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(STORAGE_KEY)
    }
  } catch {
    // ignore
  }
  emit()
}
