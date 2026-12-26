// 2026-09-06 根因回归：MCP lease 绑的项目 vs Nomi 里打开的项目。
// 根因合同：docs/fixes/2026-09-06-mcp-lease-project-binding.root-cause.json
//
// 主进程在 lease 校验后已经把 lease.projectId 放进渲染层 payload（rpcServer.ts rendererPayload），
// 渲染层这一族适配器过去把它丢了、改读 GUI 当前项目。两种失败各写一条：
//   · 可寻址面（asset.read / export.read）——必须**照用 lease 的 projectId**，GUI 开着谁都无关。
//   · 实时面（timeline.read / timeline.write）——必须拒，且错误点名两个项目 + 给下一步。
// 2026-12-23 起默认拒：没有打开任何项目也算不是它，放行的只有 capabilityProjectBinding 里写了理由的两份名单。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CANVAS_SHOTS_WITHDRAWN_OP, HAND_OVER_SHOTS_OP } from '../../../electron/shared/contracts/canvasHandOver'
import { bindConfirmDialogHost, type DialogRequest } from '../../design/confirmDialogStore'
import * as timelineMedia from '../export/timelineMedia'
import { useGenerationQueueStore } from '../generationCanvas/runner/generationQueueStore'
import { useSpendConfirmStore } from '../generationCanvas/spend/spendConfirm'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../project/projectSessionTestHarness'
import { setActiveWorkbenchProjectSaveTarget } from '../project/workbenchProjectSession'
import { handleCapabilityApply } from './capabilityApplyHandler'

vi.mock('../timeline/agent/phase4CapabilityTargets', () => ({
  executeAssetReadTarget: vi.fn(async (request: { projectId?: string; input?: unknown }) => ({ forwardedProjectId: request.projectId ?? null, forwardedInput: request.input })),
  executeExportReadTarget: vi.fn(async (request: { projectId?: string }) => ({ forwardedProjectId: request.projectId ?? null })),
  executeExportWriteTarget: vi.fn(),
}))
vi.mock('../timeline/agent/timelineCapabilityTarget', () => ({
  executeTimelineReadTarget: vi.fn(() => ({ operation: 'read_timeline' })),
  previewTimelineEditPlan: vi.fn(() => ({ operation: 'propose_edit_plan', ok: true })),
  executeTimelineWriteTarget: vi.fn(() => ({ applied: true })),
}))

const { executeTimelineReadTarget, previewTimelineEditPlan, executeTimelineWriteTarget } = await import('../timeline/agent/timelineCapabilityTarget')

// 「Nomi 里打开的项目」只来自窗口的项目签发点（真实 coordinator），不是保存目标这类旁路状态。
let projectSession: ProjectSessionTestHarness
async function openProject(projectId: string | null): Promise<void> {
  if (projectId) await projectSession.open(projectId)
  else projectSession.close()
  // 真窗口打开项目时同时接上它的自动保存：没人存盘的窗口也不算开着（写了落不了盘）。
  setActiveWorkbenchProjectSaveTarget(projectId ? { projectId, canPersist: () => true, persist: async () => null } : null)
}

beforeEach(() => { vi.clearAllMocks(); projectSession = createProjectSessionTestHarness() })
afterEach(() => { setActiveWorkbenchProjectSaveTarget(null); projectSession.dispose() })

it('cancels only the notified project’s queued shot after switching projects', async ({ onTestFinished }) => {
  const queue = useGenerationQueueStore.getState()
  onTestFinished(() => useGenerationQueueStore.setState(queue, true))
  await openProject('project-P')
  const original = queue.enqueueBatch([['shot']], 'project-P')
  queue.attachCanvasConsent(original, new Map([['shot', 'run-1']]))
  await openProject('project-Q')
  const active = queue.enqueueBatch([['shot']], 'project-Q')
  queue.attachCanvasConsent(active, new Map([['shot', 'run-1']]))

  await handleCapabilityApply(CANVAS_SHOTS_WITHDRAWN_OP, { projectId: 'project-P', runRecordIds: ['run-1'] })

  const { entries } = useGenerationQueueStore.getState()
  expect(entries).toContainEqual(expect.objectContaining({ batchId: original, state: 'cancelled' }))
  expect(entries).toContainEqual(expect.objectContaining({ batchId: active, state: 'queued' }))
})

