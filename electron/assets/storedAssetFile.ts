// 落盘文件的类型与位置：一份字节进项目时「它是什么类型、叫什么名、放在哪」的唯一裁法。
// 写入口（projectAssetStore 的 writeAsset / copyAssetFile / moveAssetFile / 生成产物发布）与列表、
// 本地导入都只问这里，不各写各的。这里不写文件内容、不写 sidecar、不广播（uniqueAssetPath 只建当天的目录），
// 2026-11-07 从 projectAssetStore 按职责拆出（文件体积冻结线，配音落盘修复那一轮）。
import fs from "node:fs";
import path from "node:path";
import type { JsonRecord } from "../jsonUtils";
import { projectDirById, sanitizeName, SANITIZED_NAME_MAX_LENGTH } from "../projects/repository";
import { ensureDir } from "../runtimePaths";
import { isPathInsideCaseSensitive } from "../workspace/workspaceLocationPolicy";
import { readAssetHeader } from "./assetBytes";
import { assetKindFromContentType, canonicalAssetFileName, contentTypeFromPath, extensionFromMime, extensionFromUrl, localAssetUrl, stableAssetId, type AssetBucket } from "./assetPaths";
import { readAssetSidecarMeta } from "./assetSidecar";
import { captureAssetWriteContext, type AssetWriteContext } from "./assetWriteContext";
import { contentTypeFromMagicBytes, resolveContentType } from "./mediaTypes";

export type LocalAssetRecord = {
  id: string;
  name: string;
  userId: "local";
  projectId: string;
  createdAt: string;
  updatedAt: string;
  data: {
    url: string;
    relativePath: string;
    absolutePath: string;
    contentType: string;
    size: number;
    kind: string;
  } & JsonRecord;
};

// 远端下载的命名和类型只解析一次，供落盘前的准入检查和落盘使用。
export function downloadedAssetFile(url: string, suggestedName: unknown, bytes: Buffer, declared?: string, certifiedType?: string) {
  const hintedContentType = declared || "application/octet-stream";
  const rawFileName = String(suggestedName || path.basename(new URL(url).pathname) || "").trim();
  const contentType = certifiedType || (hintedContentType.toLowerCase().split(";")[0] === "application/octet-stream"
    ? resolveContentType(rawFileName || url, bytes)
    : hintedContentType);
  const ext = extensionFromMime(contentType, extensionFromUrl(url));
  const fileName = rawFileName || `asset-${Date.now()}.${ext}`;
  return { contentType, fileName: fileName.includes(".") ? fileName : `${fileName}.${ext}` };
}

/** 已落盘文件的内容类型：先按扩展名，认不出再嗅文件头。列表与补封面共用这一份判定。 */
export function contentTypeFromStoredFile(absolutePath: string): string {
  const extensionType = contentTypeFromPath(absolutePath);
  if (extensionType !== "application/octet-stream") return extensionType;
  try {
    const handle = fs.openSync(absolutePath, "r");
    const header = Buffer.alloc(4096);
    const bytesRead = fs.readSync(handle, header, 0, header.length, 0);
    fs.closeSync(handle);
    return resolveContentType(absolutePath, header.subarray(0, bytesRead));
  } catch {
    return extensionType;
  }
}

// 列表和助手引用共用同一行数据。文件状态由调用方取得，避免重复读取。
export function storedAssetListRecord(projectId: string, relativePath: string, absolutePath: string, stat: fs.Stats): LocalAssetRecord {
  const contentType = contentTypeFromStoredFile(absolutePath);
  const sidecarMeta = readAssetSidecarMeta(absolutePath);
  const mediaKind = assetKindFromContentType(contentType);
  const sidecarKind = typeof sidecarMeta.kind === "string" && sidecarMeta.kind.trim() ? sidecarMeta.kind.trim() : "";
  return {
    id: stableAssetId(projectId, relativePath),
    name: path.basename(absolutePath),
    userId: "local",
    projectId,
    createdAt: new Date(stat.birthtimeMs || stat.mtimeMs).toISOString(),
    updatedAt: new Date(stat.mtimeMs).toISOString(),
    data: {
      ...sidecarMeta,
      url: localAssetUrl(projectId, relativePath),
      relativePath,
      absolutePath,
      contentType,
      size: stat.size,
      kind: sidecarKind || mediaKind,
      mediaType:
        typeof sidecarMeta.mediaType === "string" && sidecarMeta.mediaType
          ? sidecarMeta.mediaType
          : mediaKind === "image" || mediaKind === "video" || mediaKind === "audio"
            ? mediaKind
            : undefined,
    },
  };
}

