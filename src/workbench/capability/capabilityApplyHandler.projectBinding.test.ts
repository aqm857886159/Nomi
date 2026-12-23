// 2026-09-06 根因回归：MCP lease 绑的项目 vs Nomi 里打开的项目。
// 根因合同：docs/fixes/2026-09-06-mcp-lease-project-binding.root-cause.json
//
// 主进程在 lease 校验后已经把 lease.projectId 放进渲染层 payload（rpcServer.ts rendererPayload），
// 渲染层这一族适配器过去把它丢了、改读 GUI 当前项目。两种失败各写一条：
//   · 可寻址面（asset.read / export.read）——必须**照用 lease 的 projectId**，GUI 开着谁都无关。
//   · 实时面（timeline.read / timeline.write）——必须拒，且错误点名两个项目 + 给下一步。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CANVAS_SHOTS_WITHDRAWN_OP } from '../../../electron/shared/contracts/canvasHandOver'
import { useGenerationQueueStore } from '../generationCanvas/runner/generationQueueStore'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../project/projectSessionTestHarness'
import { exportTimelineToWebm } from '../export/timelineWebmExport'
import { handleCapabilityApply } from './capabilityApplyHandler'

vi.mock('../export/timelineWebmExport', async (importOriginal) => ({
  ...await importOriginal<typeof import('../export/timelineWebmExport')>(),
  exportTimelineToWebm: vi.fn(),
}))

vi.mock('../timeline/agent/phase4CapabilityTargets', () => ({
  executeAssetReadTarget: vi.fn(async (request: { projectId?: string; input?: unknown }) => ({ forwardedProjectId: request.projectId ?? null, forwardedInput: request.input })),
  executeExportReadTarget: vi.fn(async (request: { projectId?: string }) => ({ forwardedProjectId: request.projectId ?? null })),
  executeExportWriteTarget: vi.fn(),
}))
vi.mock('../timeline/agent/timelineCapabilityTarget', () => ({
  executeTimelineReadTarget: vi.fn(() => ({ operation: 'read_timeline' })),
  executeTimelineWriteTarget: vi.fn(() => ({ applied: true })),
}))

const { executeTimelineReadTarget, executeTimelineWriteTarget } = await import('../timeline/agent/timelineCapabilityTarget')

// 「Nomi 里打开的项目」只来自窗口的项目签发点（真实 coordinator），不是保存目标这类旁路状态。
let projectSession: ProjectSessionTestHarness
async function openProject(projectId: string | null): Promise<void> {
  if (projectId) await projectSession.open(projectId)
  else projectSession.close()
}

beforeEach(() => { vi.clearAllMocks(); projectSession = createProjectSessionTestHarness() })
afterEach(() => projectSession.dispose())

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
    expect(executeTimelineReadTarget).toHaveBeenCalledWith({ operation: 'propose_edit_plan', ...plan })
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

  it('checks film readiness for both production exports and captures bytes only on request', async () => {
    await openProject('project-P')
    for (const op of ['production.export', 'production.capture-export']) {
      await expect(handleCapabilityApply(op, { runId: 'run-1' })).rejects.toThrow('durationFrames')
    }
    const { manifest } = await handleCapabilityApply('production.export', {}) as { manifest: { profile: { width: number } } }
    expect(exportTimelineToWebm).not.toHaveBeenCalled()
    const bytes = new Uint8Array([1, 2, 3])
    vi.mocked(exportTimelineToWebm).mockResolvedValueOnce(new Blob([bytes]))
    await expect(handleCapabilityApply('production.capture-export', {})).resolves.toEqual({ webmBytes: bytes.buffer })
    expect(exportTimelineToWebm).toHaveBeenCalledWith(expect.objectContaining({ width: manifest.profile.width, autoDownload: false }))
  })
})
