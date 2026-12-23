// @vitest-environment jsdom
// 五个播放面各自真渲染一遍（时间轴预览另见 previewWebVideoHeal.test.tsx）：
// 说的是同一句真原因；指针经过不再下；人又点一次才再试；存好就换成本机那份。
import React, { act } from 'react'
import { ReactFlowProvider } from '@xyflow/react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import { AssetPreviewDialog } from '../workbench/assets/AssetPreviewDialog'
import type { GenerationCanvasNode } from '../workbench/generationCanvas/model/generationCanvasTypes'
import ClipNodePreview from '../workbench/generationCanvas/nodes/ClipNodePreview'
import NodeMediaPreviewDialog from '../workbench/generationCanvas/nodes/NodeMediaPreviewDialog'
import { NodeVideoPlaybackGuard } from '../workbench/generationCanvas/nodes/NodeVideoPlaybackGuard'
import { NodeVideoSessionProvider } from '../workbench/generationCanvas/nodes/NodeVideoSession'
import { describeMissingMedia, resetRemoteMediaSavesForTests } from '../workbench/generationCanvas/runner/resultAssetLocalization'
import { makeTimeline, makeVideoClip, videosFailBeforeEnteringPage } from '../workbench/preview/testSupport/previewPlayback.test.utils'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../workbench/project/projectSessionTestHarness'
import { writeDockCollapsed } from '../workbench/generation/dockCollapsePrefs'
import TimelineMiniPreview from '../workbench/timeline/TimelineMiniPreview'
import { useWorkbenchStore } from '../workbench/workbenchStore'

const web = 'https://cdn.test/rain.mp4'
const local = 'nomi-local://asset/p1/assets/generated/rain.mp4'
const node: GenerationCanvasNode = {
  id: 'rain', kind: 'video', title: '雨夜', prompt: '', categoryId: 'shots', position: { x: 0, y: 0 }, status: 'success',
  meta: { videoWidth: 640, videoHeight: 360 }, result: { id: 'r1', type: 'video', url: web, createdAt: 1 },
}
const timeline = makeTimeline({ video: [makeVideoClip({ url: web })] })
const nothing = () => undefined

/** 人又点一次：画布节点放不出来时播放器已经撤下，点的是卡片上那颗「重试」；其余面点画面。 */
type Surface = {
  show: () => React.ReactNode
  again: string
  /** 整页晚一点才放出来的面：播放器先造好、先开始加载，过一会儿才进页面。 */
  revealedLate?: true
}
const surfaces: Record<string, Surface> = {
  画布节点: {
    show: () => (
      <ReactFlowProvider><NodeVideoSessionProvider node={node} writable>
        <NodeVideoPlaybackGuard node={node} engaged={false} previewRequested={false} reportFeedback={nothing} />
      </NodeVideoSessionProvider></ReactFlowProvider>
    ),
    again: '[data-node-media-failure] button',
  },
  画布大图: { show: () => <NodeMediaPreviewDialog mediaType="video" url={web} title="雨夜" onClose={nothing} />, again: 'video' },
  剪辑节点预览: {
    show: () => <ClipNodePreview timeline={timeline} playheadFrame={0} playing={false} onPlayingChange={nothing} onPlayheadChange={nothing} onClose={nothing} />,
    again: 'video',
    revealedLate: true,
  },
  生成页小预览: { show: () => <TimelineMiniPreview active />, again: 'video', revealedLate: true },
  素材大图: {
    show: () => <AssetPreviewDialog asset={{ id: 'rain', kind: 'video', name: '雨夜', renderUrl: web, source: 'canvas', origin: { source: 'canvas', nodeId: 'rain' } }} onClose={nothing} />,
    again: 'video',
  },
}

describe.each(Object.entries(surfaces))('%s 放到一段播不了的网页视频', (_name, { show, again, revealedLate }) => {
  let project: ProjectSessionTestHarness
  let root: Root
  let reply: unknown
  const importRemoteUrl = vi.fn(async () => reply)
  const video = () => document.querySelector('video')!
  const playAgain = () => act(() => document.querySelector<HTMLElement>(again)!.click())
  // 分几次推进：一个 act 里 React 不刷新，换了地址以后那一轮排队就起不来。
  const settle = async () => { for (let i = 0; i < 5; i++) await act(async () => { await vi.advanceTimersByTimeAsync(200) }) }
  const refuse = (reason: string) => { reply = { ok: false, failure: { code: 'capability_execution_failed', reason } } }
  const fail = async () => {
    Object.defineProperty(video(), 'error', { configurable: true, value: { code: 4, message: '' } })
    act(() => { video().dispatchEvent(new Event('error')) })
    await settle()
  }

  beforeEach(async () => {
    vi.useFakeTimers()
    await i18n.changeLanguage('zh-CN')
    resetRemoteMediaSavesForTests()
    importRemoteUrl.mockClear()
    vi.stubGlobal('nomiDesktop', { assets: { importRemoteUrl } })
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    project = createProjectSessionTestHarness()
    await project.open('p1')
    useWorkbenchStore.setState({ timeline })
    writeDockCollapsed('timelineMiniPreview', false)
    // 画布大图挂在画布那一格上。
    const canvas = document.body.appendChild(document.createElement('div'))
    canvas.className = 'workbench-generation__canvas'
    root = createRoot(document.body.appendChild(document.createElement('div')))
    act(() => root.render(show()))
    await settle()
  })
  afterEach(() => {
    act(() => root.unmount())
    project.dispose()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('链接失效：整句真原因，再点也不再下', async () => {
    refuse('link-expired')
    await fail()
    expect(document.body.textContent).toContain(describeMissingMedia('link-expired', 'video'))
    playAgain()
    await settle()
    expect(importRemoteUrl).toHaveBeenCalledTimes(1)
  })

  it.runIf(revealedLate)('链接失效得太快，播放器还没进页面就报了错：进页面时补上；那次报错又来一遍也只存一次', async () => {
    refuse('link-expired')
    act(() => root.render(null))
    videosFailBeforeEnteringPage()
    act(() => root.render(show()))
    await settle()
    expect(document.body.textContent).toContain(describeMissingMedia('link-expired', 'video'))
    await fail()
    expect(importRemoteUrl).toHaveBeenCalledTimes(1)
  })

  it('连不上：指针经过不再下；人又点一次才再试，通了就换成本机那份', async () => {
    refuse('link-unreachable')
    await fail()
    expect(document.body.textContent).toContain(describeMissingMedia('link-unreachable', 'video'))
    act(() => {
      for (const type of ['mouseover', 'mouseout', 'wheel']) document.querySelector(again)!.dispatchEvent(new MouseEvent(type, { bubbles: true }))
    })
    await settle()
    expect(importRemoteUrl).toHaveBeenCalledTimes(1)

    reply = { ok: true, asset: { id: 'a1', data: { url: local } } }
    playAgain()
    await settle()
    expect(importRemoteUrl).toHaveBeenCalledTimes(2)
    expect(video().getAttribute('src')).toContain(local)
  })
})
