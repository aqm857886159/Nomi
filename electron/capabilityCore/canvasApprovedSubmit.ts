import { logWarn } from "../logging/logger";
import { canvasRunIdFor } from "../productionRun/canvasShotRunIndex";
import { productionGenerationPayloadHash } from "../productionRun/productionGenerationAuthorization";
import type { ProductionRun } from "../productionRun/productionRunTypes";
import { fillApprovedRequest, type ApprovedRequest, type ApprovedRequestFill } from "../shared/canvas/approvedRequest";
import { priceStillApproved } from "../shared/contracts/shotPricingRule";
import type { SpendQuoteLine } from "../shared/contracts/spendQuote";
import type { AgreedPrice } from "../shared/contracts/vendorCharge";
import type { TaskRequest } from "../taskTypes";
import type { CanvasShotDeps, CanvasShotDispatchInput, CanvasShotRequest, CanvasShotSubmitInput } from "./appIntegrationCanvasShot";
import { modelKeyOf, requestOfRun, upstreamOutputs } from "./canvasShotApproval";
import type { ConsentEnd } from "./canvasShotHandover";
import type { CanvasTaskResult } from "./canvasTransportProvider";

// 点过头的那一镜轮到时发哪一份：只在这里定。写账本（收回同意、交）归 `appIntegrationCanvasShot`，这里只经它给的口子。

/** 账本只认目录点数，公开价的美元、点数和单位随报价原样保留。 */
export type CanvasPrice = AgreedPrice & { line?: SpendQuoteLine };

export type CanvasConsent = {
  projectId: string;
  live: boolean;
  /** 哪个窗口点的头。 */
  senderId: number;
  vendor: string;
  approved: ApprovedRequest<CanvasShotRequest>;
  /** 每一份模板点头那一刻的价。 */
  prices: readonly CanvasPrice[];
  shownPrice?: AgreedPrice;
  /** 同一张卡上的每一镜：节点 → 它的 Run。占位填进来的产物只认它们的。 */
  batch: ReadonlyMap<string, string>;
};

class CanvasPriceChanged extends Error {
  readonly code = "generation_input_changed";
  readonly reason = "generation_requote_required";
  constructor() { super("generation_requote_required"); }
}

function hasQuote(price: CanvasPrice): boolean {
  return price.known || Boolean(price.line?.price && price.line.price.kind !== "unknown");
}

/** 只有先前出过价的卡需要重问。排队恢复只剩消息正文，也保留同一个原因码。 */
export function assertCanvasPrice(approved: CanvasPrice | undefined, current: CanvasPrice, presented = true): void {
  if (!approved || approved.known !== current.known || !priceStillApproved(approved, current)
    || (approved.line && (!current.line || productionGenerationPayloadHash(approved.line) !== productionGenerationPayloadHash(current.line)))) {
    if (presented && approved && hasQuote(approved)) throw new CanvasPriceChanged();
    throw Object.assign(new Error("generation_input_changed"), { code: "generation_input_changed", reason: "not_the_approved_request" });
  }
}

export function createApprovedSubmit(deps: {
  consent: (projectId: string, runId: string) => CanvasConsent | undefined;
  quote: CanvasShotDeps["quote"];
  send: (input: CanvasShotDispatchInput, approvedPrice?: CanvasPrice) => Promise<CanvasTaskResult>;
  read: (projectId: string, runId: string) => ProductionRun | null;
  projectRoot: (projectId: string) => string;
  /** 点过头、还没轮到、也没正在交。 */
  waiting: (projectId: string, runId: string) => boolean;
  withdraw: (projectId: string, runId: string, end: ConsentEnd) => void;
  /** 窗口还在准备的时候他就停了 / 把卡删了。 */
  stopped: (projectId: string, runId: string) => boolean;
}): (input: CanvasShotSubmitInput) => Promise<CanvasTaskResult> {
  /** 和点头的不是同一份：同意当场收回（还在等的那一镜），一分钱都不花。 */
  function refuse(projectId: string, runId: string, code: string, reason: string): never {
    const failureCode = reason === "generation_requote_required" ? reason : code;
    if (deps.waiting(projectId, runId)) deps.withdraw(projectId, runId, { outcome: "not_sent", failure: { kind: "not_sent", code: failureCode } });
    throw Object.assign(new Error(`${code}: ${runId}`), { code, reason });
  }

  /** 主进程存住的那一份，占位只认同一张卡上那一步的产物；填不进去就不发。 */
  async function theApprovedOne(input: Extract<CanvasShotSubmitInput, { fill: ApprovedRequestFill }>): Promise<[input: CanvasShotDispatchInput, approvedPrice?: CanvasPrice]> {
    const { fill, ...origin } = input;
    const { projectId } = origin;
    const runId = canvasRunIdFor(origin.runRecordId);
    const waiting = deps.waiting(projectId, runId);
    const consent = waiting ? deps.consent(projectId, runId) : undefined;
    if (!waiting || !consent) {
      // 同一次意图再来一次：照它自己的 Run 回话。旧版没有留下点头的那一份，须重新确认。
      const sent = waiting ? null : requestOfRun(deps.read(projectId, runId));
      return sent ? [{ ...origin, ...sent }] : refuse(projectId, runId, "canvas_consent_predates_upgrade", "predates_upgrade");
    }
    try {
      const admits = await upstreamOutputs({ projectId, consent, projectRoot: deps.projectRoot(projectId), read: deps.read });
      const { vendor, approved, prices } = consent;
      const request = fillApprovedRequest(approved, fill, admits);
      const quote = (value: CanvasShotRequest) => deps.quote({ vendorKey: vendor, modelKey: modelKeyOf(value), request: value as TaskRequest });
      const price = quote(request);
      const approvedPrice = prices[fill.request];
      // 卡上一笔，点头时可能有多份画幅模板。只核最终选中那份的点头价和现价。
      if (consent.shownPrice && approvedPrice) assertCanvasPrice(consent.shownPrice, approvedPrice);
      // A live turn can resolve a previously unknown cost. A known amount or model cannot change.
      // Reopening validates the template and the original quote before admitting this turn.
      if (consent.live && approvedPrice && !hasQuote(approvedPrice) && hasQuote(price)
        && approvedPrice.line?.vendorKey === price.line?.vendorKey && approvedPrice.line?.modelKey === price.line?.modelKey) {
        // 填完占位才算出的价可用于这次授权，不能补记成点头时看过的价。
        return [{ ...origin, vendor, request }, { ...price, shown: approvedPrice.shown }];
      }
      assertCanvasPrice(approvedPrice, price);
      return [{ ...origin, vendor, request }, approvedPrice];
    } catch (error) {
      logWarn("production-run", "canvas-shot-not-the-approved-request", { runId }, error);
      return refuse(projectId, runId, "generation_input_changed", error instanceof CanvasPriceChanged ? error.reason : "not_the_approved_request");
    }
  }

  return async (input) => {
    if ("fill" in input) return deps.send(...(await theApprovedOne(input)));
    // 单节点 ↑：这一下点击同意的就是它带的这一份。拿着点过头的那一镜的号另递一份请求进来，不是同意过的那一份。
    const runId = canvasRunIdFor(input.runRecordId);
    if (deps.waiting(input.projectId, runId)) return refuse(input.projectId, runId, "generation_input_changed", "not_the_approved_request");
    if (deps.stopped(input.projectId, runId)) return refuse(input.projectId, runId, "canvas_generation_withdrawn", "withdrawn");
    return deps.send(input, input.shownQuote?.price);
  };
}
