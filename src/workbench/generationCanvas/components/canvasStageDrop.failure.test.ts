import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'

// UXC-029 / UXC-043：拖入素材——整条导入链路抛异常要说一声；部分失败 / 超限的提示走 i18n（英文界面不冒中文）。
vi.mock('../../project/projectCanvasReadSurface', () => {
  const project = { binding: { projectId: 'project-a', immutableProjectUuid: 'uuid-a', projectGeneration: 1 }, signal: new AbortController().signal, assertCurrent: () => undefined }
  return { withProjectAction: (run: (issued: typeof project) => unknown) => run(project), isProjectExecutionContextCurrent: () => true }
})
const importMock = vi.fn()
vi.mock('../adapters/assetImportAdapter', () => ({ importLocalMediaFilesToGenerationCanvas: (...args: unknown[]) => importMock(...args) }))
const feedback = vi.fn()
vi.mock('./canvasFeedback', () => ({ reportCanvasFeedback: (...args: unknown[]) => feedback(...args) }))

const { importLocalFilesToGenerationCanvas } = await import('./canvasStageDrop')
const files = [new File(['x'], 'a.png', { type: 'image/png' })]
const run = (): Promise<string[]> => importLocalFilesToGenerationCanvas(files, { basePosition: { x: 0, y: 0 } })

describe('importLocalFilesToGenerationCanvas 失败说明', () => {
  beforeEach(() => { importMock.mockReset(); feedback.mockReset() })

  it('整条导入链路抛异常：返回空数组，并报一条错误（不再静默）', async () => {
    importMock.mockRejectedValue(new Error('boom'))
    await expect(run()).resolves.toEqual([])
    expect(feedback).toHaveBeenCalledTimes(1)
    expect(feedback.mock.calls[0]?.[0]).toBe(i18n.t('generationCommon.canvas.importFailedAll'))
    expect(feedback.mock.calls[0]?.[1]).toBe('error')
  })

  it('全部成功：不出任何失败说明', async () => {
    importMock.mockResolvedValue({ succeededNodeIds: ['n1'], skippedOverLimitCount: 0, rejected: [], failedCount: 0 })
    await expect(run()).resolves.toEqual(['n1'])
    expect(feedback).not.toHaveBeenCalled()
  })

  it('超限 / 部分失败：提示走 i18n，英文界面没有汉字', async () => {
    importMock.mockResolvedValue({ succeededNodeIds: [], skippedOverLimitCount: 3, rejected: [], failedCount: 2 })
    const lng = i18n.language
    await i18n.changeLanguage('en')
    try {
      await run()
    } finally {
      await i18n.changeLanguage(lng)
    }
    const message = String(feedback.mock.calls[0]?.[0])
    expect(message).toContain('3')
    expect(message).toContain('2')
    expect(message).not.toMatch(/[㐀-鿿]/)
  })
})
