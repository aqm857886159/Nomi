import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { readJsonFile, writeJsonFileAtomic } from '../jsonFile'
import { getSettingsRoot } from '../settings/settingsRoot'
import { installAgeBucketFromElapsedMs, type InstallAgeBucket, type LegacyTelemetryConsent, type TelemetrySettingsView } from '../shared/contracts/telemetry'
import { localTelemetryPolicy } from './regionPolicy'
import { TELEMETRY_SCOPE_VERSION } from './telemetryEvents'

// 只管**用户同意了没有**：合同、同意时间、匿名会话 id。
// 「东西往哪发」（端点 / 令牌 / 超时）住在 `intakeClient.ts`——换域名不该碰同意合同，
// 改同意语义不该碰 HTTP，两件事各自独立变化。
//
// `endpointMode` 2026-09-15 从 'aptabase' 改成 'nomi'（自建接收端）。
// `readTelemetrySettings` 把这一格**硬写**成 'nomi' 而不是读盘上的值：
// 老 profile 里存的是 'aptabase'，照读会得到一个已经不存在的模式，而这一格从来不是
// 用户的选择（他选的只有开/关），所以归一比迁移诚实——没有第二种模式可迁。

export type TelemetrySettings = Omit<TelemetrySettingsView, 'endpointConfigured' | 'status'>
type PersistedTelemetrySettings = TelemetrySettings & { firstSeenAt?: string }
const FILE = 'telemetry-settings.json'
let processSessionId: string | null = null
export function telemetrySettingsPath(): string { return path.join(getSettingsRoot(), FILE) }
function validIsoTimestamp(value: unknown): value is string { return typeof value === 'string' && Number.isFinite(Date.parse(value)) }

function readPersistedRaw(): Partial<PersistedTelemetrySettings> {
  try {
    return (readJsonFile(telemetrySettingsPath()) ?? {}) as Partial<PersistedTelemetrySettings>
  } catch {
    return {}
  }
}

function statAnchorMs(targetPath: string): number | null {
  try {
    const stat = fs.statSync(targetPath)
    const birth = Number.isFinite(stat.birthtimeMs) && stat.birthtimeMs > 0 ? stat.birthtimeMs : stat.mtimeMs
    return Number.isFinite(birth) && birth > 0 ? birth : null
  } catch {
    return null
  }
}

export function readTelemetrySettings(): TelemetrySettings {
  const raw = readPersistedRaw()
  const region = localTelemetryPolicy()
  // A malformed settings file can be an old refusal. Only actual absence gets regional defaults.
  const fresh = !fs.existsSync(telemetrySettingsPath())
  const scopeVersion = fresh ? TELEMETRY_SCOPE_VERSION
    : raw.scopeVersion === TELEMETRY_SCOPE_VERSION || raw.scopeVersion === 2 ? raw.scopeVersion : 1
  const regionalDefault = fresh || (raw.migrationComplete === true && !validIsoTimestamp(raw.decidedAt) && scopeVersion === TELEMETRY_SCOPE_VERSION)
  const regionChanged = !fresh && regionalDefault && raw.regionMode !== region.regionMode
  const enabled = regionalDefault ? region.enabled : raw.enabled === true
  return {
    schemaVersion: 1, enabled, endpointMode: 'nomi', regionMode: region.regionMode, scopeVersion,
    contentEnabled: enabled && (regionalDefault ? region.contentEnabled : scopeVersion === TELEMETRY_SCOPE_VERSION && raw.contentEnabled === true),
    consentedAt: validIsoTimestamp(raw.consentedAt) ? raw.consentedAt : null,
    decidedAt: validIsoTimestamp(raw.decidedAt) ? raw.decidedAt : null,
    disclosedAt: !regionChanged && validIsoTimestamp(raw.disclosedAt) ? raw.disclosedAt : null,
    migrationComplete: raw.migrationComplete === true,
    installSessionId: enabled ? processSessionId : null,
  }
}

function persist(settings: TelemetrySettings): TelemetrySettings {
  const raw = readPersistedRaw()
  const firstSeenAt = validIsoTimestamp(raw.firstSeenAt) ? raw.firstSeenAt
    : validIsoTimestamp(raw.consentedAt) ? raw.consentedAt : new Date().toISOString()
  writeJsonFileAtomic(telemetrySettingsPath(), { ...settings, firstSeenAt })
  return settings
}

