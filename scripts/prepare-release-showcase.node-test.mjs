import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { marked } from 'marked'
import yaml from 'js-yaml'
import { require as tsRequire } from 'tsx/cjs/api'
import { changelogEntry, compress, readShowcase, releaseManifest, releaseMarkdown } from './prepare-release-showcase.mjs'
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
