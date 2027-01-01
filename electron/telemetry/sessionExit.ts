import fs from 'node:fs'
import path from 'node:path'
import { readJsonFile, writeJsonFileAtomic } from '../jsonFile'
import { getSettingsRoot } from '../settings/settingsRoot'
import { registerQuitDrain } from '../quitTeardown'
import { isDesktopMainLaunch, type ProcessLaunchInput } from '../productionRun/desktopLaunchIntent'
import { logWarn } from '../logging/logger'
import { LAST_EXIT_VALUES, STARTUP_STAGES, type LastExit, type StartupStage } from '../shared/contracts/telemetry'

// 「上一次是怎么结束的、走到了哪一步」的唯一来源（2026-11-13；启动分步 2027-01-01）。
//
// 一次会话的结局只有下一次启动才知道：本次启动先读上一次留下的标记，再把自己记成 running；
// 会话里出了事就把标记改成出了什么事；正常退出（退出流程 `quitTeardown` 跑到这一步）且没出过事才改成 clean。
// 进程被强退 / 断电 / 主进程直接崩掉 → 标记停在 running → 下次读到的就是 abnormal。
// 一次会话里出过崩溃又正常退出的，记出过的那件事（问的是「这次会话有没有出事」，不是「最后一下怎么关的」）。
//
//
// 死掉的进程写不了遗言，只能一路走一路记：拿到单实例锁就写（那时还没 ready，读不了遥测开关），之后窗口建好、
// 画面出来各记一步。开关要到 `settle` 才知道：关着就删掉标记、之后什么都不写。标记里只有两个闭合值，
// 没有时间、路径或任何内容。
// 主进程的崩溃日志（`crashLog.ts`）是另一件事：它写本机诊断，这里只为上传事件留一个闭合值，两边各自独立。

const FILE = 'telemetry-session-state.json'
const LAST_EXIT_SET: ReadonlySet<string> = new Set(LAST_EXIT_VALUES)
/** 会话进行中；下次启动读到它 = 没走到正常退出。 */
const RUNNING = 'running'
/** 窗口无响应期间先记成这个；恢复响应改回 running；无响应时被强退，下次就读到它。 */
const PENDING_UNRESPONSIVE: LastExit = 'unresponsive-killed'

type Listenable = { on(event: string, listener: (...args: unknown[]) => void): unknown }
type WindowLike = Listenable

export type PreviousSession = {
  lastExit: LastExit
  /** 上一次最远走到哪一步；没有标记、或标记是不分步的老版本写的 = null。 */
  stage: StartupStage | null
}
export type SessionExitTracking = {
  previous: PreviousSession
  /** 启动流程自己抛错、接着要正常退出：记成出过事，别让退出那一步写成 clean。 */
  startupFailed(): void
  /** 遥测开关读得到了。关着 = 删标记、之后什么都不写，上一次按不知道算。 */
  settle(enabled: boolean): PreviousSession
}

export type SessionExitDeps = {
  markerPath: string
  app: Listenable
  process: Listenable
  /** 正常退出时调一次 finish。生产里经退出流程唯一的主人 `quitTeardown` 登记（不自己订 will-quit）。 */
  onQuit: (finish: () => void) => void
}

const RENDERER_REASON: Record<string, LastExit> = {
  crashed: 'renderer-crashed',
  oom: 'renderer-oom',
  killed: 'renderer-killed',
  'abnormal-exit': 'renderer-abnormal-exit',
  'launch-failed': 'renderer-launch-failed',
  'integrity-failure': 'renderer-integrity-failure',
  'memory-eviction': 'renderer-memory-eviction',
}

/** Electron `render-process-gone` 的 reason → 闭合值；正常退出不算事，认不出的归 renderer-other。 */
export function lastExitOfRendererGone(reason: unknown): LastExit | null {
  if (reason === 'clean-exit') return null
  return (typeof reason === 'string' && RENDERER_REASON[reason]) || 'renderer-other'
}

const UNKNOWN: PreviousSession = { lastExit: 'unknown', stage: null }

function readMarker(markerPath: string): PreviousSession {
  try {
    const raw = readJsonFile(markerPath) as { state?: unknown; stage?: unknown } | null
    if (!raw || typeof raw !== 'object') return UNKNOWN
    const lastExit = raw.state === RUNNING ? 'abnormal'
      : typeof raw.state === 'string' && LAST_EXIT_SET.has(raw.state) ? raw.state as LastExit : 'unknown'
    return { lastExit, stage: STARTUP_STAGES.find((stage) => stage === raw.stage) ?? null }
  } catch {
    return UNKNOWN
  }
}

