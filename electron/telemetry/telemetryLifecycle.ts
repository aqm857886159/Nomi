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
  const { lastExit, stage } = settleAppSessionExit(readTelemetrySettings().enabled)
  if (lastExit !== 'unknown') {
    recordTaskSettlement('app.session', null, lastExit === 'clean' ? { result: 'success' }
      : { result: 'failure', ...projectDomainProblem('host', lastExit === 'unresponsive-killed' ? 'unresponsive' : 'crashed') })
  }
  const installAgeBucket = readInstallAgeBucket()
  recordTelemetryEvent({ eventName: 'app.started', props: { appMajor: major, appMinor: minor, osFamily, locale, lastExit, installAgeBucket } }, app.getVersion(), locale)
  // 上一次没好好结束：走到过哪一步另发一条（老收件口整条丢掉认不得的事件，所以不往 app.started 里加格子）。
  if (stage && lastExit !== 'clean' && lastExit !== 'unknown') recordTelemetryEvent({ eventName: 'app.previous_exit', props: { stage } }, app.getVersion(), locale)
}
