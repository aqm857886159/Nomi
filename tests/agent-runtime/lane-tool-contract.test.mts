// 阶段 2 · 模型可见工具契约的结构断言。
//
// 这一族回答的是一句话：**模型第一次就把参数写对，靠的是结构还是运气。**
// 每条正面断言都配一个阳性对照（R17）——少了对照，这些测试只能证明「今天碰巧是对的」，
// 证明不了「明天有人写回旧形状会被拦下」。而这一族的失败**在本地全部是绿的**：
// 一个根级 `anyOf`、一个 `{}`、一个过不了自己 schema 的示例，编译得过、单测过、
// 广播得出去，只有真模型会在下一次付费运行里用一次失败告诉你。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';

import { compile as compileJsonSchema } from '@earendil-works/pi-schema';
import { flattenDiscriminatedUnion, ConflictingBranchField } from '../../electron/shared/agentCapabilities/flatModelInput.js';
import {
  collectStructuralFailures, collectVendorCompatibilityFailures, resolveSchemaPointer, toPublishedJsonSchema,
  type JsonSchemaObject,
} from '../../electron/shared/agentCapabilities/modelVisibleJsonSchema.js';
import { CANVAS_WRITE_OPERATIONS, canvasWriteSemanticInputSchema } from '../../electron/shared/agentCapabilities/canvasWrite.js';
import { LANE_MODEL_TOOL_CATALOG, LANE_DEFERRED_TOOL_CATALOG, LANE_TOOL_BUDGET } from '../../electron/agentLane/laneToolCatalog.js';
import { renderLanePromptSections } from '../../electron/agentLane/lanePromptSections.js';
import {
  laneToolModelDescription, renderLaneToolFailure, laneToolFailureToRpc,
} from '../../electron/shared/agentLane/laneToolContract.js';
import { capabilitySupportsUndo } from '../../electron/shared/agentCapabilities/registry.js';
import { modelArgumentTolerance } from '../../electron/shared/agentCapabilities/modelArgumentTolerance.js';
import { VERB_EFFECTS, verbConsequence } from '../../electron/shared/agentCapabilities/verbDeclaration.js';
import { laneToolBillable, type ExecutionPolicy } from '../../electron/shared/agentLane/laneToolContract.js';

/** 产物按 JSON Schema 的形状读——`any` 会让门岗的字段名写错时静默通过。 */
interface PublishedSchema {
  type?: string;
  anyOf?: unknown[];
  required?: string[];
  properties?: Record<string, { type?: string; enum?: string[]; description?: string }>;
}

const published = (schema: z.ZodTypeAny): PublishedSchema => toPublishedJsonSchema(schema) as PublishedSchema;

function findings(schema: z.ZodTypeAny): string[] {
  const json = toPublishedJsonSchema(schema);
  const out: string[] = [];
  collectStructuralFailures(json, '', out);
  collectVendorCompatibilityFailures(json, '', out);
  return out;
}

// ── 目录本身 ────────────────────────────────────────────────────────────────

test('lane 的每个模型可见 schema 都干净：没有空 schema、没有根级 union、没有 const', () => {
  for (const spec of LANE_MODEL_TOOL_CATALOG) {
    assert.deepEqual(findings(spec.schema), [], `${spec.name} 的模型可见 schema 有问题`);
  }
  // 阳性对照：同一把尺子量一份「旧形状」——今天旧通路真正发给模型的那一份——必须报红。
  // 少了这条，上面那个 for 循环在尺子失效时也会全绿。
  const legacy = findings(canvasWriteSemanticInputSchema);
  assert.ok(legacy.length > 0, '旧的 canvas.write 契约必须被这把尺子判红，否则尺子是坏的');
  assert.ok(legacy.some((line) => /根是一个 anyOf/.test(line)), '旧形状的病灶就是根级 anyOf（G-01）');
});

test('每个示例都能通过它自己工具的 schema', () => {
  for (const spec of LANE_MODEL_TOOL_CATALOG) {
    assert.ok(spec.examples.length > 0, `${spec.name} 没有示例（#547：35/35 工具零示例）`);
    for (const example of spec.examples) {
      const parsed = spec.schema.safeParse(example.arguments);
      assert.ok(
        parsed.success,
        `${spec.name} 的示例「${example.when}」过不了自己的 schema：`
        + `${parsed.success ? '' : JSON.stringify(parsed.error.issues.slice(0, 3))}`,
      );
    }
  }
});

