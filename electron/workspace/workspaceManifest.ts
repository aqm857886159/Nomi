import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

import type { MainManifestProblem } from "../shared/workspaceSyncContracts";
import { extensionFromMime, localAssetUrl } from "../assets/assetPaths";
import { parseDataUrl } from "../assets/assetBytes";
import { imageOwner, type PreparedImages, type WorkspaceImageWrite } from "./workspaceEmbeddedImages";
import { readJsonFile, retryOnSharingViolation, retryOnSharingViolationAsync } from "../jsonFile";
import {
  withWorkspaceManifestTransactionSync,
  withWorkspaceManifestStagedTransaction,
  type WorkspaceManifestTransaction,
} from "./workspaceManifestTransaction";
import { WorkspaceManifestLockBusyError, type WorkspaceManifestLockOptions } from "./workspaceManifestLock";
import {
  workspaceAssetsGeneratedDir,
  resolveWorkspaceReadFile,
  workspaceProjectBackupFile,
  workspaceProjectFile,
  workspaceProjectQuarantineFile,
} from "./workspacePaths";
import {
  manifestIdentity,
  isValidMainManifest,
  normalizeWorkspaceProjectRecord,
  workspaceProjectRecordSchema,
  WorkspaceProjectIdentityUnavailableError,
  type ManifestIdentity,
  type WorkspaceProjectRecordV2,
} from "./workspaceTypes";
import { logWarn } from "../logging/logger";
import { protectManifestSidecars } from "./workspaceStoryboardFrames";
import { mayContainBuildArtifactUrl } from "../shared/buildArtifactUrl";
import { collectBuildArtifactUrls, createBuildArtifactRewriter, keepBuildArtifactUrl, rejectNewBuildArtifactUrl } from "./buildArtifactMigration";
import { applyInitializeWorkspace, createAsyncWorkspaceInitializers, workspaceSubdirs, type InitializeWorkspaceInput } from "./workspaceManifestInit";

type TopLevelFieldsOptions = {
  keys: string[];
  stopBeforeKeys?: string[];
};

type ManifestState = {
  raw: Record<string, unknown>;
  record: WorkspaceProjectRecordV2;
};

export type WorkspaceManifestMutationContext = {
  canonicalRootPath: string;
  current: WorkspaceProjectRecordV2 | null;
  currentRaw: Readonly<Record<string, unknown>> | null;
  currentBackup: WorkspaceProjectRecordV2 | null;
  currentBackupRaw: Readonly<Record<string, unknown>> | null;
  backupDamaged: boolean;
  readLegacyDraft: WorkspaceManifestTransaction["readLegacyDraft"];
  replaceBackup: (record: WorkspaceProjectRecordV2 | Record<string, unknown>) => WorkspaceProjectRecordV2;
  replace: (next: WorkspaceProjectRecordV2 | Record<string, unknown>, images?: PreparedImages) => WorkspaceProjectRecordV2;
  manifestContentHash: () => string | null;
};

export type WorkspaceManifestMutationOptions = {
  /** 仅显式迁移已打开的旧清单。一般写入只处理 replace 的新内容，空操作不改原件。 */
  migrateCurrent?: boolean;
  allowDamagedBackup?: boolean;
  localizeEmbeddedMedia?: boolean;
  sync?: Omit<NonNullable<WorkspaceManifestTransaction["sync"]>, "id" | "revision">;
};

function isDataMediaUrl(value: unknown): value is string {
  return typeof value === "string" && /^data:(image|video|audio)\//i.test(value);
}

function toProjectRecordObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** 越界读写的统一判据：workspacePaths 的边界错只有这一条信息。 */
export function isWorkspaceBoundaryError(error: unknown): boolean {
  return error instanceof Error && /inside the selected workspace/i.test(error.message);
}

function uniqueEmbeddedAssetPath(
  rootPath: string,
  fileName: string,
  transaction: WorkspaceManifestTransaction,
): { absolutePath: string; relativePath: string } {
  const assetDir = workspaceAssetsGeneratedDir(rootPath);
  const parsed = path.parse(fileName);
  const base = parsed.name || "embedded";
  const ext = parsed.ext || ".bin";
  let absolutePath = path.join(assetDir, `${base}${ext}`);
  for (let index = 2; transaction.exists(absolutePath); index += 1) {
    absolutePath = path.join(assetDir, `${base}-${index}${ext}`);
  }
  return {
    absolutePath,
    relativePath: path.relative(rootPath, absolutePath).replace(/\\/g, "/"),
  };
}