describe('MCP lease project binding at the renderer capability boundary', () => {
  it.each([
    ['no project open', null],
    ['a different project open', 'project-Q'],
  ])('addresses asset.read and export.read by the lease project with %s', async (_label, open) => {
    await openProject(open as string | null)
    await expect(handleCapabilityApply('asset.read', { projectId: 'project-P', operation: 'search_media' }))
      .resolves.toMatchObject({ forwardedProjectId: 'project-P' })
    await expect(handleCapabilityApply('export.read', { projectId: 'project-P', jobId: 'job-1' }))
      .resolves.toEqual({ forwardedProjectId: 'project-P' })
  })

  // 载荷是传输形状（leaseHandle/projectId 仍在里面），语义 schema 是 strict 的：整包 spread 会把
  // leaseHandle/projectId 一起带进语义输入 → capability_input_invalid，也就是 nomi_media_query
  // 在真宿主上从来没成功过的那条（真机旅程当场撞出来的）。所以按面逐字段搭。
  //
  // 阶段 5a：`operation` 的值**就是**语义动作名。以前这里是 `list → search_media` 那条反向映射
  // 的断言，映射随「两个 profile 同源」一起删掉了；这条断言现在证的是另一件事——
  // 传输字段被正确剥掉、缺省值（`query: ''`）仍由渲染层补齐。
  it.each([
    [{ operation: 'search_media', limit: 5 }, { operation: 'search_media', query: '', limit: 5 }],
    [{ operation: 'get_media', assetId: 'asset-1' }, { operation: 'get_media', assetId: 'asset-1' }],
    [{ operation: 'read_waveform', assetId: 'asset-1', buckets: 8 }, { operation: 'read_waveform', assetId: 'asset-1', buckets: 8 }],
    [{ operation: 'read_waveform', assetId: 'a', startSeconds: 0, endSeconds: 2, query: 'ignored' },
      { operation: 'read_waveform', assetId: 'a', startSeconds: 0, endSeconds: 2 }],
    [{ operation: 'inspect_source_range', assetId: 'a', startFrame: 0, endFrame: 30, buckets: 3 },
      { operation: 'inspect_source_range', assetId: 'a', startFrame: 0, endFrame: 30 }],
  ])('builds a strict semantic asset.read input from the transport payload (%o)', async (payload, expected) => {
    await openProject('project-P')
    const result = await handleCapabilityApply('asset.read', {
      ...payload, projectId: 'project-P', leaseHandle: 'lease-handle-value',
    }) as { forwardedInput: Record<string, unknown> }
    expect(result.forwardedInput).toEqual(expected)
  })

  it.each([
    ['no project open', null],
    ['a different project open', 'project-Q'],
  ])('refuses realtime timeline routes with an actionable error when there is %s', async (_label, open) => {
    await openProject(open as string | null)
    for (const op of ['timeline.read', 'timeline.write'] as const) {
      const failure = await handleCapabilityApply(op, { projectId: 'project-P', operation: 'preview' }).catch((error: unknown) => error)
      expect(failure).toBeInstanceOf(Error)
      const error = failure as Error & { code?: string }
      expect(error.code).toBe('project_binding_mismatch')
      // 可行动：点名 lease 绑的项目、现在打开的项目、下一步。不是裸 project_scope_required。
      expect(error.message).toContain('project-P')
      expect(error.message).toContain(open ?? '没有打开任何项目')
      expect(error.message).not.toContain('project_scope_required')
    }
    expect(executeTimelineReadTarget).not.toHaveBeenCalled()
    expect(executeTimelineWriteTarget).not.toHaveBeenCalled()
  })

  it('passes the lease project into the timeline write target once the bound project is the open one', async () => {
    await openProject('project-P')
    await expect(handleCapabilityApply('timeline.write', {
      projectId: 'project-P', operation: 'apply', plan: { planId: 'plan-1', baseRevision: 'rev-1' },
    })).resolves.toEqual({ applied: true })
    expect(executeTimelineWriteTarget).toHaveBeenCalledWith(expect.objectContaining({
      projectId: 'project-P',
      input: { operation: 'apply_edit_plan', planId: 'plan-1', baseRevision: 'rev-1' },
      preconditions: { timeline: { revision: 'rev-1' } },
      receiptProposalId: 'mcp-edit:renderer', approvalId: 'mcp-host:renderer', actionHash: 'mcp-action:renderer',
    }))
  })

  it('keeps preview read-only and binds undo to the expected revision and original session', async () => {
    await openProject('project-P')
    const plan = { planId: 'plan-1', baseRevision: 'old' }
    await handleCapabilityApply('timeline.write', { projectId: 'project-P', operation: 'preview', plan })
    expect(previewTimelineEditPlan).toHaveBeenCalledWith(plan, { projectId: 'project-P', signal: expect.any(AbortSignal) })
    expect(executeTimelineWriteTarget).not.toHaveBeenCalled()

    await handleCapabilityApply('timeline.write', {
      projectId: 'project-P', operation: 'undo', plan, expectedRevision: 'new', changeId: 'change-1', reason: 'revise',
      receiptProposalId: 'proposal', approvalId: 'approval', actionHash: 'hash',
    })
    const [request] = vi.mocked(executeTimelineWriteTarget).mock.calls[0]!
    expect(request).toMatchObject({
      input: { operation: 'undo_timeline_edit', expectedRevision: 'new', changeId: 'change-1', reason: 'revise' },
      preconditions: { timeline: { revision: 'new' } },
      receiptProposalId: 'proposal', approvalId: 'approval', actionHash: 'hash',
    })
    expect(request.assertCurrent).not.toThrow()
    await openProject('project-Q')
    expect(request.assertCurrent).toThrow('surface_port_stale')
  })

  it('exports only the bound project through prepareTimelineExport and stops cleanly on media errors', async ({ onTestFinished }) => {
    await openProject('project-P')
    const save = vi.spyOn(timelineMedia, 'saveTimelineMedia')
    onTestFinished(() => { save.mockRestore() })

    await expect(handleCapabilityApply('production.export', { runId: 'run-1' })).resolves.toMatchObject({
      manifest: { profile: { width: expect.any(Number) } },
    })
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'project-P' }))

    await expect(handleCapabilityApply('production.export', {})).resolves.toMatchObject({
      manifest: { profile: { width: expect.any(Number) } },
    })
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ projectId: 'project-P' }))

    save.mockRejectedValueOnce(new timelineMedia.TimelineMediaError('missing shot 3'))
    await expect(handleCapabilityApply('production.export', {})).resolves.toEqual({ stopped: 'missing shot 3' })
    await expect(handleCapabilityApply('production.capture-export', {})).rejects.toThrow('production.capture-export')
  })
})

