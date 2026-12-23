import { batchPlacement } from './batchPlacement'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { SurfacePortWireError } from '../../../../electron/shared/surfacePortBinding'

// UXC-032：「生成整组」确认 / 开出价阶段抛错，不再被吞：点了生成要说一声；正常启动不多弹。
const confirmMock = vi.fn()
vi.mock('./batchPlanPreview', () => ({ confirmAndRunPlan: (...args: unknown[]) => confirmMock(...args) }))
const feedback = vi.fn()
vi.mock('./canvasFeedback', () => ({ reportCanvasFeedback: (...args: unknown[]) => feedback(...args) }))
vi.mock('../../project/projectCanvasReadSurface', async (original) => ({
  ...(await original<typeof import('../../project/projectCanvasReadSurface')>()),
  withProjectAction: (run: (issued: unknown) => unknown) => run({ binding: { projectId: 'project-a' } }),
}))
vi.mock('../runner/generationScopeFacts', () => ({
  hasSelectableCanvasScope: () => true,
  canvasScopeUnselectableReasons: () => undefined,
  planCanvasGenerationScope: () => ({ rows: [], members: [] }),
}))

const { runGroupGenerate } = await import('./groupGenerate')
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

describe('runGroupGenerate 失败说明', () => {
  beforeEach(() => { confirmMock.mockReset(); feedback.mockReset() })

  it('确认 / 开出价阶段抛错：返回值不变，但报一条错误', async () => {
    confirmMock.mockRejectedValue(new Error('consent ipc failed'))
    expect(runGroupGenerate(['a', 'b'], batchPlacement({ kind: 'frame', groupId: 'group' }))).toBe('started')
    await flush()
    expect(feedback).toHaveBeenCalledTimes(1)
    expect(feedback.mock.calls[0]?.[0]).toBe(i18n.t('generationCommon.batchPlan.exception'))
    expect(feedback.mock.calls[0]?.[1]).toBe('error')
  })

  it('提交前换了项目（project_binding_stale）= 取消，不报失败', async () => {
    confirmMock.mockRejectedValue(new SurfacePortWireError('project_binding_stale'))
    runGroupGenerate(['e', 'f'], batchPlacement({ kind: 'frame', groupId: 'group' }))
    await flush()
    expect(feedback).not.toHaveBeenCalled()
  })

  it('正常启动：不出失败说明', async () => {
    confirmMock.mockResolvedValue('started')
    expect(runGroupGenerate(['c', 'd'], batchPlacement({ kind: 'frame', groupId: 'group' }))).toBe('started')
    await flush()
    expect(feedback).not.toHaveBeenCalled()
  })
})
