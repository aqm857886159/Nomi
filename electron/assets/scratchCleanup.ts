import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { sameFileIdentity } from "../fileIdentity";
import { retryOnSharingViolation, retryOnSharingViolationAsync } from "../jsonFile";
import { logWarn } from "../logging/logger";
import { hashSnapshot, withAssetSource } from "./assetBytes";

const PREFIX = ".nomi-upload-";
const OWNER = /^\.nomi-upload-p([1-9]\d*)-[\da-f]{12}$/;
// The allocator reserves only these flat files. An unexpected child vetoes the whole cleanup.
const CONTENT = /^(?:content|source|playback|publish-copy|output\.mp4|source-playable\.mp4|frame\.preview(?:\.pending-\d+-[a-z0-9]+-\d+)?\.(?:png|jpg))$/;

type Allocation = {
  directory: string;
  identity: fs.BigIntStats;
  proof: string;
  released: boolean;
  photoFiles?: Map<string, fs.BigIntStats>;
  videoOutput?: fs.BigIntStats;
  remaining?: Map<string, fs.BigIntStats>;
  retryProof?: string;
};
const allocations = new Map<string, Allocation>();

function stagingPath(projectRoot: string): string {
  return path.resolve(projectRoot, PREFIX + "p" + process.pid + "-" + crypto.randomBytes(6).toString("hex"));
}

// The empty proof directory belongs to this host, absolute location and directory identity.
// Its contents never have to be read or overwritten. An old marker or a moved copy won't match.
function claim(directory: string, identity: fs.BigIntStats): Allocation {
  if (!identity.isDirectory() || identity.isSymbolicLink()) throw new Error("Invalid scratch directory");
  const tag = crypto.createHash("sha256").update([
    os.hostname(), path.resolve(directory), identity.dev, identity.ino, identity.birthtimeNs,
  ].join("/")).digest("hex").slice(0, 24);
  return { directory, identity, proof: path.join(directory, ".nomi-owner-" + tag), released: false };
}

async function register(directory: string): Promise<string> {
  const allocation = claim(directory, await fs.promises.lstat(directory, { bigint: true }));
  await fs.promises.mkdir(allocation.proof, { mode: 0o700 });
  allocations.set(directory, allocation);
  return directory;
}

export async function createUploadStagingDir(projectRoot: string): Promise<string> {
  const directory = stagingPath(projectRoot);
  await fs.promises.mkdir(directory, { mode: 0o700 });
  return register(directory);
}

export async function createPreviewScratchDir(): Promise<string> {
  return register(await fs.promises.mkdtemp(path.join(os.tmpdir(), "nomi-canvas-preview-")));
}

function identityAt(target: string, kind: "file" | "directory"): fs.BigIntStats | undefined {
  const stat = fs.lstatSync(target, { bigint: true, throwIfNoEntry: false });
  return stat && !stat.isSymbolicLink() && (kind === "file" ? stat.isFile() : stat.isDirectory()) ? stat : undefined;
}

function reserve(directory: string): fs.BigIntStats {
  fs.mkdirSync(directory, { mode: 0o700 });
  const identity = identityAt(directory, "directory");
  if (!identity) throw new Error("Invalid scratch directory");
  return identity;
}

export function createUploadStagingDirSync(projectRoot: string): string {
  const directory = stagingPath(projectRoot);
  const allocation = claim(directory, reserve(directory));
  reserve(allocation.proof);
  allocations.set(directory, allocation);
  return directory;
}

function sameDirectory({ directory, identity }: Allocation): boolean {
  const current = identityAt(directory, "directory");
  return !!current && sameFileIdentity(identity, current) && current.birthtimeNs === identity.birthtimeNs;
}

function activeScratch(directory: string): Allocation | undefined {
  const active = allocations.get(directory);
  return active && !active.released && sameDirectory(active) && identityAt(active.proof, "directory") ? active : undefined;
}

type HeldRename = Readonly<{ before: fs.BigIntStats; after: fs.BigIntStats }>;
export type VerifyStagedFile = (target: string, moved?: HeldRename) => void;

