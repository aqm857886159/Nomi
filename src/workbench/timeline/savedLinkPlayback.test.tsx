// @vitest-environment jsdom
// 谁要播，拿到的就已经是本机那份：打开项目时把时间轴上的网页素材存好（来源节点早删了也一样），
// 视频、配乐、图片都从 timelinePlaybackUrl 拿到本机地址。导出不看这份影子，每条都问主进程。
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '../../design'
import { deleteAssetResult } from '../assets/deleteAssetResult'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import ClipNodePreview from '../generationCanvas/nodes/ClipNodePreview'
import { initResultMediaBackfillBridge } from '../generationCanvas/resultMediaBackfillBridge'
import { resetRemoteMediaSavesForTests, saveRemoteMedia } from '../generationCanvas/runner/resultAssetLocalization'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { saveTimelineMedia } from '../export/timelineMedia'
import { writeDockCollapsed } from '../generation/dockCollapsePrefs'
import { PreviewStagePlayer } from '../preview/PreviewWorkspace'
import { host, makeAudioClip, makeTimeline, makeVideoClip, mountStage, unmountStage } from '../preview/testSupport/previewPlayback.test.utils'
import { withProjectAction } from '../project/projectCanvasReadSurface'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../project/projectSessionTestHarness'
import { releaseWorkbenchProjectRuntimeState } from '../project/releaseWorkbenchProjectSession'
import { useWorkbenchStore } from '../workbenchStore'
import { useTimelineVersionStore } from './versions/timelineVersionStore'
import TimelineClip from './TimelineClip'
import TimelineMiniPreview from './TimelineMiniPreview'

const web = (name: string) => `https://cdn.test/${name}`
const local = (name: string) => `nomi-local://asset/p1/assets/generated/${name}`
const picture = makeVideoClip({ id: 'c-picture', type: 'image', sourceNodeId: 'gone', url: web('rain.png') })
const film = makeTimeline({
  video: [makeVideoClip({ sourceNodeId: 'gone', url: web('rain.mp4') })],
  audio: [makeAudioClip({ sourceNodeId: 'gone', url: web('rain.m4a') })],
  image: [picture],
})
/** 剪辑节点只有一条轨，拿视频那段量。 */
const cut = makeTimeline({ video: film.tracks.find((track) => track.id === 'videoTrack')!.clips })
const nothing = () => undefined

let project: ProjectSessionTestHarness
let stopBridge: () => void
/** 主进程那头：现在存得下哪些链接。 */
let reachable: (url: string) => boolean
const importRemoteUrl = vi.fn(async ({ url }: { url: string }) => reachable(url)
  ? { ok: true, asset: { id: url, data: { url: url.replace('https://cdn.test/', local('')) } } }
  : { ok: false, failure: { code: 'capability_execution_failed', reason: 'link-expired' } })
const deleteFiles = vi.fn(async ({ relativePaths }: { relativePaths: string[] }) => ({ ok: true, deletedCount: relativePaths.length, failedCount: 0 }))
const asked = () => importRemoteUrl.mock.calls.map(([payload]) => payload.url).sort()
const sources = () => [...host.querySelectorAll('video, audio, img')].map((el) => el.getAttribute('src')).sort()
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
const canvasOf = (nodes: GenerationCanvasNode[]) => useGenerationCanvasStore.setState({ nodes })

beforeEach(() => {
  resetRemoteMediaSavesForTests()
  importRemoteUrl.mockClear()
  deleteFiles.mockClear()
  reachable = () => true
  vi.stubGlobal('nomiDesktop', { assets: { importRemoteUrl }, workspace: { deleteFiles } })
  project = createProjectSessionTestHarness()
  stopBridge = initResultMediaBackfillBridge(null)
  canvasOf([])
  useWorkbenchStore.setState({ timeline: film })
  writeDockCollapsed('timelineMiniPreview', false)
})
afterEach(() => {
  unmountStage()
  stopBridge()
  project.dispose()
  releaseWorkbenchProjectRuntimeState()
  vi.unstubAllGlobals()
})

const Stage = () => <PreviewStagePlayer timeline={useWorkbenchStore((state) => state.timeline)} aspectRatio="16:9" />

