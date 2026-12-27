import { randomUUID } from "node:crypto";
import path from "node:path";
import { quoteFinalRequest, quoteSpendLine } from "../ai/onboarding/vendorPricePreview";
import { localAssetUrl } from "../assets/assetPaths";
import type { RunTaskFn } from "../capabilityCore/core";
import { requestRendererDecision } from "../capabilityCore/rendererBridge";
import { readCatalog } from "../catalog/catalogStore";
import { desktopT } from "../i18n";
import { getSettingsRoot } from "../settings/settingsRoot";
import { fillApprovedRequest, type ApprovedRequest } from "../shared/canvas/approvedRequest";
import { DECONSTRUCT_ASK_ABOVE_CALLS } from "../shared/canvas/shotTable";
import { PROMPT_EXTRACTION_SPEND_INTENT } from "../shared/contracts/browserPromptExtraction";
import { SCRIPT_TRIAL_SPEND_INTENT, UNCERTAIN_PRIOR_TRIAL_SPEND_INTENT } from "../shared/contracts/modelTrialSpend";
import { priceStillApproved } from "../shared/contracts/shotPricingRule";
import { sumPricesByUnit } from "../shared/contracts/vendorPriceTotals";
import type { TaskRequest } from "../taskTypes";
import type { PendingSpendConfirm } from "./productionPendingSpend";
import { approvedRequestDigest } from "./runApprovedAdmission";
import { ledgerShotPriceOf } from "./shotPricing";
import { createSubmissionIntent, type AppSpendRequest, type AppSpendSource, type SubmissionIntentReceipt } from "./submissionIntent";

