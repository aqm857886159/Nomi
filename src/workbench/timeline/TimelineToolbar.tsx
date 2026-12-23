import React, { type JSX } from 'react'
import { useStore } from 'zustand'
import { useTranslation } from 'react-i18next'
import {
  IconAlertTriangle,
  IconArrowBackUp,
  IconArrowForwardUp,
  IconChevronDown,
  IconDots,
  IconMagnet,
  IconMinus,
  IconPlus,
  IconRefresh,
  IconScissors,
  IconTrash,
  IconViewportWide,
} from '@tabler/icons-react'
import { cn } from '../../utils/cn'
import { DesignSlider, WORKBENCH_MENU_TRIGGER_OPEN_CLASS, WorkbenchButton, WorkbenchIconButton, WorkbenchMenu } from '../../design'
import { ICON_TIERS } from '../../design/iconTiers'
import { platformModifier } from '../../design/platformShortcut'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../design/tooltip'
import { getGenerationNodeExecutionKind } from '../generationCanvas/model/generationNodeKinds'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useGenerationFeedback } from '../observability/useGenerationFeedback'
import { useWorkbenchStore } from '../workbenchStore'
import { countArrangeableShots } from './arrangeableShots'
import { clipSourceNode } from './clipSource'
import { minTimelineScale, TIMELINE_MAX_SCALE } from './kernel/timelineGeometry'
import { editTimeline } from './kernel/timelineKernel'
import { useTimelineGestureActive } from './timelineGesture'
import { computeTimelineDuration } from './timelineMath'
import type { TimelineShortcutAction } from './timelineShortcuts'
import type { TimelineClip } from './timelineTypes'
import { useSpokenClipName, useTimelineClipName } from './useTimelineClipName'

/** 28 见方一颗，灰掉的颜色写死成 ink-30：整块再乘一次透明度就看不清是什么了。 */
const TOOL = 'text-nomi-ink-80 hover:bg-nomi-ink-05 disabled:pointer-events-none disabled:text-nomi-ink-30 disabled:opacity-100'

/** 停上去那句话。灰掉的按钮自己收不到指针，挂在外面这一层，才说得出为什么点不了。 */
function Hint({ text, children }: { text: string; children: JSX.Element }): JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild><span className="inline-flex flex-none">{children}</span></TooltipTrigger>
      <TooltipContent side="bottom">{text}</TooltipContent>
    </Tooltip>
  )
}

function Tool({ item, label, shortcut, reason, pressed, icon, small, onClick }: {
  /** 走查和对照表认的名字。 */
  item: string
  label: string
  shortcut?: string
  /** 给了就点不了，停上去说这一句。 */
  reason?: string
  pressed?: boolean
  icon: JSX.Element
  small?: boolean
  onClick: () => void
}): JSX.Element {
  const { t } = useTranslation()
  return (
    <Hint text={reason ?? (shortcut ? t('timelineEditor.toolbar.withKey', { label, key: shortcut }) : label)}>
      <WorkbenchIconButton
        size="sm"
        iconTier={small ? 'corner' : 'tool'}
        className={cn(TOOL, small && 'size-6 text-nomi-ink-60', pressed && 'bg-nomi-ink-10 text-nomi-ink hover:bg-nomi-ink-10')}
        label={label}
        title=""
        aria-pressed={pressed}
        disabled={reason !== undefined}
        data-toolbar-item={item}
        icon={icon}
        onClick={onClick}
      />
    </Hint>
  )
}

const Divider = () => <span className="mx-2 h-4 w-px flex-none bg-nomi-line" aria-hidden="true" />

