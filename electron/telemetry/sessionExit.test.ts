// app.started.lastExit 的唯一来源：上一次留下的标记 → 本次启动读出；本次会话出了什么事就改标记。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
const quitDrains = vi.hoisted(() => [] as Array<{ name: string; drain: () => void; options: { critical?: boolean } }>)
vi.mock('../quitTeardown', () => ({ registerQuitDrain: (name: string, drain: () => void, options: { critical?: boolean } = {}) => { quitDrains.push({ name, drain, options }); return () => undefined } }))
import { beginAppSessionExitTracking, lastExitOfRendererGone, resetSessionExitTrackingForTests, settleAppSessionExit, startSessionExitTracking } from './sessionExit'
import { LAST_EXIT_VALUES } from '../shared/contracts/telemetry'

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }) })

function session(markerPath: string, enabled = true, bootedAt = 0) {
  const app = new EventEmitter()
  const proc = new EventEmitter()
  // 退出流程登记的 finish（生产里是 quitTeardown 的 drain）；quit() = 正常退出走到了这一步。
  const finishers: Array<() => void> = []
  const tracking = startSessionExitTracking({ markerPath, app, process: proc, bootedAt, onQuit: (finish) => { finishers.push(finish) } })
  const { lastExit, stage } = tracking.settle(enabled)
  const window = () => { const win = new EventEmitter(); app.emit('browser-window-created', {}, win); return win }
  const marker = () => (fs.existsSync(markerPath) ? JSON.parse(fs.readFileSync(markerPath, 'utf8')) : null)
  const quit = () => { for (const finish of finishers) finish() }
  /** 这次是不是换方式打开的。 */
  const rescue = tracking.rescue
  /** 画面出来了。 */
  const paint = () => { window().emit('ready-to-show') }
  return { app, proc, lastExit, stage, marker, quit, window, paint, tracking, rescue }
}
function markerFile(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-session-exit-'))
  roots.push(root)
  return path.join(root, 'telemetry-session-state.json')
}

