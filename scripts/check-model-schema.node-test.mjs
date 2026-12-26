// `check:model-schema` 的**规则自测**（R17：加规则必须先验它会红）。
//
// 门岗最危险的失败方向是**假绿**：规则写错了、永远不命中，而 CI 一片绿——
// 「缺失的门岗和从未存在过的门岗，在 CI 输出里长得一模一样」。所以每条规则都配一个
// **阳性对照**：一份刻意违规的 schema，断言它被抓到；再配一份合法的近邻，
// 断言它没被误伤。少了后者，一个「什么都判红」的规则也能通过。
//
// 这里测的是规则本体（`modelVisibleJsonSchema.ts` 的三个 collector），不是棘轮的读写——
// 棘轮那半是文件 IO，测它只会测到 `fs`。
import assert from 'node:assert/strict'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
import { laneToolCombinations, laneToolLedger, formatLaneToolLedger, saidAbout } from './check-model-schema.ts'
import { LANE_MODEL_TOOL_CATALOG, LANE_DEFERRED_TOOL_CATALOG, LANE_NATIVE_TOOL_CATALOG, LANE_DEFERRED_TOOL_GROUPS } from '../electron/agentLane/laneToolCatalog.ts'
import { LANE_CODING_TOOL_NAMES, loadPiCodingToolFactories } from '../electron/agentLane/laneCodingTools.mts'
import { MCP_TOOL_RESOLVER } from '../electron/capabilityCore/mcpToolCatalog.ts'
import { toModelVisibleSchema } from '../electron/agentLane/laneToolSchema.mts'
import { evaluateLaneToolBudget, laneRequestToolDefinition, LANE_TOOL_REQUEST_TOOL_NAME } from '../electron/agentLane/laneToolGroups.mts'

const repoRoot = path.resolve(import.meta.dirname, '..')

test('说明够不够厚：没有分支的参数，字段说明算在内；有分支的只数工具自己那段', () => {
  const field = { type: 'string', description: 'twenty characters...' }
  const flat = { type: 'object', properties: { clips: { type: 'array', items: { type: 'object', properties: { clipId: field } } } } }
  assert.equal(saidAbout({ description: 'Cut a clip.', schema: flat }), 'Cut a clip.'.length + 20)
  const branched = { type: 'object', properties: { step: { anyOf: [{ type: 'object', properties: { clipId: field } }, { type: 'string' }] } } }
  assert.equal(saidAbout({ description: 'Cut a clip.', schema: branched }), 'Cut a clip.'.length)
})

test('the budget reports group contributions and enforces the complete resident catalog', async () => {
  const combinations = await laneToolCombinations()
  const alwaysOn = [...LANE_MODEL_TOOL_CATALOG.map(tool => tool.name), LANE_TOOL_REQUEST_TOOL_NAME, 'read']
  assert.deepEqual(combinations[0].toolNames, alwaysOn)
  // 每一个注册组都要有自己的一行，一个都不许漏——漏掉的那个组永远不会被量。
  const judged = combinations
  assert.deepEqual(judged.map(one => one.label),
    ['always-on（含 request）', 'always-on + coding',
      ...LANE_DEFERRED_TOOL_GROUPS.map(group => `always-on + ${group.name}`), 'always-on + models', '全部组常驻（实际最大组合）'])
  for (const combination of judged.slice(1)) {
    assert.deepEqual(combination.toolNames.slice(0, alwaysOn.length), alwaysOn,
      '每个组合都是「常驻 + 一个组」，常驻那一段逐字相同')
  }
  // The complete resident catalog is now reachable and must be judged.
  const all = combinations.at(-1)
  assert.deepEqual(new Set(all.toolNames), new Set([
    ...alwaysOn, ...LANE_CODING_TOOL_NAMES, ...LANE_NATIVE_TOOL_CATALOG.map(tool => tool.name), ...LANE_DEFERRED_TOOL_CATALOG.map(tool => tool.name),
  ]))
  const request = laneRequestToolDefinition([{ name: 'coding' }, ...LANE_DEFERRED_TOOL_GROUPS])
  assert.deepEqual(request.parameters.required, ['group'])
  assert.equal(request.parameters.properties.groups, undefined, '一次只切一个组')
  assert.equal(request.parameters.properties.query, undefined)
})

