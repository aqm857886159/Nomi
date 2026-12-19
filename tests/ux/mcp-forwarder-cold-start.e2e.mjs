import { makeTempDir } from '../../scripts/_test-temp.mjs'
// MCP 转发口冷启 · 真 Electron 端到端（设计卡 docs/plan/2026-12-17-mcp-session-home.md ★9 判据 1、2、5 的真 Nomi 那一层）。
//
// 创作者在外部 AI（Claude Desktop 等）里第一次叫 Nomi 干活、而 Nomi 正关着：
//   ① 被动帧（initialize / tools/list / resources/list / resources/templates/list / prompts/list / ping / 静态 ui:// 读）
//      由转发口本地答，真 Electron 拉起 0 次；
//   ② 第一个真调用（读项目列表）才把真 Nomi 后台冷启一次，调用成功、结果是真 Nomi 从隔离项目目录读出来的，
//      宿主收到三条 list_changed；
//   ③ 再来一次真调用：拉起次数仍是 1。
// 起法：用构建好的转发口（dist-electron，不是 tsx 源码），条目带 NOMI_MCP_APP_COMMAND 指向隔离起法的真 Electron；
// 宿主一侧用官方 SDK 的 Client + StdioClientTransport。假 Nomi 版本在 electron/capabilityCore/mcpHttpForwarder.test.ts，
// 这里只补真 Electron 这一层。隔离：userData / 设置 / 项目 / capability / 宿主配置全在临时目录；不调模型、不花钱、只用读工具。
// 前置：pnpm run build（要 dist/ 与 dist-electron/）。
import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { createRequire } from 'node:module'

import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { require as tsxRequire } from 'tsx/cjs/api'

import { ensureElectronSignature } from '../../scripts/ensure-electron-signature.mjs'
import { assertElectronBuildArtifacts } from '../../scripts/electron-build-artifacts.mjs'
import { assertFreshBuild } from '../../scripts/package-build-stamp.mjs'
import { buildNomiLaunchEnv, descendantPids, livePids, prepareHostConfigDir, quietElectronSpawn, repoRoot, syntheticCredentialBackendArgs, waitForProcessTreeExit } from './_launchApp.mjs'

const require = createRequire(import.meta.url)
const { MCP_TOOL_NAMES } = tsxRequire('../../electron/capabilityCore/mcpProtocol.ts', import.meta.url)
const LIVE_DRAFT_UI = 'ui://nomi/live-draft.html'
const LIST_CHANGED = ['notifications/tools/list_changed', 'notifications/resources/list_changed', 'notifications/prompts/list_changed']

const results = []
function check(condition, message) {
  if (!condition) throw new Error(`MCP-COLD-START FAIL: ${message}`)
  results.push(message)
  console.log(`✓ ${message}`)
}

function proofFor(token, client) {
  return crypto.createHmac('sha256', token).update(`nomi-mcp-client:v1:${client}`).digest('base64url')
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}

function readLines(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []
}

// 自定义项目库的广告文件带库命名空间（instance-<hash>.json），所以按前缀找，不写死 instance.json。
function advertFiles(capabilityDir) {
  return fs.readdirSync(capabilityDir).filter((name) => /^instance.*\.json$/.test(name))
}

