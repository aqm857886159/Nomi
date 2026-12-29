// @vitest-environment jsdom
// 一段放哪份文件只有一个主人（timelinePlaybackUrl 的 playableClip）：时间轴上画的、预览放的、小预览放的、导出拿去找的，
// 必须是同一份。哪一处自己去读片段上写着的地址，这里就红。
import React, { act } from 'react'
import { SWRConfig } from 'swr'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '../../design'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { initResultMediaBackfillBridge } from '../generationCanvas/resultMediaBackfillBridge'
import { resetRemoteMediaSavesForTests } from '../generationCanvas/runner/resultAssetLocalization'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { saveTimelineMedia, TimelineMediaError } from '../export/timelineMedia'
import { writeDockCollapsed } from '../generation/dockCollapsePrefs'
import { PreviewStagePlayer } from '../preview/PreviewWorkspace'
import { host, makeTimeline, makeVideoClip, mountStage, unmountStage } from '../preview/testSupport/previewPlayback.test.utils'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../project/projectSessionTestHarness'
import { releaseWorkbenchProjectRuntimeState } from '../project/releaseWorkbenchProjectSession'
import { useWorkbenchStore } from '../workbenchStore'
import TimelineClip from './TimelineClip'
import { useWatchTimelineFiles } from './timelineFiles'
import TimelineMiniPreview from './TimelineMiniPreview'

const listened = vi.hoisted(() => vi.fn(async (_url: string) => true))
vi.mock('../../media/videoDurationProbe', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../media/videoDurationProbe')>(), readVideoHasSound: listened,
}))

const web = (name: string) => `https://cdn.test/${name}`
const local = (name: string) => `nomi-local://asset/p1/assets/generated/${name}`

let project: ProjectSessionTestHarness
let stopBridge: () => void
let reachable: boolean
let gone: string[]
const importRemoteUrl = vi.fn(async ({ url }: { url: string }) => reachable
  ? { ok: true, asset: { id: url, data: { url: url.replace(web(''), local('')) } } }
  : { ok: false, failure: { code: 'capability_execution_failed', reason: 'link-expired' } })
const missingFiles = vi.fn(async ({ urls }: { urls: string[] }) => urls.filter((url) => gone.includes(url)))
const extractFilmstrip = vi.fn(async (_request: { videoUrl: string }) => { throw new Error('jsdom 里抽不了') })
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })

beforeEach(() => {
  resetRemoteMediaSavesForTests()
  vi.clearAllMocks()
  gone = []
  vi.stubGlobal('nomiDesktop', { assets: { importRemoteUrl, missingFiles }, video: { extractFilmstrip } })
  project = createProjectSessionTestHarness()
  stopBridge = initResultMediaBackfillBridge(null)
  writeDockCollapsed('timelineMiniPreview', false)
})
afterEach(() => {
  unmountStage()
  stopBridge()
  project.dispose()
  releaseWorkbenchProjectRuntimeState()
  useGenerationCanvasStore.setState({ nodes: [] })
  vi.unstubAllGlobals()
})

function Watched({ children }: { children: React.ReactNode }): React.ReactNode {
  useWatchTimelineFiles()
  return children
}
const Track = () => {
  const clips = useWorkbenchStore((state) => state.timeline.tracks).flatMap((track) => track.clips)
  return <TooltipProvider>{clips.map((clip) => <TimelineClip key={clip.id} clip={clip} role="main" />)}</TooltipProvider>
}
const Stage = () => <PreviewStagePlayer timeline={useWorkbenchStore((state) => state.timeline)} aspectRatio="16:9" />

/** 挂上这一处，回它去拿的文件：画面里的地址，加上抽画面、听声音时问的地址。 */
async function filesOf(surface: React.ReactNode): Promise<string[]> {
  unmountStage()
  mountStage(<SWRConfig value={{ provider: () => new Map() }}><Watched>{surface}</Watched></SWRConfig>)
  await settle()
  const drawn = [...host.querySelectorAll('video, img')].map((element) => element.getAttribute('src') ?? '')
  return [...new Set([...drawn, ...extractFilmstrip.mock.calls.map(([request]) => request.videoUrl), ...listened.mock.calls.map(([url]) => url)])]
}
/** 导出拿去找的文件：交出来的那份；交不出来时，它问的那份。 */
async function exportedFile(nodes: GenerationCanvasNode[]): Promise<{ url: string; refused: boolean }> {
  importRemoteUrl.mockClear()
  missingFiles.mockClear()
  try {
    const ready = await saveTimelineMedia({ projectId: 'p1', timeline: useWorkbenchStore.getState().timeline, generationNodes: nodes })
    return { url: ready.tracks.flatMap((track) => track.clips)[0]!.url!, refused: false }
  } catch (error) {
    expect(error).toBeInstanceOf(TimelineMediaError)
    return { url: [...importRemoteUrl.mock.calls.map(([request]) => request.url), ...missingFiles.mock.calls.flatMap(([request]) => request.urls)][0]!, refused: true }
  }
}

describe.each(['video', 'image'] as const)('同一段%s，四处拿的是同一份文件', (type) => {
  const file = (name: string) => `${name}.${type === 'video' ? 'mp4' : 'png'}`
  /** 片段上写的还是网页链接，来源节点那边已经搬到本机。 */
  const movedNode = (name: string) => ({
    id: 'shot', kind: type, title: '镜头', position: { x: 0, y: 0 }, status: 'success',
    result: { id: 'r', type, url: local(file(name)), providerUrl: web(file(name)), previewState: 'missing', createdAt: 1 },
  }) as unknown as GenerationCanvasNode

  it.each([
    { name: '本机素材', key: 'own', written: local, expected: local },
    { name: '存好的网页链接', key: 'saved', written: web, expected: local },
    { name: '还没存好的网页链接', key: 'unsaved', written: web, expected: web, unreachable: true },
    { name: '丢失的素材', key: 'lost', written: web, expected: local, lost: true },
  ])('$name', async ({ key, written, expected, unreachable = false, lost = false }) => {
    const wanted = expected(file(key))
    const nodes = lost ? [movedNode(key)] : []
    reachable = !unreachable
    gone = lost ? [wanted] : []
    useGenerationCanvasStore.setState({ nodes })
    useWorkbenchStore.setState({ timeline: makeTimeline({ [type]: [makeVideoClip({ type, sourceNodeId: 'shot', url: written(file(key)) })] }) })
    await act(() => project.open('p1'))
    await settle()

    expect(await filesOf(<Track />)).toEqual([wanted])
    expect(host.querySelector('[data-testid="timeline-clip"]')!.getAttribute('data-clip-state')).toBe(lost ? 'lost' : null)
    // 丢了的那份两个预览都不去放，说的是「素材找不到」，不是「这里没有画面」。
    for (const preview of [<Stage />, <TimelineMiniPreview active />]) {
      extractFilmstrip.mockClear()
      listened.mockClear()
      expect(await filesOf(preview)).toEqual(lost ? [] : [wanted])
      expect(host.querySelector('[data-playhead-notice]')?.getAttribute('data-playhead-notice') ?? null).toBe(lost ? 'lost' : null)
    }
    expect(await exportedFile(nodes)).toEqual({ url: wanted, refused: lost || unreachable })
  })
})