describe('上一次是怎么结束的', () => {
  it('第一次启动 = unknown；正常退出 → 下次 clean', () => {
    const file = markerFile()
    const first = session(file)
    expect(first.lastExit).toBe('unknown')
    expect(first.marker()).toEqual({ schemaVersion: 1, state: 'running', stage: 'before-window', strikes: 0, asked: false })
    first.quit()
    expect(session(file).lastExit).toBe('clean')
  })

  it('进程被强退 / 断电（没走到退出流程）→ 下次 abnormal', () => {
    const file = markerFile()
    session(file)
    expect(session(file).lastExit).toBe('abnormal')
  })

  it('渲染层崩溃后又正常退出：记出过的那件事，不被 clean 盖掉', () => {
    const file = markerFile()
    const s = session(file)
    s.app.emit('render-process-gone', {}, {}, { reason: 'oom', exitCode: 9 })
    s.quit()
    expect(session(file).lastExit).toBe('renderer-oom')
  })

  it('第一件事定格：主进程异常之后再有渲染层崩溃，仍记主进程异常', () => {
    const file = markerFile()
    const s = session(file)
    s.proc.emit('uncaughtExceptionMonitor', new Error('boom /Users/me/secret'), 'uncaughtException')
    s.app.emit('render-process-gone', {}, {}, { reason: 'crashed' })
    expect(s.marker()).toEqual({ schemaVersion: 1, state: 'main-exception', stage: 'before-window', strikes: 0, asked: false })
    expect(JSON.stringify(s.marker())).not.toContain('secret')
  })

  it('窗口无响应时被强退 → unresponsive-killed；恢复响应后正常退出 → clean', () => {
    const file = markerFile()
    session(file).window().emit('unresponsive')
    expect(session(file).lastExit).toBe('unresponsive-killed')

    const file2 = markerFile()
    const s2 = session(file2)
    const win = new EventEmitter()
    s2.app.emit('browser-window-created', {}, win)
    win.emit('unresponsive')
    win.emit('responsive')
    s2.quit()
    expect(session(file2).lastExit).toBe('clean')
  })

  it('无响应中途正常退出（用户等它缓过来后点了退出）→ clean', () => {
    const file = markerFile()
    const s = session(file)
    const win = new EventEmitter()
    s.app.emit('browser-window-created', {}, win)
    win.emit('unresponsive')
    s.quit()
    expect(session(file).lastExit).toBe('clean')
  })

  it('渲染层 clean-exit 不算事；认不出的 reason 归 renderer-other；每个映射值都在闭合表里', () => {
    expect(lastExitOfRendererGone('clean-exit')).toBeNull()
    expect(lastExitOfRendererGone('brand-new-reason')).toBe('renderer-other')
    expect(lastExitOfRendererGone(undefined)).toBe('renderer-other')
    for (const reason of ['crashed', 'oom', 'killed', 'abnormal-exit', 'launch-failed', 'integrity-failure', 'memory-eviction']) {
      expect(LAST_EXIT_VALUES as readonly string[]).toContain(lastExitOfRendererGone(reason))
    }
  })

  it('标记坏了 / 被改成认不出的值 → unknown，不抛', () => {
    const file = markerFile()
    fs.writeFileSync(file, '{ not json')
    expect(session(file).lastExit).toBe('unknown')
    fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, state: '/Users/me/evil' }))
    expect(session(file).lastExit).toBe('unknown')
  })

  it('三种死法，下次启动各说得出走到哪一步', () => {
    const file = markerFile()
    session(file)
    const blank = session(file)
    expect([blank.lastExit, blank.stage]).toEqual(['abnormal', 'before-window'])
    blank.window()
    const painted = session(file)
    expect([painted.lastExit, painted.stage]).toEqual(['abnormal', 'window-blank'])
    painted.window().emit('ready-to-show')
    const after = session(file)
    expect([after.lastExit, after.stage]).toEqual(['abnormal', 'first-frame'])
  })

  it('步子只进不退：后开的窗口、恢复响应、出过事之后，走到过的那一步都留着', () => {
    const file = markerFile()
    const s = session(file)
    const main = s.window()
    main.emit('unresponsive')
    main.emit('ready-to-show')
    main.emit('responsive')
    s.window()
    expect(s.marker()).toEqual({ schemaVersion: 1, state: 'running', stage: 'first-frame', strikes: 0, asked: false })
    const crashedEarly = session(file)
    crashedEarly.window()
    crashedEarly.app.emit('render-process-gone', {}, {}, { reason: 'crashed' })
    expect(crashedEarly.marker()).toEqual({ schemaVersion: 1, state: 'renderer-crashed', stage: 'window-blank', strikes: 0, asked: false })
  })

  it('老版本写的标记（没有步子）照读：结局不变，步子是不知道', () => {
    const file = markerFile()
    fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, state: 'running' }))
    const next = session(file)
    expect([next.lastExit, next.stage]).toEqual(['abnormal', null])
  })

  it('启动流程自己抛错后正常退出 → 下次不是 clean', () => {
    const file = markerFile()
    const s = session(file)
    s.tracking.startupFailed()
    s.quit()
    const next = session(file)
    expect([next.lastExit, next.stage]).toEqual(['main-exception', 'before-window'])
  })

  it('使用数据关着：不记结局，只留走到哪一步和计数；开回来后上一次按不知道算', () => {
    const file = markerFile()
    const s = session(file, false)
    expect(s.lastExit).toBe('unknown')
    s.window()
    s.app.emit('render-process-gone', {}, {}, { reason: 'crashed' })
    s.quit()
    expect(s.marker()).toEqual({ schemaVersion: 1, state: 'not-recorded', stage: 'window-blank', strikes: 0, asked: false })
    expect(session(file).lastExit).toBe('unknown')
  })

  it('生产接线：ready 之前就写下标记（这时死掉下次看得见）；正常退出与系统关机两条都经退出流程登记', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-session-exit-'))
    roots.push(root)
    const marker = () => JSON.parse(fs.readFileSync(path.join(root, 'telemetry-session-state.json'), 'utf8'))
    quitDrains.length = 0
    resetSessionExitTrackingForTests()
    vi.stubEnv('NOMI_SETTINGS_DIR', root)
    vi.stubEnv('NOMI_MCP_STDIO', '')
    try {
      beginAppSessionExitTracking({ app: new EventEmitter() })
      expect(marker()).toEqual({ schemaVersion: 1, state: 'running', stage: 'before-window', strikes: 0, asked: false })
      // 没走到 recordAppStarted 就死了：下一个进程读得到。
      resetSessionExitTrackingForTests()
      quitDrains.length = 0
      beginAppSessionExitTracking({ app: new EventEmitter() })
      expect(settleAppSessionExit(true)).toEqual({ lastExit: 'abnormal', stage: 'before-window' })
      expect(quitDrains.map((d) => [d.name, Boolean(d.options.critical)])).toEqual([['telemetry-session-exit', false], ['telemetry-session-exit-critical', true]])
      quitDrains[1].drain()
      expect(marker()).toEqual({ schemaVersion: 1, state: 'clean', stage: 'before-window', strikes: 1, asked: false, excused: true })
    } finally {
      vi.unstubAllEnvs()
      resetSessionExitTrackingForTests()
    }
  })

  it('窗口没建出来就有意退出（挪进应用程序、启动对话框里选退出）→ 不算；启动抛错退出照算', () => {
    const file = markerFile()
    session(file).quit()
    session(file).quit()
    expect(session(file).rescue).toBeNull()

    const failing = markerFile()
    for (let index = 0; index < 2; index += 1) {
      const s = session(failing)
      s.tracking.startupFailed()
      s.quit()
    }
    expect(session(failing).rescue).not.toBeNull()
  })

  it('连着两次没等到画面（开窗前一次、空白窗口一次）→ 第三次换方式，并请他发日志', () => {
    const file = markerFile()
    expect(session(file).rescue).toBeNull()
    const second = session(file)
    expect(second.rescue).toBeNull()
    second.window()
    expect(session(file).rescue).toEqual({ offerLogs: true })
  })

  it('两次都是人把空白窗口关掉（走了正常退出）→ 照样算', () => {
    const file = markerFile()
    for (let i = 0; i < 2; i++) { const s = session(file); s.window(); s.quit() }
    expect(session(file).rescue).not.toBeNull()
  })

  it('使用数据关着，两次都死在开关读到之后 → 一样换方式', () => {
    const file = markerFile()
    session(file, false).window()
    session(file, false).window()
    expect(session(file, false).rescue).not.toBeNull()
  })

  it('断电（标记写完之后电脑重启过）→ 那一次不算', () => {
    const file = markerFile()
    session(file)
    const afterReboot = session(file, true, Date.now() + 60_000)
    expect(afterReboot.rescue).toBeNull()
    expect(session(file).rescue).toBeNull()
  })

  it('画面出来以后怎么结束都不换：被强退、渲染层崩、无响应', () => {
    const file = markerFile()
    for (const end of ['kill', 'crash', 'hang', 'kill']) {
      const s = session(file)
      expect(s.rescue).toBeNull()
      const win = s.window()
      win.emit('ready-to-show')
      if (end === 'crash') s.app.emit('render-process-gone', {}, {}, { reason: 'crashed' })
      if (end === 'hang') win.emit('unresponsive')
    }
  })

  it('换方式进去了 → 下一次照正常方式开；正常方式再死一次 → 直接换，日志不再问第二遍', () => {
    const file = markerFile()
    session(file)
    session(file)
    const rescued = session(file)
    expect(rescued.rescue).toEqual({ offerLogs: true })
    rescued.paint()
    rescued.quit()
    const normal = session(file)
    expect(normal.rescue).toBeNull()
    expect(session(file).rescue).toEqual({ offerLogs: false })
  })

  it('换回正常方式进去了，这一轮就完了：之后要再连死两次才换', () => {
    const file = markerFile()
    session(file)
    session(file)
    session(file).paint()
    session(file).paint()
    session(file)
    expect(session(file).rescue).toBeNull()
    expect(session(file).rescue).toEqual({ offerLogs: true })
  })

  it('换了方式那次自己也死在画面前 → 继续换方式', () => {
    const file = markerFile()
    session(file)
    session(file)
    expect(session(file).rescue).not.toBeNull()
    expect(session(file).rescue).not.toBeNull()
  })

  it('更新重启（画面出来过、正常退出）→ 不换', () => {
    const file = markerFile()
    session(file)
    const updating = session(file)
    updating.paint()
    updating.quit()
    expect(session(file).rescue).toBeNull()
  })

  it('0.25 版本写的标记（没有步子）不算数', () => {
    const file = markerFile()
    fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, state: 'running' }))
    expect(session(file).rescue).toBeNull()
    expect(session(file).rescue).toBeNull()
  })

  it('非桌面主进程（误入主入口的 Nomi Helper 与 MCP stdio）不写会话标记、不挂退出监听（#1754）', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-session-exit-'))
    roots.push(root)
    vi.stubEnv('NOMI_SETTINGS_DIR', root)
    try {
      for (const launch of [
        {
          env: {},
          argv: ['/Applications/Nomi.app/Contents/Frameworks/Nomi Helper.app/Contents/MacOS/Nomi Helper'],
          execPath: '/Applications/Nomi.app/Contents/Frameworks/Nomi Helper.app/Contents/MacOS/Nomi Helper',
        },
        {
          env: {},
          argv: ['./helper'],
          execPath: '/Applications/Nomi.app/Contents/Frameworks/Nomi Helper.app/Contents/MacOS/Nomi Helper',
        },
        { env: { NOMI_MCP_STDIO: '1' }, argv: ['/Applications/Nomi.app/Contents/MacOS/Nomi'] },
      ]) {
        quitDrains.length = 0
        resetSessionExitTrackingForTests()
        beginAppSessionExitTracking({ app: new EventEmitter(), ...launch })
        expect(settleAppSessionExit(true)).toEqual({ lastExit: 'unknown', stage: null })
        expect(quitDrains).toHaveLength(0)
        expect(fs.existsSync(path.join(root, 'telemetry-session-state.json'))).toBe(false)
      }
    } finally {
      vi.unstubAllEnvs()
      resetSessionExitTrackingForTests()
    }
  })
})
