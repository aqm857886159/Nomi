import { afterEach, beforeEach, expect, it } from 'vitest'
import type { WorkbenchAssetDto } from '../api/assetUploadApi'
import { createTimelineHistory } from '../history/historyMiddleware'
import type { ProjectExecutionContext } from '../project/projectCanvasReadSurface'
import { useWorkbenchStore } from '../workbenchStore'
import { createEditingFileLanding, incomingFileKind } from './editingFileLanding'
import { createDefaultTimeline } from './kernel/timelineSavedForm'
import { rowTargetAt, type TimelineRowsMeasured } from './timelineLanding'
import { drawnRows, pictureRows, soundRows } from './timelineTypes'

const state = useWorkbenchStore.getState
const initial = state()
const projectId = 'editing-files'
function session() {
  const controller = new AbortController()
  const project: ProjectExecutionContext = {
    binding: { projectId, immutableProjectUuid: '11111111-1111-4111-8111-111111111111', projectGeneration: 1 },
    signal: controller.signal,
    assertCurrent: () => controller.signal.throwIfAborted(),
  }
  return { project, controller }
}

function receipt(name: string, mediaType: string, durationSeconds?: number): WorkbenchAssetDto {
  const relativePath = 'assets/imported/' + name
  return {
    id: name, name, userId: 'local', projectId, createdAt: '', updatedAt: '',
    data: {
      mediaType, durationSeconds, relativePath, url: 'nomi-local://asset/' + projectId + '/' + relativePath,
      ...(mediaType === 'audio' ? {} : { width: 1920, height: 1080 }),
    },
  }
}

function at(startFrame: number) {
  return { startFrame, layer: 0 }
}

beforeEach(() => {
  useWorkbenchStore.setState({
    timeline: createDefaultTimeline(), timelineHistory: createTimelineHistory(),
    timelinePlayheadFrame: 0, selectedTimelineClipIds: [], timelineVersionsOpen: null,
  })
})

afterEach(() => {
  state().timelineHistory.release()
  useWorkbenchStore.setState(initial, true)
})

it('lands a mixed folder in receipt order at the captured frame and undoes the entire drop once', async () => {
  const { project } = session()
  state().addTimelineClipAtFrame({
    id: 'existing', type: 'video', sourceNodeId: 'generated-shot', label: 'existing shot',
    startFrame: 0, endFrame: 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0,
    url: 'nomi-local://asset/editing-files/assets/old.mp4',
  }, 0)
  const before = state().timeline
  const depth = state().timelineHistory.entries.pastStates.length
  const point = { ...at(30), layer: 1, insert: true as const }
  const landing = createEditingFileLanding(project, point)!
  point.startFrame = 0
  point.layer = 0
  state().setTimelinePlayhead(15, 'playback')
  state().setTimelineZoom(3)
  const result = await landing.place([
    receipt('1.png', 'image'), receipt('2.mp4', 'video', 2),
    receipt('3.mp4', 'video'), receipt('10.wav', 'audio', 1),
  ])
  expect(result).toEqual({ status: 'placed', placed: 3, skipped: ['3.mp4'] })
  await expect(landing.place([receipt('again.png', 'image')])).resolves.toMatchObject({ status: 'stale', placed: 0 })
  const after = state().timeline
  const added = after.tracks.flatMap(track => track.clips).filter(clip => clip.id !== 'existing')
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }))
  expect(added.map(clip => [clip.label, clip.startFrame, clip.endFrame, clip.sourceNodeId])).toEqual([
    ['1.png', 30, 120, 'asset:assets/imported/1.png'],
    ['2.mp4', 120, 180, 'asset:assets/imported/2.mp4'],
    ['10.wav', 30, 60, 'asset:assets/imported/10.wav'],
  ])
  expect(added.slice(0, 2).map(clip => clip.sourceAspectRatio)).toEqual([16 / 9, 16 / 9])
  // One overlay for all pictures, with sound starting at the same frame as in a library drop.
  const pictures = after.tracks.find(track => track.clips.includes(added[0]))
  expect(pictures?.clips).toEqual(added.slice(0, 2))
  const main = after.tracks.find(track => track.clips.some(clip => clip.id === 'existing'))
  expect(main?.clips.map(clip => [clip.id, clip.startFrame])).toEqual([['existing', 0]])
  expect(after.tracks.filter(track => track.clips.length)).toHaveLength(3)
  expect(state().selectedTimelineClipIds).toEqual(added.map(clip => clip.id))
  expect(state().timelineHistory.entries.pastStates).toHaveLength(depth + 1)
  state().undoTimeline()
  expect(state().timeline.tracks).toEqual(before.tracks)
  expect(state().timelineHistory.entries.pastStates).toHaveLength(depth)
  state().redoTimeline()
  expect(state().timeline.tracks).toEqual(after.tracks)
})