function localizeEmbeddedDataUrl(
  rootPath: string,
  projectId: string,
  dataUrl: string,
  index: number,
  transaction: WorkspaceManifestTransaction,
): string {
  const parsed = parseDataUrl(dataUrl);
  const ext = extensionFromMime(parsed.contentType, "bin");
  const { absolutePath, relativePath } = uniqueEmbeddedAssetPath(
    rootPath,
    `embedded-${Date.now()}-${index}.${ext}`,
    transaction,
  );
  transaction.writeFile(absolutePath, parsed.bytes, "wx");
  return localAssetUrl(projectId, relativePath);
}

/**
 * 一遍遍历做两件落盘：内嵌 data: 媒体 → 项目文件；构建产物地址（app.asar / dev server 源码树）→ 项目资产
 * （见 buildArtifactMigration.ts）。找不回字节的构建产物地址默认保留记日志（读路径）；写路径传
 * rejectNewBuildArtifactUrl：新带进来的一律拒绝。
 */
function localizeEmbeddedMediaUrls<T>(
  rootPath: string,
  input: T,
  transaction: WorkspaceManifestTransaction,
  onUnrecoverableBuildArtifact?: (url: string) => void,
  images?: PreparedImages,
): { value: T; changed: boolean } {
  const rootRecord = toProjectRecordObject(input);
  const projectId = typeof rootRecord?.id === "string" && rootRecord.id.trim() ? rootRecord.id.trim() : "";
  if (!projectId) return { value: input, changed: false };
  const rewriteBuildArtifacts = createBuildArtifactRewriter({
    rootPath,
    projectId,
    transaction,
    onUnrecoverable: onUnrecoverableBuildArtifact ?? keepBuildArtifactUrl(projectId),
  });

  let changed = false;
  let localizedCount = 0;
  const localizedByDataUrl = new Map<string, string>();

  const staged = new Set<string>();
  const visit = (value: unknown, owner = ""): unknown => {
    if (isDataMediaUrl(value)) {
      const image = images?.get(owner)?.get(value);
      if (image) {
        if (image.bytes && !staged.has(image.relativePath)) {
          transaction.writeFile(path.join(rootPath, image.relativePath), image.bytes, "wx");
          staged.add(image.relativePath);
        }
        changed = true;
        return localAssetUrl(projectId, image.relativePath);
      }
      const cached = localizedByDataUrl.get(value);
      if (cached) {
        changed = true;
        return cached;
      }
      localizedCount += 1;
      const localized = localizeEmbeddedDataUrl(rootPath, projectId, value, localizedCount, transaction);
      localizedByDataUrl.set(value, localized);
      changed = true;
      return localized;
    }
    if (typeof value === "string") {
      const rewritten = rewriteBuildArtifacts(value);
      if (rewritten !== value) changed = true;
      return rewritten;
    }
    if (Array.isArray(value)) {
      let next: unknown[] | null = null;
      for (let index = 0; index < value.length; index += 1) {
        const current = value[index];
        const localized = visit(current, owner);
        if (localized !== current) {
          if (!next) next = [...value];
          next[index] = localized;
        }
      }
      return next ?? value;
    }
    const record = toProjectRecordObject(value);
    if (!record) return value;

    let next: Record<string, unknown> | null = null;
    for (const [key, current] of Object.entries(record)) {
      const localized = visit(current, key === "raw" && images ? imageOwner(record, projectId)?.key ?? "" : owner);
      if (localized !== current) {
        if (!next) next = { ...record };
        next[key] = localized;
      }
    }
    return next ?? value;
  };

  return { value: visit(input) as T, changed };
}

function deepFreezeJson<T>(value: T): T {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  for (const child of Object.values(value as Record<string, unknown>)) {
    deepFreezeJson(child);
  }
  return Object.freeze(value);
}

function sameCompleteIdentity(
  left: Extract<ManifestIdentity, { state: "complete" }>,
  right: Extract<ManifestIdentity, { state: "complete" }>,
): boolean {
  return left.immutableProjectUuid === right.immutableProjectUuid && left.projectGeneration === right.projectGeneration;
}

export type WorkspaceManifestProblem = MainManifestProblem | "backup-damaged" | "backup-differs";
type ManifestPair = { problem: WorkspaceManifestProblem; identity?: never; identityConflict?: true }
  | { problem: null; identity: Exclude<ManifestIdentity, { state: "partial" }> };

/** 升级中断时，备份可能先写入身份。登记与打开必须认同一份，不能把它当成无身份的旧稿。 */
function pairIdentity(main: Record<string, unknown> | null, backup: Record<string, unknown> | null): ManifestPair {
  const primary = manifestIdentity(main);
  const secondary = manifestIdentity(backup);
  if (primary.state === "partial") return { problem: "main-damaged", identityConflict: true };
  if (secondary.state === "partial") return { problem: "backup-damaged", identityConflict: true };
  if ((main && backup && main.id !== backup.id) ||
    (primary.state === "complete" && secondary.state === "complete" && !sameCompleteIdentity(primary, secondary))) {
    return { problem: "backup-differs", identityConflict: true };
  }
  return { problem: null, identity: primary.state === "complete" ? primary : secondary };
}

