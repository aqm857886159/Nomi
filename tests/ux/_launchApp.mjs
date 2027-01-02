import { cleanupTestTemp, makeTempDir, registerTestTemp } from '../../scripts/_test-temp.mjs'
// tests/ux 与 evals 唯一的 Electron 启动器（2026-08-11 收敛，见 docs/plan/2026-08-11-e2e-launcher-convergence.md）。
//
// 为什么必须收敛成一份：走查脚本手抄 launch 样板时抄漏 env，会**静默挂死**——一张截图不产、
// 无任何提示，干等到超时，排查时看起来像脚本自己写错了。两条已知死法症状完全一样：
//
//   1) 少 NOMI_E2E_ALLOW_MULTI_INSTANCE=1
//      → 用户本机 Nomi.app 在跑时 requestSingleInstanceLock() 拿不到锁，新实例主动让出并退出
//        （electron/main.ts:74-75）。窗口永不出现。
//   2) 开发构建显式传 executablePath
//      → Playwright 不注入 ready loader；跨源隔离下首窗可能抢在 CDP 握手前导航，连不上。
//
// 所以这里统一隔离环境，并让开发构建走 Playwright 的官方 ready 屏障；起不来时带上主进程
// stderr 尾巴，别让人再对着静默超时猜。
//
// 用法：
//   import { launchNomiApp } from './_launchApp.mjs'
//   const { app, win, projectsDir } = await launchNomiApp({ name: 'my-walk' })
import { _electron as electron } from 'playwright'
import { require as tsxRequire } from 'tsx/cjs/api'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { ensureElectronSignature } from '../../scripts/ensure-electron-signature.mjs'
import { installFeelObserver } from './_feel-observer.mjs'
import { boundRawInput } from './_rawInputBound.mjs'
import { WALK_SKIPPED_EXIT_CODE } from './_walkSkipCode.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { REAL_CREDENTIAL_MARKER } from './_realProfile.mjs'
import { assertElectronBuildArtifacts } from '../../scripts/electron-build-artifacts.mjs'
import { assertFreshBuild } from '../../scripts/package-build-stamp.mjs'
import { registerWalkProcess } from './_walkInstances.mjs'
import { isIssuedWorld } from '../world/issued.mjs'
import { installCommandCardGuard } from './_commandCard.mjs'
import { disposableTrashScope } from './_disposableTrash.mjs'

const require = createRequire(import.meta.url)
const catalogVersionManifest = require('../../electron/catalog/catalogVersion.json')

export function currentCatalogVersion() {
  const version = Number(catalogVersionManifest.current)
  if (!Number.isInteger(version) || version < 1) throw new Error('catalog version manifest is invalid')
  return version
}

/**
 * 检查隔离 settings 里调用方预埋的 catalog seed。
 *
 * 旧版走查会把真实用户 catalog 原样复制进隔离 profile；真实 catalog 可能来自更新的
 * Nomi，随后旧版被测 app 的正确只读保护会让 UI 写入静默失效。future seed 不能被改写
 * 成当前版本（那会丢字段），所以留在隔离目录里 quarantine，app 无盘首启自建。
 */
export function prepareIsolatedCatalog(settingsDir, { testedCatalogVersion = currentCatalogVersion() } = {}) {
  if (!Number.isInteger(testedCatalogVersion) || testedCatalogVersion < 1) {
    throw new Error(`tested catalog version is invalid: ${testedCatalogVersion}`)
  }
  const catalogPath = path.join(settingsDir, 'model-catalog.json')
  if (!fs.existsSync(catalogPath)) return { status: 'missing', catalogPath }

  let parsed
  try {
    parsed = JSON.parse(fs.readFileSync(catalogPath, 'utf8'))
  } catch {
    return { status: 'unreadable', catalogPath }
  }
  const diskVersion = parsed?.version
  if (!Number.isInteger(diskVersion) || diskVersion <= testedCatalogVersion) {
    return { status: 'compatible', catalogPath, diskVersion }
  }

  const prefix = path.join(settingsDir, `model-catalog.future-v${diskVersion}`)
  let quarantinePath = `${prefix}.json`
  let suffix = 1
  while (fs.existsSync(quarantinePath)) quarantinePath = `${prefix}.${suffix++}.json`
  fs.renameSync(catalogPath, quarantinePath)
  console.warn(`[walkthrough] quarantined catalog seed v${diskVersion} > tested app v${testedCatalogVersion}: ${quarantinePath}`)
  return { status: 'quarantined', catalogPath, quarantinePath, diskVersion, testedCatalogVersion }
}

/** 仓库根：本文件在 <repo>/tests/ux/ 下。 */
export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

export function registerTempRoot(root) {
  return registerTestTemp(root)
}

export function cleanupTempRoot(root) {
  cleanupTestTemp(root)
}

/** 默认等窗口的上限。取 60s：明显短于 Playwright 默认的 180s，让**我们的**错误信息先落地。 */
const DEFAULT_WINDOW_TIMEOUT_MS = 60_000

/** Content pixels, not native-window bounds: Canvas Acceptance's measured Linux baseline. */
export const ACCEPTANCE_VIEWPORT = Object.freeze({ width: 1280, height: 933 })
export const ACCEPTANCE_WIDE_VIEWPORT = Object.freeze({ width: 1680, height: 1050 })

export async function resizeWalkContent(browserWindow, win, viewportSize, nativeWindow = false) {
  await browserWindow.evaluate((window, size) => window.setContentSize(size.width, size.height), viewportSize)
  // Native resize may be clamped on CI. Keep the original acceptance viewport for ordinary walks.
  if (!nativeWindow) {
    await win.setViewportSize(viewportSize)
    return viewportSize
  }
  // A device metrics override can freeze Windows' title-bar geometry while innerWidth keeps changing.
  const { bounds, content } = await browserWindow.evaluate((window) => ({
    bounds: window.getBounds(), content: window.getContentSize(),
  }))
  const [width, height] = content
  const matches = (size) => size.width === viewportSize.width && size.height === viewportSize.height
  if (!matches({ width, height }) && !matches(bounds)) {
    throw new Error(`Native window clamped: requested ${JSON.stringify(viewportSize)}, bounds ${JSON.stringify(bounds)}, content ${content}`)
  }
  if (win.viewportSize() !== null) throw new Error('Native walk requires an unemulated Electron page')
  await win.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, content, { timeout: stationTimeout() })
  return { width, height }
}


/** Seed ordinary persisted preferences before the renderer's first script.
 * Electron's -r module runs before the application's main entry; the session
 * preload leaves the product preload and existing profile values intact. */
export function prepareLocalStorageSeed(tempRoot, entries) {
  if (!entries || typeof entries !== 'object' || Array.isArray(entries) || Object.values(entries).some((value) => typeof value !== 'string')) {
    throw new TypeError('initialLocalStorage must contain string values')
  }
  const framePath = path.join(tempRoot, 'initial-local-storage.cjs')
  const registerPath = path.join(tempRoot, 'register-local-storage.cjs')
  fs.writeFileSync(framePath, `if (process.isMainFrame) {
  for (const [key, value] of ${JSON.stringify(Object.entries(entries))}) {
    if (window.localStorage.getItem(key) === null) window.localStorage.setItem(key, value)
  }
}\n`)
  fs.writeFileSync(registerPath, `const { app } = require('electron')
app.once('session-created', (session) => {
  session.registerPreloadScript({ type: 'frame', filePath: ${JSON.stringify(framePath)} })
})\n`)
  return ['-r', registerPath]
}

/**
 * 在 App 主入口之前加载的主进程模块（Node 的 `-r`），给走查装仪表用——例如
 * `scripts/walkthrough-network-guard.cjs` 那道「只放行本机」的网络闸。
 *
 * 为什么不走 `NODE_OPTIONS=--require`：Playwright 的 Electron 启动器会 `delete env.NODE_OPTIONS`
 *（它自己也是用 `-r loader.js` 注入的），经 env 传进去的 --require 会被静默丢掉——走查以为装了闸，
 * 其实没装。`-r` 必须排在 App 入口（`.`）之前才对主进程生效，所以由启动器来拼。
 * 只收**绝对路径且文件存在**：相对路径会被 Node 当成包名去 node_modules 里找（MODULE_NOT_FOUND）。
 */
/** 每个隔离走查默认注入同一份主进程安静仪表；调用方不再决定是否屏外。 */
const TRASH_GUARD = fileURLToPath(new URL('_walkTrash.cjs', import.meta.url))
export const QUIET_WALK_MODULE = path.join(path.dirname(fileURLToPath(import.meta.url)), '_quietWalk.cjs')
export function withQuietWalk(modules) {
  const list = Array.isArray(modules) ? modules : []
  if (list.includes(QUIET_WALK_MODULE)) return list
  return [...list, QUIET_WALK_MODULE]
}

/**
 * 不经 launchNomiApp、自己 spawn Electron 的走查（stdio MCP 子进程、按调试口量内存那条）也装同一份安静仪表：`-r` 排在 App
 * 入口之前；子进程环境里的放行位钉成空串、排在调用方 env 之后——跑走查的终端 export 过 NOMI_WALK_FOREGROUND_OK=1 也漏不进来
 * （launchNomiApp 那边由 buildNomiLaunchEnv 钉）。直接 spawn Electron 又装仪表的只许经这里，_launchApp.test.mjs 扫描钉住。
 */
export function quietElectronSpawn(appArgs, options = {}, platform = process.platform) {
  return {
    command: require('electron'),
    args: withLinuxNoSandbox(['-r', TRASH_GUARD, '-r', QUIET_WALK_MODULE, ...appArgs], platform),
    options: { ...options, env: { ...(options.env ?? process.env), NOMI_WALK_FOREGROUND_OK: '', NOMI_WALK_TRASH_SCOPE: '' } },
  }
}
/** 起的是本仓库的开发构建：和 launchNomiApp 开发版同一套起跑前核对（构建戳、产物、Electron.app 签名）。 */
export function spawnQuietElectron(appArgs, options = {}) {
  const { command, args, options: spawnOptions } = quietElectronSpawn(appArgs, options)
  assertFreshBuild(repoRoot)
  assertElectronBuildArtifacts(repoRoot)
  ensureElectronSignature(command)
  return spawn(command, args, spawnOptions)
}

