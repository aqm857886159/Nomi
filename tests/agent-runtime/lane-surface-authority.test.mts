import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { z } from 'zod';
import type { LaneComposerContext } from '../../electron/shared/agentLane/laneDesktopContracts.js';
import { LANE_MODEL_TOOL_CATALOG, LANE_DEFERRED_TOOL_CATALOG } from '../../electron/agentLane/laneToolCatalog.js';
import { bindLaneTool } from '../../electron/agentLane/laneRuntimePort.js';
import { modelToolCapabilityId } from '../../electron/shared/agentCapabilities/modelFacingTools.js';
import { CAPABILITY_CONTRACTS, capabilityContractById } from '../../electron/shared/agentCapabilities/registry.js';
import { createLaneFixture, FIXTURE_DESCRIBE } from './laneFixture.mjs';

// 三个工作页 + 没带页面的一次发起。执行前没有任何一道拦截读「从哪一页发起」。
const PAGES = [
  { name: 'preview', target: { kind: 'timeline' } },
  { name: 'generation', target: { kind: 'canvas', nodeIds: [] } },
  { name: 'creation', target: { kind: 'document', documentId: 'doc', anchor: { kind: 'whole-document' } } },
  { name: 'no page', target: undefined },
] as const;
const contextFor = (target: (typeof PAGES)[number]['target']) =>
  ({ approvalPolicy: { mode: 'request' }, ...(target ? { target } : {}) }) as unknown as LaneComposerContext;

async function callOnce(t: TestContext, options: Readonly<{
  call: Readonly<{ name: string; args: Record<string, unknown> }>;
  target: (typeof PAGES)[number]['target'];
  tools: (run: () => Promise<{ ok: true; text: string }>) => ReturnType<typeof bindLaneTool>[];
  answer: 'allow-once' | 'deny';
  nothingToRevoke?: boolean;
}>) {
  const fixture = await createLaneFixture(t, [
    { type: 'tool', calls: [{ id: 'verb-call', name: options.call.name, arguments: options.call.args }] },
    { type: 'text', text: 'Done.' },
  ]);
  let executions = 0;
  const asked: Array<string | undefined> = [];
  const lane = await fixture.openLane({ ...fixture.options,
    input: { capture: () => contextFor(options.target), activate: () => {}, rewritePayload: payload => payload,
      providerContent: async message => message.content },
    tools: options.tools(async () => { executions++; return { ok: true, text: 'applied' }; }),
    approval: { hasUserInterface: true, spendPolicy: () => ({ mode: 'request' }) },
    toolLifecycle: { prepare: async () => {}, approved: async () => {}, settled: () => {},
      nothingToRevoke: () => options.nothingToRevoke === true },
  });
  const answered = new Set<string>();
  const unsubscribe = lane.subscribe(projection => {
    const pending = projection.pending;
    if (!pending || answered.has(pending.toolCallId)) return;
    answered.add(pending.toolCallId);
    asked.push(pending.effectClass);
    void lane.execute({ kind: 'approval', toolCallId: pending.toolCallId, action: options.answer });
  });
  fixture.after(unsubscribe);
  await lane.execute({ kind: 'prompt', text: 'Go.' });
  return { executions, asked, reply: JSON.stringify(fixture.http.requests[1]?.body) };
}

// 类测试：登记表里每一个会改东西的契约，从哪一页发起都走得到确认卡或执行。
for (const contract of CAPABILITY_CONTRACTS.filter(entry => entry.effect !== 'read')) {
  test(`${contract.id} reaches its card or execution from every page`, async t => {
    for (const page of PAGES) {
      const run = await callOnce(t, {
        call: { name: 'mutate_surface', args: {} }, target: page.target, answer: 'allow-once',
        tools: execute => [{ name: 'mutate_surface', contractId: contract.id, description: 'Mutate.',
          nextAction: 'none', describe: FIXTURE_DESCRIBE, schema: z.object({}), examples: [], effect: 'irreversible',
          execution: { timeoutMs: 30_000 }, execute }],
      });
      assert.equal(run.executions, 1, `${contract.id} from ${page.name}: ${run.reply}`);
    }
  });
}

