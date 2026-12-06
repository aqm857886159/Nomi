import { app, BrowserWindow } from 'electron'
import { recordTelemetryEvent } from './telemetryOutbox'
import { recordTaskSettlement } from './taskSettlement'
import { projectDomainProblem } from '../shared/observability/errorTaxonomy'
import { getDesktopLocale } from '../desktopLocale'
import { readInstallAgeBucket, readTelemetrySettings } from './telemetrySettings'
import { startAppSessionExitTracking } from './sessionExit'

export function recordAppStarted(): void {
  const [major, minor] = app.getVersion().split('.').map((part) => Number.parseInt(part, 10) || 0)
  const osFamily = process.platform === 'darwin' ? 'macos' : process.platform === 'win32' ? 'windows' : process.platform === 'linux' ? 'linux' : 'other'
  const locale = getDesktopLocale()
  const lastExit = startAppSessionExitTracking({ enabled: readTelemetrySettings().enabled, app, existingWindows: BrowserWindow.getAllWindows() })
  if (lastExit !== 'unknown') {
    recordTaskSettlement('app.session', null, lastExit === 'clean' ? { result: 'success' }
      : { result: 'failure', ...projectDomainProblem('host', lastExit === 'unresponsive-killed' ? 'unresponsive' : 'crashed') })
  }
  const installAgeBucket = readInstallAgeBucket()
  recordTelemetryEvent({ eventName: 'app.started', props: { appMajor: major, appMinor: minor, osFamily, locale, lastExit, installAgeBucket } }, app.getVersion(), locale)
}