/** The Run owns the pending job. Only the price owner can classify a request as local. */
export async function askForAppSpend(
  pending: PendingSpendConfirm, order: AppSpendRequest, request: TaskRequest,
  newAttemptRequiresUserConfirmation: boolean, agreement?: BatchAgreement,
) {
  const { vendor, model: modelKey, source } = order;
  if (source?.kind === "deconstruct") return agreement?.covers(order) === true;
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

/**
 * 谁起的这一批（D-1216-a3）：主窗口里起的——他亲手点的、应用内助手替他起的，走同一条通道、一样待遇（30 次以内直接做，
 * 31 次起整批问一次）；还是外部助手从别处起的（每次都问）。
 */
export type AppBatchOrigin = { kind: "nomi-ui-click" } | { kind: "remote" };

/** 一批里的一单：点头时就定死的那份请求，还没做出来的文件（帧、音轨）放一个声明过的占位。 */
export type AppBatchLine = {
  key: string;
  role: "vision" | "transcribe";
  vendorKey: string;
  modelKey: string;
  approved: ApprovedRequest<TaskRequest>;
};

declare const agreed: unique symbol;
/** 他对一整批点的那一次头。只在 `askForAppBatch` 里造；每一单的请求也只从这里出来，外面交不进第二份。 */
export type BatchAgreement = {
  readonly [agreed]: true;
  /** 这一单真要发的那份：占位换成刚做好的文件，别的一个字节不动。价和点头时不是同一个就抛，不发。 */
  order(key: string, files: Readonly<Record<string, string>>): AppSpendRequest;
  /** 手里这份是不是从 `order` 出来、还没发过的那一份；认一次就用掉。 */
  covers(order: AppSpendRequest): boolean;
  /** 价目主人说这一单在本机跑、不要钱。 */
  isLocal(key: string): boolean;
};

const orderDigest = ({ vendor, model, kind, prompt, params, source }: AppSpendRequest) =>
  approvedRequestDigest({ vendor, request: { model, kind, prompt, params, source } });

/**
 * 一批只问一次：主窗口里起的、一共不超过 `DECONSTRUCT_ASK_ABOVE_CALLS` 次，那一下就是同意（和画布节点点 ↑ 一样）；
 * 超过了、或是外面的助手发起的，弹一张写明次数的卡。没点头 = null，一单都不发。
 */
export async function askForAppBatch(input: {
  origin: AppBatchOrigin;
  projectId: string;
  projectName?: string;
  nodeId: string;
  lines: readonly AppBatchLine[];
}): Promise<BatchAgreement | null> {
  const catalog = readCatalog();
  const quoteOf = (line: AppBatchLine, request: TaskRequest, now = catalog) => quoteSpendLine({ vendorKey: line.vendorKey, modelKey: line.modelKey, request }, now);
  const quoted = new Map(input.lines.map((line) => [line.key, { line, quote: quoteOf(line, line.approved.requests[0]) }]));
  const lines = [...quoted.values()].map(({ quote }) => quote);
  const [first] = input.lines;
  if (first && (input.origin.kind === "remote" || lines.length > DECONSTRUCT_ASK_ABOVE_CALLS)) {
    // 读图、转写各一行：卡上看到的就是拆解栏里选的，也是这一批真会叫的。
    const legs = (["vision", "transcribe"] as const).flatMap((role) => {
      const line = input.lines.find((entry) => entry.role === role);
      return line ? [{ role, vendor: line.vendorKey, modelKey: line.modelKey }] : [];
    });
    const reply = await requestRendererDecision("spend.confirm", {
      projectId: input.projectId, projectName: input.projectName, nodeId: input.nodeId,
      intent: "deconstruct", vendor: first.vendorKey, modelKey: first.modelKey, prompt: "",
      quote: { quoteId: randomUUID(), lines, totals: sumPricesByUnit(lines) },
      callCount: lines.length, legs,
    }) as { confirmed?: boolean } | null;
    if (reply?.confirmed !== true) return null;
  }
  const entryOf = (key: string) => {
    const entry = quoted.get(key);
    if (!entry) throw new Error(`"${key}" was never quoted`);
    return entry;
  };
  const issued = new Set<string>();
  return {
    order: (key, files) => {
      const { line, quote } = entryOf(key);
      const ours = localAssetUrl(input.projectId, "");
      const request = fillApprovedRequest(line.approved, { request: 0, values: files }, (_slot, file) => file.startsWith(ours));
      if (!priceStillApproved(ledgerShotPriceOf(quote.price), ledgerShotPriceOf(quoteOf(line, request, readCatalog()).price))) {
        throw new Error(desktopT("deconstruct.priceChanged"));
      }
      const order: AppSpendRequest = { vendor: line.vendorKey, model: line.modelKey, kind: request.kind, prompt: request.prompt,
        params: request.extras ?? {}, source: { kind: "deconstruct", line: key } };
      issued.add(orderDigest(order));
      return order;
    },
    covers: (order) => issued.delete(orderDigest(order)),
    isLocal: (key) => entryOf(key).quote.price?.kind === "local",
  } as BatchAgreement;
}

/** This exact order already exists. Its receipt says how it ended; nothing is sent again. */
export class AppTaskAlreadyClaimedError extends Error {
  constructor(readonly receipt: SubmissionIntentReceipt) { super("App task already claimed"); }
}

/**
 * The ledger for orders that belong to no project. All of them send through the shell's own executors, the same ones the canvas and the
 * model trial use: every request they make is on the hand-off ledger, so a request stopped on this machine is recorded as not sent
 * instead of "outcome unknown".
 */
export const appIntent = (scope: readonly string[], operationId?: string) => createSubmissionIntent({
  root: path.join(getSettingsRoot(), "app-executions"), scope, ...(operationId ? { operationId } : {}), networkTransport: "app-fetch",
});

/** Browser, text and certification operations have caller-owned unique IDs. A replay never starts another attempt. */
export function claimAppTask(operationId: string, request: AppSpendRequest & { source: Exclude<AppSpendSource, { kind: "deconstruct" }> }) {
  const intent = appIntent([operationId], operationId);
  const claimed = intent.claim(request);
  if (!claimed.owned) throw new AppTaskAlreadyClaimedError(claimed.receipt);
  return {
    submit: (dispatch: RunTaskFn, isActive?: () => boolean) => intent.submit(claimed, dispatch, isActive),
    finish: (status: string) => intent.recordResult(claimed.job.jobId, { status }),
    receipt: () => intent.current(claimed.job.jobId),
  };
}