test('tool descriptions live once in the tool schema; system prompt carries only one-line menu + deduplicated guidelines', () => {
  for (const spec of LANE_MODEL_TOOL_CATALOG) {
    assert.equal(laneToolModelDescription(spec), spec.description);
    assert.ok(!laneToolModelDescription(spec).includes('\nExample'), `${spec.name} omits examples by default (reasoning models)`);
    const withExamples = laneToolModelDescription(spec, { includeExamples: true });
    for (const example of spec.examples) assert.ok(withExamples.includes(JSON.stringify(example.arguments)));
    const prompt = renderLanePromptSections([spec]);
    assert.ok(prompt.includes(`- ${spec.name}: ${spec.promptSnippet}`));
    assert.ok(!prompt.includes('Tool usage:'), 'System prompt must not duplicate full tool descriptions');
    for (const example of spec.examples) assert.ok(!prompt.includes(JSON.stringify(example.arguments)));
  }
  // stage_shot deduplicates entity subschemas via $defs while preserving all 4 plan required fields in serialized JSON Schema.
  const stageShot = LANE_MODEL_TOOL_CATALOG.find((spec) => spec.name === 'stage_shot')!;
  const stageJson = toPublishedJsonSchema(stageShot.schema);
  assert.ok(JSON.stringify(stageJson).length < 7_500, `stage_shot schema must stay compact (got ${JSON.stringify(stageJson).length})`);
  const effectiveRequired = (node: JsonSchemaObject): Set<string> => {
    const out = new Set<string>();
    const collect = (cur: JsonSchemaObject | undefined) => {
      if (!cur) return;
      if (Array.isArray(cur.required)) for (const key of cur.required) if (typeof key === 'string') out.add(key);
      if (typeof cur.$ref === 'string') collect(resolveSchemaPointer(stageJson, cur.$ref));
    };
    collect(node);
    return out;
  };
  const planProps = (stageJson.properties as Record<string, JsonSchemaObject>).plan.properties as Record<string, JsonSchemaObject>;
  const sceneProps = planProps.scene.properties as Record<string, JsonSchemaObject>;
  assert.ok(effectiveRequired(planProps.actors.items as JsonSchemaObject).has('id'), 'serialized JSON Schema must require plan.actors[].id');
  assert.ok(effectiveRequired(planProps.shots.items as JsonSchemaObject).has('id'), 'serialized JSON Schema must require plan.shots[].id');
  assert.ok(effectiveRequired(sceneProps.setPieces.items as JsonSchemaObject).has('id'), 'serialized JSON Schema must require plan.scene.setPieces[].id');
  assert.ok(effectiveRequired(planProps.blocking.items as JsonSchemaObject).has('actor'), 'serialized JSON Schema must require plan.blocking[].actor');
  const stageValidator = compileJsonSchema(stageJson, { coerce: true, unresolvedRefs: 'reject' });
  const validPlan = {
    scene: { environment: 'day', template: 'room', tags: ['room'], setPieces: [{ id: 'desk', kind: 'desk' }] },
    actors: [{ id: 'hero', kind: 'person', desc: 'hero', placement: { relation: 'at', ref: 's1-room-floor' } }],
    blocking: [{ actor: 'hero', verb: 'walk_to', target: 'desk', window: [0, 3] }],
    shots: [{ id: 's1', window: [0, 3], transitionIn: 'cut', subject: 'hero', size: '全景', angle: 'front', height: 'eye', move: { kind: 'static' } }],
  };
  assert.equal(stageValidator.parse({ plan: validPlan }).ok, true, 'valid plan must pass serialized JSON Schema');
  assert.equal(stageValidator.parse({
    plan: { ...validPlan, actors: [{ kind: 'person', desc: 'hero', placement: { relation: 'at', ref: 's1-room-floor' } }] },
  }).ok, false, 'serialized JSON Schema must reject plan.actors[] missing id');
  assert.equal(stageValidator.parse({
    plan: { ...validPlan, shots: [{ window: [0, 3], transitionIn: 'cut', subject: 'hero', size: '全景', angle: 'front', height: 'eye', move: { kind: 'static' } }] },
  }).ok, false, 'serialized JSON Schema must reject plan.shots[] missing id');
  assert.equal(stageValidator.parse({
    plan: { ...validPlan, scene: { ...validPlan.scene, setPieces: [{ kind: 'desk' }] } },
  }).ok, false, 'serialized JSON Schema must reject plan.scene.setPieces[] missing id');
  assert.equal(stageValidator.parse({
    plan: { ...validPlan, blocking: [{ verb: 'walk_to', target: 'desk', window: [0, 3] }] },
  }).ok, false, 'serialized JSON Schema must reject plan.blocking[] missing actor');
  assert.equal(stageValidator.parse({
    target: { directorNodeId: 'node-d1' },
    baseRevision: 'dplan-0123456789abcdef',
    edits: [
      { op: 'add', path: '/scene/setPieces/desk', value: { kind: 'desk' } },
      { op: 'add', path: '/blocking/hero', value: [{ verb: 'walk_to', target: 'desk', window: [0, 3] }] },
    ],
  }).ok, true, 'serialized JSON Schema must still accept partial edit values omitting path-derived id/actor');
});