/** 损坏的备份仍可能带有能辨认的另一份项目身份，打开时也必须挡住。 */
function ignoreDamagedBackup(main: Record<string, unknown>, backup: Record<string, unknown> | null): boolean {
  if (backup && recoveryProjectIdDiffers(backup, String(main.id))) return false;
  const primary = manifestIdentity(main);
  const secondary = manifestIdentity(backup);
  return secondary.state === "none"
    || (secondary.state === "complete" && primary.state === "complete" && sameCompleteIdentity(primary, secondary));
}

function parseSnapshotJson(bytes: Buffer): Record<string, unknown> | null {
  try {
    return toProjectRecordObject(JSON.parse(bytes.toString("utf8")));
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return null;
  }
}

function assertCandidateIdentity(
  candidate: Record<string, unknown>,
  authoritativeIdentity: ManifestIdentity,
  resource: "manifest" | "backup",
): ManifestIdentity {
  const candidateIdentity = manifestIdentity(candidate);
  if (candidateIdentity.state === "partial") {
    throw new WorkspaceProjectIdentityUnavailableError(
      `Workspace project ${resource} identity is only partially present`,
    );
  }
  if (
    authoritativeIdentity.state === "complete" &&
    (candidateIdentity.state !== "complete" || !sameCompleteIdentity(authoritativeIdentity, candidateIdentity))
  ) {
    throw new WorkspaceProjectIdentityUnavailableError(
      `Workspace project ${resource} identity cannot be removed or changed`,
    );
  }
  return candidateIdentity;
}

function identityState(record: WorkspaceProjectRecordV2 | null): ManifestIdentity["state"] {
  return manifestIdentity(record as Record<string, unknown> | null).state;
}

function readStoredState(
  transaction: WorkspaceManifestTransaction,
  filePath: string,
  label: "Workspace manifest" | "Workspace project backup",
  identityLabel: string,
): ManifestState | null {
  const raw = transaction.readJson(filePath);
  if (raw === null) return null;
  const rawRecord = toProjectRecordObject(raw);
  if (!rawRecord) throw new Error(`${label} must be an object`);
  const record = normalizeWorkspaceProjectRecord(rawRecord);
  if (identityState(record) === "partial") throw new WorkspaceProjectIdentityUnavailableError(identityLabel);
  return { raw: rawRecord, record };
}

function localizeManifestState(
  transaction: WorkspaceManifestTransaction,
  state: ManifestState | null,
  options: WorkspaceManifestMutationOptions,
): ManifestState | null {
  if (!state || !options.migrateCurrent) return state;
  const localized = localizeEmbeddedMediaUrls(transaction.canonicalRootPath, state.raw, transaction);
  if (!localized.changed) return state;
  const localizedRaw = toProjectRecordObject(localized.value);
  if (!localizedRaw) throw new Error("Localized workspace manifest must be an object");
  const beforeIdentity = manifestIdentity(state.raw);
  const afterIdentity = manifestIdentity(localizedRaw);
  if (
    beforeIdentity.state !== afterIdentity.state ||
    (beforeIdentity.state === "complete" &&
      afterIdentity.state === "complete" &&
      !sameCompleteIdentity(beforeIdentity, afterIdentity))
  ) {
    throw new WorkspaceProjectIdentityUnavailableError(
      "Embedded-media slimming cannot change workspace project identity",
    );
  }
  const persisted = transaction.replaceJson(transaction.manifestPath, localized.value);
  const persistedRaw = toProjectRecordObject(persisted);
  if (!persistedRaw) throw new Error("Persisted workspace manifest must be an object");
  return { raw: persistedRaw, record: normalizeWorkspaceProjectRecord(persistedRaw) };
}

function mentionsIdentity(record: Record<string, unknown>): boolean {
  return (
    Object.prototype.hasOwnProperty.call(record, "immutableProjectUuid") ||
    Object.prototype.hasOwnProperty.call(record, "projectGeneration")
  );
}

