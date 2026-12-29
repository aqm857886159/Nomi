import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { ignoreExpectedError } from '../shared/expectedError';
import { dirname, join, relative, resolve, sep } from 'node:path';
// 目录 fsync 只许走 durability 的唯一实现：Windows 上 fsync 只读目录句柄会抛 EPERM，平台不支持码只在那里判一次
// （docs/fixes/2026-09-03-windows-directory-fsync-barrier.root-cause.json；electron/durability.test.ts 的类级测试拦新副本）
import { fsyncDirectoryIfDurable, fsyncIfDurable } from '../durability';
import { lstatIfPresent as stat, sameFileAtPath as sameIdentity, readRegularFile as readRegular } from '../fileIdentity';
import { renameSyncOnce, writeJsonFileAtomic } from '../jsonFile';
import type { LegacyArchiveProtection } from '../shared/agentLane/laneLegacyMigrationContract';

function fail(): never { throw new Error('legacy-file-identity-or-content-changed'); }

/** roots are captured main-process project/userData directories, never renderer paths. */
export function createLegacyFileAccess(inputRoots: readonly string[], protectArchive: LegacyArchiveProtection<fs.BigIntStats, Buffer>) {
  const roots = inputRoots.map(root => resolve(root));
  const directories = new Map<string, fs.BigIntStats>();
  // A user-selected root may be a mounted link. Pin only the directories inside it.
  function check(): void {
    for (const [path, identity] of directories) {
      const current = stat(path);
      if (!sameIdentity(identity, current) || !current?.isDirectory()) fail();
    }
  }
  function directory(path: string, create = false): boolean {
    check();
    const absolute = resolve(path);
    const root = roots.find(root => absolute === root || absolute.startsWith(root + sep));
    if (!root) fail();
    let current = root;
    for (const segment of relative(root, absolute).split(sep).filter(Boolean)) {
      current = join(current, segment);
      let identity = stat(current);
      if (!identity && create) { fs.mkdirSync(current, { mode: 0o700 }); identity = stat(current); }
      if (!identity) return false;
      if (!identity.isDirectory() || identity.isSymbolicLink()) fail();
      const previous = directories.get(current);
      if (previous && !sameIdentity(previous, identity)) fail();
      directories.set(current, identity);
      if (create && process.platform !== 'win32' && (identity.mode & 0o777n) !== 0o700n) {
        const fd = fs.openSync(current, fs.constants.O_RDONLY | (fs.constants.O_DIRECTORY ?? 0) | (fs.constants.O_NOFOLLOW ?? 0));
        try {
          if (!sameIdentity(identity, fs.fstatSync(fd, { bigint: true }))) fail();
          try { fs.fchmodSync(fd, 0o700); }
          catch (error) { ignoreExpectedError('lane-optional-permission-mode', error); }
        } finally { fs.closeSync(fd); }
      }
    }
    check(); return true;
  }
  function read(path: string): ReturnType<typeof readRegular> {
    path = resolve(path);
    if (!directory(dirname(path))) return;
    // Old builds could stop between linking the archive and removing its staging name.
    // The migration reads this exact pair for its manifest hash check before archive() resumes.
    const inArchive = !path.endsWith('.partial') && roots.some(root => dirname(dirname(path)) === join(root, '.nomi', 'legacy-archive'));
    const published = inArchive ? stat(path) : undefined;
    const paired = published?.nlink === 2n && sameIdentity(published, stat(path + '.partial'));
    const result = readRegular(path, paired ? 2 : 1);
    check(); return result;
  }
  async function archive(path: string, bytes: Buffer): Promise<void> {
    path = resolve(path);
    directory(dirname(path), process.platform !== 'win32');
    await protectArchive.directory(dirname(path));
    if (!directory(dirname(path))) fail();
    const partial = `${path}.partial`;
    await protectArchive.file(path, stat(path));
    await protectArchive.file(partial, stat(partial));
    const existing = read(path);
    if (existing) {
      if (!existing.bytes.equals(bytes)) fail();
      if (existing.identity.nlink === 2n) {
        if (!sameIdentity(existing.identity, stat(partial))) fail();
        fs.unlinkSync(partial); fsyncDirectoryIfDurable(dirname(path));
      }
      return;
    }
    const abandoned = read(partial);
    if (abandoned) {
      // Only a prefix of this exact archive can be a prior interrupted write.
      if (!bytes.subarray(0, abandoned.bytes.length).equals(abandoned.bytes)) fail();
      check(); if (!sameIdentity(abandoned.identity, stat(partial))) fail(); fs.unlinkSync(partial);
    }
    await protectArchive.stage(partial, bytes, check);
    // Under the migration lock, keep the last destination check and rename synchronous.
    // exFAT cannot hard-link and may renumber a file as it is written or renamed.
    if (!read(partial)?.bytes.equals(bytes) || stat(path)) fail();
    renameSyncOnce(partial, path); fsyncDirectoryIfDurable(dirname(path));
    if (!read(path)?.bytes.equals(bytes)) fail();
  }
  async function remove(path: string, archivedPath: string, bytes: Buffer): Promise<void> {
    path = resolve(path); archivedPath = resolve(archivedPath);
    if (!directory(dirname(archivedPath)) || !await protectArchive.file(archivedPath, stat(archivedPath))) fail();
    const archived = read(archivedPath);
    if (path === archivedPath || archived?.identity.nlink !== 1n || !archived.bytes.equals(bytes)) fail();
    const source = read(path);
    if (!source) return;
    if (!source.bytes.equals(bytes)) fail();
    check(); const current = stat(path);
    if (!sameIdentity(source.identity, current) || current?.nlink !== 1n
      || current.size !== source.identity.size || current.mtimeMs !== source.identity.mtimeMs) fail();
    fs.unlinkSync(path); fsyncDirectoryIfDurable(dirname(path));
  }
  function writeManifest(path: string, value: unknown, expected: Buffer | undefined): Buffer {
    path = resolve(path);
    directory(dirname(path), true);
    const previous = read(path)?.bytes;
    if (previous ? !expected?.equals(previous) : expected !== undefined) fail();
    writeJsonFileAtomic(path, value, { mode: 0o600 }); check();
    return read(path)!.bytes;
  }
  return { directory, check, read, archive, remove, writeManifest };
}
export async function withLegacyMigrationLock<T>(access: ReturnType<typeof createLegacyFileAccess>, root: string, run: () => Promise<T>): Promise<T> {
  const lock = join(resolve(root), '.nomi', 'lane-legacy-migration.lock');
  access.directory(dirname(lock), true);
  const existing = access.read(lock);
  if (existing) {
    let pid = 0;
    try { const raw = JSON.parse(existing.bytes.toString()); if (Number.isSafeInteger(raw.pid) && raw.pid > 0) pid = raw.pid; }
    catch { /* old plain lock: only the age rule below can establish abandonment */ }
    let stale = pid === 0 && Date.now() - Number(existing.identity.mtimeMs) >= 5 * 60_000;
    if (pid) {
      try { process.kill(pid, 0); }
      catch (error) { stale = (error as NodeJS.ErrnoException).code === 'ESRCH'; }
    }
    if (!stale) throw new Error('legacy-migration-busy');
    access.check(); if (!sameIdentity(existing.identity, stat(lock))) fail(); fs.unlinkSync(lock);
  }
  // No await between stale-owner comparison, removal and O_EXCL acquisition.
  // The app's single-instance owner and this process's admission serialize recovery.
  const owner = Buffer.from(JSON.stringify({ pid: process.pid, nonce: randomUUID() }));
  const fd = fs.openSync(lock, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o600);
  let written = false;
  try {
    try { fs.writeFileSync(fd, owner); written = true; fsyncIfDurable(fd); }
    finally { fs.closeSync(fd); }
    return await run();
  } finally {
    if (written) {
      if (!access.read(lock)?.bytes.equals(owner)) fail();
      fs.unlinkSync(lock); fsyncDirectoryIfDurable(dirname(lock));
    }
  }
}