test('工具预算是一条会挡人的规则，不是一句注释', () => {
  assert.ok(LANE_MODEL_TOOL_CATALOG.length <= LANE_TOOL_BUDGET);
  assert.ok(LANE_MODEL_TOOL_CATALOG.length > 0);
});

// ── 描述三通道（G-03）────────────────────────────────────────────────────────

test('三条描述通道各就各位，且 Guidelines 跨工具去重', () => {
  const rendered = renderLanePromptSections(LANE_MODEL_TOOL_CATALOG);
  for (const spec of LANE_MODEL_TOOL_CATALOG) {
    assert.ok(rendered.includes(`- ${spec.name}: ${spec.promptSnippet}`), `${spec.name} 不在 Available tools 菜单里`);
    assert.ok(!spec.promptSnippet.startsWith(spec.name), `${spec.name} 的 snippet 重复了自己的名字`);
  }
  // 去重是这条通道的**全部意义**：文档族有 5 个工具共享同 2 条纪律，渲染出来必须各只有一次。
  const lines = rendered.split('\n');
  const guidelineLines = lines.slice(lines.indexOf('Guidelines:') + 1);
  assert.equal(new Set(guidelineLines).size, guidelineLines.length, 'Guidelines 出现了重复行');
  const shared = 'Read before you write';
  assert.equal(guidelineLines.filter((line) => line.includes(shared)).length, 1);
  // 阳性对照：把去重摘掉会怎样——同一条纪律来自 5 个工具，不去重就是 5 行。
  const naive = LANE_MODEL_TOOL_CATALOG.flatMap((spec) => spec.promptGuidelines ?? []);
  assert.ok(naive.filter((line) => line.includes(shared)).length > 1, '这一族本来就该有重复，否则去重什么也没证明');
});

test('改完就落、能撤、不花钱的工具：后果只说一次，点到每一个', () => {
  const tools = [...LANE_MODEL_TOOL_CATALOG, ...LANE_DEFERRED_TOOL_CATALOG];
  const consequence = verbConsequence(tools.find((tool) => tool.name === 'add_clips')!);
  const said = renderLanePromptSections(tools).split('\n').filter((line) => line.includes(consequence));
  assert.equal(said.length, 1);
  const named = said[0].slice('- '.length, said[0].indexOf(':')).split(', ');
  assert.deepEqual(named, tools.filter((tool) => tool.effect === 'reversible_local' && tool.nextAction === 'none' && capabilitySupportsUndo(tool.contractId, tool.aliasBoundInput)).map((tool) => tool.name));
  assert.ok(named.includes('add_clips'));
  // 撤不回的各说各的，不混进这一句。
  assert.ok(!named.includes('save_skill'));
});

// ── 扁平化（G-01 / G-05）────────────────────────────────────────────────────

test('扁平化后的 schema 与原 union 接受/拒绝完全相同', () => {
  const flat = flattenDiscriminatedUnion(canvasWriteSemanticInputSchema, { name: 'canvas.write' });
  const cases: unknown[] = [
    { operation: 'tidy_canvas' },
    { operation: 'set_node_prompt', nodeId: 'n1', prompt: 'hello' },
    { operation: 'set_node_prompt', nodeId: 'n1' },
    { operation: 'set_node_prompt', nodeId: 'n1', prompt: 'hello', summary: 'cross-branch field' },
    { operation: 'connect_canvas_edges', edges: [] },
    { operation: 'connect_canvas_edges', edges: [{ sourceClientId: 'a', targetClientId: 'b' }] },
    { operation: 'create_staging_reference' },
    { operation: 'patch_shots', select: { kind: 'all' }, patch: { prompt: 'x' } },
    { operation: 'patch_shots', select: { kind: 'indexes' }, patch: { prompt: 'x' } },
    { operation: 'not_a_real_operation' },
  ];
  for (const value of cases) {
    assert.equal(
      flat.safeParse(value).success,
      canvasWriteSemanticInputSchema.safeParse(value).success,
      `扁平版与 union 对 ${JSON.stringify(value)} 的判断不一致`,
    );
  }
  // 至少要有一个接受、一个拒绝——否则「两边一致」可能只是「两边都全拒」。
  assert.ok(cases.some((value) => flat.safeParse(value).success));
  assert.ok(cases.some((value) => !flat.safeParse(value).success));
});

