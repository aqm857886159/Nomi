import React, { type JSX } from 'react'
import { useStore } from 'zustand'
import { useTranslation } from 'react-i18next'
import {
  IconAlertTriangle,
  IconArrowBackUp,
  IconArrowForwardUp,
  IconBoxAlignLeft,
  IconBoxAlignRight,
  IconChevronDown,
  IconDots,
  IconMagnet,
  IconMinus,
  IconPlus,
  IconRefresh,
  IconScissors,
  IconTrash,
  IconVersions,
  IconViewportWide,
} from '@tabler/icons-react'
import { cn } from '../../utils/cn'
import { DesignSlider, WORKBENCH_MENU_TRIGGER_OPEN_CLASS, WorkbenchButton, WorkbenchIconButton, WorkbenchMenu } from '../../design'
import { ICON_TIERS } from '../../design/iconTiers'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../design/tooltip'
import { getGenerationNodeExecutionKind } from '../generationCanvas/model/generationNodeKinds'
import { guardConfirmButtonKey } from '../generationCanvas/spend/confirmEnter'
import { useWorkbenchStore } from '../workbenchStore'
import { isLookingBack, shownTimeline } from './timelineCommit'
import { arrangeMenuItem } from './arrangeableShots'
import { minTimelineScale, primaryClipIdOf, TIMELINE_MAX_SCALE } from './kernel/timelineGeometry'
import { computeTimelineDuration } from './timelineMath'
import { useTimelineGestureActive } from './timelineGesture'
import { timelineKeyLabel, type TimelineShortcutAction } from './timelineShortcuts'
import type { TimelineClip } from './timelineTypes'
import { useClipState, useFirstWrongClip } from './useClipState'
import { useClipSourceNode, useSpokenClipName, useTimelineClipName } from './useTimelineClipName'
import { showingVersions } from './versions/timelineVersionViewSlice'
import { TimelineVersionBar } from './versions/timelineVersionBar'
import { toggleTimelineVersions } from './versions/timelineVersionCard'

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

/** 分组靠次序、距离和这道细线。比 nomi-line 深两档：那一档在白底上只有 1.31:1，看不出来。 */
const Divider = () => <span className="mx-2 h-4 w-px flex-none bg-nomi-ink-30 [@container_(max-width:788px)]:mx-0.5" aria-hidden="true" />

