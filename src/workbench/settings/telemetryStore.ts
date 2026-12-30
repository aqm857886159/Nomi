/**
 * Single renderer-side telemetry settings store (`useSyncExternalStore` + explicit `TelemetryViewState`).
 *
 * Replaces duplicate `useState<TelemetrySettingsView | null>(null)` + silent `catch {}` across
 * `TelemetrySection` and `V4ConsentCard`. Subscribes to both main-process push broadcasts
 * (`nomi:settings:telemetry-changed`) and in-window `TELEMETRY_SETTINGS_SYNC_EVENT`, and always
 * distinguishes `loading`, `unavailable` (with explicit error + retry), and `ready`.
 */
import React from 'react'
import type {
  TelemetryChoice,
  TelemetrySettingsView,
  TelemetrySummary,
  TelemetryViewState,
} from '../../../electron/shared/contracts/telemetry'
import { assertNever, type RemoteState } from '../../../electron/shared/contracts/remoteState'
import { getDesktopBridge } from '../../desktop/bridge'
import {
  ensureTelemetryMigrated,
  notifyTelemetrySettingsChanged,
  TELEMETRY_SETTINGS_SYNC_EVENT,
} from '../onboarding/onboardingState'

export type TelemetryStoreSnapshot = Readonly<{
  viewState: TelemetryViewState
  summary: TelemetrySummary | null
  hasApi: boolean
}>

type TelemetryPayload = Readonly<{
  settings: TelemetrySettingsView
  summary: TelemetrySummary | null
}>

type TelemetryStoreInternals = {
  apiRef: object | null
  remote: RemoteState<TelemetryPayload, Error>
  revision: number
  generation: number
  lastGood: TelemetryPayload | null
  inFlight: Promise<void> | null
  dispatchingSelfSync: boolean
  listeners: Set<() => void>
  cleanupExternal: (() => void) | null
  snapshotMemo: TelemetryStoreSnapshot
}

function normalizeTelemetryError(caught: unknown): Error {
  if (caught instanceof Error) return caught
  return new Error(String(caught || 'Telemetry settings unavailable'))
}

function buildSnapshot(
  remote: RemoteState<TelemetryPayload, Error>,
  hasApi: boolean,
): TelemetryStoreSnapshot {
  switch (remote.status) {
    case 'uninitialized':
      return Object.freeze({
        viewState: Object.freeze({ status: 'loading' as const }),
        summary: null,
        hasApi,
      })
    case 'loading':
      return Object.freeze({
        viewState: Object.freeze(
          remote.stale
            ? { status: 'loading' as const, stale: remote.stale.settings }
            : { status: 'loading' as const },
        ),
        summary: remote.stale?.summary ?? null,
        hasApi,
      })
    case 'failed':
      return Object.freeze({
        viewState: Object.freeze(
          remote.stale
            ? { status: 'unavailable' as const, error: remote.error.message, stale: remote.stale.settings }
            : { status: 'unavailable' as const, error: remote.error.message },
        ),
        summary: remote.stale?.summary ?? null,
        hasApi,
      })
    case 'ready':
      return Object.freeze({
        viewState: Object.freeze({
          status: 'ready' as const,
          settings: remote.data.settings,
          revision: remote.revision,
        }),
        summary: remote.data.summary,
        hasApi,
      })
    default:
      return assertNever(remote)
  }
}

const store: TelemetryStoreInternals = {
  apiRef: null,
  remote: { status: 'uninitialized' },
  revision: 0,
  generation: 0,
  lastGood: null,
  inFlight: null,
  dispatchingSelfSync: false,
  listeners: new Set(),
  cleanupExternal: null,
  snapshotMemo: buildSnapshot({ status: 'uninitialized' }, false),
}

function dispatchTelemetrySyncFromStore(): void {
  store.dispatchingSelfSync = true
  try {
    notifyTelemetrySettingsChanged()
  } finally {
    store.dispatchingSelfSync = false
  }
}

function currentApi() {
  return getDesktopBridge()?.settings?.telemetry ?? null
}

function emit(): void {
  store.snapshotMemo = buildSnapshot(store.remote, Boolean(currentApi()))
  for (const listener of [...store.listeners]) listener()
}

