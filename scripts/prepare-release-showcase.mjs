#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { require as tsxRequire } from 'tsx/cjs/api'
import { releasePullRequests } from './lib/releasePullRequests.mjs'
import {
  auditReleaseHighlights,
  findPreviousReleaseTag,
  formatHighlightAuditMarkdown,
  requiresPrAudit,
  resolveGitRef,
} from './lib/releaseHighlightAudit.mjs'

export { auditReleaseHighlights, findPreviousReleaseTag, formatHighlightAuditMarkdown, resolveGitRef }

const { releaseShowcaseSchema, showcaseAssets, showcaseAssetUrl, showcaseCover } = tsxRequire('../electron/shared/releaseShowcase.ts', import.meta.url)

const notesDir = fileURLToPath(new URL('../docs/release-notes/', import.meta.url))
const limits = { video: 3_000_000, image: 600_000 }

function checkAsset(file) {
  const stats = fs.statSync(file)
  const limit = file.endsWith('.mp4') ? limits.video : limits.image
  if (!stats.isFile() || !stats.size || stats.size >= limit) throw new Error(`${file} must be a non-empty file below ${limit} bytes`)
}

export function readShowcase(file, { publishing = false } = {}) {
  const data = releaseShowcaseSchema.parse(JSON.parse(fs.readFileSync(file, 'utf8')))
  if (data.releasedAt) throw new Error('Remove releasedAt: the publish step writes the real date')
  const tag = `v${data.version}`
  if (path.basename(file) !== `${tag}.showcase.json`) throw new Error('Manifest filename/version mismatch')
  if (publishing && data.preview) throw new Error('Layout preview cannot be released')
  const root = fs.realpathSync(path.dirname(file))
  for (const name of showcaseAssets(data)) {
    const asset = fs.realpathSync(path.join(root, name))
    if (!asset.startsWith(root + path.sep)) throw new Error('Media outside release notes')
    checkAsset(asset)
  }
  return data
}

const escapeMd = (value) => value.replace(/[\\`*_[\]~|]/g, '\\$&')

export function releaseMarkdown(data) {
  const blocks = []
  for (const locale of ['zh', 'en']) {
    const zh = locale === 'zh'
    const title = escapeMd(data.hero[locale].headline)
    const url = (src) => showcaseAssetUrl(data.version, src, locale)
    const renderCard = (card) => {
      const { media, action } = card
      const alt = escapeMd(media.alt[locale])
      const image = showcaseCover(media)
      if (image) blocks.push(`![${alt}](${url(image)})`)
      if (media.kind === 'video') blocks.push(`[${alt}](${url(media.src)})`)
      if (action?.kind === 'open-url') blocks.push(`[${escapeMd(action.label[locale])}](<${action.target}>)`)
    }
    if (zh) blocks.push(`# Nomi v${data.version} — ${title}`)
    else blocks.push('## What changed', title)
    blocks.push(escapeMd(data.hero[locale].summary))
    renderCard(data.hero)
    blocks.push(zh ? '## 版本亮点' : '### Highlights')
    for (const card of data.highlights) {
      const copy = card[locale]
      blocks.push(`- **${escapeMd(copy.headline)}**${zh ? '：' : ': '}${escapeMd(copy.summary)}`)
      renderCard(card)
    }
    for (const { heading, items } of data.improvements[locale]) {
      blocks.push(`${zh ? '##' : '###'} ${escapeMd(heading)}`, items.map((s) => `- **${escapeMd(s)}**`).join('\n'))
    }
    const fixes = data.telemetryFixes[locale]
    if (fixes.length) blocks.push(zh ? '## 靠你开着的数据反馈修好的' : '### Fixed thanks to your usage data', fixes.map((s) => `- ${escapeMd(s)}`).join('\n'))
  }
  return blocks.join('\n\n') + '\n'
}

