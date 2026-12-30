import { makeTempDir } from '../../scripts/_test-temp.mjs'
import { require as tsxRequire } from 'tsx/cjs/api'
// Release smoke: launch the packaged MCP server from an isolated cwd so repository files cannot
// mask a missing package asset. It creates one isolated draft per signed client, but never calls a provider.
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'
import { launchNomiApp, syntheticCredentialBackendArgs } from './_launchApp.mjs'
// Expected names come from source; the real packaged server reads its own asar.
const { MCP_TOOL_NAMES } = tsxRequire('../../electron/capabilityCore/mcpProtocol.ts', import.meta.url)
const { MCP_HTTP_DEFAULT_PORT, resolveMcpHttpPort } = tsxRequire('../../electron/capabilityCore/mcpHttpEndpoint.ts', import.meta.url)

const require = createRequire(import.meta.url)
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

const bundlePath = path.resolve(process.argv[2] || '')
const executablePath = process.platform === 'darwin'
  ? path.join(bundlePath, 'Contents', 'MacOS', 'Nomi')
  : bundlePath
const launcherPath = process.platform === 'darwin'
  ? path.join(bundlePath, 'Contents', 'Frameworks', 'Nomi Helper.app', 'Contents', 'MacOS', 'Nomi Helper')
  : executablePath
const launcherScript = process.platform === 'darwin'
  ? path.join(bundlePath, 'Contents', 'Resources', 'app.asar', 'dist-electron', 'capabilityCore', 'mcpNodeLauncher.js')
  : path.join(path.dirname(bundlePath), 'resources', 'app.asar', 'dist-electron', 'capabilityCore', 'mcpNodeLauncher.js')
const tempRoot = makeTempDir('nomi-packaged-mcp-smoke-')
const capabilityDir = path.join(tempRoot, 'capability')
const token = crypto.randomBytes(24).toString('hex')
fs.mkdirSync(capabilityDir, { recursive: true })
fs.writeFileSync(path.join(capabilityDir, 'token'), token, { mode: 0o600 })
const clients = ['claude', 'codex', 'cursor', 'workbuddy']

if (!fs.existsSync(executablePath) || !fs.existsSync(launcherPath)) {
  throw new Error(`Packaged Nomi executable/helper not found: ${executablePath} / ${launcherPath}`)
}

function assert(condition, message) {
  if (!condition) throw new Error(`PACKAGED MCP SMOKE FAIL: ${message}`)
}

function proofFor(client, secret = token) {
  return crypto
    .createHmac('sha256', secret)
    .update(`nomi-mcp-client:v1:${client}`)
    .digest('base64url')
}

async function isPortFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer()
    probe.once('error', () => resolve(false))
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)))
  })
}