test('扁平化产物的根是对象，且判别字段是 enum 不是 const', () => {
  const flat = flattenDiscriminatedUnion(canvasWriteSemanticInputSchema, { name: 'canvas.write' });
  const json = published(flat);
  assert.equal(json.type, 'object');
  assert.equal(json.anyOf, undefined);
  assert.deepEqual(json.required, ['operation']);
  assert.equal(json.properties?.operation.type, 'string');
  // 数量不再手抄：以契约自己的 operation 清单为准（新增 set_node_text 后是 10 个），一个都不能在扁平化时掉。
  assert.deepEqual([...(json.properties?.operation.enum ?? [])].sort(), [...CANVAS_WRITE_OPERATIONS].sort(), '每个 operation 一个都不能在扁平化时掉');
});

test('扁平化保住跨字段约束——不是只把形状铺平', () => {
  // 这条是第一版实现真的犯过的错：从 `_def.schema` 取里面那个裸 union 做扁平化，
  // 外层 `superRefine` 的跨字段约束**静默消失**，`connect_canvas_edges` 给空数组当场合法。
  const flat = flattenDiscriminatedUnion(canvasWriteSemanticInputSchema, { name: 'canvas.write' });
  const rejected = flat.safeParse({ operation: 'connect_canvas_edges', edges: [] });
  assert.ok(!rejected.success);
  assert.match(rejected.error.issues[0].message, /at least one edge/);
});

test('lane 真正发布的三个画布工具带着跨字段约束，而不只是全量 union 的扁平版', () => {
  // 上一条测的是 `flattenDiscriminatedUnion(canvasWriteSemanticInputSchema)`——那不是 lane 发布的。
  // lane 发布的是三个语义分组，而分组是从 `.options` 拼出来的裸 union，**不会继承**外层的
  // `superRefine`。2026-09-07 合并评审实核：`connect_canvas_edges` 给空数组在发布版上是合法的。
  const byName = new Map(LANE_MODEL_TOOL_CATALOG.map((spec) => [spec.name, spec] as const));
  const rejects = (name: string, value: unknown, why: RegExp) => {
    const parsed = byName.get(name)!.schema.safeParse(value);
    assert.ok(!parsed.success, `${name} 应当拒绝 ${JSON.stringify(value)}`);
    assert.ok(parsed.error.issues.some((issue) => why.test(issue.message)), JSON.stringify(parsed.error.issues));
  };
  // 20 动词：画布写是三个动词；stage_shot 已是 3D-BOX 的 director.write（plan 与 edits 二选一，跨字段约束挂在它自己的 schema 上）。
  rejects('stage_shot', { target: { shotId: 's1' } }, /exactly one of plan/);
  rejects('stage_shot', { target: { shotId: 's1' }, plan: (byName.get('stage_shot')!.examples[0].arguments as { plan: unknown }).plan, edits: [{ op: 'remove', path: '/shots/a' }], baseRevision: 'r1' }, /exactly one of plan/);
  rejects('stage_shot', { target: { shotId: 's1', directorNodeId: 'n1' }, edits: [{ op: 'remove', path: '/shots/a' }], baseRevision: 'r1' }, /either shotId or directorNodeId/);
  rejects('stage_shot', { target: { directorNodeId: 'n1' }, edits: [{ op: 'remove', path: '/shots/a' }] }, /edits need target.directorNodeId and baseRevision/);
  // 别的动词的字段，形状合法（否则 ajv 那层就拒了，测不到组合那一层）。
  rejects('make_artifact', { fileType: 'table', title: 't', content: 'c', nodes: [{ clientId: 'c', kind: 'keyframe', title: 't', prompt: 'p' }] }, /Unrecognized key/);
  // 阳性对照：每个示例仍然通过（上面那条「每个示例都能通过」已经钉住），这里再钉一个最小合法值。
  assert.ok(byName.get('stage_shot')!.schema.safeParse({ target: { directorNodeId: 'n1' }, baseRevision: 'r1', edits: [{ op: 'replace', path: '/shots/a/move/kind', value: 'push_in' }] }).success);
});

test('每个字段的说明都标明它属于哪几个 operation', () => {
  const json = published(flattenDiscriminatedUnion(canvasWriteSemanticInputSchema, { name: 'canvas.write' }));
  // 扁平化把 9 张说明书合成一张，模型必须知道「这个字段属于哪个 operation」才填得对。
  assert.match(json.properties?.summary.description ?? '', /\[for create_canvas_nodes\]/);
  assert.match(json.properties?.shots.description ?? '', /\[for propose_storyboard_plan\]/);
});

