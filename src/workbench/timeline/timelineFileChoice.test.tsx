// @vitest-environment jsdom
import { act } from 'react'
import type { DesktopAssetsSurface } from '../../desktop/bridgeAssetsSurface'
import { AssetImportError } from '../../../electron/shared/contracts/assetImportResult'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '../../design/tooltip'
import i18n from '../../i18n'
import { EditingImportContext } from '../assets/assetEditingImport'
import { AssetPreviewDialog } from '../assets/AssetPreviewDialog'
import { AssetGridCell } from '../assets/AssetLibraryPanelParts'
import { importFilesToLibrary } from '../assets/importAudioToLibrary'
import { useAssetLibraryLocalImport } from '../assets/assetLibraryLocalImport'
import { classifyUploadFiles } from '../assets/uploadClassification'
import { importLocalMediaFilesToGenerationCanvas } from '../generationCanvas/adapters/assetImportAdapter'
import { clearHistory } from '../generationCanvas/events/canvasPatchHistory'
import { __detachAssetImportProgressBridgeForTests } from '../generationCanvas/store/assetImportProgressStore'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { assetRefFromDesktopAsset } from '../assets/useAllProjectAssets'
import TimelinePreview from '../preview/TimelinePreview'
import { createTimelineHistory } from '../history/historyMiddleware'
import { withProjectAction } from '../project/projectCanvasReadSurface'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../project/projectSessionTestHarness'
import { useWorkbenchStore } from '../workbenchStore'
import { assetSourceId } from './clipSource'
import { loadTimeline, saveTimeline } from './kernel/timelineSavedForm'
import { findClip } from './kernel/timelineClips'
import TimelinePanel from './TimelinePanel'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
const receipt = (name: string) => ({
  name, id: name, projectId: 'p', userId: 'fixture', createdAt: '', updatedAt: '',
  data: { relativePath: name, url: `nomi-local://asset/p/${name}` },
  ...(name.endsWith('.mp4') ? { warning: 'Only the first part plays. Choose another file.' } : {}),
})
const { confirmCopy, readDuration } = vi.hoisted(() => ({
  confirmCopy: vi.fn(),
  readDuration: vi.fn(async (url: string) => url.endsWith('short.wav') ? 2 : 7),
}))
vi.mock('../assets/confirmEditingCopy', () => ({ confirmEditingCopy: confirmCopy }))
vi.mock('../generationCanvas/components/canvasFeedback', async original => ({
  ...await original<typeof import('../generationCanvas/components/canvasFeedback')>(), reportCanvasFeedback: vi.fn(),
}))

function desktopFiles(missingFiles?: DesktopAssetsSurface['missingFiles']) {
  type Read = NonNullable<DesktopAssetsSurface['importNativeFile']>
  type Listener = Parameters<NonNullable<DesktopAssetsSurface['onLocalizationStarted']>>[0]
  const listeners = new Set<Listener>()
  const cancelImport = vi.fn(async () => true)
  const importNativeFile = vi.fn<Read>(async file => {
    if (file.name === 'broken.png') throw new AssetImportError({ code: 'capability_execution_failed', reason: 'decode-failed' })
    return { ok: true, asset: receipt(file.name) }
  })
  const assets = {
    importNativeFile, cancelImport,
    onLocalizationStarted: listener => { listeners.add(listener); return () => { listeners.delete(listener) } },
  } satisfies Pick<DesktopAssetsSurface, 'importNativeFile' | 'cancelImport' | 'onLocalizationStarted'>
  vi.stubGlobal('nomiDesktop', { assets: { ...assets, missingFiles } })
  return { importNativeFile, cancelImport, listeners }
}

vi.mock('../assets/storageCapacitySnapshot', () => ({ readStorageCapacitySnapshot: async () => null }))
vi.mock('../../media/audioDurationProbe', async original => ({
  ...await original<typeof import('../../media/audioDurationProbe')>(),
  readAudioDurationSeconds: readDuration,
}))

let previous: ReturnType<typeof useWorkbenchStore.getState>
let project: ProjectSessionTestHarness
let root: Root
let host: HTMLElement
const clips = () => useWorkbenchStore.getState().timeline.tracks.flatMap(track => track.clips)
const oldLanguage = i18n.language || 'zh-CN'

