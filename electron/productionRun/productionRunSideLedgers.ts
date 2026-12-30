import { gateDecisionLapsed } from "./anchorCheckpoint";
import { applyBudgetEntry, summarizeBudgetLedger, type BudgetLedger, type BudgetLedgerEntry } from "./budgetLedger";
import { assertProductionPolicyReady } from "./productionPolicyReadiness";
import { queuedForProvider } from "../shared/productionShotJobs";
import type { Approval, ProductionRun, RunCommand } from "./productionRunTypes";

export type BatchSideLedgers = {
  approvals?: Approval[];
  newApprovals: Approval[];
  ledger?: BudgetLedger;
  newBudgetEntries: BudgetLedgerEntry[];
};

export type SideLedgerReaders = {
  readApprovals: () => Approval[];
  replayBudget: (currency: string) => BudgetLedger;
};

function objectValue(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`Invalid ${label}`);
  return value as Record<string, unknown>;
}

function approvalFromPayload(value: unknown, runId: string): Approval {
  const record = objectValue(value, "approval");
  if (record.runId !== runId || typeof record.approvalId !== "string" || !record.approvalId.trim()) {
    throw new Error("Invalid production approval");
  }
  return record as Approval;
}

function budgetEntryFromPayload(value: unknown): BudgetLedgerEntry {
  const record = objectValue(value, "budget entry");
  if (typeof record.billingEntryId !== "string" || !record.billingEntryId.trim() || typeof record.kind !== "string") {
    throw new Error("Invalid budget entry");
  }
  return record as BudgetLedgerEntry;
}


function stageApproval(sideLedgers: BatchSideLedgers, readApprovals: () => Approval[], approval: Approval): void {
  const approvals = (sideLedgers.approvals ??= readApprovals());
  const existing = approvals.find((item) => item.approvalId === approval.approvalId);
  if (existing && JSON.stringify(existing) !== JSON.stringify(approval)) throw new Error("Approval id conflict");
  if (!existing) {
    approvals.push(approval);
    sideLedgers.newApprovals.push(approval);
  }
}

function stageBudgetEntry(
  sideLedgers: BatchSideLedgers,
  replayLedger: (currency: string) => BudgetLedger,
  currency: string,
  entry: BudgetLedgerEntry,
): BudgetLedger {
  const ledger = (sideLedgers.ledger ??= replayLedger(currency));
  const nextLedger = applyBudgetEntry(ledger, entry);
  if (nextLedger !== ledger) {
    sideLedgers.ledger = nextLedger;
    sideLedgers.newBudgetEntries.push(entry);
  }
  return nextLedger;
}

export function bufferCancelledQueueReleases(
  sideLedgers: BatchSideLedgers,
  readers: SideLedgerReaders,
  run: ProductionRun,
  timestamp: string,
): ProductionRun {
  if (run.status !== "cancelled") return run;
  let changed = false;
  for (const job of run.jobs) {
    if (!queuedForProvider(job)) continue;
    const reservationId = `${run.runId}:${job.jobId}:${job.attempt}`;
    const ledger = (sideLedgers.ledger ??= readers.replayBudget(run.budget.currency));
    const reservation = ledger.reservations[reservationId];
    if (reservation?.status !== "reserved" || reservation.jobId !== job.jobId) continue;
    stageBudgetEntry(sideLedgers, readers.replayBudget, run.budget.currency, {
      billingEntryId: `${reservationId}:release-cancelled-queue`,
      kind: "release",
      reservationId,
      providerSafe: true,
      occurredAt: timestamp,
    });
    changed = true;
  }
  return changed && sideLedgers.ledger
    ? { ...run, budget: summarizeBudgetLedger(sideLedgers.ledger) }
    : run;
}

export function bufferApprovalRecordCommand(
  sideLedgers: BatchSideLedgers,
  readers: SideLedgerReaders,
  runId: string,
  current: ProductionRun,
  command: RunCommand,
  timestamp: string,
) {
  const approval = approvalFromPayload(command.payload.approval, runId);
  stageApproval(sideLedgers, readers.readApprovals, approval);
  return { run: { ...current, updatedAt: timestamp }, eventType: "approval.recorded", message: approval.approvalId };
}

