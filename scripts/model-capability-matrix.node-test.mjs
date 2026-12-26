import assert from 'node:assert/strict'
import test from 'node:test'

import { evaluatePrBody } from './pr-body-criteria.mjs'
import { checkModelCapabilityMatrix, classifyModelIntegration, MODEL_MATRIX_EFFECTIVE_AT, SCOPE_CUT } from './model-capability-matrix.mjs'

const STAR = [
  '## 设计卡',
  '- ★1 创作者选中新型号时，官方写明的能力都能用，量具是本测试',
  '- ★2 能力矩阵的判据只在 scripts/model-capability-matrix.mjs',
  '- ★3 复用 pr-body-criteria 的总入口，没有第二份正文判据',
  '- ★4 新档案缺矩阵会红，纯修复写不适用会过，旧 PR 只警告',
  '- ★9 反例是对齐兄弟型号仍放行；回滚 revert 本提交',
].join('\n')

const AFTER = '2026-12-10T10:00:00Z'
const BEFORE = '2026-12-10T08:00:00Z'

const matrix = (rows) => [
  '## 模型接入',
  '| 模型 | 官方能力 | 出处 | Nomi 落点 | 状态 | 未交付原因 | 后续 |',
  '|---|---|---|---|---|---|---|',
  ...rows,
].join('\n')

const newModel = [{ path: 'electron/shared/modelArchetypes/nanoBanana3.ts', status: 'A' }]
const wireFix = [{ path: 'electron/catalog/apimartVideos.ts', status: 'M' }]

test('生效时刻写死在 #1863 开出之前', () => {
  assert.ok(new Date('2026-12-10T08:34:27Z') < new Date(MODEL_MATRIX_EFFECTIVE_AT))
})

test('文档、测试和删除不触发', () => {
  assert.equal(classifyModelIntegration([{ path: 'docs/x.md', status: 'M' }]), 'none')
  assert.equal(classifyModelIntegration([{ path: 'electron/shared/modelArchetypes/nanoBanana3.test.ts', status: 'A' }]), 'none')
  assert.equal(classifyModelIntegration([{ path: 'electron/shared/modelArchetypes/nanoBanana3.ts', status: 'D' }]), 'none')
  assert.equal(classifyModelIntegration(newModel), 'integrate')
  assert.equal(classifyModelIntegration(wireFix), 'touch')
})

test('新增能力字段或官方文档出处算接入，纯修复不算', () => {
  const added = new Map([['electron/catalog/apimartVideos.ts', '+  key: "nsfw_check"\n']])
  assert.equal(classifyModelIntegration(wireFix, added), 'integrate')
  const comment = new Map([['electron/catalog/apimartVideos.ts', '+// 超时从 5 改成 8\n']])
  assert.equal(classifyModelIntegration(wireFix, comment), 'touch')
  const source = new Map([['electron/shared/videoCapabilities/magi2.ts', '+url: "https://docs.apimart.ai/en/api-reference/videos/magi-2/generation.md"\n']])
  assert.equal(classifyModelIntegration([{ path: 'electron/shared/videoCapabilities/magi2.ts', status: 'M' }], source), 'integrate')
})