beforeEach(async () => {
  await i18n.changeLanguage('en')
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }))
  previous = useWorkbenchStore.getState()
  project = createProjectSessionTestHarness()
  await project.open('p')
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  act(() => root.unmount())
  project.dispose()
  useWorkbenchStore.setState(previous)
  host.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  await i18n.changeLanguage(oldLanguage)
})

function fileChoices(id: string) {
  act(() => { host.querySelector(`[data-clip-id="${id}"]`)!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })) })
  expect(document.querySelector('[data-menu-item="regenerate"]')).toBeNull()
  return Array.from(document.querySelectorAll<HTMLElement>('[data-menu-item="relink-file"], [data-menu-item="choose-file"]'))
}

function openPicker(id: string) {
  const choices = fileChoices(id)
  expect(choices).toHaveLength(1)
  expect(choices[0].textContent).toContain(i18n.t('timelineEditor.chooseFile'))
  return clickChoice(choices[0])
}

function clickChoice(menu: HTMLElement) {
  act(() => menu.click())
  return host.querySelector<HTMLInputElement>('input[type="file"]')!
}

async function choose(name: string, id = 'music', type = 'audio/wav', size?: number) {
  await pickFile(openPicker(id), name, type, size)
}

async function pickFile(picker: HTMLInputElement, name: string, type: string, size?: number) {
  const file = new File(['a'], name, { type })
  if (size !== undefined) Object.defineProperty(file, 'size', { value: size })
  Object.defineProperty(picker, 'files', { configurable: true, value: [file] })
  await act(async () => {
    picker.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

it('right-click replaces only the imported excerpt at its original time, refuses short music and undoes once', async () => {
  const clip = { id: 'music', type: 'audio', sourceNodeId: assetSourceId('old.wav'), label: 'old.wav', url: 'nomi-local://asset/p/old.wav',
    startFrame: 60, endFrame: 120, frameCount: 120, offsetStartFrame: 15, offsetEndFrame: 45 }
  const timeline = loadTimeline({ fps: 30, scale: 2, tracks: [{ id: 'audioTrack', type: 'audio', clips: [clip] }] }).timeline
  useWorkbenchStore.setState({ timeline, timelineHistory: createTimelineHistory(), timelinePlayheadFrame: 0, selectedTimelineClipIds: [] })
  act(() => root.render(<MantineProvider env="test"><TooltipProvider><TimelinePanel regionLabel="Timeline" /></TooltipProvider></MantineProvider>))
  const { importNativeFile, cancelImport, listeners } = desktopFiles()
  const size = 2 * 1024 ** 3
  confirmCopy.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  await choose('large.wav', 'music', 'audio/wav', size)
  expect(confirmCopy).toHaveBeenCalledWith({ count: 1, originalBytes: size, claimedBytes: size, noRoom: 0, freeBytes: null })
  expect(importNativeFile).not.toHaveBeenCalled()
  expect(host.querySelector('[data-timeline-action-feedback]')).toBeNull()
  expect(clips()).toMatchObject([clip])

  importNativeFile.mockResolvedValueOnce(null)
  await choose('large.wav', 'music', 'audio/wav', size)
  expect(host.querySelector('[data-timeline-action-feedback]')?.textContent).toBe(i18n.t('timelineEditor.fileReselectLocal', { name: 'large.wav' }))
  expect(clips()).toMatchObject([clip])

  let finish!: () => void
  importNativeFile.mockImplementationOnce(file => new Promise(resolve => {
    finish = () => resolve({ ok: true, asset: receipt(file.name) })
  }))
  await choose('pending.wav')
  const { projectId, requestId } = importNativeFile.mock.calls.at(-1)![1]
  expect(requestId).toBeTruthy()
  act(() => {
    for (const notify of listeners) {
      notify({ projectId, requestId, nodeId: '', phase: 'preparing', durationSeconds: 7 })
      notify({ projectId, requestId, nodeId: '', phase: 'copying', ratio: 0.375 })
    }
  })
  expect(host.textContent).toContain(i18n.t('assetLibrary.fileCopying') + ' · 37%')
  expect(host.querySelector('time[datetime="PT7S"]')).not.toBeNull()
  act(() => host.querySelector<HTMLButtonElement>('button[aria-label="' + i18n.t('assetLibrary.batchStop') + '"]')!.click())
  expect(cancelImport).toHaveBeenCalledWith({ requestId })
  await act(async () => finish())
  expect(host.querySelector('[data-timeline-action-feedback]')?.textContent).toBe(i18n.t('assetLibrary.importStopped'))
  expect(useWorkbenchStore.getState().timelineHistory.entries.pastStates).toHaveLength(0)
  expect(host.textContent).not.toContain('pending.wav')
  expect(listeners.size).toBe(0)
  expect(clips()).toMatchObject([clip])

  const picture = { ...clip, id: 'still', type: 'image', sourceNodeId: assetSourceId('old.png'),
    label: 'old.png', url: 'nomi-local://asset/p/old.png', frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0 }
  const images = loadTimeline({ fps: 30, scale: 2, tracks: [{ id: 'imageTrack', type: 'image', clips: [picture] }] }).timeline
  act(() => { useWorkbenchStore.setState({ timeline: images }) })
  await choose('broken.png', 'still', 'image/png')
  expect(host.querySelector('[data-timeline-action-feedback]')?.textContent).toBe(i18n.t('assetLibrary.rejectedDecode', { name: 'broken.png' }))
  expect(clips()).toMatchObject([picture])
  act(() => { useWorkbenchStore.setState({ timeline }) })
  await choose('short.wav')
  expect(useWorkbenchStore.getState().timelineHistory.entries.pastStates).toHaveLength(0)
  expect(host.querySelector('[data-timeline-action-feedback]')?.textContent).toBe(i18n.t('timelineEditor.musicTooShort', { name: 'short.wav' }))
  expect(clips()).toMatchObject([clip])
  await choose('long.wav')
  expect(clips()).toMatchObject([{ id: 'music', label: 'long.wav', startFrame: 60, endFrame: 120, offsetStartFrame: 15, offsetEndFrame: 135 }])
  act(() => useWorkbenchStore.getState().undoTimeline())
  expect(clips()).toMatchObject([clip])
  act(() => root.render(<MantineProvider env="test"><TooltipProvider><TimelinePreview timeline={timeline} fps={30} playheadFrame={60} aspectRatio="16:9" /></TooltipProvider></MantineProvider>))
  const audio = host.querySelector('audio')!
  const duration = (seconds: number) => {
    Object.defineProperty(audio, 'duration', { configurable: true, value: seconds })
    act(() => { audio.dispatchEvent(new Event('durationchange')) })
  }
  const warning = i18n.t('timelinePreview.jianying.difference.audioShort', { shots: 'old.wav' })
  duration(2)
  expect(host.textContent).toContain(warning)
  duration(2.5)
  expect(host.textContent).not.toContain(warning)
})

function openLayeredTimeline(drawer?: HTMLDivElement) {
  const music = {
    id: 'music', type: 'audio', sourceNodeId: assetSourceId('old.wav'), label: 'old.wav', url: 'nomi-local://asset/p/old.wav',
    startFrame: 60, endFrame: 120, frameCount: 120, offsetStartFrame: 15, offsetEndFrame: 45,
    audio: { gainDb: -6, fadeInFrames: 7, fadeOutFrames: 9, muted: false },
  }
  const timeline = loadTimeline({ fps: 30, scale: 2, tracks: [
    { id: 'audioTrack', type: 'audio', clips: [{ ...music, id: 'other', startFrame: 0, endFrame: 60 }] },
    { id: 'second', type: 'audio', clips: [music] },
  ] }).timeline
  useWorkbenchStore.setState({ timeline, timelineHistory: createTimelineHistory(), timelinePlayheadFrame: 0, selectedTimelineClipIds: ['other'] })
  const session = drawer ? {
    value: { busy: false, pick: vi.fn() }, feedback: null, drop: vi.fn(),
    drawerFeedback: { host: drawer, attach: vi.fn() },
  } : null
  act(() => root.render(<MantineProvider env="test"><TooltipProvider>
    <EditingImportContext.Provider value={session}>
      <TimelinePanel density="full" regionLabel="Timeline" />
    </EditingImportContext.Provider>
  </TooltipProvider></MantineProvider>))
  expect(findClip(timeline, 'music')?.track.id).toBe('second')
  return timeline
}

it.each([
  { name: 'lost.wav', probe: 'missing', action: 'relink' },
  { name: 'unreadable.mp4', probe: 'present', action: 'relink' },
  { name: 'checking.wav', probe: 'pending', action: 'relink' },
  { name: 'lost-again.wav', probe: 'missing', action: 'replace' },
])('honors the spoken caption choice $action when $name is $probe through undo, redo and reopen', async ({ name, probe, action }) => {
  const gone = receipt(name)
  let finishProbe!: () => void
  const pending = new Promise<void>(resolve => { finishProbe = resolve })
  const missing = vi.fn(async ({ urls }: { urls: string[] }) => {
    if (probe === 'pending') await pending
    return urls.filter(url => probe === 'missing' && url === gone.data.url)
  })
  const { importNativeFile } = desktopFiles(missing)
  const type = name.endsWith('.mp4') ? 'video' : 'audio'
  const voice = { type, sourceNodeId: assetSourceId(gone.name), label: gone.name, url: gone.data.url,
    frameCount: 210, offsetStartFrame: 15, offsetEndFrame: 135 }
  const line = { style: 'caption', spoken: true, sourceNodeId: voice.sourceNodeId }
  const timeline = loadTimeline({ fps: 30, scale: 2, tracks: [{ id: 'voiceTrack', type, clips: [
    { ...voice, id: 'other', startFrame: 0, endFrame: 60 }, { ...voice, id: 'music', startFrame: 60, endFrame: 120 },
  ] }], textClips: [
    { ...line, id: 'peer', text: 'Other take', startFrame: 5, endFrame: 40 },
    { ...line, id: 'words', text: 'First draft', startFrame: 70, endFrame: 110 },
  ] }).timeline
  const state = useWorkbenchStore.getState
  useWorkbenchStore.setState({ timeline, timelineHistory: createTimelineHistory(), timelinePlayheadFrame: 0, selectedTimelineClipIds: [] })
  state().updateTimelineTextClip('words', 'Hand corrected')
  const before = state().timeline
  const [peer, words] = before.textClips
  expect(words).toMatchObject({ spoken: true, text: 'Hand corrected' })
  await act(async () => root.render(<MantineProvider env="test"><TooltipProvider><TimelinePanel regionLabel="Timeline" /></TooltipProvider></MantineProvider>))
  const picked = () => host.querySelector('[data-clip-id="music"]')!
  expect(missing).toHaveBeenCalled()
  expect(picked().getAttribute('data-clip-state')).toBe(probe === 'missing' ? 'lost' : null)
  const choices = fileChoices('music')
  const labels = choices.map(item => item.textContent)
  const relink = action === 'relink'
  const next = receipt(type === 'video' ? 'found.mp4' : relink ? 'found.wav' : 'new.wav')
  if (type === 'video') importNativeFile.mockResolvedValueOnce({ ok: true, asset: {
    ...next, warning: undefined, data: { ...next.data, mediaType: 'video', durationSeconds: 7, videoAspectRatio: 16 / 9 },
  } })
  await pickFile(clickChoice(choices.at(relink ? 0 : -1)!), next.name, type === 'video' ? 'video/mp4' : 'audio/wav')
  await act(async () => finishProbe())
  const { timeline: after } = state()
  expect(findClip(after, 'music')?.clip).toMatchObject({ sourceNodeId: assetSourceId(next.name), url: next.data.url })
  expect(findClip(after, 'other')?.clip).toEqual(findClip(before, 'other')?.clip)
  expect(after.textClips).toEqual(relink ? [peer, { ...words, sourceNodeId: assetSourceId(next.name) }] : [peer])
  expect(labels).toEqual([i18n.t('timelineEditor.relinkFile'), i18n.t('timelineEditor.replaceFile')])
  act(() => state().undoTimeline())
  expect(state().timeline.textClips).toEqual(before.textClips)
  expect(state().timeline.tracks).toEqual(before.tracks)
  act(() => state().redoTimeline())
  expect(state().timeline.textClips).toEqual(after.textClips)
  const reopened = loadTimeline(JSON.parse(JSON.stringify(saveTimeline(state().timeline, null)))).timeline
  expect(reopened.textClips).toEqual(after.textClips)
  expect(findClip(reopened, 'music')?.clip).toEqual(findClip(after, 'music')?.clip)
  act(() => useWorkbenchStore.setState({ timeline: reopened, timelineHistory: createTimelineHistory() }))
  expect(picked().getAttribute('data-clip-state')).toBeNull()
  if (!relink || probe !== 'missing') return
  await pickFile(clickChoice(fileChoices('music').at(-1)!), 'different.wav', 'audio/wav')
  expect(importNativeFile).toHaveBeenCalledTimes(2)
  expect(findClip(state().timeline, 'music')?.clip.sourceNodeId).toBe(assetSourceId('different.wav'))
  expect(state().timeline.textClips).toEqual([peer])
})

it('replaces the right-clicked sound row only, with the same trim, gain, fades and one undo', async () => {
  const before = openLayeredTimeline()
  const { importNativeFile } = desktopFiles()
  const measured = receipt('long.wav')
  importNativeFile.mockResolvedValueOnce({ ok: true, asset: {
    ...measured, data: { ...measured.data, durationSeconds: 7 },
  } })
  readDuration.mockClear()
  await choose('long.wav')
  expect(readDuration).not.toHaveBeenCalledWith(measured.data.url)
  const { timeline, timelineHistory } = useWorkbenchStore.getState()
  expect(findClip(timeline, 'other')?.clip).toEqual(findClip(before, 'other')?.clip)
  expect(findClip(timeline, 'music')).toMatchObject({
    track: { id: 'second' },
    clip: {
      id: 'music', label: 'long.wav', startFrame: 60, endFrame: 120, offsetStartFrame: 15, offsetEndFrame: 135,
      audio: { gainDb: -6, fadeInFrames: 7, fadeOutFrames: 9, muted: false },
    },
  })
  // 只改标签或内存里能播还不够。下一次读入也得用同一行的新原件，另一行继续用旧原件。
  const reopened = loadTimeline(JSON.parse(JSON.stringify(saveTimeline(timeline, null)))).timeline
  expect(findClip(reopened, 'other')).toMatchObject({
    track: { id: 'audioTrack' },
    clip: { sourceNodeId: assetSourceId('old.wav'), url: receipt('old.wav').data.url, startFrame: 0, endFrame: 60 },
  })
  expect(findClip(reopened, 'music')).toMatchObject({
    track: { id: 'second' },
    clip: {
      sourceNodeId: assetSourceId('long.wav'), url: receipt('long.wav').data.url,
      frameCount: 210, startFrame: 60, endFrame: 120, offsetStartFrame: 15, offsetEndFrame: 135,
      audio: { gainDb: -6, fadeInFrames: 7, fadeOutFrames: 9, muted: false },
    },
  })
  expect(timelineHistory.entries.pastStates).toHaveLength(1)
  act(() => useWorkbenchStore.getState().undoTimeline())
  expect(clips()).toEqual(before.tracks.flatMap(track => track.clips))
  expect(timelineHistory.entries.pastStates).toHaveLength(0)
})

it('does not start an import if the picker returns while viewing an older cut', async () => {
  const timeline = openLayeredTimeline()
  const { importNativeFile } = desktopFiles()
  const input = openPicker('music')
  act(() => useWorkbenchStore.setState({ timelineVersionsOpen: { viewed: { id: 'v', timeline, from: 0 } } }))
  Object.defineProperty(input, 'files', { configurable: true, value: [new File(['a'], 'long.wav', { type: 'audio/wav' })] })
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })) })
  expect(importNativeFile).not.toHaveBeenCalled()
  expect(useWorkbenchStore.getState().timeline).toBe(timeline)
})

