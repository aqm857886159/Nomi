// `check:verb-host-conformance` 这道门自己的完整性测试（R17「加门岗必须先验它会红」的常驻版）。
//
// 一道只会说「✅」的门是最危险的东西：它让人相信有防线。所以这里不测被测对象，测**尺子**——
// 把生产代码逐条变异回 2026-09-18 之前的写法，门必须每一条都红；变异撤掉，门必须回绿。
// 变异在临时副本上做（`--mutate` 走环境变量注入，不碰工作区），跑完不留痕。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { assertGateIsOnContracts, createGateMutationHarness } from './gate-mutation-harness.mjs'

// 跑门岗 / 在隔离副本上改生产文件 / 还原副本——这几件事的**唯一**一份实现，真实工作区一个字节都不碰
// （和 `check:model-face-frozen` 共用）。
// 门岗只当数据读这些目录，不执行也不变异它们：junction 过去，省掉 20 多秒复制。
const SHARED_DATA_DIRS = ['docs', 'src', 'tests', 'evals', '.design-sync', 'outputs', 'worker', 'workers', 'infra']

const { runGate, withMutation } = createGateMutationHarness({
  gate: 'scripts/check-verb-host-conformance.mjs',
  shareDirs: SHARED_DATA_DIRS,
})

test('门岗在今天的代码上是绿的', () => {
  const outcome = runGate()
  assert.equal(outcome.red, false, `门岗本该绿：\n${outcome.output}`)
})

test('这道门岗进了 contracts 档，不是一个没人跑的脚本', () => {
  assertGateIsOnContracts('check:verb-host-conformance')
})

const MUTATIONS = [
  ['A 类 · 改镜头时吞掉信封上的标题', [
    ['electron/shared/agentCapabilities/verbs/draftShotsProjection.ts', "...(title && { title }), ...(prompt !== undefined",
      "...(prompt !== undefined"],
  ]],
  ['B 类 · 宿主重新硬要模型拿不到的 contentHash / version', [
    ['electron/shared/agentCapabilities/generationPlanSchemas.ts',
      '  contentHash: z.string().trim().min(1).optional(),\n  version: z.number().int().min(1).optional(),',
      '  contentHash: z.string().trim().min(1),\n  version: z.number().int().min(1),'],
  ]],
  ['B 类 · 共享默认值搬回单个执行器（只修一个面）', [
    ['electron/shared/agentCapabilities/verbs/readVerbs.ts',
      '    semanticInputOf: (args) => ({ scope: (args as { scope?: DocumentReadInput["scope"] }).scope ?? READ_SCRIPT_SCOPE_DEFAULT }),\n', ''],
  ]],
  ['C 类 · 时长落在一个**存在但语义不对**的宿主字段上（类型看不出来，喂真值才红）', [
    ['electron/shared/agentCapabilities/verbs/draftShotsProjection.ts', "      parameters.duration = durationSec;",
      "      void durationSec;"],
    ['electron/shared/agentCapabilities/verbs/draftShotsProjection.ts', "...identity, ...(modeId && { modeId })",
      "...identity, ...(durationSec !== undefined && { mode: String(durationSec) }), ...(modeId && { modeId })"],
  ]],
  ['D 类 · 目录身份被静默丢掉（形状仍合法，值消失，只有逐字段探针看得见）', [
    ['electron/shared/agentCapabilities/verbs/draftShotsProjection.ts', "modelId: hit.row.modelId, kind: hit.row.kind,",
      "kind: hit.row.kind,"],
  ]],
  ['R4 · 翻出一个没有传输适配器认的 lane', [
    ['electron/agentLane/laneVerbTransport.ts',
      "    case 'save_skill':",
      "    case 'start_model_setup':\n      return { lane: 'modelSetup' as never, call: { ...base, toolName: 'nomi_open_model_setup', args } }\n    case 'save_skill':"],
  ]],
  // ── 「模型从哪拿到这个值」那一层（2026-09-18 投影化之后**仍然留着**的那条轴）──
  //
  // 对照表删掉了，这条轴没有：R1 只保证「宿主要的，动词告诉过模型」，保证不了「模型拿得到那个值」。
  // 三条都打在**真实声明**上：装配期抛 → 门岗导入它就炸 → 红。
  ['来源 · 动词加了字段却没说清模型从哪拿到它', [
    ['electron/shared/agentCapabilities/verbs/writeVerbs.ts', "export const addShotsSchema = z.object({",
      "export const addShotsSchema = z.object({\n  cameraLens: text.optional().describe(\"Lens note.\"),"],
  ]],
  ['来源 · 声明成来自一个不返回这个字段的读动词（模型连拿到的机会都没有）', [
    ['electron/shared/agentCapabilities/verbs/verbFieldProvenance.ts', "\"from-read:look_at_media.assetId\", \"host-resolved\"] as const;",
      "\"from-read:look_at_canvas.contentHash\", \"host-resolved\"] as const;"],
  ]],
  ['来源 · 指向一个返回形状根本没声明的动词，且没具名登记', [
    ['electron/shared/agentCapabilities/verbs/readVerbs.ts',
      '    outputSchema: z.union([\n'
        + '      z.object({ models: z.array(laneModelRow) }).strict(),\n'
        + '      z.object({ model: laneModelDetail.nullable(), resolvedFrom: z.string().optional(), errorCode: z.string().optional(),\n'
        + '        error: z.string().optional(), candidates: z.array(z.string()).optional(), recoveryActions: z.array(z.string()).optional() }).strict(),\n'
        + '    ]),\n',
      ''],
  ]],
  // 投影新长出来的那条闸——宿主自补的字段被藏起来却没人补它 / 补错了值——是 **tsc** 红，不是门岗红。
  // 编译期的东西这把尺子量不到，它的阳性对照在 PR 正文的 A/B 里（把宿主字段改名，投影前后各跑一次
  // typecheck）。写在这里是为了让下一个人知道它**在哪儿被证明过**，而不是以为没人证过。
  ['R5 · 下游投影重新手抄信封字段表（title 原来就是这么死了五次的）', [
    ['electron/productionRun/productionRunRepository.ts',
      '? { shots: input.shots.map((shot) => ({ ...generationShotEnvelopeOf(shot), candidate: structuredClone(shot.candidate), updatedAt: timestamp })) }',
      '? { shots: input.shots.map((shot) => ({ shotId: shot.shotId, role: shot.role, included: shot.included, candidate: structuredClone(shot.candidate), updatedAt: timestamp })) }'],
    ['electron/productionRun/productionRunRepository.ts',
      'import { generationShotEnvelopeOf } from "../shared/generationShotEnvelope";', ''],
  ]],
  ['R3 · 改镜头时把指定的 shotId 改成其他编号，形状仍合法', [
    ['electron/shared/agentCapabilities/verbs/draftShotsProjection.ts', "{ shotId, patch: project(fields, i) }",
      "{ shotId: \"other\", patch: project(fields, i) }"],
  ]],
  // `swap_clip_media` 要求换素材和换起点至少写一样，又没有示例：过去这把尺子一个调用都造不出来，量不到它。
  ['R3 · 「几项里至少写一项」的动词少转了一项（只填必填过不了它自己的 refine）', [
    ['electron/shared/timeline/timelineTools.ts',
      'toOperations: (args, step) => [step({ kind: "replace", ...args }, "")],',
      'toOperations: ({ sourceStartFrame: _dropped, ...args }, step) => [step({ kind: "replace", ...args }, "")],'],
  ]],
  ['R2b · 跨字段约束搬回翻译层，靠替模型编造缺省端点（只有两字段组合能暴露）', [
    ['electron/shared/agentCapabilities/verbs/readVerbs.ts',
      '      rangeRefinement("startFrame", "endFrame")(value as Record<string, unknown>, context);\n', ''],
    ['electron/shared/agentCapabilities/verbs/verbSemanticInput.ts',
      'if (assetId && startFrame !== undefined && endFrame !== undefined) {',
      'if (assetId && (startFrame !== undefined || endFrame !== undefined)) {'],
    ['electron/shared/agentCapabilities/verbs/verbSemanticInput.ts',
      'return { operation: ASSET_READ_ALIASES.inspectRange, assetId, startFrame, endFrame } as AssetReadInput;',
      'return { operation: ASSET_READ_ALIASES.inspectRange, assetId, startFrame: startFrame ?? 0, endFrame: endFrame ?? 0 } as AssetReadInput;'],
  ]],
]

