import assert from 'node:assert/strict';
import fs from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { migrateLaneLegacy } from '../../electron/agentLane/laneLegacyMigration.mjs';
import { openLaneHistory } from '../../electron/agentLane/laneHistory.mjs';
import { openLaneSession } from '../../electron/agentLane/laneSession.mjs';
import { createLaneFixture } from './laneFixture.mjs';

const binding = { projectId: 'fixture', immutableProjectUuid: '12345678-1234-4234-8234-123456789abc', projectGeneration: 1 };
const labels = { summaryPrefix: 'Legacy summary: ', unverifiedToolResult: 'Legacy outcome unverified.' };

test('agent-chat-v2 completes archive/import/cold reopen in array order without any network requests', async t => {
  const fx = await createLaneFixture(t, [
    { type: 'tool', calls: [{ id: 'new-read', name: 'read_script', arguments: {} }] },
    { type: 'text', text: 'continued' },
  ]);
  const source = {
    name: 'agent-chat-v2',
    file: join(fx.projectDir, '.nomi', 'agent-session.json'),
    parts: 2,
    items: 2,
    value: { sessions: { history: [{ role: 'user', content: 'first' }, { role: 'assistant', content: 'second' }] } },
  };
  fs.mkdirSync(join(fx.projectDir, '.nomi'), { recursive: true });
  const bytes = Buffer.from(JSON.stringify(source.value)); fs.writeFileSync(source.file, bytes);
  const options = { projectDir: fx.projectDir, userDataDir: fx.projectDir, binding, locale: 'en' as const, labels: () => labels };
  const result = await migrateLaneLegacy(options);
  assert.equal(result.sourceItems, source.items); assert.equal(result.parts, source.parts);
  const manifest = JSON.parse(fs.readFileSync(join(fx.projectDir, '.nomi', 'lane-legacy-migration.json'), 'utf8'));
  assert.deepEqual(fs.readFileSync(join(fx.projectDir, '.nomi', 'legacy-archive', manifest.transactionId, `${source.name}.json`)), bytes);
  assert.equal(fs.existsSync(source.file), false);
  const lane = await openLaneHistory({ projectDir: fx.projectDir, laneName: manifest.targets[0].laneName });
  try {
    const projection = lane.projection();
    assert.equal(projection.parts.length, source.parts);
    assert.deepEqual(projection.parts.filter(part => part.kind === 'user' || part.kind === 'assistant-text').map(part => part.text), ['first', 'second']);
    assert.equal(projection.legacy?.missingToolArguments, false);
  } finally { await lane.close(); }
  assert.equal(fx.http.requests.length, 0);
  const continued = await fx.openLane({ ...fx.options, laneName: manifest.targets[0].laneName });
  await continued.execute({ kind: 'prompt', text: 'Read the current document.' });
  assert.equal(fx.http.requests.length, 2);
  const firstRequest = fx.http.requests[0].body as { tools?: Array<{ function?: { name?: string } }> };
  assert.ok(firstRequest.tools?.some(tool => tool.function?.name === 'read_script'));
  assert.ok(continued.projection().parts.some(part => part.kind === 'tool' && part.toolCall.toolCallId === 'new-read' && part.toolCall.status === 'completed'));
  await continued.close();
  const again = await fx.openLane({ ...fx.options, laneName: manifest.targets[0].laneName });
  assert.equal(again.projection().legacy?.arrayOrder, false);
  await again.close();
  assert.equal(fx.http.requests.length, 2);
});

test('reserved migration session refuses a preexisting foreign session without overwriting it', async t => {
  const fx = await createLaneFixture(t, []); const lane = await fx.openLane({ ...fx.options, laneName: 'occupied' });
  const sessionId = lane.sessionId; await lane.close();
  await assert.rejects(() => openLaneSession({ projectDir: fx.projectDir, laneName: 'occupied',
    createSessionId: '22345678-1234-4234-8234-123456789abc' }), /legacy-target-session-conflict/);
  const cold = await openLaneHistory({ projectDir: fx.projectDir, laneName: 'occupied' });
  try { assert.equal(cold.sessionId, sessionId); } finally { await cold.close(); }
});
