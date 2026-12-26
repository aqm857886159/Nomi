// 取活窗口：回放 12-17 复查夜跑 generation-scope-old-project 重载那一段的时间线
// （54.767 按 Ctrl+R、54.791 旧窗口关、54.942 doctor 来取窗口、55.820 新窗口出现）。
import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'

import { awaitLiveWin, pickLiveWin, requireLiveWin } from './_liveWindow.mjs'

function fakeWindow(url, { loadMs = 0 } = {}) {
  let closed = false
  let loaded = loadMs === 0
  const waiters = new Set()
  if (!loaded) setTimeout(() => {
    loaded = true
    for (const done of waiters) done()
    waiters.clear()
  }, loadMs)
  return {
    url: () => url,
    isClosed: () => closed,
    close() { closed = true },
    isLoaded: () => loaded,
    waitForLoadState: (_state, { timeout }) => new Promise((resolve, reject) => {
      if (loaded) return resolve()
      const onLoad = () => { clearTimeout(timer); resolve() }
      const timer = setTimeout(() => { waiters.delete(onLoad); reject(new Error('Timeout')) }, timeout)
      waiters.add(onLoad)
    }),
  }
}

/** 照 Playwright 1.60 ElectronApplication 的样子：windows() 只列没关的（页面一关就从集合里删），新窗口发 'window'，waitForEvent 到点就抛。 */
function fakeApp(initial) {
  const all = [...initial]
  const events = new EventEmitter()
  return {
    windows: () => all.filter((win) => !win.isClosed()),
    open(win) { all.push(win); events.emit('window', win) },
    waitForEvent(name, { timeout }) {
      return new Promise((resolve, reject) => {
        const onEvent = (value) => { clearTimeout(timer); resolve(value) }
        const timer = setTimeout(() => { events.off(name, onEvent); reject(new Error(`Timeout ${timeout}ms exceeded while waiting for event "${name}"`)) }, timeout)
        events.once(name, onEvent)
      })
    },
  }
}

const studio = 'file:///index.html#/studio?projectId=p1'

describe('取活窗口', () => {
  it('旧案：重载后旧窗口已关、新窗口约 0.9 秒后才出现——等到新窗口、等它加载完再交，不交关掉的旧窗口', async () => {
    vi.useFakeTimers()
    try {
      const before = fakeWindow(studio)
      const app = fakeApp([before])
      before.close()
      setTimeout(() => app.open(fakeWindow(studio, { loadMs: 150 })), 900)
      const pending = awaitLiveWin(app, { timeoutMs: 5_000 })
      await vi.advanceTimersByTimeAsync(1_050)
      const { win, waitedMs } = await pending
      expect(win, '交出去的窗口').not.toBeNull()
      expect(win).not.toBe(before)
      expect(win.isClosed(), '交出去的是活窗口').toBe(false)
      expect(win.isLoaded(), '交出去时文档已加载完').toBe(true)
      expect(waitedMs).toBe(1_050)
    } finally {
      vi.useRealTimers()
    }
  })

  it('有活窗口时马上返回，不等', async () => {
    const project = fakeWindow(studio)
    const app = fakeApp([fakeWindow('file:///index.html#/library'), project])
    expect(await awaitLiveWin(app, { timeoutMs: 5_000 })).toEqual({ win: project, waitedMs: 0 })
  })

  it('等满上限也没有新窗口：交 null，不拿关掉的窗口顶上', async () => {
    vi.useFakeTimers()
    try {
      const gone = fakeWindow(studio)
      const app = fakeApp([gone])
      gone.close()
      const missing = awaitLiveWin(app, { timeoutMs: 300 })
      await vi.advanceTimersByTimeAsync(300)
      const { win, waitedMs } = await missing
      expect(win).toBeNull()
      expect(waitedMs).toBe(300)
      const required = requireLiveWin(app, { timeoutMs: 100 })
      const rejection = expect(required, '一定要窗口的调用方拿到的是明说的错').rejects.toThrow('没有活窗口：等了 0.1 秒也没有新窗口出现')
      await vi.advanceTimersByTimeAsync(100)
      await rejection
    } finally {
      vi.useRealTimers()
    }
  })

  it('挑窗口：项目窗口优先，其次项目库 / 起始页，最后取最新的；全关返回 null', () => {
    const library = fakeWindow('file:///index.html#/library')
    const project = fakeWindow(studio)
    const devtools = fakeWindow('devtools://devtools/bundled/inspector.html')
    expect(pickLiveWin([library, project, devtools])).toBe(project)
    expect(pickLiveWin([devtools, library])).toBe(library)
    expect(pickLiveWin([devtools])).toBe(devtools)
    for (const win of [project, library, devtools]) win.close()
    expect(pickLiveWin([library, project, devtools])).toBeNull()
  })
})
