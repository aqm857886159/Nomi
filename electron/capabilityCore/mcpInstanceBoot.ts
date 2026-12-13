// Bare Node bootstrap shared by the stdio launcher and the HTTP forwarder.
//
// **库指纹握手**（2026-08-18 §P3-F）：发现实例后不再「谁写了就连谁」。读广告（instanceAdvert 校验）后按 verdict
// 分诊：库匹配 + 活 + 心跳新鲜 → 连（happy path）；库不匹配/心跳陈旧/旧版 v1 → **快速失败**（≤10s，给人话，绝不
// 静默串到别人的库）；进程死/没广告 → 冷启（唯一还走满 60s 的路）。这台机器上真有并发会话依赖 ~/.nomi 里的活
// 广告，本模块的隔离与快速失败就是为了杜绝 2026-08-17 那次「我的项目连进走查库」。
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { capabilityCoreDir, MCP_CLIENT_PROOF_ENV, CODEX_WRITES_PROOF_ENV, readToken } from './security'
import { redactKernel } from '../shared/redaction/redactKernel'
import { normalizeDesktopLocale, type DesktopLocale } from '../desktopLocale'
import { readPersistedLocale } from '../settings/localePreference'
import {
  instanceAdvertFileName,
  parseAdvert,
  validateAdvert,
  type AdvertVerdict,
  type InstanceAdvertisement,
} from './instanceAdvert'
const PROJECTS_DIR_ENV = 'NOMI_PROJECTS_DIR'
const SETTINGS_DIR_ENV = 'NOMI_SETTINGS_DIR'
const APP_COMMAND_ENV = 'NOMI_MCP_APP_COMMAND'
const APP_ARGS_ENV = 'NOMI_MCP_APP_ARGS'
const BACKGROUND_LAUNCH_ENV = 'NOMI_LAUNCH_BACKGROUND'
const BOOT_TIMEOUT_MS = 60_000
// 快速失败预算（§P3-F 承诺）：库不匹配/陈旧/旧版这类「已知连不上」必须在此预算内报人话，绝不拖到 60s 盲等。
// 实现上在**冷启前**同步命中即抛（毫秒级 ≪ 预算），远快于它；此常量既是文档也是并发用例断言的上界。
export const FAST_FAIL_BUDGET_MS = 10_000

/**
 * 这个 launcher 期望连的项目库根，尽 bare-Node 所能与 runtimePaths.getProjectLocationState 同序推导：
 *   · NOMI_PROJECTS_DIR（环境覆盖）→ 确切期望库，返回 { root, isDefault:false }，读命名空间文件、做库全等校验；
 *   · 否则 NOMI_SETTINGS_DIR 下 project-location.json 的自定义根（若该 env 在）→ 同上；
 *   · 都没有 → 默认库：bare-Node 算不出 documents 下的默认绝对路径，返回 { root:null, isDefault:true }，读默认
 *     instance.json，靠命名空间隔离（只有 default-source app 会写它）兜底，跳过库全等。
 * 返回 root=null 表示「默认库、无法算出确切绝对路径」（交给 validateAdvert 的 null 语义）。
 */
function expectedLibrary(): { root: string | null; isDefault: boolean } {
  const envRoot = String(process.env[PROJECTS_DIR_ENV] || '').trim()
  if (envRoot) return { root: envRoot, isDefault: false }
  const settingsDir = String(process.env[SETTINGS_DIR_ENV] || '').trim()
  if (settingsDir) {
    try {
      const stored = JSON.parse(fs.readFileSync(path.join(settingsDir, 'project-location.json'), 'utf8')) as {
        projectsRoot?: unknown
      }
      const custom = typeof stored.projectsRoot === 'string' ? stored.projectsRoot.trim() : ''
      if (custom) return { root: custom, isDefault: false }
    } catch {
      /* 无自定义根设置 → 落默认 */
    }
  }
  return { root: null, isDefault: true }
}

