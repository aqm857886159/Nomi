import { assetIdentityOf, findProjectAssetById } from "./assetReferenceIdentity";
import { contentHashForFile, isContentAddressedUpload, persistPlaybackCopy, persistUploadBytes, persistUploadFile, storedAssetRecord, type VideoImportOptions, type WritePairedOriginal } from './uploadContentStore';
import { captureAssetWriteContext, type AssetWriteContext } from './assetWriteContext';
import type { ProjectAgentAttachmentClaim, ProjectAgentAttachmentResolution } from '../shared/workbenchInput'
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { nowIso, type JsonRecord } from "../jsonUtils";
import { projectDirById, sanitizeName } from "../projects/repository";
import { ensureDir } from "../runtimePaths";
import { broadcastAssetsUpdated } from "./assetEvents";
import { readAssetSidecarMeta, writeAssetSidecarMeta } from "./assetSidecar";
import { attachPublishedImportPreview, attachStoredAssetPreview, isStoredAssetPreviewPath, type StoredAssetPreview } from "./assetPreview";
import { copyFileWithProgress, type AssetCopyProgress } from "./assetImportProgress";
import { isAtomicTempFilePath, renameSyncWithRetry } from "../jsonFile";
import { publishStagedFile } from "./publishStagedFile";
import { createUploadStagingDirSync, reapAbandonedUploadStaging, removeScratchAfterUse, removeScratchAfterUseSync } from "./scratchCleanup";
import { collectFilesRecursively, readAssetHeader, withAssetSource } from "./assetBytes";
import {
  assetBucketFromMeta,
  canonicalAssetFileName,
  assetKindFromContentType,
  localAssetUrl,
  stableAssetId,
} from "./assetPaths";
import { finalizeAssetMeta, type MoveAssetFileMeta } from "./assetSourceEvidence";
export type { MoveAssetFileMeta };
import { mediaKindFromContentType } from "./mediaTypes";
import { effectiveContentType, resolveProjectAssetSources, storedAssetFileParts, storedAssetListRecord, uniqueAssetPath, type ProjectAssetCopy, type LocalAssetRecord } from "./storedAssetFile";
import { validateGlbStructure } from "../shared/contracts/model3dValidation";
import { isGeneratedAssetMeta, prepareVerifiedGeneratedAsset, type GeneratedAssetMeta, type UserAssetMeta, type VerifiedStagedAsset } from "./generatedAssetStaging";
import { localizedAssetTypeOf, type LocalizedAssetType } from "./localizedAsset";

/**
 * 同步写入边界不写生成产物：生成产物要先异步校验（generatedAssetStaging.prepareVerifiedGeneratedAsset），
 * 再由 publishVerifiedGeneratedAsset 同步原子发布。绕过这两步直接写，拒写（fail closed）。
 */
function assertNotUnverifiedGenerated(meta: JsonRecord): void {
  if (isGeneratedAssetMeta(meta)) throw new Error("generated_output_requires_verified_publish");
}


export function writeAsset(
  projectId: string,
  bytes: Buffer,
  fileName: string,
  contentType: string,
  rawMeta: JsonRecord,
  context?: AssetWriteContext,
  videoImport?: VideoImportOptions,
  emptyPng = false,
): unknown {
  // 唯一 sidecar 写入者之一：落盘的 meta（含来源结论）只由 finalizeAssetMeta 出。
  const meta = finalizeAssetMeta(rawMeta);
  assertNotUnverifiedGenerated(meta);
  const actualContentType = effectiveContentType(fileName, contentType, bytes);
  if (actualContentType === "model/gltf-binary") validateGlbStructure(bytes);
  const storageFileName = canonicalAssetFileName(fileName, actualContentType);
  if (isContentAddressedUpload(meta)) return persistUploadBytes(projectId, bytes, storageFileName, actualContentType, meta, context, videoImport, emptyPng);
  context?.assertCurrent();
  const { absolutePath } = uniqueAssetPath(projectId, storageFileName, actualContentType, assetBucketFromMeta(meta), context);
  fs.writeFileSync(absolutePath, bytes);
  writeAssetSidecarMeta(absolutePath, meta);
  broadcastAssetsUpdated(projectId);
  const contentHash = crypto.createHash("sha256").update(bytes).digest("hex");
  return storedAssetRecord(projectId, absolutePath, sanitizeName(fileName, "asset"), actualContentType, meta, contentHash, context);
}

