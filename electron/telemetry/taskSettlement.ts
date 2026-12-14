import type { SettledTask, SettlementOutcome, TaskSettledProps } from '../shared/contracts/taskSettlement'
import { decideProblem, isProblemIdentity, type NomiProblemIdentity } from '../shared/observability/errorTaxonomy'
import { readGenerationFailureEvidence } from '../shared/generationFailureDetect'
import { VendorRequestError, encodeVendorErrorMessage } from '../shared/vendorFailure'
import { durationBucket } from './telemetryEvents'
import { logWarn } from '../logging/logger'

export function settlementIdentity(error: unknown): NomiProblemIdentity {
  const message = error instanceof VendorRequestError ? encodeVendorErrorMessage(error) : error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  const identity = isProblemIdentity(error) ? error : decideProblem(readGenerationFailureEvidence({ message, locale: 'en' }))
  // Copy only the two correlated fields. decideProblem also owns local-only display evidence.
  return { class: identity.class, code: identity.code } as NomiProblemIdentity
}

export function failedSettlement(error: unknown): NomiProblemIdentity & { result: 'failure' } {
  return { result: 'failure', ...settlementIdentity(error) }
}

async function openSettlementSink() {
  const [{ recordTelemetryEvent }, { app }] = await Promise.all([import('./telemetryOutbox'), import('electron')])
  return (props: TaskSettledProps) => recordTelemetryEvent({ eventName: 'task.settled', props }, app.getVersion())
}
let sink: ReturnType<typeof openSettlementSink> | undefined

/** Detached from the task promise. Neither storage errors nor an unavailable Electron host affect its result. */
export function recordTaskSettlement(task: SettledTask, durationMs: number | null, outcome: SettlementOutcome | (() => SettlementOutcome)): void {
  sink ??= openSettlementSink()
  void sink.then(record => {
    const settled = typeof outcome === 'function' ? outcome() : outcome
    record({ task, durationBucket: durationMs === null ? 'unknown' : durationBucket(durationMs), ...settled })
  }).catch((error) => logWarn('telemetry', 'task-settlement-record-failed', { task }, error))
}