/** 期望库对应的广告文件绝对路径（默认库 → instance.json；自定义库 → instance-<hash>.json）。 */
function advertPath(library: { root: string | null; isDefault: boolean }): string {
  return path.join(capabilityCoreDir(), instanceAdvertFileName(library.root ?? '', library.isDefault))
}

/** 读并校验广告 → verdict（happy path=match）。文件缺失/坏 → malformed。 */
function readAdvertVerdict(library: { root: string | null; isDefault: boolean }): AdvertVerdict {
  let raw: string
  try {
    raw = fs.readFileSync(advertPath(library), 'utf8')
  } catch {
    return { kind: 'malformed' }
  }
  let parsed: Partial<InstanceAdvertisement> | null
  try {
    parsed = parseAdvert(JSON.parse(raw))
  } catch {
    return { kind: 'malformed' }
  }
  return validateAdvert(parsed, library.root)
}

/** happy-path 探测：仅当 verdict=match 时返回可连实例，否则 null（分诊/快速失败交给 ensureLiveInstance）。 */
export function readLiveInstance(): InstanceAdvertisement | null {
  const verdict = readAdvertVerdict(expectedLibrary())
  return verdict.kind === 'match' ? verdict.instance : null
}

function localized(zh: string, en: string): string {
  return resolveLauncherLocale() === 'en' ? en : zh
}

/** Keep diagnostics small and redact before truncating model-visible text. */
function startupError(zh: string, en: string, diagnostic = ''): Error {
  const detail = redactKernel(diagnostic, {
    secrets: [process.env[MCP_CLIENT_PROOF_ENV] ?? '', process.env[CODEX_WRITES_PROOF_ENV] ?? '', readToken() ?? ''],
  })
    .replace(/\p{Cc}+/gu, ' ').trim().slice(0, 400)
  return new Error(localized(zh, en) + (detail ? ' ' + detail : ''))
}

function fastFailMessage(verdict: AdvertVerdict, expectedRoot: string | null): string | null {
  switch (verdict.kind) {
    case 'mismatch':
      if (resolveLauncherLocale() === 'en') {
        return `Nomi serves a different project library (${verdict.instance.projectsRoot}, expected ${expectedRoot ?? 'default'}). Restart Nomi or close the other session and retry.`
      }
      return [
        'Nomi 连到的不是你的项目库。',
        `这个 Nomi 实例服务的库：${verdict.instance.projectsRoot}`,
        `你这个客户端要用的库：${expectedRoot ?? '（默认库）'}`,
        '两条出路：① 重启 Nomi（让它挂回你的库）；② 关掉正占用它的另一个会话/走查窗口，再重试。',
      ].join('\n')
    case 'stale':
      if (resolveLauncherLocale() === 'en') return 'Nomi stopped responding. Restart Nomi and retry.'
      return [
        'Nomi 实例失联了（进程还在但已停止心跳，可能卡死或挂起）。',
        '请重启 Nomi 后重试。',
      ].join('\n')
    case 'legacy':
      return localized('Nomi 实例信息是旧版格式，重启 Nomi 后重试。', 'Nomi is using an outdated instance record. Restart Nomi and retry.')
    default:
      return null
  }
}

