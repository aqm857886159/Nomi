// nomi-local 素材的文件侧读取 + 上传通道(从 runtime.ts 抽出 —— 规则 12 巨壳净减)。
// R1 用:把本地素材(nomi-local://)读成字节,或 POST 到 vendor 上传端点。
import fs from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { exponentialBackoffMs, retryWithBackoff } from "../shared/retryPolicy";
import { askedWaitMs } from "../shared/vendorFailure";
import { appFetch } from "../appFetch";
import { logWarn } from "../logging/logger";
import { projectDirById, resolveProjectRelativePath } from "../projects/repository";
import { getWorkspaceRepositoryDeps } from "../runtimePaths";
import { createAssetProbe, type WorkspaceFile } from "../workspace/workspacePaths";
import { listRecentWorkspaces } from "../workspace/workspaceRegistry";
import { readLocalAssetAddress } from "./assetPaths";
import { resolveContentType } from "./mediaTypes";
import { VendorRequestError, categorizeVendorFailure } from "../vendor/vendorHttp";
import { isJsonRecord, pickUpstreamCode, pickUpstreamMessage, pickUpstreamType } from "../jsonUtils";
import { maybeResolveVendorBase, rewriteVendorUrl } from "../vendor/vendorBaseFallback";
import { PUBLIC_HOST_DOMAINS } from "../catalog/assetIngestionRegistry";
import type { LocalAsset } from "../catalog/assetLocalization";

/** nomi-local URL → 项目内文件绝对路径(校验 projectId 一致 + 是真实文件);否则 null。 */
export function absolutePathFromLocalAssetUrl(url: unknown, projectId: string): string | null {
  const address = readLocalAssetAddress(url);
  if (address?.projectId !== projectId) return null;
  try {
    const absolutePath = resolveProjectRelativePath(projectId, address.relativePath);
    return fs.existsSync(absolutePath) && fs.statSync(absolutePath).isFile() ? absolutePath : null;
  } catch {
    return null;
  }
}

/** 一个项目里的文件怎么查。登记的文件夹看都看不了（没权限）时，里面的文件也说不准，不能当成丢了。 */
async function openProjectProbe(projectId: string): Promise<(relativePath: string) => Promise<WorkspaceFile>> {
  const registered = listRecentWorkspaces(getWorkspaceRepositoryDeps().settingsRoot).find((entry) => entry.id === projectId)?.rootPath;
  const folder = registered ? await (await createAssetProbe(registered))(".nomi") : null;
  if (folder?.state === "unknown") return async () => folder;
  const projectDir = projectDirById(projectId);
  return projectDir ? createAssetProbe(projectDir) : async () => ({ state: "missing" });
}

/**
 * 这些地址的文件此刻在哪、在不在。导出前和时间轴问的是同一个函数，两边说的就是同一件事。
 * 信地址自带的项目编号（C4）：从素材库跨项目拖进来的图和视频，地址里还是原来那个项目。
 */
export async function locateLocalAssets(urls: readonly unknown[]): Promise<WorkspaceFile[]> {
  const probes = new Map<string, ReturnType<typeof openProjectProbe>>();
  return Promise.all(urls.map(async (url): Promise<WorkspaceFile> => {
    const address = readLocalAssetAddress(url);
    if (!address) return { state: "unknown" };
    const probe = probes.get(address.projectId) ?? openProjectProbe(address.projectId);
    probes.set(address.projectId, probe);
    return (await probe)(address.relativePath);
  }));
}

/** 磁盘多久没答就先当不知道。 */
const ASSET_ANSWER_MS = 3_000;

/** 这些地址里，文件确实不在了的那几个。网络地址、没权限、磁盘没响应都说不准，不在里面。 */
export async function missingLocalAssets(urls: readonly string[]): Promise<string[]> {
  const files = await Promise.race([locateLocalAssets(urls), sleep(ASSET_ANSWER_MS, [] as WorkspaceFile[], { ref: false })]);
  return urls.filter((_, index) => files[index]?.state === "missing");
}

/** Reopen recovery requires a positive byte check, unlike a timeline existence probe.
 * The only accepted inputs are project-local, content-addressed original upload URLs. */