async function waitForEndpoint(dir, timeoutMs = 10_000) {
  const endpointFile = path.join(dir, 'mcp-http.json')
  for (let waited = 0; waited < timeoutMs; waited += 100) {
    try {
      const parsed = JSON.parse(fs.readFileSync(endpointFile, 'utf8'))
      if (Number.isInteger(parsed?.port) && parsed.port > 0 && typeof parsed?.url === 'string' && parsed.url) {
        return { port: parsed.port, url: parsed.url }
      }
    } catch { /* wait for endpoint file */ }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  return null
}

async function terminateProcess(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  try { child.kill('SIGTERM') } catch { /* best effort */ }
  await Promise.race([
    new Promise((resolve) => child.once('exit', resolve)),
    new Promise((resolve) => setTimeout(resolve, 3_000)),
  ])
  if (child.exitCode === null && child.signalCode === null) {
    try { child.kill('SIGKILL') } catch { /* best effort */ }
    await new Promise((resolve) => child.once('exit', resolve))
  }
}

async function smokeClient(client, { signed = true, endpoint = null } = {}) {
  const clientIdentity = signed
    ? {
        NOMI_MCP_CLIENT: client,
        NOMI_MCP_CLIENT_PROOF: proofFor(client),
      }
    : {
        // A generic host may connect and inspect the public catalog, but it must
        // remain external until Nomi installs a signed client capability.
        NOMI_MCP_CLIENT: '',
        NOMI_MCP_CLIENT_PROOF: '',
      }
  const child = spawn(launcherPath, [launcherScript], {
    cwd: tempRoot,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      NOMI_MCP_STDIO: '1',
      NOMI_MCP_APP_COMMAND: executablePath,
      NOMI_MCP_APP_ARGS: '[]',
      NOMI_SETTINGS_DIR: tempRoot,
      NOMI_ELECTRON_USER_DATA_DIR: tempRoot,
      NOMI_CAPABILITY_DIR: capabilityDir,
      NOMI_PROJECTS_DIR: path.join(tempRoot, 'projects'),
      ...(endpoint ? { NOMI_MCP_HTTP_PORT: String(endpoint.port), NOMI_MCP_HTTP_URL: String(endpoint.url) } : {}),
      ...clientIdentity,
    },
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  const pending = new Map()
  let sequence = 0
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    let message
    try {
      message = JSON.parse(line)
    } catch {
      return
    }
    const entry = pending.get(message.id)
    if (!entry) return
    clearTimeout(entry.timer)
    pending.delete(message.id)
    entry.resolve(message)
  })

  const failPending = (error) => {
    for (const [id, entry] of pending) {
      clearTimeout(entry.timer)
      pending.delete(id)
      entry.reject(error)
    }
  }
  child.on('error', failPending)
  child.on('exit', (code, signal) => {
    if (pending.size) failPending(new Error(`Packaged MCP exited: code=${code} signal=${signal}`))
  })

  const rpc = (method, params = {}, timeoutMs = 15_000) => new Promise((resolve, reject) => {
    const id = ++sequence
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error(`Packaged MCP timeout: ${client} ${method}`))
    }, timeoutMs)
    pending.set(id, { resolve, reject, timer })
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
  })

  const terminateChild = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return
    child.kill('SIGTERM')
    await Promise.race([
      new Promise((resolve) => child.once('exit', resolve)),
      new Promise((resolve) => setTimeout(resolve, 2_000)),
    ])
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL')
      await new Promise((resolve) => child.once('exit', resolve))
    }
  }

  try {
    const initialized = await rpc('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'nomi-packaged-smoke', version: '1.0' },
    }, 60_000)
    if (!signed) {
      assert(initialized.error?.code === -32001 && initialized.error?.data?.code === 'mcp_connection_unauthenticated', `${client} initialize rejects unverified identity`)
      for (const method of ['tools/list', 'resources/list', 'prompts/list', 'resources/read', 'prompts/get']) {
        const denied = await rpc(method)
        assert(denied.error?.code === -32001 && denied.error?.data?.code === 'mcp_connection_unauthenticated', `${client} ${method} rejects before discovery or execution`)
      }
      // Same write requests as the signed path must reject with the typed code.
      const begin = await rpc('tools/call', {
        name: 'nomi_model_setup',
        arguments: {
          action: 'connect_provider',
          name: 'Unsigned generic host',
          suggestedBaseUrl: 'https://example.invalid/v1',
        },
      })
      assert(begin.error?.code === -32001 && begin.error?.data?.code === 'mcp_connection_unauthenticated', `${client} unsigned integration.begin is rejected`)
      const openCredentials = await rpc('tools/call', {
        name: 'nomi_model_setup',
        arguments: { action: 'cancel', setupId: 'unsigned-session' },
      })
      assert(openCredentials.error?.code === -32001 && openCredentials.error?.data?.code === 'mcp_connection_unauthenticated', `${client} unsigned credential handoff is rejected`)
      const start = await rpc('tools/call', {
        name: 'nomi_remove_provider',
        arguments: { target: 'connection', vendorKey: 'unsigned-vendor', ifUnchanged: 'models-000000000000' },
      })
      assert(start.error?.code === -32001 && start.error?.data?.code === 'mcp_connection_unauthenticated', `${client} unsigned provider removal is rejected`)
      return { tools: 0, resources: 0, body: 0, origin: 'external' }
    }
    assert(initialized.result?.serverInfo?.name === 'nomi-capability-core', `${client} initialize handshake`)

    const tools = (await rpc('tools/list')).result?.tools || []
    assert(new Set(tools.map((tool) => tool.name)).size === tools.length, `${client} tools/list contains duplicate names`)
    // 断言的是不变量「打包后暴露的 === 本次构建声明的」，不是手抄的数量或名单。
    // 手抄版已经栽过（见 docs/fixes/2026-09-02-stale-hand-copied-surface-baseline.root-cause.json）：
    // 原文是 `tools.length >= 22` 加 16 个工具名，08-23 按「目录只会变多」当下限写；09-02 的 #359 有意
    // 把工具面收束到 19 个并换掉全套命名，两处硬编码同时落后。而守它们的 Mac Package job 只在打包路径
    // 变动时触发，改 MCP 源码根本跑不到这里，落后遂潜伏到一个无关 PR 才炸。
    // derive 之后：收束/扩张自动跟随，只有真失效（打包丢了工具、或意外多暴露一个）才红——比原来更强。
    const actualToolNames = tools.map((tool) => tool.name).sort()
    const declaredToolNames = [...MCP_TOOL_NAMES].sort()
    assert(
      actualToolNames.length === declaredToolNames.length
        && actualToolNames.every((name, index) => name === declaredToolNames[index]),
      `${client} tools/list 与构建声明的 MCP_TOOL_NAMES 不一致：`
        + `多出 [${actualToolNames.filter((name) => !declaredToolNames.includes(name)).join(', ')}]，`
        + `缺少 [${declaredToolNames.filter((name) => !actualToolNames.includes(name)).join(', ')}]`,
    )

    const resourcesReply = await rpc('resources/list')
    assert(Array.isArray(resourcesReply.result?.resources), `${client} resources/list succeeds`)
    const resources = resourcesReply.result.resources
    const director = resources.find(resource => resource.uri.startsWith('nomi-skill://director-cinematography/'))
    assert(director, `${client} director cinematography resource is missing`)
    const body = (await rpc('resources/read', { uri: director.uri })).result?.contents?.[0]?.text || ''
    assert(body.includes('镜头语言') && body.length > 1_000, `${client} director cinematography body is incomplete`)

    // J0 positive path: a Nomi-signed host can create a durable integration
    // draft from an empty directory without exposing a credential or sending a
    // provider request. The companion unsigned branch above proves that the
    // exact same write boundary remains closed to an unsigned generic host.
    const integrationBegin = await rpc('tools/call', {
      name: 'nomi_model_setup',
      arguments: {
        action: 'connect_provider',
        name: `Packaged MCP integration draft - ${client}`,
        suggestedBaseUrl: 'https://example.invalid/v1',
      },
    })
    assert(integrationBegin.result?.isError !== true, `${client} signed connect_provider succeeds without a credential: ${JSON.stringify(integrationBegin.result?.content?.[0]?.text || '').slice(0, 300)}`)
    const integration = JSON.parse(integrationBegin.result?.content?.[0]?.text || '{}')
    // 新面把会话包在信封里（§4.3）：setupId 在顶层，会话投影在 state。
    assert(integration.ok === true && typeof integration.setupId === 'string', `${client} connect_provider returns a setup handle`)
    assert(integration.state?.ownerClientId === client, `${client} integration draft is owned by its signed identity`)
    // 只要还有 model_produces_output，模型就不能说「接好了」——信封结构替代大写祈使句。
    assert((integration.unverified || []).some((entry) => entry.claim === 'model_produces_output'), `${client} envelope keeps model_produces_output unverified`)
    assert(integration.state?.stage === 'needs_credential' && integration.state?.credentialStatus === 'missing', `${client} integration draft remains unverified until secure credential handoff`)
    assert(!JSON.stringify(integration).match(/authorization|api.?key|credentialRef/i), `${client} integration draft exposes no credential-shaped value`)

    const created = await rpc('tools/call', {
      name: 'nomi_project_create',
      arguments: { name: `Packaged MCP origin smoke - ${client}` },
    })
    const project = JSON.parse(created.result?.content?.[0]?.text || '{}')
    assert(project.id, `${client} isolated project creation`)
    const opened = await rpc('tools/call', {
      name: 'nomi_session_open', arguments: { projectSelectionHandle: project.projectSelectionHandle },
    })
    const { leaseHandle } = JSON.parse(opened.result?.content?.[0]?.text || '{}')
    assert(leaseHandle, `${client} isolated project lease`)
    const started = await rpc('tools/call', {
      name: 'nomi_run_start',
      arguments: {
        projectId: project.id, leaseHandle,
        playbook: 'brand.promo',
        brief: { goal: `Verify the packaged ${client} origin without provider calls` },
      },
    })
    const run = started.result?.structuredContent?.nomiRunData
    assert(run?.origin?.host === client, `${client} expected signed origin, got ${run?.origin?.host || 'missing'}`)
    return { tools: tools.length, resources: resources.length, body: body.length, origin: run.origin.host }
  } finally {
    failPending(new Error(`Packaged MCP ${client} smoke finished`))
    await terminateChild()
  }
}

