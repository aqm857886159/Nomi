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
import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs'
import {
  auditReleaseHighlights,
  changelogEntry,
  compress,
  readShowcase,
  releaseManifest,
  releaseMarkdown,
} from './prepare-release-showcase.mjs'
import { gitPaths } from './lib/gitPaths.mjs'
import { extractBuiltinVendors, extractBuiltinVendorsFromSource } from './lib/releaseHighlightAudit.mjs'
import { releasePullRequests } from './lib/releasePullRequests.mjs'
import { loadReleaseEntries } from './marketing/changelog-page.mjs'
import { METADATA, planMetadata } from './release-rollout.mjs'

const { publishedShowcase } = tsRequire('../electron/shared/releaseShowcase.ts', import.meta.url)
const { digestReleaseNotesHtml } = tsRequire('../electron/shared/releaseNotesDigest.ts', import.meta.url)
const source = fileURLToPath(new URL('../docs/release-notes/v0.25.1.showcase.json', import.meta.url))
const cli = fileURLToPath(new URL('./prepare-release-showcase.mjs', import.meta.url))
const run = (...args) => execFileSync(process.execPath, [cli, ...args], { encoding: 'utf8' })
function fixture(t) {
  // 门岗会被拷进来跑，要能往上找到仓里的依赖；`.tmp/` 不进仓，也不会被扫脚本的测试撞见半删的目录。
  const scratch = path.join(path.dirname(cli), '..', '.tmp')
  fs.mkdirSync(scratch, { recursive: true })
  const dir = fs.mkdtempSync(path.join(scratch, 'showcase-'))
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
  assert.deepEqual(loadReleaseEntries({ notesDir: dir, tagDates: new Map(), releasedVersion: data.version }), [{ ...changelogEntry(data), date: '', latest: true }])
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
    () => { data.hero.zh.summary = '修复导出（#2193）' },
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

// The CLI's live mode needs gh. Pin the same reachable commit IDs in an offline fixture
// for historical releases so the release gate never requires credentials or a network.
function releaseSnapshot(t, prevTag, targetRef, numbers) {
  const { dir } = fixture(t)
  const cwd = path.resolve(path.dirname(cli), '..')
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
  const requests = numbers.map((number) => {
    const merge = git('log', '-1', '--format=%H', `--grep=^Merge pull request #${number} `, `${prevTag}..${targetRef}`)
    const headRefOid = git('rev-parse', `${merge}^2`)
    const files = gitPaths(['diff', '--name-only', '--no-renames', `${merge}^1`, merge], { cwd })
    return { number, title: 'Release fixture', state: 'MERGED', headRefOid, commits: [headRefOid], files }
  })
  const snapshot = path.join(dir, 'requests.json')
  const oid = (ref) => git('rev-parse', `${ref}^{commit}`)
  fs.writeFileSync(snapshot, JSON.stringify({ base: oid(prevTag), target: oid(targetRef), requests }))
  return ['--pr-snapshot', snapshot]
}

test('highlight audit finds bundled and closed PRs by their own commits and compares exported text and skills', (t) => {
  const tempRepo = makeTempDir('release-audit-')
  t.after(() => cleanupTestTemp(tempRepo))
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.org',
    '-c', 'commit.gpgSign=false', ...args], { cwd: tempRepo, encoding: 'utf8' }).trim()
  const write = (file, text) => {
    const dest = path.join(tempRepo, file)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.writeFileSync(dest, text)
  }
  const commit = () => {
    git('add', 'src', 'electron', 'skills')
    git('commit', '-qm', 'Bundle with no branch names or PR numbers')
    return git('rev-parse', 'HEAD')
  }
  git('init', '-q')
  write('electron/catalog/builtinVendorSeeds.ts', 'const BUILTIN_VENDOR_SEEDS = []')
  write('src/i18n/locales/before.ts', "export const zh = { moved: '保留', old: '删除' }")
  write('skills/old/SKILL.md', 'Delete this')
  const prevTag = commit()
  fs.unlinkSync(path.join(tempRepo, 'src/i18n/locales/before.ts'))
  write('src/i18n/locales/after.ts', "import { copy } from '../../../electron/shared/copy'\n" +
    "export const zh = { renamed: '保留', nested: { word: `新${copy.zh.replace('加', '增')}` }, duplicate: '新增' } as const")
  write('electron/shared/copy.ts', "export const copy = Object.freeze({ zh: '加' } as const)")
  write('src/i18n/locales/fake.test.ts', "export const zh = { test: '测试文案' }")
  write('electron/shared/voices.ts', "export const voices = { a: { name: '甲', label: '旧值' }, b: { name: '甲', label: '新名' }, c: { name: '乙', label: 'Other' } }")
  const dictionary = (pair) => "import { voices as presets } from '../../../electron/shared/voices'\n" +
    `export const en = { ...Object.fromEntries(Object.values(presets).map((v) => [v.name, ${pair}])) }`
  write('src/i18n/locales/voices.ts', dictionary('v.label'))
  const bundled = commit()
  fs.unlinkSync(path.join(tempRepo, 'skills/old/SKILL.md'))
  write('skills/added/SKILL.md', 'New skill')
  const targetRef = commit()
  const pr = (number, headRefOid, files, commits = [headRefOid]) =>
    ({ number, headRefOid, commits, files, state: 'CLOSED', title: 'No hints' })
  const report = auditReleaseHighlights({ repoRoot: tempRepo, prevTag, targetRef, pullRequests: [
    { ...pr(2465, bundled, ['docs/first-page.md']), totalFiles: 143 },
    pr(2469, targetRef, ['skills/old/SKILL.md']),
    pr(2438, 'f'.repeat(40), ['electron/shared/copy.ts'], [bundled, 'f'.repeat(40)]),
    pr(1, prevTag, ['src/older.ts']),
    pr(2, targetRef, ['scripts/test.mjs', 'src/fixture.test.ts']),
  ] })
  assert.deepEqual(Object.values(report.commits).flat().map((item) => item.pr).sort((a, b) => a - b), [2, 2438, 2465, 2469])
  assert.deepEqual(report.commits.internal.map((item) => item.pr), [2])
  assert.deepEqual(report.commits.product.map(({ pr, whole }) => [pr, whole]), [[2438, false], [2465, true], [2469, true]])
  assert.deepEqual(report.uiText, { before: 2, after: 3, added: { after: ['新增'], voices: ['新名'] }, removed: { before: ['删除'] } })
  assert.deepEqual(report.skills, { before: 1, after: 1, added: ['added'], removed: ['old'] })
  write('src/i18n/locales/voices.ts', dictionary('globalThis.doNotRun(v)'))
  const unsafe = commit()
  assert.throws(() => auditReleaseHighlights({ repoRoot: tempRepo, prevTag, targetRef: unsafe, pullRequests: [] }),
    /Unsupported dictionary expression in src\/i18n\/locales\/voices\.ts/)
})