/**
 * 生成产物进项目只有这一道关口（generatedAssetStaging 暂存 → 字节 / 解码校验 → 发布），它下面三扇写入口都要说清
 * 「这份产物应该是哪一类」（expectedKind，必填）：任务结果传任务期望，本机生产者传自己产的那一类。
 * 字节不是那一类就不发布、不登记（V-1213：付了视频的钱，落进来一张参考图）。
 */
function generatedExpectation(expectedKind: LocalizedAssetType | null): LocalizedAssetType {
  if (!expectedKind) throw new Error("generated_output_expected_kind_required");
  return expectedKind;
}

/** 生成产物的字节入口：异步准备（暂存 + 校验）→ 同步原子发布。 */
export async function writeGeneratedAsset(
  projectId: string,
  bytes: Uint8Array,
  fileName: string,
  contentType: string,
  rawMeta: JsonRecord,
  expectedKind: LocalizedAssetType,
  context?: AssetWriteContext,
): Promise<unknown> {
  const staged = await prepareVerifiedGeneratedAsset({ projectId, source: { bytes }, fileName, contentType, rawMeta, expectedKind, ...(context ? { context } : {}) });
  return publishVerifiedGeneratedAsset(staged);
}

/**
 * Persist a generated output at a path derived from its materialization key.
 * A retry after a crash returns the same asset instead of creating `-2` copies.
 */
export async function writeGeneratedDeterministicAsset(
  projectId: string,
  bytes: Uint8Array,
  fileName: string,
  contentType: string,
  rawMeta: JsonRecord,
  expectedKind: LocalizedAssetType,
  materializationKey: string,
): Promise<unknown> {
  const staged = await prepareVerifiedGeneratedAsset({ projectId, source: { bytes }, fileName, contentType, rawMeta, expectedKind });
  return publishVerifiedDeterministicAsset(staged, materializationKey);
}

/**
 * 生成产物落盘的第二步，**同步**：复验项目身份 → 选路径 → renameSync 原子发布（暂存与正式路径同卷）→ sidecar → 广播。
 * 只收 VerifiedStagedAsset；整段不 await，所以并发发布同一资产不会交错。
 */
function publishVerifiedGeneratedAsset(staged: VerifiedStagedAsset): ReturnType<typeof storedAssetRecord> {
  try {
    const { context, meta, fileName } = staged;
    const { projectId } = context;
    const actualContentType = effectiveContentType(fileName, staged.contentType, staged.header);
    context.assertCurrent();
    const storageFileName = canonicalAssetFileName(fileName, actualContentType);
    const { absolutePath } = uniqueAssetPath(projectId, storageFileName, actualContentType, assetBucketFromMeta(meta), context);
    renameSyncWithRetry(staged.stagedPath, absolutePath);
    writeAssetSidecarMeta(absolutePath, meta);
    broadcastAssetsUpdated(projectId);
    return storedAssetRecord(projectId, absolutePath, sanitizeName(fileName, "asset"), actualContentType, meta, staged.contentHash, context);
  } finally {
    removeScratchAfterUseSync(staged.stagingDir);
  }
}

