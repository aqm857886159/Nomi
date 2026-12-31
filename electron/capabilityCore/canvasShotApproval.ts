import { localAssetUrl } from "../assets/assetPaths";
import { attachedCanvasRunId } from "../productionRun/canvasShotRunIndex";
import type { ProductionRun } from "../productionRun/productionRunTypes";
import { approvedRequestProblem, type ApprovedRequest, type ApprovedRequestAwait } from "../shared/canvas/approvedRequest";
import { ledgerShotPriceOf, type ShotPrice } from "../shared/contracts/shotPricingRule";
import type { VendorPricePreview } from "../shared/contracts/vendorPricePreview";
import type { TaskRequest } from "../taskTypes";
import type { CanvasConsentShot, CanvasShotDeps, CanvasShotRequest } from "./appIntegrationCanvasShot";
import { latestJob, readSettledCanvasResult } from "./canvasShotResult";
import type { CanvasTaskResult, CanvasWireRequest } from "./canvasTransportProvider";

// 点头的那一刻记下什么、轮到时拿什么对：都只在这里判。这里只读，不写账本；谁来收回同意、怎么交，归 `appIntegrationCanvasShot`。

/** 账本只认目录点数。给成片留住同一次询价的原单位、换算和估价口径，公开价也能跟着走。 */
export type CanvasShotPrice = ShotPrice & { preview?: VendorPricePreview | null };
export function canvasShotPrice(preview: VendorPricePreview | null): CanvasShotPrice {
  return { ...ledgerShotPriceOf(preview), preview };
}
/** 批量按最终选中的模板，单发按点击时的请求；只随首次提交回执交给画布，轮询不重新问价。 */
export function attachCanvasShotPrice(receipt: CanvasTaskResult, vendor: string, price: CanvasShotPrice): CanvasTaskResult {
  return price.preview ? { ...receipt, approvedPrice: { vendorKey: vendor, price: price.preview } } : receipt;
}

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

export const modelKeyOf = (request: CanvasShotRequest): string => text(request.extras?.modelKey) || text(request.extras?.modelAlias) || "unknown";

/** 这个 Run 里写着的那一份请求：封过的以合同为准，没封过的是点头的那一份。 */
export function requestOfRun(run: ProductionRun | null): CanvasWireRequest | null {
  const plan = run?.generationPlan;
  const { vendor, request } = (plan?.contract?.parameters ?? plan?.candidate.parameters ?? {}) as Partial<CanvasWireRequest>;
  return vendor && request ? { vendor, request } : null;
}

const invalid = (nodeId: string, why: string): Error =>
  Object.assign(new Error(`canvas_consent_invalid: ${nodeId}: ${why}`), { code: "canvas_consent_invalid", reason: "invalid" });

/**
 * 点头的这一镜站不站得住，站得住回它的模型和每一份模板的价（画幅不同，按像素计价的模型价会差一点；轮到时只认用上的那一份的价）。
 * 几份模板必须是同一个项目、同一个节点、同一个模型、同一种任务。
 */
export function consentTerms(input: {
  projectId: string;
  shot: CanvasConsentShot;
  batch: ReadonlyMap<string, string>;
  quote: CanvasShotDeps["quote"];
}): { modelKey: string; prices: readonly CanvasShotPrice[] } {
  const { nodeId, vendor, approved, production } = input.shot;
  const refuse = (why: string): never => { throw invalid(nodeId, why); };
  const problem = approvedRequestProblem(approved);
  if (problem) return refuse(problem);
  if (!text(vendor)) return refuse("no vendor");
  if (approved.awaits.some((slot) => slot.gives !== "words" && !input.batch.has(slot.from))) return refuse("waits for a shot outside this card");
  const [first] = approved.requests;
  const modelKey = modelKeyOf(first);
  for (const request of approved.requests) {
    if (request.extras?.projectId !== input.projectId || request.extras.nodeId !== nodeId) return refuse("the request belongs to another shot");
    if (request.kind !== first.kind || modelKeyOf(request) !== modelKey) return refuse("the requests differ in model or task");
    if (production && (text(request.extras.productionRunId) !== text(production.runId) || text(request.extras.productionShotId) !== text(production.shotId))) return refuse("the request is not the handed-over shot");
  }
  return { modelKey, prices: approved.requests.map((request) => input.quote({ vendorKey: vendor, modelKey, request: request as TaskRequest })) };
}

/**
 * 占位里填的，是不是同一张卡上那一步真的出的那份产物：照那一步自己的 Run 认，不听渲染层说。
 * 尾帧是从那段视频里抽的、图层分离的合成图是本机拼的，都不在 Run 的产物里：那一步出完了、文件在这个项目里才认。写的字没有 Run，原样收。
 */
export async function upstreamOutputs(input: {
  projectId: string;
  projectRoot: string;
  consent: Readonly<{ approved: ApprovedRequest; batch: ReadonlyMap<string, string> }>;
  read: (projectId: string, runId: string) => ProductionRun | null;
}): Promise<(slot: ApprovedRequestAwait, value: string) => boolean> {
  const landed = new Map<string, NonNullable<ReturnType<typeof readSettledCanvasResult>>>();
  for (const { from, gives } of input.consent.approved.awaits) {
    const click = input.consent.batch.get(from);
    if (gives === "words" || !click || landed.has(from)) continue;
    const run = input.read(input.projectId, await attachedCanvasRunId(input.projectRoot, click));
    const job = run ? latestJob(run) : undefined;
    const result = run && job ? readSettledCanvasResult(input.projectRoot, run, job, "") : undefined;
    if (result?.status === "succeeded") landed.set(from, result);
  }
  const inProject = (value: string) => value.startsWith(localAssetUrl(input.projectId, ""));
  return (slot, value) => {
    if (slot.gives === "words") return true;
    const result = landed.get(slot.from);
    if (!result) return false;
    if (slot.gives === "frame") return inProject(value);
    return result.assets.some((asset) => asset.url === value) || Boolean(result.layers && inProject(value));
  };
}