/** 跳过约定：退出码见 _walkSkipCode.mjs（唯一出处；scripts/nightly-walk-summary.mjs 的 walkVerdict 把它判成「跳过」，不算失败）。 */
export { WALK_SKIPPED_EXIT_CODE }

export class WalkSkippedError extends Error {
  constructor(reason) {
    super(reason)
    this.name = 'WalkSkippedError'
    this.code = 'NOMI_WALK_SKIPPED'
    this.exitCode = WALK_SKIPPED_EXIT_CODE
  }
}

/** 跑走查的人放没放行前台（只认显式的 NOMI_WALK_FOREGROUND_OK=1）。 */
export function foregroundAllowed(env = process.env) {
  return env.NOMI_WALK_FOREGROUND_OK === '1'
}

export function assertForegroundAllowed(foreground, env = process.env) {
  if (!foreground || foregroundAllowed(env)) return
  const reason = `未跑：这条走查需要前台，会打扰正在用电脑的人（${foreground}）。确实要跑就带上 NOMI_WALK_FOREGROUND_OK=1`
  console.log(reason)
  throw new WalkSkippedError(reason)
}

/** 顶层 await 起 App 的走查用：`await launchNomiApp({ foreground: '…' }).catch(exitIfWalkSkipped)`——没放行就按 125 退出，别的错照抛。 */
export function exitIfWalkSkipped(error) {
  if (error?.code === 'NOMI_WALK_SKIPPED') process.exit(error.exitCode)
  throw error
}

export function frontGuardVerdict({ frontPid, appPid, foreground = false }) {
  if (foreground) return { ok: true, exempt: true, reason: 'foreground declaration' }
  if (!Number.isInteger(frontPid) || !Number.isInteger(appPid)) return { ok: true, exempt: false, reason: 'front/app pid unavailable' }
  return frontPid === appPid
    ? { ok: false, exempt: false, reason: '走查抢了前台' }
    : { ok: true, exempt: false, reason: 'front pid differs' }
}

/** `lsappinfo info -only …` 的 `"key"="value"` / `"key"=123` 行 → { pid, name, applicationType }。 */
export function parseLsappinfoInfo(text) {
  const field = (key) => new RegExp(`"${key}"=(?:"([^"]*)"|(\\d+))`).exec(String(text ?? ''))
  const pid = Number(field('pid')?.[2])
  return {
    pid: Number.isInteger(pid) ? pid : null,
    name: field('LSDisplayName')?.[1] ?? null,
    applicationType: field('ApplicationType')?.[1] ?? null,
  }
}

const LSAPPINFO_OPTIONS = { encoding: 'utf8', timeout: 2000 }
/** 最前面的应用（名字、PID、类型），外加走查 App 自己的类型：UIElement = 不进 Dock（仪表 ready 时设 accessory），Foreground = 普通前台应用。 */
function readMacFront(appPid) {
  try {
    const asn = execFileSync('lsappinfo', ['front'], LSAPPINFO_OPTIONS).trim()
    const front = parseLsappinfoInfo(execFileSync('lsappinfo', ['info', '-only', 'pid', '-only', 'name', '-only', 'ApplicationType', asn], LSAPPINFO_OPTIONS))
    const walkApp = Number.isInteger(appPid)
      ? parseLsappinfoInfo(execFileSync('lsappinfo', ['info', '-only', 'ApplicationType', String(appPid)], LSAPPINFO_OPTIONS))
      : null
    return { asn, ...front, appType: walkApp?.applicationType ?? null }
  } catch (error) {
    return { asn: null, pid: null, name: null, applicationType: null, appType: null, error: String(error?.message ?? error) }
  }
}

/** 关门时打一行：全程最前是谁、走查 App 自己是什么类型、有没有抢前台——每条走查的日志自带这份证据。 */
export function summarizeFrontSamples(samples, appPid) {
  const tally = (label) => {
    const counts = new Map()
    for (const row of samples) counts.set(label(row), (counts.get(label(row)) ?? 0) + 1)
    return [...counts].map(([key, count]) => `${key}×${count}`).join('、') || '无'
  }
  const fronts = tally((row) => (Number.isInteger(row.pid) ? `${row.name ?? '?'}(pid ${row.pid})` : `未知(${row.error ? '抽样失败' : '无 PID'})`))
  // 关门后那一次抽样 App 已经退出，系统查不到它是正常的；别的时候查不到才是「未登记」。
  const types = tally((row) => row.appType ?? (row.phase === 'after-close' ? '已退出' : '未登记'))
  const violations = samples.filter((row) => !row.ok)
  const verdict = samples.some((row) => row.exempt) ? 'foreground 声明，豁免'
    : violations.length ? `抢了前台 ${violations.length} 次（首次 ${violations[0].phase} ${violations[0].at}）` : '没抢前台'
  return `[quiet-walk] 前台抽样 ${samples.length} 次；最前：${fronts}；走查 App(pid ${appPid ?? '?'}) 类型：${types}；${verdict}`
}

let firstMacForegroundViolation = null
let macForegroundGuardExitCode = null

/** Process-wide observation only; readers cannot change the guard's retained evidence. */
export function readMacForegroundGuardState() {
  return { violated: firstMacForegroundViolation !== null, firstViolation: firstMacForegroundViolation ? { ...firstMacForegroundViolation } : null, exitCodeBeforeGuard: macForegroundGuardExitCode }
}

/** 'exit' 回调里改的 exitCode 是进程真正的退出码：走查结尾自己 process.exit(0) 也盖不掉抢前台的红。 */
function failOnForegroundViolation() {
  // 0（绿）和 125（跳过，nightly-walk-summary 不算失败）都会把抢前台藏起来；别的非零本来就是红，留走查自己的码。
  const code = Number(process.exitCode ?? 0)
  macForegroundGuardExitCode ??= code
  if (code === 0 || code === WALK_SKIPPED_EXIT_CODE) process.exitCode = 1
}

export function startMacForegroundGuard({ appPid, foreground = false, intervalMs = 1000, sample = readMacFront, platform = process.platform } = {}) {
  const samples = []
  let violation = null
  const take = (phase) => {
    const front = sample(appPid)
    if (!front) return null
    const verdict = frontGuardVerdict({ frontPid: front.pid, appPid, foreground })
    const row = { phase, at: new Date().toISOString(), ...front, ...verdict }
    samples.push(row)
    if (!verdict.ok && !violation) {
      violation = row
      firstMacForegroundViolation ??= { ...row }
      console.error(`[quiet-walk] 走查抢了前台：${JSON.stringify(row)}`)
      process.once('exit', failOnForegroundViolation)
    }
    return row
  }
  if (platform !== 'darwin') return { sample: () => null, stop: () => ({ samples, violation }) }
  take('started')
  const timer = setInterval(() => take('interval'), intervalMs)
  timer.unref?.()
  return {
    sample: take,
    stop: (phase = 'stopped') => {
      clearInterval(timer)
      take(phase)
      console.log(summarizeFrontSamples(samples, appPid))
      return { samples, violation }
    },
  }
}

export function mainRequireArgs(modules) {
  if (!Array.isArray(modules) || modules.length === 0) return []
  return modules.flatMap((file) => {
    if (typeof file !== 'string' || !path.isAbsolute(file)) throw new TypeError(`mainRequire needs absolute module paths: ${file}`)
    if (!fs.existsSync(file)) throw new Error(`mainRequire module does not exist: ${file}`)
    return ['-r', file]
  })
}

/** 打包形态的主入口：app.asar 里的 dist-electron/main.js（与 package.json 的 main 一致）。 */
export const PACKAGED_MAIN_ENTRY = /app\.asar[\\/]dist-electron[\\/]main\.js$/

/**
 * mainRequire / initialLocalStorage 的**打包形态**：在打包好的 App 主入口第一行之前 require 这些模块。
 *
 * 为什么不能照开发版拼 `-r`：`-r` 是 Electron 开发版 default_app 自己解析的参数；打包好的 App 直接跑
 * app.asar 里的 main.js，`-r` 被**静默忽略**——走查以为装了网络模拟，请求其实全发到了真网上。
 * 所以打包形态走 Node 调试口：App 带 `--inspect-brk=127.0.0.1:<port>` 起（启动器负责拼），这里另开一路
 * 调试会话，在主入口第一行下断点，从那一帧 require 这些模块，再放行。Playwright 自己那一路会话不受影响。
 * 调用方先调它、再起 App：它会等调试口出现。
 */
export async function requireBeforePackagedMain({ port, modules, timeout = DEFAULT_WINDOW_TIMEOUT_MS, entry = PACKAGED_MAIN_ENTRY }) {
  const deadline = Date.now() + timeout
  let socketUrl
  while (!socketUrl) {
    if (Date.now() > deadline) throw new Error(`inspector on 127.0.0.1:${port} never came up`)
    try {
      socketUrl = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json())[0]?.webSocketDebuggerUrl
    } catch { /* 调试口还没起来 */ }
    if (!socketUrl) await new Promise((resolve) => setTimeout(resolve, 100))
  }
  const socket = new WebSocket(socketUrl)
  await new Promise((resolve, reject) => {
    socket.onopen = resolve
    socket.onerror = () => reject(new Error('inspector socket failed'))
  })
  let nextId = 0
  const pending = new Map()
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId
    pending.set(id, { resolve, reject })
    socket.send(JSON.stringify({ id, method, params }))
  })
  let breakpointId
  let settle
  const injected = new Promise((resolve, reject) => { settle = { resolve, reject } })
  socket.onmessage = async (event) => {
    const message = JSON.parse(String(event.data))
    const waiter = message.id ? pending.get(message.id) : undefined
    if (waiter) {
      pending.delete(message.id)
      if (message.error) waiter.reject(new Error(message.error.message)); else waiter.resolve(message.result)
      return
    }
    if (message.method !== 'Debugger.paused') return
    try {
      // 只认自己那个断点（`--inspect-brk` 自带的「开头停一下」也会停在这里，原因报成 ambiguous）。
      if ((message.params.hitBreakpoints ?? []).includes(breakpointId)) {
        const expression = `${modules.map((file) => `require(${JSON.stringify(file)})`).join(';')};'loaded'`
        const result = await send('Debugger.evaluateOnCallFrame', { callFrameId: message.params.callFrames[0].callFrameId, expression })
        if (result.exceptionDetails) throw new Error(`require before main failed: ${result.exceptionDetails.exception?.description ?? result.exceptionDetails.text}`)
        await send('Debugger.resume')
        settle.resolve()
        return
      }
      await send('Debugger.resume')
    } catch (error) {
      settle.reject(error)
    }
  }
  const timer = setTimeout(() => settle.reject(new Error(`main entry never paused (${entry})`)), Math.max(0, deadline - Date.now()))
  try {
    await send('Debugger.enable')
    ;({ breakpointId } = await send('Debugger.setBreakpointByUrl', { urlRegex: entry.source, lineNumber: 0 }))
    await send('Runtime.runIfWaitingForDebugger')
    await injected
  } finally {
    clearTimeout(timer)
    socket.close()
  }
}

