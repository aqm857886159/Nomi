import pLimit from "p-limit";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { WorkspaceImageWrite, createImageChecks, prepareEmbeddedImages, type ImageChecks } from "./workspaceEmbeddedImages";
import { assetIdentityOf } from "../assets/assetReferenceIdentity";
import { publishStagedFile, StagedPublishChangedError, type StagedPublishPhase, type PublishStagedFileOptions } from "../assets/publishStagedFile";
import { createLegacyManifestPublication, legacyReservationStamp, type LegacyDraftProof } from "./legacyManifestPublication";
import { sameFileIdentity } from "../fileIdentity";
import { readJsonFile, readJsonFileAsync, writeJsonBytesAtomic, writeJsonBytesAtomicAsync } from "../jsonFile";
import { type WorkspacePublicationKind, writeWorkspaceSyncBaselineAsync } from "./workspaceSyncBaseline";
import { assertInsideWorkspace, legacyJsonFingerprint, workspaceProjectBackupFile, workspaceProjectFile, workspaceFileStamp } from "./workspacePaths";
import { parseWorkspaceConflict, retainWorkspaceConflict, workspaceConflictCopies, workspaceFingerprint } from "./workspaceSync";
import {
  acquireWorkspaceManifestLock,
  assertWorkspaceManifestLockOwned,
  assertWorkspaceManifestLockOwnedAsync,
  releaseWorkspaceManifestLock,
  releaseWorkspaceManifestLockAsync,
  tryAcquireWorkspaceManifestLock,
  type WorkspaceManifestLockOptions,
  type WorkspaceManifestLockLease,
} from "./workspaceManifestLock";

export type WorkspaceManifestTransaction = {
  canonicalRootPath: string;
  manifestPath: string;
  originalManifest?: { contentHash: string; revision: number };
  originalBackupPresent?: boolean;
  legacyMigration?: LegacyDraftProof;
  exists: (filePath: string) => boolean;
  readJson: (filePath: string) => unknown | null;
  readLegacyDraft: (filePath: string, proof: Omit<LegacyDraftProof, "sourcePath" | "contentHash">, expectedHash?: string) => unknown | null;
  replaceJson: (filePath: string, value: unknown) => unknown;
  sync?: {
    settingsRoot: string; rootPath: string; id: string; revision: number;
    kind: WorkspacePublicationKind; beforeCommit?: () => Promise<void>;
    expectedFingerprint?: string;
    registered?: (confirmed: boolean) => void;
    retained?: (key: string, created: boolean) => void;
  };
  writtenContentHash: (filePath: string) => string | null;
  copyFile: (sourcePath: string, targetPath: string) => void;
  /** 只想新建时，排队期间即使目标被别人抢先写入也不得覆盖。 */
  writeFile: (filePath: string, data: Uint8Array, flag?: "wx") => void;
};

type StagedWorkspaceManifestOperation =
  | { type: "replace-json"; target: string; bytes: Buffer }
  | { type: "copy-file"; source: string; target: string }
  | { type: "write-file"; target: string; data: Uint8Array; flag: "w" | "wx" };

type WorkspaceManifestTransactionExecution = {
  images: ImageChecks;
  transaction: WorkspaceManifestTransaction;
  commit: () => void;
  commitAsync: () => Promise<void>;
};

type PreloadedJsonEntry =
  | { status: "missing" }
  | { status: "ok"; value: unknown; stamp: string; original?: { bytes: Buffer; key: string } }
  | { status: "error"; error: unknown; stamp?: string };

function canonicalTransactionPath(lease: WorkspaceManifestLockLease, filePath: string): string {
  const resolved = path.resolve(filePath);
  try {
    return assertInsideWorkspace(lease.canonicalRootPath, fs.realpathSync(resolved));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return assertInsideWorkspace(lease.canonicalRootPath, resolved);
  }
}