test('同名字段在两支上形状不同时，扁平化拒收而不是替作者挑一个', () => {
  const conflicting = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('a'), value: z.string() }).strict(),
    z.object({ kind: z.literal('b'), value: z.number() }).strict(),
  ]);
  assert.throws(
    () => flattenDiscriminatedUnion(conflicting, { name: 'probe' }),
    (error: unknown) => error instanceof ConflictingBranchField && error.field === 'value',
  );
  // 阳性对照：同名同形状就该通过——否则这条规则等于禁掉了所有共享字段。
  const compatible = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('a'), value: z.string() }).strict(),
    z.object({ kind: z.literal('b'), value: z.string() }).strict(),
  ]);
  assert.doesNotThrow(() => flattenDiscriminatedUnion(compatible, { name: 'probe' }));
});

test('没有判别字段的 union 拒绝扁平化，而不是把语义放宽', () => {
  const noDiscriminator = z.union([
    z.object({ a: z.string() }).strict(),
    z.object({ b: z.string() }).strict(),
  ]);
  assert.throws(() => flattenDiscriminatedUnion(noDiscriminator, { name: 'probe' }), /判别字段/);
});

// ── 容忍是一族（§3.4 / G-06）─────────────────────────────────────────────────

test('容忍收下四种「意思对、形状错」，且不放宽任何语义', () => {
  const prepare = modelArgumentTolerance({
    arrayFields: ['nodes'],
    objectFields: ['camera'],
    fieldAliases: { content: ['text', 'body'] },
  });
  const items = [{ clientId: 'c1' }];
  // A · 整包参数被序列化成 JSON 字符串
  assert.deepEqual(prepare(JSON.stringify({ nodes: items })), { nodes: items });
  // B · 某个数组字段被序列化成 JSON 字符串（真机 18 次失败 100% 是这一条）
  assert.deepEqual(prepare({ nodes: JSON.stringify(items) }), { nodes: items });
  // C · 该给一元数组的地方给了单个对象（上游 pi 为它单开过 issue #7835）
  assert.deepEqual(prepare({ nodes: items[0] }), { nodes: items });
  // D · 字段名近义写错；认下之后别名键要**删掉**，否则 .strict() 会把这次正确意图毙掉
  assert.deepEqual(prepare({ text: 'hi' }), { content: 'hi' });
  // 嵌套对象字段同族
  assert.deepEqual(prepare({ camera: '{"angle":"front"}' }), { camera: { angle: 'front' } });

  // 阳性对照 ①：捏不出来就原样交给校验器，**不编一个空值**——
  // pi 的报错会带上路径和期望，那比我们瞎猜强得多。
  assert.deepEqual(prepare({ nodes: 'not json at all' }), { nodes: 'not json at all' });
  // 阳性对照 ②：正名在场时不认别名（否则别名会覆盖用户真正给的值）。
  assert.deepEqual(prepare({ content: 'right', text: 'wrong' }), { content: 'right', text: 'wrong' });
  // 阳性对照 ③：没声明成数组的字段不做单对象→数组的捏合。
  assert.deepEqual(prepare({ other: { a: 1 } }), { other: { a: 1 } });
});

test('容忍不做 pi 已经做的两件事', () => {
  // `normalizeOptionalNulls`（可选字段收到 null → 删键）与 `Value.Convert`（"5" → 5）
  // 是 pi 校验器内部的两道（`pi-ai/dist/utils/validation.js:280-296`）。我们再做一遍
  // 就是第二个容忍器——而两个互不认识的验证器正是 #547 §2.2③「8 行报错只有 1 行是真的」
  // 的成因。所以这里断言我们**没有**碰它们。
  const prepare = modelArgumentTolerance({ arrayFields: ['nodes'] });
  assert.deepEqual(prepare({ count: '5', maybe: null }), { count: '5', maybe: null });
});

// ── 错误契约（G-02 / §3.3）───────────────────────────────────────────────────

