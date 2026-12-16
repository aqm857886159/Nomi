import { resolveSkillPreview } from "../skills/skillPreview";
import { readSkillRecords } from "../skills/skillStore";
import { CANVAS_PREVIEW_QUERY, readMemoryPreview } from "../assets/assetPreview";
import { LRUCache } from "lru-cache";
import { nativeImage, protocol } from "electron";
import fs from "node:fs";
import { createOwnedFileStream } from "./fileResponseStream";
import { resolveAllowedRendererOrigins } from "../appWindowRegistry";
import { contentTypeFromPath } from "../assets/assetPaths";
import { resolveContentType } from "../assets/mediaTypes";
import { resolveProjectRelativePath } from "../projects/repository";
import { getArtifactPreviewSecret, verifyArtifactPreviewHandle } from "../productionRun/artifactProjection";
import { appendEvents } from "../events/eventLogRepository";
import { resolveLocalModelAsset, resolveLocalRuntimeAsset } from "./localRuntimeAssets";
import { LOCAL_ARTIFACT_CONTENT_SECURITY_POLICY } from "../shared/localArtifactPolicy";

const LOCAL_READ_METHODS = ["GET", "HEAD"];

function withLocalAssetHeaders(headers?: HeadersInit, matchedOrigin?: string | null): Headers {
  const next = new Headers(headers);
  if (matchedOrigin) {
    next.set("Access-Control-Allow-Origin", matchedOrigin);
    next.set("Vary", "Origin");
    next.set("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges");
  }
  next.set("Cross-Origin-Resource-Policy", "cross-origin");
  next.set("Accept-Ranges", "bytes");
  // 每一条 nomi-local 响应都自带产物策略：这里是**内容离开磁盘的唯一出口**，
  // 把「不受信内容不许出网/不许导航/不许套娃」钉在源头，而不是指望每个消费方各自加 sandbox。
  // 定义只有一份（contentSecurityPolicy.ts），session 的 onHeadersReceived 同源套用。
  next.set("Content-Security-Policy", LOCAL_ARTIFACT_CONTENT_SECURITY_POLICY);
  return next;
}

/** nomi-local://asset/... → { projectId, 磁盘绝对路径 }。协议处理与懒自愈（ensurePlayableAsset）共用。 */
export function parseLocalAssetUrl(rawUrl: string): { projectId: string; filePath: string } | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "nomi-local:" || !["asset", "production-preview"].includes(url.hostname)) return null;
  // 解码与 localAssetUrl 的「逐段 encodeURIComponent」对称：先按 "/" 切段、再逐段 decode。
  // （此前先整体 decode 再 split，文件名若含被编码的 %2F 会让段边界错位 → 路径错位 404。）
  const segments = url.pathname
    .replace(/^\/+/, "")
    .split("/")
    .map((seg) => {
      try {
        return decodeURIComponent(seg);
      } catch {
        return seg;
      }
    });
  const productionPreview = url.hostname === "production-preview";
  const [projectId, runId, artifactId, ...previewRelativeParts] = productionPreview ? segments : [segments[0], "", "", ...segments.slice(1)];
  const relativeParts = productionPreview ? previewRelativeParts : segments.slice(1);
  if (!projectId) return null;
  try {
    const queryKeys = [...url.searchParams.keys()];
    if (productionPreview) {
      if (!runId || !artifactId || queryKeys.length !== 1 || queryKeys[0] !== "preview") return null;
      const token = url.searchParams.get("preview") || "";
      verifyArtifactPreviewHandle({
        token,
        secret: getArtifactPreviewSecret(),
        expected: { projectId, runId, artifactId, relativePath: relativeParts.join("/") },
      });
    } else if (queryKeys.length > 0) {
      return null;
    }
    const filePath = resolveProjectRelativePath(projectId, relativeParts.join("/"));
    return filePath ? { projectId, filePath } : null;
  } catch {
    // 项目不存在/路径越界（resolveProjectRelativePath 抛）→ 解析失败，调用方按 404/不适用处理。
    return null;
  }
}

function contentTypeForFile(filePath: string): string {
  const extensionType = contentTypeFromPath(filePath);
  if (extensionType !== "application/octet-stream") return extensionType;
  let descriptor: number | null = null;
  try {
    descriptor = fs.openSync(filePath, "r");
    const header = Buffer.alloc(4096);
    const bytesRead = fs.readSync(descriptor, header, 0, header.length, 0);
    return resolveContentType(filePath, header.subarray(0, bytesRead));
  } catch {
    return extensionType;
  } finally {
    if (descriptor !== null) fs.closeSync(descriptor);
  }
}

type ByteRange = { start: number; end: number };

