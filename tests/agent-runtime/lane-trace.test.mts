import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createLaneFixture, mustConfirm, openTempLaneSession, readFixtureNativeEntries } from './laneFixture.mjs';
import { spawnLaneCrashChild } from './laneCrashFixture.mjs';
import { validateLaneTimingCompleteness } from '../../electron/agentLane/lanePhaseTiming.mjs';
import { openLaneTraceDirectory, laneSessionsRoot } from '../../electron/agentLane/laneSession.mjs';
import { LANE_TRACE_NOTE, traceSafeValue, type LaneTraceRun, type LaneTraceTurn } from '../../electron/agentLane/laneTrace.mjs';
import { assertWindowsTree, prepareMainDirectory } from './laneAclFixture.mjs';

async function readTurns(directory: string): Promise<LaneTraceTurn[]> {
  return (await readFile(join(directory, 'trace.jsonl'), 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
}

test('three real pi runs derive three complete rows, remain native-readable and rebuild on cold history', async t => {
  const fixture = await createLaneFixture(t, [
    { type: 'tool', calls: [{ id: 'trace-read', name: 'read_script', arguments: {} }] },
    { type: 'text', text: 'Read done.' },
    { type: 'text', text: 'Second.' },
    { type: 'text', text: 'Third.' },
  ], { hasUserInterface: true, spendPolicy: () => ({ mode: 'request' }) });
  const submitted: string[] = [];
  const lane = await fixture.openLane({ ...fixture.options,
    onTrajectory: (turn) => { submitted.push(turn.prompt); }, model: { ...fixture.options.model,
    tokenPricing: { inputPerMTokUsd: 1, outputPerMTokUsd: 2 } } });
  for (const text of ['Read the story.', 'Continue.', 'Finish.']) await lane.execute({ kind: 'prompt', text });
  const directory = await openLaneTraceDirectory(fixture.projectDir, 'main');
  const rows = await readTurns(directory);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map(row => row.prompt), ['Read the story.', 'Continue.', 'Finish.']);
  for (const row of rows) {
    assert.equal(row.sessionId, lane.sessionId);
    assert.equal(row.status, 'completed');
    assert.ok(row.turnId);
    assert.ok(row.timestamp > 0);
    assert.ok(row.durationMs !== null && row.durationMs >= 0);
    assert.ok(row.models.length > 0);
    assert.deepEqual(Object.keys(row.tokens), ['input', 'cacheRead', 'cacheWrite', 'output']);
    assert.equal(typeof row.estimatedCostUsd, 'number');
    assert.equal(row.pricing, 'priced');
    assert.ok(Array.isArray(row.approvals));
    assert.ok(Array.isArray(row.errors));
  }
  assert.equal(rows[0].tools[0].name, 'read_script');
  assert.equal(rows[0].tools[0].failed, false);
  assert.ok(rows[0].tools[0].durationMs !== null);
  assert.match(rows[0].tools[0].resultSummary!, /opening scene/);
  assert.ok(rows[0].approvals.length > 0);
  const checkTrace = () => assertWindowsTree(fixture.projectDir, [join(directory, 'trace.jsonl'), join(directory, 'trace.md')]);
  if (process.platform === 'win32') checkTrace();
  else assert.equal((await stat(join(directory, 'trace.jsonl'))).mode & 0o777, 0o600);
  const root = await openLaneTraceDirectory(fixture.projectDir);
  assert.match(await readFile(join(root, 'index.md'), 'utf8'), /3 turns/);
  if (process.platform === 'win32') {
    checkTrace();
    assertWindowsTree(fixture.projectDir, [join(root, 'index.md')]);
  }
  assert.equal((await readdir(laneSessionsRoot(fixture.projectDir))).filter(name => name.endsWith('.jsonl')).length, 0);
  await lane.close();
  assert.deepEqual(submitted, ['Read the story.', 'Continue.', 'Finish.']);
  const original = await readFile(join(directory, 'trace.jsonl'), 'utf8');
  await rm(directory, { recursive: true });
  assert.equal(await openLaneTraceDirectory(fixture.projectDir, 'main'), directory);
  assert.equal(await readFile(join(directory, 'trace.jsonl'), 'utf8'), original);
  if (process.platform === 'win32') checkTrace();
});

test('unpriced costs stay unknown; two independent sessions never overwrite each other', async t => {
  const fixture = await createLaneFixture(t, [{ type: 'text', text: 'One.' }, { type: 'text', text: 'Two.' }]);
  const first = await fixture.openLane(fixture.options);
  await first.execute({ kind: 'prompt', text: 'First.' });
  const second = await fixture.openLane({ ...fixture.options, laneName: 'other' });
  await second.execute({ kind: 'prompt', text: 'Second.' });
  const a = await openLaneTraceDirectory(fixture.projectDir, 'main');
  const b = await openLaneTraceDirectory(fixture.projectDir, 'other');
  assert.notEqual(a, b);
  assert.equal((await readTurns(a))[0].estimatedCostUsd, null);
  assert.equal((await readTurns(b))[0].prompt, 'Second.');
});

test('trace copies redact nested credentials, known secrets and images without modifying source text', () => {
  const input = { prompt: 'Original manuscript.', arguments: { apiKey: 'hidden-secret' },
    response: 'Echo fixture-secret', error: 'Authorization: Bearer abcdefgh12345',
    content: [{ type: 'image', data: 'ORIGINAL_BINARY', mimeType: 'image/png' }], url: 'data:image/png;base64,YWJjZA==' };
  const safe = JSON.stringify(traceSafeValue(input, ['fixture-secret']));
  assert.match(safe, /Original manuscript/);
  for (const secret of ['hidden-secret', 'fixture-secret', 'abcdefgh12345', 'ORIGINAL_BINARY', 'YWJjZA==']) assert.ok(!safe.includes(secret));
  assert.equal(input.response, 'Echo fixture-secret');
});

test('policy denial and failed tool results remain explicit in the derived row', async t => {
  const fixture = await createLaneFixture(t, [
    { type: 'tool', calls: [{ id: 'denied-write', name: 'write_script', arguments: { where: 'end', content: 'Do not apply.' } }] },
    { type: 'text', text: 'Approval is required.' },
  ], mustConfirm({ hasUserInterface: false }));
  const lane = await fixture.openLane(fixture.options);
  const before = fixture.document.text();
  await lane.execute({ kind: 'prompt', text: 'Append a line.' });
  const [row] = await readTurns(await openLaneTraceDirectory(fixture.projectDir, 'main'));
  assert.equal(fixture.document.text(), before);
  assert.equal(row.tools[0].failed, true);
  assert.equal(row.tools[0].failureCode, 'approval_denied_by_policy');
  assert.equal(row.timing?.calls[0].blocked, true);
  assert.equal(row.timing?.calls[0].execute, null);
  assert.equal(row.timing?.calls[0].approval?.waitedForUser, false);
  assert.ok(row.errors.length > 0);
  assert.equal((row.approvals[0] as { decision: string }).decision, 'denied-by-policy');
});

test('immediate shape rejection, retry wall, and structured upstream vendor diagnostics derive closed failureCode and error kinds', async t => {
  const { deriveLaneTrace } = await import('../../electron/agentLane/laneTrace.mjs');
  const { describeAgentError } = await import('../../electron/ai/agentError.js');
  const { VendorRequestError } = await import('../../electron/shared/vendorFailure.js');
  const { LANE_OUTPUT_TRUNCATED_DIAGNOSTIC, LANE_VENDOR_FAILURE_DIAGNOSTIC } = await import('../../electron/shared/agentLane/laneAssistantFault.js');

  const fixture = await createLaneFixture(t, [
    { type: 'tool', calls: [{ id: 'bad-shape', name: 'write_script', arguments: { unexpected: 123 } }] },
    { type: 'text', text: 'Fixed call skipped.' },
  ]);
  const lane = await fixture.openLane(fixture.options);
  await lane.execute({ kind: 'prompt', text: 'Try invalid tool arguments.' });
  const [liveRow] = await readTurns(await openLaneTraceDirectory(fixture.projectDir, 'main'));
  assert.equal(liveRow.tools[0].failed, true);
  assert.equal(liveRow.tools[0].failureCode, 'tool_arguments_invalid');
  assert.equal(liveRow.unattributedFailureCount, 0);
  assert.ok(liveRow.tools[0].issues?.some(field => field.includes('unexpected')));
  assert.equal(liveRow.timing?.calls[0].execute, null);
  assert.equal(liveRow.timing?.calls[0].blocked, true);
  assert.equal(liveRow.timing?.calls[0].approval, null);
  assert.deepEqual(validateLaneTimingCompleteness(liveRow), { ok: true, errors: [] });

  const authPayload = describeAgentError(new VendorRequestError('HTTP 401', {
    vendorKey: 'apimart',
    method: 'POST',
    url: 'https://api.example.com/v1/chat/completions',
    httpStatus: 401,
    category: 'auth',
    retryable: false,
    upstreamMsg: 'invalid key sk-secret-echo',
  }));
  const rateLimitPayload = describeAgentError(new VendorRequestError('HTTP 429', {
    vendorKey: 'apimart',
    method: 'POST',
    url: 'https://api.example.com/v1/chat/completions',
    httpStatus: 429,
    category: 'quota',
    retryable: true,
    upstreamMsg: 'too many requests',
  }));
  const derived = deriveLaneTrace([
    { id: 'u1', parentId: null, timestamp: 1000, type: 'message', message: { role: 'user', content: 'hi', timestamp: 1000 } },
    {
      id: 'a1', parentId: 'u1', timestamp: 1010, type: 'message',
      message: {
        role: 'assistant', provider: 'apimart', model: 'gpt-5.5', api: 'openai-completions', timestamp: 1010,
        content: [
          { type: 'toolCall', id: 'c-stop', name: 'write_script', arguments: {} },
          { type: 'toolCall', id: 'c-secret', name: 'read_script', arguments: {} },
        ],
        usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 15, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: 'error',
        errorMessage: '401 Unauthorized',
        diagnostics: [{ type: LANE_VENDOR_FAILURE_DIAGNOSTIC, timestamp: 1010, details: { message: authPayload } }],
      },
    },
    {
      id: 't1', parentId: 'a1', timestamp: 1012, type: 'message',
      message: {
        role: 'toolResult', toolCallId: 'c-stop', toolName: 'write_script', isError: true, timestamp: 1012,
        content: [{ type: 'text', text: 'write_script was not run (tool_retry_stopped). Retry limit reached.' }],
      },
    },
    {
      id: 't2', parentId: 't1', timestamp: 1015, type: 'message',
      message: {
        role: 'toolResult', toolCallId: 'c-secret', toolName: 'read_script', isError: true, timestamp: 1015,
        content: [{ type: 'text', text: 'Cannot open project (my_secret_slug): permission denied.' }],
      },
    },
    {
      id: 'a2', parentId: 't2', timestamp: 1020, type: 'message',
      message: {
        role: 'assistant', provider: 'apimart', model: 'gpt-5.5', api: 'openai-completions', timestamp: 1020,
        content: [],
        usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 15, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: 'error',
        errorMessage: '429 Too Many Requests',
        diagnostics: [
          { type: LANE_VENDOR_FAILURE_DIAGNOSTIC, timestamp: 1020, details: { message: rateLimitPayload } },
          { type: LANE_OUTPUT_TRUNCATED_DIAGNOSTIC, timestamp: 1020, details: { reason: 'output_cap_tool_call' } },
        ],
      },
    },
  ] as never, 'sess-1');
  assert.equal(derived[0].tools[0].failureCode, 'tool_retry_stopped');
  assert.equal(derived[0].tools[1].failureCode, 'unknown_tool_failure');
  assert.deepEqual(derived[0].errors, ['auth', 'tool:tool_retry_stopped', 'tool:unknown_tool_failure', 'rate-limit', 'output-truncated']);
  assert.equal(JSON.stringify(derived).includes('my_secret_slug'), false);
});

test('onTurnCompleted reports retryCount=0 on first-try success, recovers after transient/3-strike warning, and sets breakerTripped=true only on actual retry-wall stop', async t => {
  const completed: Array<Record<string, unknown>> = [];
  const trajectories: import('../../electron/shared/agentLane/laneTrajectory.js').TrajectoryTurnInput[] = [];
  const fixture = await createLaneFixture(t, [
    // Turn 1: 1 clean tool call -> retryCount: 0, result: 'success'
    { type: 'tool', calls: [{ id: 'clean-read', name: 'read_script', arguments: {} }] },
    { type: 'text', text: 'Done on first try.' },
    // Turn 2: 3 consecutive invalid calls (hits 3-strike warning, NOT stop wall) followed by clean recovery -> result: 'success', breakerTripped: false
    { type: 'tool', calls: [{ id: 'warn-1', name: 'write_script', arguments: { bad: 1 } }] },
    { type: 'tool', calls: [{ id: 'warn-2', name: 'write_script', arguments: { bad: 2 } }] },
    { type: 'tool', calls: [{ id: 'warn-3', name: 'write_script', arguments: { bad: 3 } }] },
    { type: 'text', text: 'Stopped calling write_script and answered cleanly.' },
    // Turn 3: transient 429 on attempt 1, auto-retry succeeds on attempt 2 -> result: 'success', retryCount >= 1, breakerTripped: false
    { type: 'error', status: 429, message: 'rate limit exceeded' },
    { type: 'text', text: 'Recovered on retry.' },
    // Turn 4: 2 identical invalid calls + 1 stopped call (or 5 progressive + 1) to hit the actual retry-wall stop -> breakerTripped: true, result: 'failure'
    { type: 'tool', calls: [{ id: 'bad-1', name: 'write_script', arguments: { bad: 1 } }] },
    { type: 'tool', calls: [{ id: 'bad-2', name: 'write_script', arguments: { bad: 1 } }] },
    { type: 'tool', calls: [{ id: 'bad-3', name: 'write_script', arguments: { bad: 1 } }] },
    { type: 'text', text: 'Unreachable.' },
  ]);
  const lane = await fixture.openLane({
    ...fixture.options,
    onTrajectory: (turn) => { trajectories.push(turn); },
    onTurnCompleted: (turn) => { completed.push({ ...turn }); },
  });
  await lane.execute({ kind: 'prompt', text: 'Read cleanly.' });
  await lane.execute({ kind: 'prompt', text: 'Three bad calls then recover.' });
  await lane.execute({ kind: 'prompt', text: 'Transient 429 then recover.' });
  await lane.execute({ kind: 'prompt', text: 'Keep calling invalid args.' }).catch(() => undefined);

  assert.equal(completed.length, 4);
  assert.equal(completed[0].result, 'success');
  assert.equal(completed[0].retryCount, 0);
  assert.equal(completed[0].toolCallCount, 1);
  assert.equal(completed[0].breakerTripped, false);
  assert.equal('problem' in completed[0], false);

  assert.equal(completed[1].result, 'success');
  assert.equal(completed[1].breakerTripped, false);
  assert.equal(completed[1].retryCount, 3);
  assert.equal('problem' in completed[1], false);

  assert.equal(completed[2].result, 'success');
  assert.equal(completed[2].breakerTripped, false);
  assert.ok((completed[2].retryCount as number) >= 1);
  assert.equal('problem' in completed[2], false);

  assert.equal(completed[3].result, 'failure');
  assert.equal(completed[3].breakerTripped, true);
  assert.deepEqual(completed[3].problem, { class: 'ours', code: 'laneTool.tool_retry_stopped' });
  await openLaneTraceDirectory(fixture.projectDir, 'main');
  assert.equal(trajectories.length, 4);
  assert.equal(trajectories[1].retryCount, 3);
  assert.ok(trajectories[1].tools.some(tool => tool.issues?.some(path => path.includes('bad'))));
  assert.equal(trajectories[3].stopped, true);
  assert.ok((completed[3].retryCount as number) >= 2);
});

test('history-only owner can open and rebuild the trace without opening the native session twice', async t => {
  const fixture = await createLaneFixture(t, [{ type: 'text', text: 'Remember this.' }]);
  const live = await fixture.openLane(fixture.options);
  await live.execute({ kind: 'prompt', text: 'A history prompt.' });
  await live.close();
  const { openLaneHistory } = await import('../../electron/agentLane/laneHistory.mjs');
  const history = await openLaneHistory({ projectDir: fixture.projectDir });
  fixture.after(() => history.close());
  const directory = await openLaneTraceDirectory(fixture.projectDir, 'main');
  assert.equal((await readTurns(directory))[0].prompt, 'A history prompt.');
});

test('copied projects with the same native session id retain independent live trace owners', async t => {
  const { cp } = await import('node:fs/promises');
  const first = await createLaneFixture(t, [{ type: 'text', text: 'Source.' }]);
  const a = await first.openLane(first.options);
  await a.execute({ kind: 'prompt', text: 'Source prompt.' });
  const second = await createLaneFixture(t, [{ type: 'text', text: 'Copy.' }]);
  if (process.platform === 'win32') await prepareMainDirectory(second.projectDir);
  await cp(join(first.projectDir, '.nomi'), join(second.projectDir, '.nomi'), { recursive: true });
  const b = await second.openLane(second.options);
  assert.equal(a.sessionId, b.sessionId);
  await b.execute({ kind: 'prompt', text: 'Copy prompt.' });
  const original = await openLaneTraceDirectory(first.projectDir, 'main');
  const copy = await openLaneTraceDirectory(second.projectDir, 'main');
  assert.ok(original.startsWith(first.projectDir));
  assert.ok(copy.startsWith(second.projectDir));
  assert.equal((await readTurns(original)).length, 1);
  assert.equal((await readTurns(copy)).length, 2);
});

test('live credential echo stays redacted after deleting derived files and rebuilding without model credentials', async t => {
  const secret = 'fixture-key-without-a-common-prefix';
  const fixture = await createLaneFixture(t, [{ type: 'text', text: `Echo ${secret}.` }]);
  const lane = await fixture.openLane({ ...fixture.options, model: { ...fixture.options.model, apiKey: secret } });
  await lane.execute({ kind: 'prompt', text: `Keep this original sentence. ${secret}` });
  const directory = await openLaneTraceDirectory(fixture.projectDir, 'main');
  const before = await readFile(join(directory, 'trace.jsonl'), 'utf8');
  assert.ok(!before.includes(secret));
  assert.match(before, /Keep this original sentence/);
  await lane.close();
  await rm(directory, { recursive: true });
  await openLaneTraceDirectory(fixture.projectDir, 'main');
  assert.equal(await readFile(join(directory, 'trace.jsonl'), 'utf8'), before);
});

test('trace export refuses an existing hard link before reuse or replacement', async t => {
  const { link } = await import('node:fs/promises');
  const { writeLaneTrace, writeTraceFile } = await import('../../electron/agentLane/laneTrace.mjs');
  const session = await openTempLaneSession(t);
  const directory = await writeLaneTrace(session);
  const target = join(directory, 'trace.md');
  const alias = join(directory, '..', 'trace-copy.txt');
  const before = await readFile(target, 'utf8');
  assert.ok(before.includes(session.metadata.id));
  await link(target, alias);
  assert.equal((await stat(target)).nlink, 2);

  await assert.rejects(writeLaneTrace(session), { code: 'permission_denied' });
  await assert.rejects(writeTraceFile(directory, 'trace.md', 'changed'), { code: 'permission_denied' });
  assert.equal((await stat(target)).nlink, 2);
  assert.equal(await readFile(target, 'utf8'), before);
  assert.equal(await readFile(alias, 'utf8'), before);
  assert.deepEqual((await readdir(directory)).sort(), ['trace.jsonl', 'trace.md']);

  await rm(alias);
  assert.equal(await writeLaneTrace(session), directory);
  await writeTraceFile(directory, 'trace.md', 'changed');
  assert.equal(await readFile(target, 'utf8'), 'changed');
});

test('rewriting an unchanged derived trace is a read: same file, no temp, no rename', async t => {
  const { mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { writeTraceFile } = await import('../../electron/agentLane/laneTrace.mjs');
  const project = await mkdtemp(join(tmpdir(), 'nomi-trace-same-'));
  t.after(() => rm(project, { recursive: true, force: true }));
  const directory = join(await prepareMainDirectory(project), 'test.trace');
  await writeTraceFile(directory, 'trace.md', 'same\n');
  const before = await stat(join(directory, 'trace.md'));
  await writeTraceFile(directory, 'trace.md', 'same\n');
  const after = await stat(join(directory, 'trace.md'));
  assert.equal(after.ino, before.ino);
  assert.equal(after.mtimeMs, before.mtimeMs);
  assert.deepEqual(await readdir(directory), ['trace.md']);
  await writeTraceFile(directory, 'trace.md', 'changed\n');
  assert.equal(await readFile(join(directory, 'trace.md'), 'utf8'), 'changed\n');
});

test('an unchanged trace still re-tightens a loosened trace directory (skip the write, not the permission repair)', { skip: process.platform === 'win32' && 'POSIX modes only' }, async t => {
  const { mkdtemp, chmod } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { writeTraceFile } = await import('../../electron/agentLane/laneTrace.mjs');
  const directory = await mkdtemp(join(tmpdir(), 'nomi-trace-mode-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeTraceFile(directory, 'trace.md', 'same\n');
  const tightened = (await stat(directory)).mode & 0o777;
  await chmod(directory, 0o777);
  await writeTraceFile(directory, 'trace.md', 'same\n');
  assert.equal((await stat(directory)).mode & 0o777, tightened);
});

test('restart continuation attributes new requests and tools to the interrupted input', async t => {
  const fixture = await createLaneFixture(t, [
    { type: 'tool', calls: [{ id: 'interrupted-read', name: 'read_script', arguments: {} }] },
    { type: 'tool', calls: [{ id: 'continued-read', name: 'read_script', arguments: {} }] },
    { type: 'text', text: 'Recovered.' },
  ], mustConfirm());
  const crash = spawnLaneCrashChild(fixture, 'safe-read');
  const sessionId = await crash.sessionId;
  await crash.close();
  assert.equal(crash.child.signalCode, 'SIGKILL');
  let finish!: () => void;
  const completed = new Promise<void>(resolve => { finish = resolve; });
  await fixture.openLane({ ...fixture.options, sessionId, onTurnCompleted: finish });
  await completed;
  const [row] = await readTurns(await openLaneTraceDirectory(fixture.projectDir, 'main'));
  const entries = await readFixtureNativeEntries(fixture.projectDir);
  const run = entries.find(e => e.customType === LANE_TRACE_NOTE)?.data as LaneTraceRun;
  assert.equal(run.status, 'completed');
  assert.equal(run.timing?.turns.length, 1);
  const [turn] = run.timing.turns;
  assert.equal(turn.turnId, row.turnId);
  assert.deepEqual(row.timing, turn);
  assert.equal(turn.model.length, 2);
  assert.deepEqual(turn.calls.map(c => c.toolCallId), ['continued-read']);
  assert.deepEqual(validateLaneTimingCompleteness(run), { ok: true, errors: [] });
});

test('pre-run failures create neither empty-run telemetry nor orphan tool records', async t => {
  const { attachLaneTrace } = await import('../../electron/agentLane/laneTraceRecorder.mjs');
  const session = await openTempLaneSession(t);
  const trace = attachLaneTrace({ session });
  const writes = t.mock.method(Map.prototype, 'set');
  try {
    trace.noteToolFailure('read_script', 'tool_arguments_invalid', 'replayed');
    trace.noteToolFailure('read_script', 'tool_arguments_invalid');
  } finally {
    writes.mock.restore();
    await trace.close();
  }
  assert.deepEqual(writes.mock.calls.map(call => call.arguments).filter(([key, value]) =>
    key === '' || value?.runId === ''), []);
});

test('same-name calls keep independent issues before start, during execution and after cancellation', async t => {
  const { openLaneSession } = await import('../../electron/agentLane/laneSession.mjs');
  const { attachLaneTrace, createLaneTraceBridge } = await import('../../electron/agentLane/laneTraceRecorder.mjs');
  const fixture = await createLaneFixture(t, []);
  const { session, release } = await openLaneSession({ projectDir: fixture.projectDir });
  const bridge = createLaneTraceBridge(fixture.options, 'unpriced', { isOver: () => false });
  const trace = attachLaneTrace({ session, runtimeBridge: bridge });
  try {
    const runId = 'reversed';
    const fail = (toolCallId: string | undefined, code: string, field: string) =>
      bridge.onFailure({ toolName: 'read_script', toolCallId, code, issues: [field], attempt: 1, breakerTripped: false });
    const end = (toolCallId: string) => trace.onToolEnd({ runId, toolCallId, toolName: 'read_script', isError: true });
    trace.onRunStart({ runId, startedAt: Date.now() });
    fail('a', 'tool_arguments_invalid', 'range');
    for (const toolCallId of ['a', 'b', 'c']) trace.onToolStart({ runId, toolCallId });
    fail('b', 'tool_execution_failed', 'document');
    end('c');
    end('b');
    fail('c', 'tool_cancelled', 'selection');
    end('a');
    trace.onRunEnd({ runId, fromTipId: null, tipId: null, endedAt: Date.now(), status: 'aborted' });
    await trace.flush();
    const readNote = () => {
      const entry = session.entries().reverse().find(e => e.type === 'custom' && e.customType === LANE_TRACE_NOTE);
      assert.ok(entry?.type === 'custom');
      return entry.data as unknown as import('../../electron/agentLane/laneTrace.mjs').LaneTraceRun;
    };
    assert.deepEqual(readNote().tools.map(tool => [tool.toolCallId, tool.failureCode, tool.issues]), [
      ['a', 'tool_arguments_invalid', ['range']], ['b', 'tool_execution_failed', ['document']], ['c', 'tool_cancelled', ['selection']],
    ]);
    assert.equal(readNote().unattributedFailureCount, 0);
    trace.onRunStart({ runId: 'missing', startedAt: Date.now() });
    fail(undefined, 'tool_arguments_invalid', 'unowned');
    trace.onRunEnd({ runId: 'missing', fromTipId: null, tipId: null, endedAt: Date.now(), status: 'failed' });
    await trace.flush();
    assert.equal(readNote().unattributedFailureCount, 1);
    assert.deepEqual(readNote().tools, []);
  } finally {
    await trace.close();
    await release();
  }
});

test('real lane records two sequential batches and excludes preflight from handler time', async t => {
  const fixture = await createLaneFixture(t, [
    { type: 'tool', calls: ['first', 'second'].map(id => ({ id, name: 'read_script', arguments: {} })) },
    { type: 'tool', calls: [{ id: 'third', name: 'read_script', arguments: {} }] },
    { type: 'text', text: 'Done.' },
  ], { hasUserInterface: true, spendPolicy: () => ({ mode: 'request' }) });
  const lane = await fixture.openLane(fixture.options);
  const submittedAt = Date.now();
  await lane.execute({ kind: 'prompt', text: 'Read three times.', submittedAt });
  const [row] = await readTurns(await openLaneTraceDirectory(fixture.projectDir, 'main'));
  assert.deepEqual(validateLaneTimingCompleteness(row), { ok: true, errors: [] });
  const missingApproval = structuredClone(row);
  missingApproval.timing!.calls[0].approval = null;
  assert.ok(validateLaneTimingCompleteness(missingApproval).errors.includes('first.approval'));
  assert.ok(!validateLaneTimingCompleteness(row, { requireDesktopPhases: true }).ok);
  const timing = row.timing!;
  assert.equal(timing.queue.submittedAt, submittedAt);
  assert.equal(timing.model.length, 3);
  assert.ok(timing.model.at(-1)!.ttftMs !== null);
  assert.deepEqual(timing.batches.map(b => [b.toolCallIds, b.peakExecuteConcurrency]), [[['first', 'second'], 1], [['third'], 1]]);
  assert.equal(timing.calls.length, 3);
  for (const call of timing.calls) {
    assert.ok(call.prepare && call.approval && call.execute && call.finalize);
    assert.ok(call.prepare.endedAt <= call.approval.startedAt);
    assert.ok(call.approval.endedAt <= call.execute.startedAt);
    assert.ok(call.execute.endedAt <= call.finalize.startedAt);
    assert.equal(call.approval.waitedForUser, false);
    assert.equal(call.visible, null);
    assert.equal(call.port, null);
  }
});

test('steer and follow-up retain their own queue clock and start a new batch sequence', async t => {
  const queuedAt = [Date.now() - 20, Date.now() - 10, Date.now()];
  const fixture = await createLaneFixture(t, [
    { type: 'deferred', beforeReply: async () => {
      await lane.execute({ kind: 'steer', text: 'Next instruction', submittedAt: queuedAt[1] });
      await lane.execute({ kind: 'follow-up', text: 'Last instruction', submittedAt: queuedAt[2] });
      return { type: 'tool', calls: [{ id: 'read-one', name: 'read_script', arguments: {} }] };
    } },
    { type: 'tool', calls: [{ id: 'read-two', name: 'read_script', arguments: {} }] },
    { type: 'text', text: 'Completed.' },
    { type: 'text', text: 'Followed up.' },
  ]);
  const lane = await fixture.openLane(fixture.options);
  await lane.execute({ kind: 'prompt', text: 'First instruction', submittedAt: queuedAt[0] });
  const rows = await readTurns(await openLaneTraceDirectory(fixture.projectDir, 'main'));
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map(row => row.timing?.queue.submittedAt), queuedAt);
  assert.deepEqual(rows.map(row => row.timing?.turnIndex), [0, 1, 2]);
  assert.deepEqual(rows.map(row => row.timing?.calls.map(call => call.batchIndex)), [[0], [0], []]);
  for (const row of rows) assert.deepEqual(validateLaneTimingCompleteness(row), { ok: true, errors: [] });
});
