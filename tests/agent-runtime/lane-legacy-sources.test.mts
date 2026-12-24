import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parseLegacySource } from '../../electron/agentLane/laneLegacySources.js';
import { readRecordedConversations } from './replayShadowSources.mjs';

test('AI SDK decoder preserves null results, mixed content and empty sessions without mutation', () => {
  const raw = { sessions: { a: [{ role: 'user', content: [{ type: 'file', data: 'never-read' }] },
    { role: 'tool', content: [{ type: 'tool-result', result: null, output: 'must-not-substitute' }] }, false], b: [] } };
  const result = parseLegacySource('agent-chat-v2', JSON.stringify(raw));
  assert.deepEqual(result.conversations[0].items.map(item => item.raw), raw.sessions.a);
  assert.equal(result.conversations[1].state, 'empty');
});

test('empty, malformed, unsupported and invalid UTF-8 are explicit, never successful empty history', () => {
  assert.equal(parseLegacySource('agent-chat-v2', '{"sessions":{}}').status, 'decoded');
  assert.equal(parseLegacySource('agent-chat-v2', '').status, 'invalid');
  assert.equal(parseLegacySource('agent-chat-v2', new Uint8Array([0xff])).status, 'invalid');
  assert.equal(parseLegacySource('agent-chat-v2', '{"somethingElse":[]}').status, 'unsupported');
});

test('L2 uses the shared decoder for agent-chat-v2', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nomi-legacy-source-'));
  try {
    const projectsRoot = join(root, 'projects'); const hostRoot = join(root, 'host');
    const project = join(projectsRoot, 'fixture', '.nomi');
    await mkdir(project, { recursive: true }); await mkdir(hostRoot, { recursive: true });
    await writeFile(join(project, 'agent-session.json'), JSON.stringify({ sessions: { a: [
      { role: 'assistant', content: 'sdk reply' },
      { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'call', result: null, output: 'wrong' }] },
    ] } }));
    const result = await readRecordedConversations({ projectsRoot, hostRoot });
    assert.equal(result.conversations.length, 1);
    assert.deepEqual(result.scans.map(scan => scan.turns), [1]);
    assert.deepEqual(result.scans.map(scan => scan.unreadable), [[]]);
    assert.equal(result.conversations[0].messages[1].role, 'toolResult');
    assert.deepEqual(result.conversations[0].messages[1],
      { role: 'toolResult', toolCallId: 'call', toolName: 'unknown', text: 'null', isError: false });
  } finally { await rm(root, { recursive: true, force: true }); }
});