// Preserve the website's existing card contract and include locale-specific, tag-pinned media.
export function changelogEntry(data) {
  const entry = (locale) => {
    const card = ({ media, action, [locale]: copy }) => ({
      ...copy,
      media: {
        kind: media.kind, aspectRatio: media.aspectRatio, alt: media.alt[locale],
        src: showcaseAssetUrl(data.version, media.src, locale),
        ...(media.poster && { poster: showcaseAssetUrl(data.version, media.poster, locale) }),
      },
      ...(action && { action: { ...action, label: action.label[locale] } }),
    })
    return {
      title: data.hero[locale].headline,
      points: data.highlights.map((item) => ({ head: item[locale].headline, body: item[locale].summary })),
      hero: card(data.hero), highlights: data.highlights.map(card),
      improvements: data.improvements[locale], telemetryFixes: data.telemetryFixes[locale],
    }
  }
  return {
    version: `v${data.version}`, anchorId: `release-v${data.version.replaceAll('.', '-')}`,
    hasEnglish: true, ...(data.preview && { preview: true }),
    zh: entry('zh'), en: entry('en'),
  }
}

/** No manifest means a pre-showcase release. For rich releases enforce one authoring source. */
export function releaseManifest(tag, dir = notesDir) {
  const file = path.join(dir, `${tag}.showcase.json`)
  if (!fs.existsSync(file)) return undefined
  const data = readShowcase(file, { publishing: true })
  if (fs.readFileSync(path.join(dir, `${tag}.md`), 'utf8') !== releaseMarkdown(data)) {
    throw new Error(`Regenerate ${tag}.md with --export-markdown`)
  }
  return data
}

export function compress(input, prefix) {
  if (!input || !prefix) throw new Error('Usage: --compress recording.mov output/stem')
  const ffmpeg = process.env.FFMPEG_PATH || createRequire(import.meta.url)('ffmpeg-static') || 'ffmpeg'
  const run = (...args) => execFileSync(ffmpeg, ['-v', 'error', '-nostdin', '-n', ...args], { stdio: 'inherit' })
  const mp4 = prefix + '.mp4'
  const poster = prefix + '.webp'
  if (fs.existsSync(mp4) || fs.existsSync(poster)) throw new Error('Choose a new output stem')
  fs.mkdirSync(path.dirname(prefix), { recursive: true })
  try {
    run('-i', input, '-map', '0:v:0', '-an', '-map_metadata', '-1', '-vf',
      "fps=24,scale='min(1280,iw)':-2:force_original_aspect_ratio=decrease:force_divisible_by=2",
      '-c:v', 'libx264', '-crf', '24', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4)
    checkAsset(mp4)
    run('-i', mp4, '-frames:v', '1', '-c:v', 'libwebp', '-quality', '80', poster)
    checkAsset(poster)
  } catch (error) {
    for (const file of [mp4, poster]) fs.rmSync(file, { force: true })
    throw error
  }
}

