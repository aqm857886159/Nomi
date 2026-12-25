import type { CustomCallTranscriptEntry } from "../shared/customCapabilityContract";

/** 带 transcript 的失败：试跑面板要摊开「发了什么、错在哪」。cause 保留原始错误
 *  （VendorRequestError 的结构化分类信息），runtime 派发点会解包重抛给渲染层分类器。 */
export class CustomCallScriptError extends Error {
  transcript: CustomCallTranscriptEntry[];
  causeError: unknown;
  /** A pending bridge call can still mutate its transcript entry after the sandbox has stopped. */
  readonly writeReplies: "none" | "incomplete" | "complete";
  constructor(message: string, transcript: CustomCallTranscriptEntry[], causeError?: unknown) {
    super(message);
    this.name = "CustomCallScriptError";
    this.transcript = transcript;
    this.causeError = causeError;
    const writes = transcript.filter(({ method }) => method !== "GET" && method !== "HEAD");
    this.writeReplies = !writes.length ? "none" : writes.every(({ status }) => status === "ok") ? "complete" : "incomplete";
  }
}
