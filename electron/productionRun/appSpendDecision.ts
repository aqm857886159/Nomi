import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { quoteFinalRequest, quoteSpendLine } from "../ai/onboarding/vendorPricePreview";
import { localAssetUrl } from "../assets/assetPaths";
import { waitForGenerationGateAnswer } from "../capabilityCore/generationGateWait";
import { requestRendererDecision } from "../capabilityCore/rendererBridge";
import { readCatalog, type CatalogView } from "../catalog/catalogStore";
import { BoundedCache } from "../shared/boundedCache";
import { PreSendError } from "../shared/generationDefiniteSendRefusal";
import { fillApprovedRequest, type ApprovedRequest } from "../shared/canvas/approvedRequest";
import { DECONSTRUCT_ASK_ABOVE_CALLS } from "../shared/canvas/shotTable";
import { PROMPT_EXTRACTION_SPEND_INTENT } from "../shared/contracts/browserPromptExtraction";
import { SCRIPT_TRIAL_SPEND_INTENT, UNCERTAIN_PRIOR_TRIAL_SPEND_INTENT } from "../shared/contracts/modelTrialSpend";
import { priceStillApproved } from "../shared/contracts/shotPricingRule";
import { priceTotalsForDisplay, sumPricesByUnit } from "../shared/contracts/vendorPriceTotals";
import type { DeconstructionQuote, SpendQuoteInput, SpendQuoteLine } from "../shared/contracts/spendQuote";
import type { TaskRequest } from "../taskTypes";
import type { PendingSpendConfirm } from "./productionPendingSpend";
import { approvedRequestDigest } from "./runApprovedAdmission";
import { productionGenerationPayloadHash } from "./productionGenerationAuthorization";
import { ledgerShotPriceOf } from "./shotPricing";
import { isComfyuiVendor } from "../catalog/types";

export type AppSpendSource = { kind: "browser"; subject: string; projectId?: string } | { kind: "certification"; locallyConfirmedRetry?: true }
  /** 主窗口里他亲手点的写字：画布文本、改写、起草脚本。那一下点击就是同意，不另弹卡。 */
  | { kind: "text" }
  /** 接入模型时读文档写说明卡：跟着「接入」那一下走，不另弹卡。回答留在账上，重启后接着用，不再叫一次。 */
  | { kind: "adapter-compile" }
  /** 主窗口里他亲手点的查参考、贴链接：那一下点击就是同意，不另弹卡。 */
  | { kind: "connector" }
  /** 试跑请求脚本里会计费的第几单。第一单就是那一下「测试运行」批的，之后每一单都要问。 */
  | { kind: "script-trial"; nth: number }
  /** 拆一条片子里的一单（读一镜，或转写）：同意的是开拆那一下摆出来的一整批（`BatchAgreement`），逐单对得上才发。 */
  | { kind: "deconstruct"; line: string };
export type AppSpendRequest = { vendor: string; model: string; kind: string; prompt: string; params: Record<string, unknown>; spendDecidedBy?: string;
  /** The order before this one has an uncertain outcome. Frozen here so the confirmation wording and every retry read one fact. */
  priorOutcomeUnknown?: boolean;
  /** A safe retry is still the same explicit order, including after a declined or closed card. */
  explicitNew?: true; source?: AppSpendSource };