async function freeLoopbackPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}

// ── 宿主配置（Claude Code / Codex / Cursor …）的隔离 ──────────────────────────────────────────────
// 2026-10-24：隔离起的 App 显示「Claude Code 的配置里已有 Nomi」——读到的是本机真实的 ~/.claude.json。
// 三个 NOMI_*_DIR 只管 Nomi 自己的目录；宿主配置在哪由宿主自己的规则定（主目录，或 CLAUDE_CONFIG_DIR / CODEX_HOME），
// 以前这里一条都没管。路径规则只有一份（electron/shared/mcpClientRegistry.ts，主进程算路径也用它），这里不抄。
const HOME_ENV = ['HOME', 'USERPROFILE']

function hostRegistry() {
  return tsxRequire('../../electron/shared/mcpClientRegistry.ts', import.meta.url)
}

/** 隔离时要指进 hostConfigDir 的变量：宿主自己的位置变量 + Nomi 的隔离根（让只认固定位置的客户端也读写不到真配置）。 */
function isolatedEnvNames() {
  const { MCP_CLIENT_HOST_ENV_VARS, MCP_CLIENT_ISOLATION_ROOT_ENV } = hostRegistry()
  return [...MCP_CLIENT_HOST_ENV_VARS, MCP_CLIENT_ISOLATION_ROOT_ENV]
}

/**
 * 隔离起 App 时宿主配置位置怎么定——唯一一处（launchNomiApp、evals 的 isoApp、memory.e2e 都经这里）：
 *  · 调用方在自己的 env 里给了某个宿主变量：照用（它在自己的临时目录里摆好了配置）；
 *  · 调用方换了 HOME / USERPROFILE（假主目录里摆好了 ~/.claude.json 一类）：继承来的宿主变量一律摘掉，
 *    让宿主的默认位置落在那个假主目录下——不摘的话，开发者 shell 里的 CLAUDE_CONFIG_DIR 会把 App 引回真配置；
 *  · 其余：每个宿主变量、再加 Nomi 的隔离根（NOMI_HOST_CONFIG_ROOT，注册表把 home / appData 两种根整体搬进去）指到 <hostConfigDir>/<变量名>
    （调用方先建好：Codex 要求 CODEX_HOME 是已存在的目录）。
 */
export function isolatedHostConfigEnv({ hostConfigDir, callerEnv = {} }) {
  const redirectsHome = HOME_ENV.some((name) => Object.hasOwn(callerEnv, name))
  const set = {}
  const unset = []
  for (const name of isolatedEnvNames()) {
    if (Object.hasOwn(callerEnv, name)) continue
    if (redirectsHome) unset.push(name)
    else set[name] = path.join(hostConfigDir, name)
  }
  return { set, unset }
}

/** 隔离目录里给每个宿主变量建好空目录（宿主要求它存在）；返回建了哪些。 */
export function prepareHostConfigDir(hostConfigDir, callerEnv = {}) {
  const dirs = Object.values(isolatedHostConfigEnv({ hostConfigDir, callerEnv }).set)
  for (const dir of dirs) fs.mkdirSync(dir, { recursive: true })
  return dirs
}