/** 幂等键发布：盘上已存在同名产物时流式比对哈希（不把大文件整份读进内存），同字节直接复用并补齐 sidecar。 */
async function publishVerifiedDeterministicAsset(staged: VerifiedStagedAsset, materializationKey: string): Promise<ReturnType<typeof storedAssetRecord>> {
  try {
    const { context, meta, fileName } = staged;
    const { projectId } = context;
    const actualContentType = effectiveContentType(fileName, staged.contentType, staged.header);
    context.assertCurrent();
    const { stem, ext } = storedAssetFileParts(fileName, actualContentType);
    const keyHash = crypto.createHash("sha256").update(materializationKey).digest("hex").slice(0, 24);
    const relativePath = path.posix.join("assets", assetBucketFromMeta(meta), "materialized", `${stem}-${keyHash}${ext}`);
    const absolutePath = path.join(context.root, relativePath);
    ensureDir(path.dirname(absolutePath));
    if (fs.existsSync(absolutePath)) {
      const existingHash = await contentHashForFile(absolutePath, context.signal);
      context.assertCurrent();
      if (existingHash !== staged.contentHash) throw new Error("Deterministic materialization key maps to different bytes");
    } else {
      renameSyncWithRetry(staged.stagedPath, absolutePath);
    }
    // A prior attempt may have written pixels before its sidecar failed. Repair it
    // before reporting success; retain any metadata edited on the existing asset.
    fs.writeFileSync(`${absolutePath}.meta`, JSON.stringify({ ...meta, ...readAssetSidecarMeta(absolutePath) }));
    broadcastAssetsUpdated(projectId);
    const t = nowIso();
    return {
      id: stableAssetId(projectId, relativePath),
      name: sanitizeName(fileName, "asset"),
      userId: "local",
      projectId,
      createdAt: t,
      updatedAt: t,
      data: {
        ...meta,
        url: localAssetUrl(projectId, relativePath),
        relativePath,
        absolutePath,
        contentType: actualContentType,
        size: staged.size,
        contentHash: staged.contentHash,
      },
    };
  } finally {
    removeScratchAfterUseSync(staged.stagingDir);
  }
}

/** 成对复制里的生成原片：由外层 commitUpload 统一落盘、回滚、广播和清暂存。 */
async function publishPairedGeneratedOriginal(
  staged: VerifiedStagedAsset,
  writePairedOriginal: WritePairedOriginal,
): Promise<ReturnType<typeof storedAssetRecord>> {
  const { context, meta, fileName } = staged;
  const { projectId } = context;
  const actualContentType = effectiveContentType(fileName, staged.contentType, staged.header);
  context.assertCurrent();
  const storageFileName = canonicalAssetFileName(fileName, actualContentType);
  const { absolutePath } = uniqueAssetPath(projectId, storageFileName, actualContentType, assetBucketFromMeta(meta), context);
  await writePairedOriginal(absolutePath, staged);
  return storedAssetRecord(projectId, absolutePath, sanitizeName(fileName, "asset"), actualContentType, meta, staged.contentHash, context);
}

/** Copy an existing native file into the project without materializing it as a main-process Buffer. */
export type CopyAssetFileOptions = {
  /** 拷贝流的字节回调：导入中节点的渐显靠它驱动（没有就走原来的整块 copyFile）。 */
  onCopyProgress?: AssetCopyProgress
  videoImport?: VideoImportOptions
  /** 复用从私有暂存件派生的预览，入库后认领同一帧。 */
  preparedPreview?: StoredAssetPreview | Promise<StoredAssetPreview | undefined>
  emptyPng?: Promise<boolean>
};

/**
 * 本机文件进项目（不把整份读进主进程内存）。meta 与期望类型**成对**写，二选一：
 *   · 生成产物：kind 写死 "generated"，期望类型必须是它该是的那一类（落盘关口按字节核）；
 *   · 用户的东西：kind 写明（字面量，或 checkedUserAssetKind 核过的），期望类型给 null。
 * 「生成产物 + null」「生成产物 + 可能为 null」「随手一个 JsonRecord / string 当 kind」都编译不过（2026-11-07 复盘必改 ①：
 * 以前签名是 JsonRecord + `LocalizedAssetType | null`，主进程里写得出生成产物不带期望类型，付费执行器要花完钱才在关口抛）。
 */
export function copyAssetFile(
  projectId: string, sourcePath: string, fileName: string, contentType: string,
  rawMeta: GeneratedAssetMeta, expectedKind: LocalizedAssetType,
  captured?: AssetWriteContext, options?: CopyAssetFileOptions,
): Promise<unknown>;
export function copyAssetFile<K extends string>(
  projectId: string, sourcePath: string, fileName: string, contentType: string,
  rawMeta: UserAssetMeta<K>, expectedKind: null,
  captured?: AssetWriteContext, options?: CopyAssetFileOptions,
): Promise<unknown>;
export function copyAssetFile(
  projectId: string, sourcePath: string, fileName: string, contentType: string,
  rawMeta: JsonRecord, expectedKind: LocalizedAssetType | null,
  captured?: AssetWriteContext, options: CopyAssetFileOptions = {},
): Promise<unknown> {
  return copyAssetFileByMeta(projectId, sourcePath, fileName, contentType, rawMeta, expectedKind, captured, options);
}

