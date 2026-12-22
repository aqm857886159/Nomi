import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { marked } from 'marked'
import yaml from 'js-yaml'
import { require as tsRequire } from 'tsx/cjs/api'
import {
  auditReleaseHighlights,
  changelogEntry,
  compress,
  readShowcase,
  releaseManifest,
  releaseMarkdown,
} from './prepare-release-showcase.mjs'
import { classifyReleaseCommit, extractBuiltinVendors, extractBuiltinVendorsFromSource } from './lib/releaseHighlightAudit.mjs'
import { loadReleaseEntries } from './marketing/changelog-page.mjs'
import { METADATA, planMetadata } from './release-rollout.mjs'

const { digestReleaseNotesHtml } = tsRequire('../electron/shared/releaseNotesDigest.ts', import.meta.url)
const source = fileURLToPath(new URL('../docs/release-notes/v0.25.1.showcase.json', import.meta.url))
const cli = fileURLToPath(new URL('./prepare-release-showcase.mjs', import.meta.url))
const run = (...args) => execFileSync(process.execPath, [cli, ...args], { encoding: 'utf8' })
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(path.dirname(cli), '.showcase-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, path.basename(source))
  const data = readShowcase(source)
  delete data.preview
  const original = path.join(path.dirname(source), 'v0.24.0/en/video-trim.png')
  const asset = path.join(dir, 'v0.25.1/trim.png')
  fs.mkdirSync(path.dirname(asset))
  fs.copyFileSync(original, asset)
  for (const card of [data.hero, ...data.highlights]) {
    card.media = { kind: 'image', src: 'v0.25.1/trim.png', alt: card.media.alt, aspectRatio: '16/9' }
  }
  data.highlights[0].action = { kind: 'open-docs', target: 'handbook', label: { zh: '打开手册', en: 'Open handbook' } }
  data.telemetryFixes = { zh: ['片段重新打开后保留裁剪点'], en: ['Clips keep trim points on reopen'] }
  const save = () => fs.writeFileSync(file, JSON.stringify(data))
  save()
  return { file, asset, data, save, dir }
}

test('CLI exports the real bilingual release, but never promotes a layout preview', (t) => {
  assert.match(run('v0.25.1'), /OK/)
  const entry = JSON.parse(run(source, '--export-changelog-json'))
  const actual = readShowcase(source)
  assert.deepEqual(entry, changelogEntry(actual))
  const markdown = run('--export-markdown', source)
  assert.equal(markdown, releaseMarkdown(actual))
  if (actual.preview) {
    assert.equal(entry.preview, true)
    assert.throws(() => readShowcase(source, { publishing: true }), /preview/)
    for (const locale of ['zh', 'en']) {
      const { hero, highlights } = entry[locale]
      assert.equal(hero.media.kind, 'video')
      assert.match(hero.media.poster, /\.webp$/)
      assert.ok(markdown.includes(`![${hero.media.alt}](${hero.media.poster})`))
      assert.ok(markdown.includes(`[${hero.media.alt}](${hero.media.src})`))
      assert.ok(highlights.some(({ media }) => media.kind === 'image'))
    }
  }
  const { data, dir, save } = fixture(t)
  data.preview = true
  save()
  assert.throws(() => releaseManifest('v0.25.1', dir), /preview/)
})

