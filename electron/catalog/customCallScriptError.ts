import type { CustomCallTranscriptEntry } from "../shared/customCapabilityContract";
import { VendorRequestError } from "../shared/vendorFailure";

export const isScriptWrite = (method: string) => !["GET", "HEAD"].includes(method.toUpperCase());
export const hasPendingWrite = (entries: readonly CustomCallTranscriptEntry[]) =>
  entries.some(entry => entry.status === "pending" && isScriptWrite(entry.method));

/** 带 transcript 的失败：试跑面板要摊开「发了什么、错在哪」。cause 保留原始错误
 *  （VendorRequestError 的结构化分类信息），runtime 派发点会解包重抛给渲染层分类器。 */
export class CustomCallScriptError extends Error {
  transcript: CustomCallTranscriptEntry[];
  causeError: unknown;
  /** 脚本退出时还有提交未完成，或后面的读失败。两者都不能证明前一笔没有被受理。 */
  readonly unconfirmedSubmission: boolean;
  readonly writeReplies: "none" | "incomplete" | "complete";
  constructor(message: string, transcript: CustomCallTranscriptEntry[], causeError?: unknown) {
    super(message);
    this.name = "CustomCallScriptError";
    // 桥接任务被取消后还会修改原条目。诊断和提交判断都只看退出时的副本。
    this.transcript = transcript.map(entry => ({ ...entry }));
    this.causeError = causeError;
    const writes = this.transcript.filter(({ method }) => isScriptWrite(method));
    this.unconfirmedSubmission = hasPendingWrite(writes)
      || (causeError instanceof VendorRequestError && !isScriptWrite(causeError.structured.method)
        && writes.some(entry => entry.status === "ok"));
    this.writeReplies = !writes.length ? "none" : writes.every(({ status }) => status === "ok") ? "complete" : "incomplete";
  }
}