function runAuditCli(args) {
  const usage = 'Usage: --audit-highlights <prevTag> [targetRef] [--showcase vX.Y.Z|file] [--check] [--allow-omit k1,k2] [--pr-snapshot path] [--json]'
  const positional = []
  let snapshot
  let showcaseArg
  let allowOmitRaw = ''
  let check = false
  let json = false
  const readValue = (i, flag, inline) => {
    if (inline !== undefined) {
      if (!inline) throw new Error(`${flag} requires a value\n${usage}`)
      return [inline, i]
    }
    const next = args[i + 1]
    if (next === undefined || next.startsWith('--')) throw new Error(`${flag} requires a value\n${usage}`)
    return [next, i + 1]
  }
  for (let i = 1; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--check') { check = true; continue }
    if (arg === '--json') { json = true; continue }
    if (arg === '--pr-snapshot' || arg.startsWith('--pr-snapshot=')) {
      const inline = arg.includes('=') ? arg.slice('--pr-snapshot='.length) : undefined
      ;[snapshot, i] = readValue(i, '--pr-snapshot', inline)
      continue
    }
    if (arg === '--showcase' || arg.startsWith('--showcase=')) {
      const inline = arg.includes('=') ? arg.slice('--showcase='.length) : undefined
      ;[showcaseArg, i] = readValue(i, '--showcase', inline)
      continue
    }
    if (arg === '--allow-omit' || arg.startsWith('--allow-omit=')) {
      const inline = arg.includes('=') ? arg.slice('--allow-omit='.length) : undefined
      ;[allowOmitRaw, i] = readValue(i, '--allow-omit', inline)
      continue
    }
    if (arg.startsWith('--')) throw new Error(`Unknown flag: ${arg}\n${usage}`)
    positional.push(arg)
  }
  const [prevTag, targetRef = 'HEAD'] = positional
  if (!prevTag || positional.length > 2) throw new Error(usage)
  if (check && !showcaseArg) throw new Error(`--check requires --showcase\n${usage}`)
  const showcase = showcaseArg
    ? readShowcase(/^v?\d+\.\d+\.\d+$/.test(showcaseArg) ? path.join(notesDir, `v${showcaseArg.replace(/^v/, '')}.showcase.json`) : path.resolve(showcaseArg))
    : null
  const allowOmit = allowOmitRaw.split(',').map((s) => s.trim()).filter(Boolean)
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const changelog = requiresPrAudit(showcase?.version) ? fs.readFileSync(path.join(repoRoot, 'CHANGELOG.md'), 'utf8') : undefined
  const pullRequests = releasePullRequests(repoRoot, prevTag, targetRef, snapshot)
  const report = auditReleaseHighlights({ repoRoot, prevTag, targetRef, showcase, allowOmit, changelog, pullRequests })
  if (json) {
    const compact = {
      ...report,
      commits: Object.fromEntries(
        Object.entries(report.commits).map(([bucket, list]) => [
          bucket,
          list.map(({ files, ...commit }) => ({ ...commit, fileCount: files.length })),
        ]),
      ),
    }
    process.stdout.write(JSON.stringify(compact, null, 2) + '\n')
  } else process.stdout.write(formatHighlightAuditMarkdown(report))
  if (check && !report.ok) {
    for (const error of report.prErrors) console.error(`✖ ${error}`)
    if (report.missingVendors.length) console.error(`✖ 亮点清单漏掉新增内置供应商：${report.missingVendors.map((v) => `${v.name}(${v.key})[${v.missingIn.join('/')}]`).join('、')}`)
    process.exitCode = 1
  }
}

function main(args) {
  if (args[0] === '--compress') return compress(args[1], args[2])
  if (args[0] === '--audit-highlights') return runAuditCli(args)
  const [input, output] = args.filter((arg) => !arg.startsWith('--'))
  const modes = args.filter((arg) => arg.startsWith('--'))
  if (!input || modes.length > 1 || (modes.length && !['--export-markdown', '--export-changelog-json'].includes(modes[0]))) {
    throw new Error('Usage: prepare-release-showcase.mjs vX.Y.Z|file.showcase.json [--export-markdown|--export-changelog-json] [output]')
  }
  const file = /^v?\d+\.\d+\.\d+$/.test(input) ? path.join(notesDir, `v${input.replace(/^v/, '')}.showcase.json`) : path.resolve(input)
  const data = readShowcase(file)
  if (!modes.length) return console.log(`v${data.version} OK · ${showcaseAssets(data).length} assets${data.preview ? ' (layout preview only)' : ''}`)
  const text = modes[0] === '--export-markdown' ? releaseMarkdown(data) : JSON.stringify(changelogEntry(data), null, 2) + '\n'
  if (!output) return process.stdout.write(text)
  if (path.resolve(output) === file || !output.endsWith(modes[0] === '--export-markdown' ? '.md' : '.json')) throw new Error('Invalid output path')
  fs.writeFileSync(output, text)
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)) } catch (error) { console.error(error.message); process.exitCode = 1 }
}