/** 没生成出来、文件不在了的那一镜，在这里说原因，旁边是「重新生成」；好好的镜头这里什么都不出，再出一版在右边那张卡里。导入的素材没有「重新生成」。 */
function ShotSlot({ clip, onRegenerate }: { clip: TimelineClip; onRegenerate: (clipId: string) => void }): JSX.Element | null {
  const { t } = useTranslation()
  const node = useClipSourceNode(clip)
  const name = useSpokenClipName()(useTimelineClipName(clip), true)
  const state = useClipState(clip)
  if (!state.wrong) return null
  return (
    <>
      <Divider />
      {/* 窄了先让灰色那句原因（1fr 只分剩下的），让完了再省略名字；怎么了和「重新生成」一直占着自己的位置，谁也不压谁。 */}
      <div role="status" className="grid auto-cols-max grid-flow-col grid-cols-[max-content_auto_minmax(0,1fr)] items-center gap-2 whitespace-nowrap text-caption [@container_(max-width:788px)]:gap-1" data-toolbar-item={state.kind}>
        <IconAlertTriangle {...ICON_TIERS.tool} className="text-nomi-danger-ink" aria-hidden="true" />
        <span className="grid auto-cols-max grid-flow-col grid-cols-[minmax(0,max-content)] font-semibold text-nomi-ink" title={[state.title, state.detail].filter(Boolean).join(' · ')}>
          <span className="max-w-48 truncate">{name}</span>
          {/* 中英文都是名字在前、怎么了在后，中间那个空格要留着。 */}
          <span className="whitespace-pre">{state.title.replace(name, '')}</span>
        </span>
        <span className="truncate text-nomi-ink-60 [@container_(max-width:700px)]:max-w-0" title={state.detail}>{state.detail}</span>
        {node && getGenerationNodeExecutionKind(node.kind) ? (
          <WorkbenchButton
            size="xs"
            iconTier="corner"
            className="gap-1 rounded-full px-2.5 text-caption text-nomi-ink-80 [@container_(max-width:788px)]:px-1.5"
            aria-label={t('timelineEditor.toolbar.regenerate', { clip: name })}
            data-toolbar-item="regenerate"
            onKeyDown={guardConfirmButtonKey}
            onClick={() => onRegenerate(clip.id)}
          >
            <IconRefresh className="flex-none" aria-hidden="true" />
            {/* 左边刚说过是哪一镜，钮上就不再写一遍。 */}
            {t('generationCommon.composer.regenerate')}
          </WorkbenchButton>
        ) : null}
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
  /** 生成页的素材栏不列音频，才需要从这里转去剪辑页。 */
  onAddMusic?: () => void
  onOpenShortcuts: () => void
  /** 只有真能收起的那一页才给。 */
  onCollapse?: () => void
}

/** 图标加字的那颗：窄了只留图标。 */
function NamedTool({ hint, label, pressed, icon, onClick, ...props }: { hint?: string; label: string; pressed?: boolean; icon: JSX.Element; onClick: () => void; 'data-toolbar-item'?: string; 'data-timeline-collapse'?: string }): JSX.Element {
  return (
    <Hint text={hint ?? label}>
      <WorkbenchButton size="sm" variant="text" iconTier="tool" className={cn('h-7 gap-1 rounded-nomi-sm px-1.5 text-micro hover:bg-nomi-ink-05 [@container_(max-width:788px)]:w-7 [@container_(max-width:788px)]:px-0', pressed && 'bg-nomi-ink-10 text-nomi-ink hover:bg-nomi-ink-10')} aria-label={hint ?? label} aria-pressed={pressed} onClick={onClick} {...props}>
        {icon}
        <span className="[@container_(max-width:788px)]:hidden">{label}</span>
      </WorkbenchButton>
    </Hint>
  )
}

/** 看多大一段。改片子和看留过的一版时都在，看的是眼前那一份。 */
function ZoomTools({ run, viewportWidth }: Pick<TimelineToolbarProps, 'run' | 'viewportWidth'>): JSX.Element {
  const { t } = useTranslation()
  const shown = useWorkbenchStore(shownTimeline)
  const setTimelineZoom = useWorkbenchStore((state) => state.setTimelineZoom)
  const duration = computeTimelineDuration(shown)
  const lowest = Math.log2(minTimelineScale(duration, viewportWidth, shown.fps))
  return (
    <div role="group" aria-label={t('timelineEditor.toolbar.zoom')} className={cn('flex flex-none items-center gap-0.5', duration === 0 && 'opacity-[0.45]')} inert={duration === 0}>
      <Tool small item="zoom-out" label={t('timelineEditor.zoomOut')} shortcut="−" icon={<IconMinus />} onClick={() => run({ type: 'zoom', direction: 'out' })} />
      <DesignSlider
        // 面板窄到 680 才收；中间有一镜没成要说时多占约 200，窄到 880 就先收它。这一行左右留了白（共 12），量到的各少 12。
        className="w-24 [@container_(max-width:668px)]:hidden [@container_(max-width:868px)]:group-has-[[role=status]]/tools:hidden"
        aria-label={t('timelineEditor.toolbar.zoom')}
        // 按倍数走：每挪一截都放大同样的倍数，短片长片手感一样。
        min={lowest}
        max={Math.log2(TIMELINE_MAX_SCALE)}
        step={0.05}
        value={Math.log2(shown.scale)}
        onChange={(value) => setTimelineZoom(2 ** value)}
      />
      <Tool small item="zoom-in" label={t('timelineEditor.zoomIn')} shortcut="＋" icon={<IconPlus />} onClick={() => run({ type: 'zoom', direction: 'in' })} />
      <Tool item="fit" label={t('timelineEditor.toolbar.fit')} shortcut={timelineKeyLabel('fit')} icon={<IconViewportWide />} onClick={() => run({ type: 'zoom', direction: 'fit' })} />
    </div>
  )
}

const ROW = 'workbench-timeline__controls-row flex h-10 min-w-0 items-center gap-0.5 border-b border-nomi-line-soft pl-1 pr-2 [container-type:inline-size]'

/**
 * 时间轴工具条：占一行真实的位置，不盖在轨道上。在看留过的一版时改片子的都收起来，换成一句话。
 * 面板窄了只有中间那一段横着滚；「更多」和「收起」钉在右边——收起钮滚出屏幕，用户就以为收不回去了。
 * 指针在标尺上每动一下面板都要画那条预告线，工具条不陪着重画。
 */
export const TimelineToolbar = React.memo(function TimelineToolbar(props: TimelineToolbarProps): JSX.Element {
  // 收得起来的那一条在生成页，画面不在眼前，不从那里进历史版本。
  const lookingBack = useWorkbenchStore(isLookingBack) && !props.onCollapse
  return lookingBack
    ? <div className={ROW}><TimelineVersionBar><ZoomTools run={props.run} viewportWidth={props.viewportWidth} /></TimelineVersionBar></div>
    : <EditingTools {...props} />
})

function EditingTools({ run, viewportWidth, onRegenerate, onArrange, onAddMusic, onOpenShortcuts, onCollapse }: TimelineToolbarProps): JSX.Element {
  const { t } = useTranslation()
  const named = useSpokenClipName()
  const timeline = useWorkbenchStore(shownTimeline)
  const selectedIds = useWorkbenchStore((state) => state.selectedTimelineClipIds)
  const snapEnabled = useWorkbenchStore((state) => state.timelineSnapEnabled)
  const versionsShown = useWorkbenchStore(showingVersions)
  const undoTimeline = useWorkbenchStore((state) => state.undoTimeline)
  const redoTimeline = useWorkbenchStore((state) => state.redoTimeline)
  const history = useWorkbenchStore((state) => state.timelineHistory.temporal)
  const canUndo = useStore(history, (state) => state.pastStates.length > 0)
  const canRedo = useStore(history, (state) => state.futureStates.length > 0)
  const { tracks } = timeline
  const clips = React.useMemo(() => {
    const order = { video: 0, image: 1, audio: 2 }
    return tracks.flatMap((track) => track.clips).sort((left, right) => order[left.type] - order[right.type] || left.startFrame - right.startFrame)
  }, [tracks])
  const primaryId = primaryClipIdOf(selectedIds, tracks)
  const primary = clips.find((clip) => clip.id === primaryId)
  const hasSelection = selectedIds.length > 0

  // 分割哪一段：播放头压着的。压着好几段就先认选中的，再按画面、图片、声音的次序。
  // 手还按着时不重算，松手再算：拖播放头会一路吸到每镜的头一帧，那里切不开，剪刀就跟着一灰一黑地闪。
  const dragging = useTimelineGestureActive()
  const found = useWorkbenchStore((state) => {
    if (dragging) return null
    const under = clips.filter((clip) => clip.startFrame <= state.timelinePlayheadFrame && state.timelinePlayheadFrame < clip.endFrame)
    const target = under.find((clip) => clip.id === primary?.id) ?? under.find((clip) => selectedIds.includes(clip.id)) ?? under[0]
    // 正好停在头一帧切不开；播放中一帧一帧掠过接缝时不跟着闪。
    return target && (target.startFrame < state.timelinePlayheadFrame || state.timelinePlaying) ? target.id : ''
  })
  const [splitId, setSplitId] = React.useState('')
  if (found !== null && found !== splitId) setSplitId(found)
  const splitClip = clips.find((clip) => clip.id === splitId)
  const splitName = useTimelineClipName(splitClip)

  const primaryName = useTimelineClipName(primary)
  const removeLabel = !hasSelection
    ? t('timelineEditor.context.delete')
    : selectedIds.length === 1 && !primary
      ? t('timelineEditor.toolbar.removeCaption')
      : t('timelineEditor.toolbar.remove', { clip: selectedIds.length > 1 ? t('timelineEditor.toolbar.clips', { count: selectedIds.length }) : named(primaryName) })

  // 没选中时，最早没生成出来、或者文件不在了的那一段自己站出来说话。
  const firstWrong = useFirstWrongClip(clips)
  const slotClip = primary ?? firstWrong

  return (
    <div className={ROW}>
      <div
        className="workbench-timeline__controls group/tools flex h-full min-w-0 flex-1 items-center gap-0.5 overflow-x-auto overflow-y-hidden px-1 [@container_(max-width:788px)]:gap-0 [@container_(max-width:788px)]:px-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        role="toolbar"
        aria-label={t('timelineEditor.toolbarLabel')}
        data-timeline-toolbar-row="true"
      >
        <Tool item="undo" label={t('timelineEditor.undo')} shortcut={timelineKeyLabel('undo')} reason={canUndo ? undefined : t('timelineEditor.toolbar.undoNone')} icon={<IconArrowBackUp />} onClick={() => undoTimeline()} />
        <Tool item="redo" label={t('timelineEditor.redo')} shortcut={timelineKeyLabel('redo')} reason={canRedo ? undefined : t('timelineEditor.toolbar.redoNone')} icon={<IconArrowForwardUp />} onClick={() => redoTimeline()} />
        {onCollapse ? null : <NamedTool data-toolbar-item="versions" label={t('timelineVersions.title')} pressed={versionsShown} icon={<IconVersions aria-hidden="true" />} onClick={toggleTimelineVersions} />}
        <Divider />
        <Tool
          item="split"
          label={splitClip ? t('timelineEditor.toolbar.split', { clip: named(splitName) }) : t('timelineEditor.context.split')}
          // 键盘上的 S 只切选中的那段，别的段不写这个键。
          shortcut={splitClip && splitClip.id === primary?.id ? timelineKeyLabel('split') : undefined}
          reason={splitClip ? undefined : t('timelineEditor.toolbar.splitNone')}
          icon={<IconScissors />}
          onClick={() => run({ type: 'split-primary' }, splitId)}
        />
        {/* Q / W 的两颗，和分割认同一段。Q 裁掉左边、留下右半：图标画的是留下的那一半。 */}
        {(['left', 'right'] as const).map((side) => {
          const row = side === 'left' ? 'trimLeft' : 'trimRight'
          return <Tool key={side} item={`trim-${side}`} label={t(side === 'left' ? 'timelineEditor.context.trimLeft' : 'timelineEditor.context.trimRight')} shortcut={timelineKeyLabel(row)}
            reason={splitClip ? undefined : t('timelineEditor.toolbar.splitNone')}
            icon={side === 'left' ? <IconBoxAlignRight /> : <IconBoxAlignLeft />}
            onClick={() => run({ type: 'cut-side', side }, splitId)} />
        })}
        <Tool
          item="delete"
          label={removeLabel}
          shortcut={timelineKeyLabel('delete')}
          reason={hasSelection ? undefined : t('timelineEditor.toolbar.selectFirst')}
          icon={<IconTrash />}
          onClick={() => run({ type: 'remove-selection' })}
        />
        {slotClip ? <ShotSlot key={slotClip.id} clip={slotClip} onRegenerate={onRegenerate} /> : null}
        <span className="min-w-2 flex-1 [@container_(max-width:788px)]:min-w-1" aria-hidden="true" />
        <Tool item="snap" label={t('timelineEditor.snapToggle')} shortcut={timelineKeyLabel('snap')} pressed={snapEnabled} icon={<IconMagnet />} onClick={() => run({ type: 'toggle-snap' })} />
        <Divider />
        <ZoomTools run={run} viewportWidth={viewportWidth} />
      </div>
      <div className="workbench-timeline__controls-tail flex flex-none items-center gap-0.5" data-timeline-toolbar-tail="true">
        <Divider />
        <Hint text={t('timelineEditor.toolbar.more')}>
          <WorkbenchMenu
            align="end"
            ariaLabel={t('timelineEditor.toolbar.more')}
            trigger={<WorkbenchIconButton size="sm" className={cn(TOOL, WORKBENCH_MENU_TRIGGER_OPEN_CLASS)} label={t('timelineEditor.toolbar.more')} title="" data-toolbar-item="more" icon={<IconDots />} />}
            items={() => [
              { id: 'duplicate', label: t('timelineEditor.context.duplicate'), shortcut: timelineKeyLabel('duplicate'), disabled: !hasSelection, disabledReason: t('timelineEditor.toolbar.selectFirst'), onSelect: () => run({ type: 'duplicate-selection' }) },
              ...(onAddMusic ? [{ id: 'add-music', label: t('timelineEditor.toolbar.addMusic'), onSelect: onAddMusic }] : []),
              { ...arrangeMenuItem(), onSelect: onArrange },
              { id: 'shortcuts', label: t('timelineEditor.shortcuts.title'), shortcut: '?', onSelect: () => {
                // 面板关掉时把焦点还给打开它时拿着焦点的那个；菜单项那时已经不在了，先交回「更多」。
                document.querySelector<HTMLElement>('[data-toolbar-item="more"]')?.focus()
                onOpenShortcuts()
              } },
            ]}
          />
        </Hint>
        {onCollapse ? (
          <NamedTool data-timeline-collapse="true" hint={t('timelineEditor.collapsePanel')} label={t('timelineEditor.collapse')} icon={<IconChevronDown aria-hidden="true" />} onClick={onCollapse} />
        ) : null}
      </div>
    </div>
  )
}