test('website, updater metadata, and the previous client digest consume the same release', (t) => {
  const { data, dir } = fixture(t)
  const tag = 'v' + data.version
  const md = releaseMarkdown(data)
  const markdown = path.join(dir, tag + '.md')
  fs.writeFileSync(markdown, md)
  const digest = digestReleaseNotesHtml(marked.parse(md), data.version)
  for (const locale of ['zh', 'en']) {
    assert.equal(digest[locale].title, data.hero[locale].headline)
    assert.equal(digest[locale].groups[0].items[0], data.highlights[0][locale].headline)
    assert.deepEqual(digest[locale].telemetryFixes, data.telemetryFixes[locale])
  }
  assert.deepEqual(loadReleaseEntries({ notesDir: dir, tagDates: new Map() }), [{ ...changelogEntry(data), latest: true }])
  const text = yaml.dump({ version: data.version, files: [{ url: 'app.zip' }] })
  const hash = createHash('sha256').update(text).digest('hex')
  const files = Object.fromEntries(METADATA.map((name) => [name, text]))
  files['SHA256SUMS.txt'] = METADATA.map((name) => `${hash}  ${name}\n`).join('')
  const prepared = planMetadata(files, 20, data.version, releaseManifest(tag, dir))
  const full = planMetadata(prepared.files, 100, data.version)
  for (const name of METADATA) assert.deepEqual(yaml.load(full.files[name]).releaseShowcase, data)
  fs.appendFileSync(markdown, 'drift')
  assert.throws(() => releaseManifest(tag, dir), /Regenerate/)
})

test('rejects missing, empty and oversized media, including both exact limits and a missing poster', (t) => {
  const { file, data, asset, save } = fixture(t)
  fs.truncateSync(asset, 600_000)
  assert.throws(() => readShowcase(file), /600000/)
  fs.truncateSync(asset, 0)
  assert.throws(() => readShowcase(file), /non-empty/)
  fs.truncateSync(asset, 599_999)
  const clip = path.join(path.dirname(asset), 'trim.mp4')
  data.hero.media = { ...data.hero.media, kind: 'video', src: 'v0.25.1/trim.mp4', poster: 'v0.25.1/cover.webp' }
  save()
  assert.throws(() => readShowcase(file), /ENOENT/)
  fs.writeFileSync(clip, Buffer.alloc(3_000_000))
  assert.throws(() => readShowcase(file), /3000000/)
  fs.truncateSync(clip, 2_999_999)
  assert.throws(() => readShowcase(file), /cover.webp/)
})

test('rejects engineering copy, missing locales, traversal and version mismatches', (t) => {
  const { data, save, file } = fixture(t)
  const original = structuredClone(data)
  for (const change of [
    () => { data.hero.en.summary = 'refactor(ui): rebuild the IPC handler' },
    () => { delete data.highlights[0].action.label.en },
    () => { data.hero.media.src = 'v0.25.1/../../secret.png' },
    () => { data.version = '0.25.2' },
  ]) {
    Object.assign(data, structuredClone(original))
    change()
    save()
    assert.throws(() => readShowcase(file))
  }
})

test('bundled ffmpeg writes a fast-start silent H.264 clip and WebP poster without overwriting', (t) => {
  const { asset, dir } = fixture(t)
  const prefix = path.join(dir, 'clip')
  compress(asset, prefix)
  const clip = fs.readFileSync(prefix + '.mp4')
  assert.ok(clip.includes('avc1') && !clip.includes('soun'))
  assert.ok(clip.indexOf('moov') > 0 && clip.indexOf('moov') < clip.indexOf('mdat'))
  assert.equal(fs.readFileSync(prefix + '.webp').toString('ascii', 8, 12), 'WEBP')
  assert.throws(() => compress(asset, prefix), /new output/)
})

test('highlight audit parses vendor seeds (including typed/const refs) and ignores comments', () => {
  const indexSource = [
    '// import { FAKE_SEED } from "./fake";',
    'import { METASO_VENDOR_SEED } from "./metasoVendor";',
    'import { LOCAL_SPEECH_VENDOR_SEED } from "./localSpeech";',
    'export const BUILTIN_VENDOR_SEEDS: readonly VendorSeed[] = [',
    '  // COMMENTED_SEED,',
    '  METASO_VENDOR_SEED, /* inline comment */',
    '  LOCAL_SPEECH_VENDOR_SEED,',
    '];',
  ].join('\n')
  const files = {
    'electron/catalog/metasoVendor.ts': 'export const METASO_VENDOR_SEED = { key: "metaso", name: "秘塔 AI", baseUrl: "https://metaso.cn" };',
    'electron/catalog/localSpeech.ts': 'const LOCAL_SPEECH_VENDOR_KEY = "local-speech";\nexport const LOCAL_SPEECH_VENDOR_SEED: VendorSeed = { key: LOCAL_SPEECH_VENDOR_KEY, name: "本地转写（离线）" };',
  }
  const vendors = extractBuiltinVendorsFromSource(indexSource, (relPath) => files[relPath] ?? null)
  assert.deepEqual(vendors, [
    { seed: 'METASO_VENDOR_SEED', key: 'metaso', name: '秘塔 AI' },
    { seed: 'LOCAL_SPEECH_VENDOR_SEED', key: 'local-speech', name: '本地转写（离线）' },
  ])
})

