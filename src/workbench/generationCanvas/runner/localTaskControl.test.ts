import { notifications, notificationsStore } from '@mantine/notifications'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clearTaskCancel, isTaskCancelRequested, requestTaskCancel } from './localTaskControl'
import type { TaskCancelRoute } from '../model/taskCancelRoute'
import i18n from '../../../i18n'
import type { DesktopBridge } from '../../../desktop/bridge'

// 取消回执按桥上的真类型来 mock：主进程回的结局名写错（比如 'queue-only'），这里就编不过。
const mocks = vi.hoisted(() => ({ cancel: vi.fn(), interrupt: vi.fn<NonNullable<DesktopBridge['tasks']['comfyuiInterrupt']>>(), unwatch: vi.fn(), status: vi.fn(), preview: vi.fn(), nodes: [] as Array<{ id: string; status: string; progress: { cancel: TaskCancelRoute; updatedAt: number } }> }))
vi.mock('../../../desktop/bridge', () => ({ getDesktopBridge: () => ({ tasks: { cancel: mocks.cancel, comfyuiInterrupt: mocks.interrupt, comfyuiUnwatch: mocks.unwatch } }) }))
vi.mock('../store/generationCanvasStore', () => ({ useGenerationCanvasStore: { getState: () => ({ nodes: mocks.nodes, setNodeStatus: mocks.status }) } }))
vi.mock('../store/nodeLivePreviewStore', () => ({ useNodeLivePreviewStore: { getState: () => ({ clearPreview: mocks.preview }) } }))

async function settled() { for (let step = 0; step < 5; step++) await Promise.resolve() }
const JOB_OLD = 'local-00000000-0000-4000-8000-0000000000a1'
const JOB_NEW = 'local-00000000-0000-4000-8000-0000000000a2'
/** 在跑的节点，带它这次运行声明的停的路（运行器 / 执行者写在进度上）。 */
const running = (cancel: TaskCancelRoute) => ({ id: 'node', status: 'running', progress: { cancel, updatedAt: 1 } })

