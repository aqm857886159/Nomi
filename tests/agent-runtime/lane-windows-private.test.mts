import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { writeLaneTrace } from '../../electron/agentLane/laneTrace.mjs';
import { openLaneSession } from '../../electron/agentLane/laneSession.mjs';
import { upgradeV4SessionFileIfNeeded } from '../../electron/agentLane/laneSessionV4Migration.mjs';
import { addFixtureGrant, assertWindowsTree, prepareMainDirectory } from './laneAclFixture.mjs';

const windows = { skip: process.platform !== 'win32' };
const denied = { code: 'permission_denied' };

async function project(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'nomi-acl-隔离-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('a foreign Allow on the existing slug stops new transcripts before their first byte', windows, async t => {
  const projectDir = await project(t);
  const dir = await prepareMainDirectory(projectDir);
  addFixtureGrant(dir);
  await assert.rejects(openLaneSession({ projectDir }), denied);
  assert.deepEqual(await readdir(dir), []);
});

test('a foreign Allow on one transcript stops reopen and migration without replacing it', windows, async t => {
  const projectDir = await project(t);
  const dir = await prepareMainDirectory(projectDir);
  const path = join(dir, 'old.jsonl');
  const body = JSON.stringify({ v: 4, kind: 'header', id: 'private-fixture', cwd: '/nomi-lane/main', createdAt: 1700000000000 }) + '\n';
  await writeFile(path, body, { flag: 'wx' });
  addFixtureGrant(path);
  await assert.rejects(upgradeV4SessionFileIfNeeded(path, 'main'), denied);
  await assert.rejects(openLaneSession({ projectDir, sessionId: 'private-fixture' }), denied);
  assert.equal(await readFile(path, 'utf8'), body);
  assert.deepEqual(await readdir(dir), ['old.jsonl']);
});

test('an unexpected grant after open blocks an append without changing bytes', windows, async t => {
  const projectDir = await project(t);
  const opened = await openLaneSession({ projectDir });
  t.after(() => opened.release());
  const file = opened.session.metadata.path;
  const before = await readFile(file);
  const tip = opened.session.getTipId();
  addFixtureGrant(file);
  await assert.rejects(opened.session.appendCustomEntry('synthetic', {}), denied);
  await assert.rejects(opened.session.branchTo(null), denied);
  assert.equal(opened.session.getTipId(), tip);
  assert.deepEqual(await readFile(file), before);
});

test('a foreign Allow on the second trace stops both exports before any replacement', windows, async t => {
  const projectDir = await project(t);
  const opened = await openLaneSession({ projectDir });
  t.after(() => opened.release());
  const directory = await writeLaneTrace(opened.session);
  const first = join(directory, 'trace.jsonl');
  await writeFile(first, 'fixture');
  addFixtureGrant(join(directory, 'trace.md'));
  await assert.rejects(writeLaneTrace(opened.session), denied);
  assert.equal(await readFile(first, 'utf8'), 'fixture');
  assert.deepEqual((await readdir(directory)).sort(), ['trace.jsonl', 'trace.md']);
});

test('a foreign Allow prevents appending a usage record before Pi persists it', windows, async t => {
  const projectDir = await project(t);
  const opened = await openLaneSession({ projectDir });
  t.after(() => opened.release());
  const file = opened.session.metadata.path;
  const before = await readFile(file);
  const tip = opened.session.getTipId();
  addFixtureGrant(file);
  let code: string | undefined;
  try {
    await opened.session.appendUsage('summary', { provider: 'fixture', id: 'offline' }, {
      input: 1, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 1,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    });
  } catch (error) {
    code = (error as NodeJS.ErrnoException).code;
  }
  assert.deepEqual({
    code,
    unchanged: (await readFile(file)).equals(before),
    sameTip: opened.session.getTipId() === tip,
  }, { code: 'permission_denied', unchanged: true, sameTip: true });
});

test('a newly inherited file and its parents give access only to the caller SID and SYSTEM', windows, async t => {
  const projectDir = await project(t);
  const dir = await prepareMainDirectory(projectDir);
  const child = join(dir, 'fresh.jsonl');
  await writeFile(child, '', { flag: 'wx' });
  assertWindowsTree(projectDir, [child]);
});
