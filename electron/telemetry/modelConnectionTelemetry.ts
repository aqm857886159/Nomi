import { app } from 'electron'
import { getDesktopLocale } from '../desktopLocale'
import type { ModelClass, OnboardingStep } from '../shared/contracts/telemetry'
import type { NomiProblemIdentity } from '../shared/observability/errorTaxonomy'
import { recordTelemetryEvent } from './telemetryOutbox'
import { recordTaskSettlement } from './taskSettlement'
import { logWarn } from '../logging/logger'

export function modelConnectionAttempt(providerClass: ModelClass) {
  const start = Date.now()
  function step(step: OnboardingStep, problem?: NomiProblemIdentity): void {
    if (step === 'verify_failed' && problem) recordTaskSettlement('model.connect', Date.now() - start, { result: 'failure', ...problem })
    if (step === 'verify_succeeded') recordTaskSettlement('model.connect', Date.now() - start, { result: 'success' })
    void Promise.resolve().then(() => recordTelemetryEvent({
      eventName: 'onboarding.step', props: { step, providerClass, ...problem },
    }, app.getVersion(), getDesktopLocale())).catch((error) => {
      try { logWarn('telemetry', 'onboarding-telemetry-record-failed', { step }, error) } catch { /* 卸载/部分 mock 时不把遥测错误升级为未处理拒绝 */ }
    })
  }
  step('key_submitted')
  return step
}
