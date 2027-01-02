import type { SpendQuoteLine } from "../contracts/spendQuote";

export const DEFAULT_CANVAS_BATCH_CONCURRENCY = 6;
export const QUEUE_BRAKE_THRESHOLD = 3;

export type CanvasGenerationQueueEntryState = "queued" | "running" | "success" | "error" | "cancelled" | "needs_approval" | "needs_reconcile";

/** Exhaustive settled table shared by main-process queue snapshots and renderer queue state. */
const SETTLED_QUEUE_STATES: Readonly<Record<CanvasGenerationQueueEntryState, boolean>> = {
  queued: false, running: false, success: true, error: true, cancelled: true, needs_approval: true, needs_reconcile: true,
};

export function isCanvasQueueEntrySettled(state: CanvasGenerationQueueEntryState): boolean {
  return SETTLED_QUEUE_STATES[state];
}

/** A project-scoped view in dispatch order. The authority to send stays in main. */
export type CanvasGenerationQueueSnapshot = Readonly<{
  batches: readonly Readonly<{
    id: string;
    projectId: string;
    createdAt: number;
    total: number;
    paused: boolean;
    cancelRequested: boolean;
    consecutiveFailures: number;
    pauseReason?: "network" | "consecutive-failures" | "manual";
  }>[];
  entries: readonly Readonly<{
    batchId: string;
    runRecordId: string;
    nodeId: string;
    waveIndex: number;
    state: CanvasGenerationQueueEntryState;
    enqueuedAt: number;
    startedAt?: number;
    endedAt?: number;
    waitingForProvider: boolean;
    dependsOn: readonly string[];
    quotes: readonly SpendQuoteLine[];
  }>[];
}>;