export const VIDEO_OUTPUT = "source-playable.mp4";

// An empty owner marker authorizes a later sweep. Withdraw it while the independent
// writer may still be alive, including the interval before FFmpeg creates its output.
export async function prepareVideoOutput(directory: string) {
  const active = activeScratch(directory);
  if (!active) throw new Error("Video scratch directory no longer owned");
  const file = path.join(directory, VIDEO_OUTPUT);
  const existing = await fs.promises.lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (existing) throw new Error("Video scratch output already exists");
  await fs.promises.rmdir(active.proof);
  if (!sameDirectory(active)) throw new Error("Video scratch directory changed");
  let writer: fs.BigIntStats | undefined;
  return {
    observe(owned?: fs.BigIntStats) {
      if (!writer && sameDirectory(active)) writer = owned ?? identityAt(file, "file");
    },
    async closed(piped = false) {
      if (allocations.get(directory) !== active || active.released || !sameDirectory(active)) throw new Error("Video scratch directory changed");
      const stat = identityAt(file, "file");
      if (piped && stat && !writer) throw new Error("Video scratch output was never opened by the import");
      // Size and modification time legitimately change while the encoder writes.
      if (writer && (!stat || !sameFileIdentity(writer, stat) || writer.birthtimeNs !== stat.birthtimeNs)) {
        throw new Error("Video scratch output changed while writing");
      }
      await fs.promises.mkdir(active.proof, { mode: 0o700 });
      if (stat) active.videoOutput = stat;
      return stat;
    },
    verify(target: string = file, moved?: HeldRename) {
      const valid = moved
        ? sameScratchFile(active.videoOutput, moved.before) && unchangedFile(target, moved.after)
        : unchangedFile(target, active.videoOutput);
      if (activeScratch(directory) !== active || !valid) throw new Error("Video scratch output changed");
    },
  };
}

// These names are ordinary photos outside this conversion. Claim each file exclusively,
// then retain its handle identity even if decoding failed or the path was replaced.
export async function writePhotoScratch<T>(
  directory: string, name: "photo.heic" | "pixels.rgba" | "photo.jpg",
  write: (file: string, handle: fs.promises.FileHandle) => Promise<T>,
): Promise<{ file: string; value: T; verify: VerifyStagedFile }> {
  const active = activeScratch(directory);
  if (!active) throw new Error("Photo scratch directory no longer owned");
  const claims = active.photoFiles ??= new Map<string, fs.BigIntStats>();
  const file = path.join(directory, name);
  const handle = await fs.promises.open(file, "wx+", 0o600);
  let value: T;
  try {
    value = await write(file, handle);
  } finally {
    // Windows 可能等写句柄关闭才公布最终修改时间。从原句柄留一份摘要。
    // 临时照片只在关闭后时间改变时重读。回滚已发布的文件则每次都比对内容。
    let writer: fs.BigIntStats;
    let digest: string | undefined;
    try {
      writer = await handle.stat({ bigint: true });
      if (process.platform === "win32") digest = (await hashSnapshot(handle)).hash;
    } finally { await handle.close(); }
    const closed = unchangedFile(file, writer) ? writer : digest && await closedWriteSnapshot(file, writer, digest);
    if (closed) claims.set(name, closed);
  }
  if (active !== activeScratch(directory) || !unchangedFile(file, claims.get(name))) {
    throw new Error("Photo scratch file no longer owned");
  }
  const written = claims.get(name);
  return { file, value, verify(target = file, moved) {
    const valid = moved
      ? sameScratchFile(written, moved.before) && unchangedFile(target, moved.after)
      : unchangedFile(target, written);
    if (activeScratch(directory) !== active || !valid) throw new Error("Photo scratch file no longer owned");
  } };
}