/** 选中的那一镜能重新生成；没生成出来的，就在这里说原因，旁边是「重新生成」。导入的素材两样都没有。 */
function ShotSlot({ clip, selected, onRegenerate }: { clip: TimelineClip; selected: boolean; onRegenerate: (clipId: string) => void }): JSX.Element | null {
  const { t } = useTranslation()
  const node = useGenerationCanvasStore((state) => clipSourceNode(clip, state.nodes))
  const name = useSpokenClipName()(useTimelineClipName(clip), true)
  const feedback = useGenerationFeedback(node)
  const failed = feedback?.phase === 'failed'
  if (!node || !getGenerationNodeExecutionKind(node.kind) || !(failed || selected)) return null
  const regenerate = (
    <WorkbenchButton
      size={failed ? 'xs' : 'sm'}
      iconTier="corner"
      className={cn('flex-none gap-1 rounded-full text-caption text-nomi-ink-80', failed ? 'px-2.5' : 'border-0 bg-transparent px-2 disabled:text-nomi-ink-30 disabled:opacity-100')}
      disabled={feedback?.active}
      data-toolbar-item="regenerate"
      onClick={() => onRegenerate(clip.id)}
    >
      <IconRefresh aria-hidden="true" />
      <span className="max-w-48 truncate">{t('timelineEditor.toolbar.regenerate', { clip: name })}</span>
    </WorkbenchButton>
  )
  if (!failed) return <><Divider />{regenerate}</>
  const reason = clip.url ? t('timelineEditor.toolbar.keepsPrevious', { reason: feedback.message }) : feedback.message
  return (
    <>
      <Divider />
      <div role="status" className="flex min-w-24 items-center gap-2 whitespace-nowrap text-caption" data-toolbar-item="failed">
        <IconAlertTriangle {...ICON_TIERS.tool} className="flex-none text-nomi-danger-ink" aria-hidden="true" />
        <span className="max-w-48 flex-none truncate font-semibold text-nomi-ink">{t('timelineEditor.toolbar.failed', { clip: name })}</span>
        <span className="min-w-0 truncate text-nomi-ink-60" title={reason}>{reason}</span>
        {regenerate}
      </div>
    </>
  )
}

export type TimelineToolbarProps = {
  /** 键盘和按钮走同一个执行口；`clipId` 是要动的那一段，不给就是选中的那段。 */
  run: (action: TimelineShortcutAction, clipId?: string) => void
  /** 轨道区看得见多宽（像素），滑杆最左边是哪一档由它和片长定。 */
  viewportWidth: number
  onRegenerate: (clipId: string) => void
  onArrange: () => void
  onOpenShortcuts: () => void
  /** 只有真能收起的那一页才给。 */
  onCollapse?: () => void
}

/**
 * 时间轴工具条：占一行真实的位置，不盖在轨道上。
 * 面板窄了只有中间那一段横着滚；「更多」和「收起」钉在右边——收起钮滚出屏幕，用户就以为收不回去了。
 */
