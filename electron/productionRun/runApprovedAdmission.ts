import { quoteSpendLine } from "../ai/onboarding/vendorPricePreview";
import { readCatalog } from "../catalog/catalogStore";
import { refusePausedModel } from "../catalog/pausedModelRefusal";
import type { SpendQuoteInput } from "../shared/contracts/spendQuote";
import { assertProductionGenerationPayloadHash, productionGenerationPayloadHash } from "./productionGenerationAuthorization";

// 一次任务凭什么能发（`runTask` 的第二个参数，必填）：
// - 花钱的：它的 Run 批过的那一份请求。准入里写着那一份的指纹，`runTask` 进门先核，对不上一个字节都不出去；
// - 不花钱的：只放行价目主人说「本机跑」的那种。
// 准入只在这里造：别处自己写一个放行的闸，编译不过。

/** 到了真要发的那一刻报给闸的这一笔：模型是执行时解出来的目录行（别名已解开）。 */
export type TaskCharge = SpendQuoteInput & { nodeId?: string; projectId?: string };

declare const admitted: unique symbol;
export type TaskAdmission = { readonly [admitted]: true; readonly spendGate: (charge: TaskCharge) => Promise<void> };
export type RunApprovedAdmission = TaskAdmission & { readonly requestDigest: string };

type TaskPayload = Readonly<{ vendor?: unknown; request?: unknown }>;

/** 批的是哪一份请求：供应商 + 整份请求。和提交出口冻进信封的那个报文指纹是同一个算法、同一个值。 */
export const approvedRequestDigest = ({ vendor, request }: TaskPayload): string => productionGenerationPayloadHash({ vendor, request });

/**
 * Run 批过的一次发送。`requestDigest` 必须是批的那一刻记下的，不是发的时候拿手里这份现算——现算就等于没核。
 * 一张准入放行一次；`expected` 另核执行时真挑中的那一行目录。名单停住的模型在这里拒，这一次不算用掉。
 */
export function admitApprovedRequest(requestDigest: string, expected: (charge: TaskCharge) => boolean = () => true): RunApprovedAdmission {
  let used = false;
  return { requestDigest, spendGate: async (charge) => {
    if (used || !expected(charge)) throw new Error("Task does not match approved Run");
    refusePausedModel(charge.vendorKey, charge.modelKey);
    used = true;
  } } as RunApprovedAdmission;
}

/** 这一笔是不是本机跑、不花钱的。只认价目主人的说法。 */
export const runsLocally = (charge: TaskCharge): boolean => quoteSpendLine(charge, readCatalog()).price?.kind === "local";

/** 渲染层直接发的那条路（本机 ComfyUI）：不花钱的才放行，要花钱的一律不从这里走。 */
export const LOCAL_ONLY_ADMISSION = { spendGate: async (charge) => {
  if (!runsLocally(charge)) throw new Error("This task costs money and has no approved Run");
} } as TaskAdmission;

/** 手里这份是不是批过的那一份。 */
export function assertApprovedPayload(payload: TaskPayload, admission: TaskAdmission): void {
  if ("requestDigest" in admission) assertProductionGenerationPayloadHash({ vendor: payload.vendor, request: payload.request }, (admission as RunApprovedAdmission).requestDigest);
}

/**
 * 付费闸外层的「停」：已取消就不进闸，闸里等人确认回来时已取消也不放行。过了闸的那一次照常发出、照常结算。
 * `onAdmitted` 在放行那一刻记一笔，调用方据此报「已过付费闸（已发或未知）」的次数。
 */
export function stoppableAdmission(signal: AbortSignal, admission: TaskAdmission, onAdmitted?: () => void): TaskAdmission {
  return { ...admission, spendGate: async (charge) => {
    signal.throwIfAborted();
    await admission.spendGate(charge);
    signal.throwIfAborted();
    onAdmitted?.();
  } };
}