test('a newly enlarged domain fails both the group and complete residency budget', async () => {
  const sample = LANE_DEFERRED_TOOL_CATALOG[0]
  const combinations = await laneToolCombinations([
    ...LANE_DEFERRED_TOOL_CATALOG, { ...sample, name: 'budget_probe', description: 'A'.repeat(48_000) },
  ])
  const failures = evaluateLaneToolBudget({ alwaysOnCount: combinations[0].toolNames.length, combinations })
  const fat = combinations.find(one => one.toolNames.includes('budget_probe'))
  assert.ok(fat, `胖掉的那个组必须有自己一行：${sample.internalGroup}`)
  assert.ok(failures.some(failure => failure.includes(fat.label)))
  assert.ok(failures.some(failure => failure.includes(combinations.at(-1).label)), '最终常驻组合必须判红')
})

test('the gate prints a per-tool ledger sorted by size with both totals', async () => {
  const ledger = await laneToolLedger()
  const combinations = await laneToolCombinations()
  const lines = formatLaneToolLedger(ledger, combinations)
  const rows = lines.filter(line => /^\s+\d+ token\s+[\d.]+%\s/.test(line))
  // 每个模型可见 lane 工具一行：常驻目录 + 延迟目录 + 原生目录 + request + coding（含 read）。
  const expected = new Set([...LANE_MODEL_TOOL_CATALOG, ...LANE_DEFERRED_TOOL_CATALOG, ...LANE_NATIVE_TOOL_CATALOG]
    .map(tool => tool.name).concat(LANE_TOOL_REQUEST_TOOL_NAME, ...LANE_CODING_TOOL_NAMES))
  assert.equal(rows.length, expected.size)
  assert.deepEqual(new Set(ledger.map(entry => entry.name)), expected)
  const sizes = rows.map(line => Number(line.trim().split(/\s+/)[0]))
  assert.deepEqual(sizes, [...sizes].sort((a, b) => b - a), '按估计 token 从大到小')
  for (const entry of ledger) assert.ok(rows.some(line => line.includes(` ${entry.name}  [${entry.group}]`)), `${entry.name} 带名字和所属组`)
  const judged = Math.max(...combinations.map(one => one.estimatedTokens))
  const visible = ledger.reduce((sum, entry) => sum + entry.tokens, 0)
  assert.ok(lines.some(line => line.includes('模型可见总量') && line.includes(String(visible))))
  assert.ok(lines.some(line => line.includes('当前判据总量') && line.includes(String(judged))))
  // 账与组合同源：全部组常驻就是整张账之和。
  assert.equal(combinations.at(-1).estimatedTokens, visible)
})

// 本文件由 `pnpm exec tsx --test` 跑（见 package.json 的 `check:model-schema`）——
// 规则本体是 TS，而仓库里其余 node-test 走的是 `.mjs` 库。与其为了迁就 runner 把规则
// 抄一份 `.mjs`（那就是第二个真相源，正是本 PR 在消灭的东西），不如换 runner。
const rules = await import(
  pathToFileURL(path.join(repoRoot, 'electron/shared/agentCapabilities/modelVisibleJsonSchema.ts')).href
)
const standardCheck = await import(
  pathToFileURL(path.join(repoRoot, 'electron/capabilityCore/modelSchemaStandardCheck.ts')).href
)

function structural(schema) {
  const out = []
  rules.collectStructuralFailures(schema, '', out)
  return out
}

function standard(schema, profile) {
  const out = []
  standardCheck.collectStandardSchemaFailures(schema, '', out, profile)
  return out
}

test('MCP keeps a concrete root and checks conditional subschemas without widening provider schemas', () => {
  const condition = { if: { properties: { operation: { enum: ['add'] } } }, then: { required: ['item'] } }
  assert.deepEqual(standard(condition, 'mcp'), [])
  assert.ok(standard(condition).length)
  assert.ok(standard({ ...condition, else: { unknown: true } }, 'mcp').length)
  assert.ok(standard({ ...condition, then: undefined }, 'mcp').length)
  assert.ok(standard({ type: 'object', $ref: '#/$defs/input', $defs: { input: { type: 'string' } } }, 'mcp').length)
})

function vendor(schema) {
  const out = []
  rules.collectVendorCompatibilityFailures(schema, '', out)
  return out
}

