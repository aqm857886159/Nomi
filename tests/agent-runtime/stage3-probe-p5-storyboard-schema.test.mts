// 阶段 3 前置探针 **P5**（方案 §4.3）的零额度那两半：分镜写动词
// ① 有多大（token）② 三条真机见过的畸形参数经 `prepareArguments` 能不能过。
// ③（真实模型三次调用、首调 operation 命中率）在 `stage3-probe-p5-real.electron.mts`，
// 它要 Electron 的 safeStorage 才读得到 app 设置里的 key，不在这个 runner 里跑。
//
// ① 的数字是**估计**：pi 自己的 `estimateTokens`（保守的字符启发式）。真实 tokenizer 的数
// 由 ③ 用「带 / 不带这个工具」两次请求的 prompt_tokens 之差量出来，写进研究文档；这里只钉
// 「今天的估计值」，让它长大时有人看见。
// ② 带阳性对照：同一批畸形喂给摘掉 `prepareArguments` 的对照臂，必须红。
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { estimateTokens } from '@earendil-works/pi-coding-agent';

import { laneToolTextOf } from '../../electron/shared/agentLane/laneContracts.js';
import { createExtendedLaneTools, type LaneExtendedPort } from '../../electron/agentLane/laneExtendedTools.js';
import type { LaneToolDescriptor } from '../../electron/agentLane/laneRuntimePort.js';
import { createLaneTools } from '../../electron/agentLane/laneTools.mjs';
import { SHOT_WRITES } from '../../electron/shared/agentCapabilities/isShotWrite.js';
import { createLaneFixture } from './laneFixture.mjs';

const TOOL = 'add_shots';
// 保留原来一次写入和单项完整参数表的上限；全部工具的成本由 evaluateLaneToolBudget 另核。
const CORE_TOKEN_BUDGET = 804;
const FULL_TOKEN_BUDGET = 1_733;
const SHOTS = [
  { title: '天台', prompt: 'Wide: she steps onto the rooftop, dusk light behind her.' },
  { title: '栏杆', prompt: 'Slow push-in as she leans on the railing and exhales.', durationSec: 4 },
];
const PLAN = { media: 'video', shots: SHOTS };

/** 三条畸形，都是 #547 §3.2 那一族（结构化值被二次序列化），各打在扁平 schema 的不同层。 */
const MALFORMED: ReadonlyArray<{ label: string; args: unknown }> = [
  { label: 'A · whole argument object serialized as a JSON string', args: JSON.stringify(PLAN) },
  { label: 'B · `shots` array serialized as a JSON string', args: { ...PLAN, shots: JSON.stringify(SHOTS) } },
  { label: 'C · a single shot object where the array goes', args: { ...PLAN, shots: SHOTS[0] } },
];

function port(writes: unknown[]): LaneExtendedPort {
  return {
    execute: async (call) => { writes.push(call.args); return { ok: true, result: { operation: { operationId: 'op-1', state: 'draft', cardHidden: true } } }; },
  };
}

function withoutTolerance(descriptors: readonly LaneToolDescriptor[]): LaneToolDescriptor[] {
  return descriptors.map(({ prepareArguments: _dropped, ...rest }) => ({ ...rest }));
}

test('P5 ① · sizes of all three shot writing tools on the lane', () => {
  const tools = createLaneTools(createExtendedLaneTools(port([])));
  const estimate = (text: string) => estimateTokens({ role: 'user', content: [{ type: 'text', text }], timestamp: 0 });
  for (const name of SHOT_WRITES) {
    const tool = tools.find(item => item.name === name);
    assert.ok(tool, name);
    const size = estimate(JSON.stringify(tool.parameters)) + estimate(tool.description);
    console.log(`[P5①] ${name}: ≈ ${size} tokens`);
    assert.ok(size <= FULL_TOKEN_BUDGET, name + ': ' + size);
    if (name === TOOL) assert.ok(size <= CORE_TOKEN_BUDGET, 'new shot core: ' + size);
  }
});