/** The Run owns the pending job. Only the price owner can classify a request as local. */
export async function askForAppSpend(
  pending: PendingSpendConfirm, order: AppSpendRequest, request: TaskRequest,
  newAttemptRequiresUserConfirmation: boolean, agreement?: BatchAgreement,
) {
  const { vendor, model: modelKey, source } = order;
  if (source?.kind === "deconstruct") return agreement?.covers(order) === true;
  if (source?.kind === "text" || source?.kind === "adapter-compile" || source?.kind === "connector" || (source?.kind === "script-trial" && source.nth === 1)) return true;
  const browser = source?.kind === "browser" ? source : undefined;
  const quoted = quoteFinalRequest({ vendorKey: vendor, request }, readCatalog("shared"), undefined,
    { priorOutcomeUnknown: order.priorOutcomeUnknown });
  const comfyCheck = source?.kind === "certification" && isComfyuiVendor({ key: vendor });
  const price = source?.kind === "certification" && !comfyCheck && order.priorOutcomeUnknown && quoted?.kind === "local" ? null : quoted;
  // The self-check click approved this exact retry. The actual request still has to quote as free.
  if (comfyCheck && source.locallyConfirmedRetry && order.priorOutcomeUnknown && price?.kind === "local") return true;
  const unpricedComfyCheck = comfyCheck && price?.kind !== "local";
  const priorMayCharge = order.priorOutcomeUnknown && !(comfyCheck && price?.kind === "local");
  const mustAsk = !!browser || unpricedComfyCheck || order.priorOutcomeUnknown || (order.explicitNew && newAttemptRequiresUserConfirmation);
  if (!mustAsk && (price?.kind === "local" || order.spendDecidedBy === "policy:full_auto")) return true;
  const lines = [{ vendorKey: vendor, modelKey, price }];
  const reply = await requestRendererDecision("spend.confirm", {
    ...pending,
    projectId: browser?.projectId,
    nodeId: pending.operationId, vendor, modelKey, callCount: 1,
    intent: browser ? PROMPT_EXTRACTION_SPEND_INTENT : source?.kind === "script-trial" ? SCRIPT_TRIAL_SPEND_INTENT : priorMayCharge ? UNCERTAIN_PRIOR_TRIAL_SPEND_INTENT : "generation",
    prompt: browser?.subject ?? "",
    ...(browser ? { legs: [{ role: "vision", vendor, modelKey }] } : {}),
    quote: { quoteId: pending.quoteId, lines, totals: sumPricesByUnit(lines) },
  }) as { confirmed?: boolean } | null;
  return reply?.confirmed === true;
}

