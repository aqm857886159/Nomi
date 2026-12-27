import { makeTempDir } from './_test-temp.mjs'
// 新增文档要能被索引发现。修索引时不得替作者填写状态。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

import { scanDocumentIndex } from './docs-index-lib.mjs'
import { documentStatus } from './doc-status-lib.mjs'
import { AUTO_INDEX_HEADING, indexOwnerFor, repairDocGates } from './repair-doc-gates.mjs'

function write(root, relativePath, content) {
  const file = path.join(root, relativePath)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
}

/** 一个最小仓库快照：两篇冻在基线里的存量 + 两篇「刚加的」违规文档。 */
function fixture() {
  const root = makeTempDir('docs-index-')
  write(root, 'scripts/docs-index-baseline.json', JSON.stringify({
    unindexedDocuments: ['docs/plan/legacy-unindexed.md'],
  }))
  write(root, 'scripts/doc-status-baseline.json', JSON.stringify({
    missingStatus: ['docs/plan/legacy-unindexed.md', 'docs/plan/legacy-nostatus.md'],
    deprecatedWithoutReplacement: [],
  }))
  write(root, 'docs/README.md', '# docs\n')
  write(root, 'docs/plan/INDEX.md', '# docs/plan 索引地图\n\n| 文件 | 状态 |\n|---|---|\n| [legacy-nostatus.md](legacy-nostatus.md) | |\n')
  write(root, 'docs/lessons/INDEX.md', '# 教训索引\n\n## A. 场景\n\n- [old-lesson](old-lesson.md) — 旧的\n')
  write(root, 'docs/plan/legacy-unindexed.md', '# 历史存量：没进索引也没状态\n\n正文。\n')
  write(root, 'docs/plan/legacy-nostatus.md', '# 历史存量：进了索引但没状态\n\n正文。\n')
  write(root, 'docs/lessons/old-lesson.md', '# 旧教训\n\n正文。\n')
  // 新增一篇方案和一篇教训，都还没进索引。
  write(root, 'docs/plan/2026-09-05-new-plan.md', '# 新方案\n\n正文。\n')
  write(root, 'docs/lessons/new-lesson.md', '# 新教训\n\n正文。\n')
  return root
}

test('补登两个新链接，保留没有状态的原文和基线存量', () => {
  const root = fixture()

  // 两篇新增文档都能被扫描检出。
  const before = scanDocumentIndex(root)
  assert.ok(before.unindexed.includes('docs/plan/2026-09-05-new-plan.md'))
  assert.ok(before.unindexed.includes('docs/lessons/new-lesson.md'))
  const plan = path.join(root, 'docs/plan/2026-09-05-new-plan.md')
  const original = fs.readFileSync(plan, 'utf8')
  assert.equal(documentStatus(original).status, null)

  const result = repairDocGates({ repoRoot: root, regenerateLedger: false })

  // 两篇新增文档都进了索引。
  const after = scanDocumentIndex(root)
  assert.ok(!after.unindexed.includes('docs/plan/2026-09-05-new-plan.md'))
  assert.ok(!after.unindexed.includes('docs/lessons/new-lesson.md'))
  assert.deepEqual(result.indexed.sort(), ['docs/lessons/new-lesson.md', 'docs/plan/2026-09-05-new-plan.md'])
  assert.deepEqual(result.unrepairable, [])

  assert.equal(fs.readFileSync(plan, 'utf8'), original)
  assert.equal(documentStatus(fs.readFileSync(plan, 'utf8')).status, null)

  // ③ 存量一根手指都不许动：还是没状态、还是没进索引。
  assert.equal(documentStatus(fs.readFileSync(path.join(root, 'docs/plan/legacy-nostatus.md'), 'utf8')).status, null)
  assert.ok(after.unindexed.includes('docs/plan/legacy-unindexed.md'))

  // 自动区标注清楚是机器补的、待人工归位。
  const planIndex = fs.readFileSync(path.join(root, 'docs/plan/INDEX.md'), 'utf8')
  assert.match(planIndex, new RegExp(AUTO_INDEX_HEADING))
  assert.match(planIndex, /\]\(2026-09-05-new-plan\.md\)/)

  // 再跑一次，索引和原文都不变。
  const snapshot = fs.readFileSync(path.join(root, 'docs/plan/INDEX.md'), 'utf8')
  const again = repairDocGates({ repoRoot: root, regenerateLedger: false })
  assert.deepEqual(again.indexed, [])
  assert.equal(fs.readFileSync(plan, 'utf8'), original)
  assert.equal(fs.readFileSync(path.join(root, 'docs/plan/INDEX.md'), 'utf8'), snapshot)

  fs.rmSync(root, { recursive: true, force: true })
})

test('补不了的文档报红，不静默放过', () => {
  const root = fixture()
  write(root, 'scripts/docs-index-baseline.json', JSON.stringify({ unindexedDocuments: [] }))
  write(root, 'docs/superpowers/plans/2026-09-05-orphan.md', '# 孤儿总纲\n\n> 📋 方案待拍板\n\n正文。\n')
  const result = repairDocGates({ repoRoot: root, regenerateLedger: false })
  // 总纲索引由账本生成器负责。禁用生成时应如实报告缺失。
  assert.ok(result.unrepairable.includes('docs/superpowers/plans/2026-09-05-orphan.md'))
  assert.equal(indexOwnerFor('docs/superpowers/plans/2026-09-05-orphan.md'), null)
  fs.rmSync(root, { recursive: true, force: true })
})

test('默认重建账本前后都不改无标题的计划和作者已确认的状态', () => {
  const root = fixture()
  const raw = '没有标题。\r\n正文。\r\n'
  const done = '# 已完成\n\n> ✅ 已交付\n'
  write(root, 'docs/plan/plain.md', raw)
  write(root, 'docs/plan/done.md', done)
  const checkSources = () => {
    assert.equal(fs.readFileSync(path.join(root, 'docs/plan/plain.md'), 'utf8'), raw)
    assert.equal(fs.readFileSync(path.join(root, 'docs/plan/done.md'), 'utf8'), done)
  }
  const calls = []
  const result = repairDocGates({
    repoRoot: root,
    run(command, args, options) {
      checkSources()
      calls.push([command, args, options.cwd])
    },
  })
  assert.deepEqual(calls, [[process.execPath, [path.join(root, 'scripts/build-delivery-ledger.mjs')], root]])
  assert.equal(result.ledgerRegenerated, true)
  checkSources()
  fs.rmSync(root, { recursive: true, force: true })
})