// Windows may publish the final mtime only when the write handle closes.
// Accept a late timestamp only after proving the file and the bytes still match.
export async function closedWriteSnapshot(file: string, writer: fs.BigIntStats, expected: string) {
  const closed = identityAt(file, "file");
  if (!closed || !sameFileIdentity(writer, closed) || writer.birthtimeNs !== closed.birthtimeNs || writer.size !== closed.size) return;
  if (writer.mtimeNs !== closed.mtimeNs && process.platform !== "win32") return;
  if ((await withAssetSource(file, undefined, closed, handle => hashSnapshot(handle))).hash === expected) return closed;
}

function unchangedFile(file: string, expected?: fs.BigIntStats): boolean {
  return sameScratchFile(expected, identityAt(file, "file"));
}

export function sameScratchFile(expected: fs.BigIntStats | undefined, current: fs.BigIntStats | undefined): boolean {
  return !!expected && !!current?.isFile() && sameFileIdentity(expected, current) && expected.birthtimeNs === current.birthtimeNs
    && expected.size === current.size && expected.mtimeNs === current.mtimeNs;
}

// Keep the last identity check adjacent to unlink, including retries after a sharing violation.
function unlinkOriginal(file: string, expected?: fs.BigIntStats): boolean {
  if (!unchangedFile(file, expected)) return false;
  fs.unlinkSync(file);
  return true;
}

function scan(directory: string, root = false): fs.Dirent[] {
  const entries = fs.readdirSync(directory, { withFileTypes: true });
  return root ? entries.filter(entry => entry.isDirectory() && OWNER.test(entry.name)) : entries;
}

// Only a failed unlink needs a durable retry claim. Keep this next to the owner marker:
// the old process can exit before the next sweep, and names alone do not identify its files.
function retryPath(allocation: Allocation, remaining: Map<string, fs.BigIntStats>): string {
  const digest = crypto.createHash("sha256").update(allocation.proof);
  for (const name of [...remaining.keys()].sort()) {
    const stat = remaining.get(name)!;
    digest.update(["", name, stat.dev, stat.ino, stat.birthtimeNs, stat.mtimeNs, stat.size].join("/"));
  }
  return path.join(allocation.directory, ".nomi-busy-" + digest.digest("hex").slice(0, 24));
}

// Only remove empty, owned directories. Never pass a discovered directory to recursive rm.
function retire(allocation: Allocation, replaced: boolean): void {
  const { directory, proof } = allocation;
  // Remove the general proof first. An interrupted retirement must not relax a retry.
  const targets = [proof];
  if (allocation.retryProof) targets.push(allocation.retryProof);
  if (!replaced) targets.push(directory);
  for (const target of targets) {
    if (!sameDirectory(allocation) || !identityAt(target, "directory")) return;
    try { fs.rmdirSync(target); }
    catch (error) {
      if (target === directory && sameDirectory(allocation) && !scan(directory).length) reserve(proof);
      throw error;
    }
  }
  allocations.delete(directory);
}