test('失败正文带机器码之外的人话与可行动下一步，且内外同源', () => {
  const failure = {
    code: 'capability_input_invalid',
    message: 'canvas.write does not have an operation called "make_video".',
    nextAction: 'Call it again with one of the listed operations.',
    allowed: ['tidy_canvas', 'set_node_prompt'],
    issues: [{ path: 'operation', kind: 'not_allowed' }],
  } as const;
  const rendered = renderLaneToolFailure(failure);
  assert.notEqual(rendered, failure.code, '模型收到错误码等于什么都没收到');
  assert.ok(rendered.includes(failure.message));
  assert.ok(rendered.includes('Next: '), '没有下一步的拒绝会让模型把同一个调用再发一遍');
  assert.ok(rendered.includes('tidy_canvas'), '合法值是模型自纠时最有用的一样东西');
  // 字段行出自入参拒收的唯一格式器（`toolInputIssues.renderToolInputIssue`）：路径 + 该填什么。
  assert.ok(rendered.includes('  - operation: value is not allowed.'));
  // 隐私边界：issue 不带 `received` 时**不回传收到的值**——用户文稿正文、素材路径都可能在参数里。
  // （短标量的回显只由 `issuesFromZod` / `issuesFromPiSchema` 判定后写进 `received`，见 `toolInputIssues.ts`。）
  assert.ok(!rendered.includes('make_video') || rendered.indexOf('make_video') === rendered.indexOf(failure.message) + failure.message.indexOf('make_video'));

  // 内外同源：同一个描述符的两个投影，字段一致。
  const rpc = laneToolFailureToRpc(failure) as Record<string, unknown>;
  assert.equal(rpc.code, failure.code);
  assert.equal(rpc.nextAction, failure.nextAction);
  assert.deepEqual(rpc.allowed, failure.allowed);
  // 阳性对照：没有 allowed/issues 时两个投影都不该凭空造出字段。
  const bare = { code: 'x', message: 'y', nextAction: 'z' } as const;
  assert.deepEqual(Object.keys(laneToolFailureToRpc(bare)).sort(), ['code', 'message', 'nextAction']);
  assert.ok(!renderLaneToolFailure(bare).includes('Allowed values'));
});

// ── 副作用自声明（阶段 2 评审第 ⑨ 维）─────────────────────────────────────────

const read = { kind: 'pure_read', executionMode: 'parallel', replay: 'safe' } as const;
const gate = { kind: 'user_gate', executionMode: 'sequential', replay: 'never' } as const;
const write = { ...gate, kind: 'reversible_write' } as const;
const external = { ...gate, kind: 'paid_or_external' } as const;

function checkPolicy(tool: { name: string; executionPolicy: ExecutionPolicy; executionMode?: string; replay?: string }, expected: ExecutionPolicy) {
  assert.equal(tool.executionMode, expected.executionMode, tool.name);
  assert.equal(tool.replay, expected.replay, tool.name);
  assert.deepEqual(tool.executionPolicy, expected, tool.name);
}

const domainTools = () => [...LANE_MODEL_TOOL_CATALOG, ...LANE_DEFERRED_TOOL_CATALOG].map(spec => ({
  ...spec, execute: async () => ({ ok: true as const, text: '' }),
}));

test('常驻和延迟工具按最严格的后果决定执行与重放', async () => {
  const { createLaneTools } = await import('../../electron/agentLane/laneTools.mjs');

  for (const spec of LANE_MODEL_TOOL_CATALOG) {
    assert.ok(VERB_EFFECTS.includes(spec.effect), `${spec.name}：effect 必须在四值词表里`);
    assert.equal(laneToolBillable(spec.effect), false, `${spec.name}：阶段 2 的 lane 上不该有花钱的工具`);
  }
  // 事实断言而不是同义反复：画布写入与文稿写入都是可撤的本地写；读是读。
  const byName = new Map(LANE_MODEL_TOOL_CATALOG.map((spec) => [spec.name, spec] as const));
  assert.equal(byName.get('make_artifact')?.effect, 'reversible_local');
  assert.equal(byName.get('write_script')?.effect, 'reversible_local');
  assert.equal(byName.get('read_script')?.effect, 'read');

  const built = createLaneTools(domainTools());
  const named = (name: string) => built.find(tool => tool.name === name)!;
  for (const name of ['ask_user', 'start_model_setup']) checkPolicy(named(name), gate);
  for (const name of ['generate', 'delete_from_canvas', 'export_video', 'cancel_job']) checkPolicy(named(name), external);
  for (const name of ['write_script', 'add_shots', 'add_anchors', 'update_shots', 'add_clips']) checkPolicy(named(name), write);
  // 改时间轴不用先问，但中断恢复时不能自己再改一遍。
  assert.equal(named('add_clips').replay, 'never');
  checkPolicy(named('read_script'), read);
  for (const tool of built) {
    const expected = tool.effect === 'irreversible' || tool.nextAction === 'user_sees_spend_card' ? external
      : tool.nextAction !== 'none' ? gate : tool.effect === 'read' ? read : write;
    checkPolicy(tool, expected);
  }

  // 阳性对照：词表外的效果必须在**装配期**被拒，而不是等崩溃恢复时多跑一次才发现。
  const readOnly = { ...LANE_MODEL_TOOL_CATALOG[0], execute: async () => ({ ok: true as const, text: '' }) };
  assert.throws(
    () => createLaneTools([{ ...readOnly, effect: 'undoable' as never }]),
    /declares effect "undoable"/,
  );
});

