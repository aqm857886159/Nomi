// `check:model-face-frozen` 这道门自己的完整性测试（R17「加规则必须先验它会红」的常驻版）。
//
// 这道门的全部价值就是「变了会说话」，所以它坏掉的样子恰好是一句「✅ 逐字节相同」。这里不测被测对象，
// 测尺子：把宿主 schema 与投影各变异一次，门必须红在**具名的那个工具**上；变异撤掉，门必须回绿。
//
// 第一条变异就是原型那次**全绿**的那条（`docs/plan/2026-09-18-tool-projection-cancel-job-prototype.md`
// 「两次变异」那张表的 ①：给宿主分支加一个必填字段，投影默认它是模型该填的，当时没有任何东西会红）。
// 这道门存在的理由就是让它从今天起红。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'

import { assertGateIsOnContracts, createGateMutationHarness } from './gate-mutation-harness.mjs'

// 门岗只当数据读这些目录，不执行也不变异它们：junction 过去，省掉 20 多秒复制。
const SHARED_DATA_DIRS = ['docs', 'src', 'tests', 'evals', '.design-sync', 'outputs', 'worker', 'workers', 'infra']

const BASELINE_DIR = 'scripts/model-face-baseline'
const { runGate, withMutation, copyRootForTests } = createGateMutationHarness({
  gate: 'scripts/check-model-face-frozen.mjs',
  shareDirs: SHARED_DATA_DIRS,
  copyDirs: [BASELINE_DIR], // 重算会写它
})
const baselineFiles = () => {
  const dir = path.join(copyRootForTests(), BASELINE_DIR)
  return fs.readdirSync(dir).sort().map((name) => [name, fs.readFileSync(path.join(dir, name), 'utf8')])
}

test('门岗在今天的代码上是绿的', () => {
  const outcome = runGate()
  assert.equal(outcome.red, false, `门岗本该绿：\n${outcome.output}`)
})

test('这道门岗进了 contracts 档，不是一个没人跑的脚本', () => {
  assertGateIsOnContracts('check:model-face-frozen')
})

const MUTATIONS = [
  ['仅改变 MCP 聚合描述', [
    ['electron/shared/agentCapabilities/modelFacingTools.ts',
      'description: mcpToolDescription(contract, specs),', 'description: "changed",'],
  ], /MCP/],
  ['宿主分支新长出一个必填字段，顺着投影流到模型脸上（原型那次全绿的那条）', [
    ['electron/shared/agentCapabilities/exportCapabilities.ts',
      "const exportJobPiInputSchema = z.strictObject({ jobId: exportJobIdSchema, domain: z.literal('export').optional() });",
      "const exportJobPiInputSchema = z.strictObject({ jobId: exportJobIdSchema, domain: z.literal('export').optional(), requestedBy: z.string() });"],
  ], /cancel_job|check_job/],
  ['改一句模型读得到的描述（投影里唯一允许手写的东西，也要有人说一声）', [
    ['electron/shared/agentCapabilities/verbs/verbProjections.ts',
      '.describe("The job to cancel.")', '.describe("The job you want to stop.")'],
  ], /cancel_job/],
  // 目录顺序是合同不是审美：它进系统提示词与 tools/list，是 prompt/KV-cache 的前缀
  // （`verbDeclarations.ts` 文件头）。逐工具比对看不见这一种，所以门岗单独认它——这条变异就是那个洞的
  // 阳性对照（第一版真的漏报过，打印出来的是「0 个工具变了」）。
  ['只换目录顺序，一个字段都不改（KV-cache 前缀变了，逐工具比对看不见）', [
    ['electron/shared/agentCapabilities/verbs/readVerbs.ts',
      'return [lookAtCanvas, readScript, readTimeline, previewTimeline, searchMedia, listModels, checkJob, searchLibrary, readTranscript, findTranscript];',
      'return [lookAtCanvas, readScript, readTimeline, previewTimeline, searchMedia, listModels, searchLibrary, checkJob, readTranscript, findTranscript];'],
  ], /目录\*\*顺序\*\*变了/],
  ['接模型那一族整族没接进装配', [
    ['electron/shared/agentCapabilities/verbDeclarations.ts', ', ...onboardingVerbs()', ''],
  ], /- connect_model_provider（.+onboardingVerbs\.ts 里声明了，没装配上）/],
]

for (const [name, edits, expected] of MUTATIONS) {
  test(`变异验红 · ${name}`, () => {
    const outcome = withMutation(edits, runGate)
    assert.equal(outcome.red, true, `模型面变了而门岗仍然绿 —— 这道门在这一类上是瞎的（${name}）`)
    assert.match(outcome.output, expected, `红了，但没点名是哪个工具变的（${name}）：\n${outcome.output}`)
  })
}

// 名单和重算都听装配的，所以装配漏了谁，得有一条不听它的来说（#2396 复核找到的洞：下面这样改，旧版拦、拆开后的第一版放行）。
test('声明还在、漏装两个取消工具，名单跟着改掉：平时跑和重算都红，点名这两个，基线一个字不写', () => {
  const before = baselineFiles()
  withMutation([
    ['electron/shared/agentCapabilities/verbs/writeVerbs.ts', ', ...cancellationVerbs()];', '];'],
    [`${BASELINE_DIR}/_meta.json`, '    "nomi_operation_cancel",\n    "nomi_run_cancel",\n', ''],
  ], () => {
    for (const args of [[], ['--update-baseline']]) {
      const outcome = runGate(args)
      assert.equal(outcome.red, true, `漏装两个工具还放行：${args.join(' ') || '平时跑'}`)
      for (const name of ['nomi_operation_cancel', 'nomi_run_cancel']) assert.match(outcome.output, new RegExp(`- ${name}（.+cancellationVerbs\\.ts 里声明了，没装配上）`))
    }
  })
  assert.deepEqual(baselineFiles(), before)
})

test('装配没漏：重算放行，算出来和进仓的一字不差', () => {
  const before = baselineFiles()
  const outcome = runGate(['--update-baseline'])
  assert.equal(outcome.red, false, `重算本该放行：\n${outcome.output}`)
  assert.deepEqual(baselineFiles(), before)
})

test('变异全部撤掉之后门岗回绿（证明上面的红来自变异，不是仪器坏了）', () => {
  assert.equal(runGate().red, false)
})