function syncApiIdentity(): void {
  const api = currentApi()
  if (api === store.apiRef) return
  store.cleanupExternal?.()
  store.cleanupExternal = null
  store.apiRef = api
  store.generation += 1
  store.inFlight = null
  store.lastGood = null
  store.remote = { status: 'uninitialized' }
  store.snapshotMemo = buildSnapshot(store.remote, Boolean(api))
  if (api && store.listeners.size > 0) {
    installExternalListeners(api)
  }
}

function applyPushedTelemetryView(nextView: TelemetrySettingsView): void {
  if (!nextView || typeof nextView !== 'object') return
  store.revision += 1
  const payload: TelemetryPayload = Object.freeze({
    settings: nextView,
    summary: store.lastGood?.summary ?? null,
  })
  store.lastGood = payload
  store.remote = { status: 'ready', data: payload, revision: store.revision }
  emit()
}

function installExternalListeners(api: NonNullable<ReturnType<typeof currentApi>>): void {
  store.cleanupExternal?.()
  const unsubBridge = api.onChanged?.((nextView) => {
    applyPushedTelemetryView(nextView)
    if (typeof api.summary === 'function' && store.lastGood?.summary !== null) {
      void refreshTelemetrySummaryOnly()
    }
  })
  const onSyncEvent = (): void => {
    if (store.dispatchingSelfSync) return
    void hydrateTelemetryStore({ force: true, includeSummary: store.lastGood?.summary !== null })
  }
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener(TELEMETRY_SETTINGS_SYNC_EVENT, onSyncEvent)
  }
  store.cleanupExternal = () => {
    unsubBridge?.()
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener(TELEMETRY_SETTINGS_SYNC_EVENT, onSyncEvent)
    }
  }
}

async function refreshTelemetrySummaryOnly(): Promise<void> {
  const api = currentApi()
  if (!api || typeof api.summary !== 'function') return
  const generation = store.generation
  try {
    const summary = await api.summary()
    if (generation !== store.generation || store.remote.status !== 'ready') return
    const nextPayload: TelemetryPayload = Object.freeze({
      settings: store.remote.data.settings,
      summary,
    })
    store.lastGood = nextPayload
    store.remote = { status: 'ready', data: nextPayload, revision: store.remote.revision }
    emit()
  } catch (error) {
    if (generation !== store.generation) return
    const normalized = normalizeTelemetryError(error)
    store.remote = store.lastGood
      ? { status: 'failed', error: normalized, stale: store.lastGood }
      : { status: 'failed', error: normalized }
    emit()
  }
}

function subscribeTelemetryStore(listener: () => void): () => void {
  syncApiIdentity()
  const wasEmpty = store.listeners.size === 0
  store.listeners.add(listener)
  const api = currentApi()
  if (wasEmpty && api) {
    installExternalListeners(api)
  }
  return () => {
    store.listeners.delete(listener)
    if (store.listeners.size === 0) {
      store.cleanupExternal?.()
      store.cleanupExternal = null
    }
  }
}

function getTelemetryStoreSnapshot(): TelemetryStoreSnapshot {
  syncApiIdentity()
  return store.snapshotMemo
}

async function hydrateTelemetryStore(
  options: { force?: boolean; includeSummary?: boolean } = {},
): Promise<void> {
  syncApiIdentity()
  const api = currentApi()
  if (!api) return
  const wantSummary = Boolean(options.includeSummary) && typeof api.summary === 'function'
  if (
    !options.force
    && store.remote.status === 'ready'
    && (!wantSummary || store.remote.data.summary !== null)
  ) {
    return
  }
  if (!options.force && store.inFlight) return store.inFlight

  const generation = store.generation
  if (store.remote.status === 'uninitialized' || store.remote.status === 'failed') {
    store.remote = store.lastGood
      ? { status: 'loading', stale: store.lastGood }
      : { status: 'loading' }
    emit()
  }

  let currentPromise: Promise<void> | null = null
  const promise = (async () => {
    try {
      await ensureTelemetryMigrated()
      if (generation !== store.generation) return
      const [settings, summary] = await Promise.all([
        api.get(),
        wantSummary ? api.summary() : Promise.resolve(store.lastGood?.summary ?? null),
      ])
      if (generation !== store.generation) return
      store.revision += 1
      const payload: TelemetryPayload = Object.freeze({ settings, summary })
      store.lastGood = payload
      store.remote = { status: 'ready', data: payload, revision: store.revision }
      emit()
    } catch (caught: unknown) {
      if (generation !== store.generation) return
      const error = normalizeTelemetryError(caught)
      store.remote = store.lastGood
        ? { status: 'failed', error, stale: store.lastGood }
        : { status: 'failed', error }
      emit()
    } finally {
      if (store.inFlight === currentPromise) store.inFlight = null
    }
  })()

  currentPromise = promise
  store.inFlight = promise
  return promise
}