function isInside(root, target) {
  const relative = path.relative(root, target)
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

/**
 * 隔离实例的宿主配置逐条核（门岗）。按注册表每一条路径（本平台的配置文件 + 安装痕迹），分别用「要传给 App 的 env」和
 * 「用户自己的 env」（含不设宿主变量时的默认位置）解析，App 那一份落进用户真实宿主位置里的，一条都是 leaks：
 * 隔离漏了，App 会读写真配置。没有「挡不住」的客户端——只认固定位置的（Cursor / WorkBuddy / Claude Desktop）
 * 由隔离根（NOMI_HOST_CONFIG_ROOT）搬走（2026-12-17：以前这三家记作 residual，常驻驱动起来就显示开发者真机的配置）。
 * App 的主目录按 Node 的 os.homedir() 规则推：POSIX 看 HOME，Windows 看 USERPROFILE，都没有就是账户主目录。
 */
export function isolatedHostConfigLeaks(env, { baseEnv = process.env, platform = process.platform, accountHome = os.userInfo().homedir } = {}) {
  const { mcpClientLocations, mcpClientPlatform, resolveMcpClientPath } = hostRegistry()
  const target = mcpClientPlatform(platform)
  const homeOf = (values) => (target === 'win32' ? values.USERPROFILE : values.HOME) || accountHome
  const context = (values) => ({ platform: target, env: values, homedir: homeOf(values), join: path.join })
  const withoutHostVars = Object.fromEntries(Object.entries(baseEnv).filter(([name]) => !isolatedEnvNames().includes(name)))
  const locations = mcpClientLocations().filter((entry) => entry.platform === target)
  const realRoots = locations.flatMap(({ location }) => [resolveMcpClientPath(location, context(baseEnv)), resolveMcpClientPath(location, context(withoutHostVars))])
  const leaks = []
  for (const { client, location } of locations) {
    const resolved = resolveMcpClientPath(location, context(env))
    if (realRoots.some((root) => isInside(root, resolved))) leaks.push({ client, path: resolved })
  }
  return { leaks }
}

/** 隔离 env 收尾：宿主变量按 isolatedHostConfigEnv 定，再逐条核；漏一条就当场抛，不让 App 起来读真配置。 */
export function withIsolatedHostConfig(env, { hostConfigDir, callerEnv = {}, baseEnv = process.env }) {
  const { set, unset } = isolatedHostConfigEnv({ hostConfigDir, callerEnv })
  const isolated = { ...env, ...set }
  for (const name of unset) delete isolated[name]
  const { leaks } = isolatedHostConfigLeaks(isolated, { baseEnv })
  if (leaks.length) {
    throw new Error(`隔离起 App 却会读写用户真实的宿主配置：${leaks.map((leak) => `${leak.client} → ${leak.path}`).join('；')}。`
      + '宿主变量与隔离根要指到临时目录（见 isolatedHostConfigEnv），换了主目录就别再带它们，Windows 的 APPDATA / Linux 的 XDG_CONFIG_HOME 也要跟着换。')
  }
  return isolated
}

/**
 * 被测 App 的环境里不带 shell 继承来的供应商密钥（2026-12-17）。
 * 本机 shell 常带着真密钥（DEEPSEEK_API_KEY、TIKHUB_API_KEY…），免费走查起的 App 子进程会原样继承；产品没读它们的理由，
 * 但 pi-ai 有按供应商名读环境变量的兜底（node_modules/@earendil-works/pi-ai/dist/env-api-keys.js），一旦哪条路径没显式给 apiKey 就会拿 shell 里的真密钥真出网。
 * 判据：名字以 KEY / TOKEN / SECRET 结尾、不是 NOMI_ 开头（App 自己要读的 NOMI_ASSET_RELAY_TOKEN 等不动），且值和 shell 里的一样（= 继承来的）。
 * 调用方显式给的、和 shell 不同的值（夹具密钥、付费轨交的）照留。真密钥要进 App，走付费轨（_paidProviderKey.mjs）经界面或参数交进去，不经环境继承。
 */
const PROVIDER_SECRET_NAME = /(KEY|TOKEN|SECRET)$/
export function withoutInheritedProviderSecrets(env, ...inheritedFrom) {
  const result = { ...env }
  for (const [name, value] of Object.entries(result)) {
    if (name.startsWith('NOMI_') || !PROVIDER_SECRET_NAME.test(name) || value === undefined || value === '') continue
    if (inheritedFrom.some((source) => source?.[name] === value)) delete result[name]
  }
  return result
}

/**
 * 拼一套「窗口一定能起来」的 env。抽成纯函数是为了让那条不变量能被单测钉住
 * （见 _launchApp.test.mjs）：**必需 env 排在 extraEnv 之后，调用方覆盖不掉**。
 * 隔离起 App（给了任一 Nomi 目录）就必须同时给 hostConfigDir：宿主配置不隔离，App 读到的是本机真配置。
 */
export function buildNomiLaunchEnv({ extraEnv = {}, userDataDir, settingsDir, projectsDir, capabilityDir, hostConfigDir, shellHomeDir, fixtureCredentials = false, foreground = false, requireSingleInstance = false, baseEnv = process.env }) {
  if (requireSingleInstance && !(userDataDir && settingsDir && projectsDir && hostConfigDir)) {
    throw new Error('requireSingleInstance requires an isolated Nomi profile')
  }
  if ((userDataDir || settingsDir || projectsDir) && !hostConfigDir) {
    throw new Error('隔离起 App 要给 hostConfigDir（宿主配置的隔离目录）：只隔离 Nomi 自己的目录，App 照样读写本机真实的 Claude Code / Codex 配置')
  }
  const env = {
    ...baseEnv,
    // 假凭据（syntheticCredentialStorage: true = 隔离目录里的非秘密测试 key）不许出这台机器：默认打开产品自带的
    // 测试网闸（electron/testNetworkGuard.ts，只放行本机与登记的重定向）。以前不开——保存占位 key 时产品的免费验证
    // （credentialProbePolicy）把它发给真供应商，401 →「密钥验证失败」，走查当场红（夜跑 run 40035294026 四条），
    // 而且每跑一次都往真供应商发一把假 key。走查真要放行，就在 extraEnv 里显式写 NOMI_TEST_NETWORK_GUARD: ''。
    ...(fixtureCredentials ? { NOMI_TEST_NETWORK_GUARD: '1' } : {}),
    ...extraEnv,
    // ↓ 放在 extraEnv **之后**：这两条是「窗口能不能起来」的前提，调用方不该、也不能覆盖掉。
    //   不变量靠代码成立，不靠每个脚本作者自觉抄全（抄漏就是静默超时）。
    NOMI_E2E: '1',
    // 仅显式申请的隔离走查走真实单实例锁，不能通过 extraEnv 覆盖。
    NOMI_E2E_ALLOW_MULTI_INSTANCE: requireSingleInstance ? '0' : '1',
    // 主进程日志镜像到 stderr。走查跑的是**打包形态也可能命中**的那条判据（`mirrorToStderr`
    // 在 isPackaged 时默认只落盘），于是 CI 的 job 日志里一条 WARN 都没有——
    // 2026-09-18 C9 那条间歇红的唯一诊断就是这么丢的。走查环境里日志必须看得见。
    NOMI_LOG_STDERR: '1',
    // 安静仪表（_quietWalk.cjs）只看这一条决定放不放前台：声明了 foreground 的走查才是 '1'。没声明写空串、不是不写——
    // 跑走查的终端里 export 过它，不写就会被继承下去，没声明的走查也起成前台模式，仪表整个失效。
    NOMI_WALK_FOREGROUND_OK: foreground ? '1' : '',
    NOMI_WALK_TRASH_SCOPE: '',
    // 助手命令行的家目录 = 这一趟自己的隔离夹，开发机的真家目录读不到（产品侧 `walkShellHome`）。走查里助手读到什么，
    // 什么就会发给模型；以前只隔离了 Nomi 自己的目录，一条 `find ~` 就把真实文件名带出去了。
    ...(shellHomeDir ? { NOMI_WALK_SHELL_HOME: shellHomeDir } : {}),
    // ↓ 三隔离：不碰用户真实的 userData/设置/项目库。
    //   传 null（isolate:false）时整条不设——写进 env 的 undefined 会变成字符串 "undefined"，
    //   主进程当成真路径去建目录，比不设更糟。
    ...(userDataDir ? { NOMI_ELECTRON_USER_DATA_DIR: userDataDir } : {}),
    ...(settingsDir ? { NOMI_SETTINGS_DIR: settingsDir } : {}),
    ...(projectsDir ? { NOMI_PROJECTS_DIR: projectsDir } : {}),
    ...(capabilityDir ? { NOMI_CAPABILITY_DIR: capabilityDir } : {}),
    ...(String(capabilityDir || extraEnv.NOMI_CAPABILITY_DIR || '').trim() && !Object.hasOwn(extraEnv, 'NOMI_MCP_HTTP_PORT') && !Object.hasOwn(baseEnv, 'NOMI_MCP_HTTP_PORT') ? { NOMI_MCP_HTTP_PORT: '0' } : {}),
  }
  // ELECTRON_RUN_AS_NODE=1 会让 electron 退化成纯 node：不开窗、不起渲染层，于是又是一次
  // 「干等到超时」。它常被别的工具链顺手塞进环境里（我们自己 spawn MCP 子进程时也会用），
  // 继承过来纯属误伤——统一摘掉，同一类死法不留第二个入口。
  delete env.ELECTRON_RUN_AS_NODE
  const clean = withoutInheritedProviderSecrets(env, baseEnv, process.env)
  return hostConfigDir ? withIsolatedHostConfig(clean, { hostConfigDir, callerEnv: extraEnv, baseEnv }) : clean
}

const RETIRED_GL_SWITCH = '--use-gl=swiftshader'

/**
 * Linux CI 没有可用的 setuid chrome-sandbox；所有测试进程统一显式关闭 Chromium sandbox。
 * 另：Chromium ≥139 移除了 SwiftShader 软件 WebGL 自动回退（安全策略，
 * https://chromestatus.com/feature/5166674414927872），xvfb 无 GPU 环境下 WebGL 上下文
 * 直接创建失败 → 导演台/轨迹面板不挂载（Electron 43 升级时 smoke 在 CI 死于此，macOS 本地全绿）。
 * headless 测试正是官方点名保留的 opt-in 场景 → Linux 测试进程统一带 --enable-unsafe-swiftshader。
 * 只影响测试启动器；生产桌面端有真 GPU，不带此旗标。
 *
 * 所有测试进程的参数都过这里，所以废掉的软件渲染写法也只在这里拦：Electron 45 不认 --use-gl=swiftshader，
 * 带着它整个进程没有 WebGL（3D 导演台打不开），要等走查走到那一步才超时。Linux 要的软件渲染上面已经补了，走查不用自己写。
 */
export function withLinuxNoSandbox(args, platform = process.platform) {
  if (args.includes(RETIRED_GL_SWITCH)) throw new Error(`Electron 45 起带 ${RETIRED_GL_SWITCH} 就没有 WebGL，把它删掉：本机用真显卡，Linux 由启动入口补 --enable-unsafe-swiftshader`)
  const normalized = [...args]
  if (platform === 'linux' && !normalized.includes('--no-sandbox')) normalized.push('--no-sandbox')
  if (platform === 'linux' && !normalized.includes('--enable-unsafe-swiftshader')) normalized.push('--enable-unsafe-swiftshader')
  return normalized
}

/**
 * 隔离走查的合成凭据用哪个后端：这里是唯一一处，按平台定。
 *
 * 隔离资料里的 key 是非秘密的测试占位值，不该碰这台机器的系统钥匙串：
 *   · macOS：Chromium 的 --use-mock-keychain（进程内固定口令，跨进程稳定）。不带的话，开发版会去读登录钥匙串里的
 *     「<app 名> Safe Storage」——要么弹 SecurityAgent 窗卡死无人值守的走查，要么（开发态 app 名 nomi 与已装稳定版
 *     同名）读到用户真钥匙。
 *   · Linux：--password-store=basic（CI 没有桌面钥匙环）。
 *   · Windows：不加（DPAPI 按用户，不弹窗）。
 * 夹具加密密文的那次 spawn（encryptFixtureKey）和被测 App 的启动都从这里取开关：加密用 A、解密用 B 就是
 * `credential_locked`，所以结构上只留这一个出口。真资料（_realProfile 拷进来的用户凭据）一律不用合成后端：
 * 密文是真钥匙串加的，换后端就解不开——它们靠目录里的 REAL_CREDENTIAL_MARKER 被识别。
 */
export function syntheticCredentialBackendArgs(platform = process.platform) {
  if (platform === 'linux') return ['--password-store=basic']
  if (platform === 'darwin') return ['--use-mock-keychain']
  return []
}

/** 给启动参数补上合成后端开关；调用方已经选了别的后端就报错，不静默覆盖。enabled 为假原样返回（真资料 / 真付费）。 */
export function withSyntheticCredentialStorage(args, enabled, platform = process.platform) {
  const normalized = [...args]
  const wanted = syntheticCredentialBackendArgs(platform)
  if (!enabled) {
    if (normalized.some((arg) => /^--use-mock-keychain(?:=|$)|^--password-store(?:=basic|$)/.test(arg))) throw new Error('real credential source conflicts with synthetic backend arguments')
    return normalized
  }
  const foreign = normalized.find((arg) => /^--(password-store|use-mock-keychain)\b/.test(arg) && !wanted.includes(arg))
  if (foreign) throw new Error(`synthetic credential storage conflicts with ${foreign}`)
  for (const arg of wanted) if (!normalized.includes(arg)) normalized.push(arg)
  return normalized
}

/** 目录里有没有 _realProfile 落下的「这里装着用户真凭据」标记。 */
export function hasRealCredentialMarker(...dirs) {
  return dirs.some((dir) => dir && fs.existsSync(path.join(dir, REAL_CREDENTIAL_MARKER)))
}

/** 来源在认领隔离资料时定一次；旧布尔值只能核对，不能覆盖来源。 */
export function decideSyntheticCredentialStorage({ explicit, isolate, userDataDir, settingsDir }) {
  if (explicit !== undefined && typeof explicit !== 'boolean') throw new Error('credential source declaration must be boolean')
  const synthetic = isolate && !hasRealCredentialMarker(userDataDir, settingsDir)
  if (explicit !== undefined && explicit !== synthetic) {
    throw new Error('credential source conflict / 真实凭据副本冲突：real profile-copy requires REAL_CREDENTIAL_MARKER 标记；来源不能用 syntheticCredentialStorage 覆盖')
  }
  if (!isolate) return false
  if (!userDataDir) throw new Error('isolated credential source requires userDataDir')
  const mode = synthetic ? 'synthetic' : 'real'
  const file = path.join(userDataDir, '.nomi-walk-credential-source')
  fs.mkdirSync(userDataDir, { recursive: true })
  try { fs.writeFileSync(file, mode, { flag: 'wx' }) }
  catch (error) {
    if (error.code !== 'EEXIST') throw error
    if (fs.readFileSync(file, 'utf8') !== mode) throw new Error('credential source / 来源 changed after profile claim; recreate the fixture without rewriting its credentials', { cause: error })
  }
  return synthetic
}

/** GUI、预加密、MCP 共用这一份来源和启动合同；调用方不能经 env 换掉已认领来源。 */
export function prepareCredentialSource({ args, env = {}, platform = process.platform, ...profile }) {
  const synthetic = decideSyntheticCredentialStorage(profile)
  const source = synthetic ? 'synthetic' : 'real'
  for (const [key, value] of [['NOMI_ELECTRON_USER_DATA_DIR', profile.userDataDir], ['NOMI_SETTINGS_DIR', profile.settingsDir]]) {
    if (env[key] !== undefined && env[key] !== value) throw new Error(`credential source conflicts with profile directory in ${key}`)
  }
  const configuredArgs = withSyntheticCredentialStorage(args, synthetic, platform)
  const backendArgs = configuredArgs.filter((arg) => /^--(password-store|use-mock-keychain)\b/.test(arg))
  const pinned = {
    NOMI_WALK_CREDENTIAL_SOURCE: source,
    NOMI_WALK_CREDENTIAL_ARGS: JSON.stringify(backendArgs),
    NOMI_E2E_SYNTHETIC_CREDENTIAL_STORAGE: synthetic ? '1' : '',
  }
  for (const [key, value] of Object.entries(pinned)) {
    if (env[key] !== undefined && env[key] !== value) throw new Error(`credential source conflict in ${key}`)
  }
  return { synthetic, args: configuredArgs, env: { ...env, ...pinned } }
}

export const CREDENTIAL_STORAGE_MODULE = path.join(path.dirname(fileURLToPath(import.meta.url)), '_credentialStorage.cjs')

/**
 * 用被测 App 同一套合成后端，把占位 key 加密成 safeStorage 密文（「夹具先加密、再起 App」那一类的唯一入口）。
 * `appName` 是加密身份（NOMI_APP_NAME）；mock 后端下与它无关，仍照给，保持两边一致。
 */
export function encryptFixtureKey({ rootDir = repoRoot, userDataDir, appName, plaintext, platform = process.platform, spawn = spawnSync }) {
  const script = path.join(rootDir, 'tests/ux/_encryptFixtureKey.cjs')
  const base = withLinuxNoSandbox([script, String(plaintext)], platform)
  if (platform === 'linux' && !base.includes('--headless')) base.push('--headless')
  const credential = prepareCredentialSource({ args: base, explicit: true, isolate: true, userDataDir, platform })
  const env = {
    ...withoutInheritedProviderSecrets(process.env, process.env), ...credential.env, NOMI_E2E: '1', NOMI_APP_NAME: appName,
    NOMI_ELECTRON_USER_DATA_DIR: userDataDir,
  }
  delete env.ELECTRON_RUN_AS_NODE
  const result = spawn(require('electron'), credential.args, { cwd: rootDir, env, encoding: 'utf8' })
  if (result.status !== 0 || !String(result.stdout ?? '').trim()) {
    throw new Error('safeStorage fixture key failed; see redacted credential-storage diagnostics on stderr')
  }
  return String(result.stdout).trim()
}

/** Electron 43's packaged Chromium rejects Playwright's DevTools WebSocket
 * Origin unless it is explicitly allowed. This flag exists only in this E2E
 * launcher (which already forces NOMI_E2E=1); normal product launches never
 * receive a remote-debugging port or this allow-list. */
export function withPackagedPlaywrightOrigin(args, isPackaged) {
  const normalized = [...args]
  const allowOrigin = '--remote-allow-origins=*'
  if (isPackaged && !normalized.includes(allowOrigin)) normalized.push(allowOrigin)
  return normalized
}

/**
 * 起一个隔离的 Nomi 实例，并等到首个窗口可用。
 *
 * @param {object} [options]
 * @param {string} [options.name]           本次走查的名字（临时目录名 + 报错文案里用）
 * @param {Record<string,string>} [options.env]  额外 env（必需的那几条覆盖不掉，见文件头）
 * @param {string[]} [options.args]         额外 chromium 参数（如 '--no-proxy-server' / '--disable-gpu'）
 * @param {string} [options.tempRoot]       profile 根目录；默认在系统临时区新开一个
 * @param {string} [options.userDataDir]    单独指定（默认 <tempRoot>/user-data）
 * @param {string} [options.settingsDir]    单独指定（默认 <tempRoot>/settings）
 * @param {string} [options.projectsDir]    单独指定（默认 <tempRoot>/projects）
 * @param {string} [options.capabilityDir]  优先于 env.NOMI_CAPABILITY_DIR（options.env，不含外层 shell）；均未设时隔离实例派生 <tempRoot>/capability
 * @param {string} [options.hostConfigDir]  宿主配置（CLAUDE_CONFIG_DIR / CODEX_HOME …）的隔离目录；默认 <tempRoot>/host-config
 * @param {number} [options.testedCatalogVersion]  被测构建的 catalog 版本；默认读取仓库 canonical manifest
 * @param {{width: number, height: number}} [options.viewportSize] Content viewport; defaults to ACCEPTANCE_VIEWPORT.
 * @param {boolean} [options.nativeWindow] Keep Electron's native client area for checks involving OS window buttons.
 * @param {number} [options.timeout]        等窗口上限（ms）
 * @param {number} [options.settleMs=1500]  domcontentloaded 后再等一会儿（渲染层挂载）
 * @param {Record<string,string>} [options.initialLocalStorage] Existing product preferences for an isolated fixture (dev or packaged); omitted for first-run tests.
 * @param {boolean} [options.requireSingleInstance] 限隔离走查，要求产品为当前 userData 取得真实单实例锁。
 * @param {string[]} [options.mainRequire] 主进程入口前加载的模块（绝对路径，走查仪表专用；见 mainRequireArgs；打包形态见 requireBeforePackagedMain）
 * @param {string} [options.foreground]   这条走查为什么必须在前台跑（测焦点 / 真窗口，或 isolate:false 用真实资料——非隔离必须声明）。
 *   声明了：环境里没有 NOMI_WALK_FOREGROUND_OK=1 就不起 App、按 125 跳过（顶层 await 的走查接 `.catch(exitIfWalkSkipped)`）；起了门岗豁免。
 * @param {(win: import('playwright').Page) => Promise<void>} [options.observeWindow] Optional measurement observer
 * @param {boolean} [options.syntheticCredentialStorage]  仅供隔离目录里的非秘密测试凭据；Linux CI 使用 basic 后端。
 *   已弃用为来源开关：仅核对资料来源；真实副本必须带 REAL_CREDENTIAL_MARKER。
 *
 * 起来的窗口关掉时**不问，也不等存盘**（为了让自动化关得掉），用户的窗口是「问一句 → 存完盘 → 关」。
 * 要验「关掉 / 退出 / 重启更新以后东西还在不在」，先换成用户那种窗口，不然验的不是用户走的那条路，换法见 useUserWindow。
 * @returns {Promise<{app: import('playwright').ElectronApplication, win: import('playwright').Page,
 *   tempRoot: string, userDataDir: string, settingsDir: string, projectsDir: string, hostConfigDir: string | null, close: () => Promise<void>}>}
 */
/**
 * 走查窗口的仪表只从这一处装：首个窗口和之后弹出的窗口走同一个函数，不会一个有、一个没有。
 * · 原始输入（鼠标 / 键盘 / 触屏）套站点预算上限——Playwright 这些方法不收 timeout，挂住就是外层 900 秒、后面全站没收据；
 * · 体感观察器（截图后扫一遍体感问题）。
 */
export function instrumentWalkWindow(page, name) {
  boundRawInput(page, { label: name })
  return installFeelObserver(page, { name })
}

/**
 * 把走查的窗口换成和用户一样的：关窗、退出会问一句，存完盘才关。返回新窗口，旧的那个 win 已经没了。
 *
 * 走查带着 NOMI_E2E=1，主进程见到它就不装「关窗前先问、先存盘」那一步（electron/mainWindowInteractions.ts）。
 * 默认窗口靠的是网页卸载时补发的那一次存盘，多半也存得下，但那是另一条路：问的那一句、等存盘、没存成就不关，它一样都不走，
 * 这几样坏了它照样绿。
 *   · 隔离资料：起的时候带 `mainRequire: [tests/ux/_realCloseConfirmation.cjs]`，第一扇窗就是用户那种，用不着这里；
 *   · 非隔离（isolate: false，不许带 mainRequire）：起来以后调这里，摘掉标记，再用软件自己的「重载窗口」重建一次。
 */
export async function useUserWindow({ app, win }) {
  await app.evaluate(() => { delete process.env.NOMI_E2E })
  const rebuilt = app.waitForEvent('window')
  // 旧窗口随即销毁，这句问话断在半路是正常的。
  await win.evaluate(() => { window.nomiDesktop.app.hardReloadWindow() }).catch(() => undefined)
  const next = await rebuilt
  await next.waitForFunction(() => Boolean(window.nomiDesktop && document.querySelector('.nomi-library-page__main, [data-shell-topbar]')))
  return next
}

const LAUNCHER_DIRS_LIST = path.join(repoRoot, 'tests/ux/not-yet-migrated/launcherDirs.json')

/**
 * 隔离目录从哪来（D-test-world-owner-only）：
 *  · `world`：tests/world 的 buildWorld / seedOldUserData 发的世界句柄，目录全由它给——新走查只走这一条；
 *  · `settingsDir` / `projectsDir`：走查自己手建目录再往里塞存盘文件的老写法，已删。名单里「还没迁」的文件照旧能用
 *    （tests/ux/not-yet-migrated/launcherDirs.json，只许减）；名单外的在起飞那一刻报 `launch_option_removed`。
 */
function resolveWorldOption(options) {
  if (options.world !== undefined) {
    if (!isIssuedWorld(options.world)) {
      throw new Error('launch_world_not_issued: world 不是 buildWorld / seedOldUserData 发的句柄。用 tests/world 的 buildWorld(spec) 造。')
    }
    for (const key of ['tempRoot', 'userDataDir', 'settingsDir', 'projectsDir']) {
      if (options[key] !== undefined) throw new Error(`launch_option_conflict: world 已经给出 ${key}，不要再传。`)
    }
    const { world, ...rest } = options
    return { ...rest, tempRoot: world.rootDir, userDataDir: world.userDataDir, settingsDir: world.settingsDir, projectsDir: world.projectsDir }
  }
  if (options.settingsDir !== undefined || options.projectsDir !== undefined) {
    const caller = firstCallerOutside(fileURLToPath(import.meta.url))
    const listed = new Set(JSON.parse(fs.readFileSync(LAUNCHER_DIRS_LIST, 'utf8')).files)
    // 认不出调用方（栈格式不同的平台）就放行：这是给新写走查的提醒，不是安全边界；静态扫描另有一道（tests/ux/launcherDirs.test.mjs）。
    if (caller && !listed.has(caller)) {
      throw new Error(`launch_option_removed: settingsDir / projectsDir 已删。传 world: await buildWorld(spec)。（调用方：${caller}）\n见 docs/plan/2026-11-22-test-world-owner-only.md「新测试入口」。`)
    }
  }
  return options
}

/**
 * 解析调用栈里第一个在 `selfFile` 与 `node_modules` 之外、且位于 `root` 内的文件，返回相对 `root` 的 `/` 路径；认不出返回 null。
 */
export function parseCallerFromStack(stack, selfFile, { root = repoRoot, platform = process.platform } = {}) {
  const pathImpl = platform === 'win32' ? path.win32 : path.posix
  const rootResolved = pathImpl.resolve(root)
  const selfResolved = pathImpl.resolve(selfFile)
  const selfComparable = platform === 'win32' ? selfResolved.toLowerCase() : selfResolved

  for (const line of String(stack ?? '').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (/^(?:[A-Za-z]*Error)\b:?/.test(trimmed)) continue
    const match = /(?:^|[\s(])(file:\/\/[^()]+?|(?:[A-Za-z]:[\\/]|\/)[^():]+?)(?::\d+:\d+)\)?$/.exec(
      trimmed.replace(/^at (?:async )?/, ''),
    )
    if (!match) continue

    const raw = match[1]
    let file
    if (raw.startsWith('file://')) {
      try {
        file = pathImpl.resolve(fileURLToPath(raw, { windows: platform === 'win32' }))
      } catch {
        continue
      }
    } else {
      file = pathImpl.resolve(raw)
    }

    const fileComparable = platform === 'win32' ? file.toLowerCase() : file
    if (fileComparable === selfComparable || fileComparable.includes('/node_modules/') || fileComparable.includes('\\node_modules\\')) {
      continue
    }

    const rel = pathImpl.relative(rootResolved, file)
    if (!rel || rel === '..' || rel.startsWith(`..${pathImpl.sep}`) || pathImpl.isAbsolute(rel)) continue
    return rel.split(pathImpl.sep).join('/')
  }
  return null
}

/** 调用栈里第一个不在 selfFile 里的帧，取相对仓库根的路径；认不出返回 null。 */
function firstCallerOutside(selfFile) {
  const limit = Error.stackTraceLimit
  Error.stackTraceLimit = 40
  const stack = new Error().stack ?? ''
  Error.stackTraceLimit = limit
  return parseCallerFromStack(stack, selfFile)
}

export async function launchNomiApp(rawOptions = {}) {
  const options = resolveWorldOption(rawOptions)
  const {
    name = 'nomi-walk',
    env: extraEnv = {},
    args: extraArgs = [],
    timeout = DEFAULT_WINDOW_TIMEOUT_MS,
    settleMs = 1500,
    // 默认起开发构建；打包产物走查（如 mcp-client-activation）传装好的 .app 二进制。
    executablePath = require('electron'),
    waitForWindow = true,
    allowUntrackedProcessForTest = false,
    foreground,
  } = options

  const isolate = options.isolate !== false
  assertForegroundAllowed(foreground)
  if (options.initialLocalStorage && !isolate) {
    throw new Error('initialLocalStorage requires an isolated Nomi profile')
  }
  if (options.syntheticCredentialStorage && !isolate) {
    throw new Error('syntheticCredentialStorage requires an isolated Nomi profile')
  }
  const mainRequire = isolate ? [CREDENTIAL_STORAGE_MODULE, ...withQuietWalk(options.mainRequire).filter((file) => file !== CREDENTIAL_STORAGE_MODULE)] : options.mainRequire
  if (mainRequire?.length && !isolate) {
    throw new Error('mainRequire requires an isolated Nomi profile')
  }
  // 安静仪表只能经 mainRequire 装（上一条：只许装进隔离资料）。非隔离起来的就是一个不安静的 Nomi：窗口会弹到用户面前，
  // 门岗也会把它判成抢前台。所以非隔离必须声明 foreground——没放行变量按 125 跳过，放行了门岗豁免。
  if (!isolate && !foreground) {
    throw new Error("非隔离启动装不了安静仪表，要声明 foreground：launchNomiApp({ isolate: false, foreground: '<为什么必须用真实资料>' })")
  }

  // 开发 electron 二进制要靠 `.` 指到仓库根去加载 dist-electron；**打包好的 .app 自带产物**，
  // 再塞个 `.` 反而会被当成「要打开的路径」参数。所以这两件事都跟着「是不是开发构建」走。
  const isDevElectron = executablePath === require('electron')
  if (isDevElectron) {
    // 构建戳核对在最前：产物比源码旧时，后面的「文件在不在」都会通过，走查却量到旧代码。
    assertFreshBuild(repoRoot)
    assertElectronBuildArtifacts(repoRoot)
    // Apple 会在首次启动时直接删除已吊销公证的 Electron.app。走查必须在 spawn 前复用
    // dev 启动器的静态探测与重签，否则表现为 60s 超时且一张截图也产不出来。
    ensureElectronSignature(executablePath)
  }

  // isolate:false = 用用户**真实** profile 起（交互式 dev driver ui-driver.mjs 才这么用：
  // 它要能打开已有/示例项目，这是它注释里写明的既定设计，不是漏配）。此时不传 --user-data-dir、
  // 不覆盖三个目录 env，等价于「裸起一个 Nomi」；NOMI_E2E 那两条仍然强制。
  const tempRoot = isolate
    ? (options.tempRoot ? registerTempRoot(options.tempRoot) : makeTempDir(`${name}-`))
    : null
  const userDataDir = isolate ? (options.userDataDir ?? path.join(tempRoot, 'user-data')) : null
  const settingsDir = isolate ? (options.settingsDir ?? path.join(tempRoot, 'settings')) : null
  const projectsDir = isolate ? (options.projectsDir ?? path.join(tempRoot, 'projects')) : null
  // GUI advert/token 与 helper 发现目录必须同源；显式配置优先，最后才派生隔离默认值。
  // 隔离实例**不继承**外面 shell 的 NOMI_CAPABILITY_DIR（它可能指着别的实例甚至创作者的真目录）：只认显式配置，其余一律派生。
  // 非隔离（isolate:false，真实 profile）本来就不派生，继承靠 baseEnv 原样带进去。
  const capabilityDir = options.capabilityDir
    ?? extraEnv.NOMI_CAPABILITY_DIR
    ?? (isolate ? path.join(tempRoot, 'capability') : null)
  // isolate:false 用的就是真实 profile 与真实宿主配置（ui-driver / --real-connect 的既定设计），不动宿主变量。
  const hostConfigDir = isolate ? (options.hostConfigDir ?? path.join(tempRoot, 'host-config')) : null

  // 只建目录，**绝不清空**：不少走查会在起飞前往 projectsDir/settingsDir 里预埋工程或 catalog
  //（有的走查先写好 project.json 再启动）。启动器擅自 rm 会把它们的前置条件擦掉。
  // 想要干净 profile 的脚本自己在调用前 rmSync——语义留在看得见的地方。
  if (isolate) for (const dir of [userDataDir, settingsDir, projectsDir, capabilityDir]) fs.mkdirSync(dir, { recursive: true })
  if (isolate) prepareHostConfigDir(hostConfigDir, extraEnv)
  const shellHomeDir = isolate ? path.join(tempRoot, 'shell-home') : null
  if (shellHomeDir) fs.mkdirSync(shellHomeDir, { recursive: true })
  const credential = prepareCredentialSource({
    args: extraArgs, env: extraEnv, explicit: options.syntheticCredentialStorage,
    isolate, userDataDir, settingsDir,
  })
  if (isolate) prepareIsolatedCatalog(settingsDir, { testedCatalogVersion: options.testedCatalogVersion })

  // 主入口之前要加载的模块：开发版拼成 `-r` 对；打包版不认 `-r`，改走调试口（见 requireBeforePackagedMain）。
  const preMainArgs = [
    ...mainRequireArgs([TRASH_GUARD]),
    ...(options.initialLocalStorage ? prepareLocalStorageSeed(tempRoot, options.initialLocalStorage) : []),
    ...mainRequireArgs(mainRequire),
  ]
  // Assembly tests replace electron.launch and do not have a packaged main entry or inspector.
  // Keep the real packaged injection for every actual launch; only the explicit test hook skips
  // opening a debugger socket that the mock cannot service.
  if (allowUntrackedProcessForTest && !((process.env.VITEST || process.env.NODE_TEST_CONTEXT) && electron.launch.mock)) throw new Error('A mocked launcher is required')
  const trashCaller = projectsDir ? firstCallerOutside(fileURLToPath(import.meta.url)) : null
  const packagedPreMain = !isDevElectron && preMainArgs.length && !allowUntrackedProcessForTest
    ? { port: await freeLoopbackPort(), modules: preMainArgs.filter((_, index) => index % 2 === 1) }
    : null

  const launchOptions = {
    // 开发版省略路径才能让 Playwright 前置官方 ready loader；打包版自带入口，仍显式选择二进制。
    ...(!isDevElectron ? { executablePath } : {}),
    args: withLinuxNoSandbox(
      withPackagedPlaywrightOrigin([
        ...(isDevElectron ? ['-r', path.join(repoRoot, 'tests/ux/_playwrightReady.cjs'), ...preMainArgs] : []),
        ...(packagedPreMain ? [`--inspect-brk=127.0.0.1:${packagedPreMain.port}`] : []),
        ...(isDevElectron ? ['.'] : []),
        ...(userDataDir ? [`--user-data-dir=${userDataDir}`] : []),
        ...credential.args,
      ], !isDevElectron),
    ),
    cwd: repoRoot,
    // 网络闸仍只认原有显式夹具声明；凭据来源不授予出网或花钱许可。
    env: buildNomiLaunchEnv({
      extraEnv,
      userDataDir, settingsDir, projectsDir, capabilityDir, hostConfigDir, shellHomeDir,
      fixtureCredentials: options.syntheticCredentialStorage === true,
      requireSingleInstance: options.requireSingleInstance === true,
      foreground: Boolean(foreground),
    }),
    timeout,
  }

  launchOptions.env = { ...launchOptions.env, ...Object.fromEntries(Object.entries(credential.env).filter(([key]) => key.startsWith('NOMI_WALK_CREDENTIAL_') || key === 'NOMI_E2E_SYNTHETIC_CREDENTIAL_STORAGE')) }

  // 主进程输出留底：窗口起不来时，真正的线索基本都在 stderr 里。
  const logTail = []
  const keepTail = (chunk) => {
    for (const line of String(chunk).split('\n')) {
      if (line.trim()) logTail.push(line)
    }
    // 400 行而不是 40：40 行只够回答「窗口为什么没起来」（失败就在最后几行）。
    // 一条**跑到半路才断言红**的旅程，线索在几十秒前的主进程日志里，40 行根本追不到。
    if (logTail.length > 400) logTail.splice(0, logTail.length - 400)
  }

  // 最后写入，不能从父进程或 options.env 继承任何删除许可。
  launchOptions.env.NOMI_WALK_TRASH_SCOPE = disposableTrashScope(trashCaller, projectsDir, tempRoot)
  const preMainInjection = packagedPreMain ? requireBeforePackagedMain({ ...packagedPreMain, timeout }) : null
  preMainInjection?.catch(() => undefined) // 下面等它；先挂上，免得 App 先起不来时报成未处理的拒绝

  let app
  try {
    app = await electron.launch(launchOptions)
  } catch (error) {
    cleanupTempRoot(tempRoot)
    throw new Error(diagnoseLaunchFailure(`Electron 起不来（electron.launch 失败/超时，${timeout}ms）`, name, error, logTail))
  }
  // 走查里直接写的 `await app.close()`（经这里起 App 的近 300 个文件）也走有上限的关闭：Playwright 的 close 要等子进程的标准输出 / 错误
  // 管道全关；Linux 上 Electron 的帮手进程继承了这两根管道，主进程退了它们还攥着，close 就永远不 resolve
  // （夜跑 run 40035294026：断言全过的 preview-export-busy / editing-real-user-pass 挂到 600 秒）。
  const rawClose = app.close.bind(app)
  app[RAW_CLOSE] = rawClose
  app.close = () => closeGuardedElectron(app, rawClose, GRACEFUL_CLOSE_BOUND_MS)
  const instanceRegistration = registerWalkProcess(app.process(), { worktree: repoRoot, name, allowUntrackedProcessForTest })
  const foregroundGuard = startMacForegroundGuard({ appPid: app.process()?.pid, foreground: Boolean(foreground) })
  const close = async ({ preserveProfile = false } = {}) => {
    try {
      foregroundGuard.sample('before-close')
      await closeNomiApp(app)
    } finally {
      foregroundGuard.stop('after-close')
      instanceRegistration.cleanup()
      if (!preserveProfile) cleanupTempRoot(tempRoot)
    }
  }
  const shutdown = () => close({ preserveProfile: true })

  if (launchOptions.env.NOMI_WALK_NET_LOG) {
    const stderr = app.process()?.stderr
    if (stderr) observeNetworkGuardStderr(app, stderr)
    else if (!allowUntrackedProcessForTest) {
      app[NETWORK_GUARD_LOG_FAILURE] = { kind: 'guard-error', layer: 'log-write', code: 'STDERR_UNAVAILABLE' }
      await close()
    }
  }

  if (preMainInjection) {
    try {
      await preMainInjection
    } catch (error) {
      await close()
      throw new Error(`[${name}] 打包形态没能在主入口之前装上 ${packagedPreMain.modules.join(', ')}：${error.message}`)
    }
  }

  try {
    app.process().stdout?.on('data', keepTail)
    app.process().stderr?.on('data', keepTail)
  } catch {
    // 拿不到子进程句柄不致命——只是报错时少了 stderr 尾巴。
  }

  // waitForWindow:false = 压根不开窗的用法（如 evals/verify-shot-smoke.mjs：只在主进程
  // app.evaluate 里解密+调模型）。这种脚本等 firstWindow 只会白等到超时。
  let win = null
  if (waitForWindow) {
    try {
      win = await app.firstWindow({ timeout })
    } catch (error) {
      // 两种失败形状都落这儿：等超时，以及 app 提前退出导致的 TargetClosedError
      //（单实例锁没抢到就是后者——主进程自己 quit 了）。诊断是同一套。
      await close()
      throw new Error(diagnoseLaunchFailure(`等了 ${timeout}ms 没等到窗口`, name, error, logTail))
    }
    await win.waitForLoadState('domcontentloaded')
    // 走查里命令卡一律不按「运行」（要按的先逐字写明）：闸装在这里，哪个脚本都绕不过。
    await installCommandCardGuard(win)
    // 这里原先等过一次启动路由改写（09-12「热启动时 browserWindow 句柄随页面导航失效」）。那个归因不成立：
    // `app.browserWindow(win)` 的句柄活在主进程，不绑页面上下文。当时那句「Execution context was destroyed」
    // 与 10-18 起打包冒烟的间歇红是同一类——主进程正忙时 Playwright 的 evaluate 结果被 GC 收掉
    // （"Promise was collected" 被改写成导航报错），已在共享边界修掉：patches/playwright-core@1.66.0.patch，
    // 回归见 tests/ux/playwright-main-evaluate.e2e.mjs。等路由只是挪了时机，按 P1 同批删掉。
    const viewportSize = options.viewportSize ?? ACCEPTANCE_VIEWPORT
    const browserWindow = await app.browserWindow(win)
    let actualViewport
    try {
      const expected = await resizeWalkContent(browserWindow, win, viewportSize, options.nativeWindow)
      actualViewport = await win.evaluate(() => ({ width: innerWidth, height: innerHeight }))
      if (actualViewport.width !== expected.width || actualViewport.height !== expected.height) {
        throw new Error(`Acceptance viewport mismatch: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actualViewport)}`)
      }
    } catch (error) {
      await close()
      throw error
    }
    console.log('[walkthrough] content viewport', JSON.stringify(actualViewport))
    // Optional test observer owns measurement; installed before caller setup/actions.
    try {
      if (options.observeWindow) await options.observeWindow(win)
    } catch (error) {
      await close()
      throw error
    }
    if (options.initialLocalStorage) {
      const missing = await win.evaluate((keys) => keys.filter((key) => localStorage.getItem(key) === null), Object.keys(options.initialLocalStorage))
      if (missing.length) {
        await close()
        throw new Error(`initialLocalStorage was not seeded before the first document: ${missing.join(', ')}`)
      }
    }
    if (settleMs > 0) await win.waitForTimeout(settleMs)
    instrumentWalkWindow(win, name)
    let nextWindow = 1
    app.on('window', (page) => instrumentWalkWindow(page, `${name}-window-${++nextWindow}`))
  }


  return {
    app,
    win,
    tempRoot,
    userDataDir,
    settingsDir,
    projectsDir,
    capabilityDir,
    hostConfigDir,
    /** 主进程 stdout+stderr 的尾巴（最多 400 行）。断言红时给调用方看，不必只在启动失败时才有。 */
    mainLogTail: () => logTail.slice(),
    shutdown,
    close,
  }
}

/**
 * 说人话的失败报告：说清楚卡在哪、可能是什么、下一步敲什么。
 *
 * 注意排序：单实例锁那条**已经被启动器强制解掉了**，所以它不再是首要嫌疑——
 * 把它排第一会把人往错方向带。真实剩下的头号原因是构建产物过期。
 */
export function diagnoseLaunchFailure(headline, name, error, logTail) {
  const fullError = String(error?.message || error || '')
  // 用 Call log 作子进程输出的真源：electron.launch resolve 之前我们还拿不到
  // app.process()，此时 Playwright 只会把 stderr 收在这一段。原始错误摘要仍去掉
  // Call log，避免与下面已清洗的主进程尾巴重复。
  const callLogMarker = '\nCall log:'
  const callLogIndex = fullError.indexOf(callLogMarker)
  const raw = (callLogIndex >= 0 ? fullError.slice(0, callLogIndex) : fullError).trim()
  const playwrightProcessOutput = callLogIndex >= 0
    ? fullError.slice(callLogIndex + callLogMarker.length)
    : fullError
  // launch 本身就失败时我们还没拿到子进程句柄，logTail 是空的；但 Playwright 自己把主进程
  // stderr 收进了错误文本（`[pid=123][err] ...`）——从那儿捞出来，别对着空手说「没有输出」。
  const observedOutput = logTail.length
    ? logTail
    : playwrightProcessOutput
        .split('\n')
        .filter((line) => /^\s*-?\s*\[pid=\d+\]\[err\]/.test(line))
        .map((line) => line.replace(/^\s*-?\s*\[pid=\d+\]\[err\]\s?/, ''))
  const tail = observedOutput
    .filter((line) => line.trim() && !/Debugger (listening|attached)|inspector|DevTools listening|Waiting for the debugger/i.test(line))
    .slice(-20)

  const lines = [
    '',
    `❌ Nomi 走查启动失败（${name}）：${headline}`,
    '',
    '按可能性排查：',
    '  1) 构建产物过期 —— 走查跑的是 dist-electron 的产物，不是源码。改完代码没重新构建，',
    '     或主进程启动时就抛错，都会长这样。→ pnpm run build 后重跑。',
    '  2) 主进程启动即退/崩溃 —— 看下面那几行主进程输出，真正的线索基本都在那儿。',
    '  3) 单实例锁 —— 启动器默认允许多实例；显式要求真实锁的走查必须独占自己的隔离 profile；',
    '     只有当别的进程正占着同一个 --user-data-dir 时才可能重新出现。',
    '',
  ]
  if (tail.length) {
    lines.push('主进程最后几行输出：', ...tail.map((l) => `  │ ${l}`), '')
  } else {
    lines.push('（启动器未捕获到主进程输出；这不能证明进程未启动，仍需结合系统进程或采样确认。）', '')
  }
  lines.push(`原始错误：${raw}`)
  return lines.join('\n')
}

const NETWORK_GUARD_LOG_FAILURE = Symbol('nomi.networkGuardLogFailure')

export function networkGuardLogFailure(app) {
  return app?.[NETWORK_GUARD_LOG_FAILURE] ?? null
}

/** Read complete stderr lines and keep the first guard error outside the rolling diagnostics. */
export function observeNetworkGuardStderr(app, stderr) {
  const reader = createInterface({ input: stderr, crlfDelay: Infinity })
  reader.on('line', (line) => {
    if (networkGuardLogFailure(app) || !line.startsWith('{"kind":"guard-error"')) return
    try {
      const { kind, layer, code } = JSON.parse(line)
      if (kind === 'guard-error' && layer === 'log-write') app[NETWORK_GUARD_LOG_FAILURE] = { kind, layer, code }
    } catch { /* Unrelated or malformed stderr line. */ }
  })
  reader.on('error', () => {
    app[NETWORK_GUARD_LOG_FAILURE] ??= { kind: 'guard-error', layer: 'log-write', code: 'STDERR_UNAVAILABLE' }
  })
}

async function closeGuardedElectron(app, close, boundMs) {
  await closeElectronWithin(app, close, boundMs)
  const fault = networkGuardLogFailure(app)
  if (fault) throw new Error('Walkthrough network guard log is incomplete (' + fault.code + ')')
}

const RAW_CLOSE = Symbol('nomi.rawElectronClose')
/** 走查自己 `app.close()` 时等优雅退出的上限：产品的退出收尾自己最多 3 秒（electron/quitTeardown.ts），这里留足余量。 */
export const GRACEFUL_CLOSE_BOUND_MS = 15_000

/** 这个进程此刻的全部子孙 pid（POSIX）。主进程一退，子孙就被过继给 init，再按父子关系就找不到了——所以要在关之前拍。 */
export function descendantPids(rootPid, list = process.platform === 'win32' ? null : () => execFileSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8' })) {
  if (!rootPid || !list) return []
  let out
  try { out = list() } catch { return [] }
  const children = new Map()
  for (const line of out.split('\n')) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number)
    if (!pid) continue
    if (!children.has(ppid)) children.set(ppid, [])
    children.get(ppid).push(pid)
  }
  const found = []
  const stack = [rootPid]
  while (stack.length) {
    for (const child of children.get(stack.pop()) ?? []) { found.push(child); stack.push(child) }
  }
  return found
}

