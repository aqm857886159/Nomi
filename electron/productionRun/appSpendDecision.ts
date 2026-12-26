import path from "node:path";
import { quoteFinalRequest } from "../ai/onboarding/vendorPricePreview";
import type { RunTaskFn } from "../capabilityCore/core";
import { requestRendererDecision } from "../capabilityCore/rendererBridge";
import { readCatalog } from "../catalog/catalogStore";
import { getSettingsRoot } from "../settings/settingsRoot";
import { PROMPT_EXTRACTION_SPEND_INTENT } from "../shared/contracts/browserPromptExtraction";
import { SCRIPT_TRIAL_SPEND_INTENT, UNCERTAIN_PRIOR_TRIAL_SPEND_INTENT } from "../shared/contracts/modelTrialSpend";
import { sumPricesByUnit } from "../shared/contracts/vendorPriceTotals";
import type { TaskRequest } from "../taskTypes";
import type { PendingSpendConfirm } from "./productionPendingSpend";
import { createSubmissionIntent, type AppSpendRequest, type AppSpendSource, type SubmissionIntentReceipt } from "./submissionIntent";

/** The Run owns the pending job. Only the price owner can classify a request as local. */
export async function askForAppSpend(
  pending: PendingSpendConfirm, order: AppSpendRequest, request: TaskRequest,
  newAttemptRequiresUserConfirmation: boolean,
) {
  const { vendor, model: modelKey, source } = order;
  if (source?.kind === "text" || source?.kind === "adapter-compile" || source?.kind === "connector" || (source?.kind === "script-trial" && source.nth === 1)) return true;
  const browser = source?.kind === "browser" ? source : undefined;
  const mustAsk = !!browser || order.priorOutcomeUnknown || (order.explicitNew && newAttemptRequiresUserConfirmation);
  const price = quoteFinalRequest({ vendorKey: vendor, request }, readCatalog());
  if (!mustAsk && (price?.kind === "local" || order.spendDecidedBy === "policy:full_auto")) return true;
  const lines = [{ vendorKey: vendor, modelKey, price }];
  const reply = await requestRendererDecision("spend.confirm", {
    ...pending,
    projectId: browser?.projectId,
    nodeId: pending.operationId, vendor, modelKey, callCount: 1,
    intent: browser ? PROMPT_EXTRACTION_SPEND_INTENT : source?.kind === "script-trial" ? SCRIPT_TRIAL_SPEND_INTENT : order.priorOutcomeUnknown ? UNCERTAIN_PRIOR_TRIAL_SPEND_INTENT : "generation",
    prompt: browser?.subject ?? "",
    ...(browser ? { legs: [{ role: "vision", vendor, modelKey }] } : {}),
    quote: { quoteId: pending.quoteId, lines, totals: sumPricesByUnit(lines) },
  }) as { confirmed?: boolean } | null;
  return reply?.confirmed === true;
}

/** This exact order already exists. Its receipt says how it ended; nothing is sent again. */
export class AppTaskAlreadyClaimedError extends Error {
  constructor(readonly receipt: SubmissionIntentReceipt) { super("App task already claimed"); }
}

/**
 * Browser, text and certification operations have caller-owned unique IDs. A replay never starts another attempt.
 * All of them send through the shell's own executors, the same ones the canvas and the model trial use: every request they make is on
 * the hand-off ledger, so a request stopped on this machine is recorded as not sent instead of "outcome unknown".
 */
export function claimAppTask(operationId: string, request: AppSpendRequest & { source: AppSpendSource }) {
  const intent = createSubmissionIntent({ root: path.join(getSettingsRoot(), "app-executions"), scope: [operationId], operationId, networkTransport: "app-fetch" });
  const claimed = intent.claim(request);
  if (!claimed.owned) throw new AppTaskAlreadyClaimedError(claimed.receipt);
  return {
    submit: (dispatch: RunTaskFn, isActive?: () => boolean) => intent.submit(claimed, dispatch, isActive),
    finish: (status: string) => intent.recordResult(claimed.job.jobId, { status }),
    receipt: () => intent.current(claimed.job.jobId),
  };
}
