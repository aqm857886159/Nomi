import pLimit from "p-limit";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { WorkspaceImageWrite, createImageChecks, prepareEmbeddedImages, type ImageChecks } from "./workspaceEmbeddedImages";
import { assetIdentityOf } from "../assets/assetReferenceIdentity";
import { readJsonFile, readJsonFileAsync, writeJsonBytesAtomic, writeJsonBytesAtomicAsync } from "../jsonFile";
import { assertInsideWorkspace, workspaceFileStamp, workspaceProjectBackupFile, workspaceProjectFile } from "./workspacePaths";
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
  | { status: "ok"; value: unknown }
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

async function persistJsonBytesAsync(
  lease: WorkspaceManifestLockLease, target: string, bytes: Buffer, checks?: ImageChecks,
): Promise<void> {
  await assertWorkspaceManifestLockOwnedAsync(lease);
  const beforeReplace = checks?.active ? async () => {
    await assertWorkspaceManifestLockOwnedAsync(lease);
    await checks.confirmAsync();
  } : undefined;
  await writeJsonBytesAtomicAsync(target, bytes, { beforeReplace });
  await assertWorkspaceManifestLockOwnedAsync(lease);
}

// Windows 可在关闭句柄时更新修改时间。先确认仍是自己创建的文件，再记下关闭后的完整印记。
function rememberImageWrite(
  checks: ImageChecks, lease: WorkspaceManifestLockLease, target: string, stat: fs.BigIntStats,
  created?: fs.BigIntStats,
) {
  if (!stat.isFile() || (created && (stat.dev !== created.dev || stat.ino !== created.ino || stat.size !== created.size))) {
    throw new Error("Image destination changed during project save");
  }
  checks.remember(path.relative(lease.canonicalRootPath, target).split(path.sep).join("/"), { stamp: workspaceFileStamp(stat) });
}

function persistFile(
  lease: WorkspaceManifestLockLease, target: string, data: Uint8Array, flag: "w" | "wx", checks: ImageChecks,
): void {
  assertWorkspaceManifestLockOwned(lease);
  const verifiedTarget = canonicalTransactionPath(lease, target);
  fs.mkdirSync(path.dirname(verifiedTarget), { recursive: true });
  if (flag === "w") {
    fs.writeFileSync(verifiedTarget, data, { flag });
  } else {
    let fd: number | undefined;
    try {
      fd = fs.openSync(verifiedTarget, flag);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const existing = canonicalTransactionPath(lease, target);
      const stat = fs.lstatSync(existing, { bigint: true });
      if (!stat.isFile() || stat.size !== BigInt(data.byteLength) ||
          assetIdentityOf({ data: { absolutePath: existing } })?.contentHash !== crypto.createHash("sha256").update(data).digest("hex")) throw error;
      rememberImageWrite(checks, lease, target, stat);
    }
    if (fd !== undefined) {
      let created: fs.BigIntStats;
      try {
        fs.writeFileSync(fd, data, { flag });
        created = fs.fstatSync(fd, { bigint: true });
      } finally {
        fs.closeSync(fd);
      }
      rememberImageWrite(checks, lease, target, fs.lstatSync(verifiedTarget, { bigint: true }), created);
    }
  }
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
    let handle: fs.promises.FileHandle | undefined;
    try {
      handle = await fs.promises.open(verifiedTarget, flag);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const existing = await canonicalTransactionPathAsync(lease, target);
      const stat = await fs.promises.lstat(existing, { bigint: true });
      if (!stat.isFile() || stat.size !== BigInt(data.byteLength) || !(await fs.promises.readFile(existing)).equals(data)) throw error;
      rememberImageWrite(checks, lease, target, stat);
    }
    if (handle) {
      let created: fs.BigIntStats;
      try {
        await fs.promises.writeFile(handle, data, { flag });
        created = await handle.stat({ bigint: true });
      } finally {
        await handle.close();
      }
      rememberImageWrite(checks, lease, target, await fs.promises.lstat(verifiedTarget, { bigint: true }), created);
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
    return [target, { status: "ok", value: await readJsonFileAsync(target) }];
  } catch (error) {
    return [target, { status: "error", error }];
  }
}

function createTransaction(
  lease: WorkspaceManifestLockLease,
  mode: "immediate" | "staged",
  options: { skipStageSyncAssertOwned?: boolean; preloadedJson?: Map<string, PreloadedJsonEntry> } = {},
): WorkspaceManifestTransactionExecution {
  const manifestPath = workspaceProjectFile(lease.canonicalRootPath);
  const images = createImageChecks(lease.canonicalRootPath);
  const forManifest = (target: string) => target === manifestPath ? images : undefined;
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
      for (const operation of operations) {
        await assertWorkspaceManifestLockOwnedAsync(lease);
        if (operation.type === "replace-json") {
          await persistJsonBytesAsync(lease, operation.target, operation.bytes, forManifest(operation.target));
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
    const preloadedEntries = await Promise.all([
      preloadJsonCandidate(lease, workspaceProjectFile(lease.canonicalRootPath)),
      preloadJsonCandidate(lease, workspaceProjectBackupFile(lease.canonicalRootPath)),
    ]);
    const execution = createTransaction(lease, "staged", {
      skipStageSyncAssertOwned: true,
      preloadedJson: new Map(preloadedEntries),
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