test('tuple shapes fail at every schema boundary, without scanning instance data or property names', () => {
  const containers = [
    (s) => s,
    (s) => ({ type: 'object', properties: { nested: s } }),
    (s) => ({ type: 'array', items: s }),
    (s) => ({ type: 'object', anyOf: [s] }),
    (s) => ({ definitions: { nested: s } }),
    (s) => ({ $defs: { nested: s } }),
    (s) => ({ type: 'object', additionalProperties: s }),
    (s) => ({ patternProperties: { '^x': s } }),
    (s) => ({ propertyNames: s }),
    (s) => ({ allOf: [{ not: s }] }),
  ]
  for (const tuple of [{ type: 'array', items: [{ type: 'number' }] }, { type: 'array', items: [] },
    { type: 'array', prefixItems: [{ type: 'number' }] }, { type: 'array', prefixItems: [] }]) {
    for (const wrap of containers) {
      assert.ok(standard(wrap(tuple)).length > 0, JSON.stringify(wrap(tuple)))
    }
  }
  const data = { items: [], prefixItems: [], nested: { items: [{ const: 'data' }] } }
  assert.deepEqual(vendor({ type: 'object', properties: {
    items: { type: 'array', items: { type: 'number' } },
    prefixItems: { type: 'array', items: { type: 'number' } },
    example: { type: 'object', default: data, enum: [data], examples: [data] },
  } }), [])
  assert.deepEqual(vendor({ const: data }).filter((failure) => /tuple/.test(failure)), [])
})

test('tuple is converted when generating a tool; fixed homogeneous arrays retain their constraints', async () => {
  const { z } = await import('zod')
  assert.deepEqual(toModelVisibleSchema(z.object({ window: z.tuple([z.number(), z.number()]) }), { toolName: 'tuple_probe' }).properties.window.items, { type: 'number' })
  const good = toModelVisibleSchema(z.object({ window: z.array(z.number()).length(2) }), { toolName: 'array_probe' })
  assert.deepEqual(vendor(good), [])
  assert.equal(good.properties.window.minItems, 2)
  assert.equal(good.properties.window.maxItems, 2)
})

test('the complete production schema census accepts all Agent and MCP entries', async () => {
  const catalog = [...LANE_MODEL_TOOL_CATALOG, ...LANE_DEFERRED_TOOL_CATALOG, ...LANE_NATIVE_TOOL_CATALOG]
  const factories = await loadPiCodingToolFactories()
  const coding = Object.values(factories).map((factory) => factory('/nomi-schema-probe'))
  const groups = [{ name: 'coding', toolNames: LANE_CODING_TOOL_NAMES.filter((name) => name !== 'read') },
    ...[...new Set(catalog.map((tool) => tool.internalGroup).filter(Boolean))].map((name) => ({ name,
      toolNames: catalog.filter((tool) => tool.internalGroup === name).map((tool) => tool.name) }))]
  const request = laneRequestToolDefinition(groups)
  const published = [
    ...catalog.map((tool) => ({ name: `internal/${tool.name}`, schema: rules.toPublishedJsonSchema(tool.schema) })),
    ...coding.map((tool) => ({ name: `internal/${tool.name}`, schema: tool.parameters })),
    { name: `internal/${request.name}`, schema: request.parameters },
    ...MCP_TOOL_RESOLVER.list().map((tool) => ({ name: `mcp/${tool.name}`, schema: tool.inputSchema })),
  ]
  assert.equal(published.length, 71)
  for (const name of ['mcp/nomi_operation_cancel', 'mcp/nomi_run_cancel']) {
    assert.ok(published.some((tool) => tool.name === name), name)
  }
  assert.equal(new Set(published.map((tool) => tool.name)).size, published.length)
  for (const tool of published) {
    assert.deepEqual(vendor(tool.schema), [], tool.name)
    assert.deepEqual(standard(tool.schema, tool.name.split('/')[0]), [], tool.name)
  }
  for (const tool of catalog) assert.doesNotThrow(() => toModelVisibleSchema(tool.schema, { toolName: tool.name }))
})

test('empty schema {} 被抓到；显式的空对象不被误伤', () => {
  assert.equal(structural({}).length, 1, '`{}` 说的是「随便填」——这正是 canvas.write 0/18 的形状')
  // 阳性对照的对偶：一个**不收参数**的工具是合法的，判它红会逼作者去编一个假字段。
  assert.deepEqual(structural({ type: 'object', properties: {}, additionalProperties: false }), [])
})