function appArgs(): string[] {
  try {
    const value = JSON.parse(String(process.env[APP_ARGS_ENV] || '[]'))
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

// 一次拉起的 Nomi 子进程及其生命周期。launcher 不拥有「Nomi 是否活着」——广告才是真相；这里只记「我拉起的那个
// 进程现在什么状态」，让 ensureLiveInstance 能在它退出（崩溃 / 闲置自退 / 退出中）后重新拉起，而不是白等。
type BootedApp = {
  child: ChildProcess
  /** 本次拉起后是否见过它的广告 match：见过 + 现在没广告 = 它在退出中（清广告先于进程结束）。 */
  sawLive: boolean
  exit: { code: number | null; signal: NodeJS.Signals | null } | null
  failure: string
  stderr: string
}
let booted: BootedApp | null = null
let lastSpawnAt = 0
let spawnsSinceLive = 0
let failedExitsSinceLive = 0
let circuitError: Error | undefined
let circuitOpenedAt = 0

// 退出中的实例（广告已清、进程还拖着）最多等这么久；超过算失联，不再白等 60s。
const EXITING_WAIT_MS = 15_000
// 连续这么多次「拉起即非零退出」（从未 match）→ 熔断冷却；冷却后可重新探测，不永久锁死。
const MAX_FAILED_EXITS = 3
const CIRCUIT_COOLDOWN_MS = 30_000
const RESPAWN_BACKOFF_MS = [0, 1_000, 2_000]

function bootedAlive(app: BootedApp | null): boolean {
  return Boolean(app && app.exit === null && app.child.exitCode === null && app.child.signalCode === null)
}

function spawnNomi(): BootedApp {
  const command = String(process.env[APP_COMMAND_ENV] || '').trim()
  if (!command) throw startupError('启动命令缺失，请在 Nomi 设置中重新连接客户端。', 'Nomi MCP launcher is missing its app command. Reconnect this client in Nomi settings.')
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  for (const key of Object.keys(env)) {
    if (key.startsWith('NOMI_MCP_') && key !== 'NOMI_MCP_HTTP_PORT') delete env[key]
  }
  env[BACKGROUND_LAUNCH_ENV] = '1'
  const child = spawn(command, appArgs(), { env, stdio: ['ignore', 'ignore', 'pipe'] })
  const app: BootedApp = { child, sawLive: false, exit: null, failure: '', stderr: '' }
  // Drain the pipe for the lifetime of the child. Keep only the bounded startup prefix.
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    if (!app.sawLive && app.stderr.length < 4096) app.stderr += chunk.slice(0, 4096 - app.stderr.length)
  })
  const reportFailure = (error: Error) => { app.failure = error.message }
  child.stderr.on('error', reportFailure)
  child.on('error', reportFailure)
  app.child.on('exit', (code, signal) => {
    // Another MCP helper may have won Nomi's single-instance race. Its sibling exits normally
    // before the winning process advertises RPC, so keep polling instead of failing this client.
    app.exit = { code, signal }
    // Count real exits once, never once per waiter. A previously healthy process can be restarted.
    if (booted !== app || app.sawLive || (code === 0 && !signal)) return
    failedExitsSinceLive += 1
    if (failedExitsSinceLive >= MAX_FAILED_EXITS) {
      circuitOpenedAt = Date.now()
      circuitError = startupError(
        `Nomi 连续 ${MAX_FAILED_EXITS} 次启动失败。请手动打开 Nomi 后重试。`,
        `Nomi failed to start after ${MAX_FAILED_EXITS} attempts. Open Nomi manually and retry.`,
        `code=${code} signal=${signal} ${app.stderr}`,
      )
    }
  })
  booted = app
  lastSpawnAt = Date.now()
  spawnsSinceLive += 1
  return app
}

function resetBootCircuit(): void {
  circuitError = undefined
  circuitOpenedAt = 0
  spawnsSinceLive = 0
  failedExitsSinceLive = 0
}

/**
 * 没有活广告时：我拉起的子进程不在跑 → 重新拉起（间隔退避，避免输掉单实例竞争的兄弟进程被空转重拉）。
 * 同步判定 + 模块级状态 = 同一 launcher 内并发调用天然单飞。返回 void；启动失败直接抛人话。
 */