export type ProjectAssetSource = { absolutePath: string; fileName: string; contentType: string; meta: JsonRecord };
export type ProjectAssetCopy = { sourceProjectId: string; targetProjectId: string; relativePath: string };

/** The requested path and a playback sidecar's originalRelativePath are equally untrusted. */
export async function resolveProjectAssetSources(input: ProjectAssetCopy) {
  const sourceProjectId = String(input.sourceProjectId || "").trim();
  const targetProjectId = String(input.targetProjectId || "").trim();
  const relativePath = String(input.relativePath || "").trim();
  if (!sourceProjectId || !targetProjectId || !relativePath) throw new Error("sourceProjectId, targetProjectId and relativePath are required");
  const sourceRoot = projectDirById(sourceProjectId);
  if (!sourceRoot) throw new Error("Source project not found");
  if (!projectDirById(targetProjectId)) throw new Error("Target project not found");
  const context = await captureAssetWriteContext(targetProjectId);
  const realRoot = await fs.promises.realpath(sourceRoot);
  async function resolveSource(relative: string) {
    const name = relative.replace(/\\/g, "/");
    if (path.isAbsolute(name) || name.split("/").includes("..")) throw new Error("asset relativePath is unsafe");
    const resolved = path.resolve(realRoot, name);
    if (resolved === realRoot || !isPathInsideCaseSensitive(realRoot, resolved)) throw new Error("asset path escapes source project");
    const absolutePath = await fs.promises.realpath(resolved);
    if (absolutePath === realRoot || !isPathInsideCaseSensitive(realRoot, absolutePath)) throw new Error("asset path escapes source project");
    if (!(await fs.promises.stat(absolutePath)).isFile()) throw new Error("source asset is not a file");
    const meta = readAssetSidecarMeta(absolutePath);
    // 导入归属只在原项目有效。原片与播放副本跨项目时都不能替目标卡证明已导入。
    if (sourceProjectId !== targetProjectId) {
      delete meta.ownerNodeId;
      delete meta.importAttemptId;
    }
    return { absolutePath, fileName: path.basename(name), meta };
  }

  const asset = await resolveSource(relativePath);
  const { originalRelativePath } = asset.meta;
  if (sourceProjectId === targetProjectId || typeof originalRelativePath !== "string" || !originalRelativePath) {
    return { context, asset: { ...asset, contentType: contentTypeFromStoredFile(asset.absolutePath) } };
  }
  // ensurePlayableAsset also repairs workspace files outside assets/. Check the video itself.
  const original = await resolveSource(originalRelativePath);
  if (original.absolutePath === asset.absolutePath || original.meta.originalRelativePath) throw new Error("Invalid playback original");
  async function video(source: typeof asset): Promise<ProjectAssetSource> {
    const contentType = resolveContentType(source.absolutePath, await readAssetHeader(source.absolutePath));
    if (!contentType.startsWith("video/")) throw new Error("Invalid playback original");
    return { ...source, contentType, fileName: canonicalAssetFileName(source.fileName, contentType) };
  }
  return { context, asset: await video(asset), original: await video(original) };
}

