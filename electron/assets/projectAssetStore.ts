import { assetIdentityOf, findProjectAssetById } from "./assetReferenceIdentity";
import { contentHashForFile, isContentAddressedUpload, persistUploadBytes, persistUploadFile, storedAssetRecord, type VideoImportOptions } from './uploadContentStore';
import { captureAssetWriteContext, type AssetWriteContext } from './assetWriteContext';
import type { ProjectBinding } from '../shared/projectBinding';
import type { ProjectAgentAttachmentClaim, ProjectAgentAttachmentResolution } from '../shared/workbenchInput'
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { fetchProviderMedia } from "./providerMediaFetch";
import { findSavedLink } from "./projectAssetSavedLinks";
import { nowIso, type JsonRecord } from "../jsonUtils";
import { projectDirById, sanitizeName } from "../projects/repository";
import { ensureDir } from "../runtimePaths";
import { broadcastAssetsUpdated } from "./assetEvents";
import { readAssetSidecarMeta, writeAssetSidecarMeta } from "./assetSidecar";
import { absolutePathFromLocalAssetUrl } from "./localAssetFile";
import { attachStoredAssetPreview, isStoredAssetPreviewPath, type StoredAssetPreview } from "./assetPreview";
import { copyFileWithProgress, type AssetCopyProgress } from "./assetImportProgress";
import { renameSyncWithRetry, retryOnSharingViolationAsync } from "../jsonFile";
import { createUploadStagingDirSync, reapAbandonedUploadStaging, removeScratchAfterUse, removeScratchAfterUseSync } from "./scratchCleanup";
import { collectFilesRecursively, parseDataUrl, readAssetHeader } from "./assetBytes";
import {
  assetBucketFromMeta,
  canonicalAssetFileName,
  assetKindFromContentType,
  extensionFromMime,
  extensionFromUrl,
  localAssetUrl,
  stableAssetId,
} from "./assetPaths";
import { finalizeAssetMeta, type GeneratedRemoteAssetImportPayload, type MoveAssetFileMeta, type NonGeneratedRemoteAssetImportOptions, type NonGeneratedRemoteAssetImportPayload, type RemoteAssetImportOptions, type UntrustedIpcRemoteAssetImportOptions } from "./assetSourceEvidence";
export type { GeneratedRemoteAssetImportPayload, MoveAssetFileMeta, NonGeneratedRemoteAssetImportOptions, NonGeneratedRemoteAssetImportPayload, RemoteAssetImportOptions, UntrustedIpcRemoteAssetImportOptions };
import { mediaKindFromContentType, resolveContentType } from "./mediaTypes";
import { contentTypeFromStoredFile, effectiveContentType, storedAssetFileParts, uniqueAssetPath } from "./storedAssetFile";
import { validateGlbStructure } from "../shared/contracts/model3dValidation";
import { isGeneratedAssetMeta, prepareVerifiedGeneratedAsset, type GeneratedAssetMeta, type UserAssetMeta, type VerifiedStagedAsset } from "./generatedAssetStaging";
import { localizedAssetTypeOf, type LocalizedAssetType } from "./localizedAsset";

type LocalAssetRecord = {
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

function validateStructuredAsset(contentType: string, bytes: Uint8Array): void {
  if (contentType === "model/gltf-binary") validateGlbStructure(bytes);
}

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
): unknown {
  // 唯一 sidecar 写入者之一：落盘的 meta（含来源结论）只由 finalizeAssetMeta 出。
  const meta = finalizeAssetMeta(rawMeta);
  assertNotUnverifiedGenerated(meta);
  const actualContentType = effectiveContentType(fileName, contentType, bytes);
  validateStructuredAsset(actualContentType, bytes);
  const storageFileName = canonicalAssetFileName(fileName, actualContentType);
  if (isContentAddressedUpload(meta)) return persistUploadBytes(projectId, bytes, storageFileName, actualContentType, meta, context, videoImport);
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
  return publishVerifiedGeneratedAsset(staged, { materializationKey });
}

/**
 * 载荷的 kind 不定（远端取回，importRemoteAssetToStore 一处用）：生成产物走两步发布，其余照旧同步写。
 * 只在本模块里用、不导出：kind 是数据、期望类型可空，「生成产物 ⇒ 期望类型非空」在这里只有运行时能查
 * （generatedExpectation）；它的配对在公开入口 importRemoteAsset 的类型（RemoteAssetImportPayload）上。
 * 模块外的字节：生成产物走 writeGeneratedAsset，用户的东西走 writeAsset（2026-11-07 复盘必改 ①）。
 */