test('没有 items 的数组被抓到；有 items 的不被误伤', () => {
  assert.equal(structural({ type: 'array' }).length, 1)
  assert.deepEqual(structural({ type: 'array', items: { type: 'string' } }), [])
})

test('值也没类型的开放对象被抓到；值有类型的开放对象不被误伤', () => {
  // `z.record(z.unknown())` 的产物：键名开放、值「随便什么都行」。
  assert.equal(structural({ type: 'object', additionalProperties: {} }).length, 2)
  // `z.record(z.enum([...]))` 的产物：键名确实不可枚举（参数名由模型档案决定），但值说清了。
  // 把它一并判红会逼作者编一份假的键名清单——那比 `{}` 更糟，因为它看起来很具体。
  assert.deepEqual(structural({ type: 'object', additionalProperties: { type: 'string' } }), [])
})

test('根级 anyOf 被抓到；扁平对象不被误伤（G-01）', () => {
  const found = vendor({ anyOf: [{ type: 'object' }, { type: 'object' }] })
  assert.equal(found.length, 1)
  assert.match(found[0], /Anthropic/, '报错要说清「为什么这条在真机上会静默失效」，不是只说不合法')
  assert.deepEqual(vendor({ type: 'object', properties: { operation: { type: 'string', enum: ['a', 'b'] } } }), [])
})

test('任意位置的 const 被抓到；enum 形态不被误伤（G-05）', () => {
  assert.equal(vendor({ type: 'object', properties: { kind: { const: 'all' } } }).length, 1)
  // 上游 `StringEnum()` 的等价物就是这个形状——它必须通过，否则规则等于禁掉了正确写法。
  assert.deepEqual(vendor({ type: 'object', properties: { kind: { type: 'string', enum: ['all'] } } }), [])
})

test('`enum` 数组里的字符串不会被误当成 const', () => {
  // 判据要走 schema 结构，不能是「JSON 里出现了 const 这五个字母」。
  assert.deepEqual(vendor({ type: 'object', properties: { kind: { type: 'string', enum: ['const'] } } }), [])
})

test('运输分支（T1 的 JSON 文本那一支）不进模型可见 schema', async () => {
  const { z } = await import('zod')
  const { jsonTolerantArray } = await import(
    pathToFileURL(path.join(repoRoot, 'electron/shared/agentCapabilities/jsonArgTolerance.ts')).href
  )
  const schema = z.strictObject({ nodes: jsonTolerantArray(z.array(z.strictObject({ id: z.string() }))) })
  const published = rules.toPublishedJsonSchema(schema)
  const nodes = published.properties.nodes
  assert.equal(nodes.anyOf, undefined, '字段级 anyOf 在 Google legacy 路径上同样不被支持')
  assert.equal(nodes.type, 'array', '留下的必须是结构化那一支，不是一元 anyOf 壳')
  // 阳性对照：不带运输分支的普通 union 不该被这条规则动。
  // （用两个 object 分支，不用 `string | number`——后者会被 Zod 优化成
  //  `{"type":["string","number"]}`，根本不产生 anyOf，那样这条对照就什么也没验到。）
  const plain = rules.toPublishedJsonSchema(
    z.strictObject({ v: z.union([z.strictObject({ a: z.string() }), z.strictObject({ b: z.string() })]) }),
  )
  assert.equal(plain.properties.v.anyOf.length, 2, '只摘运输分支，不是见 anyOf 就拆')
})

// ── profile-schema-drift（阶段 5a 新增规则的阳性对照） ────────────────────────
//
// 这条规则量的不是「一个工具写得好不好」，是**两份说明书之间**的关系——所以它的假绿方式
// 也不一样：一个永远返回空数组的比较函数，和一个真在比的比较函数，在 CI 里长得一模一样。
// 下面每条都先证明它会红，再证明合法的近邻不被误伤。

const facing = await import(
  pathToFileURL(path.join(repoRoot, 'electron/shared/agentCapabilities/modelFacingTools.ts')).href
)

const objectSchema = (properties, required) => ({
  type: 'object', properties, ...(required ? { required } : {}), additionalProperties: false,
})

