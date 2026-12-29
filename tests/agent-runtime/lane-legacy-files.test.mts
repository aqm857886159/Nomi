import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { protectLegacyArchive } from '../../electron/agentLane/laneFileSystem.mjs';
import { createLegacyFileAccess, withLegacyMigrationLock } from '../../electron/agentLane/laneLegacyFiles.js';
import { deferred } from './stage3ProbeHarness.mjs';

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'nomi-legacy-files-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const access = createLegacyFileAccess([root], protectLegacyArchive);
  access.directory(join(root, '.nomi'), true);
  return { root, access };
}

test('legacy migration accepts a linked project root but rejects links inside it', async t => {
  const { root } = await fixture(t);
  const project = join(root, 'project'); const alias = join(root, 'opened');
  const kind = process.platform === 'win32' ? 'junction' : 'dir';
  fs.mkdirSync(project); fs.symlinkSync(project, alias, kind);
  const access = createLegacyFileAccess([alias], protectLegacyArchive);
  await withLegacyMigrationLock(access, alias, async () => {
    const source = join(alias, '.nomi', 'source.json');
    const bytes = Buffer.from('saved before upgrade');
    fs.writeFileSync(source, bytes);
    const target = join(alias, '.nomi', 'legacy-archive', 'tx', 'copy');
    await access.archive(target, bytes);
    await access.remove(source, target, bytes);
    assert.deepEqual(fs.readFileSync(join(project, '.nomi', 'legacy-archive', 'tx', 'copy')), bytes);
    assert.equal(fs.existsSync(source), false);
    fs.symlinkSync(join(root, '.nomi'), join(alias, '.nomi', 'outside'), kind);
    await assert.rejects(() => access.archive(join(alias, '.nomi', 'outside', 'copy'), bytes));
    assert.deepEqual(fs.readdirSync(join(root, '.nomi')), []);
  });
});

test('archive checks staged bytes and a late destination before publication', async t => {
  const { root } = await fixture(t);
  const target = join(root, '.nomi', 'legacy-archive', 'tx', 'source.json');
  const bytes = Buffer.from('original');
  const access = createLegacyFileAccess([root], {
    ...protectLegacyArchive,
    async stage(partial, data, check) {
      const ready = await protectLegacyArchive.stage(partial, partial === target + '.partial' ? data : Buffer.from('modified'), check);
      if (partial === target + '.partial') fs.writeFileSync(target, 'arrived', { flag: 'wx' });
      return ready;
    },
  });
  await assert.rejects(() => access.archive(target + '.bad', bytes));
  assert.equal(fs.existsSync(target + '.bad'), false);
  await assert.rejects(() => access.archive(target, bytes));
  assert.equal(fs.readFileSync(target, 'utf8'), 'arrived');
});

test('source admission rejects symlink, hardlink and replaced parent directories without reading outside roots', { skip: process.platform === 'win32' ? 'Windows symlink privilege is not guaranteed for this POSIX identity fixture' : false }, async t => {
  const { root, access } = await fixture(t);
  const file = join(root, '.nomi', 'source.json'); const other = join(root, 'private.json');
  fs.writeFileSync(other, 'private'); fs.symlinkSync(other, file);
  assert.throws(() => access.read(file));
  fs.unlinkSync(file); fs.linkSync(other, file);
  assert.throws(() => access.read(file));
  fs.unlinkSync(file); fs.unlinkSync(other); fs.writeFileSync(file, 'owned');
  assert.equal(access.read(file)?.bytes.toString(), 'owned');
  fs.renameSync(join(root, '.nomi'), join(root, 'old'));
  fs.mkdirSync(join(root, '.nomi')); fs.writeFileSync(file, 'replacement');
  assert.throws(() => access.read(file));
  assert.throws(() => access.read(join(root, '..', 'outside.json')));
});

test('archive preserves exact bytes, refuses conflicts, and source removal rechecks bytes', async t => {
  const { root, access } = await fixture(t);
  t.mock.method(fs, 'linkSync', () => { throw Object.assign(new Error('no hard links'), { code: 'ENOTSUP' }); });
  const source = join(root, '.nomi', 'source.json'); const target = join(root, '.nomi', 'legacy-archive', 'tx', 'source.json');
  const bytes = Buffer.from('original\0bytes'); fs.writeFileSync(source, bytes);
  await access.archive(target, bytes);
  assert.deepEqual(access.read(target)?.bytes, bytes);
  assert.deepEqual(fs.readFileSync(source), bytes);
  await access.archive(target, bytes);
  await assert.rejects(() => access.archive(target, Buffer.from('other')));
  fs.writeFileSync(source, 'changed');
  await assert.rejects(() => access.remove(source, target, bytes));
  assert.equal(fs.readFileSync(source, 'utf8'), 'changed');
  fs.writeFileSync(source, bytes); await access.remove(source, target, bytes);
  assert.equal(fs.existsSync(source), false);
  assert.deepEqual(fs.readFileSync(target), bytes);
});