it.each(['row', 'version', 'project', 'picker words', 'import words', 'new words'])('does not replace after a pending change of %s', async change => {
  const drawer = document.createElement('div')
  drawer.textContent = 'batch result'
  const timeline = openLayeredTimeline(drawer)
  const { importNativeFile } = desktopFiles()
  const state = useWorkbenchStore.getState
  const clip = findClip(timeline, 'music')!.clip
  const addWords = () => act(() => {
    expect(state().addSpokenCaptions(new Map([[clip.url!, [{ start: 1, end: 1.5, text: '第7站' }]]]))).toBe(2)
  })
  const duringPicker = change === 'picker words'
  const hadWords = duringPicker || change === 'import words'
  if (hadWords) addWords()
  const picker = hadWords ? clickChoice(fileChoices('music').at(-1)!) : openPicker('music')

  let finish!: () => void
  if (!duringPicker) {
    importNativeFile.mockImplementationOnce(file => new Promise(resolve => {
      finish = () => resolve({ ok: true, asset: receipt(file.name) })
    }))
    await pickFile(picker, 'pending.wav', 'audio/wav')
    expect(importNativeFile).toHaveBeenCalledTimes(1)
    expect(host.textContent).toContain('pending.wav')
    expect(drawer.textContent).toBe('batch result')
  }

  const changedWords = hadWords || change === 'new words'
  if (changedWords) {
    if (!hadWords) addWords()
    const line = state().timeline.textClips.find(item => item.startFrame === 75)!
    act(() => state().updateTimelineTextClip(line.id, '第9站'))
    expect(findClip(state().timeline, 'music')?.clip).toBe(clip)
    expect(state().timeline.textClips.find(item => item.id === line.id)).toMatchObject({ spoken: true, text: '第9站' })
  } else if (change === 'row') {
    act(() => state().moveTimelineClipByRow('music', 'up'))
    expect(findClip(state().timeline, 'music')?.track.id).toBe('audioTrack')
  } else if (change === 'version') {
    act(() => useWorkbenchStore.setState({ timelineVersionsOpen: { viewed: { id: 'v', timeline, from: 0 } } }))
  } else {
    await act(async () => { await project.open('q') })
  }

  const before = state()
  const count = before.timelineHistory.entries.pastStates.length
  if (duringPicker) await pickFile(picker, 'pending.wav', 'audio/wav')
  else await act(async () => finish())
  const after = state()
  expect(after.timeline).toBe(before.timeline)
  expect(after.persistRevision).toBe(before.persistRevision)
  expect(after.timelineHistory.entries.pastStates).toHaveLength(count)
  if (duringPicker) expect(importNativeFile).not.toHaveBeenCalled()
  if (change === 'row' || changedWords) expect(host.querySelector('[data-timeline-action-feedback]')?.textContent).toBe(i18n.t(changedWords ? 'timelineEditor.fileCaptionsChanged' : 'timelineEditor.fileTargetChanged'))
  else expect(host.querySelector('[data-timeline-action-feedback]')).toBeNull()
})

