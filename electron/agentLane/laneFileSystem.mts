// Conversations use the project's volume. POSIX modes are best effort on removable media.
import type { BigIntStats } from 'node:fs';
import { lstat, mkdir, open, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fsyncIfDurable } from '../durability.js';
import { applyLaneMode } from './laneWindowsAcl.mjs';
import { writeJsonBytesAtomicAsync } from '../jsonFile.js';
import type { LegacyArchiveProtection } from '../shared/agentLane/laneLegacyMigrationContract.js';

export const LANE_FILE_MODE = 0o600;
export const LANE_IDENTITY_ROOT = '/nomi-lane/';
export const LANE_DIR_MODE = 0o700;

class LaneSessionPermissionError extends Error {
  readonly code = 'permission_denied';
  constructor(cause?: unknown) {
    super('agent_lane_conversation_private_access', { cause });
    this.name = 'LaneSessionPermissionError';
  }
}

export function rethrowLaneAccessFailure(cause: unknown): void {
  const code = (cause as NodeJS.ErrnoException)?.code;
  if (code === 'EACCES' || code === 'EPERM' || code === 'ELOOP') throw new LaneSessionPermissionError(cause);
}

export async function ensureLaneSessionsRoot(directory: string): Promise<void> {
  await mkdir(directory, { recursive: true, mode: LANE_DIR_MODE });
  if (!(await lstat(directory)).isDirectory()) throw new LaneSessionPermissionError();
  await applyLaneMode(directory, LANE_DIR_MODE);
}

export async function hardenLaneSessionFile(path: string): Promise<void> {
  await applyLaneMode(path, LANE_FILE_MODE);
  await applyLaneMode(dirname(path), LANE_DIR_MODE);
}

export async function createPrivateLaneFile(path: string, contents: string): Promise<void> {
  await writeFile(path, contents, { flag: 'wx', mode: LANE_FILE_MODE });
  await hardenLaneSessionFile(path);
}

export async function readPrivateLaneFile(path: string): Promise<string | undefined> {
  return (await readPrivateLaneBytes(path))?.toString('utf8');
}

export async function readPrivateLaneBytes(path: string): Promise<Buffer | undefined> {
  try {
    if (!(await lstat(path)).isFile()) throw new LaneSessionPermissionError();
    return await readFile(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    rethrowLaneAccessFailure(error);
    throw error;
  }
}

// Use the project writer (atomically, same-directory rename, sharing retries). A v4 upgrade must
// not overwrite newer text received while staging. File numbers can change on the very first write.
export async function replacePrivateLaneFile(path: string, contents: string, original?: Buffer): Promise<void> {
  await writeJsonBytesAtomicAsync(path, Buffer.from(contents), {
    mode: LANE_FILE_MODE,
    beforeReplace: original === undefined ? undefined : async () => {
      if (!(await readPrivateLaneBytes(path))?.equals(original)) throw new LaneSessionPermissionError();
    },
  });
}

// The migration code verifies the complete staged bytes and the published archive before cleanup.
export const protectLegacyArchive = {
  directory: ensureLaneSessionsRoot,
  async file(_path, expected) {
    if (expected && !expected.isFile()) throw new LaneSessionPermissionError();
    return expected;
  },
  async stage(path, bytes, check) {
    const file = await open(path, 'wx', LANE_FILE_MODE);
    try {
      check();
      await file.writeFile(bytes);
      await applyLaneMode(file, 0o400);
      fsyncIfDurable(file.fd);
    } finally {
      await file.close();
    }
    return lstat(path, { bigint: true });
  },
} satisfies LegacyArchiveProtection<BigIntStats, Buffer>;
