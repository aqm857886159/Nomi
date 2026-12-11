import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { cleanupTestTemp, makeTempDir } from '../_test-temp.mjs'
import { findEditorialProblems } from '../check-site-editorial.mjs'
import { loadSiteData } from '../marketing/library/data.mjs'
import { parseEditorial } from '../marketing/library/editorial.mjs'
import { descriptionInRange } from '../marketing/seo-limits.mjs'
import { scaffoldModelFiles } from './scaffold-model-seo.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const scriptPath = path.join(here, 'scaffold-model-seo.mjs')

test('CLI --help and --list-missing exit 0 cleanly', () => {
  const help = execFileSync(process.execPath, [scriptPath, '--help'], { encoding: 'utf8' })
  assert.match(help, /--list-missing/)
  assert.match(help, /--out-dir/)

  const list = execFileSync(process.execPath, [scriptPath, '--list-missing'], { encoding: 'utf8' })
  assert.match(list, /Published:\s*\d+\s*\|\s*Missing:\s*\d+\s*\|\s*Incomplete:\s*\d+/)
})

test('scaffoldModelFiles generates valid bilingual editorial dossiers passing check-site-editorial', () => {
  const data = loadSiteData()
  const tmpDir = makeTempDir('nomi-scaffold-')
  try {
    const res = scaffoldModelFiles(data, 'seedance-2-5', {
      outDir: tmpDir,
      today: '2026-12-10',
    })
    assert.equal(res.created.length, 2)
    const files = new Map()
    for (const item of res.created) {
      const content = fs.readFileSync(item.filePath, 'utf8')
      files.set(item.fileName, content)
      const parsed = parseEditorial(content, item.fileName)
      assert.equal(parsed.model, res.canonicalId)
      assert.ok(descriptionInRange(parsed.description), `description length out of range for ${item.fileName}`)
      assert.ok(Array.isArray(parsed.evaluation) && parsed.evaluation.length >= 1)
      assert.equal(parsed.evaluation[0].metric, undefined)
      assert.ok(typeof parsed.evaluation[0].claim === 'string' && parsed.evaluation[0].claim.length > 0)
      assert.ok(Array.isArray(parsed.cases) && parsed.cases.length >= 1)
      assert.ok(Array.isArray(parsed.faqs) && parsed.faqs.length >= 2)
      assert.ok(Array.isArray(parsed.relatedModels) && !parsed.relatedModels.includes('seedance-2-5'))
      assert.doesNotMatch(content, /[¥￥$€£]\s?\d/)
    }

    const problems = findEditorialProblems({ files, data, today: new Date('2026-12-10T00:00:00Z') })
    assert.deepEqual(problems, [])

    // Also scaffold an image model to verify image-specific copy branch.
    const imgRes = scaffoldModelFiles(data, 'nano-banana-3', {
      outDir: tmpDir,
      today: '2026-12-10',
    })
    const imgFiles = new Map(imgRes.created.map((item) => [item.fileName, fs.readFileSync(item.filePath, 'utf8')]))
    assert.deepEqual(findEditorialProblems({ files: imgFiles, data, today: new Date('2026-12-10T00:00:00Z') }), [])
  } finally {
    cleanupTestTemp(tmpDir)
  }
})

test('scaffoldModelFiles refuses to overwrite existing files unless --force is passed and rejects invalid slugs', () => {
  const data = loadSiteData()
  const tmpDir = makeTempDir('nomi-scaffold-guard-')
  try {
    assert.throws(
      () => scaffoldModelFiles(data, 'non-existent-model-slug', { outDir: tmpDir }),
      /not found in site-data\.json/,
    )

    scaffoldModelFiles(data, 'magi-2', { outDir: tmpDir, today: '2026-12-10' })
    assert.throws(
      () => scaffoldModelFiles(data, 'magi-2', { outDir: tmpDir, today: '2026-12-10' }),
      /Refusing to overwrite/,
    )

    const forced = scaffoldModelFiles(data, 'magi-2', { outDir: tmpDir, today: '2026-12-10', force: true })
    assert.equal(forced.created.length, 2)
  } finally {
    cleanupTestTemp(tmpDir)
  }
})