export function bufferBudgetEntryCommand(
  sideLedgers: BatchSideLedgers,
  readers: SideLedgerReaders,
  current: ProductionRun,
  command: RunCommand,
  timestamp: string,
) {
  const entry = budgetEntryFromPayload(command.payload.entry);
  const nextLedger = stageBudgetEntry(sideLedgers, readers.replayBudget, current.budget.currency, entry);
  return {
    run: { ...current, budget: summarizeBudgetLedger(nextLedger), updatedAt: timestamp },
    eventType: `budget.${entry.kind}`,
    message: entry.billingEntryId,
  };
}

export function bufferApprovedGateSideLedgers(
  sideLedgers: BatchSideLedgers,
  readers: SideLedgerReaders,
  runId: string,
  current: ProductionRun,
  command: RunCommand,
  timestamp: string,
): ProductionRun["budget"] | null {
  const gateId = typeof command.payload.gateId === "string" ? command.payload.gateId.trim() : "";
  const gate = current.gates.find((item) => item.gateId === gateId);
  if (!gate) throw new Error(`Production gate not found: ${gateId}`);
  if (gateDecisionLapsed(gate, Date.parse(timestamp))) throw new Error("Production gate has expired");
  // The budget authorization + policy-readiness check is ONLY for a spend gate (budget_envelope).
  // P4 S4 adds anchor_checkpoint gates that carry the anchor jobIds for reference but authorize NO
  // budget — the checkpoint asks "does the face look right?", not "may Nomi spend?" (the receipt
  // already covered the batch at confirmation). Firing this branch for it would (a) demand
  // policy.maxSpend be set and (b) re-authorize the ledger — neither is correct for a free checkpoint.
  if (gate.scope !== "budget_envelope" || gate.jobIds.length === 0) return null;
  const jobs = gate.jobIds.map((jobId) => {
    const job = current.jobs.find((item) => item.jobId === jobId);
    if (!job) throw new Error(`Production job not found: ${jobId}`);
    return job;
  });
  const authorizationEnvelope = gate.authorizationDigest ? gate.authorizationEnvelope : undefined;
  const receiptId = typeof command.payload.receiptId === "string" ? command.payload.receiptId.trim() : "";
  if (gate.authorizationDigest) {
    if (
      !authorizationEnvelope
      || !receiptId
      || gate.planHash !== gate.authorizationDigest
      || authorizationEnvelope.gateId !== gate.gateId
      || authorizationEnvelope.costScope !== gate.costScope
      || authorizationEnvelope.expiresAt !== gate.expiresAt
      || authorizationEnvelope.jobs.map((job) => job.jobId).join("\n") !== gate.jobIds.join("\n")
      || jobs.some((job) => job.authorizationDigest !== gate.authorizationDigest)
    ) {
      throw new Error("Generation authorization gate is incomplete or inconsistent");
    }
  }
  assertProductionPolicyReady(current.policy, jobs);
  const maxSpend = authorizationEnvelope?.budget.maximum ?? current.policy.maxSpend!;
  const ledgerCeiling = authorizationEnvelope?.budget.ledgerCeiling ?? maxSpend;
  const approval: Approval = {
    approvalId: `approval:${gate.gateId}`,
    runId,
    scope: gate.scope,
    planHash: gate.planHash,
    ...(gate.authorizationDigest ? { authorizationDigest: gate.authorizationDigest } : {}),
    ...(receiptId ? { receiptId } : {}),
    jobIds: [...gate.jobIds],
    allowedProviders: [...new Set(jobs.map((job) => job.provider))],
    allowedModels: [...new Set(jobs.map((job) => job.model))],
    currency: current.budget.currency,
    maxSpend,
    maxAttemptsPerJob: current.policy.maxAttemptsPerJob,
    decidedAt: timestamp,
    expiresAt: gate.expiresAt,
  };
  const approvals = (sideLedgers.approvals ??= readers.readApprovals());
  const existingApproval = approvals.find((item) => item.approvalId === approval.approvalId);
  if (existingApproval && JSON.stringify(existingApproval) !== JSON.stringify(approval)) {
    throw new Error("Approval id conflict");
  }
  const authorization: BudgetLedgerEntry = {
    billingEntryId: `${approval.approvalId}:authorize`,
    kind: "authorize",
    amount: ledgerCeiling,
    occurredAt: timestamp,
  };
  const nextLedger = stageBudgetEntry(sideLedgers, readers.replayBudget, current.budget.currency, authorization);
  if (!existingApproval) {
    approvals.push(approval);
    sideLedgers.newApprovals.push(approval);
  }
  return summarizeBudgetLedger(nextLedger);
}