test('highlight audit replays the real v0.25.0..v0.25.1 Metaso miss and passes when covered or omitted', (t) => {
  const snapshot = releaseSnapshot(t, 'v0.25.0', 'v0.25.1', [2179])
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

  const checkCli = spawnSync(process.execPath, [cli, '--audit-highlights', 'v0.25.0', 'v0.25.1', ...snapshot, '--showcase', 'v0.25.1', '--check'], { cwd: repoRoot, encoding: 'utf8' })
  assert.equal(checkCli.status, 1)
  assert.match(checkCli.stderr + checkCli.stdout, /metaso/i)

  const jsonCli = spawnSync(process.execPath, [cli, '--audit-highlights', 'v0.25.0', 'v0.25.1', ...snapshot, '--json'], { cwd: repoRoot, encoding: 'utf8' })
  assert.equal(jsonCli.status, 0, jsonCli.stderr)
  const parsed = JSON.parse(jsonCli.stdout)
  assert.ok(Array.isArray(parsed.addedVendors) && parsed.addedVendors.some((v) => v.key === 'metaso'))
  assert.ok(parsed.commits && Array.isArray(parsed.commits.vendorsAndModels))
  assert.ok(Object.values(parsed.commits).flat().some((c) => c.pr === 2179 && c.kinds.includes('产品')))

  // All 21 real seeds in v0.25.1 (including cross-file key imports comfyui & antigravity) must resolve.
  const v0251Vendors = extractBuiltinVendors(repoRoot, 'v0.25.1')
  assert.equal(v0251Vendors.length, 21, `expected 21 vendors, got ${v0251Vendors.length}`)
  assert.ok(v0251Vendors.some((v) => v.key === 'comfyui-local'))
  assert.ok(v0251Vendors.some((v) => v.key === 'antigravity-cli'))

  // Strict CLI flag parsing: inline --showcase=, --check without --showcase, and missing values.
  const inlineCli = spawnSync(process.execPath, [cli, '--audit-highlights', 'v0.25.0', 'v0.25.1', ...snapshot, '--showcase=v0.25.1', '--check'], { cwd: repoRoot, encoding: 'utf8' })
  assert.equal(inlineCli.status, 1)
  const checkNoShowcase = spawnSync(process.execPath, [cli, '--audit-highlights', 'v0.25.0', 'v0.25.1', ...snapshot, '--check'], { cwd: repoRoot, encoding: 'utf8' })
  assert.equal(checkNoShowcase.status, 1)
  const missingVal = spawnSync(process.execPath, [cli, '--audit-highlights', 'v0.25.0', 'v0.25.1', ...snapshot, '--allow-omit', '--check'], { cwd: repoRoot, encoding: 'utf8' })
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

})

