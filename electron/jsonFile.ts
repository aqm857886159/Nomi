import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PassThrough, Readable } from "node:stream";
import { readFile, writeFile, writeFileSync } from "atomically";

import { isDurable } from "./durability";
import {
  isSharingViolation,
  retryOnSharingViolationAsync,
  SHARING_RETRY_BUDGET_MS,
  SHARING_RETRY_DELAYS_MS,
  type AsyncSharingRetryOptions,
} from "./sharingRetry";

/**
 * Atomically (over)write a JSON file via `atomically`, bridging Nomi's single
 * durability switch (`isDurable()`) and Windows sharing-violation retry boundary.
 *
 * Serialize to a temp file in the SAME directory (so the final rename stays on
 * one filesystem and is atomic on POSIX), fsync it when `isDurable()` is true,
 * then rename over the target. On a crash / power loss or `ENOSPC` / short write
 * the target is always either the previous complete file or the new complete
 * file — never a truncated, corrupt one.
 */

const DEFAULT_JSON_FILE_MODE = 0o600;
/** 用户可读写的普通文件权限（与 atomically DEFAULT_FILE_MODE 一致，由系统 umask 掩码为常规权限如 0644）。 */
export const USER_FILE_MODE = 0o666;
const monotonicNowMs = (): number => process.uptime() * 1_000;

/** 判定和退避表的唯一一份在 sharingRetry.ts；这里转出判定与异步退避，现有调用方不必分两行导入。 */
export { isSharingViolation, retryOnSharingViolationAsync };

/**
 * 同步文件操作撞上共享冲突时按共享总预算（400ms，无 Atomics.wait）重试，之后把原错误如实抛出。
 * 热路径与已经在 async 函数里的调用方走 writeJsonFileAtomicAsync / renameWithRetry /
 * sharingRetry.retryOnSharingViolationAsync（定时器退避，不占事件循环）。
 */
export function retryOnSharingViolation<T>(operation: () => T): T {
  const deadline = monotonicNowMs() + SHARING_RETRY_BUDGET_MS;
  for (let attempt = 0; ; attempt++) {
    // 期限在试之前看：只有到期以后才开始的那一次也失败了才放弃。失败后再看的话，进程在中间被系统挂起，
    // 醒来文件早放开了也不会再试。
    const lastTry = attempt >= SHARING_RETRY_DELAYS_MS.length && monotonicNowMs() >= deadline;
    try {
      return operation();
    } catch (error) {
      if (!isSharingViolation(error) || lastTry) throw error;
    }
  }
}

/** One attempt for checked transactions and callers that own their own retry loop. */
export function renameOnce(from: string, to: string): Promise<void> {
  return fs.promises.rename(from, to);
}

/** One attempt for checked transactions and synchronous best-effort callers. */
export function renameSyncOnce(from: string, to: string): void {
  fs.renameSync(from, to);
}

export function renameSyncWithRetry(from: string, to: string): void {
  retryOnSharingViolation(() => renameSyncOnce(from, to));
}

export function renameWithRetry(from: string, to: string, options?: AsyncSharingRetryOptions): Promise<void> {
  return retryOnSharingViolationAsync(() => fs.promises.rename(from, to), options);
}

export type WriteJsonFileAtomicOptions = Readonly<{
  mode?: number;
}>;

export type ReadJsonFileAsyncOptions = Readonly<{
  retrySharingViolation?: boolean;
}>;

function serializeJsonBytes(value: unknown): Buffer {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");
}

const ATOMIC_TEMP_FILE_NAME_RE = /^\..+\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/i;

/** 这个路径或文件名是不是本模块原子写盘留下的临时文件（`.<原名>.<uuid>.tmp`）。 */
export function isAtomicTempFilePath(filePath: string): boolean {
  return ATOMIC_TEMP_FILE_NAME_RE.test(path.basename(filePath));
}

function createTempPathTracker(stagedPaths: string[]): (targetPath: string) => string {
  return (targetPath: string): string => {
    const tempPath = path.join(
      path.dirname(targetPath),
      `.${path.basename(targetPath)}.${crypto.randomUUID()}.tmp`,
    );
    stagedPaths.push(tempPath);
    return tempPath;
  };
}