function respawnIfNeeded(spawnsInCall: { count: number }): void {
  if (bootedAlive(booted)) return
  if (circuitError) {
    if (Date.now() - circuitOpenedAt < CIRCUIT_COOLDOWN_MS) throw circuitError
    resetBootCircuit()
  }
  // A clean exit (code 0, no signal) means another helper may have won the single-instance race.
  // Never permanently lock out future ensureLiveInstance() calls after clean exits once backoff elapses.
  if (spawnsSinceLive >= MAX_FAILED_EXITS) {
    if (failedExitsSinceLive > 0 || spawnsInCall.count >= MAX_FAILED_EXITS) return
    if (Date.now() - lastSpawnAt < RESPAWN_BACKOFF_MS[RESPAWN_BACKOFF_MS.length - 1]) return
    spawnsSinceLive = 0
  }
  const wait = RESPAWN_BACKOFF_MS[Math.min(spawnsSinceLive, RESPAWN_BACKOFF_MS.length - 1)]
  if (Date.now() - lastSpawnAt < wait) return
  spawnNomi()
  spawnsInCall.count += 1
}

export function pinnedMcpLocale(): DesktopLocale | undefined {
  const override = process.env.NOMI_MCP_LOCALE?.trim()
  return override ? normalizeDesktopLocale(override) : undefined
}

/** One cache per stdio connection. Share in-flight queries and ignore late replies from a replaced GUI. */
export function createLauncherLocale<T extends Pick<InstanceAdvertisement, 'pid' | 'port' | 'startedAt'>>(
  query: (instance: T) => Promise<unknown>, now = Date.now,
) {
  let locale = resolveLauncherLocale()
  let current: { key: string; expiry: number; pending: Promise<void> } | undefined
  function refresh(instance: T) {
    if (pinnedMcpLocale()) return
    const key = [instance.pid, instance.port, instance.startedAt].join(':')
    if (current?.key === key && current.expiry > now()) return current.pending
    const pending = query(instance).then(result => {
      if (current?.pending !== pending || !result || typeof result !== 'object') return
      if ('locale' in result && typeof result.locale === 'string') locale = normalizeDesktopLocale(result.locale)
    }).catch(() => {
      // Older or temporarily unavailable GUI. Keep the last known preference.
    }).finally(() => {
      if (current?.pending === pending) current.expiry = now() + 5_000
    })
    current = { key, expiry: Infinity, pending }
    return pending
  }
  return { refresh, get: () => pinnedMcpLocale() ?? locale }
}

// 结果/进度文案 locale：bare-Node launcher 优先读 GUI 写入的 preferences.language；Nomi 未运行或偏好缺失时
// 才读系统 locale。provider 可注入（单测），并保留 zh-CN 作为无信号兜底。
export function resolveLauncherLocale(
  readSystemLocale: () => string = () => Intl.DateTimeFormat().resolvedOptions().locale,
  readPreference: () => DesktopLocale | null = () => readPersistedLocale(),
): DesktopLocale {
  const pinned = pinnedMcpLocale()
  if (pinned) return pinned
  try {
    const preferred = readPreference()
    if (preferred) return preferred
  } catch {
    // A corrupt/unavailable preference must not prevent the OS fallback.
  }
  try {
    return normalizeDesktopLocale(readSystemLocale())
  } catch {
    return 'zh-CN'
  }
}

const delay = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve) => {
  if (signal?.aborted) { resolve(); return }
  const onAbort = () => { clearTimeout(timer); resolve() }
  const timer = setTimeout(() => {
    signal?.removeEventListener('abort', onAbort)
    resolve()
  }, ms)
  signal?.addEventListener('abort', onAbort, { once: true })
})

/**
 * 找到可连实例，或按 verdict 快速失败/冷启：
 *   · match → 直接连。
 *   · mismatch / stale / legacy → 立刻抛人话（同步命中，远快于 FAST_FAIL_MS），绝不盲等、绝不串库。
 *   · dead / malformed → 没有活实例，走（重）拉起：循环里每一轮都看「我拉起的子进程还活着吗」——退了（崩溃 / 闲置
 *     10 分钟自退 / 输掉单实例竞争）就重新拉起；还在拖着退出（广告已清、进程未结束）就等它结束再拉起，不白等 60s。
 *     轮询期间若冒出 mismatch/stale/legacy（并发会话抢注）也即时快速失败。
 */