it.each([
  { family: 'audio first', y: -10, layer: 1, withVideo: true, badFirst: false },
  { family: 'audio only', y: 45, layer: -1, withVideo: false, badFirst: false },
  { family: 'first video skipped', y: 45, layer: -1, withVideo: true, badFirst: true },
])('keeps the highlighted row family when the folder resolves to $family', async ({ y, layer, withVideo, badFirst }) => {
  const { project } = session()
  for (const [id, startFrame] of [['a', 0], ['b', 30]] as const) {
    state().addTimelineClipAtFrame({
      id, type: 'video', sourceNodeId: id, label: id, startFrame, endFrame: startFrame + 30,
      frameCount: 30, offsetStartFrame: 0, offsetEndFrame: 0,
    }, startFrame)
  }
  const before = state().timeline
  const depth = state().timelineHistory.entries.pastStates.length
  const rows: TimelineRowsMeasured = drawnRows(before).map(({ role, layer }, index) => ({
    kind: role === 'sound' ? 'sound' : 'picture', layer, top: index * 30, bottom: index * 30 + 28, waiting: false,
  }))
  // 目录没有 MIME，松手时高亮画面。读完后第一份能用的却是声音。
  const rowKind = 'picture' as const
  const target = { startFrame: 30, rowKind, ...rowTargetAt(rows, rowKind, y) }
  expect(target).toMatchObject({ layer, insert: true })
  const landing = createEditingFileLanding(project, target)!
  const result = await landing.place([
    ...(badFirst ? [receipt('00-broken.mp4', 'video')] : []),
    receipt('01-bgm.wav', 'audio', 1),
    ...(withVideo ? [receipt('02-shot.mp4', 'video', 2)] : []),
  ])
  expect(result).toEqual({ status: 'placed', placed: withVideo ? 2 : 1, skipped: badFirst ? ['00-broken.mp4'] : [] })

  const after = state().timeline
  expect(pictureRows(after)[0]?.clips.map(c => [c.id, c.startFrame, c.endFrame])).toEqual([['a', 0, 30], ['b', 30, 60]])
  expect(soundRows(after).map(row => row.clips.map(c => [c.label, c.startFrame]))).toEqual([[['01-bgm.wav', 30]]])
  expect(drawnRows(after).filter(row => row.role === 'overlay').map(row =>
    [row.layer, row.track.clips.map(c => [c.label, c.startFrame])],
  )).toEqual(withVideo ? [[layer, [['02-shot.mp4', 30]]]] : [])
  expect(state().timelineHistory.entries.pastStates).toHaveLength(depth + 1)
  state().undoTimeline()
  expect(state().timeline.tracks).toEqual(before.tracks)
})

it('does not write into a changed cut or an identical replacement timeline during preparation', async () => {
  const { project } = session()
  const receipts = [receipt('1.png', 'image')]
  const pending = createEditingFileLanding(project, at(90))!.place(receipts)
  state().addTimelineClipAtFrame({
    id: 'manual', type: 'image', sourceNodeId: 'manual', label: 'manual',
    startFrame: 0, endFrame: 30, frameCount: 30, offsetStartFrame: 0, offsetEndFrame: 0,
    url: 'nomi-local://asset/editing-files/assets/manual.png',
  }, 0)
  const manual = state().timeline
  await expect(pending).resolves.toMatchObject({ status: 'stale', placed: 0 })
  expect(state().timeline).toBe(manual)
  expect(state().timelineHistory.entries.pastStates).toHaveLength(1)
  const viewing = createEditingFileLanding(project, at(90))!.place(receipts)
  useWorkbenchStore.setState({ timelineVersionsOpen: { viewed: { id: 'past', timeline: manual, from: 0 } } })
  expect(createEditingFileLanding(project, at(90))).toBeNull()
  await expect(viewing).resolves.toMatchObject({ status: 'stale', placed: 0 })
  expect(state().timeline).toBe(manual)
  expect(state().timelineHistory.entries.pastStates).toHaveLength(1)
  useWorkbenchStore.setState({ timelineVersionsOpen: null })
  const second = createEditingFileLanding(project, at(90))!.place(receipts)
  state().timelineHistory.release()
  useWorkbenchStore.setState({ timelineHistory: createTimelineHistory() })
  await expect(second).resolves.toMatchObject({ status: 'stale', placed: 0 })
  expect(state().timeline).toBe(manual)
  expect(state().timelineHistory.entries.pastStates).toHaveLength(0)
})