function clean(allocation: Allocation, entries: fs.Dirent[]): void {
  const { directory, proof, photoFiles } = allocation;
  const retry = entries.find(entry => entry.isDirectory() && /^\.nomi-busy-[a-f0-9]{24}$/.test(entry.name));
  const files = entries.filter(entry => entry !== retry && entry.name !== path.basename(proof));
  if (!sameDirectory(allocation) || !identityAt(proof, "directory") || scan(proof).length
    || files.some(entry => !entry.isFile() || !(photoFiles ? photoFiles.has(entry.name) : CONTENT.test(entry.name)))) {
    allocations.delete(directory);
    return;
  }
  // Capture all children before the first unlink. A deferred cleanup must retain this snapshot.
  if (!allocation.remaining) {
    const remaining = new Map<string, fs.BigIntStats>();
    for (const { name } of files) {
      // An old allocator PID does not establish ownership of a child encoder's output.
      // Only the writer's snapshot or a verified busy-retry digest can authorize unlink.
      const output = name === VIDEO_OUTPUT ? allocation.videoOutput : undefined;
      if (name === VIDEO_OUTPUT && !output && !retry) {
        allocations.delete(directory);
        return;
      }
      const stat = photoFiles ? photoFiles.get(name) : output ?? identityAt(path.join(directory, name), "file");
      if (!stat) return;
      remaining.set(name, stat);
    }
    allocation.remaining = remaining;
  }
  if (retry) {
    const expected = allocation.retryProof ?? retryPath(allocation, allocation.remaining);
    // A fresh process must prove that the remaining files still match the previous owner.
    if (retry.name !== path.basename(expected) || !identityAt(expected, "directory") || scan(expected).length) return;
    allocation.retryProof = expected;
  } else if (allocation.retryProof) return;
  for (const { name } of files) {
    if (!sameDirectory(allocation)) return;
    let removed: boolean;
    try {
      removed = unlinkOriginal(path.join(directory, name), allocation.remaining.get(name));
    } catch (error) {
      if (!allocation.retryProof && sameDirectory(allocation) && identityAt(proof, "directory")) {
        const pending = retryPath(allocation, allocation.remaining);
        try {
          reserve(pending);
          allocation.retryProof = pending;
        } catch {
          // Unable to record the children. Leave the files, withdraw our directory-only claim.
          retire(allocation, true);
        }
      }
      throw error;
    }
    if (!removed) {
      // Retire only our own proof so the replacement stays protected after this process exits.
      retire(allocation, true);
      return;
    }
    allocation.remaining.delete(name);
  }
  retire(allocation, false);
}

async function cleanAfterUse(allocation: Allocation): Promise<void> {
  if (!sameDirectory(allocation)) return;
  const entries = await fs.promises.readdir(allocation.directory, { withFileTypes: true });
  clean(allocation, entries);
}

function defer(directory: string, error: unknown): void {
  logWarn("assets", "scratch-cleanup-deferred", { name: path.basename(directory) }, error);
}

export async function removeScratchAfterUse(target: string): Promise<void> {
  const allocation = allocations.get(target);
  if (!allocation) return;
  try {
    await retryOnSharingViolationAsync(() => cleanAfterUse(allocation));
  } catch (error) {
    defer(target, error);
  } finally {
    allocation.released = true;
  }
}

export function removeScratchAfterUseSync(target: string): void {
  const allocation = allocations.get(target);
  try {
    if (allocation) retryOnSharingViolation(() => {
      if (sameDirectory(allocation)) clean(allocation, scan(target));
    });
    else if (!path.basename(target).startsWith(PREFIX)) {
      // moveAssetFile: the caller has just copied this one file across volumes.
      const source = identityAt(target, "file");
      if (source) retryOnSharingViolation(() => unlinkOriginal(target, source));
    }
  } catch (error) {
    defer(target, error);
  } finally {
    if (allocation) allocation.released = true;
  }
}

function confirmedDead(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid < 1 || pid > 0x7fffffff) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
}

function reclaim(root: string, name: string): Allocation | undefined {
  const match = OWNER.exec(name);
  if (!match) return;
  const directory = path.resolve(root, name);
  const pid = Number(match[1]);
  const own = allocations.get(directory);
  if (pid === process.pid) return own?.released && sameDirectory(own) ? own : undefined;
  if (!confirmedDead(pid)) return;
  const identity = identityAt(directory, "directory");
  if (!identity) return;
  const abandoned = claim(directory, identity);
  if (identityAt(abandoned.proof, "directory")) return abandoned;
}

export function reapAbandonedUploadStaging(projectRoot: string): void {
  let entries: fs.Dirent[];
  try { entries = scan(projectRoot, true); } catch { return; }
  for (const { name } of entries) {
    try {
      const allocation = reclaim(projectRoot, name);
      if (allocation) clean(allocation, scan(allocation.directory));
    } catch (error) { defer(name, error); }
  }
}

export async function sweepAbandonedUploadStaging(projectRoot: string): Promise<void> {
  let names: string[];
  try { names = await fs.promises.readdir(projectRoot); } catch { return; }
  for (const name of names) {
    try {
      const allocation = reclaim(projectRoot, name);
      if (allocation) await cleanAfterUse(allocation);
    } catch (error) { defer(name, error); }
  }
}