/** 读出上一次的结局、记下本次「开窗前」、挂上监听。必须赶在任何窗口建出来之前调。 */
export function startSessionExitTracking(deps: SessionExitDeps): SessionExitTracking {
  const previous = readMarker(deps.markerPath)
  /** 本次会话目前的状态：running / 待定的无响应 / 出过的那件事。出过事之后不再被覆盖。 */
  let state: string = RUNNING
  /** 本次最远走到哪一步（STARTUP_STAGES 的下标），只进不退；出过事但进程还活着照样往前记。 */
  let reached = 0
  let off = false
  const persist = () => {
    if (off) return
    const marker = { schemaVersion: 1, state, stage: STARTUP_STAGES[reached] }
    try { writeJsonFileAtomic(deps.markerPath, marker) } catch (error) { logWarn('telemetry', 'session-exit-marker-write-failed', marker, error) }
  }
  const write = (next: string) => { state = next; persist() }
  const advance = (stage: StartupStage) => {
    const index = STARTUP_STAGES.indexOf(stage)
    if (index > reached) { reached = index; persist() }
  }
  const settled = () => state !== RUNNING && state !== PENDING_UNRESPONSIVE
  const recordIncident = (incident: LastExit) => { if (!settled()) write(incident) }

  persist()
  deps.app.on('render-process-gone', (_event, _contents, details) => {
    const incident = lastExitOfRendererGone((details as { reason?: unknown } | undefined)?.reason)
    if (incident) recordIncident(incident)
  })
  deps.process.on('uncaughtExceptionMonitor', () => recordIncident('main-exception'))
  deps.app.on('browser-window-created', (_event, window) => {
    const win = window as WindowLike
    advance('window-blank')
    // 页面第一次排出非空内容（启动占位也算），和窗口此刻显不显示无关。
    win.on('ready-to-show', () => advance('first-frame'))
    win.on('unresponsive', () => { if (!settled()) write(PENDING_UNRESPONSIVE) })
    win.on('responsive', () => { if (state === PENDING_UNRESPONSIVE) write(RUNNING) })
  })
  deps.onQuit(() => { if (!settled()) write('clean') })
  return {
    previous,
    startupFailed: () => recordIncident('main-exception'),
    settle: (enabled) => {
      if (enabled) return previous
      off = true
      try { fs.rmSync(deps.markerPath, { force: true }) } catch (error) { logWarn('telemetry', 'session-exit-marker-remove-failed', undefined, error) }
      return UNKNOWN
    },
  }
}

let tracking: SessionExitTracking | null = null

/** @internal 只给测试用 */
export function resetSessionExitTrackingForTests(): void {
  tracking = null
}

/** 生产入口（main.ts，拿到单实例锁就调）。非桌面主进程（MCP stdio / 误入主入口的 Nomi Helper）不记。 */
export function beginAppSessionExitTracking(input: { app: Listenable } & ProcessLaunchInput): void {
  if (tracking || !isDesktopMainLaunch({ env: input.env, argv: input.argv, execPath: input.execPath })) return
  tracking = startSessionExitTracking({
    markerPath: path.join(getSettingsRoot(), FILE), app: input.app, process,
    // 正常退出一条；系统关机 / 注销（Windows session-end、Linux shutdown）只跑 critical 那一条，也记成正常退出。
    // 写一个几十字节的同步文件，不拖退出；写不了只影响下一次的这一格。
    onQuit: (finish) => {
      registerQuitDrain('telemetry-session-exit', finish, { required: false })
      registerQuitDrain('telemetry-session-exit-critical', finish, { required: false, critical: true })
    },
  })
  const { previous } = tracking
  // 只进本机日志：上一次没好好结束时，说得出走到了哪一步。
  if (previous.lastExit !== 'clean' && previous.lastExit !== 'unknown') logWarn('telemetry', 'previous-session-not-clean', previous)
}

export function recordAppStartupFailure(): void {
  tracking?.startupFailed()
}

export function settleAppSessionExit(enabled: boolean): PreviousSession {
  return tracking?.settle(enabled) ?? UNKNOWN
}