describe('来源节点早删了、片段上只剩网页链接', () => {
  it.each<[string, () => React.ReactNode, string[]]>([
    ['时间轴预览', () => <Stage />, ['rain.m4a', 'rain.mp4', 'rain.png']],
    ['右下角小预览', () => <TimelineMiniPreview active />, ['rain.mp4', 'rain.png']],
    ['剪辑节点预览', () => <ClipNodePreview timeline={cut} playheadFrame={0} playing={false} onPlayingChange={nothing} onPlayheadChange={nothing} onClose={nothing} />, ['rain.mp4']],
    ['时间轴上的图片片段', () => <TooltipProvider><TimelineClip clip={picture} role="main" /></TooltipProvider>, ['rain.png']],
  ])('%s：打开项目就存好，已经挂着的播放器换成本机那份', async (_name, show, names) => {
    mountStage(show())
    expect(sources()).toEqual(names.map(web))
    await act(() => project.open('p1'))
    await settle()
    expect(sources()).toEqual(names.map(local))
    expect(asked()).toEqual(['rain.m4a', 'rain.mp4', 'rain.png'].map(web))
    expect(useWorkbenchStore.getState().timeline).toBe(film)
  })

  it('剪辑节点自己那条时间轴也一起存', async () => {
    useWorkbenchStore.setState({ timeline: makeTimeline() })
    canvasOf([{
      id: 'cut', kind: 'video', title: '剪辑', position: { x: 0, y: 0 },
      meta: { nodeRole: 'clip', clip: { clips: [{ id: 'gone', type: 'video', label: '镜头', url: web('cut.mp4'), durationSeconds: 4, trimStart: 0, trimEnd: 4 }] } },
    } as unknown as GenerationCanvasNode])
    await act(() => project.open('p1'))
    await settle()
    expect(asked()).toEqual([web('cut.mp4')])
  })

  it('存不下来：地址照旧，这次打开不反复去存', async () => {
    reachable = (url) => url === web('rain.m4a')
    mountStage(<Stage />)
    await act(() => project.open('p1'))
    await settle()
    act(() => useWorkbenchStore.getState().setTimelinePlayhead(5))
    await settle()
    expect(sources()).toEqual([web('rain.mp4'), web('rain.png'), local('rain.m4a')].sort())
    expect(importRemoteUrl).toHaveBeenCalledTimes(3)
  })
})

it('节点还在、已经换成本机地址的片段，不再为它问主进程', async () => {
  canvasOf([{
    id: 'gone', kind: 'video', title: '镜头', position: { x: 0, y: 0 },
    result: { id: 'r', type: 'video', url: local('rain.mp4'), providerUrl: web('rain.mp4'), previewState: 'missing', createdAt: 1 },
  } as unknown as GenerationCanvasNode])
  await act(() => project.open('p1'))
  await settle()
  expect(asked()).toEqual(['rain.m4a', 'rain.png'].map(web))
})

describe('在素材库里删掉存下来的那份视频', () => {
  const file = { origin: { source: 'project', projectId: 'p1', relativePath: 'assets/generated/rain.mp4' } } as const
  const shot = {
    id: 'gone', kind: 'video', title: '镜头', position: { x: 0, y: 0 },
    result: { id: 'r', type: 'video', url: local('rain.mp4'), providerUrl: web('rain.mp4'), previewState: 'missing', createdAt: 1 },
  } as unknown as GenerationCanvasNode
  const onTimeline = (url: string) => makeTimeline({ video: [makeVideoClip({ sourceNodeId: 'gone', url })] })
  const deleteIt = async (nodes: GenerationCanvasNode[], timeline: typeof film) => {
    useGenerationCanvasStore.setState({ nodes, isReady: true, projectId: 'p1' })
    useWorkbenchStore.setState({ timeline })
    await act(() => project.open('p1'))
    useTimelineVersionStore.setState({ rows: [], files: [] })
    await act(() => saveRemoteMedia({ projectId: 'p1', url: web('rain.mp4'), expectedKind: 'video', ownerNodeId: null, linkOf: 'existing-reference' }))
    return withProjectAction((loaded) => deleteAssetResult(file, loaded))
  }

  it.each([['来源节点已删', []], ['来源节点还在', [shot]]])('时间轴正在放它，片段上写的还是网页链接（%s）：删不掉，回话和片段上写着本机地址时一样', async (_name, nodes) => {
    const outcome = await deleteIt(nodes, onTimeline(web('rain.mp4')))
    expect(outcome).toMatchObject({ keptInUseCount: 1, deletedFileCount: 0, removedResultCount: 0 })
    expect(await deleteIt(nodes, onTimeline(local('rain.mp4')))).toEqual(outcome)
    expect(deleteFiles).not.toHaveBeenCalled()
  })

  it('只有剪辑节点自己那条时间轴在放它：也删不掉', async () => {
    const clip = { id: 'c', type: 'video', label: '镜头', url: web('rain.mp4'), durationSeconds: 4, trimStart: 0, trimEnd: 4 }
    const cutNode = { id: 'cut', kind: 'video', title: '剪辑', position: { x: 0, y: 0 }, meta: { nodeRole: 'clip', clip: { clips: [clip] } } } as unknown as GenerationCanvasNode
    expect(await deleteIt([cutNode], makeTimeline())).toMatchObject({ keptInUseCount: 1, deletedFileCount: 0 })
  })

  it('时间轴没用它：照样能删', async () => {
    expect(await deleteIt([], makeTimeline())).toMatchObject({ keptInUseCount: 0, deletedFileCount: 1 })
    expect(deleteFiles).toHaveBeenCalledWith({ projectId: 'p1', relativePaths: ['assets/generated/rain.mp4'] })
  })
})