test('两个 profile 的同名别名 schema 不同 → 抓到；相同 → 不误伤', () => {
  const internal = { read_full_text: objectSchema({ content: { type: 'string', minLength: 1 } }, ['content']) }
  // 阳性对照 ①：MCP 侧手改一个字段名（`content` → `text`）——这正是「外部宿主拿到的说明书
  // 比内部的旧一点」在字节上的样子，而阶段 5a 之前没有任何东西会因此报错。
  const renamed = { read_full_text: objectSchema({ text: { type: 'string', minLength: 1 } }, ['text']) }
  const drift = facing.profileDriftBetween(internal, renamed)
  assert.equal(drift.length, 1)
  assert.match(drift[0], /read_full_text/, '报错要说清是哪个别名漂了，"schema 漂移了" 救不了任何人')
  assert.match(drift[0], /internal =/)
  assert.match(drift[0], /mcp {6}=/)

  // 阳性对照 ②：把一条约束**放松**（minLength 去掉）——比改名更隐蔽，一样要红。
  assert.equal(
    facing.profileDriftBetween(internal, { read_full_text: objectSchema({ content: { type: 'string' } }, ['content']) }).length,
    1,
  )
  // 对照的对偶：逐字相同（键序不同也算相同）不被误伤，否则规则等于禁掉了同源本身。
  assert.deepEqual(
    facing.profileDriftBetween(internal, {
      read_full_text: { additionalProperties: false, required: ['content'], properties: { content: { minLength: 1, type: 'string' } }, type: 'object' },
    }),
    [],
  )
})

test('一个别名只在一边存在 → 抓到，且说清少在哪一边', () => {
  const both = { a: objectSchema({}), b: objectSchema({}) }
  assert.match(facing.profileDriftBetween(both, { a: objectSchema({}) })[0], /b：只在内部 profile 上存在/)
  assert.match(facing.profileDriftBetween({ a: objectSchema({}) }, both)[0], /b：只在对外 MCP 上存在/)
})

test('广播出去的 inputSchema 必须是共享描述符算出来的那份（手写一份即红）', async () => {
  const registry = await import(
    pathToFileURL(path.join(repoRoot, 'electron/shared/agentCapabilities/modelFacingToolRegistry.ts')).href
  )
  const contracts = await import(
    pathToFileURL(path.join(repoRoot, 'electron/shared/agentCapabilities/registry.ts')).href
  )
  const tool = registry.mcpProfileTools().find((candidate) => candidate.contractId === 'document.read')
  const contract = contracts.CAPABILITY_CONTRACTS.find((candidate) => candidate.id === 'document.read')
  assert.ok(tool && contract)

  // 对照的对偶：真正广播出去的那份是算出来的 → 不红。
  assert.equal(facing.mcpProjectionDrift(contract, tool.specs, tool.inputSchema), undefined)
  // 阳性对照：在枚举里悄悄多塞一个值（对外多认一个动作，内部没有）。
  const tampered = JSON.parse(JSON.stringify(tool.inputSchema))
  tampered.properties.scope.enum = [...tampered.properties.scope.enum, 'outline']
  assert.match(facing.mcpProjectionDrift(contract, tool.specs, tampered) ?? '', /共享描述符重算的结果不同/)
})


test('显式单面别名不误报，未声明的缺失和广播漂移仍被拦住', async () => {
  const registry = await import(pathToFileURL(path.join(repoRoot, 'electron/shared/agentCapabilities/modelFacingToolRegistry.ts')).href)
  const tool = registry.mcpProfileTools().find(candidate => candidate.contractId === 'timeline.read')
  const internal = registry.modelFacingToolSpecs('internal').filter(spec => spec.contractId === 'timeline.read')
  const { TIMELINE_READ_CAPABILITY } = await import('../electron/shared/agentCapabilities/timelineRead.ts')
  const published = MCP_TOOL_RESOLVER.resolve('nomi_read').inputSchema
  assert.equal(facing.mcpProjectionDrift(TIMELINE_READ_CAPABILITY, tool.specs, published), undefined)
  const changed = structuredClone(published)
  changed.properties.startFrame.minimum = -1
  assert.match(facing.mcpProjectionDrift(TIMELINE_READ_CAPABILITY, tool.specs, changed), /共享描述符重算的结果不同/)
  assert.ok(internal.some(spec => spec.name === 'read_timeline' && (spec.profiles ?? ['internal', 'mcp']).includes('internal')))
  assert.deepEqual(facing.declaredProfileDrift(internal, tool), [])
  const missing = { ...tool, specs: tool.specs.slice(1) }
  assert.match(facing.declaredProfileDrift(internal, missing)[0], /只在内部 profile 上存在/)
  const malformed = structuredClone(tool.inputSchema)
  delete malformed.properties.startFrame
  assert.ok(facing.declaredProfileDrift(internal, { ...tool, inputSchema: malformed }).length > 0)
})


