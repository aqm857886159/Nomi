import type { JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { WorkbenchButton } from '../../design'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../design/tooltip'
import { cn } from '../../utils/cn'
import { useWorkbenchStore } from '../workbenchStore'
import { isLookingBack, shownTimeline } from './timelineCommit'
import { frameToPixel } from './kernel/timelineGeometry'
import { TIMELINE_CLIP_LAYERS, TIMELINE_ROW_HEIGHT } from './timelinePanelBounds'
import { timelineTimecodePrecise } from './timelineTimecode'
import type { TimelineTrack } from './timelineTypes'
import { resolveOpenSeams, type TimelineTransitionFeedback } from './timelineVisualFeedback'

/** 接缝按钮高度。 */
const SEAM_HEIGHT = 20
/** 同一位置并存多条失效转场时错开的步长。 */
const SEAM_SHIFT = 24
/** 两侧片段均至少这么宽才画接缝按钮（窄到挤不下时隐藏，右键仍可改）。 */
export const SEAM_MIN_CLIP_WIDTH = 48
/** 两侧片段均够宽时展开成「⋈ 转场」胶囊；缩窄（如看全片）退化为圆点记号。 */
const SEAM_PILL_CLIP_WIDTH = 120

/** 剪映同款对顶双三角：不跟「复制」「剪刀」混淆，一眼认出是两镜衔接处。 */
function SeamBowtieIcon(): JSX.Element {
  return (
    <svg className="size-3.5 shrink-0" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M3 5v14l9-7zM21 5v14l-9-7z" />
    </svg>
  )
}

/**
 * 接缝常驻记号：点一下选中这条接缝并在右侧属性栏挑接法（不自动加叠化、不占撤销步）。
 * 落在画面底沿与波形顶沿交界，与选中片段正中的裁剪把手错开，选中邻片时依然点得到。
 */
function TimelineSeam({ feedback, empty, roomy, showWord, left, top }: {
  feedback: TimelineTransitionFeedback
  /** 空接缝：还没有设置转场（默认直接切）。 */
  empty: boolean
  /** 两侧都够宽放得下接缝记号。 */
  roomy: boolean
  /** 两侧宽裕时露出「转场」字样，窄了只留对顶双三角圆点。 */
  showWord: boolean
  left: number
  top: number
}): JSX.Element {
  const { t } = useTranslation()
  const fps = useWorkbenchStore((state) => shownTimeline(state).fps)
  const splitMode = useWorkbenchStore((state) => state.timelineSplitMode)
  const lookingBack = useWorkbenchStore(isLookingBack)
  const selected = useWorkbenchStore(({ selectedTimelineSeam: seam }) =>
    seam?.fromClipId === feedback.transition.fromClipId && seam?.toClipId === feedback.transition.toClipId,
  )
  const { transition, durationFrames, reason } = feedback
  const length = transition.type === 'cut' || durationFrames === null ? '' : ` ${timelineTimecodePrecise(durationFrames, fps)}`
  const label = empty
    ? t('timelineEditor.transition.pickerTitle')
    : `${t(`timelineEditor.transition.types.${transition.type}`)}${length}${reason ? `\n${t(`timelineEditor.transition.reasons.${reason}`)}` : ''}`
  const reachable = (roomy || reason !== null) && !splitMode && !lookingBack
  const pill = showWord && reason === null

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <WorkbenchButton
          variant="text"
          size="xs"
          aria-label={label}
          aria-pressed={selected}
          tabIndex={reachable ? 0 : -1}
          className={cn(
            'absolute z-[4] h-5 min-w-5 -translate-x-1/2 gap-0.5 rounded-full border-0 text-micro font-medium shadow-nomi-sm',
            pill ? 'px-1.5' : 'w-5 px-0',
            selected
              ? 'bg-nomi-ink text-nomi-paper hover:bg-nomi-ink active:bg-nomi-ink'
              : reason
                ? 'bg-nomi-paper text-nomi-warning ring-[1.5px] ring-nomi-warning hover:bg-nomi-paper'
                : empty
                  ? 'bg-nomi-paper text-nomi-ink-60 ring-1 ring-nomi-ink-20 hover:bg-nomi-paper hover:text-nomi-ink'
                  : 'bg-nomi-paper text-nomi-ink ring-1 ring-nomi-ink-20 hover:bg-nomi-paper',
            !reachable && 'pointer-events-none opacity-0',
          )}
          style={{ left, top }}
          data-timeline-seam={empty ? 'add' : 'transition'}
          data-seam-selected={selected ? 'true' : undefined}
          {...(empty ? {} : {
            'data-timeline-transition': reason ?? 'ready',
            'data-transition-from': transition.fromClipId,
            'data-transition-to': transition.toClipId,
            'data-transition-type': transition.type,
          })}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation()
            if (!reachable) return
            useWorkbenchStore.getState().selectTimelineSeam({
              fromClipId: transition.fromClipId,
              toClipId: transition.toClipId,
            })
          }}
        >
          <SeamBowtieIcon />
          {pill ? <span aria-hidden="true">{t('timelineEditor.transition.pickerTitle')}</span> : null}
        </WorkbenchButton>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  )
}