async function canonicalTransactionPathAsync(lease: WorkspaceManifestLockLease, filePath: string): Promise<string> {
  const resolved = path.resolve(filePath);
  try {
    const real = await fs.promises.realpath(resolved);
    return assertInsideWorkspace(lease.canonicalRootPath, real);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
      return assertInsideWorkspace(lease.canonicalRootPath, resolved);
    }
    throw error;
  }
}

function serializeTransactionJson(value: unknown): { expected: unknown; bytes: Buffer; contentHash: string } {
  const formatted = JSON.stringify(value, null, 2);
  if (formatted === undefined) {
    throw new Error("Workspace manifest transaction value is not JSON serializable");
  }
  const bytes = Buffer.from(`${formatted}\n`, "utf8");
  const contentHash = crypto.createHash("sha256").update(bytes).digest("hex");
  return { expected: JSON.parse(formatted), bytes, contentHash };
}

function persistJsonBytes(lease: WorkspaceManifestLockLease, target: string, bytes: Buffer, checks?: ImageChecks): void {
  assertWorkspaceManifestLockOwned(lease);
  const beforeReplace = checks?.active ? () => {
    assertWorkspaceManifestLockOwned(lease);
    checks.confirmSync();
  } : undefined;
  writeJsonBytesAtomic(target, bytes, { beforeReplace });
  assertWorkspaceManifestLockOwned(lease);
}

type CheckProjectBeforePublish = () => Promise<string | undefined>;

async function persistJsonBytesAsync(
  lease: WorkspaceManifestLockLease, target: string, bytes: Buffer, checks?: ImageChecks,
  checkProject?: CheckProjectBeforePublish, finalCheck?: (phase: StagedPublishPhase) => Promise<void>,
  reservation?: PublishStagedFileOptions["reservation"],
): Promise<void> {
  await assertWorkspaceManifestLockOwnedAsync(lease);
  const beforeReplace = checks?.active || checkProject || finalCheck ? async (phase: StagedPublishPhase = "beforeClaim") => {
    await assertWorkspaceManifestLockOwnedAsync(lease);
    const expected = await checkProject?.();
    if (checks?.active) {
      await checks.confirmAsync();
      // 核图期间又有新稿送达，留下正本，交给下一次保存重新识别。
      if (expected !== undefined && workspaceFileStamp(await fs.promises.lstat(target, { bigint: true })) !== expected) {
        throw new Error("project_binding_stale");
      }
    }
    await finalCheck?.(phase);
  } : undefined;
  if (finalCheck) {
    try {
      await writeJsonBytesAtomicAsync(target, bytes, {
        publishStaged: async (ready, file) => { await publishStagedFile(ready, file, { beforePublishAsync: beforeReplace, reservation }); },
      });
    } catch (error) {
      if (error instanceof StagedPublishChangedError || (error as NodeJS.ErrnoException).code === "EEXIST") throw new Error("project_binding_stale", { cause: error });
      throw error;
    }
  } else await writeJsonBytesAtomicAsync(target, bytes, { beforeReplace });
}