it('离开项目：上一个项目存好的地址不带进下一个', async () => {
  mountStage(<Stage />)
  await act(() => project.open('p1'))
  await settle()
  reachable = () => false
  act(() => { project.close(); releaseWorkbenchProjectRuntimeState(); useWorkbenchStore.setState({ timeline: film }) })
  await act(() => project.open('p2'))
  await settle()
  expect(sources()).toEqual(['rain.m4a', 'rain.mp4', 'rain.png'].map(web))
})

const sourceShot = {
  id: 'gone', kind: 'video', title: '镜头', position: { x: 0, y: 0 },
  result: { id: 'r', type: 'video', url: local('rain.mp4'), providerUrl: web('rain.mp4'), createdAt: 1 },
} as unknown as GenerationCanvasNode
it.each([['来源节点已删', []], ['来源节点还在', [sourceShot]]])('预览放的和导出拿的是同一个地址（%s）', async (_name, nodes) => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true })))
  canvasOf(nodes)
  mountStage(<Stage />)
  await act(() => project.open('p1'))
  await settle()
  const exported = await saveTimelineMedia({ projectId: 'p1', timeline: useWorkbenchStore.getState().timeline, generationNodes: nodes })
  expect(exported.tracks.flatMap((track) => track.clips.map((clip) => clip.url)).sort()).toEqual(sources())
  expect(sources()).toEqual(['rain.m4a', 'rain.mp4', 'rain.png'].map(local))
})

it('导出不看这份影子：存好以后文件被删掉，导出照样问主进程要新的一份', async () => {
  await act(() => project.open('p1'))
  await settle()
  importRemoteUrl.mockImplementation(async ({ url }) => ({ ok: true, asset: { id: url, data: { url: url.replace('https://cdn.test/', local('again-')) } } }))
  const ready = await saveTimelineMedia({ projectId: 'p1', timeline: useWorkbenchStore.getState().timeline, generationNodes: [] })
  expect(ready.tracks.flatMap((track) => track.clips.map((clip) => clip.url)).sort()).toEqual(['again-rain.m4a', 'again-rain.mp4', 'again-rain.png'].map(local))
})

it('同一份存好的通知来两次：第二次不引起重画', async () => {
  await act(() => project.open('p1'))
  await settle()
  const draws = vi.fn()
  mountStage(<React.Profiler id="stage" onRender={draws}><Stage /></React.Profiler>)
  draws.mockClear()
  await act(async () => { await saveRemoteMedia({ projectId: 'p1', url: web('rain.mp4'), expectedKind: 'video', ownerNodeId: null, linkOf: 'existing-reference' }) })
  expect(draws).not.toHaveBeenCalled()
})

it('正在存的时候播到这一段：停下来等，存好换成本机那份，从原处接着播，全程只存一次', async () => {
  let arrive!: () => void
  const arrived = new Promise<void>((resolve) => { arrive = resolve })
  importRemoteUrl.mockImplementation(async ({ url }) => {
    await arrived
    return { ok: true, asset: { id: url, data: { url: url.replace('https://cdn.test/', local('')) } } }
  })
  useWorkbenchStore.setState({ timeline: cut, timelinePlaying: true })
  mountStage(<Stage />)
  await act(() => project.open('p1'))
  const video = host.querySelector('video')!
  Object.defineProperty(video, 'error', { configurable: true, value: { code: 4, message: '' } })
  await act(async () => { video.dispatchEvent(new Event('error')) })
  expect(useWorkbenchStore.getState().timelinePlaying).toBe(false)
  await act(async () => { arrive() })
  await settle()
  expect(host.querySelector('video')!.getAttribute('src')).toBe(local('rain.mp4'))
  expect(host.querySelector('[role="alert"]')).toBeNull()
  expect(useWorkbenchStore.getState().timelinePlaying).toBe(true)
  expect(importRemoteUrl).toHaveBeenCalledTimes(1)
})
