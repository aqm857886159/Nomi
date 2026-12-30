import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath, URL } from 'node:url'
import { build } from 'vite'
import { DEMO_ASSET_FILES, DEMO_ASSET_KIND } from '../../electron/shared/onboardingDemoAssets.ts'
import { createTour } from './tour.ts'
import { require as tsxRequire } from 'tsx/cjs/api'
import { assertBrowserChunk, forbiddenModule } from '../../scripts/marketing/web-demo-bundle-policy.ts'

const { canMount, connectControls, isolateFrame } = tsxRequire('./boundary.ts', import.meta.url)
const source = name => readFileSync(new URL(name, import.meta.url), 'utf8')

test('the browser bundle embeds all three onboarding shots without desktop or network access', async () => {
  const { output } = await build({
    configFile: false, logLevel: 'silent',
    build: {
      write: false, assetsInlineLimit: 0,
      rollupOptions: {
        input: fileURLToPath(new URL('./media.ts', import.meta.url)),
        preserveEntrySignatures: 'strict',
        external: ['../lib/removeBackground'], // The encoder also imports an unrelated worker.
      },
    },
  })
  const code = output.filter(item => item.type === 'chunk').map(item => item.code).join('\n')
  for (const id of ['shot-1', 'shot-2', 'shot-3']) {
    const file = new URL(`../../resources/${DEMO_ASSET_KIND}/${DEMO_ASSET_FILES[id]}`, import.meta.url)
    const bytes = readFileSync(file)
    assert.ok(bytes.length && code.includes('data:image/jpeg;base64,' + bytes.toString('base64')), id)
  }
})

test('read-only frame blocks export shortcuts, live requests and deferred export without leaving a queued job', t => {
  const preview = tsxRequire('../workbench/preview/previewExportRequest.ts', import.meta.url)
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const host = new globalThis.EventTarget()
  Object.defineProperty(globalThis, 'window', { value: host, configurable: true })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'window', original)
    else delete globalThis.window
  })

  const calls = []
  preview.requestExportWhenPreviewOpens(['9:16'])
  const stop = preview.onPreviewExportRequested({ onBlocked: () => calls.push('blocked') })
  preview.requestExportWhenPreviewOpens(['16:9'])
  const release = preview.onPreviewExportRequested(aspects => calls.push(aspects))
  host.addEventListener(preview.PREVIEW_EXPORT_CARD_EVENT, () => calls.push('card'))
  preview.openPreviewExportCard()
  preview.requestPreviewExport(['9:16'])
  assert.deepEqual(calls, ['blocked', 'blocked', 'blocked', 'blocked'])

  stop()
  preview.openPreviewExportCard()
  preview.requestPreviewExport(['16:9'])
  release()
  assert.deepEqual(calls.slice(4), ['card', ['16:9']])
})

function frame() {
  const calls = []
  const host = {
    location: new URL('https://demo.invalid/try/'),
    navigator: { sendBeacon: () => calls.push('beacon') },
    Request: globalThis.Request,
    fetch: (request, init) => calls.push([request.url, init]),
    XMLHttpRequest: class { open(method, url) { calls.push([method, url]) } },
    WebSocket: class { constructor() { calls.push('socket') } },
  }
  isolateFrame(host)
  return { host, calls }
}

test('frame reads only its own origin and never forwards writes, beacons or sockets', async () => {
  const { host, calls } = frame()
  for (const url of ['https://elsewhere.invalid/run', 'https://demo.invalid:8443/run', 'http://demo.invalid/',
    'https://demo.invalid@elsewhere.invalid/', 'blob:https://elsewhere.invalid/asset']) {
    await assert.rejects(host.fetch(url))
    assert.throws(() => new host.XMLHttpRequest().open('GET', url))
  }
  assert.throws(() => new host.XMLHttpRequest().open('GET', '//elsewhere.invalid'))
  await assert.rejects(host.fetch(new globalThis.Request(host.location, { method: 'POST' })))
  assert.throws(() => new host.XMLHttpRequest().open('POST', '/run'))
  assert.throws(() => new host.WebSocket('wss://elsewhere.invalid'))
  assert.equal(host.navigator.sendBeacon('/write'), false)
  assert.equal(host.open('https://elsewhere.invalid'), null)
  assert.deepEqual(calls, [])
  await host.fetch(host.location)
  new host.XMLHttpRequest().open('GET', './image.webp')
  assert.deepEqual(calls, [
    [host.location.href, { redirect: 'error', credentials: 'omit' }],
    ['GET', 'https://demo.invalid/try/image.webp'],
  ])
})