/**
 * copyAssetFile 的实现，按 meta 的 kind 分流。只在本模块里用：跨项目复制读 sidecar 时 kind 来自数据，
 * 配对要求只能在运行时查（generatedExpectation）；模块外一律走上面成对的签名。
 */
async function copyAssetFileByMeta(
  projectId: string,
  sourcePath: string,
  fileName: string,
  contentType: string,
  rawMeta: JsonRecord,
  /** 生成产物给它该是的那一类，其余给 null；生成产物给 null 在落盘关口被拒。 */
  expectedKind: LocalizedAssetType | null,
  captured?: AssetWriteContext,
  options: CopyAssetFileOptions = {},
): Promise<unknown> {
  const context = captured ?? await captureAssetWriteContext(projectId);
  context.assertCurrent();
  const meta = finalizeAssetMeta(rawMeta);
  // 文件头无条件读：声明对不对要靠字节验，只在 octet-stream 时读等于「只在声明已经认输时才查证」。
  const { nativeSource, signal } = context;
  const header = nativeSource?.header ?? await readAssetHeader(sourcePath, signal);
  const actualContentType = effectiveContentType(fileName, contentType, header);
  if (isGeneratedAssetMeta(meta)) {
    // 生成产物：拷进本项目私有暂存、在暂存件上校验、同步原子发布——校验的就是发布的那一份。
    const staged = await prepareVerifiedGeneratedAsset({ projectId, source: { path: sourcePath, onCopyProgress: options.onCopyProgress }, fileName, contentType, rawMeta: meta, expectedKind: generatedExpectation(expectedKind), context });
    return attachStoredAssetPreview(publishVerifiedGeneratedAsset(staged), await options.preparedPreview, { signal });
  }
  if (actualContentType === "model/gltf-binary") {
    const bytes = await withAssetSource(sourcePath, signal, nativeSource?.stat, file => file.readFile({ signal }));
    validateGlbStructure(bytes);
  }
  const storageFileName = canonicalAssetFileName(fileName, actualContentType);
  const stored = isContentAddressedUpload(meta)
    ? await persistUploadFile(projectId, sourcePath, storageFileName, actualContentType, meta, context, options.onCopyProgress, options.videoImport, options.emptyPng)
    : await copyNativeFileToBucket(context, sourcePath, fileName, storageFileName, actualContentType, meta, options.onCopyProgress);
  // 原生路径拷贝是本地导入 / Finder 粘贴拖入 / MCP import_asset / 跨项目复制的共用门：预览在这里派生一次。
  return attachPublishedImportPreview(stored, await options.preparedPreview, { signal, localImport: Boolean(nativeSource) });
}

// 拷贝先落同卷暂存，再通过共用 publishStagedFile（wx 占名 + 改名）独占进桶，不依赖硬链接。
async function copyNativeFileToBucket(context: AssetWriteContext, sourcePath: string, fileName: string, storageFileName: string, contentType: string, meta: JsonRecord, onCopyProgress?: AssetCopyProgress): Promise<unknown> {
  context.assertCurrent();
  const { projectId, signal, nativeSource } = context;
  reapAbandonedUploadStaging(context.root);
  const staging = createUploadStagingDirSync(context.root);
  const snapshot = path.join(staging, 'content');
  try {
    await copyFileWithProgress(sourcePath, snapshot, onCopyProgress, signal, undefined, nativeSource?.stat);
    const contentHash = await contentHashForFile(snapshot, signal);
    context.assertCurrent();
    const { absolutePath } = uniqueAssetPath(projectId, storageFileName, contentType, assetBucketFromMeta(meta), context);
    await publishStagedFile(snapshot, absolutePath, {
      beforePublish: () => {
        signal?.throwIfAborted();
        context.assertCurrent();
      },
    });
    writeAssetSidecarMeta(absolutePath, meta);
    broadcastAssetsUpdated(projectId);
    return storedAssetRecord(projectId, absolutePath, sanitizeName(fileName, "asset"), contentType, meta, contentHash, context);
  } finally { await removeScratchAfterUse(staging); }
}

/**
 * Copy an already stored project asset by project id + relative path.
 *
 * This is deliberately narrower than copy-files: renderer code never submits
 * an arbitrary native path. The source project directory and realpath are
 * checked in main before the existing media validation/copy boundary runs.
 */