/** 这些 pid 里此刻还活着的。僵尸不算：它已经退出，只是还没被收尸，不会再写任何东西。 */
export function livePids(pids, list = process.platform === 'win32' ? null : (ids) => execFileSync('ps', ['-o', 'pid=,stat=', '-p', ids.join(',')], { encoding: 'utf8' })) {
  if (pids.length === 0) return []
  if (!list) {
    return pids.filter((pid) => { try { process.kill(pid, 0); return true } catch (error) { return error.code === 'EPERM' } })
  }
  let out
  try { out = list(pids) } catch (error) {
    // ps 一个都没找到时退出码是 1、输出为空；别的失败（ps 不在等）不能当成「都退了」。
    if (error?.status === 1 && !String(error.stdout ?? '').trim()) return []
    throw error
  }
  const alive = new Set()
  for (const line of out.split('\n')) {
    const [pid, stat = ''] = line.trim().split(/\s+/)
    if (pid && !stat.startsWith('Z')) alive.add(Number(pid))
  }
  return pids.filter((pid) => alive.has(pid))
}

/** 这个进程此刻开着的、在 dir 底下的文件（Linux 读 /proc，macOS 用 lsof；拿不到就是空表）。 */
export function openFilesUnder(pid, dir) {
  // lsof / proc 报的是解过链接的真路径（macOS 的临时区 /var → /private/var），两种写法都认。
  let real = dir
  try { real = fs.realpathSync(dir) } catch { /* 目录已不在 */ }
  const inside = (file) => [dir, real].some((root) => file === root || file.startsWith(`${root}${path.sep}`))
  try {
    if (process.platform === 'linux') {
      const fdDir = `/proc/${pid}/fd`
      return [...new Set(fs.readdirSync(fdDir).map((fd) => { try { return fs.readlinkSync(path.join(fdDir, fd)) } catch { return '' } }).filter(inside))]
    }
    if (process.platform === 'darwin') {
      const out = execFileSync('lsof', ['-Fn', '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      return [...new Set(out.split('\n').filter((line) => line.startsWith('n')).map((line) => line.slice(1)).filter(inside))]
    }
  } catch { /* 进程刚退或没权限：列不出 */ }
  return []
}

function commandOf(pid) {
  try { return execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).trim().slice(0, 160) } catch { return '?' }
}

/**
 * 等关之前拍下的进程树（主进程 + 子孙）全部退出，按 pid 查，最多等 boundMs。
 * 返回到上限还活着的那些：pid、命令行、它此刻开着的 watchDir 底下的文件。空表 = 都退了。
 * 用在删目录之前：还有进程在往里写，删了也会被写回来。
 */
export async function waitForProcessTreeExit(pids, { boundMs, watchDir, pollMs = 100 } = {}) {
  const deadline = Date.now() + boundMs
  let alive = livePids([...new Set(pids.filter(Boolean))])
  while (alive.length > 0 && Date.now() < deadline) {
    await sleep(pollMs)
    alive = livePids(alive)
  }
  return alive.map((pid) => ({ pid, command: commandOf(pid), files: watchDir ? openFilesUnder(pid, watchDir) : [] }))
}

/**
 * 关掉一个 Electron，保证一定往下走：优雅关闭最多等 boundMs；过了就 SIGKILL 它和关之前拍下的子孙进程
 * （只动这一棵树，不按名字杀），再放掉它的标准输入 / 输出 / 错误管道和进程句柄——Linux 上帮手进程攥着的管道
 * 不放，走查进程自己也退不出去。
 */
export async function closeElectronWithin(app, rawClose, boundMs) {
  // 已经关过的 app（走查先 `app.close()`、再调启动器的 `close()` / `closeNomiApp`）：Playwright 的 process() 这时会抛
  // 「Cannot read properties of undefined (reading '_object')」——句柄早没了，也就没有树可拍，照样把 close 再走一遍。
  let child
  try { child = app.process?.() } catch { child = undefined }
  const tree = child?.pid ? descendantPids(child.pid) : []
  let closed = false
  // 先关好就撤掉计时器，否则 Node 会一直等到整段退出期限耗完。
  const deadline = new AbortController()
  await Promise.race([
    Promise.resolve().then(rawClose).then(() => { closed = true }).catch(() => undefined),
    sleep(boundMs, undefined, { signal: deadline.signal }),
  ]).finally(() => deadline.abort())
  if (closed) return
  // 留痕：优雅关闭没在上限内完成（产品退出卡住，或帮手进程攥着管道）——强杀不是静默的。
  console.warn(`[launchNomiApp] app.close() 等满 ${boundMs}ms 没结束，按进程树强杀 pid=${child?.pid ?? '?'}（子孙 ${tree.length} 个）`)
  if (process.platform === 'win32' && child?.pid) {
    try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }) } catch { /* 已经没了 */ }
  } else {
    for (const pid of [child?.pid, ...tree]) {
      if (!pid) continue
      try { process.kill(pid, 'SIGKILL') } catch { /* 已经没了 */ }
    }
  }
  for (const stream of [child?.stdin, child?.stdout, child?.stderr]) {
    try { stream?.destroy() } catch { /* 已经关了 */ }
  }
  try { child?.unref() } catch { /* 没有句柄 */ }
  await sleep(100)
}

