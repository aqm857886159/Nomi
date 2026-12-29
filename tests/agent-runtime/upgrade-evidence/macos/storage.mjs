// macOS exFAT only. Companion for macproof.py, not a standalone test.
// HTTP/workspace + migration assertions from storage.mjs (08b2511e9d79e99f6adc2239f7097724228f5e9c).
import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { cpSync, existsSync, lstatSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, relative, basename } from 'node:path'
import { pathToFileURL } from 'node:url'

const env = process.env
const current = process.cwd()
const base = dirname(env.TMPDIR)
const volume = join(base, 'mount')
assert.equal(process.platform, 'darwin')
assert.match(process.versions.node, /^24[.]/)
assert.match(basename(base), /^nomi-exfat-[a-f0-9]{24}$/)
assert.equal(env.HOME, join(base, 'home'))
assert.equal(env.TMPDIR, join(base, 'tmp'))
assert.equal(homedir(), env.HOME)
assert.equal(tmpdir(), env.TMPDIR)
for (const dir of [base, env.HOME, env.TMPDIR, volume]) {
  assert(lstatSync(dir).isDirectory() && realpathSync.native(dir) === dir)
}
const device = lstatSync(volume).dev
assert(device !== lstatSync(base).dev && String(device) === env.NOMI_CHECKED_DEVICE)
const args = { head: '3b82ace06b5dc2bb07702a5b92fe20be235dacc5', exfat: volume }
assert.equal(env.NOMI_CHECKED_HEAD, args.head)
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
emit({ kind: 'versions', current: args.head })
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

async function checkLegacyVolume(repo, volume) {
  assert.equal(repo, current)
  assert.equal(volume, args.exfat)
  assert.equal(lstatSync(volume).dev, device)
  assert.equal(relative(realpathSync.native(volume), volume), '')
  verifyNetwork()
  const { mkdirSync, writeFileSync } = await import('node:fs')
  const { createHash } = await import('node:crypto')
  const { desktopT } = await here(repo, 'electron/desktopStrings.ts')
  const { migrateLaneLegacy } = await here(repo, 'electron/agentLane/laneLegacyMigration.mts')
  const { openLaneHistory } = await here(repo, 'electron/agentLane/laneHistory.mts')
  // The prepared fixture ALREADY has a published archive. Only seed the genuine old source.
  const seed = join(repo, 'tests/fixtures/old-user-data/projects/v0.25.1-legacy-migration/prepared/project/.nomi')
  const manifestName = 'lane-legacy-migration.json'
  const original = JSON.parse(readFileSync(join(seed, manifestName), 'utf8'))
  const bytes = readFileSync(join(seed, 'agent-session.json'))
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  assert.equal(sha256, original.sources.find(s => s.id === 'agent-chat-v2').hash)
  const root = mkdtempSync(join(volume, 'Legacy-'))
  assert.equal(relative(realpathSync.native(root), root), '')
  const projectDir = join(root, 'project'), userDataDir = join(root, 'userdata')
  const nomi = join(projectDir, '.nomi'), source = join(nomi, 'agent-session.json')
  mkdirSync(projectDir)
  mkdirSync(nomi)
  mkdirSync(userDataDir)
  writeFileSync(source, bytes, { flag: 'wx' })
  const manifest = () => JSON.parse(readFileSync(join(nomi, manifestName), 'utf8'))
  const exact = path => {
    if (!path || !existsSync(path)) return false
    try { return lstatSync(path).isFile() && readFileSync(path).equals(bytes) }
    catch { return false }
  }
  let archive, partial, stage = 'migrate'
  const checkpoints = []
  const record = { kind: 'exfat-legacy-archive', head: args.head, sha256, checkpoints }
  try {
    const counts = await migrateLaneLegacy({
      projectDir, userDataDir, binding: original.binding, locale: original.locale,
      labels: locale => ({ summaryPrefix: desktopT('agent.legacySummary', {}, locale),
        unverifiedToolResult: desktopT('agent.legacyUnverifiedTool', {}, locale) }),
      checkpoint: phase => {
        stage = phase
        if (phase === 'append') return
        checkpoints.push(phase)
        if (phase === 'prepared') {
          const m = manifest()
          assert.equal(m.phase, phase)
          assert.match(m.transactionId, /^[a-f0-9-]{36}$/i)
          archive = join(nomi, 'legacy-archive', m.transactionId, 'agent-chat-v2.json')
          partial = archive + '.partial'
          assert(!existsSync(archive) && !existsSync(partial))
        } else {
          assert(exact(archive) && !existsSync(partial))
          if (phase === 'verified') assert.equal(manifest().phase, phase)
        }
        if (phase === 'cleanup') assert(!existsSync(source))
        else assert(exact(source))
      },
    })
    stage = 'completed'
    assert.deepEqual(checkpoints, ['prepared', 'archived', 'cold-verified', 'verified', 'cleanup'])
    const m = manifest()
    assert.equal(m.phase, 'completed')
    assert.deepEqual(m.binding, original.binding)
    assert.deepEqual(counts, original.counts)
    assert.deepEqual(m.counts, counts)
    assert.equal(m.sources.find(s => s.id === 'agent-chat-v2').hash, sha256)
    assert.equal(m.targets.length, 1)
    assert.equal(m.targets[0].laneName, original.targets[0].laneName)
    assert(!existsSync(join(nomi, 'lane-legacy-migration.lock')))
    assert(!existsSync(source) && exact(archive) && !existsSync(partial))
    stage = 'reopen'
    const lane = await openLaneHistory({ projectDir, laneName: m.targets[0].laneName })
    try {
      assert.deepEqual(lane.projection().parts.filter(p => p.kind !== 'host-note').map(p => p.text),
        ['Hello from v0.25.1', 'Saved before upgrade'])
    } finally { await lane.close() }
    verifyNetwork()
    emit({ ...record, ok: true, counts, archiveExact: true, sourceRemoved: true, coldHistoryMatches: true })
  } catch (error) {
    const code = /^[A-Z0-9_]+$/.test(error?.code) ? error.code : 'UNKNOWN'
    emit({ ...record, ok: false, stage, code, syscall: error?.syscall === 'link' ? 'link' : null,
      sourceExact: exact(source), archiveExact: exact(archive), partialExact: exact(partial) })
    verifyNetwork()
    assert.fail('legacy migration on exFAT failed at ' + stage + ' (' + code + ')')
  }
}