function createMutationContext(
  transaction: WorkspaceManifestTransaction,
  options: WorkspaceManifestMutationOptions,
): WorkspaceManifestMutationContext {
  const rawMainBaseline = readStoredState(
    transaction,
    transaction.manifestPath,
    "Workspace manifest",
    "Workspace project identity is only partially present",
  );
  const backupPath = workspaceProjectBackupFile(transaction.canonicalRootPath);
  let backupDamaged = false;
  const backupBaseline = (() => {
    const main = rawMainBaseline?.raw ?? null;
    if (options.allowDamagedBackup && isValidMainManifest(main)) {
      let backup: unknown;
      try {
        backup = transaction.readJson(backupPath);
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        backupDamaged = true;
        return null;
      }
      const raw = toProjectRecordObject(backup);
      if (isValidMainManifest(raw)) return { raw, record: normalizeWorkspaceProjectRecord(raw) };
      if (!ignoreDamagedBackup(main, raw)) {
        throw new WorkspaceProjectIdentityUnavailableError("Workspace project and damaged backup identities do not match");
      }
      backupDamaged = backup !== null || transaction.originalBackupPresent === true;
      return null;
    }
    return readStoredState(transaction, backupPath, "Workspace project backup", "Workspace project backup identity is only partially present");
  })();
  const pair = pairIdentity(rawMainBaseline?.raw ?? null, backupBaseline?.raw ?? null);
  if (pair.problem) throw new WorkspaceProjectIdentityUnavailableError("Workspace project and backup identities do not match");
  const baselineIdentity = pair.identity;
  const mainBaseline = localizeManifestState(transaction, rawMainBaseline, options);
  const mainRawBaseline = mainBaseline ? deepFreezeJson(mainBaseline.raw) : null;
  const backupRawBaseline = backupBaseline ? deepFreezeJson(backupBaseline.raw) : null;
  const frozenCurrent = mainBaseline ? deepFreezeJson(mainBaseline.record) : null;
  const frozenBackup = backupBaseline ? deepFreezeJson(backupBaseline.record) : null;
  const expectedProjectId = mainBaseline?.record.id ?? backupBaseline?.record.id ?? null;
  let stagedBackupIdentity: ManifestIdentity | null = null;
  let manifestReplaced = false;
  let backupReplaced = false;

  const effectiveIdentity = (): ManifestIdentity =>
    stagedBackupIdentity?.state === "complete" ? stagedBackupIdentity : baselineIdentity;

  const assertProjectId = (record: WorkspaceProjectRecordV2, resource: "manifest" | "backup"): void => {
    if (expectedProjectId && record.id !== expectedProjectId) {
      throw new WorkspaceProjectIdentityUnavailableError(
        `Workspace project ${resource} belongs to a different project`,
      );
    }
  };

  const persistValidated = (
    filePath: string,
    value: unknown,
    resource: "manifest" | "backup",
    identity: ManifestIdentity,
  ): { identity: ManifestIdentity; record: WorkspaceProjectRecordV2 } => {
    const persisted = transaction.replaceJson(filePath, value);
    const persistedRaw = toProjectRecordObject(persisted);
    const label = resource === "backup" ? "Persisted workspace project backup" : "Persisted workspace manifest";
    if (!persistedRaw) throw new Error(`${label} must be an object`);
    const record = normalizeWorkspaceProjectRecord(persistedRaw);
    assertProjectId(record, resource);
    return { identity: assertCandidateIdentity(persistedRaw, identity, resource), record };
  };

  return {
    canonicalRootPath: transaction.canonicalRootPath,
    current: frozenCurrent,
    currentRaw: mainRawBaseline,
    currentBackup: frozenBackup,
    currentBackupRaw: backupRawBaseline,
    backupDamaged,
    readLegacyDraft(filePath, proof, expectedHash) {
      const raw = transaction.readLegacyDraft(filePath, proof, expectedHash);
      // 只给新主备本地化内容，不回写根目录的旧稿。
      return raw === null ? null : localizeEmbeddedMediaUrls(transaction.canonicalRootPath, raw, transaction).value;
    },
    replaceBackup(record) {
      if (backupReplaced) throw new Error("Workspace manifest transaction may replace the backup only once");
      const inputRecord = toProjectRecordObject(record);
      if (!inputRecord) throw new Error("Workspace project backup must be an object");
      assertProjectId(normalizeWorkspaceProjectRecord(inputRecord), "backup");
      const identity = effectiveIdentity();
      assertCandidateIdentity(inputRecord, identity, "backup");
      const initial = !mainRawBaseline && !backupRawBaseline ? protectManifestSidecars(inputRecord) : inputRecord;
      const saved = persistValidated(workspaceProjectBackupFile(transaction.canonicalRootPath), initial, "backup", identity);
      // 打开项目只补备份时不会调用 replace，仍需在真正写盘前核对原目录。
      if (options.sync?.kind === "identity" && frozenCurrent) {
        transaction.sync = { ...options.sync, id: frozenCurrent.id, revision: frozenCurrent.revision };
      }
      stagedBackupIdentity = saved.identity;
      backupReplaced = true;
      return saved.record;
    },
    replace(next, images) {
      if (manifestReplaced) throw new Error("Workspace manifest transaction may replace the manifest only once");
      const nextRaw = toProjectRecordObject(next);
      if (!nextRaw) throw new Error("Workspace manifest must be an object");
      let merged = { ...(mainRawBaseline ?? {}), ...nextRaw };
      const authoritativeIdentity = effectiveIdentity();
      if (
        authoritativeIdentity.state === "complete" &&
        manifestIdentity(merged).state === "none" &&
        !mentionsIdentity(nextRaw)
      ) {
        merged = {
          ...merged,
          immutableProjectUuid: authoritativeIdentity.immutableProjectUuid,
          projectGeneration: authoritativeIdentity.projectGeneration,
        };
      }
      assertProjectId(normalizeWorkspaceProjectRecord(merged), "manifest");
      assertCandidateIdentity(merged, authoritativeIdentity, "manifest");
      const persistedValue =
        options.localizeEmbeddedMedia === false
          ? merged
          : localizeEmbeddedMediaUrls(
              transaction.canonicalRootPath,
              merged,
              transaction,
              rejectNewBuildArtifactUrl(collectBuildArtifactUrls(mainRawBaseline)),
              images,
            ).value;
      // 改身份等原样搬运保留原件。只有提交新内容时才重新生成兼容字段，先合并外层再清除已删的画幅。
      const contentChanged = options.sync?.kind !== "viewports" && "payload" in nextRaw && nextRaw.payload !== mainRawBaseline?.payload && nextRaw.payload !== backupRawBaseline?.payload;
      const value = contentChanged ? protectManifestSidecars(persistedValue, mainRawBaseline, frozenCurrent) : persistedValue;
      const saved = persistValidated(transaction.manifestPath, value, "manifest", authoritativeIdentity);
      if (options.sync) transaction.sync = { ...options.sync, id: saved.record.id, revision: saved.record.revision };
      manifestReplaced = true;
      return saved.record;
    },
    manifestContentHash() {
      return transaction.writtenContentHash(transaction.manifestPath);
    },
  };
}

