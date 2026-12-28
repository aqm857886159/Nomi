import { explainedRefusalOf } from "../shared/generationDefiniteSendRefusal";
import { matchNomiErrorCode } from "../shared/nomiErrorCodes";
import { createHash } from "node:crypto";
// 自定义调用脚本执行器（主进程）。脚本在独立 QuickJS/WASM realm 中运行，只能使用
// customCallContract 声明的变量与显式桥接能力；绝不自动安装或执行远程脚本（plan §10）。
//
// 网络全走 vendorHttp.requestJson/requestMultipart（与主路径同核）：代理/SOCKS、逻辑错误检测、
// 结构化 VendorRequestError 免费继承。**刻意不做 SSRF 私网拦截**——地址是用户显式写的，
// LAN 中转合法（与资产回捞 assertSafeUrl 的“被动跟随响应”场景不同）。
//
// transcript：http/request 每次调用记一条（Authorization/apiKey 脱敏），试跑面板摊开
// 「实际发了什么」——参考图第三闸对脚本失明的补偿（plan §10）。
import { isJsonRecord, type JsonRecord } from "../jsonUtils";
import { requestBinary, vendorResponseLimitForKind, VendorRequestError, type BinaryVendorResponse } from "../vendor/vendorHttp";
import { CustomCallSandboxError, runCustomCallSandbox } from "./customCallSandbox";
import { createBilledRequestReader, type ScriptAdmission } from "./customCallAdmission";
import { CustomCallScriptError, hasPendingWrite, isScriptWrite } from "./customCallScriptError";
import type { Model, ProfileKind, Vendor } from "./types";
import { desktopT } from "../i18n";
import { PAID_SUBMIT_OUTER_TIMEOUT_MS } from "../shared/vendorSubmitTimeout";
import { connectionWireModel, WIRE_MODEL_PARAM } from "../shared/modelArchetypes/wireModelIdentity";
import type { CustomCallTranscriptEntry } from "../shared/customCapabilityContract";

export type CustomCallScriptResult = {
  /** 归一后的产物（URL 或 dataURL）。 */
  assets: string[];
  /**
   * 文本产出。文本模型的脚本 `return { text: '…' }` 走这里——它不是资产，不能塞进 assets
   * （塞进去下游会把整段文字当 URL 去下载）。见 collectCustomCallText。
   */
  text?: string;
  transcript: CustomCallTranscriptEntry[];
};

const PREVIEW_LIMIT = 2000;

function customCallTimeoutReason(timeoutMs: number): Error {
  const error = new Error(desktopT("customCall.timeout", { seconds: Math.round(timeoutMs / 1000) }));
  error.name = "TimeoutError";
  return error;
}

function preview(value: unknown, redact: (s: string) => string): string | undefined {
  if (value === undefined || value === null) return undefined;
  let text: string;
  if (typeof value === "string") text = value;
  else if (typeof FormData !== "undefined" && value instanceof FormData) {
    text = `FormData(${[...value.keys()].join(", ")})`;
  } else if (value instanceof Uint8Array) {
    text = `Uint8Array(${value.byteLength} bytes)`;
  } else {
    try {
      text = JSON.stringify(value);
    } catch {
      text = String(value);
    }
  }
  return redact(text).slice(0, PREVIEW_LIMIT);
}

const TEXTUAL_APPLICATION_TYPES: ReadonlySet<string> = new Set([
  "application/xml",
  "application/javascript",
  "application/x-javascript",
  "application/x-ndjson",
  "application/jsonl",
  "application/x-www-form-urlencoded",
]);

function isJsonMediaType(contentType: string): boolean {
  return contentType === "application/json" || contentType.endsWith("+json");
}

function isTextualMediaType(contentType: string): boolean {
  return contentType.startsWith("text/") || contentType.endsWith("+xml") || TEXTUAL_APPLICATION_TYPES.has(contentType);
}

