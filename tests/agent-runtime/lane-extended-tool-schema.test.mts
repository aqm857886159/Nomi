import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateToolArguments, type JsonObject } from '@earendil-works/pi-ai';
import { LANE_DEFERRED_TOOL_CATALOG } from '../../electron/agentLane/laneToolCatalog.js';
import { toModelVisibleSchema } from '../../electron/agentLane/laneToolSchema.mjs';

test('every deferred domain descriptor reaches the pi schema boundary', () => {
  for (const tool of LANE_DEFERRED_TOOL_CATALOG) {
    assert.doesNotThrow(() => toModelVisibleSchema(tool.schema, { toolName: tool.name }), tool.name);
  }
});

test('pi accepts typed shot options and rejects arbitrary dictionaries and nested values', () => {
  const options = [{ name: 'seed', value: '17' }, { name: 'enabled', value: 'true' }];
  const cases: Array<[string, JsonObject]> = [
    ['add_shots', { media: 'image', shots: [{ prompt: 'A sunrise' }], options }],
    ['add_anchors', { anchors: [{ kind: 'scene', title: 'Morning', prompt: 'A sunrise' }], options }],
    ['update_shots', { operationId: 'operation-1', items: [{ shotId: 'shot-1', prompt: 'A sunrise', options }] }],
    ['add_shots', { media: 'image', shots: [{ prompt: 'A sunrise' }], model: 'fixture@loopback', options }],
  ];
  for (const [name, args] of cases) {
    const spec = LANE_DEFERRED_TOOL_CATALOG.find(descriptor => descriptor.name === name)!;
    const tool = { name, description: spec.description, parameters: toModelVisibleSchema(spec.schema, { toolName: name }) };
    const call = (input: JsonObject) => validateToolArguments(tool, { id: 'call-1', type: 'toolCall', name, arguments: input });
    const validated = call(args);
    assert.equal(spec.schema.safeParse(validated).success, true);
    assert.deepEqual(validated, args);
    assert.throws(() => call({ ...args, parameters: { nested: { deep: true } } }));
    assert.throws(() => call({ ...args, options: [{ name: 'seed', value: { deep: true } }] }));
  }
});