// 真动词：导出、停任务、删画布。任何一页都先弹不可撤回那一档的卡；点了才执行，拒了什么都不发生。
const DESTRUCTIVE_VERBS = [
  { name: 'export_video', args: { expectedRevision: 'revision-1' } },
  { name: 'cancel_job', args: { domain: 'export', jobId: 'export-1' } },
  { name: 'cancel_job', args: { domain: 'generation', jobId: 'op-1' } },
  { name: 'delete_from_canvas', args: { nodeIds: ['node-1'] } },
] as const;
for (const verb of DESTRUCTIVE_VERBS) for (const answer of ['allow-once', 'deny'] as const) {
  test(`${verb.name} ${JSON.stringify(verb.args)} asks first on every page, ${answer}`, async t => {
    for (const page of PAGES) {
      const run = await callOnce(t, {
        call: verb, target: page.target, answer,
        tools: execute => LANE_DEFERRED_TOOL_CATALOG.filter(spec => spec.name === verb.name)
          .map(spec => bindLaneTool(spec, execute)),
      });
      assert.equal(run.asked.length, 1, `${page.name} must show one card: ${run.reply}`);
      assert.notEqual(run.asked[0], 'reversible_local', page.name);
      assert.equal(run.executions, answer === 'deny' ? 0 : 1, `${page.name}: ${run.reply}`);
    }
  });
}

// 双域动词按 `domain` 认契约：审批、执行前检查、回执读的是同一个函数。
for (const [name, generation, exportId] of [
  ['check_job', 'generation.run.read', 'export.read'],
  ['cancel_job', 'generation.cancel', 'export.write'],
] as const) {
  test(`${name} resolves one contract per domain`, () => {
    const spec = [...LANE_MODEL_TOOL_CATALOG, ...LANE_DEFERRED_TOOL_CATALOG].find(entry => entry.name === name)!;
    for (const [domain, expected] of [['generation', generation], ['export', exportId]] as const) {
      const raw = { domain, jobId: 'job-1' };
      assert.equal(modelToolCapabilityId(spec, raw), expected);
      assert.equal(modelToolCapabilityId(spec, spec.schema.parse(raw)), expected, 'parsed args agree with raw args');
      assert.ok(capabilityContractById(expected), expected);
    }
  });
}

for (const probe of [
  { name: 'read', args: { path: 'sentinel.txt' } },
  { name: 'bash', args: { command: 'printf executed > sentinel.txt' } },
  { name: 'write', args: { path: 'sentinel.txt', content: 'executed' } },
]) {
  test(`locked ${probe.name} returns denial before approval without a sandbox`, async t => {
    const { SandboxManager } = await import('@anthropic-ai/sandbox-runtime');
    const { writeFile, readFile } = await import('node:fs/promises');
    const { join } = await import('node:path');
    t.mock.method(SandboxManager, 'isSupportedPlatform', () => false);
    const fixture = await createLaneFixture(t, [
      { type: 'tool', calls: [{ id: 'locked-call', name: probe.name, arguments: probe.args }] },
      { type: 'text', text: 'Denied.' },
    ]);
    const sentinel = join(fixture.projectDir, 'sentinel.txt');
    await writeFile(sentinel, 'not executed');
    const lane = await fixture.openLane({ ...fixture.options,
      tools: [...LANE_MODEL_TOOL_CATALOG, ...LANE_DEFERRED_TOOL_CATALOG].map(spec => bindLaneTool(spec, async () => ({ ok: true, text: 'fixture' }))),
      native: { settingsRoot: join(fixture.projectDir, 'settings'), skills: [] },
      approval: { hasUserInterface: true, spendPolicy: () => ({ mode: 'request' }) },
    });
    let pendingSeen = false;
    const unsubscribe = lane.subscribe(projection => {
      if (projection.pending) {
        pendingSeen = true;
        void lane.execute({ kind: 'approval', toolCallId: projection.pending.toolCallId, action: 'deny' });
      }
    });
    fixture.after(unsubscribe);
    await lane.execute({ kind: 'prompt', text: 'Try the locked project operation.' });
    assert.equal(pendingSeen, false, 'Missing coding authority must not ask for approval');
    const messages = JSON.stringify(fixture.http.requests[1]?.body.messages);
    assert.match(messages, /Request coding before accessing project files/);
    assert.match(messages, /nomi_request_tools.*coding/);
    assert.doesNotMatch(messages, /not executed/);
    assert.ok(lane.projection().parts.some(part => part.kind === 'tool' && part.toolCall.status === 'failed'));
    assert.equal(await readFile(sentinel, 'utf8'), 'not executed');
  });
}

// 宿主接线：账本说什么都撤不回时，停任务不出卡、直接执行；别的动词不受这句话影响（闸只改「要问人」那一种结论）。
test('a stop with nothing left to revoke runs without a card from every page', async t => {
  for (const page of PAGES) {
    const run = await callOnce(t, {
      call: { name: 'cancel_job', args: { domain: 'generation', jobId: 'op-1' } }, target: page.target, answer: 'deny',
      nothingToRevoke: true,
      tools: execute => LANE_DEFERRED_TOOL_CATALOG.filter(spec => spec.name === 'cancel_job')
        .map(spec => bindLaneTool(spec, execute)),
    });
    assert.deepEqual(run.asked, [], `${page.name}: ${run.reply}`);
    assert.equal(run.executions, 1, `${page.name}: ${run.reply}`);
  }
});
