import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { openLaneSession } from '../../electron/agentLane/laneSession.mjs';
import { createLaneNativeAssembly } from '../../electron/agentLane/laneNativeAssembly.mjs';
import { createExtendedLaneTools } from '../../electron/agentLane/laneExtendedTools.js';
import { createCanvasLaneTools } from '../../electron/agentLane/laneCanvasTools.js';
import { toModelVisibleSchema } from '../../electron/agentLane/laneToolSchema.mjs';
import { bindLaneTool } from '../../electron/agentLane/laneRuntimePort.js';
import { LANE_MODEL_TOOL_CATALOG, LANE_DEFERRED_TOOL_CATALOG } from '../../electron/agentLane/laneToolCatalog.js';
import { desktopT } from '../../electron/i18n.js';
import { generationPlanInputSchema } from '../../electron/shared/agentCapabilities/generationPlanSchemas.js';
import { createLaneFixture, mustConfirm } from './laneFixture.mjs';
import { openProbeLane, PROBE_CONTEXT } from './stage3ProbeHarness.mjs';

const sandbox = { active: true, operations: { exec: async () => ({ exitCode: 0 }) }, close: async () => undefined };
const closing = { type: 'text' as const, text: '完成。' };
const plan = () => LANE_DEFERRED_TOOL_CATALOG.find(s => s.name === 'add_shots')!;
const textOf = (result: { content: readonly { type: string; text?: string }[] }) => result.content.map(p => p.text ?? '').join('\n');

test('C19 · switching groups tells the model core tools remain callable', async t => {
  const f = await createLaneFixture(t, [
    { type: 'tool', calls: [{ id: 'switch', name: 'nomi_request_tools', arguments: { group: 'coding' } }] },
    { type: 'tool', calls: [{ id: 'core', name: 'read_script', arguments: {} }] }, closing,
  ]);
  const native = await createLaneNativeAssembly({ projectDir: f.projectDir, sandbox, bashTimeoutMs: 5000 });
  const request = native.tools.find(tool => tool.name === 'nomi_request_tools')!;
  const seed = await openLaneSession({ projectDir: f.projectDir, laneName: 'main' });
  native.bindActiveTools(seed.session);
  const result = await request.execute('switch', { group: 'coding' } as never);
  assert.match(textOf(result), /All tool groups remain available/);
  assert.equal('addedToolNames' in (result as object), false);
  assert.match(request.description, /without removing other tools/);
  const seededId = seed.sessionId;
  await seed.release();

  const probe = await openProbeLane(f, {
    ...f.options,
    systemPrompt: 'Read the creation document after switching groups.',
    tools: LANE_MODEL_TOOL_CATALOG.map(spec =>
      f.options.tools.find(tool => tool.name === spec.name) ?? bindLaneTool(spec, async () => {
        throw new Error('Unexpected domain call');
      })),
  }, { sessionId: seededId });
  const existingTools = await probe.harness.getTools();
  await probe.harness.setTools([...existingTools, ...native.tools]);
  await probe.lane.setActiveTools([...native.activeToolNames()]);
  assert.equal((await probe.lane.prompt('切组后读文稿', undefined, PROBE_CONTEXT)).ok, true);
  assert.match(JSON.stringify(f.http.requests.at(-1)?.body), /The opening scene/);
});

test('C26 · replay the first human failure and show a valid candidate example', async t => {
  const args = JSON.parse(await readFile('docs/plan/agent-lane-b1-evidence/c26-first-call.json', 'utf8'));
  const f = await createLaneFixture(t, [{ type: 'tool', calls: [{ id: 'bad', name: plan().name, arguments: args }] }, closing]);
  const lane = await f.openLane({ ...f.options, tools: createExtendedLaneTools({ execute: async () => { throw new Error('Invalid call must not execute'); } }) });
  await lane.execute({ kind: 'prompt', text: '试拍' });
  const body = JSON.stringify(f.http.requests.at(-1)?.body);
  // 2026-11-07：形状错在入参边界就说清哪个字段、该填什么，并带一个对的例子（不再在投影层补「应长这样」）。
  assert.match(body, /tool_arguments_invalid/);
  assert.match(body, /Example of a valid call: /);
  assert.ok(plan().examples.some(e => e.arguments.media === 'video' && (e.arguments.shots as Array<{ durationSec: number }>)?.some(s => s.durationSec > 0)));
  for (const e of plan().examples) assert.equal(plan().schema.safeParse(e.arguments).success, true);
});

test('C28 · lane hides preview while the external contract retains it', () => {
  assert.equal(plan().schema.safeParse({ operation: 'preview', operationId: 'op-one' }).success, false);
  const schema = toModelVisibleSchema(plan().schema, { toolName: plan().name });
  assert.doesNotMatch(JSON.stringify(schema), /preview/);
  assert.equal(generationPlanInputSchema.safeParse({ operation: 'preview', operationId: 'op-one' }).success, true);
});

// 20 动词里画布上建东西的常驻写动词是 make_artifact（生成类节点只归 add_shots）；契约 operation 仍是 create_canvas_nodes。
const canvasArgs = { fileType: 'markdown', title: '开场', content: '# 落日' };
const canvasTools = () => createCanvasLaneTools({ read: async () => ({}), write: async () => ({
  applied: true, operation: 'create_canvas_nodes', proposalId: 'op-proposal', clientIdToNodeId: { 'artifact-1': 'gen-v2-image-opening' },
  affectedNodeIds: ['gen-v2-image-opening'], affectedEdgeIds: [], connectedCount: 0, skippedEdges: [], reconciliation: { ok: true, deviationCount: 0 },
} as never) });

