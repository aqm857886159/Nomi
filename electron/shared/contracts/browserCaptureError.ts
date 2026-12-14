import { isDomainWireCode, type BrowserCaptureErrorCode } from "../observability/errorTaxonomy";
import { readIpcFailureMessage } from "./ipcInvokeFailure";

const CAPTURE_ERROR_STRIP_PATTERN = /^\[nomi-capture:([a-z-]+)\]\s*/i;
const CAPTURE_ERROR_FIND_PATTERN = /\[nomi-capture:([a-z-]+)\]/i;

/** 结构化捕捞错误：`[nomi-capture:<code>] 人话`。code 经 IPC 存活在 message 里，渲染层经同一份合同读取。 */
export function captureError(code: BrowserCaptureErrorCode, message: string, cause?: unknown): Error {
  const clean = String(message || "").replace(CAPTURE_ERROR_STRIP_PATTERN, "");
  const error = new Error(`[nomi-capture:${code}] ${clean}`);
  if (cause !== undefined) Object.assign(error, { cause });
  return error;
}

/** 唯一读取 `[nomi-capture:<code>]` 的入口：先走统一 IPC 外壳剥离，再提取结构化采集码。 */
export function captureErrorCode(reason: unknown): BrowserCaptureErrorCode | null {
  const unwrapped = readIpcFailureMessage(reason);
  const match = CAPTURE_ERROR_FIND_PATTERN.exec(unwrapped);
  if (!match) return null;
  const code = match[1]!.toLowerCase();
  return isDomainWireCode("capture", code) ? code : "unknown";
}