/** Resolve renderer-only 0.24 choices before the first upload, once per profile. */
export function migrateTelemetryConsent(legacy: LegacyTelemetryConsent): TelemetrySettings {
  if (typeof legacy?.asked !== 'boolean' || typeof legacy.scopeAsked !== 'boolean') {
    throw new TypeError('Both legacy telemetry consent flags are required')
  }
  const current = readTelemetrySettings()
  if (current.migrationComplete) return current
  const hasSettingsFile = fs.existsSync(telemetrySettingsPath())
  const refused = hasSettingsFile ? !current.enabled : legacy.asked
  const keepScope = hasSettingsFile && current.scopeVersion === 1 && legacy.scopeAsked
  const policy = localTelemetryPolicy()
  if (current.decidedAt) return persist({ ...current, migrationComplete: true })
  return persist({
    ...current, migrationComplete: true, disclosedAt: null,
    enabled: !refused && (keepScope || policy.enabled),
    contentEnabled: !refused && !keepScope && policy.contentEnabled,
    scopeVersion: keepScope ? current.scopeVersion : TELEMETRY_SCOPE_VERSION,
    decidedAt: refused ? new Date().toISOString() : null,
  })
}

/** Slice 4 calls this after rendering the current notice. A saved decision alone never opens this gate. */
export function markTelemetryDisclosed(): TelemetrySettings {
  const current = readTelemetrySettings()
  if (!current.migrationComplete) throw new Error('Telemetry migration is pending')
  return current.disclosedAt ? current : persist({ ...current, disclosedAt: new Date().toISOString() })
}

export function writeTelemetrySettings(input: unknown): TelemetrySettings {
  if (!input || typeof input !== 'object') throw new TypeError('Invalid telemetry choice')
  const current = readTelemetrySettings()
  const now = new Date().toISOString()
  if ('keepScope' in input) {
    if (input.keepScope !== true || Object.keys(input).length !== 1 || !current.migrationComplete
      || !current.enabled || current.scopeVersion === TELEMETRY_SCOPE_VERSION) throw new TypeError('No previous scope to keep')
    return persist({ ...current, decidedAt: now })
  }
  if (!('enabled' in input) || typeof input.enabled !== 'boolean'
    || ('contentEnabled' in input && typeof input.contentEnabled !== 'boolean')) {
    throw new TypeError('Invalid telemetry choice')
  }
  const enabled = input.enabled
  if (!enabled) clearTelemetrySession()
  return persist({ ...current, enabled, decidedAt: now, consentedAt: enabled ? now : null,
    contentEnabled: enabled && ('contentEnabled' in input ? input.contentEnabled === true : current.contentEnabled),
    scopeVersion: enabled ? TELEMETRY_SCOPE_VERSION : 1, installSessionId: enabled ? processSessionId : null,
  })
}

/** 基于本机首次记录时间或设置目录创建时间粗算账龄分档；精确时间戳永远留在盘上不出站。 */
export function readInstallAgeBucket(nowMs = Date.now()): InstallAgeBucket {
  const raw = readPersistedRaw()
  const isoCandidate = validIsoTimestamp(raw.firstSeenAt) ? Date.parse(raw.firstSeenAt) : validIsoTimestamp(raw.consentedAt) ? Date.parse(raw.consentedAt) : null
  const anchorMs = isoCandidate ?? statAnchorMs(telemetrySettingsPath()) ?? statAnchorMs(getSettingsRoot())
  if (anchorMs === null) return 'd0'
  return installAgeBucketFromElapsedMs(Math.max(0, nowMs - anchorMs))
}

export function getTelemetrySessionId(): string {
  const current = readTelemetrySettings()
  if (!current.enabled) return ''
  if (!processSessionId) {
    processSessionId = crypto.randomBytes(12).toString('base64url')
    // Do not create the first settings file before the old asked marker arrives.
    if (current.migrationComplete) persist({ ...current, installSessionId: processSessionId })
  }
  return processSessionId
}
export function clearTelemetrySession(): void { processSessionId = null }