test('schema defaults and examples are data, while actual empty child schemas still fail', () => {
  assert.deepEqual(structural({ type: 'object', properties: {}, additionalProperties: false, default: {}, examples: [{ a: {} }] }), [])
  assert.equal(structural({ type: 'object', properties: { data: {} }, default: {} }).length, 1)
  assert.deepEqual(vendor({ type: 'object', properties: {}, default: { const: 'data' } }), [])
})

test('the official recursive person example keeps its local reference and rejects erased children', async () => {
  // Source: https://json-schema.org/understanding-json-schema/structuring#recursion
  const { z } = await import('zod')
  let person
  person = z.looseObject({ name: z.string().optional(), children: z.array(z.lazy(() => person)).optional() })
  const published = rules.toPublishedJsonSchema(person)
  assert.equal(published.properties.children.items.$ref, '#')
  assert.equal(published.additionalProperties, true)
  assert.deepEqual(structural(published), [])
  assert.equal(structural({ ...published, properties: { ...published.properties, children: { type: 'array', items: {} } } }).length, 1)
  assert.equal(person.safeParse({ name: 'Parent', children: [{ name: 'Child', children: [{ name: 'Leaf' }] }] }).success, true)
})


test('standard whitelist rejects unsupported keywords and malformed supported shapes', () => {
  for (const bad of [
    { type: 'array', items: [{ type: 'number' }] }, { type: 'array', prefixItems: [{ type: 'number' }] },
    { type: 'string', minLength: 1 }, { type: 'string', maxLength: 4 }, { default: 3 },
    { propertyNames: { pattern: '^x' } }, { mystery: true }, { type: 'wat' }, { type: [] },
    { required: 'x' }, { required: ['x', 'x'] }, { items: 3 }, { anyOf: [] },
    { minItems: -1 }, { minItems: 1.5 }, { minimum: NaN }, { enum: [] },
    { properties: [] }, { properties: { x: false } }, { $defs: { x: true } }, { enum: [NaN] }, { enum: [undefined] },
    { $ref: '#/enum/0', enum: [{ type: 'string' }] }, { $ref: '#/properties', properties: { x: { type: 'string' } } },
    { additionalProperties: 'yes' }, { description: 3 },
    { $ref: '#/missing' }, { $ref: 'https://example.com/schema' },
    { format: 'not-a-listed-format' }, { $schema: 'http://json-schema.org/draft-07/schema#' },
  ]) assert.ok(standard(bad).length, JSON.stringify(bad))
  const good = { type: 'object', properties: {
    items: { type: 'array', items: { type: ['string', 'null'] }, minItems: 0, maxItems: 4 },
    prefixItems: { anyOf: [{ type: 'number', exclusiveMinimum: 0 }, { type: 'string', pattern: '^x', format: 'uuid' }] },
    ref: { $ref: '#/$defs/number' },
  }, $defs: { number: { type: 'number', minimum: 0, maximum: 4, multipleOf: 1 } },
  additionalProperties: { type: 'boolean' }, required: ['items'], description: 'test' }
  assert.deepEqual(standard(good), [])
})

