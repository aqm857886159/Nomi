import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EXPORT_GATE_ID, writeAwaitingExportRun } from '../../tests/ux/_awaitingExportRun.mjs'
import { handleCapabilityApply } from '../../src/workbench/capability/capabilityApplyHandler'
import { createProjectSessionTestHarness } from '../../src/workbench/project/projectSessionTestHarness'
import { buildProductionRunView } from '../../src/workbench/production/productionRunView'
import { loadTimeline } from '../../src/workbench/timeline/kernel/timelineSavedForm'
import { useWorkbenchStore } from '../../src/workbench/workbenchStore'
import { ExportFailedError } from '../shared/contracts/exportTypes'
import { createProductionRunRepository } from './productionRunRepository'
import { createProductionRunService } from './productionRunService'

// 制作流程导出没做出来：停在这一步，任务卡上说清是哪一段、为什么。窗口这一侧用真的处理函数，
// 主进程那一侧用真的仓库和驱动；只替掉「把网页素材存到本机」和「渲染」。
const PROJECT = 'project-1'
const RUN = 'run-export'
const SECONDS = 5

/** 六镜各 5 秒、一条字幕、两处转场：制作流程要求的最小成片。每镜都还挂着网页链接。 */
function film() {
  const clips = Array.from({ length: 6 }, (_, index) => ({
    id: `c${index + 1}`, type: 'video' as const, sourceNodeId: `n${index + 1}`, label: `海边${index + 1}`, url: `https://cdn.test/${index + 1}.mp4`,
    startFrame: index * SECONDS * 24, endFrame: (index + 1) * SECONDS * 24, frameCount: SECONDS * 24, offsetStartFrame: 0, offsetEndFrame: 0,
  }))
  return loadTimeline({
    fps: 24,
    tracks: [{ id: 'videoTrack', type: 'video', clips }],
    textClips: [{ id: 't1', text: '到海边了', startFrame: 0, endFrame: 48, style: 'caption' }],
    transitions: [{ fromClipId: 'c1', toClipId: 'c2', type: 'dissolve', durationFrames: 6 }, { fromClipId: 'c3', toClipId: 'c4', type: 'dissolve', durationFrames: 6 }],
  }).timeline
}

describe('制作流程导出没做出来', () => {
  let importRemoteUrl: ReturnType<typeof vi.fn>
  const before = useWorkbenchStore.getState().timeline
  let projectSession: ReturnType<typeof createProjectSessionTestHarness>
  beforeEach(async () => {
    importRemoteUrl = vi.fn(async ({ url }: { url: string }) => ({ ok: true, asset: { id: url, data: { url: `nomi-local://asset/${PROJECT}/assets/${path.basename(url)}` } } }))
    vi.stubGlobal('window', { nomiDesktop: { assets: { importRemoteUrl } }, location: { hash: '' }, dispatchEvent: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() })
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true })))
    // 导出读的是窗口里的时间轴，窗口只替自己打开着的那个项目办。
    projectSession = createProjectSessionTestHarness()
    await projectSession.open(PROJECT)
    useWorkbenchStore.setState({ timeline: film() })
  })
  afterEach(() => { projectSession.dispose(); vi.unstubAllGlobals(); useWorkbenchStore.setState({ timeline: before }) })

  async function approveExport(executeProductionExport?: () => Promise<never>) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-run-export-'))
    writeAwaitingExportRun({ projectDir: root, projectId: PROJECT, runId: RUN, shots: 6 })
    const service = createProductionRunService({
      repository: createProductionRunRepository({ projectDirResolver: () => root }),
      projectRootResolver: () => root,
      requestRenderer: async (op, payload) => structuredClone(await handleCapabilityApply(op, payload)),
      ...(executeProductionExport ? { executeProductionExport } : {}),
    })
    await service.command(PROJECT, RUN, { commandId: 'approve', expectedRevision: 0, type: 'gate.decide', humanGesture: true, payload: { gateId: EXPORT_GATE_ID, status: 'approved' }, issuedAt: new Date().toISOString() })
    await vi.waitFor(() => expect(service.readFull(PROJECT, RUN).status).toBe('needs_attention'), 5_000)
    return service.readFull(PROJECT, RUN)
  }

  it('有一段网页素材存不下来：点名那一段和原因，任务卡说的就是这句', async () => {
    importRemoteUrl.mockImplementation(async ({ url }: { url: string }) => url.endsWith('/3.mp4')
      ? { ok: false, failure: { code: 'capability_execution_failed', reason: 'link-expired' } }
      : { ok: true, asset: { id: url, data: { url: `nomi-local://asset/${PROJECT}/assets/${path.basename(url)}` } } })
    const run = await approveExport()
    expect(run.stop).toMatchObject({ reason: 'failed', detail: expect.stringContaining('海边3') })
    expect(run.stop?.detail).not.toContain('海边2')
    expect(buildProductionRunView(run).detail).toBe(run.stop?.detail)
  })

  it('主进程渲染不出来：用它写好的那句；没有写好的句子就不带，任务卡说通用说明', async () => {
    const said = await approveExport(async () => { throw new ExportFailedError('asset_unreadable', '00:10 处的「3.mp4」读不出来') })
    expect(said.stop?.detail).toBe('00:10 处的「3.mp4」读不出来')
    const raw = await approveExport(async () => { throw new Error('ENOENT /private/x') })
    expect(raw.stop).toEqual({ reason: 'failed', at: expect.any(String) })
    expect(buildProductionRunView(raw)).toMatchObject({ descriptionKey: 'generationCommon.production.description.needsAttention' })
    expect(buildProductionRunView(raw)).not.toHaveProperty('detail')
  })
})
