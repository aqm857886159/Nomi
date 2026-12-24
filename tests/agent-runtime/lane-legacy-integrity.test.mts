import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseLegacySource } from '../../electron/agentLane/laneLegacySources.js';
import { validateLegacySource } from '../../electron/agentLane/laneLegacyIntegrity.mjs';

const binding = { projectId: 'fixture', immutableProjectUuid: '12345678-1234-4234-8234-123456789abc', projectGeneration: 1 };

test('invalid and unsupported sources do not become valid empty imports', () => {
  assert.throws(() => validateLegacySource(parseLegacySource('agent-chat-v2', ''), binding));
  assert.throws(() => validateLegacySource(parseLegacySource('agent-chat-v2', '{"somethingElse":[]}'), binding));
  assert.doesNotThrow(() => validateLegacySource(parseLegacySource('agent-chat-v2', '{"sessions":{}}'), binding));
});

test('integrity errors never expose source ids or parser details', () => {
  const privateId = 'private-fixture-marker';
  assert.throws(() => validateLegacySource(parseLegacySource('agent-chat-v2', `{"bad":"${privateId}"}`), binding),
    error => error instanceof Error && error.message === 'legacy-source-integrity-or-binding-failed');
});
