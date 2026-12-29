// 导出前的唯一一步：时间轴上每段素材都要在本机。预览、画布剪辑节点、Agent、制作流程都先走这里。
//
// 为什么（2026-12-23 实测）：片段还挂着网页链接时，主进程拿不到文件就退去录屏——
// 成片没有声音、比时间轴长 1.25 秒，却照样报「已导出」。能存到本机的替创作者存好；存不下来就停，点名哪几段。
import pLimit from 'p-limit'
import i18n from '../../i18n'
import { ExportCancelledError } from '../../../electron/shared/contracts/exportTypes'
import { getDesktopBridge } from '../../desktop/bridge'
import { hostedAssetUrl } from '../api/assetUploadApi'
import { storyboardLabelSource, timelineClipName } from '../generation/list/storyboardLabels'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { describeMissingMedia, missingMediaReason, saveRemoteMedia, type MissingMediaReason } from '../generationCanvas/runner/resultAssetLocalization'
import { clipSourceNode, isFileClip } from '../timeline/clipSource'
import { fullClipName } from '../timeline/timelineClipFace'
import { resolveTimelinePlaybackUrls } from '../timeline/timelinePlaybackUrl'
import { timelineTimecodePrecise } from '../timeline/timelineTimecode'
import type { TimelineClip, TimelineState } from '../timeline/timelineTypes'
import { useWorkbenchStore } from '../workbenchStore'
import type { OnThisComputer } from './exportTypes'

/** 同时下几条：一条片子常有几十段，全放开会把线路和内存占满。 */
const SAVES_AT_ONCE = 4
/** 长名字留头留尾：几段一起坏时，「为什么、去哪改」不能被名字挤到看不见；结尾常是编号，不能丢。 */
const LONG_NAME = /^(.{10}).{3,}(.{6})$/su

const BRIEF_NAMES = 3

/** 每段素材都确认在本机的时间轴。只有 saveTimelineMedia 给得出；能拿去导出的清单只能从它搭。 */
export type LocalTimeline = TimelineState & OnThisComputer

/** 有素材到不了本机，这次没有开始。message 就是给创作者看的整句话，界面原样显示。 */
export class TimelineMediaError extends Error {
  readonly code = 'clip_unavailable'
  /** `brief` 是同一句话、点名最多 BRIEF_NAMES 段，给放不下长清单的地方。 */
  constructor(message: string, readonly diskFull = false, readonly brief = message) {
    super(message)
    this.name = 'TimelineMediaError'
  }
}

export async function saveTimelineMedia({ projectId, timeline, shownIn = timeline, generationNodes, signal, onProgress }: {
  projectId: string
  timeline: TimelineState
  shownIn?: TimelineState
  generationNodes: readonly GenerationCanvasNode[]
  /** 中止后立刻停；已经在下的那几条在后台下完，下次导出直接用。 */
  signal?: AbortSignal
  onProgress?: (ratio: number) => void
}): Promise<LocalTimeline> {
  const designs = useWorkbenchStore.getState().storyboardDesignsByDocumentId
  // 不看 useSavedLinks 那份影子：文件可能刚被删掉，每条都问主进程。
  const current = resolveTimelinePlaybackUrls(timeline, generationNodes, new Map())
  const clips = current.tracks.flatMap((track) => track.clips)
  const nodeOf = (clip: TimelineClip) => clipSourceNode(clip, generationNodes)
  const labels = storyboardLabelSource(designs)
  const clipNames: Record<string, string> = Object.fromEntries(shownIn.tracks.flatMap((track) => track.clips).map((clip) => {
    const name = fullClipName(timelineClipName(clip, nodeOf(clip), labels, (key, options) => String(i18n.t(key as never, options as never)))).replace(LONG_NAME, '$1…$2')
    return [clip.id, i18n.t(name ? 'runtime.export.media.clip' : 'runtime.export.media.at', { name, time: timelineTimecodePrecise(clip.startFrame, shownIn.fps, true) })]
  }))
  const byUrl = new Map(clips.map((clip) => [clip.url ?? '', clip]))
  const saved = new Map<string, string>()
  const missing = new Map<string, MissingMediaReason>()
  const limit = pLimit(SAVES_AT_ONCE)

  const settle = async ([url, clip]: [string, TimelineClip]): Promise<void> => {
    if (signal?.aborted) return
    if (!url || url.startsWith('nomi-local:')) {
      // 和时间轴标「素材找不到」问的是同一个：说不准的（没权限、磁盘没响应）不在这里拦，读不出来时下一步会点名。
      const gone = url ? await getDesktopBridge()?.assets?.missingFiles?.({ urls: [url] }) : [url]
      if (gone?.length) missing.set(url, 'file-missing')
      return
    }
    try {
      const asset = await saveRemoteMedia({ projectId, url, expectedKind: clip.type, ownerNodeId: nodeOf(clip)?.id ?? null, linkOf: 'existing-reference' })
      saved.set(url, hostedAssetUrl(asset))
    } catch (error) {
      missing.set(url, missingMediaReason(error))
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
    // 一个原因只说一遍：好几段一起丢，先后列在同一句里，不是一段一句地重复。
    const groups = new Map<string, { reason: MissingMediaReason; file: boolean; names: string[]; kind: TimelineClip['type'] | 'mixed'; onCanvas: boolean | 'mixed' }>()
    const named = new Set<string>()
    for (const clip of [...clips].sort((a, b) => a.startFrame - b.startFrame)) {
      const reason = missing.get(clip.url ?? '')
      // 换文件只改点名的一段，剪开后每一段都要能定位。
      const node = nodeOf(clip)
      const file = isFileClip(clip, node)
      const source = file ? `clip:${clip.id}` : clip.url || clip.id
      if (!reason || named.has(source)) continue
      named.add(source)
      const key = file ? `file:${reason}` : reason
      const { type: kind } = clip, onCanvas = Boolean(node), before = groups.get(key)
      groups.set(key, {
        reason, file,
        names: [...before?.names ?? [], clipNames[clip.id]],
        kind: before && before.kind !== kind ? 'mixed' : kind,
        onCanvas: before && before.onCanvas !== onCanvas ? 'mixed' : onCanvas,
      })
    }
    // 放不下全部点名时：每个原因都留一条，点前几段并说一共几段——不同的原因要做的事不一样。
    const say = (limit: number): string => {
      const each = Math.max(1, Math.floor(limit / groups.size))
      return [...groups].map(([, { reason, file, names, kind, onCanvas }]) => {
        const listed = names.slice(0, each).join(i18n.t('runtime.export.media.separator'))
        const who = names.length > each ? i18n.t('runtime.export.media.total', { names: listed, total: names.length }) : listed
        const message = describeMissingMedia(reason, kind, { names: who, onCanvas: file ? false : onCanvas })
        return file && reason === 'file-missing' ? [message, i18n.t('timelineEditor.fileHelp')].join(' ') : message
      }).join('\n')
    }
    throw new TimelineMediaError(say(Infinity), [...missing.values()].includes('no-disk-space'), say(BRIEF_NAMES))
  }

  return {
    ...current,
    clipNames,
    tracks: current.tracks.map((track) => ({
      ...track,
      clips: track.clips.map((clip) => ({ ...clip, url: saved.get(clip.url ?? '') ?? clip.url })),
    })),
  } as LocalTimeline
}