let exitCode = 0
let gui = null
try {
  gui = await launchNomiApp({
    name: 'packaged-mcp-smoke',
    executablePath,
    userDataDir: tempRoot,
    settingsDir: tempRoot,
    projectsDir: path.join(tempRoot, 'projects'),
    env: { NOMI_CAPABILITY_DIR: capabilityDir },
  })
  const guiCapabilityDir = await gui.app.evaluate(() => process.env.NOMI_CAPABILITY_DIR)
  console.log(`PACKAGED MCP capabilityDir: GUI=${guiCapabilityDir}; helper=${capabilityDir}`)
  assert(guiCapabilityDir === capabilityDir && gui.capabilityDir === capabilityDir, 'GUI and helper capability directories agree')
  const endpoint = await waitForEndpoint(capabilityDir, 10_000)
  assert(Boolean(endpoint), 'Packaged Nomi MCP HTTP endpoint is live')
  if (process.platform === 'win32') {
    // 只替代剪映编译器。用包内主进程走真实目录发布，防止仓库依赖或旧版 rename 冒充包内原生加载。
    const loaded = await gui.app.evaluate(async ({ app }, draftsDir) => {
      const p = process.getBuiltinModule('node:path')
      const io = process.getBuiltinModule('node:fs').promises
      const root = app.getAppPath()
      if (!app.isPackaged || process.arch !== 'x64' || p.basename(root) !== 'app.asar') return false
      const fromApp = process.getBuiltinModule('node:module').createRequire(p.join(root, 'package.json'))
      const inBundle = file => file.startsWith(root + p.sep) || file.startsWith(root + '.unpacked' + p.sep)
      if (!inBundle(fromApp.resolve('koffi'))) return false
      const { publishDraft } = fromApp('./dist-electron/export/jianying/jianyingDraft.js')
      await io.mkdir(draftsDir)
      const name = '可删 打包检查'
      const result = await publishDraft({
        staging: p.join(draftsDir, 'stage'), draftsDir, name, spec: { tracks: [] }, signal: new AbortController().signal,
        compile: async ({ outDir }) => {
          await io.mkdir(outDir)
          for (const file of ['draft_info.json', 'draft_content.json']) {
            await io.writeFile(p.join(outDir, file), '{"tracks":[]}', { flag: 'wx' })
          }
        },
      })
      const native = Object.keys(fromApp.cache).filter(file => p.basename(file) === 'koffi.node')
      return native.length === 1 && inBundle(native[0]) && result === p.join(draftsDir, name)
        && (await io.readFile(p.join(result, 'draft_content.json'), 'utf8')) === '{"tracks":[]}'
    }, path.join(tempRoot, 'packaged-jianying'))
    assert(loaded, 'Windows x64 Jianying draft published with the packaged native module')
    console.log('PACKAGED WINDOWS DRAFT PASS: native module loaded from the package, synthetic draft published')
  }
  const evidence = []
  for (const client of clients) evidence.push(await smokeClient(client, { endpoint }))
  evidence.push(await smokeClient('generic', { signed: false, endpoint }))
  const first = evidence[0]
  console.log(`PACKAGED MCP SMOKE PASS: ${first.tools} tools, ${first.resources} resources, director body ${first.body} chars, origins ${evidence.map((item) => item.origin).join('/')}; unsigned generic writes rejected`)

  // Upgraded-user smoke: real v0.25.1 entry shape (no NOMI_MCP_HTTP_PORT / NOMI_MCP_HTTP_URL /
  // NOMI_CAPABILITY_DIR / NOMI_E2E) connects over default port 47173. Never weakens mcpHttpEndpoint.ts.
  await gui.close().catch(() => undefined)
  gui = null
  if (!(await isPortFree(MCP_HTTP_DEFAULT_PORT))) {
    console.log(`PACKAGED MCP UPGRADE SMOKE SKIP: default port ${MCP_HTTP_DEFAULT_PORT} is already in use`)
  } else {
    const upgradeHome = path.join(tempRoot, 'upgrade-home')
    const upgradeSettings = path.join(upgradeHome, 'settings')
    const upgradeProjects = path.join(upgradeHome, 'projects')
    const upgradeUserData = path.join(upgradeHome, 'user-data')
    const upgradeCapDir = path.join(upgradeHome, '.nomi', 'capability-core')
    for (const dir of [upgradeSettings, upgradeProjects, upgradeUserData, upgradeCapDir]) fs.mkdirSync(dir, { recursive: true })
    const upgradeEnv = { ...process.env }
    for (const key of ['NOMI_E2E', 'NOMI_E2E_ALLOW_MULTI_INSTANCE', 'NOMI_E2E_PRODUCTION_FIXTURE', 'NOMI_CAPABILITY_DIR', 'NOMI_MCP_HTTP_PORT', 'NOMI_MCP_HTTP_URL', 'ELECTRON_RUN_AS_NODE']) {
      delete upgradeEnv[key]
    }
    upgradeEnv.HOME = upgradeHome
    upgradeEnv.USERPROFILE = upgradeHome
    upgradeEnv.NOMI_SETTINGS_DIR = upgradeSettings
    upgradeEnv.NOMI_PROJECTS_DIR = upgradeProjects
    upgradeEnv.NOMI_ELECTRON_USER_DATA_DIR = upgradeUserData
    upgradeEnv.NOMI_LAUNCH_BACKGROUND = '1'
    assert(resolveMcpHttpPort(upgradeEnv) === MCP_HTTP_DEFAULT_PORT, `upgrade-shape env must resolve to default port ${MCP_HTTP_DEFAULT_PORT}`)
    let upgradeGui = null
    let upgradeLauncher = null
    try {
      upgradeGui = spawn(executablePath, [`--user-data-dir=${upgradeUserData}`, ...syntheticCredentialBackendArgs()], {
        cwd: upgradeHome,
        env: upgradeEnv,
        stdio: 'ignore',
      })
      const upgradeEndpoint = await waitForEndpoint(upgradeCapDir, 20_000)
      assert(upgradeEndpoint?.port === MCP_HTTP_DEFAULT_PORT && upgradeEndpoint?.url === `http://127.0.0.1:${MCP_HTTP_DEFAULT_PORT}/mcp`,
        `upgrade-shape GUI must listen on default port ${MCP_HTTP_DEFAULT_PORT}, got ${JSON.stringify(upgradeEndpoint)}`)
      const upgradeToken = fs.readFileSync(path.join(upgradeCapDir, 'token'), 'utf8').trim()
      const launcherEnv = { ...upgradeEnv }
      delete launcherEnv.NOMI_LAUNCH_BACKGROUND
      launcherEnv.ELECTRON_RUN_AS_NODE = '1'
      launcherEnv.NOMI_MCP_STDIO = '1'
      launcherEnv.NOMI_MCP_APP_COMMAND = executablePath
      launcherEnv.NOMI_MCP_APP_ARGS = '[]'
      launcherEnv.NOMI_MCP_CLIENT = 'claude'
      launcherEnv.NOMI_MCP_CLIENT_PROOF = proofFor('claude', upgradeToken)
      assert(resolveMcpHttpPort(launcherEnv) === MCP_HTTP_DEFAULT_PORT, `v0.25.1 launcher env must resolve to default port ${MCP_HTTP_DEFAULT_PORT}`)
      upgradeLauncher = spawn(launcherPath, [launcherScript], { cwd: upgradeHome, env: launcherEnv, stdio: ['pipe', 'pipe', 'inherit'] })
      const initReply = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Packaged MCP upgrade initialize timeout')), 20_000)
        readline.createInterface({ input: upgradeLauncher.stdout }).on('line', (line) => {
          try {
            const msg = JSON.parse(line)
            if (msg.id === 1) { clearTimeout(timer); resolve(msg) }
          } catch { /* ignore non-JSON */ }
        })
        upgradeLauncher.once('error', (err) => { clearTimeout(timer); reject(err) })
        upgradeLauncher.once('exit', (code, signal) => { clearTimeout(timer); reject(new Error(`upgrade launcher exited: code=${code} signal=${signal}`)) })
        upgradeLauncher.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'nomi-upgrade-smoke', version: '1.0' } } })}\n`)
      })
      assert(initReply?.result?.serverInfo?.name === 'nomi-capability-core', 'v0.25.1 upgraded entry initialize handshake')
      console.log(`PACKAGED MCP UPGRADE SMOKE PASS: v0.25.1 entry (no port/url env) connected on default port ${MCP_HTTP_DEFAULT_PORT}`)
    } finally {
      await terminateProcess(upgradeLauncher)
      await terminateProcess(upgradeGui)
    }
  }
} catch (error) {
  exitCode = 1
  console.error(error instanceof Error ? error.message : String(error))
} finally {
  await gui?.close().catch(() => undefined)
  fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
}

process.exitCode = exitCode