export async function applyTelemetryChoice(
  payload: TelemetryChoice,
  options: { includeSummary?: boolean } = {},
): Promise<TelemetrySettingsView | null> {
  syncApiIdentity()
  const api = currentApi()
  if (!api) return null
  const generation = store.generation
  try {
    let next = await api.set(payload)
    if (next.enabled && !next.disclosedAt && typeof api.markDisclosed === 'function') {
      next = await api.markDisclosed().catch((error: unknown) => {
        void error
        return next
      })
    }
    const wantSummary = Boolean(options.includeSummary) && typeof api.summary === 'function'
    const summary = wantSummary ? await api.summary() : (store.lastGood?.summary ?? null)
    if (generation !== store.generation) return next
    store.revision += 1
    const nextPayload: TelemetryPayload = Object.freeze({ settings: next, summary })
    store.lastGood = nextPayload
    store.remote = { status: 'ready', data: nextPayload, revision: store.revision }
    emit()
    dispatchTelemetrySyncFromStore()
    return next
  } catch (caught: unknown) {
    if (generation === store.generation) {
      const error = normalizeTelemetryError(caught)
      store.remote = store.lastGood
        ? { status: 'failed', error, stale: store.lastGood }
        : { status: 'failed', error }
      emit()
    }
    throw caught
  }
}

export async function markTelemetryDisclosedInStore(): Promise<TelemetrySettingsView | null> {
  syncApiIdentity()
  const api = currentApi()
  if (!api || typeof api.markDisclosed !== 'function') return null
  const generation = store.generation
  const next = await api.markDisclosed()
  if (generation !== store.generation) return next
  store.revision += 1
  const nextPayload: TelemetryPayload = Object.freeze({
    settings: next,
    summary: store.lastGood?.summary ?? null,
  })
  store.lastGood = nextPayload
  store.remote = { status: 'ready', data: nextPayload, revision: store.revision }
  emit()
  return next
}

export async function deleteAllTelemetryData(): Promise<void> {
  syncApiIdentity()
  const api = currentApi()
  if (!api) return
  const generation = store.generation
  try {
    await api.deleteAll()
    await hydrateTelemetryStore({ force: true, includeSummary: true })
    if (generation === store.generation) {
      dispatchTelemetrySyncFromStore()
    }
  } catch (caught: unknown) {
    if (generation === store.generation) {
      const error = normalizeTelemetryError(caught)
      store.remote = store.lastGood
        ? { status: 'failed', error, stale: store.lastGood }
        : { status: 'failed', error }
      emit()
    }
    throw caught
  }
}

/** @internal 只给测试用 */
export function resetTelemetryStoreForTests(): void {
  store.cleanupExternal?.()
  store.cleanupExternal = null
  store.apiRef = null
  store.remote = { status: 'uninitialized' }
  store.revision = 0
  store.generation += 1
  store.lastGood = null
  store.inFlight = null
  store.snapshotMemo = buildSnapshot(store.remote, Boolean(currentApi()))
  emit()
}

export function useTelemetryStore(
  options: { includeSummary?: boolean; enabled?: boolean } = {},
): TelemetryStoreSnapshot & { reload: () => Promise<void> } {
  const enabled = options.enabled !== false
  const includeSummary = Boolean(options.includeSummary)
  const snapshot = React.useSyncExternalStore(
    subscribeTelemetryStore,
    getTelemetryStoreSnapshot,
    getTelemetryStoreSnapshot,
  )

  React.useEffect(() => {
    if (!enabled || !snapshot.hasApi) return
    void hydrateTelemetryStore({ includeSummary })
  }, [enabled, includeSummary, snapshot.hasApi])

  const reload = React.useCallback(
    () => hydrateTelemetryStore({ force: true, includeSummary }),
    [includeSummary],
  )

  return { ...snapshot, reload }
}