test('C27/C43 · auto-granted canvas write reports direct undoable application without ids in prose', async t => {
  const f = await createLaneFixture(t, [{ type: 'tool', calls: [{ id: 'write', name: 'make_artifact', arguments: canvasArgs }] }, closing],
    { hasUserInterface: true, spendPolicy: () => ({ mode: 'request' }) });
  const lane = await f.openLane({ ...f.options, tools: canvasTools() });
  await lane.execute({ kind: 'prompt', text: '创建开场' });
  const messages = f.http.requests.at(-1)!.body.messages as Array<{ role: string; content: unknown }>;
  const result = messages.filter(m => m.role === 'tool').map(m => String(m.content)).join('\n');
  assert.match(result, /Applied directly \(undoable\)/);
  assert.doesNotMatch(result, /gen-v2-|op-/);
});

// 系统提示里「用户当前的设置」只说跟着设置变的：发起生成先不先问、没有窗口可问时什么不能动。它必须跟着用户此刻的设置走，
// 不能停在打开 lane 那一刻；跟设置无关的工具一行都没有（它们自己的说明里写着）。
const settingsLines = (request: { body: { messages?: unknown } }): string[] => {
  const system = (request.body.messages as Array<{ role: string; content: unknown }>)
    .filter(m => m.role === 'system').map(m => typeof m.content === 'string' ? m.content : JSON.stringify(m.content)).join('\n');
  const [, section = ''] = system.split(`${desktopT('agent.authority.heading')}\n`);
  return section.split('\n\n')[0].split('\n');
};
const everyExtendedTool = () => createExtendedLaneTools({ execute: async () => ({ ok: true, text: 'fixture' }) });

test('C27 · the settings section follows the current settings and names only what they change', async t => {
  let mode: 'request' | 'direct' = 'request';
  const f = await createLaneFixture(t, [closing, closing], { hasUserInterface: true, spendPolicy: () => ({ mode }) });
  const lane = await f.openLane({ ...f.options, tools: everyExtendedTool() });
  await lane.execute({ kind: 'prompt', text: '看一下' });
  mode = 'direct';
  await lane.execute({ kind: 'prompt', text: '再看一下' });
  assert.deepEqual(settingsLines(f.http.requests[0]), [`- generate: ${desktopT('agent.authority.confirmSpend')}`]);
  assert.deepEqual(settingsLines(f.http.requests[1]), [`- generate: ${desktopT('agent.authority.directSpend')}`]);
});

test('C27 · with no window to ask in, the tools it refuses share one line', async t => {
  const f = await createLaneFixture(t, [closing], { hasUserInterface: false, spendPolicy: () => ({ mode: 'request' }) });
  const lane = await f.openLane({ ...f.options, tools: everyExtendedTool() });
  await lane.execute({ kind: 'prompt', text: '看一下' });
  const refused = settingsLines(f.http.requests[0]).filter(line => line.endsWith(`: ${desktopT('agent.authority.denied')}`));
  assert.equal(refused.length, 1, 'tools denied for the same reason share one line');
  const names = refused[0].slice('- '.length).split(': ')[0].split(', ');
  assert.ok(names.includes('delete_from_canvas') && names.includes('export_video') && !names.includes('read_timeline'));
});

test('C42 · steer immediately releases approval and precedes the next assistant request', async t => {
  const f = await createLaneFixture(t, [{ type: 'tool', calls: [{ id: 'write', name: 'write_script', arguments: { where: 'end', content: 'BAD' } }] }, closing],
    mustConfirm());
  const lane = await f.openLane(f.options);
  let ready!: () => void;
  const pending = new Promise<void>(r => { ready = r; });
  const unsub = lane.subscribe(p => { if (p.pending) ready(); });
  const run = lane.execute({ kind: 'prompt', text: '修改' });
  await pending;
  const admission = await lane.execute({ kind: 'prompt', text: '等等别动' }).then(() => true, () => false);
  const stillWaiting = lane.projection().pending;
  if (stillWaiting) await lane.execute({ kind: 'approval', toolCallId: stillWaiting.toolCallId, action: 'deny' });
  await run;
  unsub();
  assert.equal(admission, true, 'Running prompt must be admitted as steer');
  assert.equal(stillWaiting, undefined, 'Steer itself must wake the pending approval');
  assert.doesNotMatch(f.document.text(), /BAD/);
  assert.match(JSON.stringify(f.http.requests[1].body.messages), /等等别动/);
  const parts = lane.projection().parts;
  const userIndex = parts.findIndex(p => p.kind === 'user' && p.text === '等等别动');
  const nextAssistant = parts.findIndex((p, i) => i > userIndex && p.kind === 'assistant-text');
  assert.ok(userIndex >= 0 && nextAssistant > userIndex, 'Persisted steer precedes the next assistant entry');
});

test('C43 class · ids remain in structured receipt for host reconciliation', async () => {
  const result = await canvasTools().find(t => t.name === 'make_artifact')!.execute(canvasArgs,
    { toolCallId: 'write', signal: new AbortController().signal });
  assert.ok(result.ok);
  assert.doesNotMatch(result.text, /gen-v2-|op-/);
  assert.match(JSON.stringify(result.details), /gen-v2-image-opening/);
});
