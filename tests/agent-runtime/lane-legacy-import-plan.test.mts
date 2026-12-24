import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseLegacySource } from '../../electron/agentLane/laneLegacySources.js';
import { planLegacyImport } from '../../electron/agentLane/laneLegacyImportPlan.mjs';
import { projectLaneSnapshot } from '../../electron/shared/agentLane/laneProjection.js';
import { createLaneFixture } from './laneFixture.mjs';
import { openProbeLane, PROBE_CONTEXT } from './stage3ProbeHarness.mjs';

const binding = { projectId: 'fixture', immutableProjectUuid: '12345678-1234-4234-8234-123456789abc', projectGeneration: 1 };
const labels = { summaryPrefix: 'Legacy summary: ', unverifiedToolResult: 'Legacy tool outcome is unverified.' };
const source = (value: unknown) => parseLegacySource('agent-chat-v2', JSON.stringify(value));

test('AI SDK preserves explicit null output and mixed assistant parts, archives orphan and unknown content', () => {
  const plan = planLegacyImport([source({ sessions: { a: [
    { role: 'assistant', content: [{ type: 'text', text: 'before' }, { type: 'reasoning', text: 'think' },
      { type: 'tool-call', toolCallId: 'c', toolName: 'read', args: {} }] },
    { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'c', toolName: 'read', result: null, output: 'wrong' }] },
    { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'orphan', toolName: 'read', result: 'untrusted' }] },
    { role: 'user', content: [{ type: 'file', data: 'file:///never-read' }] },
  ] } })], binding, labels).conversations[0];
  assert.deepEqual(plan.operations.map(op => op.sourceIndex), [0, 1, 2, 3]);
  assert.equal(plan.expectedParts, 5);
  const output = plan.operations[1];
  assert.ok(output.type === 'message' && output.message.role === 'toolResult');
  assert.deepEqual(output.message.content, [{ type: 'text', text: 'null' }]);
  assert.equal(plan.operations[2].type, 'custom');
  assert.equal(plan.operations[3].type, 'custom');
});

test('dangling and duplicate calls are inert', () => {
  const call = { role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'same', toolName: 'read', args: {} }] };
  const plan = planLegacyImport([source({ sessions: { a: [call, call] } })], binding, labels);
  assert.deepEqual(plan.conversations[0].operations.map(op => op.type), ['custom', 'custom']);
});

test('one invalid result in a multi-call message archives the entire connected group without orphaning its siblings', () => {
  const plan = planLegacyImport([source({ sessions: { a: [
    { role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'a', toolName: 'read', args: {} },
      { type: 'tool-call', toolCallId: 'b', toolName: 'read', args: {} }] },
    { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'a', toolName: 'read', result: 'ok' },
      { type: 'tool-result', toolCallId: 'b', toolName: 'wrong-name', result: 'bad' }] },
  ] } })], binding, labels).conversations[0];
  assert.deepEqual(plan.operations.map(op => [op.type, op.sourceIndex]), [['custom', 0], ['custom', 1]]);
});

test('agent-chat-v2 uses real public append APIs and retains part counts/order after cold reopen with zero requests', async t => {
  const input = source({ sessions: { a: [{ role: 'user', content: 'hello' },
    { role: 'assistant', content: [{ type: 'text', text: 'reply' }, { type: 'reasoning', text: 'reason' }] }] } });
  const plan = planLegacyImport([input], binding, labels).conversations[0];
  const fixture = await createLaneFixture(t, []);
  const opened = await openProbeLane(fixture, fixture.options);
  for (const op of plan.operations) {
    if (op.type === 'message') await opened.lane.appendMessage(op.message, PROBE_CONTEXT);
    else await opened.lane.appendCustomEntry(op.customType, op.data, PROBE_CONTEXT);
  }
  const watch = await opened.lane.watch(PROBE_CONTEXT);
  const before = projectLaneSnapshot(watch.snapshot, opened.modelFacts).parts;
  assert.equal(before.length, plan.expectedParts);
  assert.deepEqual(before.map(part => part.sequence), before.map((_, index) => index));
  watch.unsubscribe();
  await opened.close();
  const reopened = await openProbeLane(fixture, fixture.options, { sessionId: opened.sessionId });
  const cold = await reopened.lane.watch(PROBE_CONTEXT);
  assert.deepEqual(projectLaneSnapshot(cold.snapshot, reopened.modelFacts).parts, before);
  assert.equal(fixture.http.requests.length, 0);
  cold.unsubscribe();
});
