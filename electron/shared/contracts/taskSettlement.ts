import { isProblemIdentity, type NomiProblemIdentity } from '../observability/errorTaxonomy'
import type { DurationBucket } from './telemetry'

/** User-visible operations with a main-process terminal observation. */
export const SETTLED_TASKS = [
  'model.connect', 'image.generate', 'video.generate', 'sample.upscale', 'image.layers',
  'video.deconstruct', 'asset.import', 'video.export', 'agent.turn',
  'app.update.check', 'app.update.download', 'app.update.install', 'app.session',
] as const
export type SettledTask = typeof SETTLED_TASKS[number]
export const TASK_SETTLED_RESULTS = ['success', 'failure', 'cancelled'] as const
export type TaskSettledResult = typeof TASK_SETTLED_RESULTS[number]
export type SettlementOutcome =
  | { result: 'success'; class?: never; code?: never }
  | { result: 'cancelled'; class?: never; code?: never }
  | ({ result: 'failure' } & NomiProblemIdentity)
  | ({ result: 'cancelled' } & NomiProblemIdentity)
export type TaskSettledProps = { task: SettledTask; durationBucket: DurationBucket | 'unknown' } & SettlementOutcome

export function isTaskSettledProps(value: unknown): value is TaskSettledProps {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const raw = value as Record<string, unknown>
  if (!SETTLED_TASKS.some(task => task === raw.task)) return false
  const duration = raw.durationBucket
  // The previous session's exit and a resumed balance check have no observable start time.
  if (!(duration === '<1s' || duration === '1-5s' || duration === '>5s'
    || (duration === 'unknown' && (raw.task === 'app.session' || raw.task === 'model.connect' || raw.task === 'app.update.install')))) return false
  const identified = raw.result === 'failure' || (raw.result === 'cancelled' && ('class' in raw || 'code' in raw))
  const keys = identified ? ['task', 'result', 'durationBucket', 'class', 'code'] : ['task', 'result', 'durationBucket']
  if (Object.keys(raw).length !== keys.length || !keys.every(key => Object.prototype.hasOwnProperty.call(raw, key))) return false
  return identified ? isProblemIdentity(raw) : raw.result === 'success' || raw.result === 'cancelled'
}
