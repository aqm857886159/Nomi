// 外部碰项目内容的唯一入口：走窗口还是走盘在动手那一刻才定。真登记和真窗口代码的组合见
// src/workbench/capability/externalWriteWhileOpening.test.ts；这里登记是替身、盘是真的，钉等待、断开、期限和次序这几条规则本身。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ ipcMain: { on: () => {} }, app: { getPath: () => process.cwd(), getAppPath: () => process.cwd() } }))
vi.mock('./canvasReadSurfaceRuntime', () => ({ canvasReadSurfaceRuntime: { registry: {} } }))

import { buildWorld, type World } from '../../tests/world'
import { readProject, type ProjectRecord } from '../projects/repository'
import { getWorkspaceRepositoryDeps } from '../runtimePaths'
import { enqueueProjectWrite } from '../workspace/workspaceRepository'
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
let world: World
let restoreEnv: () => void
let projectId: string
const shotPayload = (title: string) => ({
  generationCanvas: {
    nodes: [{ id: 'shot-1', kind: 'text', title, prompt: '原来的字', position: { x: 0, y: 0 }, categoryId: 'shots', shotIndex: 1 }],
    edges: [], groups: [],
  },
})
const shotTitle = (record: ProjectRecord) => (record.payload as ReturnType<typeof shotPayload>).generationCanvas.nodes[0].title
/** 外部写正文只改镜头标题，夹带的项目名不得生效。重复写会多出一个「+外部」。 */
const editShot = vi.fn((current: ProjectRecord): ProjectRecord | null => ({
  ...current,
  name: `${current.name}+外部`,
  payload: shotPayload(`${shotTitle(current)}+外部`),
}))

beforeEach(() => {
  vi.clearAllMocks()
  timers.clear()
  world = buildWorld({ builtinSeeds: false, projects: [{ name: '甲', payload: shotPayload('甲') }] })
  restoreEnv = world.activate()
  projectId = (world.projects[0] as ProjectRecord).id
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const controller = new AbortController()
    timers.set(ms, controller)
    return controller.signal
  })
})
afterEach(() => {
  vi.mocked(AbortSignal.timeout).mockRestore()
  restoreEnv()
  world.cleanup()
})

describe('where an outside write goes', () => {
  it('closed: the look at the registry and the place in the write queue are one step, with nothing awaited between', async () => {
    const windowState = windowStateAt('closed')
    const inWindow = vi.fn()
    const writing = writeProjectFromOutside({ projectId, windowState }, inWindow, editShot)
    // 还在同一拍里：此刻才来排队的（打开项目的读盘就排在这儿）一定在这一笔后面，读得到它。
    expect(windowState.askedAt).toEqual(['closed'])
    const readByOpening = enqueueProjectWrite(projectId, getWorkspaceRepositoryDeps(), async () => readProject(projectId)!)
    await expect(writing).resolves.toMatchObject({ where: 'disk', result: { id: projectId, name: '甲', payload: shotPayload('甲+外部') } })
    const opened = await readByOpening
    expect(opened.name).toBe('甲')
    expect(shotTitle(opened)).toBe('甲+外部')
    expect(editShot).toHaveBeenCalledOnce()
    expect(inWindow).not.toHaveBeenCalled()
  })

  it('open: only the window writes', async () => {
    const inWindow = vi.fn(async () => 'done')
    await expect(writeProjectFromOutside({ projectId, windowState: windowStateAt('open') }, inWindow, editShot))
      .resolves.toEqual({ where: 'window', result: 'done' })
    expect(editShot).not.toHaveBeenCalled()
  })

  it.each([
    ['opened', 'open', 'window'],
    ['given up', 'closed', 'disk'],
  ] as const)('opening: waits, then follows how it ended (%s)', async (_ending, ended, where) => {
    const windowState = windowStateAt('opening')
    const inWindow = vi.fn(async () => 'done')
    const writing = writeProjectFromOutside({ projectId, windowState }, inWindow, editShot)
    await settle()
    expect(inWindow).not.toHaveBeenCalled()
    expect(editShot).not.toHaveBeenCalled()
    windowState.become(ended)
    await expect(writing).resolves.toMatchObject({ where })
    expect(inWindow).toHaveBeenCalledTimes(where === 'window' ? 1 : 0)
    expect(editShot).toHaveBeenCalledTimes(where === 'disk' ? 1 : 0)
    const saved = readProject(projectId)!
    expect(saved.name).toBe('甲')
    expect(shotTitle(saved)).toBe(where === 'disk' ? '甲+外部' : '甲')
  })

  it('opening: a read does not wait — it only needs something to work from', async () => {
    const onDisk = vi.fn(async () => 'from disk')
    await expect(readProjectFromOutside({ projectId, windowState: windowStateAt('opening') }, vi.fn(), onDisk)).resolves.toBe('from disk')
  })

  it('a missing project is an error, never a write that quietly did nothing', async () => {
    await expect(writeProjectFromOutside({ projectId: 'no-such-project', windowState: windowStateAt('closed') }, vi.fn(), editShot)).rejects.toThrow('no-such-project')
  })
})

