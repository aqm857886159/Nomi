import assert from 'node:assert/strict'
import test from 'node:test'
import { findLinkProblems, findReachProblems } from './check-site-links.mjs'
import { SITE_STEPS, runSiteChecks } from './check-site.mjs'

const files = new Set([
  'marketing/index.html',
  'marketing/en/index.html',
  'marketing/models.html',
  'marketing/models/alpha.html',
  'marketing/skills.html',
  'marketing/assets/nomi-logo.svg',
  'marketing/assets/library/card-640.webp',
])
const page = (body) => `<html><head><link rel="icon" href="/assets/nomi-logo.svg" /></head><body>${body}</body></html>`
const run = (pages) => findLinkProblems({ pages: new Map(Object.entries(pages)), fileExists: (relativePath) => files.has(relativePath) })

test('green: clean routes, the two home pages, assets and a real anchor on another page all resolve', () => {
  const problems = run({
    'marketing/index.html': page('<a href="/models">m</a><a href="/models/alpha">a</a><a href="/en/">en</a><a href="/">home</a><a href="/skills#recipes">s</a><img src="/assets/library/card-640.webp" alt="" /><a href="#local">in page</a><a href="https://example.com/x">ext</a>'),
    'marketing/skills.html': page('<h2 id="recipes">r</h2>'),
    'marketing/models.html': page(''),
    'marketing/models/alpha.html': page(''),
    'marketing/en/index.html': page(''),
  })
  assert.deepEqual(problems, [])
})

test('red: a link to a page that does not exist is reported with the files it looked for', () => {
  const problems = run({ 'marketing/index.html': page('<a href="/models/gone">x</a>') })
  assert.equal(problems.length, 1)
  assert.match(problems[0], /marketing\/index\.html: <a href="\/models\/gone"> 指向的页面或文件不存在/)
  assert.match(problems[0], /marketing\/models\/gone\.html/)
})

test('red: a missing image, poster or script file is a dead reference too', () => {
  const problems = run({ 'marketing/index.html': page('<img src="/assets/library/missing-640.webp" alt="" /><video poster="/assets/nope.jpg" src="/assets/video/none.mp4#t=1,2"></video>') })
  assert.equal(problems.length, 3)
})

test('red: a directory is not a page ( /prompts must resolve to prompts.html, not the prompts folder )', () => {
  const problems = run({ 'marketing/index.html': page('<a href="/prompts">x</a>') })
  assert.equal(problems.length, 1)
})

test('red: internal links must use the clean route', () => {
  const problems = run({ 'marketing/index.html': page('<a href="/models.html">x</a><a href="/models/">y</a>'), 'marketing/models.html': page('') })
  assert.ok(problems.some((problem) => /不带 \.html/.test(problem)), JSON.stringify(problems))
  assert.ok(problems.some((problem) => /不带结尾斜杠/.test(problem)), JSON.stringify(problems))
})

