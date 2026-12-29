// Offline, Windows, Node 24 --import tsx. Run once from the candidate root.
// Only the provider is scripted. Both hosts use their own workspace, Pi, file and request paths.
import assert from 'node:assert/strict'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { cpSync, existsSync, lstatSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const { values: args } = parseArgs({ options: {
  legacy: { type: 'string' }, current: { type: 'string' }, head: { type: 'string' }, working: { type: 'boolean' },
} })
assert.equal(process.platform, 'win32')
assert.match(process.versions.node, /^24\./)
assert.match(args.head, /^[0-9a-f]{40}$/)
const env = process.env
assert(env.TEMP && env.HOME && env.APPDATA && env.LOCALAPPDATA && env.TEMP === env.TMP && env.HOME === env.USERPROFILE)
assert.equal(relative(homedir(), env.HOME), '')
assert.equal(relative(tmpdir(), env.TEMP), '')
assert.notEqual(relative(env.HOME, env.TEMP), '')
for (const value of [env.HOME, env.TEMP, env.APPDATA, env.LOCALAPPDATA]) {
  assert(/^[a-z]:[\\/].+/i.test(value) && relative(realpathSync.native(value), value) === '', 'isolated local folders required')
}
for (const name of ['NODE_OPTIONS', 'NODE_PATH', 'ELECTRON_RUN_AS_NODE', 'ELECTRON_OVERRIDE_DIST_PATH',
  'NOMI_SPEND_OK', 'NOMI_WALK_ALLOW_ORIGINS', 'NOMI_TEST_NETWORK_REDIRECTS', 'NOMI_WALK_URL_REDIRECTS']) assert(!env[name], name)
// No inherited project/settings paths, auth, proxy, plugin or provider environment.
for (const key of Object.keys(env)) {
  if (!/^(SystemRoot|windir|SystemDrive|ComSpec|PATH|PATHEXT|TEMP|TMP|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|OS|PROCESSOR_ARCHITECTURE|NUMBER_OF_PROCESSORS)$/i.test(key)) delete env[key]
}
Object.assign(env, { TMPDIR: env.TEMP, HOMEDRIVE: env.HOME.slice(0, 2), HOMEPATH: env.HOME.slice(2),
  GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '', GIT_CONFIG_GLOBAL: 'NUL', GIT_CONFIG_NOSYSTEM: '1',
  NOMI_INTAKE_TOKEN: '', NOMI_INTAKE_ENDPOINT: '', NOMI_TEST_NETWORK_GUARD: '1', NOMI_MCP_HTTP_PORT: '0' })
const old = resolve(args.legacy), current = resolve(args.current)
assert.equal(relative(process.cwd(), current), '')
const legacyHead = 'ee69feca7ea48e292b619eb925a3aeb6141ec044'
for (const [cwd, head] of [[old, legacyHead], [current, args.head]]) {
  const git = (...command) => execFileSync('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.longpaths=true', ...command],
    { cwd, encoding: 'utf8', windowsHide: true, timeout: 20000 }).trim()
  assert.equal(git('rev-parse', 'HEAD'), head)
  const dirty = !!git('status', '--porcelain', '--untracked-files=all')
  assert.equal(dirty, cwd === current && !!args.working, 'wrong clean/working tree state')
}
const temp = mkdtempSync(join(tmpdir(), 'lane-upgrade-'))
const netLog = join(temp, 'network.jsonl')
env.NOMI_WALK_NET_LOG = netLog
// The shared guard asks require('electron').app even on Node. Pin the Node package
// to an empty sandbox so it cannot invoke its installer. No Electron process is launched.
env.ELECTRON_OVERRIDE_DIST_PATH = temp
env.ELECTRON_SKIP_BINARY_DOWNLOAD = '1'
createRequire(import.meta.url)(join(current, 'scripts/walkthrough-network-guard.cjs'))
function verifyNetwork() {
  const records = readFileSync(netLog, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.equal(records.length, 1, 'unexpected network event')
  const [record] = records
  assert.equal(record.kind, 'guard-loaded')
  assert.equal(record.pid, process.pid)
  for (const layer of ['fetch', 'http', 'https', 'socket']) assert(record.layers.includes(layer))
}
verifyNetwork()
const emit = record => console.log(JSON.stringify({ pid: process.pid, ...record }))
emit({ kind: 'versions', old: legacyHead, current: args.head, working: !!args.working })
const here = (repo, file) => import(pathToFileURL(join(repo, file)).href)
async function runtime(repo) {
  const { createLaneFixture, readFixtureNativeEntries } = await here(repo, 'tests/agent-runtime/laneFixture.mts')
  const { openLaneWorkspace } = await here(repo, 'electron/agentLane/laneWorkspace.mts')
  return { createLaneFixture, readFixtureNativeEntries, openLaneWorkspace }
}
const seed = ['What is on the table?', 'A paper boat.']
const projected = p => p.active.parts.filter(v => v.kind === 'user' || v.kind === 'assistant-text').map(v => [v.kind, v.text])
const expected = texts => texts.map((text, i) => [i % 2 ? 'assistant-text' : 'user', text])

async function send(t, api, dir, phase, pair, sessionId) {
  const fixture = await api.createLaneFixture(t, [{ type: 'text', text: pair[1] }])
  const { model, ...options } = fixture.options
  assert.match(fixture.http.baseURL, /^http:\/\/127\.0\.0\.1:\d+\/v1$/)
  assert.equal(model.baseURL, fixture.http.baseURL)
  const prior = sessionId ? seed : []
  const brief = { phase, stage: 'history', accepted: 0 }
  const fetch = (input, init) => {
    const request = new Request(input, init)
    assert.equal(request.url, fixture.http.baseURL + '/chat/completions')
    assert.equal(request.method, 'POST')
    return options.fetch(request, { redirect: 'error' })
  }
  // Same plain composer as lane-original-input.test.mts. In 0.25.1 this produces a native nomi.input.
  const input = {
    capture: () => ({ approvalPolicy: { mode: 'request' } }), activate: () => {},
    providerContent: async message => message.content, rewritePayload: payload => payload,
  }
  const open = () => api.openLaneWorkspace({ ...options, projectDir: dir, fetch, input })
  let workspace
  try {
    workspace = await open()
    const before = workspace.projection()
    assert.deepEqual(projected(before), expected(prior))
    assert.equal(before.lanes.length, 1)
    const { laneName, sessionId: id } = before.lanes[0]
    assert(id && laneName === 'main')
    if (sessionId) assert.equal(id, sessionId)
    brief.stage = 'configure-model'
    await workspace.configureModel(model)
    brief.stage = 'prompt'
    await workspace.execute({ kind: 'prompt', text: pair[0] }, {
      expectedConversation: { laneName, sessionId: id }, onAccepted: () => { brief.accepted++ },
    })
    brief.stage = 'reply'
    assert.equal(brief.accepted, 1)
    assert.equal(fixture.http.requests.length, 1)
    const [request] = fixture.http.requests
    assert.equal(request.method, 'POST')
    assert.equal(request.body.model, model.modelId)
    assert.equal(request.path, '/v1/chat/completions')
    const messages = request.body.messages.filter(m => m.role === 'user' || m.role === 'assistant')
    const sent = [...prior, pair[0]]
    assert.equal(messages.length, sent.length)
    for (const [i, text] of sent.entries()) {
      assert.equal(messages[i].role, i % 2 ? 'assistant' : 'user')
      assert(JSON.stringify(messages[i].content).includes(text), 'wrong history at loopback')
    }
    const result = expected([...prior, ...pair])
    assert.deepEqual(projected(workspace.projection()), result)
    brief.stage = 'close'
    await workspace.close()
    workspace = undefined
    brief.stage = 'reopen'
    workspace = await open()
    const reopened = workspace.projection()
    assert.deepEqual(reopened.lanes.map(l => l.sessionId), [id])
    assert.deepEqual(projected(reopened), result)
    assert.equal(fixture.http.requests.length, 1)
    brief.stage = 'persisted'
    brief.parts = result.length
    return id
  } catch (error) {
    brief.privateAccess = error?.message === 'agent_lane_conversation_private_access'
    throw error
  } finally {
    try { await workspace?.close() }
    finally { emit({ ...brief, requests: fixture.http.requests.length }); verifyNetwork() }
  }
}

test('Windows: an existing 0.25.1 conversation stays writable in its project and a normal folder copy', async t => {
  const manifest = dir => readFileSync(join(dir, '.nomi', 'project.json'))
  function example(owner, repo, name) {
    const { buildWorld } = createRequire(join(repo, 'package.json'))('./tests/world/index.ts')
    const world = buildWorld({ rootDir: join(temp, name), builtinSeeds: false, projects: [{ name: 'Paper boat' }] })
    owner.after(() => world.cleanup())
    const root = world.projects[0].lastKnownRootPath
    assert.equal(relative(world.projectsDir, dirname(realpathSync.native(root))), '')
    const first = manifest(root)
    assert.equal(JSON.parse(first).id, world.projects[0].id)
    return { world, root, first }
  }
  const { world, root: original, first: initial } = example(t, old, 'legacy')
  const legacy = await runtime(old)
  const id = await send(t, legacy, original, '0.25.1', seed)
  const history = await legacy.readFixtureNativeEntries(original)
  assert(history.some(row => row.message?.role === 'nomi.input'), 'expected genuine 0.25.1 user input')
  const copy = join(world.rootDir, 'copy')
  assert(!existsSync(copy))
  cpSync(original, copy, { recursive: true, force: false, errorOnExist: true,
    filter(file) { assert(!lstatSync(file).isSymbolicLink()); return true } })
  const api = await runtime(current)
  assert.deepEqual(await api.readFixtureNativeEntries(copy), history)
  const turns = [
    ['original', original, copy, ['Where is it?', 'On the wooden table.']],
    ['copy', copy, original, ['What color is it?', 'It is blue.']],
  ]
  for (const [phase, dir, other, pair] of turns) {
    await t.test(phase, async st => {
      const untouched = await api.readFixtureNativeEntries(other)
      assert.deepEqual(await api.readFixtureNativeEntries(dir), history)
      try {
        await send(st, api, dir, phase, pair, id)
        const appended = await api.readFixtureNativeEntries(dir)
        assert(appended.length > history.length)
        assert.deepEqual(appended.slice(0, history.length), history)
      } finally {
        assert.deepEqual(await api.readFixtureNativeEntries(other), untouched)
        assert.deepEqual(manifest(original), initial)
        assert.deepEqual(manifest(copy), initial)
      }
    })
  }
  // The caller independently observes this same PID. Never infer elevation from success or failure.
  await t.test('fresh', async st => {
    const { root, first } = example(st, current, 'fresh')
    try {
      const freshId = await send(st, api, root, 'fresh', ['What is in the sky?', 'A kite.'])
      assert.notEqual(freshId, id)
      assert((await api.readFixtureNativeEntries(root)).length > 0)
    } finally { assert.deepEqual(manifest(root), first) }
  })
})
