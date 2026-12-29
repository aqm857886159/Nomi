// 资产路径 / MIME 纯 helper —— 从 runtime.ts 拆出（见
// docs/plan/2026-06-04-runtime-split-execution.md 第 3 步）。
// 全部为无副作用纯函数（只做字符串 / path / hash 运算，不碰 fs）。
import crypto from "node:crypto";
import path from "node:path";
import type { JsonRecord } from "../jsonUtils";
import { contentTypeFromExtension, extensionFromContentType } from "./mediaTypes";

export function extensionFromMime(contentType: string, fallback = "bin"): string {
  return extensionFromContentType(contentType) ?? fallback;
}

/**
 * Give a persisted asset a truthful extension. The content type (itself resolved
 * from the bytes at the storage boundary) is the identity; a filename is only a
 * hint —厂商起的名字/URL 扩展名会撒谎。Keeping this at the storage boundary
 * prevents later MIME-only consumers (workspace tree, protocol, drag/drop) from
 * silently treating a video as an image.
 *
 * 保留原扩展名的判据是「它指向同一个 contentType」，不是「它非空」——
 * 于是 `.jpeg` 不会被改写成 `.jpg`（同义），而 `.png` 装着 JPEG 字节会被改成 `.jpg`
 * （2026-08-26：生成产物一律落成 .png，因为此前只有缺扩展名/`.bin` 才修）。
 */
export function canonicalAssetFileName(fileName: string, contentType: string): string {
  const raw = String(fileName || "").trim() || "asset";
  const normalized = String(contentType || "").split(";")[0]?.trim().toLowerCase() ?? "";
  const canonicalExt = extensionFromContentType(normalized);
  if (!canonicalExt) return raw;
  const currentExt = path.extname(raw).replace(/^\./, "").toLowerCase();
  if (currentExt && currentExt !== "bin" && contentTypeFromExtension(currentExt) === normalized) return raw;
  const parsed = path.parse(raw);
  return `${parsed.name || "asset"}.${canonicalExt}`;
}

export function extensionFromUrl(url: string): string {
  try {
    const ext = path.extname(new URL(url).pathname).replace(/^\./, "").toLowerCase();
    return ext.slice(0, 8) || "bin";
  } catch {
    return "bin";
  }
}

export function localAssetUrl(projectId: string, relativePath: string): string {
  return `nomi-local://asset/${encodeURIComponent(projectId)}/${relativePath.split("/").map(encodeURIComponent).join("/")}`;
}

/** nomi-local 地址里写着的：哪个项目、项目里的哪个文件；不是本机素材的地址就是 null。 */
export function readLocalAssetAddress(url: unknown): { projectId: string; relativePath: string } | null {
  const [, projectId, relativePath] = (typeof url === "string" && /^nomi-local:\/\/asset\/([^/]+)\/([^?#]+)/.exec(url)) || [];
  if (!projectId || !relativePath) return null;
  try {
    return { projectId: decodeURIComponent(projectId), relativePath: relativePath.split("/").map(decodeURIComponent).join("/") };
  } catch {
    return null;
  }
}

export function contentTypeFromPath(filePath: string): string {
  return contentTypeFromExtension(path.extname(filePath)) ?? "application/octet-stream";
}

export function assetKindFromContentType(contentType: string): string {
  if (contentType.startsWith("image/")) return "image";
  if (contentType.startsWith("video/")) return "video";
  if (contentType.startsWith("audio/")) return "audio";
  if (contentType.startsWith("model/")) return "model3d";
  if (
    contentType === "application/json" ||
    contentType.startsWith("text/") ||
    contentType.includes("pdf") ||
    contentType.includes("officedocument")
  ) {
    return "document";
  }
  return "file";
}

export function stableAssetId(projectId: string, relativePath: string): string {
  const digest = crypto.createHash("sha1").update(`${projectId}:${relativePath}`).digest("hex").slice(0, 20);
  return `asset-${digest}`;
}

// 浏览器捕捞/上传的 kind 族（单一真相源：workspaceFileIndex 等消费方从这里 import，别再抄本地副本）。
const BROWSER_CAPTURE_ASSET_KINDS: ReadonlySet<string> = new Set(["browser-capture", "browser-upload"]);

export function isBrowserCaptureAssetKind(kind: unknown): boolean {
  return BROWSER_CAPTURE_ASSET_KINDS.has(String(kind || "").toLowerCase());
}

// 落盘桶 = 素材来源的**结构事实**（2026-09-08）：来源不靠额外字段一路投影，靠它自己的目录
// 说话——`assets/<bucket>/` 目录遍历天然带着它，界面按路径前缀就能筛，不需要新拉一条 sidecar
// 投影管线（R28：防线/事实建在最早能拦住的那层）。
export type AssetBucket = "generated" | "imported" | "reference";

export function assetBucketFromMeta(meta: JsonRecord): AssetBucket {
  const kind = String(meta.kind || "").toLowerCase();
  // 「找参考」从外部平台拿回来的素材单独一桶：它既不是用户自己的上传，也不是我们生成的产物，
  // 而且授权状态另算（usageStatus=reference_only / rights_unknown）。
  if (kind === "reference") return "reference";
  // 网页捕捞和浏览器上传都属于外来素材，与上传/导入同桶，不冒充生成产物。
  return kind === "upload" || kind === "imported" || kind === "local" || isBrowserCaptureAssetKind(kind)
    ? "imported"
    : "generated";
}
