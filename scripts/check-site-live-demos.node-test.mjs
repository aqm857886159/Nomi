import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

import { cleanupTestTemp, makeTempDir } from './_test-temp.mjs'
import { checkLiveDemos, entryAssets, registeredDemoIds } from './check-site-live-demos.mjs'
import { shared } from './marketing/content.mjs'
import { renderHomepage } from './marketing/template.mjs'

const ids = new Set(['canvas-tour', 'list-view'])
const page = (refs) => `<!doctype html><main>${refs.map((ref) => `<div data-live-demo="${ref.replaceAll('&', '&amp;')}"></div>`).join('')}</main>`

function site(files) {
  const root = makeTempDir('live-demos-')
  for (const [file, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), body)
  }
  return root
}
const builtEntry = '<!doctype html><script type="module" crossorigin src="./assets/siteDemo-abc.js"></script><link rel="stylesheet" crossorigin href="./assets/siteDemo-abc.css">'

test('registry: both shipped demos are registered', () => {
  const registered = registeredDemoIds()
  assert.ok(registered.has('canvas-tour') && registered.has('list-view'), [...registered].join(','))
})

test('the rendered homepages pass the static check (zh and en, hero + section 03)', (t) => {
  const root = site({
    'marketing/index.html': renderHomepage('zh-CN', shared),
    'marketing/en/index.html': renderHomepage('en', shared),
  })
  t.after(() => cleanupTestTemp(root))
  const { count, problems } = checkLiveDemos({ root, built: false })
  assert.deepEqual(problems, [])
  assert.ok(count >= 4, `expected at least 4 live demo slots, found ${count}`)
})

test('red: a page points at a demo id nobody registered', (t) => {
  const root = site({ 'marketing/index.html': page(['/assets/demo/site-demo.html?demo=canvas-tuor&lang=zh']) })
  t.after(() => cleanupTestTemp(root))
  const { problems } = checkLiveDemos({ root, built: false, ids })
  assert.equal(problems.length, 1)
  assert.match(problems[0], /canvas-tuor/)
})

test('red: the demo was never built (the old silent-drop case: page kept, bundle missing)', (t) => {
  const root = site({ 'marketing/index.html': page(['/assets/demo/site-demo.html?demo=canvas-tour&lang=zh']) })
  t.after(() => cleanupTestTemp(root))
  const { problems } = checkLiveDemos({ root, built: true, ids })
  assert.equal(problems.length, 1)
  assert.match(problems[0], /没被打包/)
})

test('red: entry built but one of its chunks is missing', (t) => {
  const root = site({
    'marketing/index.html': page(['/assets/demo/site-demo.html?demo=list-view&lang=en']),
    'marketing/assets/demo/site-demo.html': builtEntry,
    'marketing/assets/demo/assets/siteDemo-abc.js': '',
  })
  t.after(() => cleanupTestTemp(root))
  const { problems } = checkLiveDemos({ root, built: true, ids })
  assert.deepEqual(problems.map((problem) => problem.includes('siteDemo-abc.css')), [true])
})

test('a poster alone cannot stand in for a deployed try frame or its assets', (t) => {
  const shell = '<div data-try-frame-src="/try-frame/"></div>'
  const root = site({ 'marketing/try.html': shell, 'marketing/en/try.html': shell })
  t.after(() => cleanupTestTemp(root))
  const check = (built) => checkLiveDemos({ root, built, ids }).problems
  assert.deepEqual(check(false), [])
  assert.match(check(true).join('\n'), /try-frame\/index\.html.*没被打包/)
  const dir = path.join(root, 'marketing', 'try-frame')
  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'index.html'), builtEntry)
  fs.writeFileSync(path.join(dir, 'assets', 'siteDemo-abc.css'), '')
  assert.match(check(true).join('\n'), /siteDemo-abc\.js/)
  fs.writeFileSync(path.join(dir, 'assets', 'siteDemo-abc.js'), 'export {}')
  assert.deepEqual(check(true), [])
  fs.writeFileSync(path.join(root, 'marketing', 'en', 'try.html'), '<div></div>')
  assert.match(check(true).join('\n'), /en\/try\.html/)
})

test('green: built entry with all its assets', (t) => {
  const root = site({
    'marketing/index.html': page(['/assets/demo/site-demo.html?demo=canvas-tour&lang=zh', '/assets/demo/site-demo.html?demo=list-view&lang=zh']),
    'marketing/assets/demo/site-demo.html': builtEntry,
    'marketing/assets/demo/assets/siteDemo-abc.js': '',
    'marketing/assets/demo/assets/siteDemo-abc.css': '',
  })
  t.after(() => cleanupTestTemp(root))
  assert.deepEqual(checkLiveDemos({ root, built: true, ids }), { count: 2, problems: [] })
  assert.deepEqual(entryAssets(builtEntry), ['assets/siteDemo-abc.js', 'assets/siteDemo-abc.css'])
})

test('red: desktop release-notes media leaked into marketing/assets/demo/', (t) => {
  const root = site({
    'marketing/index.html': page(['/assets/demo/site-demo.html?demo=canvas-tour&lang=zh']),
    'marketing/assets/demo/site-demo.html': builtEntry,
    'marketing/assets/demo/assets/siteDemo-abc.js': '',
    'marketing/assets/demo/assets/siteDemo-abc.css': '',
    'marketing/assets/demo/docs/release-notes/v0.25.1/hero.mp4': '',
  })
  t.after(() => cleanupTestTemp(root))
  const { problems } = checkLiveDemos({ root, built: true, ids })
  assert.equal(problems.length, 1)
  assert.match(problems[0], /docs\/release-notes/)
})

test('not red: pages without any live demo need no bundle', (t) => {
  const root = site({ 'marketing/index.html': '<!doctype html><main><img src="/a.webp"></main>' })
  t.after(() => cleanupTestTemp(root))
  assert.deepEqual(checkLiveDemos({ root, built: true, ids }), { count: 0, problems: [] })
})

test('Workers accepts 25 MiB, but rejects even an indirectly loaded asset one byte larger', (t) => {
  const wasm = 'marketing/assets/demo/assets/ort-wasm-simd-threaded.asyncify-hash.wasm'
  const root = site({
    'marketing/index.html': page(['/assets/demo/site-demo.html?demo=canvas-tour']),
    'marketing/assets/demo/site-demo.html': builtEntry,
    'marketing/assets/demo/assets/siteDemo-abc.js': '',
    'marketing/assets/demo/assets/siteDemo-abc.css': '',
    [wasm]: '',
  })
  t.after(() => cleanupTestTemp(root))
  const check = () => checkLiveDemos({ root, built: true, ids }).problems
  fs.truncateSync(path.join(root, wasm), 25 * 1024 ** 2)
  assert.deepEqual(check(), [])
  fs.truncateSync(path.join(root, wasm), 25 * 1024 ** 2 + 1)
  assert.match(check().join('\n'), /asyncify-hash\.wasm.*25 MiB/)
})