it.each([
  { change: 'connected caption', from: 100, editCrossing: true },
  { change: 'unrelated captions', from: 100, editCrossing: false },
  { change: 'disconnected caption', from: 110, editCrossing: true },
])('handles a delayed replacement at a speech cut after editing $change', async ({ from, editCrossing }) => {
  const { importNativeFile } = desktopFiles()
  const source = { type: 'audio', sourceNodeId: assetSourceId('old.wav'), url: receipt('old.wav').data.url, frameCount: 260 }
  const spoken = { style: 'caption', sourceNodeId: source.sourceNodeId, spoken: true }
  const timeline = loadTimeline({
    fps: 30, scale: 2, tracks: [{ id: 'voiceTrack', type: 'audio', clips: [
      { ...source, id: 'first', startFrame: 0, endFrame: 100, offsetStartFrame: 0 },
      { ...source, id: 'music', startFrame: 100, endFrame: 160, offsetStartFrame: from },
      { ...source, id: 'far', startFrame: 200, endFrame: 240, offsetStartFrame: 200 },
    ] }], textClips: [
      { ...spoken, id: 'crossing', text: 'Stop 7', startFrame: 60, endFrame: 120 },
      { id: 'written', style: 'caption', text: 'Title', startFrame: 170, endFrame: 190 },
      { ...spoken, id: 'remote', text: 'Other stop', startFrame: 205, endFrame: 230 },
    ],
  }).timeline
  const state = useWorkbenchStore.getState
  const caption = (id: string) => state().timeline.textClips.find(line => line.id === id)
  useWorkbenchStore.setState({ timeline, timelineHistory: createTimelineHistory() })
  await act(async () => root.render(<MantineProvider env="test"><TooltipProvider><TimelinePanel regionLabel="Timeline" /></TooltipProvider></MantineProvider>))

  let finish!: () => void
  importNativeFile.mockImplementationOnce(file => new Promise(resolve => {
    finish = () => resolve({ ok: true, asset: receipt(file.name) })
  }))
  const choices = fileChoices('music')
  const labels = choices.map(item => item.textContent)
  await pickFile(clickChoice(choices.at(-1)!), 'pending.wav', 'audio/wav')
  expect(importNativeFile).toHaveBeenCalledTimes(1)
  act(() => {
    if (editCrossing) state().updateTimelineTextClip('crossing', 'Stop 9')
    else {
      state().updateTimelineTextClip('remote', 'Corrected elsewhere')
      state().updateTimelineTextClip('written', 'New title')
    }
  })
  const corrected = editCrossing ? 'Stop 9' : 'Stop 7'
  expect(caption('crossing')).toMatchObject({ text: corrected, startFrame: 60, endFrame: 120 })
  expect(findClip(state().timeline, 'music')?.clip).toBe(findClip(timeline, 'music')?.clip)
  const beforeReply = state().timeline
  await act(async () => finish())

  if (from === 100 && editCrossing) {
    expect(caption('crossing')).toMatchObject({ text: 'Stop 9', startFrame: 60, endFrame: 120 })
    expect(state().timeline).toBe(beforeReply)
    expect(host.querySelector('[data-timeline-action-feedback]')?.textContent).toBe(i18n.t('timelineEditor.fileCaptionsChanged'))
    await pickFile(clickChoice(fileChoices('music')[0]), 'relinked.wav', 'audio/wav')
    expect(findClip(state().timeline, 'music')?.clip.label).toBe('relinked.wav')
    expect(state().timeline.textClips).toEqual(beforeReply.textClips)
    act(() => state().undoTimeline())
    await pickFile(clickChoice(fileChoices('music').at(-1)!), 'pending.wav', 'audio/wav')
    expect(importNativeFile).toHaveBeenCalledTimes(3)
  }
  expect(findClip(state().timeline, 'music')?.clip.label).toBe('pending.wav')
  expect(caption('crossing')).toMatchObject({ text: corrected, startFrame: 60, endFrame: from === 100 ? 100 : 120 })
  expect(caption('remote')).toMatchObject({ text: editCrossing ? 'Other stop' : 'Corrected elsewhere', startFrame: 205, endFrame: 230 })
  expect(caption('written')).toMatchObject({ text: editCrossing ? 'Title' : 'New title', startFrame: 170, endFrame: 190 })
  expect(labels).toEqual(from === 100
    ? [i18n.t('timelineEditor.relinkFile'), i18n.t('timelineEditor.replaceFile')]
    : [i18n.t('timelineEditor.chooseFile')])
})