async function storeAssetBytes(
  projectId: string,
  bytes: Buffer,
  fileName: string,
  contentType: string,
  rawMeta: JsonRecord,
  expectedKind: LocalizedAssetType | null,
  context?: AssetWriteContext,
): Promise<unknown> {
  return isGeneratedAssetMeta(finalizeAssetMeta(rawMeta))
    ? writeGeneratedAsset(projectId, bytes, fileName, contentType, rawMeta, generatedExpectation(expectedKind), context)
    : writeAsset(projectId, bytes, fileName, contentType, rawMeta, context);
}

/**
 * 生成产物落盘的第二步，**同步**：复验项目身份 → 选路径 → renameSync 原子发布（暂存与正式路径同卷）→ sidecar → 广播。
 * 只收 VerifiedStagedAsset；整段不 await，所以并发发布同一资产不会交错。无论成败，暂存目录都在这里收掉。
 */
function publishVerifiedGeneratedAsset(staged: VerifiedStagedAsset, options: { materializationKey?: string } = {}): unknown {
  try {
    const { context, meta, fileName } = staged;
    const { projectId } = context;
    const actualContentType = effectiveContentType(fileName, staged.contentType, staged.header);
    context.assertCurrent();
    if (options.materializationKey === undefined) {
      const storageFileName = canonicalAssetFileName(fileName, actualContentType);
      const { absolutePath } = uniqueAssetPath(projectId, storageFileName, actualContentType, assetBucketFromMeta(meta), context);
      renameSyncWithRetry(staged.stagedPath, absolutePath);
      writeAssetSidecarMeta(absolutePath, meta);
      broadcastAssetsUpdated(projectId);
      return storedAssetRecord(projectId, absolutePath, sanitizeName(fileName, "asset"), actualContentType, meta, staged.contentHash, context);
    }
    const { stem, ext } = storedAssetFileParts(fileName, actualContentType);
    const keyHash = crypto.createHash("sha256").update(options.materializationKey).digest("hex").slice(0, 24);
    const relativePath = path.posix.join("assets", assetBucketFromMeta(meta), "materialized", `${stem}-${keyHash}${ext}`);
    const absolutePath = path.join(context.root, relativePath);
    ensureDir(path.dirname(absolutePath));
    if (fs.existsSync(absolutePath)) {
      const existingHash = crypto.createHash("sha256").update(fs.readFileSync(absolutePath)).digest("hex");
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

/** Copy an existing native file into the project without materializing it as a main-process Buffer. */
export type CopyAssetFileOptions = {
  /** 拷贝流的字节回调：导入中节点的渐显靠它驱动（没有就走原来的整块 copyFile）。 */
  onCopyProgress?: AssetCopyProgress
  videoImport?: VideoImportOptions
  /** 与拷贝并行派生的那一帧预览；落盘后由 attachStoredAssetPreview 认领，不重派生。 */
  preparedPreview?: StoredAssetPreview | Promise<StoredAssetPreview | undefined>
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
 * copyAssetFile 的实现，按 meta 的 kind 分流。只在本模块里用：kind 来自数据的两处（跨项目复制读 sidecar、
 * nomi-local 引用按载荷）走它，配对要求只能在运行时查（generatedExpectation）；模块外一律走上面成对的签名。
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
  const header = await readAssetHeader(sourcePath);
  const actualContentType = effectiveContentType(fileName, contentType, header);
  if (isGeneratedAssetMeta(meta)) {
    // 生成产物：拷进本项目私有暂存、在暂存件上校验、同步原子发布——校验的就是发布的那一份。
    const staged = await prepareVerifiedGeneratedAsset({ projectId, source: { path: sourcePath, onCopyProgress: options.onCopyProgress }, fileName, contentType, rawMeta: meta, expectedKind: generatedExpectation(expectedKind), context });
    return attachStoredAssetPreview(publishVerifiedGeneratedAsset(staged), await options.preparedPreview);
  }
  if (actualContentType === "model/gltf-binary") validateStructuredAsset(actualContentType, await fs.promises.readFile(sourcePath));
  const storageFileName = canonicalAssetFileName(fileName, actualContentType);
  const stored = isContentAddressedUpload(meta)
    ? await persistUploadFile(projectId, sourcePath, storageFileName, actualContentType, meta, context, options.onCopyProgress, options.videoImport)
    : await copyNativeFileToBucket(context, sourcePath, fileName, storageFileName, actualContentType, meta, options.onCopyProgress);
  // 原生路径拷贝是本地导入 / Finder 粘贴拖入 / MCP import_asset / 跨项目复制的共用门：预览在这里派生一次。
  return attachStoredAssetPreview(stored, await options.preparedPreview);
}

// 拷贝仍然先落暂存、再 link 进桶（AssetWriteContext 那条「写回世代必须还是发起时那个项目」的规矩不动）；
// 本次只把**字节回调**接进来：进度是拷贝过程的副产物，不是另一条写盘路（P1：不开第二条）。
async function copyNativeFileToBucket(context: AssetWriteContext, sourcePath: string, fileName: string, storageFileName: string, contentType: string, meta: JsonRecord, onCopyProgress?: AssetCopyProgress): Promise<unknown> {
  context.assertCurrent();
  const { projectId } = context;
  reapAbandonedUploadStaging(context.root);
  const staging = createUploadStagingDirSync(context.root);
  const snapshot = path.join(staging, 'content');
  try {
    await copyFileWithProgress(sourcePath, snapshot, onCopyProgress);
    const contentHash = await contentHashForFile(snapshot);
    context.assertCurrent();
    const { absolutePath } = uniqueAssetPath(projectId, storageFileName, contentType, assetBucketFromMeta(meta), context);
    await retryOnSharingViolationAsync(() => fs.promises.link(snapshot, absolutePath));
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
export async function copyProjectAsset(input: {
  sourceProjectId: string
  targetProjectId: string
  relativePath: string
}): Promise<unknown> {
  const sourceProjectId = String(input.sourceProjectId || '').trim()
  const targetProjectId = String(input.targetProjectId || '').trim()
  const relativePath = String(input.relativePath || '').replace(/\\/g, '/').trim()
  if (!sourceProjectId || !targetProjectId || !relativePath) throw new Error('sourceProjectId, targetProjectId and relativePath are required')
  const sourceRoot = projectDirById(sourceProjectId)
  if (!sourceRoot) throw new Error('Source project not found')
  if (!projectDirById(targetProjectId)) throw new Error('Target project not found')
  const context = await captureAssetWriteContext(targetProjectId)
  const realRoot = await fs.promises.realpath(sourceRoot)

  // A sidecar's originalRelativePath is just as untrusted as the requested path.
  const resolveSource = async (relative: string) => {
    const name = relative.replace(/\\/g, '/')
    if (path.isAbsolute(name) || name.split('/').includes('..')) throw new Error('asset relativePath is unsafe')
    const resolved = path.resolve(realRoot, name)
    if (!resolved.startsWith(`${realRoot}${path.sep}`)) throw new Error('asset path escapes source project')
    const absolutePath = await fs.promises.realpath(resolved)
    if (!absolutePath.startsWith(`${realRoot}${path.sep}`)) throw new Error('asset path escapes source project')
    if (!(await fs.promises.stat(absolutePath)).isFile()) throw new Error('source asset is not a file')
    return { absolutePath, fileName: path.basename(name), contentType: contentTypeFromStoredFile(absolutePath),
      meta: readAssetSidecarMeta(absolutePath) }
  }
  const copy = (source: Awaited<ReturnType<typeof resolveSource>>) => copyAssetFileByMeta(
    targetProjectId, source.absolutePath, source.fileName, source.contentType, source.meta,
    localizedAssetTypeOf(mediaKindFromContentType(source.contentType)), context,
  )

  const asset = await resolveSource(relativePath)
  const { originalRelativePath } = asset.meta
  if (sourceProjectId !== targetProjectId && typeof originalRelativePath === 'string' && originalRelativePath) {
    const original = await resolveSource(originalRelativePath)
    if (!projectAssetPath(realRoot, original.absolutePath).startsWith('assets/') || !original.contentType.startsWith('video/')
      || original.absolutePath === asset.absolutePath || original.meta.originalRelativePath) {
      throw new Error('Invalid playback original')
    }
    // The destination may already own the original under a different name. Resolve it
    // before comparing playback identities, which include the original's project path.
    const stored = await copy(original) as { data: { relativePath: string } }
    asset.meta.originalRelativePath = stored.data.relativePath
  }
  return copy(asset)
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
  if (actualContentType === "model/gltf-binary") validateStructuredAsset(actualContentType, fs.readFileSync(sourcePath));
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

export type RemoteAssetImportPayload<K extends string = string> = GeneratedRemoteAssetImportPayload | NonGeneratedRemoteAssetImportPayload<K>;
export function importRemoteAsset(payload: GeneratedRemoteAssetImportPayload, options?: RemoteAssetImportOptions): Promise<unknown>;
export function importRemoteAsset(payload: unknown, options: UntrustedIpcRemoteAssetImportOptions): Promise<unknown>;
export function importRemoteAsset<K extends string = string>(payload: NonGeneratedRemoteAssetImportPayload<K>, options: NonGeneratedRemoteAssetImportOptions): Promise<unknown>;
export async function importRemoteAsset(payload: unknown, options: RemoteAssetImportOptions = {}): Promise<unknown> {
  // 画布预览（图片缩略 / 视频 poster）在落盘边界统一派生：三种来源（项目内引用 / data: / http(s)）出同一扇门。
  return attachStoredAssetPreview(await importRemoteAssetToStore(payload, options));
}

async function importRemoteAssetToStore(payload: unknown, options: RemoteAssetImportOptions): Promise<unknown> {
  const raw = payload as JsonRecord;
  const projectId = String(raw.projectId || "").trim();
  const url = String(raw.url || "").trim();
  if (!projectId) throw new Error("projectId is required");
  if (!url) throw new Error("url is required");
  const context = await captureAssetWriteContext(projectId, raw.projectBinding as ProjectBinding | undefined, options.assertCurrent);
  const sourceEvidence = options.sourceEvidence;
  // 生成产物应是哪一类，由调用方说（渲染层 / 主进程都一样）；没说或说不清，生成产物在关口被拒。
  const expectedKind = localizedAssetTypeOf(raw.expectedKind);
  if (url.startsWith("nomi-local://")) {
    // Reuse the canonical original, not a synthetic URL receipt or preview. The same
    // identity must be valid for Agent claims, generation references and history.
    const absolutePath = absolutePathFromLocalAssetUrl(url, projectId);
    context.assertCurrent();
    if (!absolutePath || !fs.existsSync(absolutePath) || isStoredAssetPreviewPath(absolutePath)) throw new Error("project_agent_attachment_invalid");
    const relativePath = path.relative(context.root, absolutePath).replace(/\\/g, "/");
    const existing = findProjectAssetById(stableAssetId(projectId, relativePath), cursor => listProjectAssets({ projectId, limit: 500, cursor }));
    if (existing) {
      const identity = assetIdentityOf(existing);
      if (!identity) throw new Error("project_agent_attachment_invalid");
      return { ...existing, data: { ...existing.data, ...identity } };
    }
    // Workspace media may live outside assets/. Admit it through the existing
    // original-byte store before returning an attachable identity.
    return copyAssetFileByMeta(projectId, absolutePath, path.basename(absolutePath),
      contentTypeFromStoredFile(absolutePath), { kind: raw.kind || "upload" }, expectedKind, context);
  }
  if (url.startsWith("data:")) {
    const parsed = parseDataUrl(url);
    const ext = extensionFromMime(parsed.contentType, "bin");
    return storeAssetBytes(
      projectId,
      parsed.bytes,
      String(raw.fileName || `asset-${Date.now()}.${ext}`),
      options.certificationEvidence?.contentType || parsed.contentType,
      { kind: raw.kind || "generated", originalUrl: null, ...(sourceEvidence ? { sourceEvidence } : {}), ...(options.certificationEvidence ? { certificationEvidence: options.certificationEvidence } : {}) },
      expectedKind,
      context,
    );
  }
  if (!/^https?:\/\//i.test(url)) throw new Error("Only http(s), data, and nomi-local assets are supported");
  const saved = raw.linkOf === "existing-reference" && await findSavedLink(projectId, url, expectedKind, context);
  if (saved) return saved;
  const fetched = await fetchProviderMedia(url, {
    ...(options.providerNetwork ? { providerNetwork: options.providerNetwork } : {}),
  });
  const bytes = fetched.bytes;
  const hintedContentType = fetched.contentType || "application/octet-stream";
  const rawFileName = String(raw.fileName || path.basename(new URL(url).pathname) || "").trim();
  const contentType = options.certificationEvidence?.contentType || (hintedContentType.toLowerCase().split(";")[0] === "application/octet-stream"
    ? resolveContentType(rawFileName || url, bytes)
    : hintedContentType);
  const ext = extensionFromMime(contentType, extensionFromUrl(url));
  const fileName = rawFileName || `asset-${Date.now()}.${ext}`;
  return storeAssetBytes(projectId, bytes, fileName.includes(".") ? fileName : `${fileName}.${ext}`, contentType, {
    kind: raw.kind || "generated",
    originalUrl: url,
    ownerNodeId: raw.ownerNodeId || null,
    ...(sourceEvidence ? { sourceEvidence } : {}),
    ...(options.certificationEvidence ? { certificationEvidence: options.certificationEvidence } : {}),
  }, expectedKind, context);
}

/** 项目素材目录里算得上素材的文件。画布预览是源文件的派生物：留在源旁边便于本地解析，但不进素材库列表。 */
function projectAssetFiles(projectDir: string): string[] {
  return collectFilesRecursively(path.join(projectDir, "assets"))
    .filter((absolutePath) => !absolutePath.endsWith(".meta") && !isStoredAssetPreviewPath(absolutePath));
}

const projectAssetPath = (projectDir: string, absolutePath: string) => path.relative(projectDir, absolutePath).replace(/\\/g, "/");

/** 磁盘上的一个素材文件 → 素材库里的一行。读不到就抛，由调用方决定跳过还是说明。 */
function projectAssetRecord(projectId: string, projectDir: string, absolutePath: string): LocalAssetRecord {
  const stat = fs.statSync(absolutePath);
  const relativePath = projectAssetPath(projectDir, absolutePath);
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

/**
 * 一份项目素材的**可引用身份**（内容哈希 + 版本）。全仓只此一处算它。
 *
 * 版本恒 1 是内容寻址的推论，不是占位：素材按 `sha256/<hash>/` 落盘，改内容就是另一份素材、另一个
 * `assetId`（`core.ts` 导入那条路同样写死 1）。
 */

/**
 * assetId → 可引用身份。**模型只知道 assetId**（`look_at_media` 返回的就是它），内容哈希与版本
 * 归项目素材库管；生成计划的参考素材由宿主在这里补齐，而不是要求模型发明它拿不到的字段
 * （2026-09-18 根因，与「多镜不再要求模型发明 candidate」同一条纪律）。
 * 素材不属于本项目、或文件已经不在盘上 → `undefined`，由调用方给出人话拒绝。
 */
export function resolveProjectAssetReferenceIdentity(
  projectId: string,
  assetId: string,
): Readonly<{ contentHash: string; version: 1; kind?: "image" | "video" | "audio"; width?: number; height?: number }> | undefined {
  const wanted = assetId.trim();
  if (!wanted) return undefined;
  const asset = findProjectAssetById(wanted, cursor => listProjectAssets({ projectId, limit: 500, cursor }));
  if (!asset || asset.projectId !== projectId) return undefined;
  const identity = assetIdentityOf(asset);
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

/**
 * 附件 claim → 项目素材。逐个给结果，**从不为其中一个抛**：以前发过的消息每次请求都要重新解一遍，
 * 一个文件被挪走就让整串抛，等于让那条对话再也说不了话。要不要因此停下，归「这次要发的」那道门。
 */
export function resolveProjectAgentAttachmentClaims(
  projectId: string,
  claims: readonly ProjectAgentAttachmentClaim[],
): readonly ProjectAgentAttachmentResolution[] {
  if (!claims.length) return [];
  const index = projectAssetPathsById(projectId);
  return claims.map(({ assetId, version }): ProjectAgentAttachmentResolution => {
    if (!index) return { assetId, version, missing: "unread" };
    const absolutePath = index.paths.get(assetId);
    // 只有「索引读通了、里面没有它」才叫没了；素材按内容落盘，版本恒 1，别的版本同样不存在。
    if (!absolutePath || version !== 1) return { assetId, version, missing: "gone" };
    try {
      const asset = projectAssetRecord(projectId, index.projectDir, absolutePath);
      const identity = assetIdentityOf(asset);
      if (!identity) return { assetId, version, missing: "unread" };
      const contentType = String(asset.data.contentType);
      return Object.freeze({
        assetId,
        contentHash: identity.contentHash,
        version: identity.version,
        display: Object.freeze({
          url: localAssetUrl(projectId, projectAssetPath(index.projectDir, absolutePath)),
          fileName: path.basename(absolutePath),
          contentType,
          sizeBytes: Number(asset.data.size),
          kind: contentType.startsWith("image/") ? "image" as const : "file" as const,
        }),
      });
    } catch {
      return { assetId, version, missing: "unread" };
    }
  });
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