test('exclusive lock remains held through await, and live owners cannot be stolen', async t => {
  const { root, access } = await fixture(t);
  const entered = deferred(); const finish = deferred();
  const running = withLegacyMigrationLock(access, root, async () => { entered.resolve(); await finish.promise; });
  await entered.promise;
  try { await assert.rejects(() => withLegacyMigrationLock(access, root, async () => {})); }
  finally { finish.resolve(); await running; }
  await withLegacyMigrationLock(access, root, async () => {});
});

test('failure releases its own lock but never removes a replacement lock', async t => {
  const { root, access } = await fixture(t);
  await assert.rejects(() => withLegacyMigrationLock(access, root, async () => { throw new Error('fixture'); }));
  const lock = join(root, '.nomi', 'lane-legacy-migration.lock');
  assert.equal(fs.existsSync(lock), false);
  await assert.rejects(() => withLegacyMigrationLock(access, root, async () => {
    fs.renameSync(lock, `${lock}.old`); fs.writeFileSync(lock, 'replacement');
  }));
  assert.equal(fs.readFileSync(lock, 'utf8'), 'replacement');
});

test('archive resumes interrupted writes and publication, and never adopts unrelated partial bytes', async t => {
  const { root, access } = await fixture(t);
  const directory = join(root, '.nomi', 'legacy-archive', 'tx');
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const bytes = Buffer.from('complete archive');
  const partialWrite = join(directory, 'partial.json');
  fs.writeFileSync(`${partialWrite}.partial`, bytes.subarray(0, 5));
  await access.archive(partialWrite, bytes);
  assert.deepEqual(fs.readFileSync(partialWrite), bytes);
  await t.test('old interrupted hard-link publication is readable before it resumes', async st => {
    const target = join(directory, 'linked.json');
    fs.writeFileSync(target + '.partial', bytes, { mode: 0o400 });
    try { fs.linkSync(target + '.partial', target); }
    catch (error) {
      if (!['ENOTSUP', 'EOPNOTSUPP', 'EPERM', 'ENOSYS'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
      return st.skip('The old hard-link pair cannot exist on this volume');
    }
    assert.deepEqual(access.read(target)?.bytes, bytes);
    await access.archive(target, bytes);
    assert.equal(fs.statSync(target).nlink, 1);
    assert.equal(fs.existsSync(target + '.partial'), false);
  });
  const foreign = join(directory, 'foreign.json'); fs.writeFileSync(`${foreign}.partial`, 'not ours');
  await assert.rejects(() => access.archive(foreign, bytes));
  assert.equal(fs.readFileSync(`${foreign}.partial`, 'utf8'), 'not ours');
});

test('manifest update requires the exact previous bytes and rejects symlinked archive parents', { skip: process.platform === 'win32' ? 'Windows symlink privilege is not guaranteed for this POSIX identity fixture' : false }, async t => {
  const { root, access } = await fixture(t);
  const manifest = join(root, '.nomi', 'manifest.json');
  const previous = access.writeManifest(manifest, { phase: 1 }, undefined);
  access.writeManifest(manifest, { phase: 2 }, previous);
  assert.throws(() => access.writeManifest(manifest, { phase: 3 }, previous));
  assert.equal(JSON.parse(fs.readFileSync(manifest, 'utf8')).phase, 2);
  const outside = join(root, 'outside'); fs.mkdirSync(outside);
  fs.symlinkSync(outside, join(root, '.nomi', 'legacy-archive'));
  await assert.rejects(() => access.archive(join(root, '.nomi', 'legacy-archive', 'copy'), Buffer.from('no')));
  assert.deepEqual(fs.readdirSync(outside), []);
});

test('no source is removed without a distinct matching archive', async t => {
  const { root, access } = await fixture(t);
  const file = join(root, '.nomi', 'original'); const bytes = Buffer.from('preserve'); fs.writeFileSync(file, bytes);
  await assert.rejects(() => access.remove(file, file, bytes));
  await assert.rejects(() => access.remove(file, join(root, '.nomi', 'missing'), bytes));
  assert.deepEqual(fs.readFileSync(file), bytes);
});

test('dead-owner recovery has one winner; arbitrarily old live PID locks remain busy', async t => {
  const { root, access } = await fixture(t);
  const lock = join(root, '.nomi', 'lane-legacy-migration.lock');
  fs.writeFileSync(lock, JSON.stringify({ pid: process.pid })); fs.utimesSync(lock, 0, 0);
  await assert.rejects(() => withLegacyMigrationLock(access, root, async () => {}));
  fs.writeFileSync(lock, JSON.stringify({ pid: 99_999_999 }));
  const entered = deferred(); const finish = deferred();
  const first = withLegacyMigrationLock(access, root, async () => { entered.resolve(); await finish.promise; });
  await entered.promise;
  try { await assert.rejects(() => withLegacyMigrationLock(access, root, async () => {})); }
  finally { finish.resolve(); await first; }
  assert.equal(fs.existsSync(lock), false);
});