it('refuses foreign receipts and never commits after the original project is closed', async () => {
  const { project, controller } = session()
  const original = state().timeline
  const item = receipt('2.mp4', 'video', 1)
  await expect(createEditingFileLanding(project, at(45))!.place([item, { ...item, projectId: 'foreign' }]))
    .resolves.toMatchObject({ status: 'stale', placed: 0 })
  const cancel = new AbortController()
  const stopped = createEditingFileLanding(project, at(45))!.place([item], cancel.signal)
  cancel.abort()
  await expect(stopped).resolves.toMatchObject({ status: 'cancelled', placed: 0 })
  const pending = createEditingFileLanding(project, at(45))!.place([item])
  controller.abort()
  await expect(pending).resolves.toMatchObject({ status: 'cancelled', placed: 0 })
  expect(state().timeline).toBe(original)
  expect(state().selectedTimelineClipIds).toEqual([])
  expect(state().timelineHistory.entries.pastStates).toHaveLength(0)
})

it('classifies incoming file drops order-independently and highlights sound only for audio-only batches', () => {
  const itemsOf = (...types: string[]) => ({ items: types.map(type => ({ kind: 'file', type })) })
  expect(incomingFileKind(itemsOf('audio/wav'))).toBe('audio')
  expect(incomingFileKind(itemsOf('audio/wav', 'audio/mpeg'))).toBe('audio')
  expect(incomingFileKind(itemsOf('text/plain', 'audio/mpeg'))).toBe('audio')
  expect(incomingFileKind(itemsOf('audio/wav', 'video/mp4'))).toBe('video')
  expect(incomingFileKind(itemsOf('video/mp4', 'audio/wav'))).toBe('video')
  expect(incomingFileKind(itemsOf('audio/wav', 'image/png'))).toBe('image')
  expect(incomingFileKind(itemsOf('image/png', 'audio/wav'))).toBe('image')
  expect(incomingFileKind(itemsOf('audio/wav', ''))).toBe('video')
  expect(incomingFileKind(itemsOf('', 'audio/wav'))).toBe('video')
  expect(incomingFileKind({ items: [{ kind: 'string', type: 'text/plain' }], files: [{ type: 'audio/wav' }] })).toBe('audio')
  expect(incomingFileKind({ items: [], files: [{ type: 'audio/wav' }, { type: 'video/mp4' }] })).toBe('video')
})

it('aims a mixed audio-first multi-file drop onto the picture overlay above main just like a folder drop', async () => {
  const { project } = session()
  state().addTimelineClipAtFrame({
    id: 'base', type: 'video', sourceNodeId: 'base', label: 'base',
    startFrame: 0, endFrame: 60, frameCount: 60, offsetStartFrame: 0, offsetEndFrame: 0,
  }, 0)
  const before = state().timeline
  const rows: TimelineRowsMeasured = drawnRows(before).map(({ role, layer }, index) => ({
    kind: role === 'sound' ? 'sound' : 'picture', layer, top: index * 30, bottom: index * 30 + 28, waiting: false,
  }))
  const kind = incomingFileKind({
    items: [{ kind: 'file', type: 'audio/wav' }, { kind: 'file', type: 'video/mp4' }],
  })
  const rowKind: 'sound' | 'picture' = kind === 'audio' ? 'sound' : 'picture'
  const target = { startFrame: 15, rowKind, ...rowTargetAt(rows, rowKind, -10) }
  expect(target).toEqual({ startFrame: 15, rowKind: 'picture', layer: 1, insert: true })
  const landing = createEditingFileLanding(project, target)!
  const placed = await landing.place([receipt('01-bgm.wav', 'audio', 1), receipt('02-shot.mp4', 'video', 2)])
  expect(placed).toEqual({ status: 'placed', placed: 2, skipped: [] })
  const after = state().timeline
  expect(drawnRows(after).filter(row => row.role === 'overlay').map(row =>
    [row.layer, row.track.clips.map(c => [c.label, c.startFrame, c.endFrame])],
  )).toEqual([[1, [['02-shot.mp4', 15, 75]]]])
  expect(soundRows(after).map(row => row.clips.map(c => [c.label, c.startFrame, c.endFrame])))
    .toEqual([[['01-bgm.wav', 15, 45]]])
  state().undoTimeline()
  expect(state().timeline.tracks).toEqual(before.tracks)
})