export function withWorkspaceManifestMutationSync<T>(
  rootPath: string,
  callback: (context: WorkspaceManifestMutationContext) => T extends PromiseLike<unknown> ? never : T,
  lockOptions: WorkspaceManifestLockOptions = {},
  mutationOptions: WorkspaceManifestMutationOptions = {},
): T {
  return withWorkspaceManifestTransactionSync<T>(
    rootPath,
    (transaction) => callback(createMutationContext(transaction, mutationOptions)),
    lockOptions,
  );
}

export function withWorkspaceManifestStagedMutation<T>(
  rootPath: string,
  callback: (context: WorkspaceManifestMutationContext) => T extends PromiseLike<unknown> ? never : T | WorkspaceImageWrite<T>,
  lockOptions: WorkspaceManifestLockOptions = {},
  mutationOptions: WorkspaceManifestMutationOptions = {},
  beforeRead?: (canonicalRoot: string) => Promise<void | { legacyClaim: string }>,
): Promise<T> {
  return withWorkspaceManifestStagedTransaction<T>(
    rootPath,
    (transaction) => callback(createMutationContext(transaction, mutationOptions)),
    lockOptions,
    beforeRead,
  );
}

export function hasWorkspaceManifest(rootPath: string): boolean {
  let canonicalRootPath: string;
  try {
    canonicalRootPath = fs.realpathSync(rootPath);
  } catch {
    return false;
  }
  return fs.existsSync(workspaceProjectFile(canonicalRootPath));
}

export function readProjectJsonTopLevelFields(
  filePath: string,
  options: TopLevelFieldsOptions,
): Record<string, unknown> | null {
  const raw = readJsonFile(filePath);
  const record = toProjectRecordObject(raw);
  if (!record) return null;

  const out: Record<string, unknown> = {};
  for (const key of options.keys) {
    if (Object.prototype.hasOwnProperty.call(record, key)) out[key] = record[key];
  }
  if (options.stopBeforeKeys?.length) {
    for (const stopKey of options.stopBeforeKeys) {
      if (Object.prototype.hasOwnProperty.call(record, stopKey)) break;
    }
  }
  return out;
}

function handleManifestReadError(error: unknown): null {
  if (
    isWorkspaceBoundaryError(error) ||
    error instanceof WorkspaceManifestLockBusyError ||
    error instanceof WorkspaceProjectIdentityUnavailableError
  ) {
    throw error;
  }
  logWarn("workspace", "manifest-read-failed", undefined, error);
  return null;
}