export async function copyProjectAsset(input: ProjectAssetCopy): Promise<unknown> {
  const { context, asset, original } = await resolveProjectAssetSources(input)
  if (!original) return copyAssetFileByMeta(
    context.projectId, asset.absolutePath, asset.fileName, asset.contentType, asset.meta,
    localizedAssetTypeOf(mediaKindFromContentType(asset.contentType)), context,
  )
  // A repaired generated video still goes through verified staging and publication.
  const staged = isGeneratedAssetMeta(original.meta) ? await prepareVerifiedGeneratedAsset({
    projectId: context.projectId, source: { path: original.absolutePath }, fileName: original.fileName,
    contentType: original.contentType, rawMeta: original.meta, expectedKind: "video", context,
  }) : undefined
  try {
    const { source, receipt } = await persistPlaybackCopy(context, staged ? {
      hash: staged.contentHash, publish: writePairedOriginal => publishPairedGeneratedOriginal(staged, writePairedOriginal),
    } : original, asset)
    await attachStoredAssetPreview(source)
    return attachStoredAssetPreview(receipt)
  } finally {
    if (staged) await removeScratchAfterUse(staged.stagingDir)
  }
}

export function moveAssetFile<K extends string = string>(
  projectId: string,
  sourcePath: string,
  fileName: string,
  contentType: string,
  rawMeta: MoveAssetFileMeta<K>,
): unknown {
  // 唯一 sidecar 写入者之二：与 writeAsset 同一道收口（捕获族隐私 + 来源清洗）。
  const meta = finalizeAssetMeta(rawMeta);
  assertNotUnverifiedGenerated(meta);
  // 同 copyAssetFile：无条件读文件头，否则撒谎的声明永远没人查证。
  const header = (() => {
    const handle = fs.openSync(sourcePath, "r");
    try {
      const bytes = Buffer.alloc(4096);
      const bytesRead = fs.readSync(handle, bytes, 0, bytes.length, 0);
      return bytes.subarray(0, bytesRead);
    } finally {
      fs.closeSync(handle);
    }
  })();
  const actualContentType = effectiveContentType(fileName, contentType, header);
  if (actualContentType === "model/gltf-binary") validateGlbStructure(fs.readFileSync(sourcePath));
  const storageFileName = canonicalAssetFileName(fileName, actualContentType);
  const { absolutePath, relativePath } = uniqueAssetPath(projectId, storageFileName, actualContentType, assetBucketFromMeta(meta));
  try {
    // 刚下载 / 刚生成的文件常被杀毒实时扫描短暂开着：改名先按共享冲突退避重试。
    renameSyncWithRetry(sourcePath, absolutePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
    fs.copyFileSync(sourcePath, absolutePath);
    // 已经拷进项目：删源文件只是收尾，删不掉不能把这次落盘报成失败。
    removeScratchAfterUseSync(sourcePath);
  }
  const stat = fs.statSync(absolutePath);
  writeAssetSidecarMeta(absolutePath, meta);
  broadcastAssetsUpdated(projectId);
  const url = localAssetUrl(projectId, relativePath);
  const t = nowIso();
  return {
    id: stableAssetId(projectId, relativePath),
    name: sanitizeName(fileName, "asset"),
    userId: "local",
    projectId,
    createdAt: t,
    updatedAt: t,
    data: {
      ...meta,
      url,
      relativePath,
      absolutePath,
      contentType: actualContentType,
      size: stat.size,
    },
  };
}

/** 项目素材目录里算得上素材的文件。画布预览是源文件的派生物：留在源旁边便于本地解析，但不进素材库列表。 */
function projectAssetFiles(projectDir: string): string[] {
  return collectFilesRecursively(path.join(projectDir, "assets"))
    .filter((absolutePath) => !absolutePath.endsWith(".meta") && !isStoredAssetPreviewPath(absolutePath) && !isAtomicTempFilePath(absolutePath));
}

const projectAssetPath = (projectDir: string, absolutePath: string) => path.relative(projectDir, absolutePath).replace(/\\/g, "/");

/** 磁盘上的一个素材文件 → 素材库里的一行。读不到就抛，由调用方决定跳过还是说明。 */
function projectAssetRecord(projectId: string, projectDir: string, absolutePath: string): LocalAssetRecord {
  const stat = fs.statSync(absolutePath);
  const relativePath = projectAssetPath(projectDir, absolutePath);
  return storedAssetListRecord(projectId, relativePath, absolutePath, stat);
}

export function listProjectAssets(payload: unknown): { items: LocalAssetRecord[]; cursor: string | null } {
  const raw = payload as JsonRecord | undefined;
  const projectId = String(raw?.projectId || "").trim();
  if (!projectId) throw new Error("projectId is required");
  const projectDir = projectDirById(projectId);
  if (!projectDir) return { items: [], cursor: null };
  const requestedLimit = typeof raw?.limit === "number" && Number.isFinite(raw.limit) ? Math.floor(raw.limit) : 200;
  const limit = Math.max(1, Math.min(500, requestedLimit));
  const offset = Math.max(0, Number.parseInt(String(raw?.cursor || "0"), 10) || 0);
  const kindFilter = typeof raw?.kind === "string" && raw.kind.trim() ? raw.kind.trim() : "";
  const records = projectAssetFiles(projectDir)
    .flatMap((absolutePath): LocalAssetRecord[] => {
      try {
        const record = projectAssetRecord(projectId, projectDir, absolutePath);
        return kindFilter && record.data.kind !== kindFilter ? [] : [record];
      } catch {
        return [];
      }
    })
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const items = records.slice(offset, offset + limit);
  const nextOffset = offset + items.length;
  return {
    items,
    cursor: nextOffset < records.length ? String(nextOffset) : null,
  };
}

type ProjectReferenceOriginal = Readonly<{ id: string; url: string }>;

/** The project's original-file index also recognizes unambiguous saved provider aliases. */
export function readProjectReferenceOriginals(projectId: string): Readonly<{
  byId: ReadonlyMap<string, ProjectReferenceOriginal>;
  byAddress: ReadonlyMap<string, ProjectReferenceOriginal | null>;
}> {
  const byId = new Map<string, ProjectReferenceOriginal>();
  const byAddress = new Map<string, ProjectReferenceOriginal | null>();
  const index = projectId ? projectAssetPathsById(projectId) : null;
  if (!index) return { byId, byAddress };
  const remember = (address: unknown, asset: ProjectReferenceOriginal) => {
    if (typeof address !== "string" || !address.trim()) return;
    const key = address.trim();
    const prior = byAddress.get(key);
    byAddress.set(key, prior === undefined || prior?.id === asset.id ? asset : null);
  };
  for (const [id, file] of index.paths) {
    if (projectAssetPath(index.projectDir, file).split("/").includes(".preview")) continue;
    try {
      const { data } = projectAssetRecord(projectId, index.projectDir, file);
      if (typeof data.url !== "string" || typeof data.size !== "number" || data.size <= 0) continue;
      const asset = { id, url: data.url };
      byId.set(id, asset);
      remember(data.url, asset);
      remember(data.originalUrl, asset);
    } catch {
      // One missing file cannot prevent looking up the remaining originals.
    }
  }
  return { byId, byAddress };
}

/**
 * 一份项目素材的**可引用身份**（内容哈希 + 版本）。全仓只此一处算它。
 *
 * 版本恒 1 是内容寻址的推论，不是占位：素材按 `sha256/<hash>/` 落盘，改内容就是另一份素材、另一个
 * `assetId`（`core.ts` 导入那条路同样写死 1）。
 */

/**
 * assetId → 可引用身份。**模型只知道 assetId**（`search_media` 返回的就是它），内容哈希与版本
 * 归项目素材库管；生成计划的参考素材由宿主在这里补齐，而不是要求模型发明它拿不到的字段
 * （2026-09-18 根因，与「多镜不再要求模型发明 candidate」同一条纪律）。
 * 素材不属于本项目、或文件已经不在盘上 → `undefined`，由调用方给出人话拒绝。
 */
export async function resolveProjectAssetReferenceIdentity(
  projectId: string,
  assetId: string,
): Promise<Readonly<{ contentHash: string; version: 1; kind?: "image" | "video" | "audio"; width?: number; height?: number }> | undefined> {
  const wanted = assetId.trim();
  if (!wanted) return undefined;
  const asset = findProjectAssetById(wanted, cursor => listProjectAssets({ projectId, limit: 500, cursor }));
  if (!asset || asset.projectId !== projectId) return undefined;
  const identity = await assetIdentityOf(asset);
  if (!identity) return undefined;
  // 参考的种类归素材本身（媒体类型），不归调用方——传输层按它选图片 / 视频通道。
  const contentType = asset.data.contentType;
  const mediaKind = typeof contentType === "string" ? assetKindFromContentType(contentType) : undefined;
  const { width, height } = asset.data;
  if (mediaKind === "image" && typeof width === "number" && typeof height === "number") {
    return { ...identity, kind: mediaKind, width, height };
  }
  return mediaKind === "image" || mediaKind === "video" || mediaKind === "audio" ? { ...identity, kind: mediaKind } : identity;
}

function attachmentDisplayOf(projectId: string, projectDir: string, absolutePath: string, asset: LocalAssetRecord) {
  const contentType = String(asset.data.contentType);
  return Object.freeze({
    url: localAssetUrl(projectId, projectAssetPath(projectDir, absolutePath)),
    fileName: path.basename(absolutePath),
    contentType,
    sizeBytes: Number(asset.data.size),
    kind: contentType.startsWith("image/") ? "image" as const : "file" as const,
  });
}

/** 仅读附件展示签（文件名 / 类型 / 大小 / 地址），不读文件字节算哈希，供历史消息渲染同步使用。 */
export function resolveProjectAgentAttachmentDisplay(
  projectId: string,
  claims: readonly ProjectAgentAttachmentClaim[],
): readonly Readonly<{ assetId: string; version: number; display?: ReturnType<typeof attachmentDisplayOf>; missing?: "gone" | "unread" }>[] {
  if (!claims.length) return [];
  const index = projectAssetPathsById(projectId);
  return claims.map(({ assetId, version }) => {
    if (!index) return { assetId, version, missing: "unread" as const };
    const absolutePath = index.paths.get(assetId);
    if (!absolutePath || version !== 1) return { assetId, version, missing: "gone" as const };
    try {
      const asset = projectAssetRecord(projectId, index.projectDir, absolutePath);
      return Object.freeze({ assetId, version, display: attachmentDisplayOf(projectId, index.projectDir, absolutePath, asset) });
    } catch {
      return { assetId, version, missing: "unread" as const };
    }
  });
}

/**
 * 附件 claim → 项目素材。逐个给结果，**从不为其中一个抛**：以前发过的消息每次请求都要重新解一遍，
 * 一个文件被挪走就让整串抛，等于让那条对话再也说不了话。要不要因此停下，归「这次要发的」那道门。
 */
export async function resolveProjectAgentAttachmentClaims(
  projectId: string,
  claims: readonly ProjectAgentAttachmentClaim[],
): Promise<readonly ProjectAgentAttachmentResolution[]> {
  if (!claims.length) return [];
  const index = projectAssetPathsById(projectId);
  return Promise.all(claims.map(async ({ assetId, version }): Promise<ProjectAgentAttachmentResolution> => {
    if (!index) return { assetId, version, missing: "unread" };
    const absolutePath = index.paths.get(assetId);
    // 只有「索引读通了、里面没有它」才叫没了；素材按内容落盘，版本恒 1，别的版本同样不存在。
    if (!absolutePath || version !== 1) return { assetId, version, missing: "gone" };
    try {
      const asset = projectAssetRecord(projectId, index.projectDir, absolutePath);
      const identity = await assetIdentityOf(asset);
      if (!identity) return { assetId, version, missing: "unread" };
      return Object.freeze({
        assetId,
        contentHash: identity.contentHash,
        version: identity.version,
        display: attachmentDisplayOf(projectId, index.projectDir, absolutePath, asset),
      });
    } catch {
      return { assetId, version, missing: "unread" };
    }
  }));
}

/** 素材 id → 文件路径。项目目录找不到、目录读不动 → `null`（不知道），不是空表（没有）。 */
function projectAssetPathsById(projectId: string): { projectDir: string; paths: ReadonlyMap<string, string> } | null {
  try {
    const projectDir = projectDirById(projectId);
    if (!projectDir) return null;
    return { projectDir, paths: new Map(projectAssetFiles(projectDir).map((absolutePath) =>
      [stableAssetId(projectId, projectAssetPath(projectDir, absolutePath)), absolutePath])) };
  } catch {
    return null;
  }
}
