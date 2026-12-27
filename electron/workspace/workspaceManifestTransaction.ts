import pLimit from "p-limit";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { WorkspaceImageWrite, createImageChecks, prepareEmbeddedImages, type ImageChecks } from "./workspaceEmbeddedImages";
import { assetIdentityOf } from "../assets/assetReferenceIdentity";
import { sameFileIdentity } from "../fileIdentity";
import { readJsonFile, readJsonFileAsync, writeJsonBytesAtomic, writeJsonBytesAtomicAsync } from "../jsonFile";
import { type WorkspacePublicationKind, writeWorkspaceSyncBaselineAsync } from "./workspaceSyncBaseline";
import { assertInsideWorkspace, workspaceProjectBackupFile, workspaceProjectFile, workspaceFileStamp } from "./workspacePaths";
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
  exists: (filePath: string) => boolean;
  readJson: (filePath: string) => unknown | null;
  replaceJson: (filePath: string, value: unknown) => unknown;
  sync?: {
    settingsRoot: string; rootPath: string; id: string; revision: number;
    kind: WorkspacePublicationKind; beforeCommit?: () => Promise<void>;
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
  | { status: "ok"; value: unknown; original?: { bytes: Buffer; key: string; stamp: string } }
  | { status: "error"; error: unknown };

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
  checkProject?: CheckProjectBeforePublish,
): Promise<void> {
  await assertWorkspaceManifestLockOwnedAsync(lease);
  const beforeReplace = checks?.active || checkProject ? async () => {
    await assertWorkspaceManifestLockOwnedAsync(lease);
    const expected = await checkProject?.();
    if (checks?.active) {
      await checks.confirmAsync();
      // 核图期间又有新稿送达，留下正本，交给下一次保存重新识别。
      if (expected !== undefined && workspaceFileStamp(await fs.promises.lstat(target, { bigint: true })) !== expected) {
        throw new Error("project_binding_stale");
      }
    }
  } : undefined;
  await writeJsonBytesAtomicAsync(target, bytes, { beforeReplace });
  await assertWorkspaceManifestLockOwnedAsync(lease);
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

async function preloadJsonCandidate(lease: WorkspaceManifestLockLease, candidatePath: string): Promise<[string, PreloadedJsonEntry]> {
  const target = await canonicalTransactionPathAsync(lease, candidatePath);
  try {
    await fs.promises.access(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
      return [target, { status: "missing" }];
    }
    return [target, { status: "error", error }];
  }
  try {
    if (candidatePath === workspaceProjectFile(lease.canonicalRootPath)) {
      const stamp = workspaceFileStamp(await fs.promises.stat(target, { bigint: true }));
      const bytes = await fs.promises.readFile(target);
      return [target, { status: "ok", value: JSON.parse(bytes.toString("utf8")), original: { bytes, key: workspaceFingerprint(bytes), stamp } }];
    }
    return [target, { status: "ok", value: await readJsonFileAsync(target) }];
  } catch (error) {
    return [target, { status: "error", error }];
  }
}

function createTransaction(
  lease: WorkspaceManifestLockLease,
  mode: "immediate" | "staged",
  options: { skipStageSyncAssertOwned?: boolean; preloadedJson?: Map<string, PreloadedJsonEntry>; manifestTarget?: string } = {},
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
    if (mode === "staged") {
      operations.push({ type: "replace-json", target, bytes });
      stagedJsonBytes.set(target, bytes);
      stagedPaths.add(target);
      return expected;
    }
    persistJsonBytes(lease, target, bytes, forManifest(target));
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
    if (mode === "staged") {
      if (!fs.existsSync(source) && !stagedPaths.has(source)) {
        fs.accessSync(source, fs.constants.R_OK);
      }
      operations.push({ type: "copy-file", source, target });
      stagedPaths.add(target);
    } else {
      fs.copyFileSync(source, target);
      assertWorkspaceManifestLockOwned(lease);
    }
  };

  const writeFile = (filePath: string, data: Uint8Array, flag: "w" | "wx" = "w"): void => {
    checkStageOwner();
    const target = canonicalTransactionPath(lease, filePath);
    const bytes = Uint8Array.from(data);
    if (mode === "staged") {
      operations.push({ type: "write-file", target, data: bytes, flag });
      stagedPaths.add(target);
    } else {
      persistFile(lease, target, bytes, flag, images);
    }
  };

  const initial = options.preloadedJson?.get(manifestPath);
  return {
    images,
    transaction: {
      canonicalRootPath: lease.canonicalRootPath,
      manifestPath,
      exists,
      readJson,
      replaceJson,
      writtenContentHash,
      copyFile,
      writeFile,
    },
    commit() {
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
      for (const operation of operations) {
        await assertWorkspaceManifestLockOwnedAsync(lease);
        if (operation.type === "replace-json") {
          const sync = operation.target === manifestPath && this.transaction.sync;
          // 旧内嵌素材和本次编辑都可能暂存正本。只发布最终字节，让预记、备份与实际正本相符。
          if (sync && operation.bytes !== stagedJsonBytes.get(manifestPath)) continue;
          const publish = (checkProject?: CheckProjectBeforePublish) =>
            persistJsonBytesAsync(lease, operation.target, operation.bytes, forManifest(operation.target), checkProject);
          if (sync && initial?.status === "ok" && initial.original) {
            const { settingsRoot, rootPath, id, revision, kind, retained } = sync;
            const contentHash = contentHashes.get(operation.target)!;
            const old = initial.value as { id?: unknown; revision?: number } | null;
            const beforeRevision = old?.id === id ? old.revision ?? 0 : undefined;
            const { key: beforeHash, bytes, stamp } = initial.original;
            const retain = async (key: string, data: Buffer) => {
              if (key !== contentHash && retained) retained(key, await retainWorkspaceConflict(rootPath, key, data));
            };
            if (retained && old) {
              for await (const side of workspaceConflictCopies(manifestPath, id, old, { sidesOnly: true })) {
                if (side.key !== beforeHash) await retain(side.key, side.bytes);
              }
            }
            await writeWorkspaceSyncBaselineAsync(settingsRoot, id, { rootPath, revision, contentHash }, {
              beforeHash, beforeRevision, kind,
              preserve: retained ? () => retain(beforeHash, bytes) : undefined,
              publish: () => publish(async () => {
                if (!retained) return;
                const current = workspaceFileStamp(await fs.promises.lstat(manifestPath, { bigint: true }));
                if (current === stamp) return current;
                const latest = await fs.promises.readFile(await canonicalTransactionPathAsync(lease, manifestPath));
                const key = workspaceFingerprint(latest);
                if (key !== beforeHash) {
                  // Never publish a viewport-only snapshot over a newer story.
                  if (kind !== "content" || !old || !parseWorkspaceConflict(latest, id, old)) throw new Error("project_binding_stale");
                  await retain(key, latest);
                }
                // While preserving that copy, another delivery may have arrived.
                await assertWorkspaceManifestLockOwnedAsync(lease);
                if (workspaceFileStamp(await fs.promises.lstat(manifestPath, { bigint: true })) !== current) throw new Error("project_binding_stale");
                return current;
              }),
            });
          } else await publish();
        } else if (operation.type === "copy-file") {
          await fs.promises.copyFile(operation.source, operation.target);
          await assertWorkspaceManifestLockOwnedAsync(lease);
        } else {
          await persistFileAsync(lease, operation.target, operation.data, operation.flag, images);
        }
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
    const execution = createTransaction(lease, "staged");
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
): Promise<T> {
  let result: T | undefined;
  let callbackError: unknown;
  let callbackFailed = false;
  try {
    await assertWorkspaceManifestLockOwnedAsync(lease);
    const [manifest, backup] = await Promise.all([
      preloadJsonCandidate(lease, workspaceProjectFile(lease.canonicalRootPath)),
      preloadJsonCandidate(lease, workspaceProjectBackupFile(lease.canonicalRootPath)),
    ]);
    const execution = createTransaction(lease, "staged", {
      skipStageSyncAssertOwned: true,
      preloadedJson: new Map([manifest, backup]),
      manifestTarget: manifest[0],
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

async function runTransactionAsync<T>(
  lease: WorkspaceManifestLockLease,
  callback: (transaction: WorkspaceManifestTransaction) => T | Promise<T>,
): Promise<T> {
  let result: T | undefined;
  let callbackError: unknown;
  let callbackFailed = false;
  try {
    await assertWorkspaceManifestLockOwnedAsync(lease);
    result = await callback(createTransaction(lease, "immediate").transaction);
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
): Promise<T> {
  const canonicalRoot = fs.realpathSync(actualRootPath);
  const limit = stagedTransactionLimits.get(canonicalRoot) ?? pLimit(1);
  stagedTransactionLimits.set(canonicalRoot, limit);
  try {
    return await limit(async () => {
      const lease = await acquireWorkspaceManifestLock(canonicalRoot, lockOptions);
      return runTransactionStagedAsync<T>(lease, callback);
    });
  } finally {
    if (stagedTransactionLimits.get(canonicalRoot) === limit && limit.activeCount === 0 && limit.pendingCount === 0) stagedTransactionLimits.delete(canonicalRoot);
  }
}

export async function withWorkspaceManifestTransaction<T>(
  actualRootPath: string,
  callback: (transaction: WorkspaceManifestTransaction) => T | Promise<T>,
  lockOptions: WorkspaceManifestLockOptions = {},
): Promise<T> {
  const lease = await acquireWorkspaceManifestLock(actualRootPath, lockOptions);
  return runTransactionAsync(lease, callback);
}