export async function unverifiedLocalUploads(projectId: string, urls: string[]): Promise<string[]> {
  if (!projectId || /[\\/\0]/.test(projectId) || projectId === "." || projectId === ".." || urls.length > 500) {
    throw new Error("Invalid project upload probe");
  }
  const { withAssetSource, hashSnapshot } = await import("./assetBytes");
  const probe = await openProjectProbe(projectId);
  const unverified: string[] = [];
  for (const url of urls) {
    const address = readLocalAssetAddress(url);
    const match = address?.projectId === projectId && /^assets\/imported\/sha256\/([a-f0-9]{64})\/([^/\\]+)$/.exec(address.relativePath);
    if (!match || !address || match[2].endsWith(".meta")) { unverified.push(url); continue; }
    try {
      const file = await probe(address.relativePath);
      if (file.state !== "present") { unverified.push(url); continue; }
      const valid = await withAssetSource(file.absolutePath, undefined, undefined, async (handle, stat) => {
        if (stat.size <= 0n) return false;
        const png = /\.png$/i.test(file.absolutePath);
        const { hash, checkFrame } = await hashSnapshot(handle, undefined, png);
        if (hash !== match[1]) return false;
        if (!checkFrame) return true;
        const { inspectMediaDecode } = await import("./generatedMediaDecode");
        const result = await inspectMediaDecode({ kind: "image", stagedPath: file.absolutePath, byteLength: Number(stat.size), contentType: "image/png" });
        return result.verdict !== "undecodable";
      });
      if (!valid) unverified.push(url);
    } catch {
      unverified.push(url);
    }
  }
  return unverified;
}

/** R1：把 nomi-local URL(自带 projectId)读成字节 + contentType + 文件名,供 assetLocalization 上传/内联。
 *  同时读 sidecar `.meta` 文件里的 originalUrl（生成素材落盘时写入），
 *  供 assetLocalization 优先直接使用公网 URL 而无需转 base64 或调供应商上传 API。 */
