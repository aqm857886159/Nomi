// New Windows conversations inherit the project directory's access rules, just like project.json.
// Keep existing permissions. POSIX transcripts and directories request 0600 and 0700.
import { randomUUID } from 'node:crypto';
import { constants, type BigIntStats } from 'node:fs';
import { chmod, lstat, mkdir, open, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fsyncIfDurable } from '../durability.js';
import { ignoreExpectedError } from '../shared/expectedError.js';
import { sameFileIdentity } from '../fileIdentity.js';
import { renameWithRetry } from '../jsonFile.js';
import type { LegacyArchiveProtection } from '../shared/agentLane/laneLegacyMigrationContract.js';

export const LANE_FILE_MODE = 0o600;
export const LANE_IDENTITY_ROOT = '/nomi-lane/';
export const LANE_DIR_MODE = 0o700;

// One owner per transcript. Reserve the path before opening, then remember the file Pi actually opened.
// Replacing a v4 file during upgrade is legitimate, so pin it only after migration.
export const openSessionPaths = new Map<string, BigIntStats | undefined>();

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

// Some volumes allow normal reads and writes but cannot apply a POSIX mode.
function modeUnavailable(error: unknown): void {
  ignoreExpectedError('lane-optional-permission-mode', error);
}

// Recovery can find two names for one archive. The caller still proves the exact pair and its bytes.
export const protectLegacyArchive = {
  async directory(path) {
    if (process.platform === 'win32') await ensureDirectory(path);
  },
  async file(path, expected) {
    if (!expected || process.platform !== 'win32') return expected;
    const current = await lstat(path, { bigint: true });
    if (!current.isFile() || !sameFileIdentity(expected, current) || current.nlink !== expected.nlink
      || current.size !== expected.size || current.mtimeMs !== expected.mtimeMs) throw new LaneSessionPermissionError();
    return current;
  },
  stage: (path, bytes, check) => createPrivateFile(path, bytes, { archiveGuard: check }),
} satisfies LegacyArchiveProtection<BigIntStats, Buffer>;

export function ensureLaneSessionsRoot(directory: string): Promise<void> {
  return ensureDirectory(directory);
}

async function ensureDirectory(directory: string): Promise<void> {
  try {
    await mkdir(directory, { recursive: true, mode: LANE_DIR_MODE });
    if (!(await lstat(directory)).isDirectory()) throw new LaneSessionPermissionError();
    if (process.platform !== 'win32') await chmod(directory, LANE_DIR_MODE).catch(modeUnavailable);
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

async function checkLaneSessionFile(path: string): Promise<BigIntStats> {
  const current = await namedFile(path);
  const held = openSessionPaths.get(path);
  if (!current || (held && !sameFileIdentity(held, current))) throw new LaneSessionPermissionError();
  return current;
}

/** Pi caches its manager. Check the active file again before a direct write or trace export. */
export async function verifyLaneSource(path: string): Promise<void> {
  if (process.platform === 'win32' && path) await checkLaneSessionFile(path);
}

export async function hardenLaneSessionFile(path: string): Promise<BigIntStats | undefined> {
  const info = await checkLaneSessionFile(path);
  if (process.platform === 'win32') return info;
  await chmod(path, LANE_FILE_MODE).catch(modeUnavailable);
  await chmod(dirname(path), LANE_DIR_MODE).catch(modeUnavailable);
}

async function discardOwned(path: string, owned: BigIntStats): Promise<void> {
  if (sameFileIdentity(owned, await namedFile(path))) await rm(path, { force: true });
}

/** Exclusive, empty file first. Verify the named file and the open handle before writing text. */
export function createPrivateLaneFile(path: string, contents: string): Promise<BigIntStats> {
  return createPrivateFile(path, contents);
}

async function createPrivateFile(
  path: string,
  contents: string | Buffer,
  { archiveGuard, replace }: { archiveGuard?: () => void; replace?: { path: string; prior: BigIntStats | undefined } } = {},
): Promise<BigIntStats> {
  const file = await open(path, 'wx', LANE_FILE_MODE).catch((error) => {
    rethrowLaneAccessFailure(error);
    throw error;
  });
  let owned: BigIntStats | undefined;
  let writingArchive = false;
  let complete = false;
  try {
    owned = await file.stat({ bigint: true });
    if (process.platform !== 'win32') await file.chmod(LANE_FILE_MODE).catch(modeUnavailable);
    if (archiveGuard) {
      if (owned.nlink !== 1n || owned.size !== 0n) throw new LaneSessionPermissionError();
      await protectLegacyArchive.file(path, owned);
      archiveGuard();
      writingArchive = true;
    } else if (!sameFileIdentity(owned, await checkLaneSessionFile(path))) throw new LaneSessionPermissionError();
    await file.writeFile(contents);
    if (archiveGuard) {
      await file.chmod(0o400).catch(modeUnavailable);
      fsyncIfDurable(file.fd);
    }
    if (replace?.prior) {
      if (!sameFileIdentity(replace.prior, await checkLaneSessionFile(replace.path))) throw new LaneSessionPermissionError();
    } else if (replace && await namedFile(replace.path)) throw new LaneSessionPermissionError();
    await verifyIdentity(path, owned);
    if (replace) {
      // exFAT may assign a new file ID on rename. Follow our still-open handle across publication.
      await renameWithRetry(path, replace.path);
      await verifyIdentity(replace.path, await file.stat({ bigint: true }));
    }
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
  await createPrivateFile(temporary, contents, { replace: { path, prior } });
}