export function readWorkspaceManifest(
  rootPath: string, options: Pick<WorkspaceManifestMutationOptions, "localizeEmbeddedMedia"> = {},
): WorkspaceProjectRecordV2 | null {
  try {
    const migrateCurrent = options.localizeEmbeddedMedia !== false;
    return withWorkspaceManifestMutationSync(rootPath, (context) => context.current, {}, { migrateCurrent });
  } catch (error) {
    return handleManifestReadError(error);
  }
}

export async function readWorkspaceManifestAsync(rootPath: string, media?: {
  settingsRoot: string;
  projectId: string;
  accepts: (hash: string, revision: number) => boolean;
  beforeCommit: () => Promise<void>;
}): Promise<WorkspaceProjectRecordV2 | null> {
  let migrating = false;
  try {
    return await withWorkspaceManifestStagedTransaction<WorkspaceProjectRecordV2 | null>(rootPath, transaction => {
      const original = transaction.originalManifest;
      const { current } = createMutationContext(transaction, {
        migrateCurrent: !media || !!original && media.accepts(original.contentHash, original.revision),
        allowDamagedBackup: !!media,
      });
      if (media && current && transaction.writtenContentHash(transaction.manifestPath)) {
        if (current.id !== media.projectId) throw new WorkspaceProjectIdentityUnavailableError("Media project changed");
        migrating = true;
        transaction.sync = {
          settingsRoot: media.settingsRoot, rootPath, id: current.id, revision: current.revision,
          kind: "media", beforeCommit: media.beforeCommit,
        };
      }
      return current;
    });
  } catch (error) {
    if (migrating) throw error;
    return handleManifestReadError(error);
  }
}

/**
 * Read a stable manifest snapshot without acquiring the write transaction lock.
 *
 * Project-root resolution and task-center polling are read-only hot paths. They
 * used to call `readWorkspaceManifest`, which deliberately acquires the
 * manifest transaction lock because it may localize embedded media. When the
 * GUI and an MCP/Agent process touched the same project at the same time, a
 * harmless poll could therefore block a real review/write and surface
 * "manifest is being changed" to the user. This fast path is only used for a
 * fully valid, already-localized manifest; callers fall back to the transactional
 * reader when migration/slimming or identity repair is required.
 */
/**
 * 身份已经落定时的无锁读：主清单和备份**都**带着完整且一致的身份（同一个 sameCompleteIdentity 判据）。
 * 身份只在两份都缺时生成、生成后永不再改（见 initializeWorkspace 与 ensureWorkspaceProjectIdentity 的加锁路径），
 * 所以这时读到的就是最终答案，不用拿清单写锁。任何不确定（缺备份、半缺、不一致、id 不同、读 / 解析失败）一律 null，
 * 由调用方回到加锁路径按原规则补齐或报错。
 */
export function readSettledWorkspaceIdentity(canonicalRootPath: string): { id: string; immutableProjectUuid: string; projectGeneration: number } | null {
  try {
    const main = toProjectRecordObject(readJsonFile(workspaceProjectFile(canonicalRootPath)));
    const backup = toProjectRecordObject(readJsonFile(workspaceProjectBackupFile(canonicalRootPath)));
    return settledManifestIdentity(main, backup);
  } catch {
    return null;
  }
}

function settledManifestIdentity(main: Record<string, unknown> | null, backup: Record<string, unknown> | null) {
  if (!main || !backup || typeof main.id !== "string" || !main.id || main.id !== backup.id) return null;
  // 结构也要合法（与 readWorkspaceManifestSnapshot 同一份 schema）：身份完整但清单坏了，答案交给加锁路径按原规则处理。
  if (!workspaceProjectRecordSchema.safeParse(main).success || !workspaceProjectRecordSchema.safeParse(backup).success) return null;
  const mainIdentity = manifestIdentity(main);
  const backupIdentity = manifestIdentity(backup);
  if (mainIdentity.state !== "complete" || backupIdentity.state !== "complete" || !sameCompleteIdentity(mainIdentity, backupIdentity)) return null;
  return { id: main.id, immutableProjectUuid: mainIdentity.immutableProjectUuid, projectGeneration: mainIdentity.projectGeneration };
}

/** 缺备份、没升级过都不拦，打开那一步会补。已存在的两份都要能读。 */
export function inspectManifestPair(
  main: Record<string, unknown> | null,
  backup: { raw: Record<string, unknown> | null } | null,
): ManifestPair {
  if (!isValidMainManifest(main)) return { problem: "main-damaged", ...(manifestIdentity(main).state === "partial" ? { identityConflict: true } : {}) };
  if (backup && !isValidMainManifest(backup.raw)) return { problem: "backup-damaged", ...(manifestIdentity(backup.raw).state === "partial" ? { identityConflict: true } : {}) };
  return pairIdentity(main, backup?.raw ?? null);
}

