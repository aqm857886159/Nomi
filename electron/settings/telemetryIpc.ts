import * as electron from 'electron'
import type { LegacyTelemetryConsent, TelemetrySettingsView } from '../shared/contracts/telemetry'
import { assertTrustedSender } from '../ipcSenderGuard'
import { logWarn } from '../logging/logger'
import { applyTelemetryConsent, deleteTelemetryData, readTelemetrySummary, recordTelemetryEvent } from '../telemetry/telemetryOutbox'
import { isTelemetryProps, type TelemetryEventName, type TelemetryProps } from '../telemetry/telemetryEvents'
import { clearTelemetrySession, markTelemetryDisclosed, migrateTelemetryConsent, readTelemetrySettings, writeTelemetrySettings } from '../telemetry/telemetrySettings'
import { failedSettlement, recordTaskSettlement } from '../telemetry/taskSettlement'
import { isProblemIdentity } from '../shared/observability/errorTaxonomy'
import { intakeConfigured } from '../telemetry/intakeClient'
import { modelClassOfVendor } from '../telemetry/agentToolFailureTelemetry'
import { takeMainStallTelemetryWindow } from '../diagnostics/stallMonitor'
import { mainStallCountBucket, mainStallMaxBucket } from '../shared/contracts/telemetry'

const { app, ipcMain } = electron

export type { TelemetrySettingsView } from '../shared/contracts/telemetry'

export const TELEMETRY_CHANGED_IPC_CHANNEL = 'nomi:settings:telemetry-changed'

let telemetryBroadcaster: ((channel: string, nextView: TelemetrySettingsView) => void) | undefined

export function registerTelemetryBroadcaster(
  broadcast: ((channel: string, nextView: TelemetrySettingsView) => void) | undefined,
): void {
  telemetryBroadcaster = broadcast
}

function broadcastTelemetryChange(nextView: TelemetrySettingsView): void {
  if (telemetryBroadcaster) {
    telemetryBroadcaster(TELEMETRY_CHANGED_IPC_CHANNEL, nextView)
    return
  }
  const browserWindow = Object.prototype.hasOwnProperty.call(electron, 'BrowserWindow')
    ? electron.BrowserWindow
    : undefined
  if (!browserWindow || typeof browserWindow.getAllWindows !== 'function') return
  for (const win of browserWindow.getAllWindows()) {
    if (win.isDestroyed() || win.webContents.isDestroyed()) continue
    try {
      win.webContents.send(TELEMETRY_CHANGED_IPC_CHANNEL, nextView)
    } catch (error) {
      logWarn('telemetry', 'window-sync-failed', undefined, error)
    }
  }
}

function view(settings = readTelemetrySettings()): TelemetrySettingsView {
  return { ...settings, endpointConfigured: intakeConfigured(), status: settings.enabled ? (intakeConfigured() ? 'configured' : 'unconfigured') : 'disabled' }
}

export function registerTelemetryIpc(): void {
  ipcMain.handle('nomi:settings:telemetry-get', (event) => {
    assertTrustedSender(event)
    return view()
  })
  ipcMain.handle('nomi:settings:telemetry-migrate', (event, legacy: LegacyTelemetryConsent) => {
    assertTrustedSender(event)
    const settings = migrateTelemetryConsent(legacy)
    applyTelemetryConsent(settings)
    const nextView = view(settings)
    broadcastTelemetryChange(nextView)
    return nextView
  })
  ipcMain.handle('nomi:settings:telemetry-disclosed', (event) => {
    assertTrustedSender(event)
    const settings = markTelemetryDisclosed()
    applyTelemetryConsent(settings)
    const nextView = view(settings)
    broadcastTelemetryChange(nextView)
    return nextView
  })
  ipcMain.handle('nomi:settings:telemetry-set', (event, payload: unknown) => {
    assertTrustedSender(event)
    // If a previous revoke was interrupted after saving settings, erase its pending data
    // under the previous permissions before accepting a wider choice.
    applyTelemetryConsent(readTelemetrySettings())
    const settings = writeTelemetrySettings(payload)
    applyTelemetryConsent(settings)
    const nextView = view(settings)
    broadcastTelemetryChange(nextView)
    return nextView
  })
  ipcMain.handle('nomi:settings:telemetry-summary', (event) => {
    assertTrustedSender(event)
    return readTelemetrySummary()
  })
  ipcMain.handle('nomi:settings:telemetry-delete', (event) => {
    assertTrustedSender(event)
    clearTelemetrySession()
    const result = deleteTelemetryData()
    broadcastTelemetryChange(view())
    return result
  })
  // APIMart verification owns an in-window balance recheck; the other model-connect entries settle directly in main.
  const modelChecks = new WeakMap<Electron.WebContents, number>()
  ipcMain.handle('nomi:telemetry:track', (event, payload: unknown) => {
    assertTrustedSender(event)
    if (!payload || typeof payload !== 'object') return { queued: false }
    const raw = payload as { eventName?: unknown; props?: unknown; locale?: unknown; vendorKey?: unknown }
    const eventName = raw.eventName as TelemetryEventName
    // The sole automatic trajectory producer is the main-process lane projection.
    if (eventName === 'agent.trajectory.submitted' || eventName === 'task.settled') return { queued: false }
    const props = withMainProcessFacts(eventName, raw.props, raw.vendorKey)
    if (!isTelemetryProps(props, eventName)) return { queued: false }
    if (eventName === 'onboarding.step' && props && typeof props === 'object' && 'step' in props) {
      if (props.step === 'key_submitted') modelChecks.set(event.sender, Date.now())
      if (props.step === 'verify_failed' || props.step === 'verify_succeeded') {
        const since = modelChecks.get(event.sender)
        modelChecks.delete(event.sender)
        recordTaskSettlement('model.connect', since === undefined ? null : Date.now() - since,
          isProblemIdentity(props) ? () => failedSettlement(props) : { result: 'success' })
      }
    }
    return { queued: recordTelemetryEvent({ eventName, props } as TelemetryProps, app.getVersion(), raw.locale === 'en' ? 'en' : 'zh-CN') }
  })
}

/**
 * 渲染层交来的事件里，有两格只有主进程说了算（2026-11-13）：
 *   · generation.completed 的 `modelClass`：渲染层只带 vendorKey 过 IPC，这里按内置种子表归成三类，vendorKey 本身不进事件；
 *   · perf.session.summary 的主进程停顿两格：取主进程卡顿监视器的内存计数（上次取数以来）。
 * 只读内存，不读盘（设计卡 ★7）。渲染层自己填的同名格一律被覆盖。
 */
export function withMainProcessFacts(eventName: TelemetryEventName, props: unknown, vendorKey: unknown): unknown {
  if (!props || typeof props !== 'object' || Array.isArray(props)) return props
  if (eventName === 'generation.completed') return { ...props, modelClass: modelClassOfVendor(typeof vendorKey === 'string' ? vendorKey : undefined) }
  if (eventName === 'onboarding.step') {
    const classified = typeof vendorKey === 'string' && vendorKey.trim() ? { ...props, providerClass: modelClassOfVendor(vendorKey) } : props
    return classified
  }
  if (eventName === 'perf.session.summary') {
    const stall = takeMainStallTelemetryWindow()
    return { ...props, mainStallMax: mainStallMaxBucket(stall?.maxMs ?? null), mainStallCount: mainStallCountBucket(stall?.count ?? null) }
  }
  return props
}
