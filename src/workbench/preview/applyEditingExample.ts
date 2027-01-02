import type { TFunction } from 'i18next'
import { logRendererError } from '../../desktop/rendererLog'
import type { AssetRef } from '../assets/assetTypes'
import { readStorageCapacitySnapshot } from '../assets/storageCapacitySnapshot'
import { preflightImport } from '../assets/assetImportPreflight'
import { hostedAssetUrl, importWorkbenchLocalAssetFile } from '../api/assetUploadApi'
import { dataUrlToFile } from '../generationCanvas/adapters/persistNodeImage'
import { dropKindFromFile } from '../generationCanvas/model/nodeAssetDrop'
import { importClipNodeAsset } from '../generationCanvas/nodes/clipNodeUpload'
import {
  isProjectExecutionContextCurrent,
  isProjectImportCancellation,
  withProjectAction,
  type ProjectExecutionContext,
} from '../project/projectCanvasReadSurface'
import { addAssetToTimelineEnd, buildAssetTimelineClip } from '../timeline/addAssetToTimeline'
import type { TimelineOperation } from '../timeline/kernel/timelineKernel'
import { commitTimelineEdit, shownTimeline } from '../timeline/timelineCommit'
import type { TimelineClip } from '../timeline/timelineTypes'
import { useWorkbenchStore } from '../workbenchStore'
import type { EDITING_EXAMPLE_MEDIA, EditingExample } from './editingExamplesModel'

// 发行版从 file: 启动：点选后才按需把自带样片字节写入当前项目，不往画布塞节点、不把临时 URL 存进项目。
const samples = {
  timer: () => import('../creation/assets/timer.jpg?inline'),
  egg: () => import('../creation/assets/egg.jpg?inline'),
  foam: () => import('../ai/v4/assets/first-ad.webp?inline'),
  film: () => import('../ai/v4/assets/first-ad.mp4?inline'),
} satisfies Record<typeof EDITING_EXAMPLE_MEDIA[number], () => Promise<{ default: string }>>

export function timelineStillEmpty(): boolean {
  const state = useWorkbenchStore.getState()
  const timeline = shownTimeline(state)
  return timeline.tracks.every((track) => track.clips.length === 0) && timeline.textClips.length === 0
}

async function loadSampleClip(
  key: keyof typeof samples,
  project: ProjectExecutionContext,
  active: () => boolean,
  fps: number,
  t: TFunction,
): Promise<TimelineClip | null> {
  if (!active()) return null
  const data = await samples[key]()
  project.assertCurrent()
  if (!active()) return null
  const ext = key === 'film' ? 'mp4' : key === 'foam' ? 'webp' : 'jpg'
  const file = dataUrlToFile(data.default, `${t(`timelinePreview.examples.media.${key}`)}.${ext}`)
  if (!file) throw new Error('Invalid bundled editing sample')
  const { asset, cancelled, error } = await importClipNodeAsset(file, project)
  if (cancelled || !active()) return null
  if (!asset) throw error ?? new Error('Sample did not enter the project')
  return buildAssetTimelineClip(asset, { fps, startFrame: 0 })
}

