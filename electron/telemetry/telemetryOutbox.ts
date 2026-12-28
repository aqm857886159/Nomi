import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { readJsonFile, writeJsonFileAtomic } from '../jsonFile'
import { getSettingsRoot } from '../settings/settingsRoot'
import { registerInflightProbe } from '../inflightProbe'
import { logWarn } from '../logging/logger'
import { ignoreExpectedError } from '../shared/expectedError'
import { intakeConfigured, IntakeHttpError, postIntake } from './intakeClient'
import { buildTelemetryEnvelope, isTelemetryEnvelope, TELEMETRY_EVENT_MIN_SCOPE, type TelemetryEnvelope, type TelemetryProps } from './telemetryEvents'
import { cleanTrajectorySubmission, withoutTrajectoryContent } from '../shared/contracts/trajectorySubmission'
import { upgradeLegacyTelemetryEnvelope } from './legacyTelemetryEnvelope'
import { getTelemetrySessionId, readTelemetrySettings, type TelemetrySettings } from './telemetrySettings'
import type { TelemetrySummary } from '../shared/contracts/telemetry'

const OUTBOX_FILE = 'telemetry-outbox.json'
const MAX_PENDING = 100
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000
const MAX_SENT = 100
type SentSummary = { eventName: TelemetryEnvelope['eventName']; timestamp: string }
type Queued = { id: string; event: TelemetryEnvelope }
type OutboxStore = { schemaVersion: 1; pending: Queued[]; sent: SentSummary[]; failedCount: number }
export type { TelemetrySummary } from '../shared/contracts/telemetry'

function outboxPath(): string { return path.join(getSettingsRoot(), OUTBOX_FILE) }
function emptyStore(): OutboxStore { return { schemaVersion: 1, pending: [], sent: [], failedCount: 0 } }
function readStore(markMigrated?: () => void): OutboxStore {
  try {
    const raw = readJsonFile(outboxPath()) as Partial<OutboxStore>
    const pending: Queued[] = []
    if (Array.isArray(raw.pending)) {
      for (const row of raw.pending) {
        if (row && typeof row.id === 'string' && isTelemetryEnvelope(row.event)) pending.push(row)
        else {
          markMigrated?.()
          const event = isTelemetryEnvelope(row) ? row : upgradeLegacyTelemetryEnvelope(row)
          if (event) pending.push({ id: randomUUID(), event })
        }
      }
    }
    const sent = Array.isArray(raw.sent) ? raw.sent.filter((item): item is SentSummary => Boolean(item && typeof item === 'object' && typeof (item as SentSummary).eventName === 'string' && typeof (item as SentSummary).timestamp === 'string')).slice(-MAX_SENT) : []
    return { schemaVersion: 1, pending, sent, failedCount: Number.isInteger(raw.failedCount) && Number(raw.failedCount) >= 0 ? Number(raw.failedCount) : 0 }
  } catch { return emptyStore() }
}
function writeStore(store: OutboxStore): void { writeJsonFileAtomic(outboxPath(), store) }
function prune(store: OutboxStore, now = Date.now()): void {
  store.pending = store.pending.filter((item) => now - Date.parse(item.event.timestamp) <= MAX_AGE_MS).slice(-MAX_PENDING)
}

function authorizedEvent(event: TelemetryEnvelope, settings: TelemetrySettings): TelemetryEnvelope | null {
  if (!settings.enabled || settings.scopeVersion < TELEMETRY_EVENT_MIN_SCOPE[event.eventName]) return null
  if (event.eventName !== 'agent.trajectory.submitted') return event
  const props = cleanTrajectorySubmission(settings.contentEnabled ? event.props : withoutTrajectoryContent(event.props))
  return isDeepStrictEqual(event.props, props) ? event : { ...event, props }
}

export function enqueueTelemetryEvent(event: TelemetryEnvelope): boolean {
  if (!isTelemetryEnvelope(event)) return false
  const allowed = authorizedEvent(event, readTelemetrySettings())
  if (!allowed) return false
  const store = readStore()
  store.pending.push({ id: randomUUID(), event: allowed })
  prune(store)
  writeStore(store)
  return true
}

export function readTelemetrySummary(): TelemetrySummary {
  const store = readStore()
  prune(store)
  return {
    pending: store.pending.map(({ event: { eventName, timestamp } }) => ({ eventName, timestamp })),
    sent: store.sent.slice(-MAX_SENT),
    pendingCount: store.pending.length,
    sentCount: store.sent.length,
    failedCount: store.failedCount,
    endpointConfigured: intakeConfigured(),
  }
}