/** 快照读的判定（纯函数，同步读与异步读共用；null = 要走加锁读）。 */
function snapshotFromRawManifest(
  rawRecord: Record<string, unknown> | null,
  backup: { raw: Record<string, unknown> | null } | null,
  purpose: "open" | "library" = "open",
): WorkspaceProjectRecordV2 | null {
  if (!rawRecord) return null;
  const usableBackup = purpose === "open" && backup && isValidMainManifest(rawRecord)
    && !isValidMainManifest(backup.raw) && ignoreDamagedBackup(rawRecord, backup.raw) ? null : backup;
  const pair = inspectManifestPair(rawRecord, usableBackup);
  if (pair.problem) {
    // 身份冲突要置灰。清单损坏则保留登记卡，点开才有机会从备份恢复。
    if (purpose === "library" && pair.identityConflict) throw new WorkspaceProjectIdentityUnavailableError(pair.problem);
    return null;
  }
  // 看卡片不迁移内嵌媒体或旧版图片地址。打开时才交给事务处理。
  if (purpose === "library") return normalizeWorkspaceProjectRecord(rawRecord);
  const rawText = JSON.stringify(rawRecord);
  if (rawText.includes('"data:') || mayContainBuildArtifactUrl(rawText)) return null;
  return normalizeWorkspaceProjectRecord(rawRecord);
}

export function readWorkspaceManifestSnapshot(rootPath: string): WorkspaceProjectRecordV2 | null {
  return createWorkspaceManifestSnapshotReader(rootPath)();
}