/**
 * 收尾。electron teardown 在部分环境会 hang（app.close() 永不 resolve），串跑时会把整条卡死，
 * 故给 3s 兜底：尽量清干净，但保证一定往下走（不在乎优雅退出的场合用它；要等产品自己收尾的走查直接 app.close()）。
 */
export async function closeNomiApp(app) {
  if (!app) return
  await closeGuardedElectron(app, app[RAW_CLOSE] ?? (() => app.close()), 3000)
}

/**
 * 给隔离 profile 备好「这几家各有一把可用的测试 key」：先起一次 App，经产品自己的保存口把占位 key 存成密文，
 * 调用方再用同一组 options 正式起 App；断网保存也启用，不再手工修改保存口的结果。
 * 只给隔离目录里的非秘密测试 key 用，密文由产品自己写。
 */
export async function seedSavedFixtureCredentials(options, vendorKeys, apiKey = 'nomi-e2e-placeholder') {
  // 两次起 App 必须同一组目录：密文由 userDataDir 里的加密身份解（Windows 的 DPAPI 密钥只在它的 Local State 里）。
  if (options.syntheticCredentialStorage !== true || !options.settingsDir || !options.userDataDir) {
    throw new Error('seedSavedFixtureCredentials 只给隔离目录里的非秘密测试 key 用：要显式 syntheticCredentialStorage: true、settingsDir 和 userDataDir')
  }
  const { app, win } = await launchNomiApp({ ...options, name: `${options.name ?? 'nomi-walk'}-seed-credentials`, settleMs: 0 })
  try {
    for (const vendorKey of vendorKeys) {
      await win.evaluate(({ key, value }) => window.nomiDesktop.modelCatalog.upsertVendorApiKey(key, { apiKey: value, enabled: true }), { key: vendorKey, value: apiKey })
    }
  } finally {
    await app.close()
  }
  const catalogPath = path.join(options.settingsDir, 'model-catalog.json')
  const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'))
  for (const vendorKey of vendorKeys) {
    const record = catalog.apiKeysByVendor?.[vendorKey]
    if (!record?.apiKey || record.enc !== 'safeStorage') throw new Error(`${vendorKey} 的测试 key 没以密文落盘（保存口没写下它）`)
    const vendor = catalog.vendors?.find((item) => item.key === vendorKey)
    if (!record.enabled || !vendor?.enabled) throw new Error(`${vendorKey} 保存后没有启用`)
  }
}