test('highlight audit classifies commits into vendorsAndModels, userFeatures, userFixes, and internal', () => {
  assert.equal(classifyReleaseCommit({ sha: 'a', subject: 'Merge pull request #1 from org/feat/metaso', files: ['electron/catalog/metasoVendor.ts'] }), 'vendorsAndModels')
  assert.equal(classifyReleaseCommit({ sha: 'b', subject: 'Merge pull request #2 from org/feat/duration-auto', files: ['src/workbench/generationCanvas/foo.ts'] }), 'userFeatures')
  assert.equal(classifyReleaseCommit({ sha: 'c', subject: 'Merge pull request #3 from org/fix/modal-escape', files: ['src/ui/app-shell/Modal.tsx'] }), 'userFixes')
  assert.equal(classifyReleaseCommit({ sha: 'd', subject: 'Merge pull request #4 from org/fix/nightly-walk', files: ['tests/ux/foo.walk.mjs', 'docs/lessons/x.md'] }), 'internal')
  assert.equal(classifyReleaseCommit({ sha: 'e', subject: 'Merge pull request #5 from org/chore/cleanup', files: ['scripts/foo.mjs'] }), 'internal')
})

test('highlight audit replays the real v0.25.0..v0.25.1 Metaso miss and passes when covered or omitted', () => {
  const repoRoot = path.resolve(path.dirname(cli), '..')
  const showcase = readShowcase(source)
  const missed = auditReleaseHighlights({ repoRoot, prevTag: 'v0.25.0', targetRef: 'v0.25.1', showcase })
  assert.equal(missed.ok, false)
  assert.ok(missed.addedVendors.some((v) => v.key === 'metaso' && v.name === '秘塔 AI'))
  assert.ok(missed.missingVendors.some((v) => v.key === 'metaso' && v.missingIn.includes('zh') && v.missingIn.includes('en')))

  const covered = structuredClone(showcase)
  covered.improvements.zh[0].items.push('新增内置供应商秘塔 AI（MiniMax-H3 / HappyWan / Seedance）')
  covered.improvements.en[0].items.push('Added built-in Metaso provider (MiniMax-H3 / HappyWan / Seedance)')
  const ok = auditReleaseHighlights({ repoRoot, prevTag: 'v0.25.0', targetRef: 'v0.25.1', showcase: covered })
  assert.equal(ok.ok, true, JSON.stringify(ok.missingVendors))
  assert.deepEqual(ok.missingVendors, [])

  const omitted = auditReleaseHighlights({ repoRoot, prevTag: 'v0.25.0', targetRef: 'v0.25.1', showcase, allowOmit: ['metaso'] })
  assert.equal(omitted.ok, true)

  const checkCli = spawnSync(process.execPath, [cli, '--audit-highlights', 'v0.25.0', 'v0.25.1', '--showcase', 'v0.25.1', '--check'], { cwd: repoRoot, encoding: 'utf8' })
  assert.equal(checkCli.status, 1)
  assert.match(checkCli.stderr + checkCli.stdout, /metaso/i)

  const jsonCli = spawnSync(process.execPath, [cli, '--audit-highlights', 'v0.25.0', 'v0.25.1', '--json'], { cwd: repoRoot, encoding: 'utf8' })
  assert.equal(jsonCli.status, 0, jsonCli.stderr)
  const parsed = JSON.parse(jsonCli.stdout)
  assert.ok(Array.isArray(parsed.addedVendors) && parsed.addedVendors.some((v) => v.key === 'metaso'))
  assert.ok(parsed.commits && Array.isArray(parsed.commits.vendorsAndModels))

  // All 21 real seeds in v0.25.1 (including cross-file key imports comfyui & antigravity) must resolve.
  const v0251Vendors = extractBuiltinVendors(repoRoot, 'v0.25.1')
  assert.equal(v0251Vendors.length, 21, `expected 21 vendors, got ${v0251Vendors.length}`)
  assert.ok(v0251Vendors.some((v) => v.key === 'comfyui-local'))
  assert.ok(v0251Vendors.some((v) => v.key === 'antigravity-cli'))

  // Strict CLI flag parsing: inline --showcase=, --check without --showcase, and missing values.
  const inlineCli = spawnSync(process.execPath, [cli, '--audit-highlights', 'v0.25.0', 'v0.25.1', '--showcase=v0.25.1', '--check'], { cwd: repoRoot, encoding: 'utf8' })
  assert.equal(inlineCli.status, 1)
  const checkNoShowcase = spawnSync(process.execPath, [cli, '--audit-highlights', 'v0.25.0', 'v0.25.1', '--check'], { cwd: repoRoot, encoding: 'utf8' })
  assert.equal(checkNoShowcase.status, 1)
  const missingVal = spawnSync(process.execPath, [cli, '--audit-highlights', 'v0.25.0', 'v0.25.1', '--allow-omit', '--check'], { cwd: repoRoot, encoding: 'utf8' })
  assert.equal(missingVal.status, 1)

  // Tricky TS AST cases: comments with /*, strings with //, apostrophes, nested objects, and fail-closed unresolved seed.
  const trickyIndex = `
    // comment mentioning /* fake
    import { TRICKY_SEED } from "./tricky";
    export const BUILTIN_VENDOR_SEEDS = [TRICKY_SEED] as const;
  `
  const trickyFiles = {
    'electron/catalog/tricky.ts': `
      import { TRICKY_KEY } from "./keys";
      export const TRICKY_SEED = {
        accountBalance: { key: "nested-key", name: "nested-name" },
        key: TRICKY_KEY,
        name: "O'Brien // AI",
      } as const;
    `,
    'electron/catalog/keys.ts': 'export const TRICKY_KEY = "tricky";',
  }
  assert.deepEqual(extractBuiltinVendorsFromSource(trickyIndex, (p) => trickyFiles[p] ?? null), [
    { seed: 'TRICKY_SEED', key: 'tricky', name: "O'Brien // AI" },
  ])
  assert.throws(() => extractBuiltinVendorsFromSource(trickyIndex, () => null), /Unresolved BUILTIN_VENDOR_SEEDS/)

  // Word-boundary check: short vendor key must not match unrelated words ("false"/"fallback").
  const falsePositive = auditReleaseHighlights({ repoRoot, prevTag: 'v0.25.0', targetRef: 'v0.25.1', showcase: {
    ...showcase,
    improvements: { zh: [{ heading: '其他', items: ['metaso'] }], en: [{ heading: 'Other', items: ['fallback'] }] },
  } })
  assert.equal(falsePositive.ok, false)

  // Noisy merge/docs/chore commits must not pollute vendorsAndModels.
  assert.equal(classifyReleaseCommit({ sha: 'f', subject: "Merge remote-tracking branch 'origin/main' into release/0.25.1", files: ['docs/x.md'] }), 'internal')
  assert.equal(classifyReleaseCommit({ sha: 'g', subject: 'Merge pull request #1874 from org/docs/sponsor-metaso', files: ['docs/media/x.png', 'README.md'] }), 'internal')
})
