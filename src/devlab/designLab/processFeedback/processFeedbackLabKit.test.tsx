// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { asUrl } from '../../../workbench/generationCanvas/runner/referenceUrl'
import { useGenerationCanvasStore } from '../../../workbench/generationCanvas/store/generationCanvasStore'
import { advanceProcessFeedback, ProcessFeedbackStage } from './processFeedbackLabKit'

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

it('已完成样张写出时间轴可识别的绝对地址，时间轴立即画出结果图；换回根相对路径则变空 (#193)', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  try {
    await act(async () => root.render(createElement(ProcessFeedbackStage, { kind: 'image', stage: 'generating' })))
    await act(async () => advanceProcessFeedback('saved'))

    const savedUrl = useGenerationCanvasStore.getState().nodes[0]?.result?.url ?? ''
    expect(savedUrl).toMatch(/^https?:\/\/.+\/fixtures\/process-feedback-result\.svg$/)
    expect(asUrl(savedUrl)).toBe(savedUrl)

    const timeline = host.querySelector('[data-process-timeline]')
    const img = timeline?.querySelector('[data-clip-layer="picture"] img') as HTMLImageElement | null
    expect(img).not.toBeNull()
    expect(img?.src).toBe(savedUrl)
    expect(timeline?.textContent ?? '').not.toContain('还没有')

    // 反证：换回裸根相对路径时，asUrl 判空，时间轴画面层不再渲染图片。
    expect(asUrl('/fixtures/process-feedback-result.svg')).toBe('')
    await act(async () => {
      useGenerationCanvasStore.getState().addNodeResult(
        'process-feedback-node',
        { id: 'pf-bare', type: 'image', url: '/fixtures/process-feedback-result.svg', createdAt: Date.now() },
        undefined,
        'pf-run',
      )
    })
    expect(timeline?.querySelector('[data-clip-layer="picture"] img')).toBeNull()
  } finally {
    await act(async () => root.unmount())
  }
})