it.each(['paths', 'error'])('ignores late clipboard %s across A → B → A, but accepts a fresh paste', async outcome => {
  let finish!: () => void
  const readFilePaths = vi.fn(async () => ['/fixture/new.mp4']).mockImplementationOnce(() => new Promise<string[]>((resolve, reject) => {
    finish = () => outcome === 'paths' ? resolve(['/fixture/old.mp4']) : reject(new Error('clipboard unavailable'))
  }))
  const copyFiles = vi.fn(async () => ({ created: [], rejected: [], failedCount: 0 }))
  vi.stubGlobal('nomiDesktop', { clipboard: { readFilePaths }, assets: { copyFiles } })
  const refresh = vi.fn()
  const present = vi.fn()
  function Drawer() {
    const { onPaste } = useAssetLibraryLocalImport({
      projectId: 'p', refreshProjectAssets: refresh, refreshAllProjectAssets: refresh, present,
    })
    return <div onPaste={onPaste} />
  }
  const paste = () => { host.firstElementChild!.dispatchEvent(new Event('paste', { bubbles: true, cancelable: true })) }
  act(() => root.render(<Drawer />))
  act(paste)
  expect(readFilePaths).toHaveBeenCalledTimes(1)
  await act(async () => { await project.open('q'); await project.open('p') })
  present.mockClear()
  await act(async () => finish())
  expect(copyFiles).not.toHaveBeenCalled()
  expect(refresh).not.toHaveBeenCalled()
  expect(present).not.toHaveBeenCalled()
  await act(async () => paste())
  expect(copyFiles).toHaveBeenCalledTimes(1)
  expect(copyFiles).toHaveBeenCalledWith({ projectId: 'p', paths: ['/fixture/new.mp4'] })
  expect(refresh).toHaveBeenCalledTimes(2)
})