function persistFile(lease: WorkspaceManifestLockLease, target: string, data: Uint8Array, flag: "w" | "wx", checks: ImageChecks): void {
  assertWorkspaceManifestLockOwned(lease);
  const verifiedTarget = canonicalTransactionPath(lease, target);
  fs.mkdirSync(path.dirname(verifiedTarget), { recursive: true });
  try {
    fs.writeFileSync(verifiedTarget, data, { flag });
  } catch (error) {
    if (flag !== "wx" || (error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const existing = canonicalTransactionPath(lease, verifiedTarget);
    // 仅同步入口遭遇外部抢写时才会走到这里；常规窗口保存走下面的异步提交。
    const stat = fs.statSync(existing);
    if (!stat.isFile() || stat.size !== data.byteLength ||
        assetIdentityOf({ data: { absolutePath: existing } })?.contentHash !== crypto.createHash("sha256").update(data).digest("hex")) throw error;
  }
  if (flag === "wx") checks.rememberSync(path.relative(lease.canonicalRootPath, target), data);
  assertWorkspaceManifestLockOwned(lease);
}

async function persistFileAsync(
  lease: WorkspaceManifestLockLease, target: string, data: Uint8Array, flag: "w" | "wx", checks: ImageChecks,
): Promise<void> {
  await assertWorkspaceManifestLockOwnedAsync(lease);
  const verifiedTarget = await canonicalTransactionPathAsync(lease, target);
  await fs.promises.mkdir(path.dirname(verifiedTarget), { recursive: true });
  if (flag === "w") {
    await fs.promises.writeFile(verifiedTarget, data, { flag });
  } else {
    const relative = path.relative(lease.canonicalRootPath, target).split(path.sep).join("/");
    let handle: fs.promises.FileHandle | undefined;
    try {
      handle = await fs.promises.open(verifiedTarget, flag);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const existing = await canonicalTransactionPathAsync(lease, target);
      const stat = await fs.promises.lstat(existing, { bigint: true });
      if (!stat.isFile() || stat.size !== BigInt(data.byteLength) || !(await fs.promises.readFile(existing)).equals(data)) throw error;
      checks.remember(relative, { stamp: workspaceFileStamp(stat) });
    }
    if (handle) {
      let created: fs.BigIntStats;
      try {
        await fs.promises.writeFile(handle, data, { flag });
        created = await handle.stat({ bigint: true });
      } finally {
        await handle.close();
      }
      // Windows 可在关句柄时更新修改时间。核实仍是自己创建的文件后再记印记。
      const saved = await fs.promises.lstat(verifiedTarget, { bigint: true });
      if (!saved.isFile() || !sameFileIdentity(created, saved) || saved.size !== BigInt(data.byteLength)) {
        throw new Error("Image destination changed during project save");
      }
      checks.remember(relative, { stamp: workspaceFileStamp(saved) });
    }
  }
  await assertWorkspaceManifestLockOwnedAsync(lease);
}

async function preloadJsonCandidate(lease: WorkspaceManifestLockLease, candidatePath: string, legacyClaim?: string): Promise<[string, PreloadedJsonEntry]> {
  const target = await canonicalTransactionPathAsync(lease, candidatePath);
  let stamp: string;
  try {
    const observed = await fs.promises.lstat(target, { bigint: true });
    if (legacyClaim !== undefined) {
      if (legacyReservationStamp(observed) !== legacyClaim) throw new Error("project_binding_stale");
      return [target, { status: "missing" }];
    }
    stamp = workspaceFileStamp(observed);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT" && legacyClaim === undefined) {
      return [target, { status: "missing" }];
    }
    return [target, { status: "error", error }];
  }
  try {
    if (candidatePath === workspaceProjectFile(lease.canonicalRootPath)) {
      const bytes = await fs.promises.readFile(target);
      return [target, { status: "ok", stamp, value: JSON.parse(bytes.toString("utf8")), original: { bytes, key: workspaceFingerprint(bytes) } }];
    }
    return [target, { status: "ok", stamp, value: await readJsonFileAsync(target) }];
  } catch (error) {
    return [target, { status: "error", error, stamp }];
  }
}

function createTransaction(
  lease: WorkspaceManifestLockLease,
  options: { skipStageSyncAssertOwned?: boolean; preloadedJson?: Map<string, PreloadedJsonEntry>; manifestTarget?: string; backupTarget?: string } = {},
): WorkspaceManifestTransactionExecution {
  // 预读和写入须用同一个已核过工作区边界的目标，包含根目录内的 .nomi 目录别名。
  const manifestPath = options.manifestTarget ?? workspaceProjectFile(lease.canonicalRootPath);
  const images = createImageChecks(lease.canonicalRootPath);
  const forManifest = (target: string) =>
    images.active && target === (options.manifestTarget ?? canonicalTransactionPath(lease, manifestPath)) ? images : undefined;
  const operations: StagedWorkspaceManifestOperation[] = [];
  const stagedJsonBytes = new Map<string, Buffer>();
  const contentHashes = new Map<string, string>();
  const stagedPaths = new Set<string>();
  const checkStageOwner = (): void => {
    if (!options.skipStageSyncAssertOwned) assertWorkspaceManifestLockOwned(lease);
  };

  const exists = (filePath: string): boolean => {
    checkStageOwner();
    const target = canonicalTransactionPath(lease, filePath);
    return stagedPaths.has(target) || fs.existsSync(target);
  };

  const readJson = (filePath: string): unknown | null => {
    checkStageOwner();
    const target = canonicalTransactionPath(lease, filePath);
    const stagedBytes = stagedJsonBytes.get(target);
    if (stagedBytes) {
      return JSON.parse(stagedBytes.toString("utf8"));
    }
    const preloaded = options.preloadedJson?.get(target);
    if (preloaded) {
      options.preloadedJson?.delete(target);
      if (preloaded.status === "missing") return null;
      if (preloaded.status === "error") throw preloaded.error;
      return preloaded.value;
    }
    return fs.existsSync(target) ? readJsonFile(target) : null;
  };

  const replaceJson = (filePath: string, value: unknown): unknown => {
    checkStageOwner();
    const target = canonicalTransactionPath(lease, filePath);
    const { expected, bytes, contentHash } = serializeTransactionJson(value);
    contentHashes.set(target, contentHash);
    operations.push({ type: "replace-json", target, bytes });
    stagedJsonBytes.set(target, bytes);
    stagedPaths.add(target);
    return expected;
  };

  const writtenContentHash = (filePath: string): string | null => {
    checkStageOwner();
    const target = canonicalTransactionPath(lease, filePath);
    return contentHashes.get(target) ?? null;
  };

  const copyFile = (sourcePath: string, targetPath: string): void => {
    checkStageOwner();
    const source = canonicalTransactionPath(lease, sourcePath);
    const target = canonicalTransactionPath(lease, targetPath);
    if (!fs.existsSync(source) && !stagedPaths.has(source)) {
      fs.accessSync(source, fs.constants.R_OK);
    }
    operations.push({ type: "copy-file", source, target });
    stagedPaths.add(target);
  };

  const writeFile = (filePath: string, data: Uint8Array, flag: "w" | "wx" = "w"): void => {
    checkStageOwner();
    const target = canonicalTransactionPath(lease, filePath);
    const bytes = Uint8Array.from(data);
    operations.push({ type: "write-file", target, data: bytes, flag });
    stagedPaths.add(target);
  };

  const initial = options.preloadedJson?.get(manifestPath);
  const originalBackup = options.backupTarget ? options.preloadedJson?.get(options.backupTarget) : undefined;
  const verifyBackupTarget = async () => {
    // 修复身份或改名不能用旧备份顶掉同步刚带来的主副稿。复用预读的文件戳，不再反序列化整份备份。
    if (!options.backupTarget || !originalBackup || (originalBackup.status === "error" && !originalBackup.stamp)
      || initial?.status !== "ok") {
      throw new Error("project_binding_stale");
    }
    const [main, backup] = await Promise.all([
      fs.promises.lstat(manifestPath, { bigint: true }),
      fs.promises.lstat(options.backupTarget, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        return null;
      }),
    ]);
    const previous = originalBackup.status === "missing" ? null : originalBackup.stamp;
    if (workspaceFileStamp(main) !== initial.stamp || (backup && workspaceFileStamp(backup)) !== previous) {
      throw new Error("project_binding_stale");
    }
    return undefined;
  };
  return {
    images,
    transaction: {
      canonicalRootPath: lease.canonicalRootPath,
      manifestPath,
      originalBackupPresent: originalBackup && originalBackup.status !== "missing",
      originalManifest: initial?.status === "ok" && initial.original ? {
        contentHash: initial.original.key,
        revision: (initial.value as { revision?: number } | null)?.revision ?? 0,
      } : undefined,
      exists,
      readJson,
      readLegacyDraft(filePath, proof, expectedHash) {
        proof.verifySource();
        const raw = readJson(filePath);
        proof.verifySource();
        if (raw !== null) {
          const contentHash = legacyJsonFingerprint(raw);
          if (expectedHash && contentHash !== expectedHash) throw new Error("project_binding_stale");
          this.legacyMigration = { ...proof, sourcePath: filePath, contentHash };
        }
        return raw;
      },
      replaceJson,
      writtenContentHash,
      copyFile,
      writeFile,
    },
    commit() {
      if (this.transaction.legacyMigration) throw new Error("Legacy migration requires async publication");
      for (const operation of operations) {
        assertWorkspaceManifestLockOwned(lease);
        if (operation.type === "replace-json") {
          persistJsonBytes(lease, operation.target, operation.bytes, forManifest(operation.target));
        } else if (operation.type === "copy-file") {
          fs.copyFileSync(operation.source, operation.target);
          assertWorkspaceManifestLockOwned(lease);
        } else {
          persistFile(lease, operation.target, operation.data, operation.flag, images);
        }
      }
    },
    async commitAsync() {
      if (this.transaction.sync?.beforeCommit) {
        await assertWorkspaceManifestLockOwnedAsync(lease);
        await this.transaction.sync.beforeCommit();
      }
      const migration = this.transaction.legacyMigration;
      const legacy = migration && createLegacyManifestPublication(
        migration, manifestPath, options.backupTarget ?? workspaceProjectBackupFile(lease.canonicalRootPath),
      );
      // 只改名时不能先换备份再发现原件或登记已变。等原始字节与登记都核准后，才依次换备份、正本。
      const rename = this.transaction.sync?.kind === "rename";
      let backup: Extract<StagedWorkspaceManifestOperation, { type: "replace-json" }> | undefined;
      if (rename && (initial?.status !== "ok" || !initial.original)) throw new Error("project_binding_stale");
      for (const operation of operations) {
        await assertWorkspaceManifestLockOwnedAsync(lease);
        if (rename && operation.target !== manifestPath) {
          if (operation.type !== "replace-json" || backup || operation.target !== options.backupTarget) {
            throw new Error("project_binding_stale");
          }
          backup = operation;
          continue;
        }
        if (operation.type === "replace-json") {
          const sync = operation.target === manifestPath && this.transaction.sync;
          // 旧内嵌素材和本次编辑都可能暂存正本。只发布最终字节，让预记、备份与实际正本相符。
          if (sync && operation.bytes !== stagedJsonBytes.get(manifestPath)) continue;
          const publish = (checkProject?: CheckProjectBeforePublish) =>
            persistJsonBytesAsync(lease, operation.target, operation.bytes, forManifest(operation.target), checkProject);
          if (legacy && migration) {
            const confirmUnrecorded = migration.confirmUnrecordedClaim;
            let reservation: PublishStagedFileOptions["reservation"];
            if (migration.recordClaim || migration.existingClaim) {
              reservation = operation.target === manifestPath
                ? { existing: migration.existingClaim, record: migration.recordClaim, confirmUnrecorded: confirmUnrecorded && (async () => {
                  await assertWorkspaceManifestLockOwnedAsync(lease);
                  return confirmUnrecorded();
                }) }
                : {};
            }
            await persistJsonBytesAsync(lease, operation.target, operation.bytes, forManifest(operation.target),
              undefined, phase => legacy.beforeAsync(operation.target, phase === "beforeRename"), reservation);
            await legacy.recordAsync(operation.target, operation.bytes);
          } else if (sync && initial?.status === "ok" && initial.original) {
            const { settingsRoot, rootPath, id, revision, kind, retained } = sync;
            const contentHash = contentHashes.get(operation.target)!;
            const old = initial.value as { id?: unknown; revision?: number } | null;
            const beforeRevision = old?.id === id ? old.revision ?? 0 : undefined;
            const { key: beforeHash, bytes } = initial.original;
            const { stamp } = initial;
            const retain = async (key: string, data: Buffer) => {
              if (key !== contentHash && retained) retained(key, await retainWorkspaceConflict(rootPath, key, data));
            };
            if (retained && old) {
              for await (const side of workspaceConflictCopies(manifestPath, id, old, { sidesOnly: true })) {
                if (side.key !== beforeHash) await retain(side.key, side.bytes);
              }
            }
            if (kind === "rename" && ((sync.expectedFingerprint !== undefined && beforeHash !== sync.expectedFingerprint)
              || workspaceFileStamp(await fs.promises.lstat(manifestPath, { bigint: true })) !== stamp)) {
              throw new Error("project_binding_stale");
            }
            const confirmed = await writeWorkspaceSyncBaselineAsync(settingsRoot, id, { rootPath, revision, contentHash }, {
              beforeHash, beforeRevision, kind,
              verifyOwnership: () => assertWorkspaceManifestLockOwnedAsync(lease),
              preserve: retained ? () => retain(beforeHash, bytes) : undefined,
              publish: async () => {
                if (backup) await persistJsonBytesAsync(lease, backup.target, backup.bytes, undefined, verifyBackupTarget);
                await publish(async () => {
                  // 迁入媒体、补身份、写视角都只能替换本次读到的原稿。
                  if (kind === "identity" && options.backupTarget && !stagedJsonBytes.has(options.backupTarget)) {
                    await verifyBackupTarget();
                  }
                  const current = workspaceFileStamp(await fs.promises.lstat(manifestPath, { bigint: true }));
                  if (current === stamp) return current;
                  const latest = await fs.promises.readFile(await canonicalTransactionPathAsync(lease, manifestPath));
                  const key = workspaceFingerprint(latest);
                  if (key !== beforeHash) {
                    // Never publish a viewport-only snapshot over a newer story.
                    if (!retained || kind !== "content" || !old || !parseWorkspaceConflict(latest, id, old)) throw new Error("project_binding_stale");
                    await retain(key, latest);
                  }
                  // While preserving that copy, another delivery may have arrived.
                  await assertWorkspaceManifestLockOwnedAsync(lease);
                  if (workspaceFileStamp(await fs.promises.lstat(manifestPath, { bigint: true })) !== current) throw new Error("project_binding_stale");
                  return current;
                });
              },
            });
            sync.registered?.(confirmed);
          } else {
            if (this.transaction.sync?.kind === "identity") {
              if (operation.target !== options.backupTarget) throw new Error("project_binding_stale");
              await publish(verifyBackupTarget);
            } else {
              await publish();
            }
            await assertWorkspaceManifestLockOwnedAsync(lease);
          }
        } else if (operation.type === "copy-file") {
          await fs.promises.copyFile(operation.source, operation.target);
          await assertWorkspaceManifestLockOwnedAsync(lease);
        } else {
          await persistFileAsync(lease, operation.target, operation.data, operation.flag, images);
        }
      }
      if (legacy && migration?.complete) {
        await assertWorkspaceManifestLockOwnedAsync(lease);
        await migration.complete();
      }
    },
  };
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

function runTransactionSync<T>(
  lease: WorkspaceManifestLockLease,
  callback: (transaction: WorkspaceManifestTransaction) => T,
): T {
  let result: T | undefined;
  let callbackError: unknown;
  let callbackFailed = false;
  try {
    assertWorkspaceManifestLockOwned(lease);
    const execution = createTransaction(lease);
    result = callback(execution.transaction);
    if (isPromiseLike(result)) {
      void result.then(undefined, () => undefined);
      throw new TypeError("Synchronous workspace manifest transaction callback returned a Promise-like value");
    }
    execution.commit();
  } catch (error) {
    callbackFailed = true;
    callbackError = error;
  }

  let releaseError: unknown;
  try {
    releaseWorkspaceManifestLock(lease);
  } catch (error) {
    releaseError = error;
  }

  if (callbackFailed) throw callbackError;
  if (releaseError !== undefined) throw releaseError;
  return result as T;
}

async function runTransactionStagedAsync<T>(
  lease: WorkspaceManifestLockLease,
  callback: (transaction: WorkspaceManifestTransaction) => T | WorkspaceImageWrite<T>,
  beforeRead?: (canonicalRoot: string) => Promise<void | { legacyClaim: string }>,
): Promise<T> {
  let result: T | undefined;
  let callbackError: unknown;
  let callbackFailed = false;
  try {
    const readOverride = await beforeRead?.(lease.canonicalRootPath);
    await assertWorkspaceManifestLockOwnedAsync(lease);
    const [manifest, backup] = await Promise.all([
      preloadJsonCandidate(lease, workspaceProjectFile(lease.canonicalRootPath), readOverride?.legacyClaim),
      preloadJsonCandidate(lease, workspaceProjectBackupFile(lease.canonicalRootPath)),
    ]);
    const execution = createTransaction(lease, {
      skipStageSyncAssertOwned: true,
      preloadedJson: new Map([manifest, backup]),
      manifestTarget: manifest[0],
      backupTarget: backup[0],
    });
    const staged = callback(execution.transaction);
    // 先在锁内取得本次实际修改，再核它引用的图片。这里不能 await 任意调用方，也不重跑修改。
    if (staged instanceof WorkspaceImageWrite) {
      const images = await prepareEmbeddedImages(lease.canonicalRootPath, staged.projectId, staged.payload, execution.images);
      if (images) await assertWorkspaceManifestLockOwnedAsync(lease);
      result = staged.publish(images);
    } else result = staged;
    if (isPromiseLike(result)) {
      void result.then(undefined, () => undefined);
      throw new TypeError("Synchronous workspace manifest transaction callback returned a Promise-like value");
    }
    await execution.commitAsync();
  } catch (error) {
    callbackFailed = true;
    callbackError = error;
  }

  let releaseError: unknown;
  try {
    await releaseWorkspaceManifestLockAsync(lease);
  } catch (error) {
    releaseError = error;
  }

  if (callbackFailed) throw callbackError;
  if (releaseError !== undefined) throw releaseError;
  return result as T;
}

export function withWorkspaceManifestTransactionSync<T>(
  actualRootPath: string,
  callback: (transaction: WorkspaceManifestTransaction) => T extends PromiseLike<unknown> ? never : T,
  lockOptions: WorkspaceManifestLockOptions = {},
): T {
  return runTransactionSync(tryAcquireWorkspaceManifestLock(actualRootPath, lockOptions), callback);
}

/** Wait without blocking the owner, then preserve synchronous staged validation and async commit semantics. */
const stagedTransactionLimits = new Map<string, ReturnType<typeof pLimit>>();

export async function withWorkspaceManifestStagedTransaction<T>(
  actualRootPath: string,
  callback: (transaction: WorkspaceManifestTransaction) => T extends PromiseLike<unknown> ? never : T | WorkspaceImageWrite<T>,
  lockOptions: WorkspaceManifestLockOptions = {},
  beforeRead?: (canonicalRoot: string) => Promise<void | { legacyClaim: string }>,
): Promise<T> {
  const canonicalRoot = fs.realpathSync(actualRootPath);
  const limit = stagedTransactionLimits.get(canonicalRoot) ?? pLimit(1);
  stagedTransactionLimits.set(canonicalRoot, limit);
  try {
    return await limit(async () => {
      const lease = await acquireWorkspaceManifestLock(canonicalRoot, lockOptions);
      return runTransactionStagedAsync<T>(lease, callback, beforeRead);
    });
  } finally {
    if (stagedTransactionLimits.get(canonicalRoot) === limit && limit.activeCount === 0 && limit.pendingCount === 0) stagedTransactionLimits.delete(canonicalRoot);
  }
}