test('新档案缺矩阵判红；对齐兄弟型号的不适用也判红', () => {
  const missing = checkModelCapabilityMatrix(`${STAR}`, { files: newModel, createdAt: AFTER })
  assert.equal(missing.ok, false)
  assert.match(missing.lines.join('\n'), /## 模型接入/)
  const excuse = checkModelCapabilityMatrix(`${STAR}\n## 模型接入\n不适用：对齐 Nano Banana 2.1，不新开机制，也不新增参数。`, { files: newModel, createdAt: AFTER })
  assert.equal(excuse.ok, false)
  assert.match(excuse.lines.join('\n'), /不能写「不适用」/)
})

test('未交付写成付费太贵或没有后续，都判红；合格矩阵放行', () => {
  const paid = checkModelCapabilityMatrix(matrix([
    '| magi-2 | 参考视频 | https://docs.apimart.ai/x | 视频节点全能参考 | 未交付 | 付费验证太贵所以不接 | #1 |',
  ]), { files: newModel, createdAt: AFTER })
  assert.equal(paid.ok, false)
  assert.match(paid.lines.join('\n'), /砍能力/)
  const noFollow = checkModelCapabilityMatrix(matrix([
    '| magi-2 | 参考视频 | https://docs.apimart.ai/x | 视频节点全能参考 | 未交付 | 共用内核还没有这条参考槽的上限 | — |',
  ]), { files: newModel, createdAt: AFTER })
  assert.equal(noFollow.ok, false)
  assert.match(noFollow.lines.join('\n'), /后续/)
  const ok = checkModelCapabilityMatrix(matrix([
    '| magi-2 | 文生视频 | https://docs.apimart.ai/x | 视频节点文生 | 本 PR | — | — |',
    '| magi-2 | 参考视频 | https://docs.apimart.ai/x | 视频节点参考槽 | 未交付 | 参考槽上限要按这家文档改 | docs/plan/magi-ref.md |',
    '| happywan | seed | 文档未写明 | — | 文档不支持 | 文档写明 seed 只能省略或 -1，发了会 400 | — |',
  ]), { files: newModel, createdAt: AFTER })
  assert.equal(ok.ok, true, ok.lines.join('\n'))
})

test('代码块里的矩阵不算；不新增第二套实现不是砍能力借口', () => {
  const fenced = checkModelCapabilityMatrix(`${STAR}\n## 模型接入\n\`\`\`\n| 官方能力 | 出处 | Nomi 落点 | 状态 |\n| 文生 | https://a | 节点 | 本 PR |\n\`\`\`\n`, { files: newModel, createdAt: AFTER })
  assert.equal(fenced.ok, false)
  const kernel = checkModelCapabilityMatrix(matrix([
    '| magi-2 | 参考视频 | https://docs.apimart.ai/x | 扩共用参考槽，不新增第二套请求器 | 本 PR | — | — |',
  ]), { files: newModel, createdAt: AFTER })
  assert.equal(kernel.ok, true, kernel.lines.join('\n'))
})

test('纯修复可以不适用；借口不行；旧 PR 只警告', () => {
  const fix = checkModelCapabilityMatrix(`${STAR}\n## 模型接入\n不适用：只改了轮询超时的日志，没有新增或删掉任何模型能力。`, { files: wireFix, createdAt: AFTER })
  assert.equal(fix.ok, true, fix.lines.join('\n'))
  const excuse = checkModelCapabilityMatrix(`${STAR}\n## 模型接入\n不适用：对齐 Wan 3.0 停在全能参考，不改报价。`, { files: wireFix, createdAt: AFTER })
  assert.equal(excuse.ok, false)
  const old = checkModelCapabilityMatrix(STAR, { files: newModel, createdAt: BEFORE })
  assert.equal(old.ok, true)
  assert.match(old.lines.join('\n'), /^⚠/m)
  const forced = checkModelCapabilityMatrix(STAR, { files: newModel, createdAt: BEFORE, enforce: true })
  assert.equal(forced.ok, false)
})

test('总入口不再拦模型接入模板散文，不碰底线的模型文件改动按 4 条硬阻断放行', () => {
  const quiet = evaluatePrBody({ body: STAR, files: [{ path: 'docs/engineering/x.md', status: 'M' }], createdAt: AFTER })
  assert.equal(quiet.blocked, false)
  assert.doesNotMatch(quiet.lines.join('\n'), /模型接入/)
  const archetypeOnly = evaluatePrBody({ body: STAR, files: newModel, createdAt: AFTER })
  assert.equal(archetypeOnly.blocked, false, archetypeOnly.lines.join('\n'))
})

test('纯修复加同目录 helper import 不误判为接入，允许不适用；真正的目录入口 import 仍算接入', () => {
  const bugfixFiles = [{ path: 'electron/catalog/stagedVendorIdentity.ts', status: 'M' }]
  const bugfixAdded = new Map([['electron/catalog/stagedVendorIdentity.ts', '+import { vendorLineageClosure } from "./helper"\n']])
  assert.equal(classifyModelIntegration(bugfixFiles, bugfixAdded), 'touch')
  const bugfixNa = checkModelCapabilityMatrix(`${STAR}\n## 模型接入\n不适用：补齐候选供应商血缘闭包的纯修复，未新增模型能力。`, {
    files: bugfixFiles,
    addedByFile: bugfixAdded,
    createdAt: AFTER,
  })
  assert.equal(bugfixNa.ok, true, bugfixNa.lines.join('\n'))

  const catalogFiles = [{ path: 'electron/shared/modelArchetypes/builtInCatalog.ts', status: 'M' }]
  const catalogAdded = new Map([['electron/shared/modelArchetypes/builtInCatalog.ts', '+import { NANO_BANANA_3_ARCHETYPE } from "./nanoBanana3"\n']])
  assert.equal(classifyModelIntegration(catalogFiles, catalogAdded), 'integrate')

  const registryTypeFiles = [{ path: 'electron/shared/videoCapabilities/registry.ts', status: 'M' }]
  const registryTypeAdded = new Map([['electron/shared/videoCapabilities/registry.ts', '+import type { ModelNameSource } from "./types"\n']])
  assert.equal(classifyModelIntegration(registryTypeFiles, registryTypeAdded), 'touch')
})

test('注释行提到 generation.md 或 seed 不触发接入；无能力定义的内部 helper 新增不算接入', () => {
  const commentOnly = new Map([[
    'electron/shared/videoCapabilities/magi2.ts',
    [
      '+// 详见 generation.md 说明',
      '+/* key: "seed" 暂不发送 */',
      '+/**',
      '+ * generation.md 里说明 seed 默认省略',
      '+ */',
    ].join('\n'),
  ]])
  assert.equal(classifyModelIntegration([{ path: 'electron/shared/videoCapabilities/magi2.ts', status: 'M' }], commentOnly), 'touch')

  const helperFiles = [
    { path: 'electron/shared/modelArchetypes/slotHelper.ts', status: 'A' },
    { path: 'electron/shared/videoCapabilities/paramHelper.ts', status: 'A' },
  ]
  const helperAdded = new Map([
    ['electron/shared/modelArchetypes/slotHelper.ts', '+export function pickSlot() { return [] }\n'],
    ['electron/shared/videoCapabilities/paramHelper.ts', '+import { x } from "./types"\n+export const clampParam = (n: number) => n\n'],
  ])
  assert.equal(classifyModelIntegration(helperFiles, helperAdded), 'touch')
})

test('未交付原因必须独立填写，不能靠后续列占位绕过', () => {
  const emptyReason = checkModelCapabilityMatrix(matrix([
    '| magi-2 | 参考视频 | https://docs.apimart.ai/x | 视频节点 | 未交付 | — | docs/plan/a.md |',
  ]), { files: newModel, createdAt: AFTER })
  assert.equal(emptyReason.ok, false)
  assert.match(emptyReason.lines.join('\n'), /没写具体原因/)
})

test('SCOPE_CUT 拦截「默认值够用」和「不新增字段」', () => {
  assert.equal(SCOPE_CUT.test('默认值够用'), true)
  assert.equal(SCOPE_CUT.test('不新增字段'), true)
  assert.equal(SCOPE_CUT.test('不新增第二套实现'), false)
  const cutByDefault = checkModelCapabilityMatrix(`${STAR}\n## 模型接入\n不适用：当前默认值够用，不新增字段。`, {
    files: wireFix,
    createdAt: AFTER,
  })
  assert.equal(cutByDefault.ok, false)
  assert.match(cutByDefault.lines.join('\n'), /砍能力/)
})

// 2026-12-20：按关键词对账。同一个 PR 里某个能力关键词新增次数多于删除次数才算接入；搬家、收窄 re-export 两边相抵。
const toMap = (byPath) => new Map(Object.entries(byPath).map(([path, lines]) => [path, lines.join('\n')]))

test('回放三份真实 PR：拆文件搬家判 touch，真接入判 integrate，收窄 re-export 判 touch', async () => {
  const { readFile } = await import('node:fs/promises')
  const { replays } = JSON.parse(await readFile(new URL('./fixtures/model-matrix-keyword-replay.json', import.meta.url), 'utf8'))
  assert.deepEqual(replays.map((replay) => replay.expect), ['touch', 'integrate', 'touch'])
  for (const replay of replays) {
    const added = toMap(replay.added)
    const removed = toMap(replay.removed)
    assert.equal(classifyModelIntegration(replay.files, added, removed), replay.expect, replay.name)
    // 只看新增行（改之前的判法）三份都是 integrate：回放确实踩在这次修的形状上
    assert.equal(classifyModelIntegration(replay.files, added), 'integrate', `${replay.name}（只看新增行）`)
  }
})

test('关键词多出来才算接入：搬家时顺手多加一个能力字段仍判 integrate', () => {
  const files = [
    { path: 'electron/catalog/apimartVideos.ts', status: 'M' },
    { path: 'electron/catalog/apimartVideosKling.ts', status: 'A' },
  ]
  const removed = new Map([['electron/catalog/apimartVideos.ts', '-    i2vBody: { generation_type: GENERATION_TYPE, nsfw_check: "{{request.params.nsfw_check}}" },']])
  const moved = new Map([['electron/catalog/apimartVideosKling.ts', '+  i2vBody: { generation_type: GENERATION_TYPE, nsfw_check: "{{request.params.nsfw_check}}" },']])
  assert.equal(classifyModelIntegration(files, moved, removed), 'touch')
  const grown = new Map([['electron/catalog/apimartVideosKling.ts', `${moved.get('electron/catalog/apimartVideosKling.ts')}\n+  t2vBody: { generation_type: GENERATION_TYPE },`]])
  assert.equal(classifyModelIntegration(files, grown, removed), 'integrate')
})

test('入口文件按接上的模块记账：收窄导出判 touch，接上新的同级模块判 integrate，只有类型的导出不算', () => {
  const files = [{ path: 'electron/shared/videoCapabilities/index.ts', status: 'M' }]
  const removed = new Map([['electron/shared/videoCapabilities/index.ts', '-export { SAMPLE_FINAL_MODE_ID, findArchetypeMode } from "./sampleMode";']])
  const narrowed = new Map([['electron/shared/videoCapabilities/index.ts', '+export { findArchetypeMode } from "./sampleMode";']])
  assert.equal(classifyModelIntegration(files, narrowed, removed), 'touch')
  const wired = new Map([['electron/shared/videoCapabilities/index.ts', '+export { findArchetypeMode } from "./sampleMode";\n+export { KLING_45_ARCHETYPE } from "./kling45";']])
  assert.equal(classifyModelIntegration(files, wired, removed), 'integrate')
  const typeOnly = new Map([['electron/shared/videoCapabilities/index.ts', '+export type { Kling45Mode } from "./kling45";']])
  assert.equal(classifyModelIntegration(files, typeOnly, new Map()), 'touch')
})

test('档案文件整份搬家判 touch；新档案没有对应删除判 integrate', () => {
  const body = 'export const X = { identifierPatterns: [/^x$/], sources: [{ url: "https://example.com" }] }'
  const files = [
    { path: 'electron/shared/videoCapabilities/old.ts', status: 'D' },
    { path: 'electron/shared/videoCapabilities/new.ts', status: 'A' },
  ]
  const removed = new Map([['electron/shared/videoCapabilities/old.ts', `-${body}`]])
  const added = new Map([['electron/shared/videoCapabilities/new.ts', `+${body}`]])
  assert.equal(classifyModelIntegration(files, added, removed), 'touch')
  assert.equal(classifyModelIntegration([files[1]], added, new Map()), 'integrate')
})
