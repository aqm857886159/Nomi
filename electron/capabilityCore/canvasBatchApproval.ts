import crypto from "node:crypto";
import path from "node:path";
import { readJsonFile, writeJsonFileAtomic } from "../jsonFile";
import { stableAuthorizationJson, productionGenerationPayloadHash } from "../productionRun/productionGenerationAuthorization";
import type { GenerationAuthorizationProjectIdentity } from "../productionRun/prepareProductionGenerationAuthorization";
import { productionRunPaths } from "../productionRun/productionRunPaths";
import { readOptionalRunData } from "../productionRun/productionRunErrors";
import type { ProductionRun } from "../productionRun/productionRunTypes";
import type { CanvasGenerationQueueSnapshot } from "../shared/canvas/canvasGenerationQueue";
import { readCanvasNodeScopeFromRecord } from "../shared/canvas/canvasNodeScopeSnapshot";
import type { WorkspaceProjectRecordV2 } from "../workspace/workspaceTypes";
import type { CanvasConsentShot, CanvasShotGesture } from "./appIntegrationCanvasShot";
import type { CanvasConsent, CanvasPrice } from "./canvasApprovedSubmit";
import type { PlanCandidate } from "./executionContract";
import type { readCanvasProjectIdentity } from "./canvasShotRunApi";

export function linkCandidateSnapshot(run: ProductionRun | null | undefined, shotId: string | undefined): string | null {
  if (!run || !shotId) return null;
  const shot = run.generationPlan?.shots?.find((candidate) => candidate.shotId === shotId);
  if (!shot?.candidate) return null;
  // Sibling presentation can unseal every shot. Only the seal belongs to that lifecycle.
  const { sealedContractHash: _seal, ...candidate } = shot.candidate;
  return stableAuthorizationJson(candidate);
}

export function dispatchScopeHash(snapshot: string): string {
  return crypto.createHash("sha256").update(snapshot).digest("hex");
}

/** Freeze the same scope and quote for the first send and any proven refusal retry. */
export function bindCanvasDispatch(
  candidate: PlanCandidate, record: WorkspaceProjectRecordV2, nodeId: string, snapshot?: string, approved?: CanvasPrice,
): PlanCandidate {
  const scope = readCanvasNodeScopeFromRecord(record, nodeId);
  const selected = snapshot || (scope.status === "present" ? scope.snapshot : undefined);
  return { ...candidate, parameters: {
    ...candidate.parameters,
    ...(selected ? { dispatchScopeHash: dispatchScopeHash(selected) } : {}),
    ...(approved?.line ? { dispatchQuote: approved } : {}),
  } };
}

type PauseReason = CanvasGenerationQueueSnapshot["batches"][number]["pauseReason"];
export type CanvasApprovalRow = CanvasConsentShot & {
  runId: string;
  prices: readonly CanvasPrice[];
  draftDigest: string;
  scopeHash?: string;
  linkedDigest?: string;
  waveIndex: number;
  priority: number;
  needsApproval?: boolean;
};

export type CanvasBatchApproval = {
  schemaVersion: 1;
  id: string;
  lease: GenerationAuthorizationProjectIdentity;
  createdAt: number;
  senderId: number;
  gesture?: CanvasShotGesture;
  rows: CanvasApprovalRow[];
  pauseReason?: PauseReason;
  cancelRequested?: boolean;
  consecutiveFailures: number;
};

type Identity = ReturnType<typeof readCanvasProjectIdentity>;
type ReadRun = (projectId: string, runId: string) => ProductionRun | null;

function draftDigest(run: ProductionRun) {
  return productionGenerationPayloadHash({ origin: run.origin, candidate: run.generationPlan?.candidate });
}

export function linkedDigest(shot: CanvasConsentShot, read: ReadRun, projectId: string) {
  const link = shot.production;
  const candidate = link && linkCandidateSnapshot(read(projectId, link.runId), link.shotId);
  return candidate ? dispatchScopeHash(candidate) : undefined;
}

export function approvalRow(
  shot: CanvasConsentShot, run: ProductionRun, prices: readonly CanvasPrice[],
  record: WorkspaceProjectRecordV2, read: ReadRun, waves: Map<string, number>,
): CanvasApprovalRow {
  const scope = readCanvasNodeScopeFromRecord(record, shot.nodeId);
  const waveIndex = shot.approved.awaits.reduce((wave, slot) => Math.max(wave, (waves.get(slot.from) ?? 0) + 1), 0);
  waves.set(shot.nodeId, waveIndex);
  return {
    ...shot, runId: run.runId, prices, priority: 0, waveIndex, draftDigest: draftDigest(run),
    scopeHash: scope.status === "present" ? dispatchScopeHash(scope.snapshot) : undefined,
    linkedDigest: linkedDigest(shot, read, run.projectId),
  };
}

/** A draft may be edited, removed, or replaced independently of its original card. */
export function consentForRun(card: CanvasBatchApproval, run: ProductionRun, read: ReadRun, live: boolean): CanvasConsent | undefined {
  const row = card.rows.find(item => item.runId === run.runId);
  if (!row || row.needsApproval || card.cancelRequested || row.draftDigest !== draftDigest(run)
    || run.status !== "draft" || run.origin.host !== "canvas" || run.origin.nodeId !== row.nodeId
    || card.id !== run.origin.canvasBatchId || card.lease.projectId !== run.projectId
    || row.linkedDigest !== linkedDigest(row, read, run.projectId)) return;
  return {
    projectId: run.projectId, live, senderId: card.senderId, vendor: row.vendor, approved: row.approved,
    prices: row.prices, shownPrice: row.shownPrice, batch: new Map(card.rows.map(item => [item.nodeId, item.runId])),
  };
}

/**
 * Commit the entire card only after every draft and parent handover exists. A partial
 * write, copied project, or edited project file cannot mint a new spend decision.
 * Run jobs and presentation closures are still the only dispatch/settlement ledger.
 */
export function createCanvasApprovalStore(identity: (projectId: string) => Identity, signingKey: () => Buffer) {
  const file = (project: Identity, id: string) => path.join(productionRunPaths(project.projectRoot, id).dir, "canvas-approval.json");
  const sign = (card: CanvasBatchApproval) => crypto.createHmac("sha256", signingKey())
    .update(productionGenerationPayloadHash(card)).digest("hex");
  const matches = (project: Identity, card: CanvasBatchApproval) =>
    productionGenerationPayloadHash(project.lease) === productionGenerationPayloadHash(card.lease);

  return {
    current(card: CanvasBatchApproval): boolean {
      return matches(identity(card.lease.projectId), card);
    },
    save(card: CanvasBatchApproval): void {
      const project = identity(card.lease.projectId);
      if (!matches(project, card)) throw new Error("Canvas approval belongs to another project generation");
      writeJsonFileAtomic(file(project, card.id), { card, mac: sign(card) });
    },
    read(projectId: string, id: string): CanvasBatchApproval | undefined {
      const project = identity(projectId);
      const stored = readOptionalRunData(() => readJsonFile(file(project, id))) as
        { card: CanvasBatchApproval; mac: string } | null;
      const card = stored?.card;
      if (!card || card.schemaVersion !== 1 || card.id !== id || !matches(project, card)
        || stored.mac !== sign(card)) return;
      return card;
    },
  };
}

export type CanvasApprovalStore = ReturnType<typeof createCanvasApprovalStore>;
