import { beforeEach, describe, expect, it, vi } from 'vitest'

const { ipcOn, mainWindows } = vi.hoisted(() => ({ ipcOn: vi.fn(), mainWindows: new Set<unknown>() }))
vi.mock('electron', () => ({ ipcMain: { on: ipcOn } }))
// 来源守卫的真身查 BrowserWindow 登记表（ipcSenderGuard.test 管它）；这里只留「是不是登记过的主窗口」这一条事实。
vi.mock('../ipcSenderGuard', () => ({
  assertTrustedSender: () => undefined,
  assertTrustedFireAndForget: (event: { sender?: unknown }) => mainWindows.has(event.sender),
}))

import { inputIssuesRefusal } from '../shared/agentLane/toolInputIssues'
import { settleCapabilityApply } from '../shared/capabilityApplyReply'
import { rpcErrorFromPayload, rpcErrorWirePayload } from './mcpRpcError'
import { buildToolErrorOutcome } from './mcpToolErrorResults'
import {
  CAPABILITY_APPLY_READY_CHANNEL,
  CAPABILITY_APPLY_REPLY_CHANNEL,
  ProjectNotOpenInWindowError,
  requestRenderer,
  requestRendererDecision,
  setRendererTarget,
} from './rendererBridge'

/**
 * 桥只在模块加载后**第一次**发请求时绑 ipcMain 监听器，之后 `ipcOn.mock.calls` 被 reset 就再也
 * 找不回来了。这里记住第一次看到的那一个，让后面的 describe 也能拿到同一条回复通道。
 */
type Listener = (event: unknown, payload: unknown) => void
const captured = new Map<string, Listener>()
function boundListener(channel: string): Listener {
  const found = ipcOn.mock.calls.find(([name]) => name === channel)?.[1]
  if (found) captured.set(channel, found as Listener)
  const listener = captured.get(channel)
  if (!listener) throw new Error(`${channel} listener has not been bound yet`)
  return listener
}
function replyListener(): Listener {
  return boundListener(CAPABILITY_APPLY_REPLY_CHANNEL)
}

type FakeContents = { id: number; mainFrame: { routingId: number }; getURL: () => string }
/** 界面挂好处理器那一刻 preload 发的那一声（从目标自己的主帧发）。 */
function announceReady(target: FakeContents, ready = true): void {
  mainWindows.add(target)
  boundListener(CAPABILITY_APPLY_READY_CHANNEL)(
    { sender: target, senderFrame: { routingId: target.mainFrame.routingId, url: target.getURL() } },
    { ready },
  )
}

describe('renderer apply reply binding', () => {
  beforeEach(() => {
    ipcOn.mockReset()
    setRendererTarget(null)
  })

  it('rejects a reply from another frame/origin without settling the real request', async () => {
    const send = vi.fn()
    const target = {
      id: 17,
      isDestroyed: () => false,
      mainFrame: { routingId: 9 },
      getURL: () => 'http://127.0.0.1:5273/index.html',
      send,
    }
    setRendererTarget(target as never)
    announceReady(target)
    const pending = requestRenderer('spend.confirm', {}, 5_000)
    const listener = replyListener()
    const id = (send.mock.calls[0]?.[1] as { id: number }).id
    let settled = false
    void pending.then(() => { settled = true })
    listener({ sender: { id: 99 }, senderFrame: { routingId: 9, url: 'http://127.0.0.1:5273/index.html' } }, { id, ok: true, result: { confirmed: true } })
    listener({ sender: { id: 17 }, senderFrame: { routingId: 10, url: 'http://evil.test/' } }, { id, ok: true, result: { confirmed: true } })
    await Promise.resolve()
    expect(settled).toBe(false)
    listener({ sender: { id: 17 }, senderFrame: { routingId: 9, url: 'http://127.0.0.1:5273/other-route' } }, { id, ok: true, result: { confirmed: true } })
    await expect(pending).resolves.toEqual({ confirmed: true })
  })

  it('fails closed when the renderer is unavailable or does not answer before the timeout', async () => {
    await expect(requestRenderer('canvas.write', {}, 5)).rejects.toMatchObject({ name: 'RendererUnavailableError' })

    const target = {
      id: 18,
      isDestroyed: () => false,
      mainFrame: { routingId: 10 },
      getURL: () => 'http://127.0.0.1:5273/index.html',
      send: vi.fn(),
    }
    setRendererTarget(target as never)
    announceReady(target)
    const pending = requestRenderer('canvas.write', {}, 5)
    const timeoutExpectation = expect(pending).rejects.toMatchObject({ name: 'RendererApplyError' })
    await new Promise((resolve) => setTimeout(resolve, 15))
    await timeoutExpectation
  })
})