const nativeInput = {
  projectDir: process.cwd(), bashTimeoutMs: 5000, platform: 'win32' as const,
  sandbox: { active: true, operations: { exec: async () => { throw new Error('unexpected command'); } }, close: async () => {} },
};

test('原生权限、目录和两种命令执行器均有明确策略', async () => {
  const { createLaneNativeAssembly } = await import('../../electron/agentLane/laneNativeAssembly.mjs');
  const { tools, effects } = await createLaneNativeAssembly(nativeInput);
  const expected: Record<string, ExecutionPolicy> = {
    nomi_request_tools: gate, list_models: read, read, find: read, grep: read, ls: read,
    edit: write, write, bash: external, powershell: external,
  };
  assert.deepEqual(tools.map(t => t.name).sort(), Object.keys(expected).sort());
  const { checkedExecutableTools } = await import('../../electron/agentLane/laneTools.mjs');
  for (const tool of checkedExecutableTools(tools)) checkPolicy(tool, expected[tool.name]!);
  assert.equal(effects.nomi_request_tools, 'reversible_local');

  // Non-reasoning models (includeExamples: true) must receive list_models examples; reasoning models omit them.
  const defaultListModels = tools.find((tool) => tool.name === 'list_models')!;
  assert.ok(!defaultListModels.description.includes('\nExample'), 'list_models omits examples by default (reasoning models)');
  const nonReasoning = await createLaneNativeAssembly({ ...nativeInput, includeExamples: true });
  const nonReasoningListModels = nonReasoning.tools.find((tool) => tool.name === 'list_models')!;
  assert.ok(nonReasoningListModels.description.includes('\nExample'), 'non-reasoning models receive list_models example header');
  assert.ok(nonReasoningListModels.description.includes(JSON.stringify({ kind: 'video' })), 'non-reasoning models receive list_models example arguments');
});

test('原生工厂返回未登记的工具时拒绝装配', async () => {
  const { createLaneCodingTools, loadPiCodingToolFactories } = await import('../../electron/agentLane/laneCodingTools.mjs');
  const factories = await loadPiCodingToolFactories();
  const createReadTool = () => ({ ...factories.createReadTool(nativeInput.projectDir), name: 'unregistered' });
  await assert.rejects(createLaneCodingTools({ ...nativeInput, factories: { ...factories, createReadTool } }), /unregistered.*effect/);
});

test('最终装配拒绝漏标、未知效果、策略降级和投影漂移', async () => {
  const { createLaneTools, checkedExecutableTools } = await import('../../electron/agentLane/laneTools.mjs');
  const tools = createLaneTools(domainTools());
  const paid = tools.find(t => t.name === 'generate')!;
  assert.deepEqual(checkedExecutableTools(Object.freeze(tools)), tools);
  for (const bad of [
    { executionPolicy: undefined }, { executionPolicy: { ...external, kind: undefined } },
    { executionPolicy: { ...external, kind: 'unknown' } }, { effect: 'unknown' }, { effect: undefined },
    { nextAction: undefined }, { executionMode: 'parallel' }, { replay: 'safe' },
    { executionPolicy: { ...external, replay: 'safe' }, replay: 'safe' },
    { executionPolicy: { ...external, executionMode: 'parallel' }, executionMode: 'parallel' },
    { executionPolicy: read, executionMode: 'parallel', replay: 'safe' },
    { executionPolicy: write }, { executionPolicy: { ...external, replay: undefined }, replay: undefined },
  ]) {
    assert.throws(() => checkedExecutableTools([{ ...paid, ...bad } as never]), /generate/);
  }
});