describe('the window says the project is not with it after all', () => {
  const refuse = async () => { throw new ProjectNotOpenInWindowError('not here') }

  it('asks again as soon as the registry changes, and then writes the file', async () => {
    const windowState = windowStateAt('open')
    const inWindow = vi.fn(refuse)
    const writing = writeProjectFromOutside({ projectId, windowState }, inWindow, editShot)
    await settle()
    expect(editShot).not.toHaveBeenCalled()
    windowState.become('closed')
    await expect(writing).resolves.toMatchObject({ where: 'disk' })
    expect(inWindow).toHaveBeenCalledOnce()
  })

  it('asks again shortly even when the registry does not change (it had only just opened)', async () => {
    const inWindow = vi.fn<() => Promise<string>>().mockImplementationOnce(refuse).mockResolvedValue('done')
    const writing = writeProjectFromOutside({ projectId, windowState: windowStateAt('open') }, inWindow, editShot)
    await settle()
    timers.get(250)!.abort()
    await expect(writing).resolves.toEqual({ where: 'window', result: 'done' })
  })

  it('any other failure is final: the window may have written, so nothing is tried twice', async () => {
    const inWindow = vi.fn(async () => { throw new Error('timed out') })
    await expect(writeProjectFromOutside({ projectId, windowState: windowStateAt('open') }, inWindow, editShot)).rejects.toThrow('timed out')
    expect(inWindow).toHaveBeenCalledOnce()
    expect(editShot).not.toHaveBeenCalled()
  })
})

describe('giving up without writing', () => {
  it('the asker hung up while waiting', async () => {
    const asker = new AbortController()
    const windowState = windowStateAt('opening')
    const writing = writeProjectFromOutside({ projectId, windowState, signal: asker.signal }, vi.fn(), editShot)
    const failed = expect(writing).rejects.toBeInstanceOf(Error)
    await settle()
    asker.abort()
    await failed
    windowState.become('closed')
    await enqueueProjectWrite(projectId, getWorkspaceRepositoryDeps(), settle)
    expect(editShot).not.toHaveBeenCalled()
  })

  it('the opening outlasts the deadline', async () => {
    const windowState = windowStateAt('opening')
    const writing = writeProjectFromOutside({ projectId, windowState }, vi.fn(), editShot)
    const failed = expect(writing).rejects.toMatchObject({ code: 'surface_port_suspended' })
    await settle()
    timers.get(30_000)!.abort()
    await failed
    windowState.become('closed')
    await enqueueProjectWrite(projectId, getWorkspaceRepositoryDeps(), settle)
    expect(editShot).not.toHaveBeenCalled()
  })
})