export function readNomiLocalAsset(url: string, options: { maxBytes?: number } = {}): LocalAsset | null {
  const address = readLocalAssetAddress(url);
  const absolutePath = address && absolutePathFromLocalAssetUrl(url, address.projectId);
  if (!absolutePath) return null;
  try {
    let boundedBytes: Buffer | undefined;
    if (options.maxBytes !== undefined) {
      if (!Number.isSafeInteger(options.maxBytes) || options.maxBytes <= 0) return null;
      const fd = fs.openSync(absolutePath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
      try {
        const info = fs.fstatSync(fd);
        if (!info.isFile() || info.size > options.maxBytes) return null;
        const buffer = Buffer.alloc(info.size + 1);
        let used = 0;
        while (used < buffer.length) {
          const n = fs.readSync(fd, buffer, used, buffer.length - used, used);
          if (!n) break;
          used += n;
        }
        if (used !== info.size) return null;
        boundedBytes = buffer.subarray(0, used);
      } finally { fs.closeSync(fd); }
    }
    let originalUrl: string | undefined;
    if (!boundedBytes) try {
      const sidecar = JSON.parse(fs.readFileSync(`${absolutePath}.meta`, "utf8")) as Record<string, unknown>;
      if (typeof sidecar.originalUrl === "string" && /^https?:\/\//i.test(sidecar.originalUrl)) {
        originalUrl = sidecar.originalUrl;
      }
    } catch { /* sidecar 不存在或格式异常，忽略 */ }
    // contentType 认不出时**读文件头**，不能只信扩展名：认不出会被 mediaKindFromContentType
    // 一律当图片，视频于是走进 base64 图片通道被反代 413 顶回来（2026-08-20 用户实测，2 秒的视频
    // 也失败）。字节已在手上，嗅探零额外 IO。
    const bytes = boundedBytes ?? fs.readFileSync(absolutePath);
    return {
      bytes,
      contentType: resolveContentType(absolutePath, bytes),
      fileName: address.relativePath.split("/").pop() || "asset",
      originalUrl,
    };
  } catch {
    return null;
  }
}

// 资产上传的瞬态失败有界重试。
//
// 根因(2026-06-28，用户实测）：本地参考图发送前要上传换公网地址，这步经系统代理（Clash 127.0.0.1:7897）。
// undici ProxyAgent 复用 keep-alive 长连接，代理掐掉空闲连接后复用陈旧 socket → connect/ECONNRESET 到
// 127.0.0.1（即「间歇性报 127.0.0.1 的错」）→ 上传一把过即抛 → 参考图拿不到公网地址。多参 = N 次顺序
// 上传 → N 倍撞概率，所以「多参视频」尤其常中。修法：瞬态失败（连接级 / 5xx / 429）有界重试自愈。
//
// 安全边界（[[retry-must-not-wrap-paid-submit]] 铁律）：此重试**只**裹免费的素材上传端点（apimart
// uploads / KIE file-upload / litterbox），绝不裹付费生成提交（那在 vendorHttp.requestJson，另有控制）。
// 重试不会二次扣费——上传不计费、且失败的上传根本没产出可计费结果。
const ASSET_UPLOAD_MAX_ATTEMPTS = 3;
const ASSET_UPLOAD_RETRY_BASE_MS = 400;

const MAX_UPLOAD_WAIT_MS = 30_000;

function uploadErrorDetail(json: unknown): string {
  if (typeof json === "string") {
    // Signed object stores (Runway's S3 upload) return XML rather than JSON.
    // Preserve only the short error fields; never copy a signed URL or the
    // complete untrusted response into the renderer error surface.
    const code = /<Code>([^<]{1,120})<\/Code>/i.exec(json)?.[1]?.trim();
    const message = /<Message>([^<]{1,240})<\/Message>/i.exec(json)?.[1]?.trim();
    return [code, message].filter(Boolean).join(": ") || json.slice(0, 240);
  }
  return isJsonRecord(json) ? pickUpstreamMessage(json) : "";
}

/**
 * 上传端点回了非 2xx → 与媒体请求、模型调用同一种失败（`VendorRequestError`）：状态码 + 上游自己给的码 / 类型一起交
 * `categorizeVendorFailure` 归类，包括无业务码的余额原话（下游 `assetLocalization` 只读 message 汇总）。
 * 不带 `providerAnswer`：上传是免费的前置步骤，不是一次「提交有没有被受理」的事实。
 * `url` 只留来源（origin）：签名上传地址的查询串里是凭据。
 */
function uploadHttpError(response: Response, json: unknown, method: string): VendorRequestError {
  const record = isJsonRecord(json) ? json : {};
  const upstreamCode = pickUpstreamCode(record);
  const detail = uploadErrorDetail(json) || "(无详情)";
  let origin = "";
  try { origin = response.url ? new URL(response.url).origin : ""; } catch { /* 认不出就留空 */ }
  return new VendorRequestError(`素材上传失败(HTTP ${response.status})：${detail}`, {
    vendorKey: "", method, url: origin, httpStatus: response.status, upstreamMsg: detail.slice(0, 256),
    ...(upstreamCode ? { upstreamCode } : {}),
    ...categorizeVendorFailure(response.status, undefined, { code: upstreamCode, type: pickUpstreamType(record), message: detail }),
  });
}

/**
 * 跑一次上传请求并按可重试性分诊；瞬态（连接级 / 5xx / 429）有界重试，终态（4xx、余额不足）立即抛。
 * doFetch 是 thunk：每次重试重新构造请求体（multipart 的 FormData/Blob 重建，避免复用已被读过的流）。
 * opts.delayMs 仅供单测注 0 免真 sleep。
 */
export async function postWithUploadRetry(
  doFetch: () => Promise<Response>,
  opts: { maxAttempts?: number; delayMs?: number; signal?: AbortSignal; method?: string; onNetworkError?: (error: unknown) => Promise<void> } = {},
): Promise<unknown> {
  const maxAttempts = opts.maxAttempts ?? ASSET_UPLOAD_MAX_ATTEMPTS;
  const baseDelay = opts.delayMs ?? ASSET_UPLOAD_RETRY_BASE_MS;
  let remainingWait = MAX_UPLOAD_WAIT_MS;
  let cooldown: number | undefined;
  return retryWithBackoff(async () => {
    cooldown = undefined;
    let response: Response;
    let text: string;
    try {
      response = await doFetch();
      text = await response.text();
    } catch (error) {
      opts.signal?.throwIfAborted();
      if (error instanceof Error && error.name === "AbortError") throw error;
      // 连接失败时探测官方备用域，下一次请求会重新取路由。
      if (opts.onNetworkError) await opts.onNetworkError(error).catch((hookError) => logWarn("assets", "asset-upload-network-hook-failed", undefined, hookError));
      throw error;
    }
    let json: unknown;
    try { json = text ? JSON.parse(text) : null; } catch { json = text; }
    if (response.ok) return json;
    if (response.status === 429) cooldown = askedWaitMs(response.headers);
    throw uploadHttpError(response, json, opts.method ?? "POST");
  }, {
    retries: Math.max(0, maxAttempts - 1),
    initialDelayMs: baseDelay,
    signal: opts.signal,
    sleep: (ms) => sleep(ms, undefined, { signal: opts.signal }),
    shouldRetry: (error) => !(error instanceof VendorRequestError) || error.structured.retryable,
    delayAfterFailure: (_, attempt) => {
      const wait = Math.ceil(cooldown ?? exponentialBackoffMs(baseDelay, attempt - 1) * (0.5 + Math.random() * 0.5));
      // 冷却超过剩余预算时保留上游原错，不截短后提前撞限。
      if (wait > remainingWait) return null;
      remainingWait -= wait;
      return wait;
    },
  });
}

/** R1 上传通道(JSON body):固定可信端点(vendor 声明里),用普通 fetch(与 requestJson 一致)。瞬态失败有界重试。 */
export async function postJsonForAssetUpload(url: string, headers: Record<string, string>, body: unknown, signal?: AbortSignal): Promise<unknown> {
  const serialized = JSON.stringify(body);
  let wireUrl = url;
  return postWithUploadRetry(
    () => {
      wireUrl = rewriteVendorUrl(url); // 每次 attempt 重取——自愈换线后下一跳即生效
      return appFetch(wireUrl, { signal, method: "POST", headers, body: serialized });
    },
    { signal, onNetworkError: async (error) => { await maybeResolveVendorBase(wireUrl, error); } },
  );
}

/** R1 上传通道(multipart/form-data):file 字段二进制 + 可选文本字段(如 KIE stream 的 uploadPath/fileName)。
 *  fileField 默认 "file";litterbox 等匿名托管用 "fileToUpload"。瞬态失败有界重试(每次重建 FormData)。 */
export async function postMultipartForAssetUpload(
  url: string,
  headers: Record<string, string>,
  file: Buffer,
  fileName: string,
  contentType: string,
  extraFields?: Record<string, string>,
  fileField = "file",
  signal?: AbortSignal,
): Promise<unknown> {
  // 不手动设 Content-Type，fetch 会自动加 boundary。
  const { "Content-Type": _drop, ...restHeaders } = headers;
  const arrayBuffer = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
  let wireUrl = url;
  return postWithUploadRetry(
    () => {
      // 每次重试重建 FormData/Blob：Blob 由 ArrayBuffer 支撑可重读，但重建最稳（不赌流是否已被消费）。
      wireUrl = rewriteVendorUrl(url);
      const form = new FormData();
      for (const [key, value] of Object.entries(extraFields ?? {})) form.append(key, value);
      // S3-compatible signed POST policies (Runway) require policy fields to
      // precede the file part.  Appending the file first yields a 400
      // `Bucket POST must contain a field named key` even though every field is
      // present.  Other multipart providers accept either order, so this shared
      // ordering is safe and keeps the presigned path generic.
      form.append(fileField, new Blob([arrayBuffer], { type: contentType }), fileName);
      // 公共图床叫它转去别的域名时不跟：他点头的是名单上那几个域名，跟过去就是把文件发给没同意过的第三方。
      const redirect = PUBLIC_HOST_DOMAINS.includes(new URL(wireUrl).hostname) ? { redirect: "error" as const } : {};
      return appFetch(wireUrl, { signal, method: "POST", headers: restHeaders, body: form, ...redirect });
    },
    { signal, onNetworkError: async (error) => { await maybeResolveVendorBase(wireUrl, error); } },
  );
}

/** 两阶段上传的 signed PUT（例如 fal CDN）。signed URL 已经包含授权，不带供应商 key。 */
export async function putBinaryForAssetUpload(
  url: string,
  headers: Record<string, string>,
  file: Buffer,
  contentType: string,
): Promise<unknown> {
  const arrayBuffer = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
  let wireUrl = url;
  return postWithUploadRetry(
    () => {
      wireUrl = rewriteVendorUrl(url);
      return appFetch(wireUrl, {
        method: "PUT",
        headers: { "Content-Type": contentType, ...headers },
        body: new Uint8Array(arrayBuffer),
      });
    },
    { method: "PUT", onNetworkError: async (error) => { await maybeResolveVendorBase(wireUrl, error); } },
  );
}