function startsWithBinaryContainerMagic(bytes: Buffer): boolean {
  if (bytes.byteLength >= 4) {
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return true; // PNG
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return true; // JPEG
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return true; // GIF
    if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) return true; // RIFF (WAV/WebP/AVI)
    if (bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) return true; // Ogg
    if (bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43) return true; // FLAC
    if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return true; // PDF
    if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return true; // WebM/MKV
    if (bytes[0] === 0x67 && bytes[1] === 0x6c && bytes[2] === 0x54 && bytes[3] === 0x46) return true; // glTF/GLB
  }
  if (bytes.byteLength >= 3 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) return true; // ID3 (MP3)
  return false;
}

/**
 * 自定义调用 HTTP 响应的唯一解码主人：按标准 Content-Type 决定交付给脚本的值形状——
 * JSON 媒体类型解析成对象，文本媒体类型解 UTF-8（兼容标成 text/plain 的 JSON 中转），
 * 二进制媒体类型（video/*、audio/*、image/*、application/octet-stream 等）原样保留字节并经 QuickJS ArrayBuffer
 * 在沙盒里还原为 Uint8Array，绝不经 UTF-8 破坏非文本字节。
 */
function decodeCustomCallHttpResponse(response: BinaryVendorResponse): unknown {
  const { bytes, contentType } = response;
  if (isJsonMediaType(contentType)) {
    if (bytes.byteLength === 0) return null;
    const text = bytes.toString("utf8");
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  if (isTextualMediaType(contentType)) {
    const text = bytes.toString("utf8");
    if (/^[\s]*(?:\[|\{)/.test(text.slice(0, 64))) {
      try {
        return JSON.parse(text);
      } catch {
        return text;
      }
    }
    return text;
  }
  if (!contentType) {
    if (bytes.byteLength === 0) return null;
    if (!bytes.includes(0) && !startsWithBinaryContainerMagic(bytes)) {
      try {
        const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        if (/^[\s]*(?:\[|\{)/.test(text.slice(0, 64))) {
          try {
            return JSON.parse(text);
          } catch {
            return text;
          }
        }
        return text;
      } catch {
        // Non-UTF-8 unlabeled payload is binary; fall through to return raw bytes.
      }
    }
  }
  return bytes;
}

/**
 * 脚本返回值 → 文本产出。只认**显式**的文本形状（字符串 text/content/output_text 字段），
 * 不把裸字符串当文本——裸字符串是资产 URL 的既有约定，两者抢同一个形状会让图片模型的
 * URL 被当成正文。文本模型请 `return { text: '…' }`。
 */
export function collectCustomCallText(result: unknown): string | undefined {
  if (!isJsonRecord(result)) return undefined;
  const record = result as JsonRecord;
  for (const key of ["text", "content", "output_text"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return undefined;
}

/** 脚本返回值 → 产物列表。宽松归一（与 infinite-canvas 同精神），空产出=人话报错。 */
export function collectCustomCallAssets(result: unknown): string[] {
  const items = Array.isArray(result) ? result : [result];
  const out: string[] = [];
  for (const item of items) {
    if (typeof item === "string" && item.trim()) {
      out.push(item.trim());
      continue;
    }
    if (!isJsonRecord(item)) continue;
    const record = item as JsonRecord;
    const single = [record.url, record.video_url, record.image_url, record.dataUrl].find(
      (v) => typeof v === "string" && v.trim(),
    );
    if (typeof single === "string") {
      out.push(single.trim());
      continue;
    }
    if (typeof record.b64_json === "string" && record.b64_json.trim()) {
      out.push(`data:image/png;base64,${record.b64_json.trim()}`);
      continue;
    }
    if (Array.isArray(record.urls)) {
      for (const u of record.urls) if (typeof u === "string" && u.trim()) out.push(u.trim());
    }
  }
  return out;
}

/** 手填方式已按角色分好组。本地化和回执重放都保留这组地址，不再从合并键推断图片。 */
export function referencesViewFromParams(params: JsonRecord): {
  firstFrame?: string;
  lastFrame?: string;
  images: string[];
  videos: string[];
  audios: string[];
} {
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  const arr = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()) : []);
  const roles = params.$nomiReferenceRoles;
  if (isJsonRecord(roles)) {
    return {
      firstFrame: arr(roles.first_frame)[0],
      lastFrame: arr(roles.last_frame)[0],
      images: arr(roles.image_ref),
      videos: arr(roles.video_ref),
      audios: arr(roles.audio_ref),
    };
  }
  // 旧调用和编辑器试跑可以只有模板键。
  return {
    firstFrame: str(params.first_frame_url),
    lastFrame: str(params.last_frame_url),
    images: arr(params.reference_image_urls).length ? arr(params.reference_image_urls) : arr(params.reference_images),
    videos: arr(params.reference_video_urls),
    audios: arr(params.reference_audio_urls),
  };
}

export function joinCustomCallUrl(baseUrl: string, path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const base = baseUrl.replace(/\/+$/, "");
  return `${base}${path.startsWith("/") ? "" : "/"}${path}`;
}

function restoreSandboxFormData(value: unknown): FormData | null {
  if (!isJsonRecord(value) || value.__nomiFormData !== true || !Array.isArray(value.entries)) return null;
  const form = new FormData();
  for (const rawEntry of value.entries) {
    if (!isJsonRecord(rawEntry) || typeof rawEntry.name !== "string" || !isJsonRecord(rawEntry.value)) {
      throw new Error(desktopT("customCall.formDataEntry"));
    }
    const filename = typeof rawEntry.filename === "string" ? rawEntry.filename : undefined;
    if (rawEntry.value.kind === "bytes") {
      if (!Array.isArray(rawEntry.value.bytes) || !rawEntry.value.bytes.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)) {
        throw new Error(desktopT("customCall.formDataBytes", { name: rawEntry.name }));
      }
      form.append(rawEntry.name, new Blob([Uint8Array.from(rawEntry.value.bytes as number[])]), filename || "file.bin");
      continue;
    }
    if (rawEntry.value.kind !== "string") throw new Error(desktopT("customCall.formDataValue", { name: rawEntry.name }));
    form.append(rawEntry.name, String(rawEntry.value.value ?? ""));
  }
  return form;
}

export async function runCustomCallScript(input: {
  vendor: Vendor;
  model: Model;
  apiKey: string;
  /** Plaintext exists only in main-process memory and never crosses IPC. */
  customConfig?: Record<string, string>;
  script: string;
  prompt: string;
  params: JsonRecord;
  /** 由 selectTaskMapping/request.kind 确认的传输通道，只读注入脚本。 */
  taskKind: ProfileKind;
  /** 由 ModelArchetype / 显式能力契约验证后的模式；未知时不猜，注入 undefined。 */
  modeId?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  onHttpResponse?: (call: { method: string; url: string; requestHash: string; contentType: string }, response: unknown) => void;
  /** 凭什么能往外发。没有默认值：漏了编译不过。 */
  admission: ScriptAdmission;
  /**
   * 把脚本拿到的二进制落成本地资产，返回可用的 URL（注入避免 ↔ runtime 循环依赖，同 localizeTaskAsset）。
   * 没有它，「上游只给字节流不给 URL」那类模型（Sora 的下载端点、Stability v2beta）只能转成
   * data URL —— 图片尚可，几十 MB 的视频就离谱了。缺省不注入时脚本里没有 saveFile。
   */
  saveFile?: (bytes: Buffer, ext: string, contentType: string) => Promise<string>;
}): Promise<CustomCallScriptResult> {
  const { vendor, apiKey } = input;
  const customConfig = input.customConfig || {};
  const baseUrl = String(vendor.baseUrlHint || "").replace(/\/+$/, "");
  const transcript: CustomCallTranscriptEntry[] = [];
  const controller = new AbortController();
  const timeoutMs = input.timeoutMs ?? PAID_SUBMIT_OUTER_TIMEOUT_MS;
  const deadlineAt = Date.now() + timeoutMs;
  const timer = setTimeout(() => controller.abort(customCallTimeoutReason(timeoutMs)), timeoutMs);
  const relayAbort = () => controller.abort(input.signal?.reason);
  if (input.signal) {
    if (input.signal.aborted) relayAbort();
    else input.signal.addEventListener("abort", relayAbort, { once: true });
  }
  const secretVariants = [...new Set([apiKey, ...Object.values(customConfig)]
    .filter((value) => value.length > 0)
    .flatMap((value) => [
      value,
      encodeURIComponent(value),
      new URLSearchParams({ value }).toString().slice("value=".length),
      JSON.stringify(value).slice(1, -1),
    ]))]
    .sort((left, right) => right.length - left.length);
  const redact = (text: string): string => secretVariants.reduce(
    (safe, secret) => safe.split(secret).join("•••"),
    text,
  );

  const record = async <T>(method: string, url: string, body: unknown, run: () => Promise<T>): Promise<T> => {
    if (controller.signal.aborted) throw controller.signal.reason instanceof Error ? controller.signal.reason : new Error("aborted");
    const started = Date.now();
    // 发出那一刻就记：记录是空的才等于「真的没发」。回话到了或失败了在原地补全。
    const entry: CustomCallTranscriptEntry = { method: method.toUpperCase(), url: redact(url), status: "pending", durationMs: 0, requestPreview: preview(body, redact) };
    transcript.push(entry);
    try {
      const response = await run();
      Object.assign(entry, { status: "ok", durationMs: Date.now() - started, responsePreview: preview(response, redact) });
      return response;
    } catch (error) {
      const errorMessage = redact(error instanceof Error ? error.message : String(error)).slice(0, PREVIEW_LIMIT);
      Object.assign(entry, { status: "error", durationMs: Date.now() - started, errorMessage });
      throw error;
    }
  };

  const doRequest = (init: {
    method: string;
    url: string;
    headers?: Record<string, string>;
    query?: Record<string, unknown>;
    body?: unknown;
  }) => {
    const url = joinCustomCallUrl(baseUrl, String(init.url || ""));
    const headers = init.headers || {};
    const restoredForm = restoreSandboxFormData(init.body);
    const body = restoredForm ?? init.body;
    const method = restoredForm ? "POST" : String(init.method || "POST");
    const requestHash = createHash("sha256").update(JSON.stringify([method.toUpperCase(), url, init.query, init.body])).digest("hex");
    const call = { method, url, query: init.query, body: init.body };
    const { admission } = input;
    if (admission.kind === "recovery") {
      if (isScriptWrite(method) || billed.carriesPrompt(call)) {
        if (requestHash !== admission.requestHash) throw new Error("Script recovery requires a new write");
        return Promise.resolve(structuredClone(admission.response));
      }
      if (new URL(url).origin !== new URL(baseUrl).origin) throw new Error("Script recovery requires its original connection");
    }
    const send = () => record(method, url, body, async () => {
      const wire = await requestBinary(vendor, apiKey, method, url, headers, init.query || {}, body, controller.signal, {
          maxResponseBytes: vendorResponseLimitForKind(input.model.kind),
          paidSubmit: isScriptWrite(method),
        });
      const response = decodeCustomCallHttpResponse(wire);
      input.onHttpResponse?.({ method, url, requestHash, contentType: wire.contentType }, response);
      billed.replied(response);
      return response;
    });
    return admission.kind === "per-request" && billed.bills(call) ? admission.sendBilled(send, controller.signal) : send();
  };

  const references = referencesViewFromParams(input.params);
  const { $nomiReferenceRoles: _roles, ...params } = input.params;
  // 顶层 model 与 params.model 是同一个值：脚本拿到的线上模型名只有 owner 一个来源（wireModelIdentity，
  // 经 taskTemplateParams 写进 params.model）；试运行没有经过参数层时才回到连接名（同一个 owner 函数）。
  const modelId = typeof input.params[WIRE_MODEL_PARAM] === "string" && input.params[WIRE_MODEL_PARAM]
    ? String(input.params[WIRE_MODEL_PARAM])
    : connectionWireModel(input.model);
  const billed = createBilledRequestReader({ prompt: input.prompt, model: modelId });
  const globals: Record<string, unknown> = {
    prompt: input.prompt,
    taskKind: input.taskKind,
    modeId: input.modeId,
    params,
    references,
    model: modelId,
    baseUrl,
    apiKey,
    // 用户在「自定义配置」里填的任意键值。Nomi 只准备了一个密钥槽，而腾讯要 SecretId+SecretKey、
    // Kling 要 AK+SK 每 30 分钟重签——与其我们一个个猜着加字段（永远追不上），不如给一张空白表。
    config: customConfig,
  };
  try {
    const raw = await runCustomCallSandbox({
      script: input.script,
      globals,
      signal: controller.signal,
      deadlineAt,
      request: (init) => doRequest(init as Parameters<typeof doRequest>[0]),
      saveFile: async ({ bytes, ext, contentType }) => {
        if (!input.saveFile) {
          throw new Error(desktopT("customCall.saveFileUnavailable"));
        }
        return input.saveFile(Buffer.from(bytes), ext.replace(/^\./, "") || "bin", contentType || "application/octet-stream");
      },
      redact,
    });
    // 一笔写都没等到回话就交出的图，不可能出自这次提交。已经有回话的照收：收尾的删除没等，不能把到手的图扔掉。
    if (hasPendingWrite(transcript) && !transcript.some(entry => entry.status === "ok" && isScriptWrite(entry.method))) {
      throw new Error(desktopT("customCall.mayBeBilled"));
    }
    // 文本先看：文本模型 return { text } 不产出资产，走 assets 那条会被当成 URL 去下载。
    const text = collectCustomCallText(raw);
    if (text) return { assets: [], text, transcript };
    const assets = collectCustomCallAssets(raw);
    if (assets.length === 0)
      throw new Error(desktopT("customCall.noOutput"));
    return { assets, transcript };
  } catch (error) {
    const rawMessage = redact(error instanceof Error ? error.message : String(error));
    const message = error instanceof CustomCallSandboxError && error.kind === "syntax"
      ? `自定义调用脚本语法错误：${rawMessage}`
      : rawMessage;
    // 「停不下来」的种类要跟着错误走到收场处：它自己就是原因，不拆成里面那个中断异常。
    const rawCauseError = error instanceof CustomCallSandboxError && error.kind !== "stalled" && error.causeError !== undefined
      ? error.causeError
      : error;
    const causeError = rawCauseError instanceof VendorRequestError
      ? new VendorRequestError(redact(rawCauseError.message), {
          ...rawCauseError.structured,
          url: redact(rawCauseError.structured.url),
          upstreamMsg: redact(rawCauseError.structured.upstreamMsg),
        }, rawCauseError.providerAnswer, { cause: rawCauseError.cause })
      : rawCauseError instanceof Error && !(rawCauseError instanceof CustomCallSandboxError)
        ? Object.assign(new Error(redact(rawCauseError.message)), { name: rawCauseError.name })
        : rawCauseError;
    // 脚本自己抛的（不是服务商的回包、不是已经带原因的守卫、不是用户取消）才叫「脚本报错」；带话不带标记，
    // 只有证明了请求没离开本机才会显示（请求发出后再抛的照旧是「结果未知」）。
    const scriptFault = !(rawCauseError instanceof VendorRequestError) && !matchNomiErrorCode(message)
      && !explainedRefusalOf(rawCauseError) && !input.signal?.aborted
      ? {
          refusalCode: rawCauseError instanceof CustomCallSandboxError && rawCauseError.kind === "stalled"
            ? "custom-script-stalled-local" as const : "custom-script-failed" as const,
          refusalParams: { subject: message.split("\n")[0].slice(0, 300) },
        }
      : undefined;
    throw Object.assign(new CustomCallScriptError(message, transcript, scriptFault && causeError instanceof Error ? Object.assign(causeError, scriptFault) : causeError), scriptFault);
  } finally {
    // 未 await 的桥接也到这里为止。中止不能证明请求未送达，裁决读的是退出时的快照。
    controller.abort();
    clearTimeout(timer);
    input.signal?.removeEventListener("abort", relayAbort);
  }
}

export { CustomCallScriptError };
