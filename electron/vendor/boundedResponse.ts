import { ignoreExpectedError } from "../shared/expectedError";

export class BoundedResponseError extends Error {
  readonly code: "response_too_large" | "response_cancelled" | "response_timeout" | "response_read_failed";
  constructor(code: BoundedResponseError["code"], cause?: unknown) {
    super(`Bounded response read failed (${code})`);
    this.name = "BoundedResponseError";
    this.code = code;
    if (cause !== undefined) (this as Error & { cause?: unknown }).cause = cause;
  }
}

/**
 * 唯一有界响应体读取器（hardenedFetch 与 vendorHttp 共用）：
 * 限 Content-Length、流式计字节、超限或中止即发起 cancel。
 * 注意：取消只发出去、不 await——同 hardenedFetch 的 abandonResponse，没人读的响应体在断连/背压下可能永远收不完，
 * await reader.cancel() 会让超限报错本身卡死。
 */
export async function readBoundedResponseBytes(
  response: Response,
  options: {
    maxBytes: number;
    signal?: AbortSignal;
    onProgress?: (totalBytes: number) => void;
    onChunk?: (chunk: Uint8Array, totalBytes: number) => void | Promise<void>;
  },
): Promise<Buffer> {
  if (!Number.isFinite(options.maxBytes) || options.maxBytes < 1) throw new BoundedResponseError("response_read_failed");
  const abortedCode = () => options.signal?.reason instanceof Error && options.signal.reason.name === "TimeoutError" ? "response_timeout" as const : "response_cancelled" as const;
  if (options.signal?.aborted) throw new BoundedResponseError(abortedCode());
  if (!response.body) throw new BoundedResponseError("response_read_failed");
  const reader = response.body.getReader();
  const fireCancel = (tag: string) => {
    void Promise.resolve().then(() => reader.cancel()).catch((error) => ignoreExpectedError(tag, error));
  };
  const declared = Number(response.headers.get("content-length") || "0");
  if (Number.isFinite(declared) && declared > options.maxBytes) {
    fireCancel("bounded-response:cancel-oversize-declared");
    throw new BoundedResponseError("response_too_large");
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  let sinkError: unknown;
  const abort = () => fireCancel("bounded-response:cancel-on-abort");
  options.signal?.addEventListener("abort", abort, { once: true });
  try {
    while (true) {
      if (options.signal?.aborted) throw new BoundedResponseError(abortedCode());
      const { value, done } = await reader.read();
      if (done) { if (options.signal?.aborted) throw new BoundedResponseError(abortedCode()); break; }
      if (!value) continue;
      total += value.byteLength;
      options.onProgress?.(total);
      if (total > options.maxBytes) {
        fireCancel("bounded-response:cancel-oversize-stream");
        throw new BoundedResponseError("response_too_large");
      }
      if (options.onChunk) {
        try { await options.onChunk(value, total); } catch (error) { sinkError = error; fireCancel("bounded-response:cancel-on-sink"); throw error; }
      } else {
        chunks.push(value);
      }
    }
  } catch (error) {
    if (sinkError !== undefined && error === sinkError) throw sinkError;
    if (error instanceof BoundedResponseError) throw error;
    throw new BoundedResponseError(options.signal?.aborted ? abortedCode() : "response_read_failed", error);
  } finally {
    options.signal?.removeEventListener("abort", abort);
  }
  return options.onChunk ? Buffer.alloc(0) : Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength)), total);
}