export function TimelineToolbar({ run, viewportWidth, onRegenerate, onArrange, onOpenShortcuts, onCollapse }: TimelineToolbarProps): JSX.Element {
  const { t } = useTranslation()
  const named = useSpokenClipName()
  const timeline = useWorkbenchStore((state) => state.timeline)
  const selectedIds = useWorkbenchStore((state) => state.selectedTimelineClipIds)
  const captionSelected = useWorkbenchStore((state) => Boolean(state.selectedTextClipId))
  const snapEnabled = useWorkbenchStore((state) => state.timelineSnapEnabled)
  const setTimelineZoom = useWorkbenchStore((state) => state.setTimelineZoom)
  const undoTimeline = useWorkbenchStore((state) => state.undoTimeline)
  const redoTimeline = useWorkbenchStore((state) => state.redoTimeline)
  const history = useWorkbenchStore((state) => state.timelineHistory.temporal)
  const canUndo = useStore(history, (state) => state.pastStates.length > 0)
  const canRedo = useStore(history, (state) => state.futureStates.length > 0)
  const gestureActive = useTimelineGestureActive()
  const { tracks, textClips } = timeline
  const clips = React.useMemo(() => {
    const order = { video: 0, image: 1, audio: 2 }
    return tracks.flatMap((track) => track.clips).sort((left, right) => order[left.type] - order[right.type] || left.startFrame - right.startFrame)
  }, [tracks])
  const primary = clips.find((clip) => clip.id === selectedIds[selectedIds.length - 1])

  // 分割哪一段：播放头压着的。压着好几段就先认选中的，再按画面、图片、声音的次序。
  const splitId = useWorkbenchStore((state) => {
    const under = clips.filter((clip) => clip.startFrame <= state.timelinePlayheadFrame && state.timelinePlayheadFrame < clip.endFrame)
    const target = under.find((clip) => clip.id === primary?.id) ?? under.find((clip) => selectedIds.includes(clip.id)) ?? under[0]
    // 正好停在头一帧切不开；播放中一帧一帧掠过接缝时不跟着闪。
    return target && (target.startFrame < state.timelinePlayheadFrame || state.timelinePlaying) ? target.id : ''
  })
  const splitClip = clips.find((clip) => clip.id === splitId)
  const splitName = useTimelineClipName(splitClip)

  // 删掉这几段会一起带走几条字幕：拿真删的那套规则先算一遍。
  const primaryName = useTimelineClipName(primary)
  const captionsTaken = React.useMemo(() => {
    if (gestureActive || selectedIds.length === 0) return 0
    const { timeline: after } = editTimeline(useWorkbenchStore.getState().timeline, [{ kind: 'remove', clipIds: selectedIds, ripple: false }])
    return textClips.length - after.textClips.length
    // tracks 变了片段的位置就变了，要重算。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gestureActive, selectedIds, textClips, tracks])
  const removed = selectedIds.length > 1 ? t('timelineEditor.toolbar.clips', { count: selectedIds.length }) : named(primaryName)
  const removeLabel = captionSelected
    ? t('timelineEditor.toolbar.removeCaption')
    : !primary
      ? t('timelineEditor.context.delete')
      : captionsTaken > 0
        ? t('timelineEditor.toolbar.removeWithCaptions', { clip: removed, count: captionsTaken })
        : t('timelineEditor.toolbar.remove', { clip: removed })

  // 没选中时，最早没生成出来的那一镜自己站出来说话。
  const failedId = useGenerationCanvasStore((state) => {
    const failed = new Set(state.nodes.filter((node) => node.status === 'error').map((node) => node.id))
    if (failed.size === 0) return ''
    return clips.filter((clip) => failed.has(clip.sourceNodeId)).reduce<TimelineClip | undefined>((first, clip) => (first && first.startFrame <= clip.startFrame ? first : clip), undefined)?.id ?? ''
  })
  const slotClip = primary ?? clips.find((clip) => clip.id === failedId)

  const duration = computeTimelineDuration(timeline)
  const lowest = Math.log2(minTimelineScale(duration, viewportWidth, timeline.fps))
  const mac = platformModifier(navigator.platform) === '⌘'

  return (
    <div className="workbench-timeline__controls-row flex h-10 min-w-0 items-center gap-0.5 border-b border-nomi-line-soft px-2 [container-type:inline-size]">
      <div
        className="workbench-timeline__controls flex h-full min-w-0 flex-1 items-center gap-0.5 overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        role="toolbar"
        aria-label={t('timelineEditor.toolbarLabel')}
        data-timeline-toolbar-row="true"
      >
        <Tool item="undo" label={t('timelineEditor.undo')} shortcut={mac ? '⌘Z' : 'Ctrl+Z'} reason={canUndo ? undefined : t('timelineEditor.toolbar.undoNone')} icon={<IconArrowBackUp />} onClick={() => undoTimeline()} />
        <Tool item="redo" label={t('timelineEditor.redo')} shortcut={mac ? '⇧⌘Z' : 'Ctrl+Shift+Z'} reason={canRedo ? undefined : t('timelineEditor.toolbar.redoNone')} icon={<IconArrowForwardUp />} onClick={() => redoTimeline()} />
        <Divider />
        <Tool
          item="split"
          label={splitClip ? t('timelineEditor.toolbar.split', { clip: named(splitName) }) : t('timelineEditor.context.split')}
          // 键盘上的 S 只切选中的那段，别的段不写这个键。
          shortcut={splitClip && splitClip.id === primary?.id ? 'S' : undefined}
          reason={splitClip ? undefined : t('timelineEditor.toolbar.splitNone')}
          icon={<IconScissors />}
          onClick={() => run({ type: 'split-primary' }, splitId)}
        />
        <Tool
          item="delete"
          label={removeLabel}
          shortcut="⌫"
          reason={captionSelected || primary ? undefined : t('timelineEditor.toolbar.selectFirst')}
          icon={<IconTrash />}
          onClick={() => run({ type: captionSelected ? 'remove-text-selection' : 'remove-selection' })}
        />
        {slotClip ? <ShotSlot key={slotClip.id} clip={slotClip} selected={slotClip === primary} onRegenerate={onRegenerate} /> : null}
        <span className="min-w-2 flex-1" aria-hidden="true" />
        <Tool item="snap" label={t('timelineEditor.snapToggle')} shortcut="N" pressed={snapEnabled} icon={<IconMagnet />} onClick={() => run({ type: 'toggle-snap' })} />
        <Divider />
        <div role="group" aria-label={t('timelineEditor.toolbar.zoom')} className={cn('flex flex-none items-center gap-0.5', duration === 0 && 'opacity-[0.45]')} inert={duration === 0}>
          <Tool small item="zoom-out" label={t('timelineEditor.zoomOut')} shortcut="−" icon={<IconMinus />} onClick={() => run({ type: 'zoom', direction: 'out' })} />
          <DesignSlider
            className="w-24 [@container_(max-width:680px)]:hidden"
            aria-label={t('timelineEditor.toolbar.zoom')}
            // 按倍数走：每挪一截都放大同样的倍数，短片长片手感一样。
            min={lowest}
            max={Math.log2(TIMELINE_MAX_SCALE)}
            step={0.05}
            value={Math.log2(timeline.scale)}
            onChange={(value) => setTimelineZoom(2 ** value)}
          />
          <Tool small item="zoom-in" label={t('timelineEditor.zoomIn')} shortcut="＋" icon={<IconPlus />} onClick={() => run({ type: 'zoom', direction: 'in' })} />
          <Tool item="fit" label={t('timelineEditor.toolbar.fit')} shortcut="0" icon={<IconViewportWide />} onClick={() => run({ type: 'zoom', direction: 'fit' })} />
        </div>
      </div>
      <div className="workbench-timeline__controls-tail flex flex-none items-center gap-0.5" data-timeline-toolbar-tail="true">
        <Hint text={t('timelineEditor.toolbar.more')}>
          <WorkbenchMenu
            align="end"
            ariaLabel={t('timelineEditor.toolbar.more')}
            trigger={<WorkbenchIconButton size="sm" className={cn(TOOL, WORKBENCH_MENU_TRIGGER_OPEN_CLASS)} label={t('timelineEditor.toolbar.more')} title="" data-toolbar-item="more" icon={<IconDots />} />}
            items={() => {
              const { count, blocked } = countArrangeableShots(useGenerationCanvasStore.getState(), useWorkbenchStore.getState())
              return [
                { id: 'duplicate', label: t('timelineEditor.context.duplicate'), shortcut: mac ? '⌘D' : 'Ctrl+D', disabled: !primary, disabledReason: t('timelineEditor.toolbar.selectFirst'), onSelect: () => run({ type: 'duplicate-primary' }) },
                { id: 'arrange', label: count > 0 ? t('timelineEditor.toolbar.arrange', { count }) : t('timelineEditor.toolbar.arrangeShots'), disabled: count === 0, disabledReason: blocked && t(blocked), onSelect: onArrange },
                { id: 'shortcuts', label: t('timelineEditor.shortcuts.title'), shortcut: '?', onSelect: onOpenShortcuts },
              ]
            }}
          />
        </Hint>
        {onCollapse ? (
          <Hint text={t('timelineEditor.collapsePanel')}>
            <WorkbenchButton size="sm" variant="text" iconTier="tool" className="h-7 gap-1 rounded-nomi-sm px-1.5 text-micro hover:bg-nomi-ink-05" aria-label={t('timelineEditor.collapsePanel')} data-timeline-collapse="true" onClick={onCollapse}>
              <IconChevronDown aria-hidden="true" />
              {t('timelineEditor.collapse')}
            </WorkbenchButton>
          </Hint>
        ) : null}
      </div>
    </div>
  )
}
