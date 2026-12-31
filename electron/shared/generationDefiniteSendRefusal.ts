/**
 * 「发送前确定拒收」：在本机、发出之前就能确定这次请求不该发（上游必拒、或发出去的不是创作者要的），零请求、零花钱。
 * 错误自己带机读码和给人看的原话（含出路句）。认它的地方只问这个接口，不认具体的错误码字符串：
 *   · Run 提交门（productionProviderPreparation.prepareProviderOrLandRefusal）：升级前批准、派发时才被拒的镜头
 *     落 needs_attention + 原话，而不是一直排队。
 * 实现它的错误：ModeInputMissingError（方式要的输入请求里没有，electron/catalog/modeInputRefusal.ts）。
 * 以后别的确定拒收（如请求体指纹漂移）接上来 = 让那个错误实现这个接口。
 */
import { matchNomiErrorCode, tagNomiError } from "./nomiErrorCodes";
import type { NomiErrorCode } from "./observability/errorTaxonomy";

export interface DefiniteSendRefusal {
  readonly definiteSendRefusal: true;
  /** 机读码，落到 job.errorCode。 */
  readonly code: string;
  /** 给人看的原话，落到 job.errorMessage。 */
  readonly message: string;
}

/**
 * 「发出去之前就拦下、且说得出为什么」：守卫只带码和要插进句子的值，**不在自己这里打标记**。标记只在证明了请求没离开本机时
 * 由 `SubmissionNotDispatchedError` 写进消息——脚本先发出一笔再抛错，这个码就不会让卡片说成「没发出去」。
 * 和上面的 DefiniteSendRefusal 是两件事：那个决定镜头落不落 needs_attention，这个只决定卡上说什么。
 */
export interface ExplainedSendRefusal {
  readonly refusalCode: NomiErrorCode;
  readonly refusalParams?: Readonly<Record<string, string>>;
}

export class PreSendError extends Error implements ExplainedSendRefusal {
  constructor(readonly refusalCode: NomiErrorCode, message: string, readonly refusalParams?: Readonly<Record<string, string>>) {
    super(message);
    this.name = "PreSendError";
  }
}

/** 画布组装参考和主进程发送用同一个上限及拒发参数，提示沿用各端现有的翻译。 */
export function assertReferenceCapacity(
  context: import("./modelArchetypes/referenceKeys").ReferenceFamily, max: number, count: number,
  message: (params: { context: string; max: string; count: string }) => string,
): void {
  if (count <= max) return;
  const params = { context, max: String(max), count: String(count) };
  throw new PreSendError("reference-limit-exceeded", message(params), params);
}

/** 素材本身不能用：原因码既挂在错误上，也写进消息里跟着过进程边界。 */
export const invalidAsset = (message: string): PreSendError => new PreSendError("asset-invalid", tagNomiError("asset-invalid", message));

/** 错误本身或它的 `cause` 链里第一个说得出原因的拒发。 */
export function explainedRefusalOf(error: unknown): ExplainedSendRefusal | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 8 && current && typeof current === "object"; depth += 1) {
    const candidate = current as Partial<ExplainedSendRefusal> & { cause?: unknown };
    if (typeof candidate.refusalCode === "string") return candidate as ExplainedSendRefusal;
    current = candidate.cause;
  }
  return undefined;
}

/** 过进程边界时只剩一句话：说得出原因的，把原因码写进这句话里；已经带码的、说不出的，原话。 */
export function explainedMessageOf(error: Error): string {
  const refusal = explainedRefusalOf(error);
  return refusal && !matchNomiErrorCode(error.message) ? tagNomiError(refusal.refusalCode, error.message, refusal.refusalParams) : error.message;
}

/** 错误本身或它包着的原因（`cause` 链，供应商适配层会再包一层）里第一个确定拒收；没有 = undefined。 */
export function definiteSendRefusalOf(error: unknown): DefiniteSendRefusal | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 8 && current && typeof current === "object"; depth += 1) {
    const candidate = current as Partial<DefiniteSendRefusal> & { cause?: unknown };
    if (candidate.definiteSendRefusal === true && typeof candidate.code === "string" && typeof candidate.message === "string") return candidate as DefiniteSendRefusal;
    current = candidate.cause;
  }
  return undefined;
}