test('red: an anchor into another page needs a matching id there', () => {
  const problems = run({
    'marketing/index.html': page('<a href="/skills#character-and-scene">x</a>'),
    'marketing/skills.html': page('<h2 id="directing">d</h2>'),
  })
  assert.equal(problems.length, 1)
  assert.match(problems[0], /锚点 #character-and-scene 在 marketing\/skills\.html 里找不到对应 id/)
})

test('下载地址由 worker 现答，不在仓库里：登记过的三个放行，写错一个字照样红', () => {
  const problems = run({ 'marketing/index.html': page('<a href="/download/windows-x64">w</a><a href="/download/mac-arm64">a</a><a href="/download/mac-x64">x</a><a href="/download/mac-arm65">?</a>') })
  assert.equal(problems.length, 1)
  assert.match(problems[0], /mac-arm65/)
})

test('external links, protocol-relative links and in-page anchors are ignored', () => {
  assert.deepEqual(run({ 'marketing/index.html': page('<a href="https://x.dev/y">e</a><a href="//cdn.example/x.js">p</a><a href="#top">t</a><a href="mailto:a@b.c">m</a>') }), [])
})

test('a /clips/<id>.mp4 reference is fine only when the manifest knows the clip (the file lives in R2, not the repo)', async () => {
  const { findLinkProblems } = await import('./check-site-links.mjs')
  const pages = new Map([['marketing/models/a.html', '<video src="/clips/known-clip-1.mp4" poster="/clips/known-clip-1.webp"></video><video src="/clips/ghost-clip-9.mp4"></video>']])
  const problems = findLinkProblems({ pages, fileExists: () => false, clipIds: new Set(['known-clip-1']) })
  assert.equal(problems.length, 1)
  assert.match(problems[0], /ghost-clip-9/)
})

test('red: relative links and resource paths are resolved against the current page route and broken ones fail', () => {
  const problems = run({
    'marketing/skills/demo.html': page('<a href="references/guide.md">bad</a><img src="../assets/missing.png" alt="" />'),
  })
  assert.equal(problems.length, 2)
  assert.match(problems[0], /按本页解析为 \/skills\/references\/guide\.md/)
  assert.match(problems[1], /按本页解析为 \/assets\/missing\.png/)
})

test('green: valid relative links resolving to existing sub-pages or assets pass', () => {
  const localFiles = new Set([
    ...files,
    'marketing/skills/demo.html',
    'marketing/skills/demo/files/guide.html',
  ])
  const problems = findLinkProblems({
    pages: new Map([
      ['marketing/skills/demo.html', page('<a href="demo/files/guide">ok</a>')],
      ['marketing/skills/demo/files/guide.html', page('<a href="../../demo">back</a><img src="../../../assets/library/card-640.webp" alt="" />')],
    ]),
    fileExists: (relativePath) => localFiles.has(relativePath),
  })
  assert.deepEqual(problems, [])
})

test('check:site：页面没生成出来就当场停，只报那一步；别的红照旧一次报全', () => {
  const step = (label, code, generates = false) => ({ label, command: process.execPath, args: ['-e', `process.exit(${code})`], generates })
  assert.deepEqual(runSiteChecks([step('生成', 1, true), step('链接', 1)]), { failed: ['生成'], stoppedAt: '生成' })
  assert.deepEqual(runSiteChecks([step('生成', 0, true), step('链接', 1), step('价格', 1)]), { failed: ['链接', '价格'], stoppedAt: null })
  const labels = SITE_STEPS.map(({ label }) => label)
  const lastBuild = SITE_STEPS.findLastIndex(({ generates }) => generates)
  assert.ok(lastBuild >= 0 && lastBuild < labels.findIndex((label) => label.startsWith('check-site-')), '生成页面要排在每一项页面检查之前')
})

test('整包下载链接只认清单 downloads 里登记过的名字', () => {
  const pages = new Map([['marketing/a.html', '<a href="/clips/registered.zip">下</a><a href="/clips/other.zip">下</a>']])
  const problems = findLinkProblems({ pages, fileExists: () => false, zipPaths: new Set(['/clips/registered.zip']) })
  assert.equal(problems.length, 1)
  assert.match(problems[0], /other\.zip/)
})

// 走得到：页面都在、链接都通，也可能一整类页面没有门。
const reach = (pages, redirects) => findReachProblems({
  pages: new Map(Object.entries(pages)),
  routes: ['/', '/watch/a'],
  redirects,
})
const chrome = '<header><a href="/models">m</a></header><main><a href="/watch/a">正文里的一行字</a></main>'

test('red: a category linked only from body text has no door, and its parent address does not open', () => {
  const problems = reach({ 'marketing/index.html': page(chrome), 'marketing/watch/a.html': page('') })
  assert.equal(problems.length, 2)
  assert.match(problems[0], /\/watch 这一类页面/)
  assert.match(problems[1], /\/watch 是别的页面的上一级地址，打不开/)
})

test('red: a sitemap page nothing links to cannot be reached from the home page', () => {
  const problems = reach({ 'marketing/index.html': page('<footer class="footer"><a href="/watch">看片</a></footer>'), 'marketing/watch.html': page(''), 'marketing/watch/a.html': page('') })
  assert.deepEqual(problems, ['/watch/a 从首页顺着站内链接走不到'])
})
