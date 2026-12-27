// @vitest-environment jsdom
import { act } from 'react'
import { expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { describeMissingMedia, resetRemoteMediaSavesForTests } from '../generationCanvas/runner/resultAssetLocalization'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { createProjectSessionTestHarness } from '../project/projectSessionTestHarness'
import { timelineTimecodePrecise } from '../timeline/timelineTimecode'
import type { TimelineClip } from '../timeline/timelineTypes'
import { useWorkbenchStore } from '../workbenchStore'
import { PreviewStagePlayer } from './PreviewWorkspace'
import { getPreviewExportState, publishPreviewExportState, requestPreviewExport, resetPreviewExportState } from './previewExportRequest'
import { host, makeAudioClip, makeTimeline, makeVideoClip, mountStage, unmountStage } from './testSupport/previewPlayback.test.utils'

it.each(['preparing', 'converting'] as const)('keeps %s progress off the player and rejects a duplicate request', (status) => {
  const timeline = makeTimeline({ video: [makeVideoClip()] })
  useWorkbenchStore.setState({ timeline })
  mountStage(<PreviewStagePlayer timeline={timeline} aspectRatio="16:9" />)
  try {
    const busy = { status, progress: 0.42 }
    act(() => publishPreviewExportState(busy))
    expect(host.querySelector('.workbench-preview-player__video')).not.toBeNull()
    expect(host.querySelector('.workbench-preview-player__export-progress, .workbench-preview-player [role="progressbar"]')).toBeNull()
    act(() => requestPreviewExport(['16:9']))
    expect(getPreviewExportState()).toEqual(busy)
  } finally {
    act(() => resetPreviewExportState())
  }
})

it.each(['en', 'zh-CN'])('lets the full %s export failure list wrap to the available player height', async (locale) => {
  const project = createProjectSessionTestHarness()
  const startJob = vi.fn()
  const importRemoteUrl = async () => ({ ok: false, failure: { code: 'capability_execution_failed', reason: 'link-expired' } })
  const missingFiles = async ({ urls }: { urls: string[] }) => urls
  vi.stubGlobal('nomiDesktop', { assets: { importRemoteUrl, missingFiles }, exports: { startJob, waitForResult: vi.fn() } })
  const language = i18n.language
  const { nodes } = useGenerationCanvasStore.getState()
  const { workspaceMode } = useWorkbenchStore.getState()
  try {
    await project.open('preview-export')
    await i18n.changeLanguage(locale)
    const video = Array.from({ length: 6 }, (_, index) => makeVideoClip({
      id: `v${index}`, sourceNodeId: `n${index}`, label: `雨夜书店门口她回头看…门走进去 ${index + 1}`, url: `https://cdn.test/${index}.mp4`,
      startFrame: index * 30, endFrame: (index + 1) * 30,
    }))
    const orphan = makeVideoClip({ id: 'orphan', sourceNodeId: 'deleted', label: '来源已删的那段', url: 'https://cdn.test/orphan.mp4', startFrame: 180, endFrame: 210 })
    const missing = makeVideoClip({ label: '车站', startFrame: 210, endFrame: 240 })
    const audio = makeAudioClip({ label: '配乐', url: 'https://cdn.test/music.m4a' })
    useGenerationCanvasStore.setState({ nodes: [...video, missing, audio].map(clip => ({
      id: clip.sourceNodeId, kind: clip.type, title: clip.label, position: { x: 0, y: 0 },
    })) })
    const timeline = makeTimeline({ video: [...video, orphan, missing], audio: [audio] })
    useWorkbenchStore.setState({ workspaceMode: 'preview', timeline })
    mountStage(<PreviewStagePlayer timeline={timeline} aspectRatio="16:9" />)
    await act(async () => requestPreviewExport(['16:9']))

    const name = (clip: TimelineClip) => i18n.t('runtime.export.media.clip', { name: clip.label, time: timelineTimecodePrecise(clip.startFrame, timeline.fps, true) })
    const names = (...clips: TimelineClip[]) => clips.map(name).join(i18n.t('runtime.export.media.separator'))
    const banner = host.querySelector<HTMLElement>('[data-preview-export-error]')!
    expect(banner).not.toBeNull()
    const text = banner.firstElementChild!
    expect(text.textContent).toBe([
      describeMissingMedia('link-expired', 'mixed', { names: names(video[0], audio, ...video.slice(1), orphan), onCanvas: 'mixed' }),
      describeMissingMedia('file-missing', 'video', { names: names(missing), onCanvas: true }),
    ].join('\n'))
    expect(startJob).not.toHaveBeenCalled()
    // jsdom 没有排版。这里守住高度交给播放器分配，实际行高由 export-web-media.walk.mjs 量。
    expect(`${banner.className} ${text.className}`).not.toMatch(/(?:^|\s)(?:max-h-|h-|line-clamp-|truncate|overflow-(?:y-)?hidden)/)
    expect([...banner.classList]).toEqual(expect.arrayContaining(['flex', 'flex-col', 'min-h-0']))
    expect([...text.classList]).toEqual(expect.arrayContaining(['overflow-y-auto', 'whitespace-pre-line', '[overflow-wrap:anywhere]']))
  } finally {
    unmountStage()
    useGenerationCanvasStore.setState({ nodes })
    useWorkbenchStore.setState({ workspaceMode })
    project.dispose()
    resetRemoteMediaSavesForTests()
    vi.unstubAllGlobals()
    await i18n.changeLanguage(language)
  }
})
