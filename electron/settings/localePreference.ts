import fs from 'node:fs'
import path from 'node:path'

import { quarantineUnreadableConfigFile, readConfigFile, writeConfigFileAtomic } from '../configFileStore'
import { normalizeDesktopLocale, type DesktopLocale } from '../desktopLocale'

const PREFERENCES_FILE = 'preferences.json'

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function preferenceValue(payload: unknown): unknown {
  if (!isPlainRecord(payload)) return undefined
  const nested = payload.preferences
  if (isPlainRecord(nested)) {
    const language = nested.language
    if (typeof language === 'string' && language.trim()) return language
  }
  return typeof payload.language === 'string' && payload.language.trim() ? payload.language : undefined
}

export function readPersistedLocale(settingsRoot: string | undefined = process.env.NOMI_SETTINGS_DIR): DesktopLocale | null {
  const root = String(settingsRoot || '').trim()
  if (!root) return null
  try {
    const payload = JSON.parse(fs.readFileSync(path.join(root, PREFERENCES_FILE), 'utf8'))
    const value = preferenceValue(payload)
    return value === undefined ? null : normalizeDesktopLocale(value)
  } catch {
    return null
  }
}

export function writePersistedLocale(settingsRoot: string, locale: DesktopLocale): void {
  const root = String(settingsRoot || '').trim()
  if (!root) return
  const target = path.join(root, PREFERENCES_FILE)
  const outcome = readConfigFile<Record<string, unknown>>(target, isPlainRecord)
  let existing: Record<string, unknown> = {}
  if (outcome.status === 'ok') {
    existing = outcome.value
  } else if (outcome.status === 'failed') {
    // 语法损坏的留底再重建；只是临时打不开的不动原件，交给 writeConfigFileAtomic 拒写。
    quarantineUnreadableConfigFile(target)
  }
  const preferences = isPlainRecord(existing.preferences) ? existing.preferences : {}
  writeConfigFileAtomic(target, { ...existing, preferences: { ...preferences, language: locale } }, { mode: 0o600 })
}
