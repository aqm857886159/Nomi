import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ handlers: new Map<string, (event: unknown) => unknown>(), quits: [] as unknown[] }))
vi.mock('electron', () => ({ ipcMain: { handle: (channel: string, handler: (event: unknown) => unknown) => { h.handlers.set(channel, handler) } } }))
vi.mock('../ipcSenderGuard', () => ({ assertTrustedSender: () => undefined }))
vi.mock('../quitTeardown', () => ({ requestQuit: (options: unknown) => { h.quits.push(options) } }))
vi.mock('./sessionExit', () => ({ currentStartupRescue: () => null, dismissStartupRescue: () => undefined, startupRescueLogsAsked: () => undefined }))
import { registerStartupRescueIpc } from './startupRescueIpc'

describe('正常重开', () => {
  beforeEach(() => { h.handlers.clear(); h.quits = [] })
  const reopen = (busy: boolean) => {
    registerStartupRescueIpc({ isBusyForRestart: () => busy })
    return h.handlers.get('nomi:startup-rescue:reopen-normally')!({ sender: { id: 1 } })
  }

  it('有活在跑（生成中）→ 不退出', () => {
    expect(reopen(true)).toEqual({ ok: false })
    expect(h.quits).toEqual([])
  })

  it('没活 → 退出并重开', () => {
    expect(reopen(false)).toEqual({ ok: true })
    expect(h.quits).toEqual([{ reopen: true }])
  })
})