function parseRangeHeader(rangeHeader: string, size: number): ByteRange | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match || size <= 0) return null;
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return null;

  if (!rawStart) {
    const suffixLength = Number.parseInt(rawEnd, 10);
    if (!Number.isFinite(suffixLength) || suffixLength <= 0) return null;
    return { start: Math.max(0, size - suffixLength), end: size - 1 };
  }

  const start = Number.parseInt(rawStart, 10);
  const end = rawEnd ? Number.parseInt(rawEnd, 10) : size - 1;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start || start >= size) return null;
  return { start, end: Math.min(end, size - 1) };
}

function streamRange(filePath: string, range: ByteRange, size: number, method: string, matchedOrigin: string | null): Response {
  const contentLength = range.end - range.start + 1;
  const headers = withLocalAssetHeaders({
    "Content-Type": contentTypeForFile(filePath),
    "Content-Length": String(contentLength),
    "Content-Range": `bytes ${range.start}-${range.end}/${size}`,
  }, matchedOrigin);
  const body = method === "HEAD" ? null : createOwnedFileStream(filePath, { start: range.start, end: range.end });
  return new Response(body, { status: 206, headers });
}

function rangeNotSatisfiable(size: number, matchedOrigin: string | null): Response {
  return new Response(null, {
    status: 416,
    headers: withLocalAssetHeaders({ "Content-Range": `bytes */${size}` }, matchedOrigin),
  });
}

const skillPreviewThumbCache = new LRUCache<string, Buffer>({
  maxSize: 8 * 1024 * 1024,
  sizeCalculation: (value) => value.length,
});

function parseSkillPreviewThumbWidth(rawUrl: string): number | null {
  try {
    const parsed = new URL(rawUrl);
    const raw = parsed.searchParams.get("w");
    if (!raw || !/^\d+$/.test(raw)) return null;
    const width = Number(raw);
    return Number.isInteger(width) && width >= 64 && width <= 640 ? width : null;
  } catch {
    return null;
  }
}

function readSkillPreviewThumbnail(filePath: string, mtimeMs: number, width: number): Buffer | null {
  if (typeof nativeImage?.createFromPath !== "function") return null;
  const key = `${filePath}:${mtimeMs}:${width}`;
  const cached = skillPreviewThumbCache.get(key);
  if (cached) return cached;
  const loaded = nativeImage.createFromPath(filePath);
  if (loaded.isEmpty()) return null;
  const size = loaded.getSize();
  if (!(size.width > width)) return null;
  const resized = loaded.resize({ width, quality: "best" }).toPNG();
  if (!resized.length) return null;
  skillPreviewThumbCache.set(key, resized);
  return resized;
}

/**
 * 随包运行时资产（ort 的 wasm）与已下载权重的伺服。
 *
 * 与 `asset` host 分开处理是因为它们**不属于任何项目**：没有 projectId，也就不该进
 * 项目事件日志、不该走项目路径解析。命中白名单才有响应，其余一律 404。
 */
async function handleNonProjectHost(
  request: Request,
  hostname: string,
  segments: readonly string[],
  matchedOrigin: string | null,
): Promise<Response | null> {
  const target =
    hostname === "runtime"
      ? resolveLocalRuntimeAsset(segments)
      : hostname === "model"
        ? resolveLocalModelAsset(segments)
        : hostname === "skill-preview"
          ? resolveSkillPreview(segments, await readSkillRecords())
          : null;
  if (!target) return hostname === "runtime" || hostname === "model" || hostname === "skill-preview" ? new Response("Not found", { status: 404 }) : null;
  const stat = await fs.promises.stat(target.filePath);
  if (hostname === "skill-preview") {
    const thumbWidth = parseSkillPreviewThumbWidth(request.url);
    if (thumbWidth !== null) {
      const thumbBytes = readSkillPreviewThumbnail(target.filePath, stat.mtimeMs, thumbWidth);
      if (thumbBytes) {
        const headers = withLocalAssetHeaders({
          "Content-Type": "image/png",
          "Content-Length": String(thumbBytes.length),
        }, matchedOrigin);
        return new Response(request.method === "HEAD" ? null : new Uint8Array(thumbBytes), { status: 200, headers });
      }
    }
  }
  const rangeHeader = request.headers.get("range");
  if (rangeHeader) {
    const range = parseRangeHeader(rangeHeader, stat.size);
    return range
      ? streamRange(target.filePath, range, stat.size, request.method, matchedOrigin)
      : rangeNotSatisfiable(stat.size, matchedOrigin);
  }
  const headers = withLocalAssetHeaders({
    "Content-Type": target.contentType,
    "Content-Length": String(stat.size),
  }, matchedOrigin);
  const body = request.method === "HEAD" ? null : createOwnedFileStream(target.filePath);
  return new Response(body, { status: 200, headers });
}

function nonProjectHostSegments(rawUrl: string): { hostname: string; segments: string[] } | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "nomi-local:") return null;
  const segments = url.pathname
    .replace(/^\/+/, "")
    .split("/")
    .filter(Boolean)
    .map((seg) => {
      try {
        return decodeURIComponent(seg);
      } catch {
        return seg;
      }
    });
  return { hostname: url.hostname, segments };
}

