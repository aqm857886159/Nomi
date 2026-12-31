import assert from 'node:assert/strict';
import type { ProviderCostActual } from '../../electron/vendor/cost';
import { readTaskCostActual } from '../../electron/tasks/taskResultReading';
import { runSamplesWithReceipts, type SampleReceipt } from './sampleReceipts';

// One current candidate per family, chosen from the checked public short-request prices.
export const CATALOG_LATEST_SAMPLES = [
  { family: 'Suno music', modelKey: 'suno-v6-mini', kind: 'text_to_audio', params: { instrumental: true } },
  // No V5.5 sample: on 2026-11-07 APIMart rejected version=v5.5 with HTTP 400 "已下线" (no charge).
  // Retiring the V5.5 rows is a separate change that waits on a class review; see the design card.
  { family: 'Suno sounds', modelKey: 'suno-sounds-v6-mini', kind: 'text_to_audio', params: { sound_type: 'one-shot' } },
  { family: 'Lyria', modelKey: 'flowmusic-lyria-3.5', kind: 'text_to_audio', params: { length: 1 } },
  { family: 'Seed Audio', modelKey: 'seed-audio-1.5', kind: 'text_to_audio', params: { modeId: 'generate' } },
  // No Agent-brain samples here: creators reach text models through the Agent, not this task bridge, so a bridge
  // order would test a path nobody uses. The brains are checked one turn each through the real Agent UI instead.
] as const;

export type CatalogLatestSample = (typeof CATALOG_LATEST_SAMPLES)[number];

export type SampleTaskResult = { id?: string; status: string; assets?: unknown; raw?: unknown };

/** The bridge answers in two shapes: `tasks.run` gives the task itself, `tasks.result` wraps it as `{ vendor, result }`. */
export function taskResultOf(response: unknown): SampleTaskResult {
  const wrapped = (response as { result?: unknown } | null)?.result;
  const result = (wrapped && typeof wrapped === 'object' ? wrapped : response) as SampleTaskResult | null;
  assert.ok(result && typeof result.status === 'string', 'task response carries no status');
  return result;
}

/**
 * Follow one accepted order to its end. Every query names the id the submit returned, so a missing id stops
 * here instead of asking the vendor for an empty task. Querying never places a new order.
 */
export async function settleSampleTask(
  submitted: unknown,
  query: (taskId: string) => Promise<unknown>,
  { timeoutMs, intervalMs }: { timeoutMs: number; intervalMs: number },
): Promise<SampleTaskResult> {
  const first = taskResultOf(submitted);
  if (first.status === 'succeeded' || first.status === 'failed') return first;
  const taskId = first.id?.trim();
  assert.ok(taskId, `accepted order has no task id (status=${first.status}); stop, do not resubmit`);
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    await new Promise(resolve => setTimeout(resolve, intervalMs));
    const latest = taskResultOf(await query(taskId));
    if (latest.status === 'succeeded' || latest.status === 'failed') return { ...latest, id: latest.id || taskId };
    assert.ok(Date.now() < deadline, `task ${taskId} still ${latest.status} after ${timeoutMs}ms`);
  }
}

/** 实际扣费：读产品自己的唯一扣费读法（electron/tasks/taskResultReading.ts）。没有就是「不知道」，不写 0。 */
export function actualChargeOf(raw: unknown): ProviderCostActual | null {
  return readTaskCostActual({ vendorKey: 'apimart', response: raw }).actualCost ?? null;
}

export type CatalogSampleOutcome = { status: string } & Record<string, unknown>;

/**
 * Both runners submit once per sample and stop on the first failure. Querying an accepted task is not a new order.
 * `from` resumes a paid run at one sample: samples before it already succeeded in a recorded run and are not paid for again.
 * Every sample leaves a receipt (task id, status, actual charge) through `record` the moment it ends, the failed one
 * included, so a stop never loses the receipts before it (see sampleReceipts.ts).
 */
export async function runCatalogLatestSamples(
  invoke: (sample: CatalogLatestSample, note: (fields: Record<string, unknown>) => void) => Promise<CatalogSampleOutcome>,
  { from, record }: { from?: string; record?: (receipt: SampleReceipt, all: readonly SampleReceipt[]) => void | Promise<void> } = {},
): Promise<SampleReceipt[]> {
  const { receipts, stoppedAt } = await runSamplesWithReceipts(CATALOG_LATEST_SAMPLES, { keyOf: sample => sample.modelKey, onFailure: 'stop', from, record },
    async (sample, note) => {
      const outcome = await invoke(sample, note);
      return outcome.status === 'succeeded'
        ? { ...outcome, ok: true }
        : { ...outcome, ok: false, error: `${sample.family}: ${outcome.status}` };
    });
  if (stoppedAt) {
    throw Object.assign(new Error(`${stoppedAt.key}: stop; do not retry this order (${stoppedAt.error ?? 'failed'})`), { receipts });
  }
  return receipts;
}
