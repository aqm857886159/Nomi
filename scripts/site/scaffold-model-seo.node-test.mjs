import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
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
  assert.match(help, /--source/)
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

test('unknown vendor family without --source exits non-zero and writes no files', () => {
  const tmpDir = makeTempDir('nomi-scaffold-unknown-')
  try {
    const run = spawnSync(process.execPath, [scriptPath, 'happyhorse-1-0', '--out-dir', tmpDir, '--today', '2026-12-12'], {
      encoding: 'utf8',
    })
    assert.notEqual(run.status, 0, 'CLI must exit non-zero when family is unknown and --source is omitted')
    assert.match(`${run.stderr}\n${run.stdout}`, /--source/)
    assert.deepEqual(fs.readdirSync(tmpDir), [], 'must not write any files on failure')

    // Reject placeholder URLs passed explicitly via --source as well.
    const badSourceRun = spawnSync(
      process.execPath,
      [scriptPath, 'happyhorse-1-0', '--source', 'https://example.com/official-model-card', '--out-dir', tmpDir, '--today', '2026-12-12'],
      { encoding: 'utf8' },
    )
    assert.notEqual(badSourceRun.status, 0, 'CLI must reject placeholder --source URLs')
    assert.match(`${badSourceRun.stderr}\n${badSourceRun.stdout}`, /占位地址/)
    assert.deepEqual(fs.readdirSync(tmpDir), [], 'must not write any files when --source is a placeholder URL')
  } finally {
    cleanupTestTemp(tmpDir)
  }
})

test('unknown vendor family with --source succeeds, passes offline editorial check, and reverting to placeholder fails offline check', () => {
  const data = loadSiteData()
  const tmpDir = makeTempDir('nomi-scaffold-source-')
  const officialUrl = 'https://happyhorse.ai/models/1-0'
  try {
    const run = spawnSync(
      process.execPath,
      [scriptPath, 'happyhorse-1-0', '--source', officialUrl, '--out-dir', tmpDir, '--today', '2026-12-12'],
      { encoding: 'utf8' },
    )
    assert.equal(run.status, 0, `expected exit 0, got ${run.status}: ${run.stderr}`)

    const files = new Map()
    for (const fileName of ['happyhorse-1-0.zh-CN.md', 'happyhorse-1-0.en.md']) {
      const content = fs.readFileSync(path.join(tmpDir, fileName), 'utf8')
      files.set(fileName, content)
      const parsed = parseEditorial(content, fileName)
      assert.equal(parsed.sources[0].url, officialUrl)
      assert.equal(parsed.evaluation[0].url, officialUrl)
      assert.ok(!content.includes('example.com'))
    }
    assert.deepEqual(findEditorialProblems({ files, data, today: new Date('2026-12-12T00:00:00Z') }), [])

    // Reverting the generated dossier back to the old placeholder URL must fail the offline editorial check.
    const revertedFiles = new Map()
    for (const [fileName, content] of files) {
      revertedFiles.set(fileName, content.replaceAll(officialUrl, 'https://example.com/official-model-card'))
    }
    const problems = findEditorialProblems({ files: revertedFiles, data, today: new Date('2026-12-12T00:00:00Z') })
    assert.ok(problems.some((p) => /happyhorse-1-0\.zh-CN\.md: sources\[0\]\.url.*占位地址/.test(p)), JSON.stringify(problems))
    assert.ok(problems.some((p) => /happyhorse-1-0\.zh-CN\.md: evaluation\[0\]\.url.*占位地址/.test(p)), JSON.stringify(problems))
    assert.ok(problems.some((p) => /happyhorse-1-0\.en\.md: sources\[0\]\.url.*占位地址/.test(p)), JSON.stringify(problems))
    assert.ok(problems.some((p) => /happyhorse-1-0\.en\.md: evaluation\[0\]\.url.*占位地址/.test(p)), JSON.stringify(problems))
  } finally {
    cleanupTestTemp(tmpDir)
  }
})

test('known vendor family (kling-v4) still scaffolds without --source and passes offline editorial check', () => {
  const data = loadSiteData()
  const tmpDir = makeTempDir('nomi-scaffold-kling-')
  try {
    const res = scaffoldModelFiles(data, 'kling-v4', { outDir: tmpDir, today: '2026-12-12' })
    assert.equal(res.created.length, 2)
    const files = new Map()
    for (const item of res.created) {
      const content = fs.readFileSync(item.filePath, 'utf8')
      files.set(item.fileName, content)
      const parsed = parseEditorial(content, item.fileName)
      assert.equal(parsed.sources[0].url, 'https://app.klingai.com/')
      assert.equal(parsed.evaluation[0].url, 'https://app.klingai.com/')
    }
    assert.deepEqual(findEditorialProblems({ files, data, today: new Date('2026-12-12T00:00:00Z') }), [])
  } finally {
    cleanupTestTemp(tmpDir)
  }
})
