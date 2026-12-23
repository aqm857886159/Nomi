// 外部碰项目内容的唯一入口：走窗口还是走盘在动手那一刻才定。真登记 / 真盘 / 真窗口代码的组合见
// src/workbench/capability/externalWriteWhileOpening.test.ts；这里钉等待、断开、期限和次序这几条规则本身。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const disk = vi.hoisted(() => ({ updateProject: vi.fn() }))
vi.mock('../projects/repository', () => ({ updateProject: disk.updateProject }))
vi.mock('./canvasReadSurfaceRuntime', () => ({ canvasReadSurfaceRuntime: { registry: {} } }))
vi.mock('electron', () => ({ ipcMain: { on: () => {} } }))

import type { ProjectPresence } from './canvasReadSurfaceRegistry'
import { readProjectFromOutside, writeProjectFromOutside } from './projectOutsideAccess'
import { ProjectNotOpenInWindowError } from './rendererBridge'

/** 登记表的替身：只有「现在怎样」和「变了一次」。 */
function windowStateAt(first: ProjectPresence) {
  let presence = first
  let version = 0
  const waiting = new Set<() => void>()
  const askedAt: ProjectPresence[] = []
  return {
    askedAt,
    projectPresence: () => { askedAt.push(presence); return presence },
    lifecycleVersion: () => version,
    waitForLifecycleChange: (since: number, signal: AbortSignal) => (version !== since || signal.aborted
      ? Promise.resolve()
      : new Promise<void>((resolve) => { waiting.add(resolve); signal.addEventListener('abort', () => resolve(), { once: true }) })),
    become(next: ProjectPresence) {
      presence = next
      version += 1
      for (const wake of waiting) wake()
      waiting.clear()
    },
  }
}

const settle = () => new Promise((resolve) => setImmediate(resolve))
/** AbortSignal.timeout 换成手动的：键是毫秒数。 */
const timers = new Map<number, AbortController>()
const PROJECT = 'project-a'
const record = { id: PROJECT, revision: 2 }

beforeEach(() => {
  vi.clearAllMocks()
  timers.clear()
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const controller = new AbortController()
    timers.set(ms, controller)
    return controller.signal
  })
  disk.updateProject.mockResolvedValue(record)
})
afterEach(() => vi.restoreAllMocks())

describe('where an outside write goes', () => {
  it('closed: the look at the registry and the place in the write queue are one step, with nothing awaited between', async () => {
    const windowState = windowStateAt('closed')
    const change = vi.fn()
    const inWindow = vi.fn()
    const writing = writeProjectFromOutside({ projectId: PROJECT, windowState }, inWindow, change)
    // 还在同一拍里：打开项目的登记插不进这两步中间。
    expect(windowState.askedAt).toEqual(['closed'])
    expect(disk.updateProject).toHaveBeenCalledExactlyOnceWith(PROJECT, change)
    await expect(writing).resolves.toEqual({ where: 'disk', result: record })
    expect(inWindow).not.toHaveBeenCalled()
  })

  it('open: only the window writes', async () => {
    const inWindow = vi.fn(async () => 'done')
    await expect(writeProjectFromOutside({ projectId: PROJECT, windowState: windowStateAt('open') }, inWindow, vi.fn()))
      .resolves.toEqual({ where: 'window', result: 'done' })
    expect(disk.updateProject).not.toHaveBeenCalled()
  })

  it.each([
    ['opened', 'open', 'window'],
    ['given up', 'closed', 'disk'],
  ] as const)('opening: waits, then follows how it ended (%s)', async (_ending, ended, where) => {
    const windowState = windowStateAt('opening')
    const inWindow = vi.fn(async () => 'done')
    const writing = writeProjectFromOutside({ projectId: PROJECT, windowState }, inWindow, vi.fn())
    await settle()
    expect(inWindow).not.toHaveBeenCalled()
    expect(disk.updateProject).not.toHaveBeenCalled()
    windowState.become(ended)
    await expect(writing).resolves.toMatchObject({ where })
    expect(inWindow).toHaveBeenCalledTimes(where === 'window' ? 1 : 0)
    expect(disk.updateProject).toHaveBeenCalledTimes(where === 'disk' ? 1 : 0)
  })

  it('opening: a read does not wait — it only needs something to work from', async () => {
    const onDisk = vi.fn(async () => 'from disk')
    await expect(readProjectFromOutside({ projectId: PROJECT, windowState: windowStateAt('opening') }, vi.fn(), onDisk)).resolves.toBe('from disk')
  })

  it('a missing project is an error, never a write that quietly did nothing', async () => {
    disk.updateProject.mockResolvedValue(null)
    await expect(writeProjectFromOutside({ projectId: PROJECT, windowState: windowStateAt('closed') }, vi.fn(), vi.fn())).rejects.toThrow(PROJECT)
  })
})

describe('the window says the project is not with it after all', () => {
  const refuse = async () => { throw new ProjectNotOpenInWindowError('not here') }

  it('asks again as soon as the registry changes, and then writes the file', async () => {
    const windowState = windowStateAt('open')
    const inWindow = vi.fn(refuse)
    const writing = writeProjectFromOutside({ projectId: PROJECT, windowState }, inWindow, vi.fn())
    await settle()
    expect(disk.updateProject).not.toHaveBeenCalled()
    windowState.become('closed')
    await expect(writing).resolves.toMatchObject({ where: 'disk' })
    expect(inWindow).toHaveBeenCalledOnce()
  })

  it('asks again shortly even when the registry does not change (it had only just opened)', async () => {
    const inWindow = vi.fn<() => Promise<string>>().mockImplementationOnce(refuse).mockResolvedValue('done')
    const writing = writeProjectFromOutside({ projectId: PROJECT, windowState: windowStateAt('open') }, inWindow, vi.fn())
    await settle()
    timers.get(250)!.abort()
    await expect(writing).resolves.toEqual({ where: 'window', result: 'done' })
  })

  it('any other failure is final: the window may have written, so nothing is tried twice', async () => {
    const inWindow = vi.fn(async () => { throw new Error('timed out') })
    await expect(writeProjectFromOutside({ projectId: PROJECT, windowState: windowStateAt('open') }, inWindow, vi.fn())).rejects.toThrow('timed out')
    expect(inWindow).toHaveBeenCalledOnce()
    expect(disk.updateProject).not.toHaveBeenCalled()
  })
})

describe('giving up without writing', () => {
  it('the asker hung up while waiting', async () => {
    const asker = new AbortController()
    const windowState = windowStateAt('opening')
    const writing = writeProjectFromOutside({ projectId: PROJECT, windowState, signal: asker.signal }, vi.fn(), vi.fn())
    const failed = expect(writing).rejects.toBeInstanceOf(Error)
    await settle()
    asker.abort()
    await failed
    windowState.become('closed')
    await settle()
    expect(disk.updateProject).not.toHaveBeenCalled()
  })

  it('the opening outlasts the deadline', async () => {
    const windowState = windowStateAt('opening')
    const writing = writeProjectFromOutside({ projectId: PROJECT, windowState }, vi.fn(), vi.fn())
    const failed = expect(writing).rejects.toMatchObject({ code: 'surface_port_suspended' })
    await settle()
    timers.get(30_000)!.abort()
    await failed
    windowState.become('closed')
    await settle()
    expect(disk.updateProject).not.toHaveBeenCalled()
  })
})