const BINDING_MISMATCH = 'project_binding_mismatch'

/** 闸放没放行：只看它有没有以「项目对不上」拒绝；放行之后各操作自己成不成，由各自的测试管。 */
async function refusedByBinding(op: string, payload: Record<string, unknown> = {}): Promise<boolean> {
  const failure = await handleCapabilityApply(op, { projectId: 'project-P', ...payload }).then(() => null, (error: unknown) => error)
  return (failure as { code?: string } | null)?.code === BINDING_MISMATCH
}

describe('a window only serves the project it has open', () => {
  // 名字没人认识的操作也在里面：以后新加的操作，不登记就是拒。
  it.each([
    'document.write', 'layout.read', 'layout.write', 'canvas.write', 'canvas.read-doc', 'canvas.apply', 'timeline.read', 'timeline.write',
    'storyboard.present', 'production.materialize-storyboard', 'production.plan-storyboard', 'production.arrange',
    'production.export', 'production.capture-export', 'an.operation-added-later',
  ])('refuses %s while no project, or another project, is open', async (op) => {
    await openProject(null)
    expect(await refusedByBinding(op)).toBe(true)
    await openProject('project-Q')
    expect(await refusedByBinding(op)).toBe(true)
    await openProject('project-P')
    expect(await refusedByBinding(op)).toBe(false)
  })

  it.each([
    'production.verify-shots', HAND_OVER_SHOTS_OP, 'director.preview-blocks',
    'storyboard.has-design', 'storyboard.upsert-design', 'storyboard.patch-design', 'storyboard.extend-design',
  ])('still answers %s with no project open, but never from another project', async (op) => {
    await openProject(null)
    expect(await refusedByBinding(op)).toBe(false)
    await openProject('project-Q')
    expect(await refusedByBinding(op)).toBe(true)
  })
})

// 花钱、落方案、删连接的确认卡停在项目库页也必须弹得出来：弹不出来，外面那一头就一直等着一张没人看得见的卡。
describe('confirmation cards show while no project is open', () => {
  const dialogs: DialogRequest[] = []
  beforeEach(() => { bindConfirmDialogHost((card) => dialogs.push(card)) })
  afterEach(() => {
    bindConfirmDialogHost(null)
    for (const card of dialogs.splice(0)) card.resolve(false)
  })

  it.each([
    ['spend.confirm', { nodeId: 'shot-1', vendor: 'acme', modelKey: 'dream-1', intent: 'text_to_video', projectName: '雨夜' }],
    ['plan.confirm', { count: 3, titles: ['第一镜'] }],
    ['generation.gate.confirm', { challengeId: 'challenge-1', projectName: '雨夜', shotSummary: '第一镜', model: 'dream-1', maximumCost: 1, currency: 'CNY' }],
  ])('%s', async (op, payload) => {
    await openProject(null)
    const reply = handleCapabilityApply(op, { projectId: 'project-P', ...payload })
    await vi.waitFor(() => expect(useSpendConfirmStore.getState().pending).not.toBeNull())
    useSpendConfirmStore.getState().resolvePending(true)
    await expect(reply).resolves.toMatchObject({ confirmed: true })
  })

  it('provider.remove.confirm', async () => {
    await openProject(null)
    // 连接不属于某个项目，主进程这张卡的载荷里本来就没有项目编号。
    const reply = handleCapabilityApply('provider.remove.confirm', {
      vendorKey: 'acme', vendorName: 'Acme Studio', target: 'models', modelKeys: ['m1'], modelLabels: ['Dream 1'],
    })
    await vi.waitFor(() => expect(dialogs).toHaveLength(1))
    dialogs[0]!.resolve(true)
    await expect(reply).resolves.toEqual({ confirmed: true })
  })
})