/** 一条轨上的全部接缝。`still`：没在拖，也没拿着剪刀；正在动的时候不冒空接缝记号。 */
export function TimelineSeams({ track, kind, transitions, still }: {
  track: TimelineTrack
  kind: 'main' | 'overlay' | 'backdrop'
  transitions: readonly TimelineTransitionFeedback[]
  still: boolean
}): JSX.Element {
  const scale = useWorkbenchStore((state) => shownTimeline(state).scale)
  const layers = TIMELINE_CLIP_LAYERS[kind]
  // 主行有画面和波形：接缝按钮落在画面底沿与波形顶沿交界，与正中裁剪把手错开；其余行居中。
  const top = layers.wave > 0
    ? TIMELINE_ROW_HEIGHT[kind] - layers.wave - SEAM_HEIGHT / 2
    : Math.round((TIMELINE_ROW_HEIGHT[kind] - SEAM_HEIGHT) / 2)
  const widthOf = (clipId: string) => {
    const clip = track.clips.find((item) => item.id === clipId)
    return clip ? frameToPixel(clip.endFrame - clip.startFrame, scale) - 1 : 0
  }
  const roomy = new Set(track.clips.filter((clip) => widthOf(clip.id) >= SEAM_MIN_CLIP_WIDTH).map((clip) => clip.id))
  const wide = new Set(track.clips.filter((clip) => widthOf(clip.id) >= SEAM_PILL_CLIP_WIDTH).map((clip) => clip.id))
  const taken = new Set(transitions.map(({ boundaryFrame }) => boundaryFrame))
  const free = still ? resolveOpenSeams(track, { type: 'dissolve' }).filter(({ transition, boundaryFrame }) => (
    !taken.has(boundaryFrame) && roomy.has(transition.fromClipId) && roomy.has(transition.toClipId)
  )) : []
  return (
    <>
      {[...transitions, ...free].map((feedback, index, all) => {
        const { fromClipId, toClipId } = feedback.transition
        // 老项目里同一条缝上可能记了几个转场：往右错开，个个点得到。
        const shift = all.slice(0, index).filter(({ boundaryFrame }) => boundaryFrame === feedback.boundaryFrame).length * SEAM_SHIFT
        return (
          <TimelineSeam
            key={`${fromClipId}:${toClipId}:${shift}`}
            feedback={feedback}
            empty={index >= transitions.length}
            roomy={roomy.has(fromClipId) && roomy.has(toClipId)}
            showWord={wide.has(fromClipId) && wide.has(toClipId)}
            left={frameToPixel(feedback.boundaryFrame, scale) + shift}
            top={top}
          />
        )
      })}
    </>
  )
}
