import path from "node:path";
import { quoteFinalRequest } from "../ai/onboarding/vendorPricePreview";
import type { RunTaskFn } from "../capabilityCore/core";
import { requestRendererDecision } from "../capabilityCore/rendererBridge";
import { readCatalog } from "../catalog/catalogStore";
import { getSettingsRoot } from "../settings/settingsRoot";
import { PROMPT_EXTRACTION_SPEND_INTENT } from "../shared/contracts/browserPromptExtraction";
import { UNCERTAIN_PRIOR_TRIAL_SPEND_INTENT } from "../shared/contracts/modelTrialSpend";
import { sumPricesByUnit } from "../shared/contracts/vendorPriceTotals";
import type { TaskRequest } from "../taskTypes";
import type { PendingSpendConfirm } from "./productionPendingSpend";
import { createSubmissionIntent, type AppSpendRequest, type AppSpendSource } from "./submissionIntent";

/** The quote is display data. Only the current Run presentation can authorize its job. */
export async function askForAppSpend(pending: PendingSpendConfirm, order: AppSpendRequest, request: TaskRequest) {
  const { vendor, model: modelKey, source } = order;
  const price = quoteFinalRequest({ vendorKey: vendor, request }, readCatalog());
  if (source?.kind === "certification" && price?.kind === "local") return true;
  const lines = [{ vendorKey: vendor, modelKey, price }];
  const browser = source?.kind === "browser" ? source : undefined;
  const reply = await requestRendererDecision("spend.confirm", {
    ...pending,
    projectId: browser?.projectId,
    nodeId: pending.operationId, vendor, modelKey, callCount: 1,
    intent: browser ? PROMPT_EXTRACTION_SPEND_INTENT : order.priorOutcomeUnknown ? UNCERTAIN_PRIOR_TRIAL_SPEND_INTENT : "generation",
    prompt: browser?.subject ?? "",
    ...(browser ? { legs: [{ role: "vision", vendor, modelKey }] } : {}),
    quote: { quoteId: pending.quoteId, lines, totals: sumPricesByUnit(lines) },
  }) as { confirmed?: boolean } | null;
  return reply?.confirmed === true;
}

/** Browser and certification operations have caller-owned unique IDs. A replay never starts another attempt. */
export function claimAppTask(operationId: string, request: AppSpendRequest & { source: AppSpendSource }) {
  const intent = createSubmissionIntent({ root: path.join(getSettingsRoot(), "app-executions"), scope: [operationId], operationId });
  const claimed = intent.claim(request);
  if (!claimed.owned) throw new Error("App task already claimed");
  return {
    submit: (dispatch: RunTaskFn, isActive?: () => boolean) => intent.submit(claimed, dispatch, isActive),
    finish: (status: string) => intent.recordResult(claimed.job.jobId, { status }),
  };
}