test('macOS exFAT: copy, two replies across reopens, legacy migration', async t => {
  const { buildWorld } = createRequire(join(current, 'package.json'))('./tests/world/index.ts')
  const api = await runtime(current)
  const manifest = dir => readFileSync(join(dir, '.nomi', 'project.json'))
  await t.test('exfat', async st => {
    const phase = 'exfat'
    const world = buildWorld({ rootDir: join(temp, phase), builtinSeeds: false, projects: [{ name: 'Paper boat' }] })
    st.after(() => world.cleanup())
    const real = world.projects[0].lastKnownRootPath
    assert.equal(relative(world.projectsDir, dirname(realpathSync.native(real))), '')
    const before = manifest(real)
    assert.equal(JSON.parse(before).id, world.projects[0].id)
    assert.notEqual(lstatSync(real).dev, device)
    const dir = join(volume, 'Project')
    assert(!existsSync(dir))
    cpSync(real, dir, { recursive: true, errorOnExist: true, force: false })
    assert.equal(lstatSync(dir).dev, device)
    assert.equal(realpathSync.native(dir), dir)
    assert.deepEqual(manifest(dir), before)
    try {
      const id = await send(st, api, dir, phase + '-first', seed)
      const history = await api.readFixtureNativeEntries(dir)
      assert(history.length > 1)
      await send(st, api, dir, phase + '-repeat', ['What color is it?', 'It is blue.'], id)
      const after = await api.readFixtureNativeEntries(dir)
      assert(after.length > history.length)
      assert.deepEqual(after.slice(0, history.length), history)
      assert.deepEqual(manifest(dir), before)
      emit({ kind: 'preserved', storage: phase, session: true, history: true, manifest: true })
    } finally {
      assert.deepEqual(manifest(dir), before)
      assert.deepEqual(manifest(real), before)
    }
  })
  await t.test('exfat-legacy-archive', () => checkLegacyVolume(current, volume))
  verifyNetwork()
  assert.equal(lstatSync(volume).dev, device)
  emit({ kind: 'finished', network: 'guard-only', onVolume: true })
})