it('keeps a canvas video warning on the matching drawer file only, until the project closes', async ({ onTestFinished }) => {
  const previousCanvas = useGenerationCanvasStore.getState()
  onTestFinished(() => {
    __detachAssetImportProgressBridgeForTests()
    useGenerationCanvasStore.setState(previousCanvas)
    clearHistory()
  })
  const name = 'Second_camera_recording_in_the_rain_014.mp4'
  const file = new File(['sample'], name, { type: 'video/mp4' })
  const { canvasFiles } = classifyUploadFiles([file], 'canvas')
  const { importNativeFile } = desktopFiles()
  await act(async () => {
    const result = await withProjectAction(projectContext => importLocalMediaFilesToGenerationCanvas(canvasFiles, {
      projectContext, basePosition: { x: 120, y: 90 }, readVideoMetadata: async () => ({ durationSeconds: 7.25 }),
    }))
    expect(result?.succeededNodeIds).toHaveLength(1)
  })
  expect(importNativeFile).toHaveBeenCalledTimes(1)
  const warned = assetRefFromDesktopAsset(receipt(name))!
  const other = assetRefFromDesktopAsset({ ...receipt(name), warning: undefined,
    data: { relativePath: 'other/' + name, url: 'nomi-local://asset/p/other/' + name } })!
  const drawer = () => <TooltipProvider>
    <div><AssetGridCell asset={warned} /></div>
    <div><AssetGridCell asset={other} /></div>
  </TooltipProvider>
  act(() => root.render(drawer()))
  act(() => root.render(null))
  act(() => root.render(drawer()))
  const warning = '[role="img"][aria-label="' + receipt(name).warning + '"]'
  expect(host.children[0]!.querySelector(warning)?.getAttribute('aria-label')).toBe(receipt(name).warning)
  expect(host.children[1]!.querySelector(warning)).toBeNull()
  await act(async () => { await project.open('q') })
  expect(host.querySelector(warning)).toBeNull()
})