// ── 动词 → 宿主契约的**贯通**断言（2026-09-18 根因）。
//
// 上面那族证的是「模型看到的 schema 自洽」，但模型写对了参数**不等于**宿主收得下：
// 中间还隔着 `verbToTransportCall` 那层改形状的翻译。2026-09-18 真机实测，用户点「新建方案」让
// Agent 照剧本出分镜，`add_shots` 连着三次被宿主判 `generation_input_invalid` —— 因为动词声明了
// 每镜 `title` 与 `durationSec`，翻译层原样递过去（还把 durationSec 改名成 durationSeconds），
// 而宿主 `generationPlanInputSchema` 的 `shots[]` 是 `.strict()`，这两个字段一个都不认。
// 分镜天生带标题和时长，于是这条路 100% 失败，用户看到的是「Agent 出不来分镜表」。
//
// 所以这条测试把**动词自己声明的示例**喂过翻译层、再喂进宿主 schema：两端对不上就当场红，
// 而不是等下一次真模型付费运行时才用一次失败告诉你。
test('动词 → 宿主契约贯通：声明的示例、以及真实分镜那种「字段填满」的调用，宿主都必须收得下', async () => {
  const { verbToTransportCall } = await import('../../electron/agentLane/laneVerbTransport.js');
  const { lanePlanSchemaFor, generationStatusInputSchema } = await import('../../electron/shared/agentCapabilities/generationPlanSchemas.js');
  const { GENERATION_METHODS } = await import('../../electron/shared/agentCapabilities/generation.js');
  const { VERB_DECLARATIONS } = await import('../../electron/shared/agentCapabilities/verbDeclarations.js');
  type Parser = { safeParse: (value: unknown) => { success: boolean; error?: { issues: Array<{ path: Array<string | number>; message: string }> } } };
  const hostSchemaFor = (toolName: string, input: unknown): Parser | undefined =>
    toolName === GENERATION_METHODS.plan ? lanePlanSchemaFor(input) as unknown as Parser
      : toolName === GENERATION_METHODS.status ? generationStatusInputSchema as unknown as Parser
        : undefined;
  const failures: string[] = [];
  const check = (label: string, toolName: string, args: unknown): void => {
    const transported = verbToTransportCall({ toolCallId: 't-1', toolName, args }, [{ vendor: 'apimart', modelId: 'image-1', modelAlias: null }]);
    if (!transported) return;
    const hostSchema = hostSchemaFor(transported.call.toolName, transported.call.args);
    if (!hostSchema) return;
    const parsed = hostSchema.safeParse(transported.call.args);
    if (parsed.success) return;
    const where = (parsed.error?.issues ?? []).map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`).join(' · ');
    failures.push(`${label} 被宿主拒收：${where}`);
  };

  // ① 每个动词自己声明的示例（下限）。
  for (const verb of VERB_DECLARATIONS) {
    for (const [index, example] of (verb.examples ?? []).entries()) {
      check(`${verb.name} 示例 #${index + 1}`, verb.name, example.arguments);
    }
  }

  // ② 真实分镜那一形状（上限）。示例只证「照抄示例能过」，而 2026-09-18 真机失败的恰恰是
  //    示例没覆盖的那条路：**多镜 + 每镜带标题和时长**。分镜天生长这样，所以这条必须单列。
  check('add_anchors · 道具', 'add_anchors', { anchors: [{ title: '白色纸船', kind: 'prop', prompt: '白色纸船停在水盆里，中性背景' }] });
  check('add_shots · 多镜 + 标题 + 时长', 'add_shots', {
    media: 'image', shots: [
      { title: '镜 1 · 全景', prompt: '雨后清晨的窗边水盆，全景', durationSec: 3 },
      { title: '镜 2 · 特写', prompt: '纸船缓慢转向的特写', durationSec: 3 },
    ],
  });

  assert.deepEqual(failures, [], `动词与宿主契约对不上：\n${failures.join('\n')}`);
});

// ── 「整份计划不能只有锚」这条约束，模型必须在发出调用之前就被告知 ──────────────
//
// 2026-09-18 真机 23 轮：`add_shots` 剩余的 27 次失败里 **11 次**是它。而模型的意图完全正确——
// 它在做标准分镜流程，先单独立视觉锚再排镜头（标题写着「角色锚｜林野」「陈默·人物设定」），
// 那正是我们自己的导演技能教它的。宿主拦得对（锚 = 被别的镜头复用的参考卡，全是锚自相矛盾），
// 但那条拦截住在宿主里，模型只能撞上去才知道。6 次里 5 次靠错误信息自纠了，每次白费一个来回，
// 还有 1 次整轮没救回来。约束搬到动词面之后，它在调用发出前就知道（R17）。
test('参考卡、镜头、修改各有独立入口，不靠角色字段或缺省 id 分派', async () => {
  const { VERB_DECLARATIONS } = await import('../../electron/shared/agentCapabilities/verbDeclarations.js');
  const examples = {
    add_anchors: { anchors: [{ kind: 'character', title: '林野', prompt: '25 岁，短发' }, { kind: 'scene', title: '家', prompt: '旧房子客厅，午后' }] },
    add_shots: { media: 'image', shots: [{ prompt: '定妆照一：正面' }, { prompt: '定妆照二：侧面' }] },
    update_shots: { operationId: 'op-1', items: [{ shotId: 'shot-1', prompt: '改一下提示词' }] },
  };
  for (const name of Object.keys(examples)) {
    const spec = VERB_DECLARATIONS.find(verb => verb.name === name)!;
    for (const [target, input] of Object.entries(examples)) assert.equal(spec.schema.safeParse(input).success, name === target, name + '/' + target);
    assert.equal(spec.schema.safeParse({ media: 'image', shots: [{ role: 'anchor', prompt: '角色锚：林野' }, { role: 'shot', prompt: '镜 1' }] }).success, false);
  }
});