/** Canvas ↑ uses the existing explicit confirmation when a ComfyUI request is not free. */
export async function confirmComfyCanvasSpend(input: SpendQuoteInput & { projectId: string; nodeId: string; projectName?: string }) {
  const line = quoteSpendLine(input, readCatalog("shared"));
  const reply = await requestRendererDecision("spend.confirm", {
    source: "user", intent: "generation", projectId: input.projectId, projectName: input.projectName,
    nodeId: input.nodeId, vendor: line.vendorKey, modelKey: line.modelKey,
    prompt: input.request.prompt, callCount: 1, quote: { lines: [line] },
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
  intentId: string;
  uncertainAttempt?: string;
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
  order(key: string, files: Readonly<Record<string, string>>, uncertainAttempt?: string): AppSpendRequest;
  /** 手里这份是不是从 `order` 出来、还没发过的那一份；认一次就用掉。 */
  covers(order: AppSpendRequest): boolean;
  /** 价目主人说这一单在本机跑、不要钱。 */
  isLocal(key: string): boolean;
};

const orderDigest = ({ vendor, model, kind, prompt, params, source }: AppSpendRequest) =>
  approvedRequestDigest({ vendor, request: { model, kind, prompt, params, source } });

const quoteOf = (line: AppBatchLine, request: TaskRequest, catalog: CatalogView) =>
  quoteSpendLine({ vendorKey: line.vendorKey, modelKey: line.modelKey, request }, catalog);

const priceChanged = () => new PreSendError("price-changed", "The price changed after it was approved; nothing further was sent");

/** 只留显示过的身份和价，不存素材、请求参数或回答。重开软件或报价被挤出后须重新询价。 */
type ShownLine = Pick<AppBatchLine, "intentId" | "key" | "role" | "uncertainAttempt"> & { quote: SpendQuoteLine };
const shownBatches = new BoundedCache<string, ReadonlyMap<string, ShownLine>>({ maxEntries: 64 });

function coveredByShownLine(shown: ShownLine | undefined, next: ShownLine) {
  if (!shown || shown.intentId !== next.intentId || shown.role !== next.role) return false;
  if (next.uncertainAttempt && shown.uncertainAttempt !== next.uncertainAttempt) return false;
  if (isDeepStrictEqual(shown.quote, next.quote)) return true;
  // 同一模型、同一请求，目录价下降仍在原预算内。估不准、换了计价单位都不能靠比较裸数字放行。
  const from = shown.quote.price;
  const to = next.quote.price;
  if (!from || !to || from.kind === "unknown" || to.kind === "unknown" || from.unit !== to.unit) return false;
  const previous = ledgerShotPriceOf(from);
  const current = ledgerShotPriceOf(to);
  return previous.known && current.known && current.amount < previous.amount;
}

/** 预览与开单共用同一份逐单报价。用账本身份认素材、取帧和请求，不能只比合计。 */
export function quoteAppBatch(pending: readonly AppBatchLine[], purpose: "preview" | "submit") {
  const catalog = readCatalog("shared");
  const quoted = new Map(pending.map((line) => [line.key, { line, quote: quoteOf(line, line.approved.requests[0], catalog) }]));
  const entries = [...quoted.values()];
  const lines = entries.map(({ quote }) => quote);
  const scope: ShownLine[] = entries.map(({ line: { intentId, key, role, uncertainAttempt }, quote }) => ({ intentId, key, role, uncertainAttempt, quote }));
  const quoteId = productionGenerationPayloadHash(scope);
  if (purpose === "preview") shownBatches.set(quoteId, new Map(scope.map((line) => [line.key, line])));
  const preview: DeconstructionQuote = {
    quoteId,
    uncertainShots: scope.filter((line) => line.role === "vision" && line.uncertainAttempt).length,
    uncertainTranscription: scope.some((line) => line.role === "transcribe" && line.uncertainAttempt),
    shotCount: entries.filter(({ line }) => line.role === "vision").length,
    totals: priceTotalsForDisplay(lines),
  };
  return { quoted, lines, preview, scope };
}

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
  resumeQuoteId?: string;
  signal?: AbortSignal;
}): Promise<BatchAgreement | null> {
  const { quoted, lines, preview, scope } = quoteAppBatch(input.lines, "submit");
  if (input.resumeQuoteId !== undefined && input.resumeQuoteId !== preview.quoteId) {
    const shown = shownBatches.get(input.resumeQuoteId);
    // 等按钮被点时答案可能已经回来。只核仍要发的那些，不能加镜、换镜或冒出一次未告知的重发。
    if (!shown || !scope.every((line) => coveredByShownLine(shown.get(line.key), line))) throw priceChanged();
  }
  const [first] = input.lines;
  if (first && (input.origin.kind === "remote" || lines.length > DECONSTRUCT_ASK_ABOVE_CALLS)) {
    // 读图、转写各一行：卡上看到的就是拆解栏里选的，也是这一批真会叫的。
    const legs = (["vision", "transcribe"] as const).flatMap((role) => {
      const line = input.lines.find((entry) => entry.role === role);
      return line ? [{ role, vendor: line.vendorKey, modelKey: line.modelKey }] : [];
    });
    const quoteId = randomUUID();
    const asked = requestRendererDecision("spend.confirm", {
      projectId: input.projectId, projectName: input.projectName, nodeId: input.nodeId,
      intent: "deconstruct", vendor: first.vendorKey, modelKey: first.modelKey, prompt: "",
      quote: { quoteId, lines, totals: sumPricesByUnit(lines) },
      // 只报这次还要读的镜头。已读过的已被滤掉，转写另算一次调用。
      callCount: lines.length, shotCount: preview.shotCount, legs,
    }) as Promise<{ confirmed?: boolean } | null>;
    const reply = await waitForGenerationGateAnswer(asked, input.signal, quoteId, requestRendererDecision);
    if (input.signal?.aborted || reply?.confirmed !== true) return null;
  }
  const entryOf = (key: string) => {
    const entry = quoted.get(key);
    if (!entry) throw new Error(`"${key}" was never quoted`);
    return entry;
  };
  const issued = new Set<string>();
  return {
    order: (key, files, uncertainAttempt) => {
      const { line, quote } = entryOf(key);
      if (input.resumeQuoteId !== undefined && uncertainAttempt && uncertainAttempt !== line.uncertainAttempt) throw priceChanged();
      const ours = localAssetUrl(input.projectId, "");
      const request = fillApprovedRequest(line.approved, { request: 0, values: files }, (_slot, file) => file.startsWith(ours));
      // 账本不把粗估记成确定金额。此时重报原模板来识别价目变化，避免把补齐文件才算出的价当成涨价。
      const approved = ledgerShotPriceOf(quote.price);
      const current = quoteOf(line, approved.known ? request : line.approved.requests[0], readCatalog("shared"));
      const unchanged = approved.known ? priceStillApproved(approved, ledgerShotPriceOf(current.price)) : isDeepStrictEqual(quote, current);
      if (!unchanged) throw priceChanged();
      const order: AppSpendRequest = { vendor: line.vendorKey, model: line.modelKey, kind: request.kind, prompt: request.prompt,
        params: request.extras ?? {}, source: { kind: "deconstruct", line: key } };
      issued.add(orderDigest(order));
      return order;
    },
    covers: (order) => issued.delete(orderDigest(order)),
    isLocal: (key) => entryOf(key).quote.price?.kind === "local",
  } as BatchAgreement;
}