export async function handleNomiLocalRequest(request: Request): Promise<Response> {
  const origin = request.headers.get("origin");
  const matchedOrigin = origin !== null && resolveAllowedRendererOrigins().has(origin) ? origin : null;
  if (request.method === "OPTIONS") {
    const method = request.headers.get("Access-Control-Request-Method")?.trim().toUpperCase();
    const names = request.headers.get("Access-Control-Request-Headers");
    const validMethod = method === undefined || LOCAL_READ_METHODS.includes(method);
    const validHeaders = names === null || names.split(",").every(name => name.trim().toLowerCase() === "range");
    if (matchedOrigin === null || !validMethod || !validHeaders) {
      return new Response(null, { status: 403, headers: withLocalAssetHeaders(undefined, null) });
    }
    const headers = withLocalAssetHeaders(undefined, matchedOrigin);
    headers.set("Access-Control-Allow-Methods", LOCAL_READ_METHODS.join(", "));
    headers.set("Access-Control-Allow-Headers", "Range");
    return new Response(null, { status: 204, headers });
  }
  const nonProject = nonProjectHostSegments(request.url);
  if (nonProject && (nonProject.hostname === "runtime" || nonProject.hostname === "model" || nonProject.hostname === "skill-preview")) {
    try {
      const response = await handleNonProjectHost(request, nonProject.hostname, nonProject.segments, matchedOrigin);
      if (response) return response;
    } catch {
      return new Response("Not found", { status: 404 });
    }
  }
  const url = new URL(request.url);
  const canvasPreview = url.hostname === "asset" && url.search === CANVAS_PREVIEW_QUERY;
  if (canvasPreview) url.search = "";
  const target = parseLocalAssetUrl(url.href);
  const respond = (response: Response): Response => {
    if (target?.projectId && response.status >= 400) {
      appendEvents(target.projectId, [{
        id: `local-response-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        source: 'runtime',
        type: 'preview.local.response',
        payload: {
          method: request.method,
          status: response.status,
          range: Boolean(request.headers.get('range')),
          contentType: response.headers.get('content-type') || '',
        },
      }]);
    }
    return response;
  };
  try {
    const filePath = target?.filePath ?? null;
    if (!filePath) {
      return new Response("Unsupported nomi-local host", { status: 404 });
    }
    if (canvasPreview) {
      const preview = await readMemoryPreview(filePath, contentTypeForFile(filePath), request.signal);
      if (preview.previewState !== "ready") return respond(new Response(null, { status: 404 }));
      const headers = withLocalAssetHeaders({
        "Content-Type": preview.contentType,
        "Content-Length": String(preview.bytes.length),
      }, matchedOrigin);
      return respond(new Response(request.method === "HEAD" ? null : new Uint8Array(preview.bytes), { headers }));
    }
    const stat = await fs.promises.stat(filePath);
    const rangeHeader = request.headers.get("range") || "";
    if (rangeHeader) {
      const range = parseRangeHeader(rangeHeader, stat.size);
      if (!range) return respond(rangeNotSatisfiable(stat.size, matchedOrigin));
      return respond(streamRange(filePath, range, stat.size, request.method, matchedOrigin));
    }
    const headers = withLocalAssetHeaders({
      "Content-Type": contentTypeForFile(filePath),
      "Content-Length": String(stat.size),
    }, matchedOrigin);
    // 这里踩过三条路，**全都抛同一个 ERR_INVALID_STATE**（不可捕获，直接弹主进程崩溃框）。
    // 判据不是「用哪个 API」，而是「**流的关闭权在不在我们手里**」：
    //   ① 包 net.fetch 的响应流 → Electron 关一次、原始 Response 再关一次；
    //   ② `new Response(nodeStream)` → 关闭权交给 undici 的 ReadableStreamFrom，
    //      它在 queueMicrotask 里裸调 close()、cancel() 又不置标记（2026-08-24 用户报的就是这条）；
    //   ③ `Readable.toWeb(nodeStream)` → 换成 Node 自己的适配器，同族竞态 nodejs/node#64529
    //      至今 OPEN、修复 PR 未合（本仓 v0.20.1 的 fileBody() 曾走这条，已在本轮删除）。
    // 三条都得避开：用我们自己拥有、自带关闭闸的流。见 ./fileResponseStream.ts。
    const body = request.method === "HEAD" ? null : createOwnedFileStream(filePath);
    return respond(new Response(body, { status: 200, headers }));
  } catch (error) {
    const message = error instanceof Error ? error.message : "local asset not found";
    return respond(new Response(message, { status: 404 }));
  }
}

export function registerLocalProtocol(): void {
  protocol.handle("nomi-local", handleNomiLocalRequest);
}