/** 没有这个文件是 null；读不出来照常抛，由调用处按「认不出」处理。 */
function readManifestBytes(file: string): Buffer | null {
  try {
    return retryOnSharingViolation(() => fs.readFileSync(file));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** 同一次写入反复确认身份时，路径和文件每次重读，仅主备字节都未变才省去解析与校验。 */
export function createWorkspaceManifestSnapshotReader(rootPath: string) {
  let last: { main: Buffer; backup: Buffer; record: WorkspaceProjectRecordV2 } | undefined;
  return (): WorkspaceProjectRecordV2 | null => {
    try {
      const root = fs.realpathSync(rootPath);
      const main = readManifestBytes(workspaceProjectFile(root));
      const backup = readManifestBytes(workspaceProjectBackupFile(root));
      if (!main) return null;
      if (backup && last?.main.equals(main) && last.backup.equals(backup)) return last.record;
      const record = snapshotFromRawManifest(parseSnapshotJson(main), backup && { raw: parseSnapshotJson(backup) });
      if (record && backup) last = { main, backup, record };
      return record;
    } catch (error) {
      if (error instanceof WorkspaceProjectIdentityUnavailableError) throw error;
      return null;
    }
  };
}

/** 快照读的异步版：走线程池读盘，不占主进程事件循环（项目库一次读几十份清单）；判定与同步版共用。 */
export async function readWorkspaceManifestSnapshotAsync(
  rootPath: string,
  options?: "library" | { requireSettledIdentity: true; expectedHash?: string },
): Promise<WorkspaceProjectRecordV2 | null> {
  try {
    const manifestFile = await resolveWorkspaceReadFile(rootPath, "manifest");
    if (!manifestFile) return null;
    const bytes = await retryOnSharingViolationAsync(() => fsp.readFile(manifestFile));
    const proof = options === "library" ? undefined : options;
    if (proof?.expectedHash && crypto.createHash("sha256").update(bytes).digest("hex") !== proof.expectedHash) return null;
    const rawRecord = toProjectRecordObject(JSON.parse(bytes.toString("utf8")));
    if (!rawRecord) return null;
    const backupFile = await resolveWorkspaceReadFile(rootPath, "backup");
    const backup =
      backupFile === null
        ? null
        : { raw: parseSnapshotJson(await retryOnSharingViolationAsync(() => fsp.readFile(backupFile))) };
    // 恢复位置不能补写项目或猜测备份。对读取到的同一对文件同时判身份与可读快照。
    if (proof?.requireSettledIdentity && !settledManifestIdentity(rawRecord, backup?.raw ?? null)) return null;
    return snapshotFromRawManifest(rawRecord, backup, options === "library" ? "library" : "open");
  } catch (error) {
    if (options === "library") return handleManifestReadError(error);
    if (error instanceof WorkspaceProjectIdentityUnavailableError) throw error;
    return null;
  }
}

export function readWorkspaceManifestSummary(rootPath: string): Omit<WorkspaceProjectRecordV2, "payload"> | null {
  const manifest = readWorkspaceManifest(rootPath, { localizeEmbeddedMedia: false });
  if (!manifest) return null;
  const { payload: _payload, ...summary } = manifest;
  return summary;
}

/** @internal 只给测试用 */
export function writeWorkspaceManifest(rootPath: string, record: WorkspaceProjectRecordV2): WorkspaceProjectRecordV2 {
  return withWorkspaceManifestMutationSync(rootPath, (context) => context.replace(record));
}

// 名称等字段坏了也不能把仍可辨认的另一项目当作本项目的损坏清单。
export function recoveryProjectIdDiffers(raw: unknown, projectId: string): boolean {
  const id = workspaceProjectRecordSchema.shape.id.safeParse(toProjectRecordObject(raw)?.id);
  return id.success && id.data !== projectId;
}

export function recoverWorkspaceManifest(
  rootPath: string,
  projectId: string,
  quarantineTimestamp: number,
): WorkspaceProjectRecordV2 {
  return withWorkspaceManifestTransactionSync(rootPath, (transaction) => {
    const backup = transaction.readJson(workspaceProjectBackupFile(transaction.canonicalRootPath));
    const backupRaw = toProjectRecordObject(backup);
    const backupIdentity = manifestIdentity(backupRaw);
    if (backupIdentity.state === "partial") {
      throw new WorkspaceProjectIdentityUnavailableError("Workspace project backup identity is only partially present");
    }
    const parsedBackup = workspaceProjectRecordSchema.safeParse(backupRaw);
    if (!parsedBackup.success || parsedBackup.data.id !== projectId) {
      throw new Error(`Workspace project backup is unavailable: ${projectId}`);
    }

    let currentRaw: Record<string, unknown> | null = null;
    try {
      currentRaw = toProjectRecordObject(transaction.readJson(transaction.manifestPath));
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      // A syntactically corrupt manifest cannot provide trustworthy structure;
      // recovery therefore relies on the last verified backup below.
    }
    if (recoveryProjectIdDiffers(currentRaw, projectId)) {
      throw new WorkspaceProjectIdentityUnavailableError("Workspace project backup belongs to a different project");
    }
    if (workspaceProjectRecordSchema.safeParse(currentRaw).success) return normalizeWorkspaceProjectRecord(currentRaw);
    const currentIdentity = manifestIdentity(currentRaw);
    if (currentIdentity.state === "partial") {
      throw new WorkspaceProjectIdentityUnavailableError("Workspace project identity is only partially present");
    }

    let recoveredRaw: Record<string, unknown> = {
      ...backupRaw,
      lastKnownRootPath: path.resolve(rootPath),
    };
    if (currentIdentity.state === "complete" && backupIdentity.state === "none") {
      recoveredRaw = {
        ...recoveredRaw,
        immutableProjectUuid: currentIdentity.immutableProjectUuid,
        projectGeneration: currentIdentity.projectGeneration,
      };
    } else if (currentIdentity.state === "complete" && backupIdentity.state === "complete" &&
      !sameCompleteIdentity(currentIdentity, backupIdentity)) {
      throw new WorkspaceProjectIdentityUnavailableError("Workspace project backup identity does not match the current manifest");
    }
    if (fs.existsSync(transaction.manifestPath)) {
      transaction.copyFile(
        transaction.manifestPath,
        workspaceProjectQuarantineFile(transaction.canonicalRootPath, quarantineTimestamp),
      );
    }
    const normalized = normalizeWorkspaceProjectRecord(recoveredRaw);
    if (identityState(normalized) === "partial") {
      throw new WorkspaceProjectIdentityUnavailableError(
        "Recovered workspace project identity is only partially present",
      );
    }
    const localized = localizeEmbeddedMediaUrls(transaction.canonicalRootPath, recoveredRaw, transaction).value;
    const persisted = transaction.replaceJson(transaction.manifestPath, localized);
    return normalizeWorkspaceProjectRecord(persisted);
  });
}

export function ensureWorkspaceFolders(rootPath: string): void {
  const resolvedRootPath = path.resolve(rootPath);
  fs.mkdirSync(resolvedRootPath, { recursive: true });
  for (const dir of workspaceSubdirs(fs.realpathSync(resolvedRootPath))) fs.mkdirSync(dir, { recursive: true });
}

export function initializeWorkspace(
  rootPath: string,
  input: InitializeWorkspaceInput = {},
): WorkspaceProjectRecordV2 {
  ensureWorkspaceFolders(rootPath);
  return withWorkspaceManifestMutationSync(rootPath, (context) =>
    applyInitializeWorkspace(context, rootPath, input, manifestIdentity),
  );
}

export const { initializeWorkspaceAsync, initializeFreshWorkspaceAsync } =
  createAsyncWorkspaceInitializers(withWorkspaceManifestStagedMutation, manifestIdentity);
