// Offline, Windows, Node 24 --import tsx. Run once from the candidate root.
// Only the provider is scripted. Both hosts use their own workspace, Pi, file and request paths.
import assert from 'node:assert/strict'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { cpSync, symlinkSync, existsSync, lstatSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const { values: args } = parseArgs({ options: {
  exfat: { type: 'string' }, current: { type: 'string' }, head: { type: 'string' }, working: { type: 'boolean' },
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
const current = resolve(args.current)
assert.equal(relative(process.cwd(), current), '')
for (const [cwd, head] of [[current, args.head]]) {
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
emit({ kind: 'versions', current: args.head, working: !!args.working })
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

// Insert above the outer test in storage.mjs. This shares its offline guard and tsx loader.
async function checkLegacyVolume(repo, volume) {
  assert.equal(repo, current)
  assert.match(volume, /^[D-Z]:\\nomi-exfat-[a-f0-9]{32}$/i)
  assert.notEqual(volume[0].toLowerCase(), temp[0].toLowerCase())
  assert(lstatSync(volume).isDirectory() && !lstatSync(volume).isSymbolicLink())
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
  const record = { kind: 'exfat-legacy-archive', head: args.head, working: !!args.working, sha256, checkpoints }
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

test('Windows project storage: a message, close, reopen, another reply on the same session', async t => {
  const { buildWorld } = createRequire(join(current, 'package.json'))('./tests/world/index.ts')
  const api = await runtime(current)
  const manifest = dir => readFileSync(join(dir, '.nomi', 'project.json'))
  const media = args.exfat ? ['junction', 'copy', 'exfat'] : ['junction', 'copy']
  for (const phase of media) await t.test(phase, async st => {
    const world = buildWorld({ rootDir: join(temp, phase), builtinSeeds: false, projects: [{ name: 'Paper boat' }] })
    st.after(() => world.cleanup())
    const real = world.projects[0].lastKnownRootPath
    assert.equal(relative(world.projectsDir, dirname(realpathSync.native(real))), '')
    const before = manifest(real)
    assert.equal(JSON.parse(before).id, world.projects[0].id)
    let dir
    if (phase === 'junction') {
      dir = join(temp, 'Moved-project')
      symlinkSync(real, dir, 'junction')
      assert(lstatSync(dir).isSymbolicLink())
      assert.equal(relative(realpathSync.native(dir), real), '')
      emit({ kind: 'volume', storage: phase, link: true, targetVerified: true })
    } else if (phase === 'copy') {
      dir = join(temp, 'Independent-project')
      assert(!existsSync(dir))
      cpSync(real, dir, { recursive: true, errorOnExist: true, force: false })
      assert.equal(relative(realpathSync.native(dir), dir), '')
      emit({ kind: 'volume', storage: phase, copied: true, distinctVolume: false })
    } else {
      assert(/^[D-Z]:\\nomi-exfat-[a-f0-9]{32}$/i.test(args.exfat))
      assert.notEqual(args.exfat[0].toLowerCase(), real[0].toLowerCase())
      assert.equal(relative(realpathSync.native(args.exfat), args.exfat), '')
      dir = join(args.exfat, 'Project')
      assert(!existsSync(dir))
      cpSync(real, dir, { recursive: true, errorOnExist: true, force: false })
      assert.equal(relative(realpathSync.native(dir), dir), '')
      emit({ kind: 'volume', storage: phase, copied: true, distinctVolume: true })
    }
    assert.deepEqual(manifest(dir), before)
    try {
      const id = await send(st, api, dir, phase + '-first', seed)
      const history = await api.readFixtureNativeEntries(dir)
      assert(history.length > 1)
      await send(st, api, dir, phase + '-repeat', ['What color is it?', 'It is blue.'], id)
      const after = await api.readFixtureNativeEntries(dir)
      assert(after.length > history.length)
      assert.deepEqual(after.slice(0, history.length), history)
      if (phase === 'junction') assert.deepEqual(await api.readFixtureNativeEntries(real), after)
      assert.deepEqual(manifest(dir), before)
      emit({ kind: 'preserved', storage: phase, session: true, history: true, manifest: true })
    } finally {
      assert.deepEqual(manifest(dir), before)
      assert.deepEqual(manifest(real), before)
    }
  })
  if (args.exfat) await t.test('exfat-legacy-archive', () => checkLegacyVolume(current, args.exfat))
  verifyNetwork()
})
