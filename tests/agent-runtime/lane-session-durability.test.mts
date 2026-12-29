// Agent lane · 会话落盘的三条**看不见的**保证：谁能读它、谁在持有它、它怎么被替换。
import assert from 'node:assert/strict';
import { cp, link, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { z } from 'zod';

import { laneToolTextOf } from '../../electron/shared/agentLane/laneContracts.js';
import { LANE_READ_TOOL_TIMEOUT_MS } from '../../electron/shared/agentLane/laneToolContract.js';
import { LANE_DIR_MODE, LANE_FILE_MODE } from '../../electron/agentLane/laneFileSystem.mjs';
import { upgradeV4SessionFileIfNeeded } from '../../electron/agentLane/laneSessionV4Migration.mjs';
import { laneSessionsRoot, openLaneSession } from '../../electron/agentLane/laneSession.mjs';
import { createDocumentLaneTools } from '../../electron/agentLane/laneDocumentTools.js';
import type { LaneToolDescriptor } from '../../electron/agentLane/laneRuntimePort.js';
import { createDocumentPort, createLaneFixture, FIXTURE_DESCRIBE, openTempLaneSession, prepareMainDirectory } from './laneFixture.mjs';

const ONE_TURN = [
  { type: 'tool' as const, calls: [{ id: 'call-read', name: 'read_script', arguments: {} }] },
  { type: 'text' as const, text: 'Read it.' },
];

const mode = async (path: string) => (await stat(path)).mode & 0o777;

/** 盘上那一个 jsonl 会话文件。断言权限之前先证明**确实有**一个文件——否则「空 == 空」。 */
async function theSessionFile(projectDir: string): Promise<{ root: string; slug: string; file: string }> {
  const root = laneSessionsRoot(projectDir);
  const slugs = await readdir(root);
  assert.equal(slugs.length, 1, 'exactly one slug directory');
  const slug = join(root, slugs[0]!);
  const files = (await readdir(slug)).filter((name) => name.endsWith('.jsonl'));
  assert.equal(files.length, 1, 'exactly one jsonl session file');
  return { root, slug, file: join(slug, files[0]!) };
}

test('the transcript holds the user’s manuscript and is owner-only on POSIX', async (t) => {
  const previousUmask = process.umask(0o022);
  t.after(() => { process.umask(previousUmask); });

  const fixture = await createLaneFixture(t, [...ONE_TURN]);
  const lane = await fixture.openLane(fixture.options);
  await lane.execute({ kind: 'prompt', text: 'Read the document.' });
  await lane.close();

  const { root, slug, file } = await theSessionFile(fixture.projectDir);
  assert.match(await readFile(file, 'utf8'), /Read the document\./);
  if (process.platform === 'win32') return;
  assert.equal(await mode(file), LANE_FILE_MODE, 'the session jsonl is 0o600');
  assert.equal(await mode(slug), LANE_DIR_MODE, 'the slug directory is 0o700');
  assert.equal(await mode(root), LANE_DIR_MODE, 'the sessions root is 0o700');

  const unhardened = join(slug, 'control.jsonl');
  await writeFile(unhardened, 'x');
  assert.equal(await mode(unhardened), 0o644,
    'without the hardening a write in this very directory is world-readable — that is what default fs writes ship');
});

test('atomic same-directory upgrade replaces a v4 session in place (0o600 on POSIX) without leaving sibling staging files', async (t) => {
  const previousUmask = process.umask(0o022);
  t.after(() => { process.umask(previousUmask); });

  const fixture = await createLaneFixture(t, []);
  const directory = await prepareMainDirectory(fixture.projectDir);
  const target = join(directory, 'published.jsonl');
  await writeFile(
    target,
    `${JSON.stringify({ v: 4, kind: 'header', id: 'session-atomic', cwd: '/nomi-lane/main', createdAt: 1700000000000 })}\n`,
    { mode: 0o644 },
  );
  const before = (await readdir(directory)).sort();
  const original = await readFile(target);
  const alias = join(fixture.projectDir, 'legacy-copy.jsonl');
  await link(target, alias);
  await assert.rejects(upgradeV4SessionFileIfNeeded(target, 'main'), { code: 'permission_denied' });
  await assert.rejects(openLaneSession({ projectDir: fixture.projectDir, sessionId: 'session-atomic' }), { code: 'permission_denied' });
  assert.deepEqual(await readFile(target), original);
  assert.deepEqual(await readFile(alias), original);
  assert.deepEqual((await readdir(directory)).sort(), before);
  await unlink(alias);
  const upgraded = await upgradeV4SessionFileIfNeeded(target, 'main');
  assert.equal(upgraded, true);
  if (process.platform !== 'win32') assert.equal(await mode(target), LANE_FILE_MODE);
  assert.equal(JSON.parse((await readFile(target, 'utf8')).split('\n')[0]!).version, 3);
  assert.deepEqual((await readdir(directory)).sort(), before, 'no sibling staging files remain');
});

test('a Windows project with inherited permissions and its copy both resume independently', { skip: process.platform !== 'win32' }, async t => {
  const fixture = await createLaneFixture(t, ['Seed', 'Original', 'Copy'].map(text => ({ type: 'text' as const, text })));
  const source = fixture.projectDir;
  const copy = join(source, 'copied-project');
  await prepareMainDirectory(source);
  const ask = async (projectDir: string, text: string) => {
    const lane = await fixture.openLane({ ...fixture.options, projectDir });
    try { await lane.execute({ kind: 'prompt', text }); } finally { await lane.close(); }
    return readFile((await theSessionFile(projectDir)).file, 'utf8');
  };
  const seed = await ask(source, 'Name a seed');
  assert.ok(seed.includes('Seed'));
  await cp(join(source, '.nomi'), join(copy, '.nomi'), { recursive: true });
  const original = await ask(source, 'First branch');
  const other = await ask(copy, 'Second branch');
  assert.ok(original.startsWith(seed) && original.includes('Original'));
  assert.ok(other.startsWith(seed) && other.includes('Copy') && !other.includes('First branch'));
  assert.equal(await readFile((await theSessionFile(source)).file, 'utf8'), original);
  assert.equal(fixture.http.requests.length, 3);
});

test('a byte-identical replacement cannot receive the open Windows conversation', { skip: process.platform !== 'win32' }, async t => {
  const session = await openTempLaneSession(t);
  const file = session.metadata.path;
  const saved = await readFile(file);
  await rename(file, file + '.original');
  await writeFile(file, saved, { flag: 'wx' });
  await assert.rejects(session.appendCustomEntry('unexpected', {}), { code: 'permission_denied' });
  assert.deepEqual(await readFile(file), saved);
  assert.deepEqual(await readFile(file + '.original'), saved);
});

test('a second link after open stops appends, branch changes and usage before Pi writes', async t => {
  const session = await openTempLaneSession(t);
  await session.appendCustomEntry('original', {});
  const file = session.metadata.path;
  const before = await readFile(file);
  const tip = session.getTipId();
  await link(file, file + '.alias');
  const denied = { code: 'permission_denied' };
  await assert.rejects(session.appendCustomEntry('synthetic', {}), denied);
  await assert.rejects(session.branchTo(null), denied);
  await assert.rejects(session.appendUsage('summary', { provider: 'fixture', id: 'offline' }, {
    input: 1, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 1,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  }), denied);
  assert.equal(session.getTipId(), tip);
  assert.deepEqual(await readFile(file), before);
});

test('every atomic publish stages its temp file as a sibling — no staging file remains after close', async (t) => {
  const fixture = await createLaneFixture(t, [...ONE_TURN]);
  const lane = await fixture.openLane(fixture.options);
  await lane.execute({ kind: 'prompt', text: 'Read the document.' });
  await lane.close();

  const { slug } = await theSessionFile(fixture.projectDir);
  const strays = (await readdir(slug)).filter((name) => name.endsWith('.tmp'));
  assert.deepEqual(strays, [], 'a published session leaves no staging file behind');
});

test('one session has exactly one owner: a second open in this process is refused, not silently duplicated', async (t) => {
  const fixture = await createLaneFixture(t, [...ONE_TURN]);
  const first = await fixture.openLane(fixture.options);

  await assert.rejects(() => fixture.openLane({ ...fixture.options, sessionId: first.sessionId }),
    /already has an owner/, 'the second opener is turned away with the reason, not handed a second writer');

  const sibling = await fixture.openLane({ ...fixture.options, laneName: 'research' });
  assert.notEqual(sibling.sessionId, first.sessionId);

  await assert.rejects(() => fixture.openLane(fixture.options), /already has an owner/);
});

test('the owner is released on close — a reopened history is not permanently locked out', async (t) => {
  const fixture = await createLaneFixture(t, [...ONE_TURN]);
  const first = await fixture.openLane(fixture.options);
  const { sessionId } = first;
  await first.close();

  const reopened = await fixture.openLane({ ...fixture.options, sessionId });
  assert.equal(reopened.sessionId, sessionId);
});

test('a failed assembly hands the session back — the next open does not meet a ghost owner', async (t) => {
  const fixture = await createLaneFixture(t, [...ONE_TURN]);
  const duplicated = [...createDocumentLaneTools(createDocumentPort())];
  const clash = duplicated[0] as LaneToolDescriptor;
  await assert.rejects(() => fixture.openLane({ ...fixture.options, tools: [clash, clash] }), /duplicate/i);

  const lane = await fixture.openLane(fixture.options);
  assert.ok(lane.sessionId);
});

test('G-02 · a tool failure throws, so pi records an errored result instead of a successful one', async (t) => {
  const message = 'The document is locked by another window; ask the user to close it and try again.';
  const failing: LaneToolDescriptor = {
    contractId: 'document.read',
    name: 'always_fails',
    description: 'A tool that always reports a failure, used to prove failures are not recorded as successes.',
    nextAction: 'none', describe: FIXTURE_DESCRIBE,
    effect: 'read',
    execution: { timeoutMs: LANE_READ_TOOL_TIMEOUT_MS },
    schema: z.object({}).strict(),
    examples: [{ when: 'Call it with no arguments:', arguments: {} }],
    execute: async () => ({ ok: false, failure: { code: 'document_locked', message, nextAction: 'Ask the user to close the other window.' } }),
  };
  const succeeding: LaneToolDescriptor = { ...failing, name: 'always_succeeds', execute: async () => ({ ok: true, text: message }) };

  const fixture = await createLaneFixture(t, [
    { type: 'tool', calls: [{ id: 'bad', name: 'always_fails', arguments: {} }] },
    { type: 'tool', calls: [{ id: 'good', name: 'always_succeeds', arguments: {} }] },
    { type: 'text', text: 'Done.' },
  ]);
  const lane = await fixture.openLane({ ...fixture.options, tools: [failing, succeeding] });
  await lane.execute({ kind: 'prompt', text: 'Try both.' });

  const results = lane.projection().parts.flatMap((part) => (
    part.kind === 'tool' && (part.toolCall.status === 'completed' || part.toolCall.status === 'failed')
      ? [{ toolCallId: part.toolCall.toolCallId, isError: part.toolCall.status === 'failed', text: laneToolTextOf(part.toolCall) }]
      : []
  ));
  const bad = results.find((part) => part.toolCallId === 'bad');
  const good = results.find((part) => part.toolCallId === 'good');

  assert.ok(bad?.isError, 'a failure lands as an errored result — returning a failure object would land as a success');
  assert.match(bad.text, /locked by another window/, 'the actionable sentence reaches the model, not an error code');
  assert.equal(good?.isError, false);
  assert.equal(good.text, message);
});