/**
 * 落盘素材的**唯一** contentType 判定。字节是事实，声明只是线索。
 *
 * 为什么要越过声明看字节（2026-08-26 火山方舟 Seedream 改图走查）：产物 URL / 厂商 header /
 * b64_json 的 `data:image/png;base64,` 前缀都可能与真实字节不符，而 contentType 一路决定
 * canonicalAssetFileName 给的扩展名 —— 于是 JPEG 字节落成 `.png`，下游按扩展名判类型的消费者
 * （workspace tree / protocol / 导出 / 拖拽）全被带偏。
 *
 * **只在同族内以字节覆盖声明**：`.m4a`(audio/mp4) 与 mp4 视频共用 ISO-BMFF 魔数，跨族覆盖会把
 * 音频误判成视频（比原 bug 更糟）。同族覆盖只纠正 png↔jpeg / mp4↔webm / mp3↔flac 这类
 * 「族对了、子类型错了」的谎，不动 kind。
 */
export function effectiveContentType(fileName: string, declared: string, bytes?: Uint8Array): string {
  const normalized = String(declared || "").toLowerCase().split(";")[0].trim();
  if (normalized.startsWith("model/") && normalized !== "model/gltf-binary") {
    throw new Error("Unsupported 3D asset content type");
  }
  // 声明本身没信息量（空 / octet-stream）：交给 resolveContentType（先文件头、再扩展名）。
  if (!normalized || normalized === "application/octet-stream") return resolveContentType(fileName, bytes);
  const sniffed = bytes ? contentTypeFromMagicBytes(bytes) : null;
  if (sniffed && sniffed !== normalized && sniffed.split("/")[0] === normalized.split("/")[0]) return sniffed;
  return normalized;
}

/**
 * 落盘文件名的**唯一**裁法：扩展名取自字节嗅出的内容类型（canonicalAssetFileName），**只截主干**；后缀不是
 * 合法扩展名（`.[a-z0-9]{1,8}`）就整段算主干、另补 `.bin`。以前整段交给 sanitizeName 截到 90 字——供应商 URL 的
 * 长 basename 连扩展名一起被截掉落成 `.bin`，出了 App（下载、双击、MCP 预览、再上传）就认不出（2026-09-26）。
 */
export function storedAssetFileParts(fileName: string, contentType: string): { stem: string; ext: string } {
  const parsed = path.parse(canonicalAssetFileName(fileName, contentType));
  const ext = /^\.[a-z0-9]{1,8}$/i.test(parsed.ext) ? parsed.ext : ".bin";
  const rawStem = ext === parsed.ext ? parsed.name : parsed.base;
  const limit = SANITIZED_NAME_MAX_LENGTH - ext.length;
  const stem = sanitizeName(rawStem, "asset").slice(0, limit).trim().replace(/\p{Surrogate}$/u, "");
  // UTF-8 盘上也只用相同长度 UTF-16 的字节预算，给同目录的 .meta 和预览暂存名留空间。
  const { read } = new TextEncoder().encodeInto(stem, new Uint8Array(limit * 2));
  return { stem: stem.slice(0, read).trim() || "asset", ext };
}

export function uniqueAssetPath(
  projectId: string,
  fileName: string,
  contentType: string,
  bucket: AssetBucket = "generated",
  context?: AssetWriteContext,
): { absolutePath: string; relativePath: string } {
  const projectDir = context?.root ?? projectDirById(projectId);
  if (!projectDir) throw new Error("Project not found");
  const today = new Date().toISOString().slice(0, 10);
  const assetDir = path.join(projectDir, "assets", bucket, today);
  ensureDir(assetDir);
  const { stem: base, ext } = storedAssetFileParts(fileName, contentType);
  let absolutePath = path.join(assetDir, `${base}${ext}`);
  for (let index = 2; fs.existsSync(absolutePath); index += 1) {
    absolutePath = path.join(assetDir, `${base}-${index}${ext}`);
  }
  return {
    absolutePath,
    relativePath: path.relative(projectDir, absolutePath).replace(/\\/g, "/"),
  };
}