export async function ensureLiveInstance(
  signal?: AbortSignal,
  /** 刚被「连接被拒」证伪的实例：广告还在、pid 看着还活（Linux/macOS 上被杀未回收的僵尸进程 kill(pid,0) 仍成功），但端口已无人监听。 */
  refused?: InstanceAdvertisement,
  ready: (instance: InstanceAdvertisement) => boolean = () => true,
): Promise<InstanceAdvertisement> {
  const aborted = () => (signal?.reason instanceof Error ? signal.reason : new Error('MCP request cancelled'))
  if (signal?.aborted) throw aborted()
  const library = expectedLibrary()
  const deadline = Date.now() + BOOT_TIMEOUT_MS
  let exitingSince = 0
  let readySince = 0
  let attempted = false
  const spawnsInCall = { count: 0 }
  for (;;) {
    if (signal?.aborted) throw aborted()
    const verdict = readAdvertVerdict(library)
    const isRefused = verdict.kind === 'match' && refused !== undefined
      && verdict.instance.pid === refused.pid && verdict.instance.port === refused.port
    if (verdict.kind === 'match' && !isRefused) {
      // The RPC advert can precede HTTP readiness. Never spawn a competing process in this gap.
      if (!ready(verdict.instance)) {
        readySince ||= Date.now()
        if (Date.now() >= Math.min(deadline, readySince + FAST_FAIL_BUDGET_MS)) throw startupError('Nomi 的 HTTP 服务未就绪，请重启 Nomi 后重试。', 'The Nomi HTTP service is unavailable. Restart Nomi and retry.')
        await delay(200, signal)
        continue
      }
      if (booted) {
        booted.sawLive = true
        booted.stderr = ''
        booted.failure = ''
      }
      resetBootCircuit()
      return verdict.instance
    }
    readySince = 0
    const fastFail = fastFailMessage(verdict, library.root)
    if (fastFail) throw new Error(fastFail) // 库不匹配/陈旧/旧版：别串库、别盲等，立即人话失败（含冷启途中并发抢注）
    if (booted?.failure) throw startupError('Nomi 启动失败，请重新连接客户端。', 'Nomi failed to launch. Reconnect this client.', booted.failure)
    if (attempted && Date.now() >= deadline) break
    attempted = true
    if (booted && bootedAlive(booted) && (booted.sawLive || isRefused)) {
      // 见过它活、现在没广告：它在退出中。等它结束（下一轮就会重拉），但不无限等。
      exitingSince ||= Date.now()
      if (Date.now() - exitingSince > EXITING_WAIT_MS) {
        throw startupError('Nomi 已停止服务但进程尚未退出。请结束 Nomi 后重试。', 'Nomi stopped serving but has not exited. Quit Nomi and retry.')
      }
    } else {
      exitingSince = 0
      respawnIfNeeded(spawnsInCall)
    }
    await delay(200, signal)
  }
  if (bootedAlive(booted)) {
    throw startupError('Nomi 在 60 秒内未就绪，请稍后重试。', 'Nomi did not become ready within 60 seconds. Retry later.', booted?.stderr)
  }
  throw startupError('Nomi 在 60 秒内未能启动，请手动打开后重试。', 'Nomi failed to start within 60 seconds. Open Nomi manually and retry.', booted?.stderr)
}

export function stopTestInstance(): void {
  if (process.env.NOMI_MCP_EXIT_BOOTSTRAPPED_APP === '1' && bootedAlive(booted)) {
    try { booted?.child.kill('SIGTERM') } catch { /* best effort test cleanup */ }
  }
}

export function isConnectionRefused(error: unknown): boolean {
  const cause = error instanceof Error ? (error.cause as { code?: unknown; errors?: Array<{ code?: unknown }> } | undefined) : undefined
  return (error as NodeJS.ErrnoException | null)?.code === 'ECONNREFUSED' || cause?.code === 'ECONNREFUSED' || Boolean(cause?.errors?.some((item) => item?.code === 'ECONNREFUSED'))
}
