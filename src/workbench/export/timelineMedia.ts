// 导出前的唯一一步：时间轴上每段素材都要在本机。预览、画布剪辑节点、Agent、制作流程都先走这里。
//
// 为什么（2026-12-23 实测）：片段还挂着网页链接时，主进程拿不到文件就退去录屏——
// 成片没有声音、比时间轴长 1.25 秒，却照样报「已导出」。能存到本机的替创作者存好；存不下来就停，点名哪几段。
import pLimit from 'p-limit'
import i18n from '../../i18n'
import { AssetImportError, type AssetImportFailure } from '../../../electron/shared/contracts/assetImportResult'
import { ExportCancelledError } from '../../../electron/shared/contracts/exportTypes'
import { PROVIDER_MEDIA_BYTE_CAP } from '../../../electron/shared/assets/providerMediaRetrievalBudget'
import { hostedAssetUrl } from '../api/assetUploadApi'
import { storyboardLabelSource, timelineClipDisplayName } from '../generation/list/storyboardLabels'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { saveRemoteMedia } from '../generationCanvas/runner/resultAssetLocalization'
import { formatTimelineDropTimecode } from '../timeline/timelineDropFeedback'
import { resolveTimelinePlaybackUrls } from '../timeline/timelinePlaybackUrl'
import type { TimelineClip, TimelineState } from '../timeline/timelineTypes'
import { useWorkbenchStore } from '../workbenchStore'

/** 同时下几条：一条片子常有几十段，全放开会把线路和内存占满。 */
const SAVES_AT_ONCE = 4
/** 长名字留头留尾：几段一起坏时，「为什么、去哪改」不能被名字挤到看不见；结尾常是编号，不能丢。 */
const LONG_NAME = /^(.{10}).{3,}(.{6})$/su

declare const onThisComputer: unique symbol
/** 每段素材都确认在本机的时间轴。只有 saveTimelineMedia 给得出；搭导出清单只收它。 */
export type LocalTimeline = TimelineState & { readonly [onThisComputer]: true }

type Missing = AssetImportFailure['reason'] | 'file-missing'

/** 有素材到不了本机，这次没有开始。message 就是给创作者看的整句话，界面原样显示。 */
export class TimelineMediaError extends Error {
  readonly code = 'clip_unavailable'
  constructor(message: string) {
    super(message)
    this.name = 'TimelineMediaError'
  }
}

export async function saveTimelineMedia({ projectId, timeline, generationNodes, signal, onProgress }: {
  projectId: string
  timeline: TimelineState
  generationNodes: readonly GenerationCanvasNode[]
  /** 中止后立刻停；已经在下的那几条在后台下完，下次导出直接用。 */
  signal?: AbortSignal
  onProgress?: (ratio: number) => void
}): Promise<LocalTimeline> {
  const designs = useWorkbenchStore.getState().storyboardDesignsByDocumentId
  const current = resolveTimelinePlaybackUrls(timeline, generationNodes)
  const clips = current.tracks.flatMap((track) => track.clips)
  const nodeOf = (clip: TimelineClip) => generationNodes.find((node) => node.id === clip.sourceNodeId)
  const byUrl = new Map(clips.map((clip) => [clip.url ?? '', clip]))
  const saved = new Map<string, string>()
  const missing = new Map<string, Missing>()
  const limit = pLimit(SAVES_AT_ONCE)

  const settle = async ([url, clip]: [string, TimelineClip]): Promise<void> => {
    if (signal?.aborted) return
    if (!url || url.startsWith('nomi-local:')) {
      const found = url && await fetch(url, { method: 'HEAD' }).then((response) => response.ok, () => false)
      if (!found) missing.set(url, 'file-missing')
      return
    }
    try {
      const asset = await saveRemoteMedia({ projectId, url, expectedKind: clip.type, ownerNodeId: nodeOf(clip)?.id ?? null })
      saved.set(url, hostedAssetUrl(asset))
    } catch (error) {
      missing.set(url, error instanceof AssetImportError ? error.reason : 'import-failed')
    }
  }

  let settled = 0
  let stop: (() => void) | undefined
  try {
    await Promise.race([
      Promise.all([...byUrl].map((entry) => limit(async () => {
        await settle(entry)
        settled += 1
        if (!signal?.aborted) onProgress?.(settled / byUrl.size)
      }))),
      new Promise<never>((_resolve, reject) => {
        stop = () => reject(new ExportCancelledError())
        signal?.addEventListener('abort', stop, { once: true })
      }),
    ])
  } finally {
    if (stop) signal?.removeEventListener('abort', stop)
  }
  if (signal?.aborted) throw new ExportCancelledError()

  if (missing.size > 0) {
    const labels = storyboardLabelSource(designs)
    const groups = new Map<string, { reason: Missing; clip: TimelineClip; onCanvas: boolean; names: Set<string> }>()
    for (const clip of clips) {
      const reason = missing.get(clip.url ?? '')
      if (!reason) continue
      const node = nodeOf(clip)
      const key = `${reason} ${clip.type} ${Boolean(node)}`
      const group = groups.get(key) ?? { reason, clip, onCanvas: Boolean(node), names: new Set<string>() }
      groups.set(key, group)
      group.names.add(timelineClipDisplayName(clip, node, labels, (name, options) => String(i18n.t(name as never, options as never)))
        || i18n.t('runtime.export.media.at', { time: formatTimelineDropTimecode(clip.startFrame, timeline.fps) }))
    }
    throw new TimelineMediaError([...groups.values()].map(({ reason, clip, onCanvas, names }) => i18n.t(`runtime.export.media.${reason}`, {
      names: [...names].map((name) => i18n.t('runtime.export.media.name', { name: name.replace(LONG_NAME, '$1…$2') })).join(i18n.t('runtime.export.media.separator')),
      kind: i18n.t(`runtime.modelCatalog.kind.${clip.type}`),
      limit: PROVIDER_MEDIA_BYTE_CAP / 1024 / 1024,
      replace: i18n.t(onCanvas ? 'runtime.export.media.replaceOnCanvas' : 'runtime.export.media.replaceOnTimeline'),
    })).join('\n'))
  }

  if (saved.size === 0) return current as LocalTimeline
  return {
    ...current,
    tracks: current.tracks.map((track) => ({
      ...track,
      clips: track.clips.map((clip) => ({ ...clip, url: saved.get(clip.url ?? '') ?? clip.url })),
    })),
  } as LocalTimeline
}
