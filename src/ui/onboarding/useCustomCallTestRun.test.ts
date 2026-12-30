// @vitest-environment jsdom
// 停止、IPC 出错、没拿到结果都是「不知道发没发」（null），只有主进程交回的空记录才是「没发」（[]）。
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'

const bridge = vi.hoisted(() => ({ run: vi.fn(), cancel: vi.fn(async () => undefined) }))

import { MAY_STILL_BE_BILLED } from '../../../electron/shared/nomiErrorCodes'
import { useToastStore } from '../toast'
import { useCustomCallTestRun } from './useCustomCallTestRun'

window.nomiDesktop = { modelCatalog: { customCallTestRun: bridge.run, customCallTestCancel: bridge.cancel } } as unknown as typeof window.nomiDesktop

const target = { vendorKey: 'acme', modelKey: 'm' } as never
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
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
    bridge.run.mockRejectedValueOnce(new Error('ipc'))
    const hook = open()
    await act(() => hook.result.current.runTest())
    expect(transcriptOf(hook.result.current.test)).toBeNull()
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

  it('主进程交回空记录 = 没发，原样保留', async () => {
    bridge.run.mockResolvedValueOnce({ result: { ok: false, assets: [], transcript: [], durationMs: 1 } })
    const hook = open()
    await act(() => hook.result.current.runTest())
    expect(transcriptOf(hook.result.current.test)).toEqual([])
  })

  it('试跑中关掉编辑器：停下来，并说清可能已经扣了钱', () => {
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
