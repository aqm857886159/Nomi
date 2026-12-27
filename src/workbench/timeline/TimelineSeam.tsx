import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconCut, IconLayersSubtract, IconPlus, IconSun } from '@tabler/icons-react'
import { WorkbenchIconButton } from '../../design'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../design/tooltip'
import { cn } from '../../utils/cn'
import { useWorkbenchStore } from '../workbenchStore'
import { refusedWhileLookingBack, shownTimeline } from './timelineCommit'
import { frameToPixel } from './kernel/timelineGeometry'
import { CLIP_HANDLES_MIN_WIDTH } from './timelineClipFace'
import { TIMELINE_CLIP_LAYERS, TIMELINE_ROW_HEIGHT } from './timelinePanelBounds'
import { timelineTimecodePrecise } from './timelineTimecode'
import { TimelineTransitionPicker } from './TimelineTransitionPicker'
import type { TimelineTrack } from './timelineTypes'
import { resolveOpenSeams, type TimelineTransitionFeedback } from './timelineVisualFeedback'

/** 接缝正中能点的那一块，24 见方。上下两截、左右两侧都归裁剪把手；旁边有一段选中时，正中也归把手。 */
const SEAM_HIT = 24

const ICON = { cut: IconCut, dissolve: IconLayersSubtract, fade: IconSun }

/**
 * 接缝上的那颗方块：没有转场是「+」，点一下加叠化；有转场就点开改。平时看不见，指针靠近正中才出来，
 * 多长看片段开头那道斜线。转场没起作用时一直亮着，停上去说为什么。
 */
function TimelineSeam({ feedback, empty, roomy, left, top }: {
  feedback: TimelineTransitionFeedback
  /** 这条缝上还没有转场；`feedback` 说的是点下去会加的那个。 */
  empty: boolean
  /** 两边都放得下把手。放不下就不出方块，留给点选；右键和属性栏照样打得开选择器。 */
  roomy: boolean
  left: number
  top: number
}): JSX.Element {
  const { t } = useTranslation()
  const fps = useWorkbenchStore((state) => shownTimeline(state).fps)
  const splitMode = useWorkbenchStore((state) => state.timelineSplitMode)
  const setTimelineTransition = useWorkbenchStore((state) => state.setTimelineTransition)
  const [open, setOpen] = React.useState(false)
  // 选择器 Portal 到 body，所以要把这颗按钮的位置交给它当锚点。
  const anchorRef = React.useRef<HTMLButtonElement>(null)
  const { transition, durationFrames, reason } = feedback
  const Icon = empty ? IconPlus : ICON[transition.type]
  const length = transition.type === 'cut' || durationFrames === null ? '' : ` ${timelineTimecodePrecise(durationFrames, fps)}`
  const label = empty
    ? t('timelineEditor.transition.addDefault')
    : `${t(`timelineEditor.transition.types.${transition.type}`)}${length}${reason ? `\n${t(`timelineEditor.transition.reasons.${reason}`)}` : ''}`
  const reachable = (roomy || reason !== null) && !splitMode
  // 选中的一段两头亮着把手，抓手印正好在正中：这时整条把手都归裁剪。转场在属性栏里改，键盘也走得到这颗。
  const trimming = useWorkbenchStore(({ selectedTimelineClipIds: ids }) => ids.includes(transition.fromClipId) || ids.includes(transition.toClipId))
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <WorkbenchIconButton
            ref={anchorRef}
            iconTier="corner"
            className={cn(
              'absolute z-[4] size-6 -translate-x-1/2 text-nomi-media-ink transition-opacity hover:bg-transparent hover:text-nomi-media-ink',
              open || reason ? 'opacity-100' : 'opacity-0 hover:opacity-100 focus-visible:opacity-100',
              (!reachable || (trimming && !reason && !open)) && 'pointer-events-none',
            )}
            style={{ left, top }}
            label={label}
            title=""
            tabIndex={reachable ? undefined : -1}
            aria-haspopup={empty ? undefined : 'dialog'}
            aria-expanded={empty ? undefined : open}
            data-timeline-seam={empty ? 'add' : 'transition'}
            {...(empty ? {} : {
              'data-timeline-transition': reason ?? 'ready',
              'data-transition-from': transition.fromClipId,
              'data-transition-to': transition.toClipId,
              'data-transition-type': transition.type,
            })}
            onClick={(event) => {
              event.stopPropagation()
              if (empty) setTimelineTransition({ ...transition, durationFrames: durationFrames ?? undefined })
              else if (!refusedWhileLookingBack(useWorkbenchStore.getState())) setOpen((value) => !value)
            }}
            icon={(
              <span className={cn(
                'grid size-5 place-items-center rounded-nomi-sm bg-nomi-overlay-chip-strong ring-[1.5px] [&>svg]:size-[13px] [&>svg]:stroke-[1.8]',
                reason ? 'text-nomi-warning ring-nomi-warning' : 'ring-nomi-media-ink/85',
              )}>
                <Icon />
              </span>
            )}
          />
        </TooltipTrigger>
        <TooltipContent side="bottom">{label}</TooltipContent>
      </Tooltip>
      {open ? <TimelineTransitionPicker feedback={feedback} fps={fps} anchorRef={anchorRef} onClose={() => setOpen(false)} /> : null}
    </>
  )
}

/** 一条轨上的全部接缝。`still`：没在拖，也没拿着剪刀；正在动的时候不冒「+」。 */
export function TimelineSeams({ track, kind, transitions, still }: {
  track: TimelineTrack
  kind: 'image' | 'video'
  transitions: readonly TimelineTransitionFeedback[]
  still: boolean
}): JSX.Element {
  const scale = useWorkbenchStore((state) => shownTimeline(state).scale)
  const layers = TIMELINE_CLIP_LAYERS[kind]
  const top = layers.head + (TIMELINE_ROW_HEIGHT[kind] - layers.head - layers.wave - SEAM_HIT) / 2
  const roomy = new Set(track.clips.filter((clip) => frameToPixel(clip.endFrame - clip.startFrame, scale) - 1 >= CLIP_HANDLES_MIN_WIDTH).map((clip) => clip.id))
  const taken = new Set(transitions.map(({ boundaryFrame }) => boundaryFrame))
  const free = still ? resolveOpenSeams(track, { type: 'dissolve' }).filter(({ transition, boundaryFrame }) => (
    !taken.has(boundaryFrame) && roomy.has(transition.fromClipId) && roomy.has(transition.toClipId)
  )) : []
  return (
    <>
      {[...transitions, ...free].map((feedback, index, all) => {
        const { fromClipId, toClipId } = feedback.transition
        // 老项目里同一条缝上可能记了几个转场：往右错开，个个点得到。
        const shift = all.slice(0, index).filter(({ boundaryFrame }) => boundaryFrame === feedback.boundaryFrame).length * SEAM_HIT
        return (
          // key 只认接缝身份（哪两段之间、第几个），**不能**带上转场类型：选择器的开合状态在这颗按钮上，
          // 换个类型就换 key 会让选择器当场消失，想接着改时长得再点开一次。
          <TimelineSeam
            key={`${fromClipId}:${toClipId}:${shift}`}
            feedback={feedback}
            empty={index >= transitions.length}
            roomy={roomy.has(fromClipId) && roomy.has(toClipId)}
            left={frameToPixel(feedback.boundaryFrame, scale) + shift}
            top={top}
          />
        )
      })}
    </>
  )
}