describe('cancel feedback stays with its requesting host', () => {
  beforeEach(() => { vi.clearAllMocks(); notifications.clean(); clearTaskCancel('node'); mocks.nodes = []; mocks.unwatch.mockResolvedValue(undefined) })
  it('shows local cancellation failure inline without changing the task', async () => {
    mocks.cancel.mockResolvedValue({ ok: false })
    const present = vi.fn()
    requestTaskCancel(running({ via: 'local-job', jobId: JOB_OLD }), present)
    await settled()
    expect(present).toHaveBeenCalledWith('')
    // 本机任务（antigravity、本机处理器……）停不下来说本机任务，不借 ComfyUI 的话。
    expect(present.mock.calls.at(-1)?.[0]).toBe(i18n.t('generationCommon.localTaskCancel.failed'))
    expect(mocks.status).not.toHaveBeenCalled()
    expect(notificationsStore.getState().notifications).toHaveLength(0)
  })
  it('local job cancellation that throws says the same local-task sentence; ComfyUI keeps its own', async () => {
    // 两句话都在词典里、且不是同一句：否则下面按键比对分不出走的是哪条路。
    for (const key of ['generationCommon.localTaskCancel.failed', 'generationCommon.comfyuiCancel.failed'] as const) expect(i18n.t(key)).not.toBe(key)
    expect(i18n.t('generationCommon.localTaskCancel.failed')).not.toBe(i18n.t('generationCommon.comfyuiCancel.failed'))
    mocks.cancel.mockRejectedValue(new Error('bridge gone'))
    const present = vi.fn()
    requestTaskCancel(running({ via: 'local-job', jobId: JOB_OLD }), present)
    await settled()
    expect(present.mock.calls.at(-1)?.[0]).toBe(i18n.t('generationCommon.localTaskCancel.failed'))
    clearTaskCancel('node')
    mocks.interrupt.mockResolvedValue({ ok: false, mode: 'failed' })
    const comfy = vi.fn()
    requestTaskCancel(running({ via: 'comfyui-interrupt', promptId: 'p1' }), comfy)
    await settled()
    expect(comfy.mock.calls.at(-1)?.[0]).toBe(i18n.t('generationCommon.comfyuiCancel.failed'))
  })
  it('retains the stale-task guard when cancellation finishes after a new run', async () => {
    mocks.cancel.mockResolvedValue({ ok: true })
    mocks.nodes = [running({ via: 'local-job', jobId: JOB_NEW })]
    const present = vi.fn()
    requestTaskCancel(running({ via: 'local-job', jobId: JOB_OLD }), present)
    await settled()
    expect(mocks.status).not.toHaveBeenCalled()
    expect(present.mock.calls).toEqual([['']])
  })
  it('old ComfyUI (legacy cancel) says it may only have removed the queued job, while retaining cancellation and unwatch', async () => {
    // 主进程旧服兜底回的是 legacy（electron/comfyuiProgressSocket.cancelComfyuiPrompt）：这一句以前判的是 'queue-only'，从来出不来。
    mocks.interrupt.mockResolvedValue({ ok: true, mode: 'legacy' })
    const present = vi.fn()
    requestTaskCancel(running({ via: 'comfyui-interrupt', promptId: 'queued' }), present)
    await settled()
    expect(present.mock.calls.at(-1)?.[0]).toBe(i18n.t('generationCommon.comfyuiCancel.queueOnly'))
    expect(isTaskCancelRequested('node')).toBe(true)
    expect(mocks.status).toHaveBeenCalledWith('node', 'idle')
    expect(mocks.unwatch).toHaveBeenCalledWith('queued')
    expect(notificationsStore.getState().notifications).toHaveLength(0)
  })
  it.each(['targeted', 'nothing-to-cancel'] as const)('new ComfyUI (%s) cancels quietly: no limit sentence, card back to idle', async (mode) => {
    mocks.interrupt.mockResolvedValue({ ok: true, mode })
    const present = vi.fn()
    requestTaskCancel(running({ via: 'comfyui-interrupt', promptId: 'p3' }), present)
    await settled()
    expect(present.mock.calls).toEqual([['']])
    expect(mocks.status).toHaveBeenCalledWith('node', 'idle')
  })
  it('local job confirmed by the main process returns the same run to idle', async () => {
    mocks.cancel.mockResolvedValue({ ok: true })
    mocks.nodes = [running({ via: 'local-job', jobId: JOB_OLD })]
    requestTaskCancel(running({ via: 'local-job', jobId: JOB_OLD }), vi.fn())
    expect(mocks.cancel).toHaveBeenCalledWith(JOB_OLD)
    await settled()
    expect(isTaskCancelRequested('node')).toBe(true)
    expect(mocks.status).toHaveBeenCalledWith('node', 'idle')
  })
  it('local processing only drops its registration: the executor removes its own card', () => {
    requestTaskCancel(running({ via: 'local-processing' }), vi.fn())
    expect(isTaskCancelRequested('node')).toBe(true)
    expect(mocks.preview).toHaveBeenCalledWith('node')
    expect(mocks.status).not.toHaveBeenCalled()
    expect(mocks.cancel).not.toHaveBeenCalled()
    expect(mocks.interrupt).not.toHaveBeenCalled()
  })
  it('text stream stops locally (the runner aborts the stream) and returns to idle', () => {
    requestTaskCancel(running({ via: 'text-stream' }), vi.fn())
    expect(isTaskCancelRequested('node')).toBe(true)
    expect(mocks.status).toHaveBeenCalledWith('node', 'idle')
    expect(mocks.interrupt).not.toHaveBeenCalled()
  })
  it('a run that declared no way to stop is left alone (the button is not offered either)', () => {
    const present = vi.fn()
    requestTaskCancel({ id: 'node', status: 'running', progress: {} }, present)
    requestTaskCancel({ id: 'node', status: 'success', progress: { cancel: { via: 'text-stream' } } }, present)
    expect(present).not.toHaveBeenCalled()
    expect(isTaskCancelRequested('node')).toBe(false)
    expect(mocks.status).not.toHaveBeenCalled()
  })
})
