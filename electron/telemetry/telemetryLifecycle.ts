import { app } from 'electron'
import { recordTelemetryEvent } from './telemetryOutbox'
import { recordTaskSettlement } from './taskSettlement'
import { projectDomainProblem } from '../shared/observability/errorTaxonomy'
import { getDesktopLocale } from '../desktopLocale'
import { readInstallAgeBucket, readTelemetrySettings } from './telemetrySettings'
import { settleAppSessionExit } from './sessionExit'

export function recordAppStarted(): void {
  const [major, minor] = app.getVersion().split('.').map((part) => Number.parseInt(part, 10) || 0)
  const osFamily = process.platform === 'darwin' ? 'macos' : process.platform === 'win32' ? 'windows' : process.platform === 'linux' ? 'linux' : 'other'
  const locale = getDesktopLocale()
  const { lastExit } = settleAppSessionExit(readTelemetrySettings().enabled)
  if (lastExit !== 'unknown') {
    recordTaskSettlement('app.session', null, lastExit === 'clean' ? { result: 'success' }
      : { result: 'failure', ...projectDomainProblem('host', lastExit === 'unresponsive-killed' ? 'unresponsive' : 'crashed') })
  }
  const installAgeBucket = readInstallAgeBucket()
  recordTelemetryEvent({ eventName: 'app.started', props: { appMajor: major, appMinor: minor, osFamily, locale, lastExit, installAgeBucket } }, app.getVersion(), locale)
}
