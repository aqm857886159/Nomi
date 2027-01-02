// 远端 / URI 素材进项目（nomi-local:// 引用、data: 载荷、http(s):// 下载）：
// 统一由 importRemoteAsset 收口，落盘复用 projectAssetStore（writeAsset / writeGeneratedAsset / copyAssetFile）
// 并统一派生画布预览（attachStoredAssetPreview）。
import fs from "node:fs";
import path from "node:path";

import type { JsonRecord } from "../jsonUtils";
import type { ProjectBinding } from "../shared/projectBinding";
import { hardenedFetchDiagnostics } from "../hardenedFetch";
import { isWebPageContentType } from "../shared/contracts/mediaImportPolicy";
import { parseDataUrl } from "./assetBytes";
import { assertAdmitted, assertAgentFile, captureAgentAdmission, MediaImportRejectedError } from "./assetImportAdmission";
import { AssetImportError } from "../shared/contracts/assetImportResult";
import { surfacePortFailure } from "../shared/surfacePortBinding";
import { extensionFromMime, stableAssetId } from "./assetPaths";
import { attachStoredAssetPreview, isStoredAssetPreviewPath } from "./assetPreview";
import { assetIdentityOf, findProjectAssetById } from "./assetReferenceIdentity";
import type {
  GeneratedRemoteAssetImportPayload,
  NonGeneratedRemoteAssetImportOptions,
  NonGeneratedRemoteAssetImportPayload,
  RemoteAssetImportOptions,
  UntrustedIpcRemoteAssetImportOptions,
} from "./assetSourceEvidence";
import { captureAssetWriteContext, type AssetWriteContext } from "./assetWriteContext";
import { checkedUserAssetKind, isGeneratedAssetMeta } from "./generatedAssetStaging";
import { absolutePathFromLocalAssetUrl } from "./localAssetFile";
import { localizedAssetTypeOf, type LocalizedAssetType } from "./localizedAsset";
import { findSavedLink } from "./projectAssetSavedLinks";
import { copyAssetFile, listProjectAssets, writeAsset, writeGeneratedAsset } from "./projectAssetStore";
import { fetchProviderMedia } from "./providerMediaFetch";
import { contentTypeFromStoredFile, downloadedAssetFile } from "./storedAssetFile";

export type {
  GeneratedRemoteAssetImportPayload,
  NonGeneratedRemoteAssetImportOptions,
  NonGeneratedRemoteAssetImportPayload,
  RemoteAssetImportOptions,
  UntrustedIpcRemoteAssetImportOptions,
};

function generatedExpectation(expectedKind: LocalizedAssetType | null): LocalizedAssetType {
  if (!expectedKind) throw new Error("generated_output_expected_kind_required");
  return expectedKind;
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
  if (isGeneratedAssetMeta(rawMeta)) {
    return writeGeneratedAsset(projectId, bytes, fileName, contentType, rawMeta, generatedExpectation(expectedKind), context);
  }
  try {
    return await writeAsset(projectId, bytes, fileName, contentType, rawMeta, context);
  } catch (cause) {
    const { code } = surfacePortFailure(cause);
    if (code !== "capability_execution_failed" || cause instanceof MediaImportRejectedError || cause instanceof AssetImportError) throw cause;
    throw new AssetImportError({ code, reason: "media-write-failed" }, { cause });
  }
}

