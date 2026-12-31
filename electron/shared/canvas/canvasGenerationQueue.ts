import type { SpendQuoteLine } from "../contracts/spendQuote";

export const DEFAULT_CANVAS_BATCH_CONCURRENCY = 6;
export const QUEUE_BRAKE_THRESHOLD = 3;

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
    state: "queued" | "running" | "success" | "error" | "cancelled" | "needs_approval" | "needs_reconcile";
    enqueuedAt: number;
    startedAt?: number;
    endedAt?: number;
    waitingForProvider: boolean;
    dependsOn: readonly string[];
    quotes: readonly SpendQuoteLine[];
  }>[];
}>;