for (const [name, edits] of MUTATIONS) {
  test(`变异验红 · ${name}`, () => {
    const outcome = withMutation(edits, runGate)
    assert.equal(outcome.red, true, `把生产代码改回旧行为后门岗仍然绿 —— 这道门在这一类上是瞎的（${name}）`)
  })
}

test('变异全部撤掉之后门岗回绿（证明上面的红来自变异，不是仪器坏了）', () => {
  assert.equal(runGate().red, false)
})

test('来源棘轮 · 真实新增一条登记必须红，撤掉回绿', () => {
  const outcome = withMutation([
    ['electron/shared/agentCapabilities/verbs/verbFieldProvenance.ts',
      'export const PROVENANCE_UNVERIFIABLE: Readonly<Record<string, string>> = Object.freeze({',
      'export const PROVENANCE_UNVERIFIABLE: Readonly<Record<string, string>> = Object.freeze({\n  list_models: "mutation: retired exception",'],
  ], runGate)
  assert.equal(outcome.red, true)
  assert.match(outcome.output, /棘轮禁止新增身份：list_models/)
  assert.equal(runGate().red, false)
})

test('来源棘轮 · 总数不变也不能偷换身份；纯粹多出一行陈旧身份只提示不红', () => {
  const outcome = withMutation([
    ['scripts/provenance-unverifiable-baseline.json', '"generate"', '"list_models"'],
  ], runGate)
  assert.equal(outcome.red, true)
  assert.match(outcome.output, /棘轮禁止新增身份：generate/)
  assert.match(outcome.output, /基线有陈旧身份：list_models/)

  const staleOnly = withMutation([
    ['scripts/provenance-unverifiable-baseline.json', '"generate"', '"generate",\n  "list_models"'],
  ], runGate)
  assert.equal(staleOnly.red, false)
  assert.match(staleOnly.output, /基线有陈旧身份：list_models/)
})