export async function writeJsonBytesAtomicAsync(
  filePath: string,
  bytes: Buffer | Readable,
  options: WriteJsonFileAtomicOptions & (
    | { beforeReplace?: () => Promise<void>; publishStaged?: never }
    | { publishStaged: (ready: string, target: string) => Promise<void>; beforeReplace?: never }
  ) = {},
): Promise<void> {
  const stagedPaths: string[] = [];
  const stage = createTempPathTracker(stagedPaths);
  const isStream = bytes instanceof Readable;
  let streamError: unknown = null;
  let streamEnded = false;
  let sourceStream: Readable;
  // 必须在任何 await（如 mkdir）之前同步挂上源流监听，否则在 mkdir 尚未返回时
  // 上游 destroy(err) 会既抛出未捕获异常，又让后续 pipe 永远等不到 end。
  if (isStream) {
    const pass = new PassThrough();
    const abortStream = (error: unknown) => {
      if (!streamError) streamError = error;
      pass.end();
    };
    bytes.on("error", abortStream);
    bytes.on("end", () => {
      streamEnded = true;
    });
    bytes.on("close", () => {
      if (!streamEnded && !streamError) abortStream(new Error("Source stream closed before completion"));
    });
    if (bytes.errored) {
      abortStream(bytes.errored);
    } else if (bytes.destroyed && !bytes.readableEnded) {
      abortStream(new Error("Source stream closed before completion"));
    } else {
      bytes.pipe(pass);
    }
    sourceStream = pass;
  } else {
    sourceStream = Readable.from([bytes]);
  }
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  if (streamError) {
    if (isStream && !bytes.destroyed) bytes.destroy();
    throw streamError;
  }
  // An external sync client can deliver a revision during a slow write or fsync.
  // For a checked publish or streaming write, prepare the bytes in the same directory
  // and verify completion immediately before each rename attempt, including Windows retries.
  const { beforeReplace, publishStaged } = options;
  const assertStreamComplete = () => {
    if (!isStream) return;
    if (streamError) throw streamError;
    if (!streamEnded) throw new Error("Incomplete stream write");
  };
  const effectiveBeforeReplace = !publishStaged && isStream
    ? async () => {
        assertStreamComplete();
        if (beforeReplace) await beforeReplace();
      }
    : beforeReplace;
  const checked = Boolean(effectiveBeforeReplace || publishStaged);
  const ready = checked ? stage(filePath) : filePath;
  try {
    await writeFile(ready, sourceStream, {
      chown: false,
      mode: options.mode ?? DEFAULT_JSON_FILE_MODE,
      fsync: isDurable(),
      fsyncWait: true,
      timeout: SHARING_RETRY_BUDGET_MS,
      tmpCreate: checked ? () => stage(filePath) : stage,
      tmpPurge: false,
    });
    if (publishStaged) {
      assertStreamComplete();
      await publishStaged(ready, filePath);
    } else if (effectiveBeforeReplace) {
      // Match atomically's asynchronous rename jitter (0–200 ms), but rerun
      // the destination checks on every attempt, including a sharing retry.
      let budget = SHARING_RETRY_BUDGET_MS;
      const deadline = Date.now() + budget;
      await retryOnSharingViolationAsync(async () => {
        await effectiveBeforeReplace();
        await renameOnce(ready, filePath);
      }, {
        delayMs: () => {
          const remaining = Math.min(budget, deadline - Date.now());
          if (remaining <= 0) return null;
          const delay = Math.min(remaining, Math.max(1, Math.round(200 * Math.random())));
          budget -= delay;
          return delay;
        },
      });
    }
  } finally {
    if (isStream && !bytes.destroyed) bytes.destroy();
    await Promise.all(
      stagedPaths.map((stagedPath) => fs.promises.rm(stagedPath, { force: true }).catch(() => undefined)),
    );
  }
}

export async function writeJsonFileAtomicAsync(
  filePath: string,
  value: unknown,
  options: WriteJsonFileAtomicOptions & { beforeReplace?: () => Promise<void> } = {},
): Promise<void> {
  return writeJsonBytesAtomicAsync(filePath, serializeJsonBytes(value), options);
}

export function writeJsonBytesAtomic(
  filePath: string,
  bytes: Buffer,
  options: WriteJsonFileAtomicOptions & { beforeReplace?: () => void; retry?: (operation: () => void) => void } = {},
): void {
  const retry = options.retry ?? retryOnSharingViolation;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const stagedPaths: string[] = [];
  const stage = createTempPathTracker(stagedPaths);
  const { beforeReplace } = options;
  const ready = beforeReplace ? stage(filePath) : filePath;
  try {
    retry(() =>
      writeFileSync(ready, bytes, {
        chown: false,
        mode: options.mode ?? DEFAULT_JSON_FILE_MODE,
        fsync: isDurable(),
        fsyncWait: true,
        timeout: 0,
        tmpCreate: beforeReplace ? () => stage(filePath) : stage,
        tmpPurge: false,
      }),
    );
    if (beforeReplace) {
      retry(() => {
        beforeReplace();
        renameSyncOnce(ready, filePath);
      });
    }
  } finally {
    for (const stagedPath of stagedPaths) {
      try {
        fs.rmSync(stagedPath, { force: true });
      } catch {
        // Preserve the originating write, close, or rename outcome.
      }
    }
  }
}

export function writeJsonFileAtomic(filePath: string, value: unknown, options: WriteJsonFileAtomicOptions = {}): void {
  writeJsonBytesAtomic(filePath, serializeJsonBytes(value), options);
}

/**
 * 只写一次、撞上占用立刻抛：给自己用定时器退避重试整段「读—改—写」的调用方。
 * 走 {@link writeJsonFileAtomic} 会在每一次重试里再同步空转 400ms。
 */
export function writeJsonFileAtomicOnce(filePath: string, value: unknown): void {
  writeJsonBytesAtomic(filePath, serializeJsonBytes(value), { retry: (operation) => operation() });
}

export async function readJsonFileAsync(filePath: string, options: ReadJsonFileAsyncOptions = {}): Promise<unknown> {
  const raw = await readFile(filePath, {
    encoding: "utf8",
    timeout: options.retrySharingViolation ? SHARING_RETRY_BUDGET_MS : 0,
  });
  return JSON.parse(raw);
}

export function readJsonFile(filePath: string): unknown {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}