async function main() {
  const tempRoot = makeTempDir('nomi-mcp-coldstart-e2e-')
  const dirs = Object.fromEntries(['user-data', 'settings', 'projects', 'capability', 'host-config'].map((name) => [name, path.join(tempRoot, name)]))
  for (const dir of Object.values(dirs)) fs.mkdirSync(dir, { recursive: true })
  prepareHostConfigDir(dirs['host-config'])
  const token = crypto.randomBytes(24).toString('hex')
  fs.writeFileSync(path.join(dirs.capability, 'token'), token, { mode: 0o600 })

  // 种一个随机名项目：读到它 = 结果是真 Nomi 读隔离项目目录得来的，不是转发口本地能编出来的。
  const projectName = `冷启 ${crypto.randomUUID().slice(0, 8)}`
  const projectId = `cold-start-${crypto.randomUUID().slice(0, 8)}`
  const projectRoot = path.join(dirs.projects, projectId)
  fs.mkdirSync(path.join(projectRoot, '.nomi'), { recursive: true })
  const project = { id: projectId, name: projectName, version: 2, createdAt: 1, updatedAt: 1, savedAt: 1, revision: 1, lastKnownRootPath: projectRoot, workbenchDocument: null, timeline: null, generationCanvas: null, payload: { workbenchDocument: null, timeline: null, generationCanvas: { nodes: [], edges: [], selectedNodeIds: [], groups: [], canvasZoom: 1, canvasPan: { x: 0, y: 0 } }, storyboardPlan: null, storyboardPlanCommitted: false } }
  fs.writeFileSync(path.join(projectRoot, 'project.json'), JSON.stringify(project))
  fs.writeFileSync(path.join(projectRoot, '.nomi', 'project.json'), JSON.stringify(project))

  // 记账模块：真 Electron 每起一次，主进程入口之前追加一行（pid + 是否后台拉起 + 它看到的隔离目录）。
  const launchLog = path.join(tempRoot, 'launches.jsonl')
  const counter = path.join(tempRoot, 'count-launch.cjs')
  fs.writeFileSync(counter, `require('node:fs').appendFileSync(${JSON.stringify(launchLog)}, JSON.stringify({ pid: process.pid, background: process.env.NOMI_LAUNCH_BACKGROUND ?? null, userData: process.env.NOMI_ELECTRON_USER_DATA_DIR ?? null, settings: process.env.NOMI_SETTINGS_DIR ?? null, projects: process.env.NOMI_PROJECTS_DIR ?? null, capability: process.env.NOMI_CAPABILITY_DIR ?? null, hostConfigRoot: process.env.NOMI_HOST_CONFIG_ROOT ?? null }) + '\\n')\n`)

  assertFreshBuild(repoRoot)
  assertElectronBuildArtifacts(repoRoot)
  const electronBinary = require('electron')
  ensureElectronSignature(electronBinary)
  const plan = quietElectronSpawn(['-r', counter, repoRoot, `--user-data-dir=${dirs['user-data']}`, ...syntheticCredentialBackendArgs()])

  const port = await freePort()
  const launchEnv = buildNomiLaunchEnv({
    userDataDir: dirs['user-data'], settingsDir: dirs.settings, projectsDir: dirs.projects,
    capabilityDir: dirs.capability, hostConfigDir: dirs['host-config'],
  })
  const forwarderEnv = {
    ...launchEnv,
    ELECTRON_RUN_AS_NODE: '1',
    NOMI_MCP_HTTP_URL: `http://127.0.0.1:${port}/mcp`,
    NOMI_MCP_HTTP_PORT: String(port),
    NOMI_MCP_CLIENT: 'claude',
    NOMI_MCP_CLIENT_PROOF: proofFor(token, 'claude'),
    NOMI_MCP_APP_COMMAND: plan.command,
    NOMI_MCP_APP_ARGS: JSON.stringify(plan.args),
  }
  const forwarder = new StdioClientTransport({
    command: electronBinary,
    args: [path.join(repoRoot, 'dist-electron', 'capabilityCore', 'mcpHttpForwarder.js')],
    env: forwarderEnv,
    stderr: 'pipe',
  })
  const host = new Client({ name: 'claude-ai-cold-start-e2e', version: '1.0.0' })
  const notifications = []
  for (const method of LIST_CHANGED) host.setNotificationHandler(method, () => { notifications.push(method) })

  try {
    check(readLines(launchLog).length === 0 && advertFiles(dirs.capability).length === 0, 'Nomi 关着：隔离目录里没有广告，也没有拉起记录')

    // ② 七种被动帧：本地答，拉起 0 次
    await host.connect(forwarder)
    check(host.getServerVersion()?.name === 'nomi-capability-core', '被动帧 initialize：握手有答，对端是 Nomi 的协议核')
    const { tools } = await host.listTools()
    check(JSON.stringify(tools.map((tool) => tool.name)) === JSON.stringify(MCP_TOOL_NAMES), `被动帧 tools/list：与目录一致（${tools.length} 个工具）`)
    const { resources } = await host.listResources()
    check(resources.some((resource) => resource.uri === LIVE_DRAFT_UI), '被动帧 resources/list：有静态面板资源')
    check(Array.isArray((await host.listResourceTemplates()).resourceTemplates), '被动帧 resources/templates/list：有答')
    check(Array.isArray((await host.listPrompts()).prompts), '被动帧 prompts/list：有答')
    await host.ping()
    check(true, '被动帧 ping：有答')
    const widget = await host.readResource({ uri: LIVE_DRAFT_UI })
    check(widget.contents?.[0]?.mimeType === 'text/html;profile=mcp-app', '被动帧 ui:// 读：静态面板可读')
    check(readLines(launchLog).length === 0 && advertFiles(dirs.capability).length === 0, '七种被动帧之后：真 Electron 拉起 0 次')
    check(notifications.length === 0, '被动帧不触发 list_changed')

    // ③ 第一个真调用：冷启正好 1 次
    const first = await host.callTool({ name: 'nomi_read', arguments: { target: 'projects' } }, { timeout: 120_000 })
    const launches = readLines(launchLog)
    check(launches.length === 1, `真调用（读项目列表）之后：真 Electron 拉起正好 1 次（${launches.length}）`)
    const launched = launches[0]
    check(launched.background === '1', '冷启是后台拉起（NOMI_LAUNCH_BACKGROUND=1）')
    check(first.isError !== true, '真调用成功')
    check(JSON.stringify(first).includes(projectName), '结果里有隔离项目目录里种的那个项目：是真 Nomi 读出来的，不是本地编的')
    const adverts = advertFiles(dirs.capability)
    check(adverts.length === 1, `冷启后隔离 capability 目录里恰有一份广告（${adverts.join(',')}）`)
    const advert = JSON.parse(fs.readFileSync(path.join(dirs.capability, adverts[0]), 'utf8'))
    check(advert.pid === launched.pid && livePids([launched.pid]).length === 1, `广告里的 Nomi 就是刚拉起的那个进程（pid ${launched.pid}）`)
    for (const method of LIST_CHANGED) {
      for (let waited = 0; waited < 10_000 && !notifications.includes(method); waited += 100) await sleep(100)
      check(notifications.includes(method), `宿主收到 ${method}`)
    }

    // ④ 再来一次真调用：不重复冷启
    const second = await host.callTool({ name: 'nomi_read', arguments: { target: 'projects' } }, { timeout: 60_000 })
    check(second.isError !== true && JSON.stringify(second).includes(projectName), '第二次真调用成功')
    check(readLines(launchLog).length === 1, '第二次真调用之后：拉起次数仍是 1，不重复冷启')

    // ⑤ 收尾证据：被拉起的 Nomi 全程只认隔离目录
    const inside = (value) => typeof value === 'string' && (value === tempRoot || value.startsWith(tempRoot + path.sep))
    check([launched.userData, launched.settings, launched.projects, launched.capability, launched.hostConfigRoot].every(inside), '冷启的真 Nomi 看到的 userData / 设置 / 项目 / capability / 宿主配置根全在隔离目录里')
  } finally {
    // 收尾：先给每个被拉起的 Nomi 拍进程树快照（主进程一退子孙会被过继给 init，之后就找不到了），
    // SIGTERM 后有上限地等整棵树退出，到上限还活着的按 pid 逐个 SIGKILL；临时目录在进程树退干净之后才由退出钩子删。
    const roots = readLines(launchLog).map((launch) => launch.pid)
    const tree = [...new Set(roots.flatMap((pid) => [pid, ...descendantPids(pid)]))]
    await host.close().catch(() => {})
    for (const pid of livePids(roots)) process.kill(pid, 'SIGTERM')
    const stuck = await waitForProcessTreeExit(tree, { boundMs: 15_000, watchDir: tempRoot })
    for (const { pid } of stuck) process.kill(pid, 'SIGKILL')
    const left = await waitForProcessTreeExit(stuck.map(({ pid }) => pid), { boundMs: 5_000, watchDir: tempRoot })
    if (left.length > 0) console.error(`MCP-COLD-START 收尾后仍有进程：${JSON.stringify(left)}`)
  }
  console.log(`MCP-COLD-START PASS: ${results.length} 条断言`)
}

main().catch((error) => { console.error(error instanceof Error ? error.stack || error.message : String(error)); process.exitCode = 1 })
