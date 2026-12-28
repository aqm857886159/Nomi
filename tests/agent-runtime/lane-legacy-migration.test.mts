import assert from 'node:assert/strict';
import fs from 'node:fs';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';
import { ensureLaneSessionsRoot, protectLegacyArchive } from '../../electron/agentLane/laneFileSystem.mjs';
import { migrateLaneLegacy } from '../../electron/agentLane/laneLegacyMigration.mjs';
import { openLaneHistory } from '../../electron/agentLane/laneHistory.mjs';
import { addFixtureGrant, assertWindowsArchive } from './laneAclFixture.mjs';
import { deleteLaneSession } from '../../electron/agentLane/laneSession.mjs';
import { openLegacyImportLane } from '../../electron/agentLane/laneLegacyImportLane.mjs';

const binding = { projectId: 'fixture', immutableProjectUuid: '12345678-1234-4234-8234-123456789abc', projectGeneration: 1 };
const labels = { summaryPrefix: 'Legacy summary: ', unverifiedToolResult: 'Legacy outcome unverified.' };
async function makeMigrationRoot(t: TestContext, prefix: string) {
  const root = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

async function fixture(t: TestContext) {
  const root = await makeMigrationRoot(t, 'nomi-migration-');
  const projectDir = join(root, 'project'); const userDataDir = join(root, 'userdata');
  fs.mkdirSync(join(projectDir, '.nomi'), { recursive: true }); fs.mkdirSync(userDataDir);
  const source = join(projectDir, '.nomi', 'agent-session.json');
  const bytes = Buffer.from(JSON.stringify({ sessions: { a: [
    { role: 'user', content: 'first' }, { role: 'assistant', content: 'second' },
  ] } }));
  fs.writeFileSync(source, bytes);
  const receipt = join(projectDir, '.nomi', 'project-agent-proposal-receipt.json'); fs.writeFileSync(receipt, 'G5 sentinel');
  return { projectDir, userDataDir, binding, labels: () => labels, locale: 'en' as const, source, bytes, receipt };
}

test('migration archives exact source bytes, imports once and never revives a user-deleted lane', async t => {
  const options = await fixture(t);
  const result = await migrateLaneLegacy(options);
  assert.equal(result.conversations, 1); assert.equal(result.sourceItems, 2);
  assert.equal(fs.existsSync(options.source), false);
  const manifest = JSON.parse(fs.readFileSync(join(options.projectDir, '.nomi', 'lane-legacy-migration.json'), 'utf8'));
  assert.equal(manifest.phase, 'completed');
  const archive = join(options.projectDir, '.nomi', 'legacy-archive', manifest.transactionId, 'agent-chat-v2.json');
  assert.deepEqual(fs.readFileSync(archive), options.bytes);
  if (process.platform === 'win32') assertWindowsArchive(options.projectDir, [archive]);
  const laneName = manifest.targets[0].laneName;
  const lane = await openLaneHistory({ projectDir: options.projectDir, laneName });
  try { assert.deepEqual(lane.projection().parts.filter(part => part.kind !== 'host-note').map(part => 'text' in part ? part.text : ''), ['first', 'second']); }
  finally { await lane.close(); }
  await deleteLaneSession(options.projectDir, laneName);
  assert.deepEqual(await migrateLaneLegacy(options), result);
  assert.equal(fs.readFileSync(options.receipt, 'utf8'), 'G5 sentinel');
});

test('Windows refuses a legacy archive with inherited permissions before publishing or migrating', { skip: process.platform !== 'win32' }, async t => {
  const options = await fixture(t);
  const nomi = join(options.projectDir, '.nomi');
  const root = join(nomi, 'legacy-archive');
  fs.mkdirSync(root);
  const before = fs.readdirSync(nomi, { recursive: true }).map(String).sort();
  await assert.rejects(migrateLaneLegacy(options), { code: 'permission_denied' });
  assert.deepEqual(fs.readdirSync(nomi, { recursive: true }).map(String).sort(), before);
  assert.deepEqual(fs.readFileSync(options.source), options.bytes);
  assert.equal(fs.readFileSync(options.receipt, 'utf8'), 'G5 sentinel');
});

test('Windows rechecks the verified archive before removing the original conversation', { skip: process.platform !== 'win32' }, async t => {
  const options = await fixture(t);
  const nomi = join(options.projectDir, '.nomi');
  const manifest = () => JSON.parse(fs.readFileSync(join(nomi, 'lane-legacy-migration.json'), 'utf8'));
  let directory = '';
  await assert.rejects(migrateLaneLegacy({ ...options, checkpoint: async stage => {
    if (stage !== 'verified') return;
    directory = join(nomi, 'legacy-archive', manifest().transactionId);
    addFixtureGrant(directory);
  } }), { code: 'permission_denied' });
  assert.equal(manifest().phase, 'verified');
  assert.deepEqual(fs.readFileSync(options.source), options.bytes);
  assert.deepEqual(fs.readFileSync(join(directory, 'agent-chat-v2.json')), options.bytes);
  assert.equal(fs.readFileSync(options.receipt, 'utf8'), 'G5 sentinel');
});

test('each interrupted append resumes only the committed prefix without duplicating source items', async t => {
  for (const boundary of [0, 1, 2, 3]) await t.test(`append ${boundary}`, async st => {
    const options = await fixture(st); let calls = 0;
    await assert.rejects(() => migrateLaneLegacy({ ...options, checkpoint: async stage => {
      if (stage === 'append' && calls++ === boundary) throw new Error('injected-stop');
    } }));
    assert.deepEqual(fs.readFileSync(options.source), options.bytes);
    const result = await migrateLaneLegacy(options);
    assert.equal(result.conversations, 1);
    const manifest = JSON.parse(fs.readFileSync(join(options.projectDir, '.nomi', 'lane-legacy-migration.json'), 'utf8'));
    const lane = await openLaneHistory({ projectDir: options.projectDir, laneName: manifest.targets[0].laneName });
    try { assert.equal(lane.projection().parts.filter(part => part.kind !== 'host-note').length, 2); }
    finally { await lane.close(); }
  });
});

test('source changes after verified import stop cleanup and retain both source and archive', async t => {
  const options = await fixture(t);
  await assert.rejects(() => migrateLaneLegacy({ ...options, checkpoint: async stage => {
    if (stage === 'verified') fs.writeFileSync(options.source, 'new source');
  } }));
  assert.equal(fs.readFileSync(options.source, 'utf8'), 'new source');
  assert.equal(fs.readFileSync(options.receipt, 'utf8'), 'G5 sentinel');
});

test('verified-phase recovery rejects a changed target before moving sources', async t => {
  const options = await fixture(t);
  await assert.rejects(() => migrateLaneLegacy({ ...options, checkpoint: async stage => {
    if (stage === 'verified') throw new Error('injected-stop');
  } }));
  const manifest = JSON.parse(fs.readFileSync(join(options.projectDir, '.nomi', 'lane-legacy-migration.json'), 'utf8'));
  const target = manifest.targets[0];
  const lane = await openLegacyImportLane(options.projectDir, target.laneName, target.sessionId);
  try { await lane.appendCustomEntry('foreign-entry', {}); } finally { await lane.close(); }
  await assert.rejects(() => migrateLaneLegacy(options), /legacy-migration-evidence-mismatch/);
  assert.deepEqual(fs.readFileSync(options.source), options.bytes);
});

test('archive, verification and each cleanup boundary resume without loss', async t => {
  for (const stage of ['prepared', 'archived', 'cold-verified', 'verified', 'cleanup']) {
    for (let boundary = 0; boundary < 1; boundary++) {
      await t.test(`${stage} ${boundary}`, async st => {
        const options = await fixture(st); let calls = 0;
        await assert.rejects(() => migrateLaneLegacy({ ...options, checkpoint: async current => {
          if (current === stage && calls++ === boundary) throw new Error('injected-stop');
        } }));
        assert.equal((await migrateLaneLegacy(options)).parts, 2);
        assert.equal(fs.readFileSync(options.receipt, 'utf8'), 'G5 sentinel');
      });
    }
  }
});

test('concurrent workspace openers share admission through asynchronous append', async t => {
  const options = await fixture(t);
  let release!: () => void; let entered!: () => void;
  const enteredPromise = new Promise<void>(resolve => { entered = resolve; });
  const held = new Promise<void>(resolve => { release = resolve; });
  let secondEntered = false;
  const first = migrateLaneLegacy({ ...options, checkpoint: async stage => {
    if (stage === 'prepared') { entered(); await held; }
  } });
  await enteredPromise;
  const second = migrateLaneLegacy({ ...options, checkpoint: async () => { secondEntered = true; } });
  await Promise.resolve(); assert.equal(secondEntered, false);
  release();
  assert.deepEqual(await second, await first);
  assert.equal(secondEntered, false); // completed fast path, no second import
});

test('linked archive and foreign target prefixes fail closed', async t => {
  for (const change of ['linked-archive', 'foreign-prefix']) await t.test(change, async st => {
    const options = await fixture(st);
    await assert.rejects(() => migrateLaneLegacy({ ...options, checkpoint: async stage => {
      if (stage === 'archived') throw new Error('injected-stop');
    } }));
    const manifest = JSON.parse(fs.readFileSync(join(options.projectDir, '.nomi', 'lane-legacy-migration.json'), 'utf8'));
    if (change === 'linked-archive') {
      const archive = join(options.projectDir, '.nomi', 'legacy-archive', manifest.transactionId, 'agent-chat-v2.json');
      fs.linkSync(archive, join(options.projectDir, 'foreign-link'));
    }
    if (change === 'foreign-prefix') {
      const target = manifest.targets[0];
      const lane = await openLegacyImportLane(options.projectDir, target.laneName, target.sessionId);
      try { await lane.appendCustomEntry('foreign', {}); } finally { await lane.close(); }
    }
    await assert.rejects(() => migrateLaneLegacy(options));
    assert.deepEqual(fs.readFileSync(options.source), options.bytes);
    assert.equal(fs.readFileSync(options.receipt, 'utf8'), 'G5 sentinel');
  });
});

test('first import selects the first source conversation, preserving an existing workspace choice', async t => {
  for (const existing of [false, true]) await t.test(String(existing), async st => {
    const options = await fixture(st);
    fs.writeFileSync(options.source, JSON.stringify({ sessions: {
      first: [{ role: 'user', content: 'one' }], last: [{ role: 'user', content: 'two' }],
    } }));
    const selection = join(options.projectDir, '.nomi', 'agent-workspace.json');
    const saved = { laneName: 'existing', sessionId: '22345678-1234-4234-8234-123456789abc' };
    if (existing) fs.writeFileSync(selection, JSON.stringify(saved));
    await migrateLaneLegacy(options);
    const manifest = JSON.parse(fs.readFileSync(join(options.projectDir, '.nomi', 'lane-legacy-migration.json'), 'utf8'));
    assert.deepEqual(JSON.parse(fs.readFileSync(selection, 'utf8')), existing ? saved
      : { laneName: manifest.targets[0].laneName, sessionId: manifest.targets[0].sessionId });
  });
});

test('opening a project with nothing (left) to migrate is a pure read: no lock file, no write, even while another opener holds the lock', async t => {
  const options = await fixture(t);
  const nomi = join(options.projectDir, '.nomi');
  const lock = join(nomi, 'lane-legacy-migration.lock');
  const listing = () => fs.readdirSync(nomi, { recursive: true }).map(String).sort();
  // 1) 迁完之后再打开：清单是 completed，答案只从清单读。
  const migrated = await migrateLaneLegacy(options);
  // 一把活着的锁（本进程 pid）：加锁流程会立刻 legacy-migration-busy；无锁终态检查不该碰它。
  fs.writeFileSync(lock, JSON.stringify({ pid: process.pid }));
  const before = listing();
  assert.deepEqual(await migrateLaneLegacy(options), migrated);
  assert.deepEqual(listing(), before);
  fs.unlinkSync(lock);
  // 2) 从来没有旧版对话的项目：没有清单、没有源文件。
  const fresh = await fixture(t);
  fs.unlinkSync(fresh.source);
  const freshNomi = join(fresh.projectDir, '.nomi');
  fs.writeFileSync(join(freshNomi, 'lane-legacy-migration.lock'), JSON.stringify({ pid: process.pid }));
  const freshBefore = fs.readdirSync(freshNomi).sort();
  assert.deepEqual(await migrateLaneLegacy(fresh), { projects: 0, sourceFiles: 0, conversations: 0, sourceItems: 0, parts: 0, archivedOnlyConversations: 0 });
  assert.deepEqual(fs.readdirSync(freshNomi).sort(), freshBefore);
  // 3) 有源文件还没迁：仍然走加锁流程（这把活锁把它拦成 busy，证明没被无锁检查放过去）。
  const pending = await fixture(t);
  fs.writeFileSync(join(pending.projectDir, '.nomi', 'lane-legacy-migration.lock'), JSON.stringify({ pid: process.pid }));
  await assert.rejects(() => migrateLaneLegacy(pending), /legacy-migration-busy/);
});

const V0251_FIXTURE = resolve('tests/fixtures/old-user-data/projects/v0.25.1-legacy-migration');
const v0251Binding = { projectId: 'fixture-v0251-migration', immutableProjectUuid: '12345678-1234-4234-8234-123456789abc', projectGeneration: 1 };
const v0251OtherBinding = { projectId: 'other-project', immutableProjectUuid: '87654321-1234-4234-8234-123456789abc', projectGeneration: 1 };

function restoreV0251Modes(nomiDir: string): void {
  if (process.platform === 'win32') return;
  fs.chmodSync(nomiDir, 0o700);
  for (const entry of fs.readdirSync(nomiDir, { withFileTypes: true })) {
    const full = join(nomiDir, entry.name);
    if (entry.isDirectory()) {
      fs.chmodSync(full, 0o700);
      for (const child of fs.readdirSync(full, { withFileTypes: true })) {
        const childPath = join(full, child.name);
        if (child.isDirectory()) {
          fs.chmodSync(childPath, 0o700);
          for (const leaf of fs.readdirSync(childPath, { withFileTypes: true })) {
            const leafPath = join(childPath, leaf.name);
            if (leaf.isFile()) fs.chmodSync(leafPath, entry.name === 'legacy-archive' ? 0o400 : 0o600);
          }
        } else if (child.isFile()) {
          fs.chmodSync(childPath, entry.name === 'legacy-archive' ? 0o400 : 0o600);
        }
      }
    } else if (entry.isFile() && (entry.name === 'lane-legacy-migration.json' || entry.name === 'agent-workspace.json')) {
      fs.chmodSync(full, 0o600);
    }
  }
}

async function copyV0251Stage(t: TestContext, stage: 'prepared' | 'verified' | 'completed', privateCopy = true) {
  const root = await makeMigrationRoot(t, `nomi-v0251-${stage}-`);
  const projectDir = join(root, 'project');
  const userDataDir = join(root, 'userData');
  // Create the writable fixture's managed roots BEFORE copying. Do not change the original fixture or its ACLs.
  if (process.platform === 'win32' && stage !== 'completed' && privateCopy) {
    const nomi = join(projectDir, '.nomi');
    fs.mkdirSync(nomi, { recursive: true });
    await protectLegacyArchive(join(nomi, 'legacy-archive'), 'directory');
    if (stage === 'verified') await ensureLaneSessionsRoot(join(nomi, 'agent-sessions'));
  }
  await cp(join(V0251_FIXTURE, stage, 'project'), projectDir, { recursive: true });
  restoreV0251Modes(join(projectDir, '.nomi'));
  fs.mkdirSync(userDataDir, { recursive: true });
  return { projectDir, userDataDir, binding: v0251Binding, labels: () => labels, locale: 'en' as const };
}

test('an ordinary Windows copy of a prepared v0.25.1 archive remains intact on refusal', { skip: process.platform !== 'win32' }, async t => {
  const options = await copyV0251Stage(t, 'prepared', false);
  const nomi = join(options.projectDir, '.nomi');
  const manifestPath = join(nomi, 'lane-legacy-migration.json');
  const archive = join(nomi, 'legacy-archive', JSON.parse(fs.readFileSync(manifestPath, 'utf8')).transactionId, 'agent-chat-v2.json');
  const files = [manifestPath, archive, join(nomi, 'agent-session.json')];
  const before = files.map(file => fs.readFileSync(file));
  await assert.rejects(migrateLaneLegacy(options), { code: 'permission_denied' });
  assert.deepEqual(files.map(file => fs.readFileSync(file)), before);
  assert.equal(fs.existsSync(join(nomi, 'agent-sessions')), false);
});

test('real v0.25.1 5-source completed manifest returns immediately without re-migrating or writing', async t => {
  const options = await copyV0251Stage(t, 'completed');
  const nomi = join(options.projectDir, '.nomi');
  const lock = join(nomi, 'lane-legacy-migration.lock');
  fs.writeFileSync(lock, JSON.stringify({ pid: process.pid }));
  const before = fs.readdirSync(nomi, { recursive: true }).map(String).sort();
  const counts = await migrateLaneLegacy(options);
  assert.deepEqual(counts, { projects: 1, sourceFiles: 1, conversations: 1, sourceItems: 2, parts: 2, archivedOnlyConversations: 0 });
  assert.deepEqual(fs.readdirSync(nomi, { recursive: true }).map(String).sort(), before);
  const manifest = JSON.parse(fs.readFileSync(join(nomi, 'lane-legacy-migration.json'), 'utf8'));
  const lane = await openLaneHistory({ projectDir: options.projectDir, laneName: manifest.targets[0].laneName });
  try {
    assert.deepEqual(lane.projection().parts.filter(part => part.kind !== 'host-note').map(part => 'text' in part ? part.text : ''),
      ['Hello from v0.25.1', 'Saved before upgrade']);
  } finally { await lane.close(); }
});

test('real v0.25.1 5-source prepared and verified manifests resume by source id and skip absent dropped sources', async t => {
  for (const stage of ['prepared', 'verified'] as const) await t.test(stage, async st => {
    const options = await copyV0251Stage(st, stage);
    const counts = await migrateLaneLegacy(options);
    assert.deepEqual(counts, { projects: 1, sourceFiles: 1, conversations: 1, sourceItems: 2, parts: 2, archivedOnlyConversations: 0 });
    const nomi = join(options.projectDir, '.nomi');
    assert.equal(fs.existsSync(join(nomi, 'agent-session.json')), false);
    const manifest = JSON.parse(fs.readFileSync(join(nomi, 'lane-legacy-migration.json'), 'utf8'));
    assert.equal(manifest.phase, 'completed');
    const lane = await openLaneHistory({ projectDir: options.projectDir, laneName: manifest.targets[0].laneName });
    try {
      assert.deepEqual(lane.projection().parts.filter(part => part.kind !== 'host-note').map(part => 'text' in part ? part.text : ''),
        ['Hello from v0.25.1', 'Saved before upgrade']);
    } finally { await lane.close(); }
  });
});

test('extra legacy fields such as archiveStamp do not break completed or half-migrated manifest parsing', async t => {
  for (const stage of ['completed', 'prepared'] as const) await t.test(stage, async st => {
    const options = await copyV0251Stage(st, stage);
    const file = join(options.projectDir, '.nomi', 'lane-legacy-migration.json');
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    raw.legacyExtraField = 'from-older-release';
    raw.sources[1].archiveStamp = '2026_09_01T00_00_00_000Z';
    fs.writeFileSync(file, JSON.stringify(raw, null, 2));
    const counts = await migrateLaneLegacy(options);
    assert.equal(counts.conversations, 1);
    assert.equal(counts.parts, 2);
  });
});

test('legacy v0.25.1 manifests still reject swapped project identity, tampered archive bytes, and invalid source lists', async t => {
  for (const stage of ['completed', 'prepared', 'verified'] as const) await t.test(`swapped-binding-${stage}`, async st => {
    const options = await copyV0251Stage(st, stage);
    await assert.rejects(() => migrateLaneLegacy({ ...options, binding: v0251OtherBinding }), /legacy-migration-evidence-mismatch/);
  });
  for (const stage of ['prepared', 'verified'] as const) await t.test(`tampered-archive-${stage}`, async st => {
    const options = await copyV0251Stage(st, stage);
    const nomi = join(options.projectDir, '.nomi');
    const manifest = JSON.parse(fs.readFileSync(join(nomi, 'lane-legacy-migration.json'), 'utf8'));
    const archive = join(nomi, 'legacy-archive', manifest.transactionId, 'agent-chat-v2.json');
    const source = join(options.projectDir, '.nomi', 'agent-session.json');
    const originalSource = fs.readFileSync(source);
    fs.chmodSync(archive, 0o600);
    fs.writeFileSync(archive, '{"sessions":{"history":[{"role":"user","content":"tampered"}]}}');
    await assert.rejects(() => migrateLaneLegacy(options), /legacy-migration-evidence-mismatch/);
    assert.deepEqual(fs.readFileSync(source), originalSource);
  });
  await t.test('non-null-unknown-source-rejected', async st => {
    const options = await copyV0251Stage(st, 'prepared');
    const file = join(options.projectDir, '.nomi', 'lane-legacy-migration.json');
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    raw.sources[0].hash = 'a'.repeat(64);
    fs.writeFileSync(file, JSON.stringify(raw, null, 2));
    await assert.rejects(() => migrateLaneLegacy(options), /legacy-migration-evidence-mismatch/);
  });
  await t.test('duplicate-source-id-rejected', async st => {
    const options = await copyV0251Stage(st, 'prepared');
    const file = join(options.projectDir, '.nomi', 'lane-legacy-migration.json');
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    raw.sources.push({ id: 'agent-chat-v2', hash: null });
    fs.writeFileSync(file, JSON.stringify(raw, null, 2));
    await assert.rejects(() => migrateLaneLegacy(options), /legacy-migration-evidence-mismatch/);
  });
  await t.test('missing-known-source-rejected', async st => {
    const options = await copyV0251Stage(st, 'prepared');
    const file = join(options.projectDir, '.nomi', 'lane-legacy-migration.json');
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    raw.sources = raw.sources.filter((s: { id: string }) => s.id !== 'agent-chat-v2');
    fs.writeFileSync(file, JSON.stringify(raw, null, 2));
    await assert.rejects(() => migrateLaneLegacy(options), /legacy-migration-evidence-mismatch/);
  });
});