test('P5 author fields stay with the correct action and each object is closed', () => {
  const tools = createLaneTools(createExtendedLaneTools(port([])));
  const arrayExpected = {
    add_shots: ['shots', 'prompt', 'firstFramePrompt', 'anchorIds', 'sceneId'],
    add_anchors: ['anchors', 'kind', 'title', 'prompt', 'references'],
    update_shots: ['items', 'shotId', 'reset', 'firstFrameModel', 'durationSec'],
  } as const;
  for (const name of SHOT_WRITES) {
    const spec = tools.find(item => item.name === name)!.parameters as { properties: Record<string, { items?: { properties: object; additionalProperties: boolean } }>; additionalProperties: boolean };
    assert.equal(spec.additionalProperties, false);
    if (name === 'arrange_shots') {
      for (const field of ['remove', 'move', 'duplicate', 'title']) assert.ok(field in spec.properties, name + '/' + field);
      for (const field of ['storyboard', 'keyframe', 'parameters', 'taskKind', 'card', 'carrier', 'scope']) assert.equal(field in spec.properties, false, field);
      continue;
    }
    const [key, ...fields] = arrayExpected[name];
    const item = spec.properties[key]!.items!;
    assert.equal(item.additionalProperties, false);
    for (const field of fields) assert.ok(field in item.properties, name + '/' + field);
    for (const field of ['storyboard', 'keyframe', 'parameters', 'taskKind', 'card', 'carrier', 'scope']) assert.equal(field in item.properties, false, field);
  }
});

async function firstCallSucceeds(t: TestContext, arm: 'with-tolerance' | 'without-tolerance', args: unknown) {
  const writes: unknown[] = [];
  const tools = createExtendedLaneTools(port(writes));
  const fixture = await createLaneFixture(t, [
    { type: 'tool', calls: [{ id: 'first', name: TOOL, arguments: args }] },
    { type: 'text', text: 'Done.' },
  ]);
  const lane = await fixture.openLane({ ...fixture.options, tools: arm === 'with-tolerance' ? tools : withoutTolerance(tools) });
  await lane.execute({ kind: 'prompt', text: 'Save the storyboard.' });
  const result = lane.projection().parts.find((part) => part.kind === 'tool' && part.toolCall.toolCallId === 'first');
  assert.ok(result?.kind === 'tool' && (result.toolCall.status === 'completed' || result.toolCall.status === 'failed'));
  return { ok: result.toolCall.status === 'completed', text: laneToolTextOf(result.toolCall), writes };
}

for (const shape of MALFORMED) {
  test(`P5 ② · ${shape.label} passes prepareArguments → ajv, and the shots arrive as an array`, async (t) => {
    const treated = await firstCallSucceeds(t, 'with-tolerance', shape.args);
    assert.equal(treated.ok, true, `first call is not an error: ${treated.text}`);
    assert.equal(treated.writes.length, 1, 'exactly one write reached the domain port');
    const written = treated.writes[0] as { shots?: unknown };
    assert.ok(Array.isArray(written.shots), 'the shots arrive as an array, not JSON text');
    assert.deepEqual(written.shots, shape.label.startsWith('C') ? [SHOTS[0]] : SHOTS);

    // 阳性对照：C（单对象包成单元素数组）在 pi-schema@1.7.0 下已由原生 CoercingValidator 覆盖；
    // A/B（二次 JSON 编码字符串）没有容忍钩子时仍必须被拒。
    const control = await firstCallSucceeds(t, 'without-tolerance', shape.args);
    if (shape.label.startsWith('C')) {
      assert.equal(control.ok, true, 'pi-schema@1.7.0 natively coerces a single object into a 1-element array');
      assert.deepEqual(control.writes, [{ ...PLAN, shots: [SHOTS[0]] }]);
    } else {
      assert.equal(control.ok, false, 'the control arm (no prepareArguments) rejects JSON-stringified shots');
      assert.equal(control.writes.length, 0, 'and nothing reached the domain port');
    }
  });
}
