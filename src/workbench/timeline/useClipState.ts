import { isFileClip } from './clipSource'
import { useTranslation } from 'react-i18next'
import { useGenerationQueueStore } from '../generationCanvas/runner/generationQueueStore'
import { selectCanvasNodeById } from '../generationCanvas/store/canvasNodeGenerationIndex'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useGenerationFeedback } from '../observability/useGenerationFeedback'
import { clipStateKind, isWrong, type ClipStateKind } from './clipState'
import { clipFile, useMissingFiles } from './timelineFiles'
import { useSavedLinks } from './timelinePlaybackUrl'
import type { TimelineClip } from './timelineTypes'
import { useClipSourceNode, useSpokenClipName, useTimelineClipName } from './useTimelineClipName'

export type ClipState = {
  kind: ClipStateKind
  /** 没生成出来、文件不在了：要创作者动手的两种，样子一样。 */
  wrong: boolean
  /** 是哪一镜、怎么了：「镜 06 没生成出来」；正在生成时只有「镜 07」。 */
  title: string
  /** 原因，或者走到哪了：「生成中 46%」。 */
  detail: string
  percent?: number
  /** 现在放得出来的画面；正在生成、没生成出来时上一版还在就是上一版，没有就是空的。 */
  url: string
}

const useQueued = (nodeId: string | undefined): boolean => useGenerationQueueStore((state) => state.entries.some((entry) => entry.state === 'queued' && entry.nodeId === nodeId))

/** 时间轴上这一段怎么了。片段自己、工具条、两个预览窗都问这里，四处说的是同一句话。 */
export function useClipState(clip: TimelineClip | null | undefined): ClipState {
  const { t } = useTranslation()
  const node = useClipSourceNode(clip ?? undefined)
  const name = useSpokenClipName()(useTimelineClipName(clip ?? undefined), true)
  const feedback = useGenerationFeedback(node)
  const missing = useMissingFiles()
  const queued = useQueued(node?.id)
  const file = clipFile(clip, node, useSavedLinks((state) => state.local))
  const kind = clip ? clipStateKind(node, queued, file, missing) : 'ready'
  const url = missing.has(file) ? '' : file
  const say = (title: string, detail = '', percent?: number): ClipState => ({ kind, wrong: isWrong(kind), title, detail, percent, url })
  if (kind === 'generating') {
    // 服务商没报百分比就不编一个数，写那句现成的话。
    const { percent, message = '' } = feedback ?? {}
    return say(name, percent === undefined ? message : t('timelineEditor.clip.generating', { percent: Math.round(percent) }), percent)
  }
  const imported = clip && isFileClip(clip, node)
  if (kind === 'lost') return say(t('timelineEditor.clip.lost', { clip: name }), t(imported ? 'timelineEditor.fileHelp' : 'timelineEditor.clip.lostHelp'))
  if (kind === 'failed' && imported) return say(t('timelineEditor.fileNotReady', { clip: name }), t('timelineEditor.fileHelp'))
  if (kind === 'failed') {
    const reason = feedback?.message ?? ''
    return say(t('timelineEditor.toolbar.failed', { clip: name }), url ? t('timelineEditor.toolbar.keepsPrevious', { reason }) : reason)
  }
  return say(kind === 'absent' ? t('timelineEditor.clip.absent', { clip: name }) : '')
}

/** 整条时间轴里最早要创作者动手的那一段。 */
export function useFirstWrongClip(clips: readonly TimelineClip[]): TimelineClip | undefined {
  const missing = useMissingFiles()
  const saved = useSavedLinks((state) => state.local)
  const entries = useGenerationQueueStore((state) => state.entries)
  const id = useGenerationCanvasStore((state) => {
    let first: TimelineClip | undefined
    for (const clip of clips) {
      if (first && first.startFrame <= clip.startFrame) continue
      const node = selectCanvasNodeById(state, clip.sourceNodeId)
      const queued = entries.some((entry) => entry.state === 'queued' && entry.nodeId === clip.sourceNodeId)
      if (isWrong(clipStateKind(node, queued, clipFile(clip, node, saved), missing))) first = clip
    }
    return first?.id
  })
  return clips.find((clip) => clip.id === id)
}