/** @internal 只给测试用 */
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
  const assistant = raw.surface === "agent-composer";
  const context = await captureAssetWriteContext(projectId, raw.projectBinding as ProjectBinding | undefined, options.assertCurrent,
    undefined, assistant ? captureAgentAdmission(projectId) : undefined);
  const sourceEvidence = options.sourceEvidence;
  // 生成产物应是哪一类，由调用方说（渲染层 / 主进程都一样）；没说或说不清，生成产物在关口被拒。
  const expectedKind = localizedAssetTypeOf(raw.expectedKind);
  if (url.startsWith("nomi-local://")) {
    // Reuse the canonical original, not a synthetic URL receipt or preview. The same
    // identity must be valid for Agent claims, generation references and history.
    const absolutePath = absolutePathFromLocalAssetUrl(url, projectId);
    context.assertCurrent();
    const exists = absolutePath ? await fs.promises.access(absolutePath).then(() => true, () => false) : false;
    if (!absolutePath || !exists || isStoredAssetPreviewPath(absolutePath)) throw new Error("project_agent_attachment_invalid");
    const relativePath = path.relative(context.root, absolutePath).replace(/\\/g, "/");
    const existing = findProjectAssetById(stableAssetId(projectId, relativePath), cursor => listProjectAssets({ projectId, limit: 500, cursor }));
    const fileName = path.basename(absolutePath);
    const contentType = existing?.data.contentType ?? contentTypeFromStoredFile(absolutePath);
    // 索引只是快照。引用前查实际文件，先于内容哈希、复制、登记和广播。
    if (assistant) {
      await assertAgentFile(existing ? null : projectId, absolutePath, contentType);
      context.assertCurrent();
    }
    if (existing) {
      const identity = await assetIdentityOf(existing);
      if (!identity) throw new Error("project_agent_attachment_invalid");
      return { ...existing, data: { ...existing.data, ...identity } };
    }
    // Workspace media may live outside assets/. Admit it through the existing
    // original-byte store before returning an attachable identity.
    const kind = raw.kind || "upload";
    if (isGeneratedAssetMeta({ kind })) {
      return copyAssetFile(projectId, absolutePath, fileName, contentType, { kind: "generated" }, generatedExpectation(expectedKind), context);
    }
    return copyAssetFile(projectId, absolutePath, fileName, contentType, { kind: checkedUserAssetKind(kind, "upload", "generated_output_expected_kind_required") }, null, context);
  }
  if (url.startsWith("data:")) {
    const parsed = parseDataUrl(url);
    const ext = extensionFromMime(parsed.contentType, "bin");
    const fileName = String(raw.fileName || `asset-${Date.now()}.${ext}`);
    const contentType = options.certificationEvidence?.contentType || parsed.contentType;
    context.checkUpload?.(fileName, contentType, parsed.bytes.length, parsed.bytes);
    return storeAssetBytes(
      projectId,
      parsed.bytes,
      fileName,
      contentType,
      { kind: raw.kind || "generated", originalUrl: null, ...(sourceEvidence ? { sourceEvidence } : {}), ...(options.certificationEvidence ? { certificationEvidence: options.certificationEvidence } : {}) },
      expectedKind,
      context,
    );
  }
  if (!/^https?:\/\//i.test(url)) throw new Error("Only http(s), data, and nomi-local assets are supported");
  const saved = raw.linkOf === "existing-reference" && await findSavedLink(projectId, url, expectedKind, context);
  if (saved) {
    if (assistant) assertAdmitted(null, saved.name, saved.data.contentType, saved.data.size, "agent-composer");
    return saved;
  }
  const fetched = await fetchProviderMedia(url, {
    ...(options.providerNetwork ? { providerNetwork: options.providerNetwork } : {}),
    ...(assistant ? { agentAttachmentName: String(raw.fileName || "") } : {}),
  }).catch((error: unknown) => {
    const response = hardenedFetchDiagnostics(error);
    // A rejected HTML response on the user import path is a page, not an expired generation link.
    if (raw.kind === 'upload' && !assistant && response?.status != null &&
        response.status >= 200 && response.status < 300 && isWebPageContentType(response.contentType)) {
      throw new AssetImportError({ code: 'capability_execution_failed', reason: 'unsupported-kind' });
    }
    throw error;
  });
  const bytes = fetched.bytes;
  const { fileName, contentType } = downloadedAssetFile(url, raw.fileName, bytes, fetched.contentType, options.certificationEvidence?.contentType);
  context.checkUpload?.(fileName, contentType, bytes.length, bytes);
  return storeAssetBytes(projectId, bytes, fileName, contentType, {
    kind: raw.kind || "generated",
    originalUrl: url,
    ownerNodeId: raw.ownerNodeId || null,
    ...(sourceEvidence ? { sourceEvidence } : {}),
    ...(options.certificationEvidence ? { certificationEvidence: options.certificationEvidence } : {}),
  }, expectedKind, context);
}
