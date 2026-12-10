import assert from 'node:assert/strict'
import test from 'node:test'

import { evaluatePrBody } from './pr-body-criteria.mjs'
import { checkModelCapabilityMatrix, classifyModelIntegration, MODEL_MATRIX_EFFECTIVE_AT } from './model-capability-matrix.mjs'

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

test('总入口把矩阵算进判红，不碰模型的 PR 不问', () => {
  const quiet = evaluatePrBody({ body: STAR, files: [{ path: 'docs/engineering/x.md', status: 'M' }], createdAt: AFTER })
  assert.equal(quiet.blocked, false)
  assert.doesNotMatch(quiet.lines.join('\n'), /模型接入/)
  const blocked = evaluatePrBody({ body: STAR, files: newModel, createdAt: AFTER })
  assert.equal(blocked.blocked, true)
  assert.match(blocked.lines.join('\n'), /模型接入/)
})
