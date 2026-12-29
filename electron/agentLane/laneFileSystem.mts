// Sessions hold the creator's original text. Make the managed directory private before
// opening any output. The host owns Windows ACLs; POSIX keeps 0700/0600.
import { randomUUID } from 'node:crypto';
import { constants, type BigIntStats } from 'node:fs';
import { chmod, lstat, mkdir, open, rm } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import { fsyncIfDurable } from '../durability.js';
import { sameFileIdentity } from '../fileIdentity.js';
import { renameWithRetry } from '../jsonFile.js';
import type { LegacyArchiveProtection } from '../shared/agentLane/laneLegacyMigrationContract.js';
import { checkWindowsLanePath } from './laneWindowsAcl.mjs';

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

async function checkArchiveAccess(path: string, kind: 'directory' | 'file'): Promise<void> {
  if (process.platform !== 'win32') return;
  try {
    await checkWindowsLanePath(path, kind, 'legacy-archive');
  } catch (cause) {
    throw new LaneSessionPermissionError(cause);
  }
}

// Recovery can find two names for one archive. The caller still proves the exact pair and its bytes.
export const protectLegacyArchive = {
  directory: (path) => checkArchiveAccess(path, 'directory'),
  async file(path, expected) {
    if (!expected || process.platform !== 'win32') return expected;
    await checkArchiveAccess(path, 'file');
    const current = await lstat(path, { bigint: true });
    if (!current.isFile() || !sameFileIdentity(expected, current) || current.nlink !== expected.nlink
      || current.size !== expected.size || current.mtimeMs !== expected.mtimeMs) throw new LaneSessionPermissionError();
    return current;
  },
  stage: (path, bytes, check) => createPrivateFile(path, bytes, check),
} satisfies LegacyArchiveProtection<BigIntStats, Buffer>;

export async function ensureLaneSessionsRoot(directory: string): Promise<void> {
  try {
    if (process.platform === 'win32') {
      if (basename(directory) === 'agent-sessions' && basename(dirname(directory)) === '.nomi') {
        await mkdir(dirname(directory), { recursive: true });
      }
      await checkWindowsLanePath(directory, 'directory');
      return;
    }
    await mkdir(directory, { recursive: true, mode: LANE_DIR_MODE });
    if (!(await lstat(directory)).isDirectory()) throw new LaneSessionPermissionError();
    await chmod(directory, LANE_DIR_MODE);
  } catch (cause) {
    throw new LaneSessionPermissionError(cause);
  }
}

async function namedFile(path: string): Promise<BigIntStats | undefined> {
  try {
    const info = await lstat(path, { bigint: true });
    if (!info.isFile() || info.nlink !== 1n) throw new LaneSessionPermissionError();
    return info;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    rethrowLaneAccessFailure(error);
    throw error;
  }
}

async function verifyIdentity(path: string, expected: BigIntStats): Promise<void> {
  if (!sameFileIdentity(expected, await namedFile(path))) throw new LaneSessionPermissionError();
}

export async function checkLaneSessionFile(path: string): Promise<BigIntStats> {
  const info = await namedFile(path);
  if (!info) throw new LaneSessionPermissionError();
  if (process.platform === 'win32') {
    try {
      await checkWindowsLanePath(path, 'file');
      await verifyIdentity(path, info);
    } catch (cause) {
      throw new LaneSessionPermissionError(cause);
    }
  }
  return info;
}

/** Active managers can append synchronously. Existing files must be protected before hand-off. */
export async function hardenLaneSessionFile(path: string): Promise<void> {
  await checkLaneSessionFile(path);
  if (process.platform === 'win32') return;
  try {
    await chmod(path, LANE_FILE_MODE);
    await chmod(dirname(path), LANE_DIR_MODE);
  } catch (cause) {
    throw new LaneSessionPermissionError(cause);
  }
}

async function discardOwned(path: string, owned: BigIntStats): Promise<void> {
  if (sameFileIdentity(owned, await namedFile(path))) await rm(path, { force: true });
}

/** Exclusive, empty file first. Verify the inherited ACL and the open handle before writing text. */
export function createPrivateLaneFile(path: string, contents: string): Promise<BigIntStats> {
  return createPrivateFile(path, contents);
}

async function createPrivateFile(path: string, contents: string | Buffer, archiveGuard?: () => void): Promise<BigIntStats> {
  const file = await open(path, 'wx', LANE_FILE_MODE).catch((error) => {
    rethrowLaneAccessFailure(error);
    throw error;
  });
  let owned: BigIntStats | undefined;
  let writingArchive = false;
  let complete = false;
  try {
    owned = await file.stat({ bigint: true });
    if (process.platform !== 'win32') await file.chmod(LANE_FILE_MODE);
    if (archiveGuard) {
      if (owned.nlink !== 1n || owned.size !== 0n) throw new LaneSessionPermissionError();
      await protectLegacyArchive.file(path, owned);
      archiveGuard();
      writingArchive = true;
    } else if (!sameFileIdentity(owned, await checkLaneSessionFile(path))) throw new LaneSessionPermissionError();
    await file.writeFile(contents);
    if (archiveGuard) {
      await file.chmod(0o400);
      fsyncIfDurable(file.fd);
    }
    await verifyIdentity(path, owned);
    complete = true;
    return owned;
  } finally {
    await file.close();
    if (!complete && owned && !writingArchive) {
      archiveGuard?.();
      if (!archiveGuard || (await namedFile(path))?.size === 0n) await discardOwned(path, owned);
    }
  }
}

/** Reuse and replace only the same, single-linked file that was checked before reading. */
export async function readPrivateLaneFile(path: string): Promise<{ data: string; identity: BigIntStats } | undefined> {
  if (!await namedFile(path)) return undefined;
  const identity = await checkLaneSessionFile(path);
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    if (!sameFileIdentity(identity, await file.stat({ bigint: true }))) throw new LaneSessionPermissionError();
    const data = await file.readFile('utf8');
    await verifyIdentity(path, identity);
    return { data, identity };
  } finally {
    await file.close();
  }
}

export async function replacePrivateLaneFile(path: string, contents: string, prior?: BigIntStats): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`;
  const owned = await createPrivateLaneFile(temporary, contents);
  try {
    if (prior) {
      if (!sameFileIdentity(prior, await checkLaneSessionFile(path))) throw new LaneSessionPermissionError();
    } else if (await namedFile(path)) throw new LaneSessionPermissionError();
    await verifyIdentity(temporary, owned);
    await renameWithRetry(temporary, path);
  } catch (error) {
    await discardOwned(temporary, owned);
    throw error;
  }
  await verifyIdentity(path, owned);
}