export function deleteTelemetryData(): { deletedCount: number } {
  stopDelivery()
  let deletedCount = 0
  try {
    const store = readStore()
    deletedCount = store.pending.length + store.sent.length
    fs.rmSync(outboxPath(), { force: true })
  } catch (error) { logWarn('telemetry', 'telemetry-outbox-delete-failed', undefined, error) }
  return { deletedCount }
}

let flushPromise: Promise<void> | null = null
let retryTimer: ReturnType<typeof setTimeout> | null = null
let activeRequest: { controller: AbortController; includesContent: boolean } | null = null
function stopDelivery(): void {
  activeRequest?.controller.abort()
  if (retryTimer) clearTimeout(retryTimer)
  retryTimer = null
}

function prepareOutbox(settings: TelemetrySettings): OutboxStore {
  let changed = false
  const store = readStore(() => { changed = true })
  const before = store.pending.length
  prune(store)
  store.pending = store.pending.flatMap(({ id, event }) => {
    const allowed = authorizedEvent(event, settings)
    if (allowed !== event) changed = true
    return allowed ? [{ id, event: allowed }] : []
  })
  // Persist migrated IDs before HTTP, so acknowledgement can merge with concurrent arrivals.
  if (changed || before !== store.pending.length) writeStore(store)
  return store
}

/** Erase revoked content on disk even when offline; subsequent re-enabling cannot bring it back. */
export function applyTelemetryConsent(settings: TelemetrySettings): void {
  if (!settings.enabled) {
    deleteTelemetryData()
    return
  }
  if (activeRequest?.includesContent && !settings.contentEnabled) stopDelivery()
  prepareOutbox(settings)
  void flushTelemetry()
}

async function drain(): Promise<void> {
  while (intakeConfigured()) {
    const settings = readTelemetrySettings()
    if (!settings.enabled || !settings.migrationComplete || !settings.disclosedAt) return
    const store = prepareOutbox(settings)
    const first = store.pending[0]
    if (!first) return
    const trajectory = first.event.eventName === 'agent.trajectory.submitted'
    const batch = trajectory ? [first] : store.pending.filter(({ event }) => event.eventName !== 'agent.trajectory.submitted').slice(0, 25)
    const request = new AbortController()
    activeRequest = { controller: request, includesContent: first.event.eventName === 'agent.trajectory.submitted' && !!first.event.props.messages }
    let rejected = false
    try {
      if (trajectory) await postIntake('/v1/trajectories', first.event, { signal: request.signal })
      else await postIntake('/v1/events', { events: batch.map(row => row.event) }, { signal: request.signal })
    } catch (error) {
      if (request.signal.aborted) continue
      rejected = error instanceof IntakeHttpError && (error.status === 400 || error.status === 413)
      if (!rejected) {
        const latest = readStore()
        latest.failedCount += 1
        writeStore(latest)
        if (!retryTimer) {
          retryTimer = setTimeout(() => { retryTimer = null; void flushTelemetry() }, 30_000)
          retryTimer.unref?.()
        }
        return
      }
    } finally {
      activeRequest = null
    }
    if (request.signal.aborted) continue
    const latest = readStore()
    const done = new Set(batch.map(row => row.id))
    latest.pending = latest.pending.filter(row => !done.has(row.id))
    if (rejected) latest.failedCount += batch.length
    else latest.sent = [...latest.sent, ...batch.map(({ event: { eventName, timestamp } }) => ({ eventName, timestamp }))].slice(-MAX_SENT)
    writeStore(latest)
  }
}

export function flushTelemetry(): Promise<void> {
  if (!flushPromise) {
    flushPromise = Promise.resolve()
      .then(drain)
      .catch((error) => {
        try { logWarn('telemetry', 'telemetry-outbox-flush-failed', undefined, error) } catch (logError) { ignoreExpectedError('telemetry-outbox-log-warn-teardown', logError) }
      })
      .finally(() => { flushPromise = null })
  }
  return flushPromise
}

registerInflightProbe('telemetry-outbox', {
  count: () => (flushPromise ? 1 : 0) + (retryTimer ? 1 : 0),
  settle: async () => {
    stopDelivery()
    if (flushPromise) await flushPromise.catch(() => undefined)
  },
})

export function recordTelemetryEvent(input: TelemetryProps, appVersion: string, locale: 'zh-CN' | 'en' = 'zh-CN'): boolean {
  try {
    const sessionId = getTelemetrySessionId()
    if (!sessionId) return false
    const event = buildTelemetryEnvelope(input, sessionId, appVersion, locale)
    const queued = enqueueTelemetryEvent(event)
    if (queued) void flushTelemetry()
    return queued
  } catch { return false } // A diagnostic write failure must not interrupt the task that just settled.
}