test('generic projection preserves runtime Zod contracts and describes deferred constraints', async () => {
  const { z } = await import('zod')
  const source = z.object({
    tuple: z.tuple([z.string().min(2).describe('original string'), z.number().positive()]),
    keys: z.record(z.string().regex(/^a/), z.number()),
    text: z.string().min(2).max(5).default('abc'),
  })
  const cases = [
    [{ tuple: ['ok', 1], keys: { abc: 3 } }, true],
    [{ tuple: ['ok', 1], keys: { abc: 3 }, text: 'abc' }, true],
    [{ tuple: ['x', 1], keys: {} }, false], [{ tuple: [1, 'ok'], keys: {} }, false],
    [{ tuple: ['ok', 0], keys: {} }, false], [{ tuple: ['ok', 1, 2], keys: {} }, false],
    [{ tuple: ['ok', 1], keys: { bad: 2 } }, false],
    [{ tuple: ['ok', 1], keys: {}, text: 'too-long' }, false],
  ]
  const resultOf = (input) => { const r = source.safeParse(input); return r.success ? { success: true, data: r.data } : { success: false, issues: r.error.issues } }
  const before = cases.map(([input]) => resultOf(input))
  const model = toModelVisibleSchema(source, { toolName: 'projection' })
  assert.deepEqual(standard(model), [])
  assert.deepEqual(cases.map(([input]) => resultOf(input)), before)
  assert.deepEqual(before.map(r => r.success), cases.map(([,valid]) => valid))
  assert.equal(source.parse(cases[0][0]).text, 'abc')
  assert.equal(model.properties.tuple.minItems, 2)
  assert.equal(model.properties.tuple.maxItems, 2)
  assert.equal(model.properties.tuple.items.anyOf.length, 2)
  assert.match(model.properties.tuple.description, /positions/)
  assert.match(model.properties.keys.description, /propertyNames/)
  assert.match(model.properties.text.description, /default/)
  assert.match(model.properties.text.description, /minLength/)
  assert.match(model.properties.tuple.items.anyOf[0].description, /original string/)
  assert.equal(model.properties.keys.propertyNames, undefined)
  assert.equal(model.properties.text.default, undefined)
  assert.equal(model.$schema, undefined)
})

test('tuple relocation keeps recursive/local references valid and rest/empty tuples honest', async () => {
  const { z } = await import('zod')
  let recursive
  recursive = z.lazy(() => z.object({ children: z.array(recursive).optional() }))
  const source = z.object({ pair: z.tuple([recursive, z.string()]), rest: z.tuple([z.string()]).rest(z.number()), empty: z.tuple([]) })
  const json = rules.toPublishedJsonSchema(source)
  assert.deepEqual(standard(json), [])
  assert.equal(json.properties.rest.minItems, 1)
  assert.equal(json.properties.rest.maxItems, undefined)
  assert.equal(json.properties.empty.maxItems, 0)
  assert.equal(source.safeParse({ pair: [{ children: [{ children: [] }] }, 'ok'], rest: ['x', 1], empty: [] }).success, true)
  assert.equal(source.safeParse({ pair: [{}, 'ok'], rest: ['x', 'bad'], empty: [] }).success, false)
})

test('the actual lane execution boundary rejects deferred constraints with structured errors', async () => {
  const { z } = await import('zod')
  const { createLaneTools, takeLaneToolFailure } = await import('../electron/agentLane/laneTools.mts')
  let executions = 0
  const [tool] = createLaneTools([{ name: 'runtime_probe', description: 'Validate the original input.', effect: 'read', nextAction: 'none', execution: { timeoutMs: 1000 },
    schema: z.object({ tuple: z.tuple([z.string().min(2), z.number()]), keys: z.record(z.string().regex(/^a/), z.string()) }),
    examples: [], execute: async () => { executions++; return { ok: true, text: 'accepted' } },
  }])
  for (const [index, params] of [
    { tuple: ['x', 1], keys: {} }, { tuple: [1, 'ok'], keys: {} }, { tuple: ['ok', 1], keys: { bad: 'value' } },
  ].entries()) {
    const id = `deferred-${index}`
    await assert.rejects(tool.execute(id, params, new AbortController().signal))
    const failure = takeLaneToolFailure(id)
    assert.ok(failure?.code)
    assert.ok(failure.issues?.length)
  }
  assert.equal(executions, 0)
  await tool.execute('accepted', { tuple: ['ok', 1], keys: { abc: 'value' } }, new AbortController().signal)
  assert.equal(executions, 1)
})


test('official meta validator is reproducible and runs with string code generation disabled', async () => {
  const { generateMetaValidator, outputFile } = await import('./gen-model-schema-meta-validator.mjs')
  const { readFileSync } = await import('node:fs')
  const vm = await import('node:vm')
  const code = await generateMetaValidator()
  assert.equal(readFileSync(outputFile, 'utf8'), code)
  const module = { exports: {} }
  const context = vm.createContext({ module, exports: module.exports }, { codeGeneration: { strings: false, wasm: false } })
  vm.runInContext(code, context)
  assert.equal(module.exports({ type: 'object', properties: { x: { type: 'string' } } }), true)
  assert.equal(module.exports({ type: 'array', items: [{ type: 'number' }] }), false)
})