it('the exact warned file is still marked when the drawer remounts, and its full English name is available on hover', async () => {
  const name = 'Customer_campaign_take_in_the_rain_with_the_final_caption_014.mp4'
  const file = new File(['sample'], name, { type: 'video/mp4' })
  const asset = assetRefFromDesktopAsset(receipt(name))!
  const cell = () => <TooltipProvider><AssetGridCell asset={asset} /></TooltipProvider>
  act(() => root.render(cell()))
  desktopFiles()
  await act(async () => { await withProjectAction(context => importFilesToLibrary([file], context)) })
  act(() => root.render(null))
  act(() => root.render(cell()))
  expect(host.querySelector('[role="img"][aria-label]')?.getAttribute('aria-label')).toBe(receipt(name).warning)
  expect(host.querySelector(`span[title="${name}"]`)).not.toBeNull()
  act(() => root.render(<TooltipProvider><AssetGridCell compact showDuration asset={{ ...asset, durationSeconds: 7.25 }} /></TooltipProvider>))
  expect(host.querySelector('[role="img"][aria-label]')?.getAttribute('aria-label')).toBe(receipt(name).warning)
  expect(host.querySelector('bdi')?.title).toBe(name)
  expect(host.querySelector('time')?.title).toBe('0:07.25')
  act(() => root.render(<AssetPreviewDialog asset={asset} onClose={() => undefined} />))
  expect(document.querySelector('[data-asset-preview-title]')?.getAttribute('title')).toContain(name)
})