// 审批卡永不因空闲超时（2026-09-11 用户拍板）。卡片那边的倒计时删掉之后，主进程这边的 60/65s
// 兜底就成了同一件事的暗面：卡还在屏幕上，请求却已经被替用户答成「否」，他再按就毫无反应。
// 这三条把「等的是人」和「等的是渲染层」这两种等法钉开。
describe('waiting on a human decision', () => {
  function fakeTarget(id: number) {
    const listeners = new Map<string, Array<() => void>>()
    return {
      id,
      isDestroyed: () => false,
      mainFrame: { routingId: 1 },
      getURL: () => 'http://127.0.0.1:5273/index.html',
      send: vi.fn(),
      once: (event: string, fn: () => void) => { listeners.set(event, [...(listeners.get(event) ?? []), fn]) },
      removeListener: (event: string, fn: () => void) => {
        listeners.set(event, (listeners.get(event) ?? []).filter((item) => item !== fn))
      },
      on: (event: string, fn: () => void) => { listeners.set(event, [...(listeners.get(event) ?? []), fn]) },
      emit: (event: string) => { for (const fn of [...(listeners.get(event) ?? [])]) fn() },
      listenerCount: (event: string) => (listeners.get(event) ?? []).length,
    }
  }

  // 这里不 reset ipcOn：单独跑本 describe 时，回复监听器正是在第一条请求里绑上的，
  // reset 会把它从 mock.calls 里抹掉，helper 就再也找不到那条通道。
  beforeEach(() => {
    setRendererTarget(null)
  })

  it('never answers on its own, however long the card sits there', async () => {
    const target = fakeTarget(21)
    setRendererTarget(target as never)
    announceReady(target)
    const listenersBefore = target.listenerCount('destroyed') + target.listenerCount('render-process-gone')
    const pending = requestRendererDecision('spend.confirm', {})
    let settled: unknown = 'still-waiting'
    void pending.then((value) => { settled = value }, (error) => { settled = error })

    // 把墙钟推远到任何一版倒计时都早就到点了的地方。
    await new Promise((resolve) => setTimeout(resolve, 30))
    // eslint-disable-next-line test-waits/wall-clock -- 要证的是一直没有自己作答
    expect(settled).toBe('still-waiting')

    // 人终于按了 —— 回复照样被认领（此前 pending 已被超时删掉，这一条会被静默丢弃）。
    const listener = replyListener()
    const id = (target.send.mock.calls[0]?.[1] as { id: number }).id
    listener({ sender: { id: 21 }, senderFrame: { routingId: 1, url: 'http://127.0.0.1:5273/index.html' } }, { id, ok: true, result: { confirmed: true } })
    await expect(pending).resolves.toEqual({ confirmed: true })
    // 收尾要干净：生命周期监听按窗口挂一次，不随请求增长（一轮一条就是泄漏）。
    const again = requestRendererDecision('spend.confirm', {})
    const againId = (target.send.mock.calls[1]?.[1] as { id: number }).id
    listener({ sender: { id: 21 }, senderFrame: { routingId: 1, url: 'http://127.0.0.1:5273/index.html' } }, { id: againId, ok: true, result: { confirmed: false } })
    await expect(again).resolves.toEqual({ confirmed: false })
    expect(target.listenerCount('destroyed') + target.listenerCount('render-process-gone')).toBe(listenersBefore)
  })

  it('fails closed when the window carrying the card goes away', async () => {
    const target = fakeTarget(22)
    setRendererTarget(target as never)
    announceReady(target)
    const pending = requestRendererDecision('plan.confirm', {})
    const expectation = expect(pending).rejects.toMatchObject({ name: 'RendererUnavailableError' })
    target.emit('destroyed')
    await expectation
  })

  it('fails closed when the main window is replaced by another one', async () => {
    const target = fakeTarget(23)
    setRendererTarget(target as never)
    announceReady(target)
    const pending = requestRendererDecision('generation.gate.confirm', {})
    const expectation = expect(pending).rejects.toMatchObject({ name: 'RendererUnavailableError' })
    setRendererTarget(fakeTarget(24) as never)
    await expectation
  })
})