/** 一次提交整组样片到时间轴：⌘Z 一步回到空白剪辑页，全程零花费、不动生成画布。 */
export async function applyEditingExample(
  id: EditingExample,
  project: ProjectExecutionContext,
  active: () => boolean,
  t: TFunction,
): Promise<boolean> {
  const fps = useWorkbenchStore.getState().timeline.fps || 30
  const keys: ReadonlyArray<keyof typeof samples> = id === 'captions'
    ? ['film']
    : id === 'aspects'
      ? ['film', 'timer']
      : ['timer', 'egg', 'film']

  const built: TimelineClip[] = []
  let cursor = 0
  for (const key of keys) {
    const clip = await loadSampleClip(key, project, active, fps, t)
    if (!clip || !active()) return false
    const span = Math.max(1, clip.endFrame - clip.startFrame)
    built.push({ ...clip, startFrame: cursor, endFrame: cursor + span })
    cursor += span
  }

  project.assertCurrent()
  if (!active() || built.length === 0) return false

  const operations: TimelineOperation[] = [
    { kind: 'place', clips: built.map((clip) => ({ clip, startFrame: clip.startFrame })) },
  ]
  let selectedTimelineClipIds: string[] = []
  let playheadFrame = 0

  if (id === 'cut' && built.length >= 2) {
    operations.push({
      kind: 'transition',
      action: 'set',
      fromClipId: built[0].id,
      toClipId: built[1].id,
      type: 'dissolve',
      durationFrames: Math.min(15, Math.floor((built[0].endFrame - built[0].startFrame) / 3)),
    })
    selectedTimelineClipIds = [built[1].id]
    playheadFrame = built[1].startFrame
  } else if (id === 'captions') {
    const total = Math.max(fps * 2, built[0].endFrame - built[0].startFrame)
    const half = Math.max(fps, Math.floor(total / 2))
    const firstId = `text-${crypto.randomUUID()}`
    const secondId = `text-${crypto.randomUUID()}`
    operations.push(
      { kind: 'text', action: 'add', id: firstId, text: t('timelinePreview.examples.captions.firstLine'), style: 'caption', startFrame: 0, endFrame: half },
      { kind: 'text', action: 'add', id: secondId, text: t('timelinePreview.examples.captions.secondLine'), style: 'caption', startFrame: half, endFrame: total },
    )
    selectedTimelineClipIds = [firstId]
    playheadFrame = Math.min(10, Math.floor(half / 3))
  } else if (id === 'aspects') {
    operations.push(
      { kind: 'aspect', aspectRatio: '9:16', authority: 'explicit' },
      { kind: 'aspect', aspectRatio: '16:9', authority: 'explicit' },
    )
    selectedTimelineClipIds = [built[0].id]
    playheadFrame = 0
  }

  let applied = false
  useWorkbenchStore.setState((state) => {
    const edit = commitTimelineEdit(state, operations, { playheadFrame })
    if (!edit) return state
    applied = true
    return { ...edit, selectedTimelineClipIds }
  })
  return applied
}

/** 剪辑页空态「导入视频或音乐」：只进项目素材库并直接接进时间轴，不往生成画布塞卡。 */
export async function importUserFilesToEditingTimeline(files: readonly File[]): Promise<number> {
  if (files.length === 0) return 0
  let added = 0
  await withProjectAction(async (project) => {
    const capacity = await readStorageCapacitySnapshot(project.binding.projectId)
    project.assertCurrent()
    const filtered = await preflightImport('asset-library', [...files], project.binding.projectId, capacity)
    project.assertCurrent()
    for (const file of filtered.files) {
      project.assertCurrent()
      const kind = dropKindFromFile(file)
      if (kind !== 'video' && kind !== 'image' && kind !== 'audio') continue
      try {
        const uploaded = await importWorkbenchLocalAssetFile(file, file.name, {
          projectBinding: project.binding,
          assertCurrent: project.assertCurrent,
        })
        if (!isProjectExecutionContextCurrent(project)) return
        const renderUrl = hostedAssetUrl(uploaded)
        if (!renderUrl) continue
        const asset: AssetRef = {
          id: uploaded.id,
          name: uploaded.name || file.name,
          kind,
          renderUrl,
          source: 'project',
          origin: {
            source: 'project',
            projectId: project.binding.projectId,
            relativePath: String(uploaded.data.relativePath || uploaded.name || file.name),
          },
        }
        if (await addAssetToTimelineEnd(asset, project)) added += 1
      } catch (error) {
        if (isProjectImportCancellation(error)) return
        logRendererError('editing-starter-import-failed', error)
      }
    }
  })
  return added
}
