import React from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createReactTestRenderer } from '../../workbench/ai/v4/testReactRenderer'
import { StartupRescueBanner } from './StartupRescueBanner'

const h = vi.hoisted(() => ({
  rescue: null as { offerLogs: boolean } | null,
  bridge: { logsAsked: 0, dismiss: 0, reopen: 0 },
  busy: false,
  keys: new Set<string>(),
  feedback: [] as unknown[],
  buttons: new Map<string, () => void>(),
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => { h.keys.add(key); return key } }) }))
const bridge = {
  get: async () => h.rescue,
  logsAsked: async () => { h.bridge.logsAsked += 1 },
  dismiss: async () => { h.bridge.dismiss += 1 },
  reopenNormally: async () => { h.bridge.reopen += 1; return { ok: !h.busy } },
}
vi.mock('../community/FeedbackButton', () => ({ openFeedbackFor: (request: unknown) => { h.feedback.push(request) } }))
vi.mock('./HotfixBanner', () => ({ LIBRARY_STRIP_SURFACE: '' }))
vi.mock('../../design', () => ({
  ICON_TIERS: { corner: {} },
  WorkbenchButton: ({ children, onClick }: { children: string; onClick: () => void }) => {
    h.buttons.set(children, onClick)
    return React.createElement('button', null, children)
  },
  WorkbenchIconButton: ({ label, onClick }: { label: string; onClick: () => void }) => {
    h.buttons.set(label, onClick)
    return React.createElement('button', null, label)
  },
}))

const SEND = 'appShell.startupRescue.sendLogs'

async function mount() {
  const renderer = createReactTestRenderer()
  const settle = async () => {
    for (let index = 0; index < 5; index += 1) {
      await new Promise<void>((resolve) => { setImmediate(resolve) })
      renderer.flushPassiveEffects()
    }
  }
  renderer.render(React.createElement(StartupRescueBanner))
  await settle()
  return { settle, press: async (key: string) => { h.buttons.get(key)!(); h.buttons.clear(); await settle() } }
}

describe('换方式打开后的那一条', () => {
  beforeEach(() => { vi.stubGlobal('window', { nomiDesktop: { startupRescue: bridge } }); h.rescue = null; h.busy = false; h.keys.clear(); h.bridge = { logsAsked: 0, dismiss: 0, reopen: 0 }; h.feedback = []; h.buttons.clear() })

  it('照常打开：什么都不出', async () => {
    await mount()
    expect(h.buttons.size).toBe(0)
  })

  it('不点就不发；点「发送日志」打开现成反馈卡一次，按钮收掉', async () => {
    h.rescue = { offerLogs: true }
    const view = await mount()
    expect(h.feedback).toEqual([])
    await view.press(SEND)
    expect(h.feedback).toHaveLength(1)
    expect(h.bridge.logsAsked).toBe(1)
    expect(h.buttons.has(SEND)).toBe(false)
  })

  it('这一轮问过了：只剩「正常重开」', async () => {
    h.rescue = { offerLogs: false }
    const view = await mount()
    expect(h.buttons.has(SEND)).toBe(false)
    await view.press('appShell.startupRescue.reopen')
    expect(h.bridge.reopen).toBe(1)
  })

  it('有活在跑：不重开，条子上说一声', async () => {
    h.rescue = { offerLogs: false }
    h.busy = true
    const view = await mount()
    await view.press('appShell.startupRescue.reopen')
    expect(h.bridge.reopen).toBe(1)
    expect(h.keys).toContain('appShell.startupRescue.busy')
  })
})
