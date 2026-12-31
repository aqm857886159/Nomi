// @vitest-environment jsdom
// 停止、IPC 出错、没拿到结果都是「不知道发没发」（null），只有主进程交回的空记录才是「没发」（[]）。
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'

const bridge = vi.hoisted(() => ({ run: vi.fn(), cancel: vi.fn<() => Promise<unknown>>(async () => ({ state: 'cancelled' })) }))

import { MAY_STILL_BE_BILLED } from '../../../electron/shared/nomiErrorCodes'
import { useToastStore } from '../toast'
import { useCustomCallTestRun } from './useCustomCallTestRun'

window.nomiDesktop = { modelCatalog: { customCallTestRun: bridge.run, customCallTestCancel: bridge.cancel } } as unknown as typeof window.nomiDesktop

const target = { vendorKey: 'acme', modelKey: 'm' } as never
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
function pendingReply() {
  let resolve!: (value: unknown) => void
  const promise = new Promise<unknown>((done) => { resolve = done })
  return { promise, resolve }
}

function open() {
  const hook = { result: {} as { current: ReturnType<typeof useCustomCallTestRun> } }
  function Probe() { hook.result.current = useCustomCallTestRun({ target, script: 'return 1', selectedMode: null }); return null }
  const root = createRoot(document.createElement('div'))
  act(() => root.render(createElement(Probe)))
  return Object.assign(hook, { close: () => act(() => root.unmount()) })
}
const transcriptOf = (state: unknown) => (state as { transcript?: unknown }).transcript

describe('试跑的请求记录', () => {
  it('IPC 出错 = 不知道', async () => {
    bridge.run.mockRejectedValueOnce(new Error('PRIVATE_IPC'))
    const hook = open()
    await act(() => hook.result.current.runTest())
    expect(transcriptOf(hook.result.current.test)).toBeNull()
    expect(hook.result.current.test).toMatchObject({ notice: expect.stringContaining(MAY_STILL_BE_BILLED['zh-CN']) })
    expect(JSON.stringify(hook.result.current.test)).not.toContain('PRIVATE_IPC')
    hook.close()
  })

  it('没拿到结果 = 不知道', async () => {
    bridge.run.mockResolvedValueOnce({ state: 'cancelled' })
    const hook = open()
    await act(() => hook.result.current.runTest())
    expect(transcriptOf(hook.result.current.test)).toBeNull()
  })

  it('停止试跑 = 不知道', async () => {
    bridge.run.mockReturnValueOnce(new Promise(() => undefined))
    const hook = open()
    act(() => { void hook.result.current.runTest() })
    await act(() => hook.result.current.cancelTest())
    expect(hook.result.current.test).toMatchObject({ phase: 'done', errorMessage: expect.stringContaining(MAY_STILL_BE_BILLED['zh-CN']) })
    expect(transcriptOf(hook.result.current.test)).toBeNull()
  })

  it('受理停止并非终态，保留随后主进程交回的取消和费用提醒', async () => {
    const run = pendingReply()
    bridge.run.mockReturnValueOnce(run.promise)
    bridge.cancel.mockResolvedValueOnce({ state: 'cancelling' })
    const hook = open()
    act(() => { void hook.result.current.runTest() })
    await act(() => hook.result.current.cancelTest())
    expect(hook.result.current.test).toMatchObject({ phase: 'cancelling' })
    await act(async () => run.resolve({
      state: 'cancelled', result: { ok: false, assets: [], transcript: [], errorMessage: 'PRIVATE_RUN', durationMs: 5 },
    }))
    expect(hook.result.current.test).toMatchObject({
      phase: 'done', ok: false, transcript: null, errorMessage: expect.stringContaining(MAY_STILL_BE_BILLED['zh-CN']),
    })
    hook.close()
  })

  it('结果比停止回执先到时，迟来的回执不能覆盖成功', async () => {
    const run = pendingReply()
    const cancel = pendingReply()
    bridge.run.mockReturnValueOnce(run.promise)
    bridge.cancel.mockReturnValueOnce(cancel.promise)
    const hook = open()
    act(() => { void hook.result.current.runTest() })
    act(() => { void hook.result.current.cancelTest() })
    await act(async () => run.resolve({
      state: 'succeeded', result: { ok: true, text: 'OK', assets: [], transcript: [], durationMs: 8 },
    }))
    await act(async () => cancel.resolve({ state: 'cancelling' }))
    expect(hook.result.current.test).toMatchObject({ phase: 'done', ok: true, text: 'OK' })
    hook.close()
  })

  it.each(['null', 'reject'])('停止未确认（%s）时不许重复付费试跑，继续接收原结果', async (kind) => {
    const run = pendingReply()
    bridge.run.mockReturnValueOnce(run.promise)
    if (kind === 'null') bridge.cancel.mockResolvedValueOnce(null)
    else bridge.cancel.mockRejectedValueOnce(new Error('PRIVATE_CANCEL'))
    const hook = open()
    const count = bridge.run.mock.calls.length
    act(() => { void hook.result.current.runTest() })
    await act(() => hook.result.current.cancelTest())
    expect(hook.result.current.test).toMatchObject({ phase: 'cancelling', unconfirmed: true })
    act(() => { void hook.result.current.runTest() })
    expect(bridge.run.mock.calls).toHaveLength(count + 1)
    await act(async () => run.resolve({
      state: 'failed', result: { ok: false, errorMessage: 'PRIVATE_SCRIPT', assets: [], transcript: [], durationMs: 8 },
    }))
    const { test } = hook.result.current
    expect(test).toMatchObject({ phase: 'done', ok: false, errorMessage: 'PRIVATE_SCRIPT', transcript: [] })
    if (test.phase !== 'done') throw new Error('missing result')
    expect(test.notice).toBeTruthy()
    expect(test.notice).not.toContain('PRIVATE_')
    hook.close()
  })

  it('主进程交回空记录 = 没发，原样保留', async () => {
    bridge.run.mockResolvedValueOnce({ result: { ok: false, assets: [], transcript: [], durationMs: 1 } })
    const hook = open()
    await act(() => hook.result.current.runTest())
    expect(transcriptOf(hook.result.current.test)).toEqual([])
  })

  it('试跑中关掉编辑器：尝试停止，说清尚未确认与可能扣费', () => {
    const push = vi.spyOn(useToastStore.getState(), 'push')
    bridge.run.mockReturnValueOnce(new Promise(() => undefined))
    const hook = open()
    act(() => { void hook.result.current.runTest() })
    hook.close()
    expect(bridge.cancel).toHaveBeenCalled()
    expect(push.mock.calls.map(([toast]) => toast.message)).toEqual([expect.stringContaining(MAY_STILL_BE_BILLED['zh-CN'])])
    push.mockRestore()
  })

  it('没在试跑时关掉：什么都不说', () => {
    const push = vi.spyOn(useToastStore.getState(), 'push')
    open().close()
    expect(push).not.toHaveBeenCalled()
    push.mockRestore()
  })
})