test('PR audit uses real merge diffs for every latest changelog item, never the popup copy', (t) => {
  const repoRoot = path.resolve(path.dirname(cli), '..')
  const prevTag = 'v0.25.1'
  const targetRef = '8cdd30e9fea0'
  const showcase = { ...readShowcase(source), version: '0.25.3' }
  const audit = (items, version = '0.25.3') => auditReleaseHighlights({
    repoRoot, prevTag, targetRef, showcase: { ...showcase, version },
    changelog: `## 未发布\n- 草稿\n\n## v${version} — 新版\n\n${items}\n\n## v0.25.1\n- 历史说明\n`,
  })
  const valid = audit('- 修复导出（#2193、#2198）')
  assert.equal(valid.ok, true, JSON.stringify(valid.prErrors))
  const popup = publishedShowcase(showcase, showcase.version)
  assert.ok(popup)
  const markdown = releaseMarkdown(showcase)
  const digest = digestReleaseNotesHtml(marked.parse(markdown), showcase.version)
  assert.doesNotMatch(markdown + JSON.stringify([popup, digest, changelogEntry(showcase)]), /#\d+/)
  assert.equal(audit('- 旧版不追溯', '0.25.2').ok, true)
  const invalid = audit('- 动画（#2193、#2185）\n- 门岗 (#2181)\n- 流程 #2184\n- 缺编号\n- 区间外 #2169\n- 不存在 #999999')
  assert.equal(invalid.ok, false)
  const errors = invalid.prErrors.join('\n')
  assert.match(errors, /#2185.*测试.*canvas-drag-pan-gestures\.walk\.mjs/)
  assert.match(errors, /#2181.*门岗.*check-pr-judgement\.mjs/)
  assert.match(errors, /#2184.*文档.*release-showcase-playbook\.md/)
  assert.match(errors, /缺少 PR.*缺编号/)
  for (const pr of [2169, 999999]) assert.ok(errors.includes(`#${pr} 不在 ${prevTag}..${targetRef}`))
  const snapshot = releaseSnapshot(t, prevTag, targetRef, [2181, 2184, 2185, 2193, 2198])
  const md = run('--audit-highlights', prevTag, targetRef, ...snapshot)
  const [candidates, internal] = md.split('## 内部工程')
  assert.match(candidates, /\| 请求 .*\| 归哪 \|/)
  for (const pr of [2181, 2184, 2185]) {
    assert.ok(!candidates.includes('#' + pr))
    assert.ok(internal.includes('#' + pr))
  }
  assert.match(candidates, /#2193.*electron\/export\/ffmpegFiltergraph\.ts/)
  assert.match(candidates, /#2198.*electron\/agentLane\//)
})

test('check-release-notes gates a changelog without a showcase and pins the tagged range', (t) => {
  const { dir } = fixture(t)
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.org',
    '-c', 'commit.gpgSign=false', ...args], { cwd: dir, stdio: 'pipe' })
  const commit = (file, title) => {
    const dest = path.join(dir, file)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    const body = file === 'package.json' ? '{}' : title
    fs.writeFileSync(dest, file.endsWith('builtinVendorSeeds.ts') ? 'const BUILTIN_VENDOR_SEEDS = []' : body)
    git('add', file)
    git('commit', '-m', title)
  }
  git('init', '-q')
  commit('electron/catalog/builtinVendorSeeds.ts', 'base')
  git('tag', 'v0.25.2')
  commit('src/画布.ts', 'Improve canvas (#41)')
  commit('electron/catalog/model.test.ts', 'feat: add model (#42)')
  commit('scripts/check-catalog.mjs', 'feat: add model (#44)')
  commit('package.json', 'perf(packaging): drop unused files (#45)')
  git('tag', 'v0.25.3')
  commit('electron/render.ts', 'Later (#43)')
  fs.mkdirSync(path.join(dir, 'docs/release-notes'), { recursive: true })
  const check = (items) => {
    fs.writeFileSync(path.join(dir, 'CHANGELOG.md'), `## v0.25.3\n${items}\n## v0.25.2\n- 历史条目`)
    return spawnSync(process.execPath, ['--import', 'tsx', path.join(path.dirname(cli), 'check-release-notes.ts')],
      { cwd: dir, encoding: 'utf8' })
  }
  const invalid = check('- 漏写\n  - 画布 #41\n- 测试 #42\n- 后续版本 #43、#44')
  assert.equal(invalid.status, 1)
  assert.match(invalid.stderr, /缺少 PR.*漏写/)
  assert.match(invalid.stderr, /#42.*测试.*model\.test\.ts/)
  assert.match(invalid.stderr, /#43.*v0\.25\.2\.\.v0\.25\.3/)
  assert.match(invalid.stderr, /#44.*门岗.*check-catalog\.mjs/)
  const valid = check('- 画布更新\n  （#41）\n- 装完更小（#45）')
  assert.equal(valid.status, 0, valid.stderr)
})

test('check-release-notes fails when a release >= 0.26.0 is missing its real project fixture', (t) => {
  const { dir } = fixture(t)
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.org',
    '-c', 'commit.gpgSign=false', ...args], { cwd: dir, stdio: 'pipe' })
  const commit = (file, body, title) => {
    const dest = path.join(dir, file)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.writeFileSync(dest, body)
    git('add', file)
    git('commit', '-m', title)
  }
  git('init', '-q')
  commit('electron/catalog/builtinVendorSeeds.ts', 'const BUILTIN_VENDOR_SEEDS = []', 'base')
  git('tag', 'v0.25.2')
  commit('src/app.ts', 'export const ok = true\n', 'feat: release feature (#99)')
  commit('package.json', JSON.stringify({ version: '0.26.0' }), 'chore: bump 0.26.0')
  git('tag', 'v0.26.0')
  fs.mkdirSync(path.join(dir, 'docs/release-notes'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'CHANGELOG.md'), '## v0.26.0\n- 新功能（#99）\n## v0.25.2\n- 历史条目\n')
  const run = () => spawnSync(process.execPath, ['--import', 'tsx', path.join(path.dirname(cli), 'check-release-notes.ts')],
    { cwd: dir, encoding: 'utf8' })

  const missing = run()
  assert.equal(missing.status, 1)
  assert.match(missing.stderr, /缺少 v0\.26\.0 的真实项目样本/)

  const sampleFile = path.join(dir, 'tests/fixtures/old-user-data/projects/v0.26.0-release-project/project/.nomi/project.json')
  fs.mkdirSync(path.dirname(sampleFile), { recursive: true })
  fs.writeFileSync(sampleFile, '{"id":"p1","payload":{}}\n')
  const present = run()
  assert.equal(present.status, 0, present.stderr)
})

test('the release audit still finds a pull request that reached main before the last tag was cut', { skip: process.platform === 'win32' && '假 gh 是带解释器行的脚本' }, (t) => {
  const { dir } = fixture(t)
  const git = (day, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.org', '-c', 'commit.gpgSign=false', ...args],
    { cwd: dir, encoding: 'utf8', stdio: 'pipe', env: { ...process.env, GIT_COMMITTER_DATE: `2026-12-${day}T00:00:00Z` } }).trim()
  git(10, 'init', '-q', '-b', 'main')
  git(10, 'commit', '--allow-empty', '-m', 'cut')
  git(10, 'branch', 'release')
  git(12, 'commit', '--allow-empty', '-m', 'Early (#1)')
  const early = git(12, 'rev-parse', 'HEAD')
  git(20, 'switch', '-q', 'release')
  git(20, 'commit', '--allow-empty', '-m', 'last release')
  git(20, 'tag', 'v0.25.2')
  const pageOf = (number, day, oid, hasNextPage) => ({ data: { repository: { pullRequests: {
    pageInfo: { hasNextPage, endCursor: 'next' },
    nodes: [{ number, title: `PR ${number}`, body: '', state: 'MERGED', updatedAt: `2026-12-${day}T00:00:00Z`, headRefOid: oid,
      commits: { pageInfo: { hasNextPage: false }, nodes: [{ commit: { oid } }] }, files: { totalCount: 0, nodes: [] } }],
  } } } })
  fs.mkdirSync(path.join(dir, 'bin'))
  fs.writeFileSync(path.join(dir, 'bin/gh'), `#!${process.execPath}\nconst pages = ${JSON.stringify([pageOf(2, 15, '0'.repeat(40), true), pageOf(1, 12, early, false)])}\n` +
    "console.log(JSON.stringify(pages[process.argv.includes('cursor=next') ? 1 : 0]))\n", { mode: 0o755 })
  const before = process.env.PATH
  t.after(() => { process.env.PATH = before })
  process.env.PATH = `${path.join(dir, 'bin')}${path.delimiter}${before}`
  assert.ok(releasePullRequests(dir, 'v0.25.2', 'main').some((pr) => pr.number === 1))
})