test('fresh frame has no prior edits or host bridge', () => {
  assert.throws(() => isolateFrame({ nomiDesktop: {} }))
  const { host } = frame()
  host.localStorage.setItem('script', 'draft')
  assert.equal(host.localStorage.getItem('script'), 'draft')
  assert.equal(host.sessionStorage.getItem('script'), null)
  assert.equal(frame().host.localStorage.getItem('script'), null)
})

test('site demo and try frames keep independent, string-valued storage', () => {
  const site = {}
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  try {
    globalThis.window = site
    tsxRequire('../siteDemo/kit/memoryStorage.ts', import.meta.url)
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else delete globalThis.window
  }
  const { host } = frame()
  for (const storage of [site.localStorage, site.sessionStorage, host.localStorage, host.sessionStorage]) {
    assert.equal(storage.length, 0)
    storage.setItem(1, 42)
    assert.equal(storage.getItem('1'), '42')
    assert.equal(storage.key(0), '1')
  }
  site.localStorage.removeItem(1)
  assert.equal(site.localStorage.length, 0)
  assert.equal(site.sessionStorage.getItem('1'), '42')
  assert.equal(host.localStorage.getItem('1'), '42')
})

test('width and isolation checks precede the only workbench import', () => {
  assert.equal(canMount(1279, false), false)
  assert.equal(canMount(1440, true), false)
  assert.equal(canMount(1280, false), true)
  const entry = source('entry.ts')
  assert.match(entry, /if \(!canMount[\s\S]*isolateFrame\(window\)[\s\S]*await import\('\.\/mount'\)/)
  assert.deepEqual([...entry.matchAll(/^import (?!type ).*from '([^']+)'/gm)].map(match => match[1]), ['./boundary'])
  assert.match(entry, /connectControls\(window, tour\)/)
  assert.match(source('index.html'), /connect-src 'self' blob:;/)
  assert.match(source('Workbench.tsx'), /<WorkbenchShell/)
})

test('only the same-origin parent can advance the guide or open the step-four gate', () => {
  const parent = {}
  const origin = 'https://demo.invalid'
  const events = []
  let receive
  connectControls({
    parent, location: { origin }, addEventListener: (_, listener) => { receive = listener },
  }, createTour(step => events.push(step.id), action => events.push(action)))
  const go = { origin, source: parent, data: { type: 'nomi-try', command: 'go', step: 'price' } }
  receive({ ...go, source: {} })
  receive({ ...go, origin: 'https://elsewhere.invalid' })
  receive({ ...go, data: { ...go.data, type: 'other' } })
  receive({ ...go, data: { ...go.data, command: 'runTask' } })
  assert.deepEqual(events, [])
  receive(go)
  receive({ ...go, data: { ...go.data, command: 'send' } })
  receive({ ...go, data: { ...go.data, command: 'next' } })
  assert.deepEqual(events, ['price', 'generate', 'agent'])
})

test('no direct desktop, provider, Node, settings host or 3D runtime imports in browser modules', () => {
  const names = readdirSync(new URL('.', import.meta.url)).filter(name => /\.(tsx?|mjs)$/.test(name) && !name.endsWith('node-test.mjs'))
  for (const name of names) {
    const code = source(name)
    assert.doesNotMatch(code, /\b(?:ipcRenderer|ipcMain|contextBridge|SettingsModal|NomiStudioApp|spendConfirmGrant)\b/, name)
    assert.doesNotMatch(code, /(?:from\s*|import\s*\(?\s*|require\s*\(\s*)['"](?:[^'"]*\/electron\/|electron|node:|three|@react-three|@sparkjsdev|[^'"]*\/prices\.mjs)/, name)
    if (name !== 'boundary.ts') assert.doesNotMatch(code, /\b(?:fetch|XMLHttpRequest|WebSocket|sendBeacon|indexedDB|localStorage|sessionStorage)\b/, name)
  }
  const config = source('../../vite.webdemo.config.ts')
  assert.match(config, /assertBrowserChunk\(\[\.\.\.chunk.moduleIds/)
  assert.match(config, /worker: .*browserOnly\(\)/)
  assert.doesNotMatch(config, /outDir:.*marketing/)
})

test('build policy rejects runtime IPC even in nested chunks, allows shared renderer data', () => {
  for (const id of ['electron', 'electron/renderer', 'node:fs', '/electron/preload.ts', '/electron/ipc/tasks.ts',
    'C:\\app\\node_modules\\electron\\index.js', '__vite-browser-external:fs']) {
    assert.equal(forbiddenModule(id), true, id)
    assert.throws(() => assertBrowserChunk([id], ''))
  }
  assert.throws(() => assertBrowserChunk(['lazy.js'], 'ipcRenderer.invoke()'))
  assert.doesNotThrow(() => assertBrowserChunk(['/electron/shared/storyboard/storyboardPlan.ts'], ''))
})
