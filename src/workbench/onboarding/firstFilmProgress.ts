// 随包片子的下一步该提示什么。能从时间轴看出来的不记；这里只记看不出来的几样：
// 他说过「先不换」、整条看完的是哪一版（记在这台机器上，关掉再开还认）；以及这会儿的：开着的是不是这条片子、存成过视频没有、照片放到哪一步。
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { FIRST_FILM_ENDING } from '../../../electron/shared/firstFilm'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { declareStoreLifetime } from '../project/storeLifetime'
import { timelineRevision } from '../timeline/kernel/timelineKernel'
import type { KernelTimeline } from '../timeline/kernel/timelineSavedForm'
import { resolveActiveTextClipsAtFrame, shownFrameAt, timelineEnd } from '../timeline/timelineMath'
import { useWorkbenchStore } from '../workbenchStore'
import { shippedShots } from './firstFilmPhotos'
import { blankLines, editableWords, endingLine, endingUntouched } from './firstFilmWords'

export type FilmHint = 'type' | 'line' | 'photos' | 'swapped' | 'watch' | 'export'
/** 可以说「先不换」的两步。 */
type Declinable = 'line' | 'photos'
export type FilmMarks = Readonly<{ declined?: readonly Declinable[]; watched?: string }>
/** 刚换完照片的那条时间轴。他再动一下，或者撤销，就不再是「刚换完」。 */
type JustSwapped = Readonly<{ tracks: KernelTimeline['tracks']; textClips: KernelTimeline['textClips']; captionsGone: boolean }>
/** 选照片没成时那条提示说什么。 */
export type PhotoTrouble = 'videos-only' | 'unreadable'

type FirstFilmProgress = {
  marks: Readonly<Record<string, FilmMarks>>
  projectId: string | null
  exported: boolean
  /** 画面上正在改哪条字。 */
  editing: string | null
  swapped: JustSwapped | null
  importing: boolean
  trouble: PhotoTrouble | null
}

const closed = (): Omit<FirstFilmProgress, 'marks'> => ({ projectId: null, exported: false, editing: null, swapped: null, importing: false, trouble: null })
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** 认不出的整条丢掉：最多是多提示一次。 */
function readMarks(saved: unknown): FirstFilmProgress['marks'] {
  const stored = isRecord(saved) && isRecord(saved.marks) ? saved.marks : {}
  return Object.fromEntries(Object.entries(stored).filter(([, mark]) => isRecord(mark)).map(([id, mark]) => {
    const { declined, watched } = mark as Record<string, unknown>
    return [id, {
      ...(Array.isArray(declined) ? { declined: (['line', 'photos'] as const).filter((step) => declined.includes(step)) } : {}),
      ...(typeof watched === 'string' ? { watched } : {}),
    }]
  }))
}

export const useFirstFilmProgress = create<FirstFilmProgress>()(persist((): FirstFilmProgress => ({ marks: {}, ...closed() }), {
  name: 'nomi:first-film:v1',
  version: 1,
  partialize: ({ marks }) => ({ marks }),
  merge: (saved, current) => ({ ...current, marks: readMarks(saved) }),
}))

declareStoreLifetime({
  store: 'useFirstFilmProgress',
  fields: { marks: 'process', projectId: 'project', exported: 'project', editing: 'view', swapped: 'project', importing: 'project', trouble: 'project' },
  releaseProject: () => useFirstFilmProgress.setState(closed()),
})

/** 只记正开着的那条片子。 */
const mark = (change: (mine: FilmMarks) => FilmMarks) => useFirstFilmProgress.setState(({ projectId, marks }) =>
  projectId ? { marks: { ...marks, [projectId]: change(marks[projectId] ?? {}) } } : {})
export const declineStep = (step: Declinable) => mark((mine) => ({ ...mine, declined: [...new Set([...mine.declined ?? [], step])] }))
export const markWatched = (timeline: KernelTimeline) => mark((mine) => ({ ...mine, watched: timelineRevision(timeline) }))
export const markSwapped = ({ tracks, textClips }: KernelTimeline, captionsGone: boolean) => useFirstFilmProgress.setState({ swapped: { tracks, textClips, captionsGone }, trouble: null })

/** 下一步说哪一句。每次都从片子此刻的样子重算，不记他走到第几步，所以倒着走、跳着走、撤销之后都对。 */
function nextFilmHint({ timeline, picturesShipped, marks = {}, editing = null, swapped, exported, playing }: {
  timeline: KernelTimeline
  /** 还有没换过的随包画面。 */
  picturesShipped: boolean
  marks?: FilmMarks
  editing?: string | null
  swapped: JustSwapped | null
  exported: boolean
  playing: boolean
}): FilmHint | null {
  if (playing || exported || timelineEnd(timeline) === 0) return null
  // 光标已经在字里了：等他写的那一格教他直接打，改自己写过的话就不插嘴。
  if (editing) return blankLines(timeline).some((clip) => clip.id === editing) || (editing === FIRST_FILM_ENDING.id && endingUntouched(timeline)) ? 'type' : null
  const watched = marks.watched !== undefined && marks.watched === timelineRevision(timeline)
  if (!watched && swapped?.tracks === timeline.tracks && swapped.textClips === timeline.textClips) return 'swapped'
  if (!marks.declined?.includes('line') && endingUntouched(timeline)) return 'line'
  if (!marks.declined?.includes('photos') && picturesShipped) return 'photos'
  return watched ? 'export' : 'watch'
}

/** 这会儿该说的那一句；开着的不是这条片子就一句都没有。 */
export function useFilmHint(): FilmHint | null {
  const { projectId, marks, editing, swapped, exported } = useFirstFilmProgress()
  const timeline = useWorkbenchStore((state) => projectId ? state.timeline : null)
  const playing = useWorkbenchStore((state) => projectId !== null && state.timelinePlaying)
  const picturesShipped = useGenerationCanvasStore((state) => timeline !== null && shippedShots(timeline, state.nodes).length > 0)
  return projectId && timeline ? nextFilmHint({ timeline, picturesShipped, marks: marks[projectId], editing, swapped, exported, playing }) : null
}

/** 助手说「点画面上的这行字」之前，画面先停到有这行字的那一格；已经看得见就不动。 */
export function showEditableWords(): void {
  const { timeline, timelinePlayheadFrame, setTimelinePlayhead, setTimelinePlaying } = useWorkbenchStore.getState()
  const words = editableWords(timeline)
  const line = words === 'blank' ? blankLines(timeline)[0] : words === 'ending' ? endingLine(timeline) : undefined
  if (!line) return
  setTimelinePlaying(false)
  if (!resolveActiveTextClipsAtFrame(timeline, shownFrameAt(timeline, timelinePlayheadFrame)).includes(line)) setTimelinePlayhead(line.startFrame)
}