// 2026-12-17 mcp-key-window 夜跑红：窗口刚加载完、界面还没挂 apply 处理器时就到的请求被静默丢掉，
// 主进程干等 30s 超时，宿主拿到「没打开」。下面这些把「只发给已宣告就绪的那份文档」钉死。
describe('renderer readiness', () => {
  function fakeTarget(id: number, url = 'http://127.0.0.1:5273/index.html') {
    const listeners = new Map<string, Array<() => void>>()
    const add = (event: string, fn: () => void) => { listeners.set(event, [...(listeners.get(event) ?? []), fn]) }
    return {
      id,
      isDestroyed: () => false,
      mainFrame: { routingId: 1 },
      getURL: () => url,
      send: vi.fn(),
      on: add,
      once: add,
      removeListener: (event: string, fn: () => void) => {
        listeners.set(event, (listeners.get(event) ?? []).filter((item) => item !== fn))
      },
      emit: (event: string) => { for (const fn of [...(listeners.get(event) ?? [])]) fn() },
    }
  }
  const sentOps = (target: { send: ReturnType<typeof vi.fn> }) =>
    target.send.mock.calls.map(([, message]) => (message as { op: string }).op)

  beforeEach(() => {
    setRendererTarget(null)
  })

  it('holds a request that arrives before the UI is ready and delivers it once it is', async () => {
    const target = fakeTarget(31)
    setRendererTarget(target as never)
    const pending = requestRenderer('integration.open-credentials', { sessionId: 's1' }, 5_000)
    await Promise.resolve()
    expect(target.send).not.toHaveBeenCalled()

    announceReady(target)
    expect(sentOps(target)).toEqual(['integration.open-credentials'])
    const id = (target.send.mock.calls[0]?.[1] as { id: number }).id
    replyListener()({ sender: { id: 31 }, senderFrame: { routingId: 1, url: target.getURL() } }, { id, ok: true, result: { opened: true } })
    await expect(pending).resolves.toEqual({ opened: true })
  })

  it('delivers in arrival order when several requests queued up', async () => {
    const target = fakeTarget(32)
    setRendererTarget(target as never)
    void requestRenderer('canvas.read-doc', {}, 5_000).catch(() => undefined)
    void requestRendererDecision('spend.confirm', {}).catch(() => undefined)
    void requestRenderer('canvas.apply', {}, 5_000).catch(() => undefined)
    announceReady(target)
    expect(sentOps(target)).toEqual(['canvas.read-doc', 'spend.confirm', 'canvas.apply'])
    setRendererTarget(null)
  })

  it('fails honestly, without hanging, when the window closes before the UI is ready', async () => {
    const target = fakeTarget(33)
    setRendererTarget(target as never)
    const work = requestRenderer('canvas.apply', {}, 60_000)
    const decision = requestRendererDecision('spend.confirm', {})
    const workExpectation = expect(work).rejects.toMatchObject({ name: 'RendererUnavailableError' })
    const decisionExpectation = expect(decision).rejects.toMatchObject({ name: 'RendererUnavailableError' })
    target.emit('destroyed')
    await workExpectation
    await decisionExpectation
    expect(target.send).not.toHaveBeenCalled()
  })

  it('says the UI never got ready when a queued request runs out of time', async () => {
    const target = fakeTarget(34)
    setRendererTarget(target as never)
    await expect(requestRenderer('canvas.apply', {}, 5)).rejects.toMatchObject({
      name: 'RendererUnavailableError',
      message: expect.stringContaining('没有就绪'),
    })
    expect(target.send).not.toHaveBeenCalled()
  })

  it('re-arms after a reload: the old document is gone, the new one must announce itself again', async () => {
    const target = fakeTarget(35)
    setRendererTarget(target as never)
    announceReady(target)
    const inFlight = requestRendererDecision('spend.confirm', {})
    expect(sentOps(target)).toEqual(['spend.confirm'])
    const inFlightExpectation = expect(inFlight).rejects.toMatchObject({ name: 'RendererUnavailableError' })

    target.emit('did-navigate')
    await inFlightExpectation

    const afterReload = requestRenderer('canvas.read-doc', {}, 5_000)
    await Promise.resolve()
    expect(sentOps(target)).toEqual(['spend.confirm'])
    announceReady(target)
    expect(sentOps(target)).toEqual(['spend.confirm', 'canvas.read-doc'])
    const id = (target.send.mock.calls[1]?.[1] as { id: number }).id
    replyListener()({ sender: { id: 35 }, senderFrame: { routingId: 1, url: target.getURL() } }, { id, ok: true, result: 'doc' })
    await expect(afterReload).resolves.toBe('doc')
  })

  it('keeps delivering when a navigation starts but never commits (will-navigate blocked it)', async () => {
    const target = fakeTarget(36)
    setRendererTarget(target as never)
    announceReady(target)
    target.emit('did-start-navigation')
    void requestRenderer('canvas.read-doc', {}, 5_000).catch(() => undefined)
    expect(sentOps(target)).toEqual(['canvas.read-doc'])
    setRendererTarget(null)
  })

  it('stops delivering once the UI takes its handler down, and resumes when it is back', async () => {
    const target = fakeTarget(37)
    setRendererTarget(target as never)
    announceReady(target)
    announceReady(target, false)
    void requestRenderer('canvas.read-doc', {}, 5_000).catch(() => undefined)
    expect(target.send).not.toHaveBeenCalled()
    announceReady(target)
    expect(sentOps(target)).toEqual(['canvas.read-doc'])
    setRendererTarget(null)
  })

  it('reports "not ready" when the request lands just after the UI took its handler down', async () => {
    const target = fakeTarget(40)
    setRendererTarget(target as never)
    announceReady(target)
    const sent = requestRendererDecision('plan.confirm', {})
    const id = (target.send.mock.calls[0]?.[1] as { id: number }).id
    replyListener()({ sender: { id: 40 }, senderFrame: { routingId: 1, url: target.getURL() } }, { id, ok: false, unavailable: true })
    await expect(sent).rejects.toMatchObject({ name: 'RendererUnavailableError', message: expect.stringContaining('没有挂好处理器') })
    setRendererTarget(null)
  })

  it('tells "that project is not open here" apart from every other refusal', async () => {
    const target = fakeTarget(41)
    setRendererTarget(target as never)
    announceReady(target)
    const answer = async (reply: Record<string, unknown>) => {
      const sent = requestRenderer('canvas.apply', {}, 5_000).catch((error: unknown) => error)
      const id = (target.send.mock.lastCall?.[1] as { id: number }).id
      replyListener()({ sender: { id: 41 }, senderFrame: { routingId: 1, url: target.getURL() } }, { id, ok: false, ...reply })
      return sent
    }
    expect(await answer({ error: 'not here', projectNotOpen: true })).toBeInstanceOf(ProjectNotOpenInWindowError)
    expect(await answer({ error: 'not here' })).not.toBeInstanceOf(ProjectNotOpenInWindowError)
    // 目标（创作者视角）：外部助手把一镜的方式、参数写错，它读到的就是哪一格、能选哪几个，不是一句「参数不合法」。
    const reply = await settleCapabilityApply(() => {
      throw inputIssuesRefusal([
        { path: 'shots.1.modeId', kind: 'not_allowed', allowed: ['t2v', 'omni'] },
        { path: 'shots.1.params.cfg_scale', kind: 'unknown_field', allowed: ['resolution', 'duration'] },
        { path: 'shots.1.params.duration', kind: 'out_of_range', min: 4, max: 15 },
      ])
    })
    const received = rpcErrorFromPayload({ error: rpcErrorWirePayload(await answer(structuredClone(reply))) }, 500)
    for (const locale of ['zh-CN', 'en'] as const) {
      const { text } = buildToolErrorOutcome('nomi_canvas_edit', received, locale)
      expect(text).toMatch(/shots\.1\.modeId.*t2v, omni[^]*shots\.1\.params\.cfg_scale.*resolution, duration[^]*shots\.1\.params\.duration.*4–15/)
    }
    setRendererTarget(null)
  })

  it('ignores a readiness claim from anyone but the target itself', async () => {
    const target = fakeTarget(38)
    const other = fakeTarget(99)
    setRendererTarget(target as never)
    void requestRenderer('canvas.read-doc', {}, 5_000).catch(() => undefined)
    announceReady(other)
    // 未登记为主窗口的来源（守卫拒绝）同样不算。
    boundListener(CAPABILITY_APPLY_READY_CHANNEL)(
      { sender: fakeTarget(100), senderFrame: { routingId: 1, url: target.getURL() } },
      { ready: true },
    )
    expect(target.send).not.toHaveBeenCalled()
    expect(other.send).not.toHaveBeenCalled()
    setRendererTarget(null)
  })

  it('does not re-route a queued request to a replacement window', async () => {
    const first = fakeTarget(39)
    const second = fakeTarget(40)
    setRendererTarget(first as never)
    // 期限很短：若没被当场收尾，它会在 50ms 后以「没有就绪」超时——那不是这条要的答案。
    const queued = requestRenderer('canvas.apply', {}, 50)
    const expectation = expect(queued).rejects.toMatchObject({
      name: 'RendererUnavailableError',
      message: expect.stringContaining('窗口已关闭'),
    })
    setRendererTarget(second as never)
    announceReady(second)
    await expectation
    expect(second.send).not.toHaveBeenCalled()
  })

  it('binds the readiness listener as soon as a window is registered, before any request', async () => {
    vi.resetModules()
    ipcOn.mockReset()
    // eslint-disable-next-line no-restricted-syntax -- 模拟主进程刚起：要一份还没绑过任何监听的新模块，静态导入给不了
    const fresh = await import('./rendererBridge')
    const target = fakeTarget(41)
    fresh.setRendererTarget(target as never)
    mainWindows.add(target)
    const ready = ipcOn.mock.calls.find(([name]) => name === fresh.CAPABILITY_APPLY_READY_CHANNEL)?.[1] as Listener | undefined
    expect(ready).toBeTypeOf('function')
    ready?.({ sender: target, senderFrame: { routingId: 1, url: target.getURL() } }, { ready: true })
    void fresh.requestRenderer('canvas.read-doc', {}, 5_000).catch(() => undefined)
    expect(sentOps(target)).toEqual(['canvas.read-doc'])
    fresh.setRendererTarget(null)
  })
})
