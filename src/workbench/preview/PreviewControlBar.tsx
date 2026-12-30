import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconChevronLeft, IconChevronRight, IconLayoutSidebarLeftExpand, IconLetterCase, IconMaximize, IconMinimize, IconPlayerPause, IconPlayerPlay, IconPlayerSkipBack, IconPlus, IconSubtitles, IconVolume, IconVolumeOff } from '@tabler/icons-react'
import { AnchoredPopover, DesignPercentInput, DesignSlider, NomiOverflowRow, NomiSegmented, TooltipProvider, WorkbenchButton, WorkbenchIconButton, WorkbenchMenu, type NomiOverflowRowItem, type WorkbenchMenuNode } from '../../design'
import { cn } from '../../utils/cn'
import { filmFrame } from '../../../electron/shared/filmFrameColors'
import { ratioShape } from '../generationCanvas/nodes/aspectRatioShape'
import { decibelsFromPercent, resolveClipsMaxGainDb, volumePercent } from '../timeline/clipAudio'
import { resolveClipFraming } from '../timeline/clipFraming'
import { selectShownAspect, shownTimeline } from '../timeline/timelineCommit'
import { useTimelineSlider } from '../timeline/timelineGesture'
import { workspaceInputAttributes } from '../shortcutSurface'
import { timelineHasVisualClips } from '../timeline/timelineMath'
import { timelineTimecodePrecise } from '../timeline/timelineTimecode'
import type { TimelineClip } from '../timeline/timelineTypes'
import { useWorkbenchStore } from '../workbenchStore'
import type { PreviewAspectRatio } from '../workbenchTypes'
import { PREVIEW_RATIOS, aspectName, previewRatioOf } from './previewAspectRatios'
import { AutoCaptionsNotice, useAutoCaptionsAction } from './AutoCaptions'
import { ShotCover } from './ShotCover'

// 画面下面那一排：左边现在几秒、一共几秒（片库收着时最左边多一颗展开钮），播放在整排正中，右边文字、画幅、音量、全屏。多窄都是一排，放不下的收进「⋯」。

/** 按这种画幅画的一小格，里面是片子现在这一镜。 */
export function AspectThumb({ aspect, clip, height }: { aspect: PreviewAspectRatio; clip: TimelineClip | null | undefined; height: number }): JSX.Element {
  const ratio = previewRatioOf(aspect)
  return <span aria-hidden="true" className="relative block flex-none overflow-hidden rounded-sm" style={{ width: Math.round(height * ratio.width / ratio.height), height, background: filmFrame.background }}>
    {clip ? <ShotCover type={clip.type} url={clip.url} thumbnailUrl={clip.thumbnailUrl} fit={resolveClipFraming(clip, aspect).fit} /> : null}
  </span>
}

const RATIO_ICONS = Object.fromEntries(PREVIEW_RATIOS.map(({ value }) => [value, () => <span className="grid size-[18px] flex-none place-items-center text-nomi-ink-80">{ratioShape(false, value)}</span>])) as Record<PreviewAspectRatio, () => JSX.Element>

/** 看哪种画幅、再加哪种。一种时是一颗药丸，点开再加；两三种并排放小图，点哪个看哪个；再多、或者卡窄，收回一颗药丸，看哪种也在菜单里挑。不要的点掉勾。
 *  刚加的那种多半要去黑边，所以顺手选中正在看的这一镜，右边马上就能改。 */
function useAspectItem(clip: TimelineClip | null | undefined, narrow: boolean): Omit<NomiOverflowRowItem, 'id'> & { many: boolean } {
  const { t } = useTranslation()
  const viewed = useWorkbenchStore(selectShownAspect)
  const aspects = useWorkbenchStore((state) => shownTimeline(state).aspects) ?? [viewed]
  const choose = useWorkbenchStore((state) => state.setCompositionAspect)
  const view = useWorkbenchStore((state) => state.viewCompositionAspect)
  const drop = useWorkbenchStore((state) => state.dropCompositionAspect)
  const select = useWorkbenchStore((state) => state.selectTimelineClip)
  const empty = useWorkbenchStore((state) => !timelineHasVisualClips(shownTimeline(state)))
  const many = aspects.length > 1
  const inline = many && !narrow && aspects.length <= 3
  const add: WorkbenchMenuNode = {
    kind: 'group', id: 'aspects', labelClassName: 'text-body-sm font-semibold text-nomi-ink',
    label: many ? t('timelinePreview.aspect.addMore') : empty ? t('timelinePreview.aspect.title') : t('timelinePreview.aspect.add', { name: aspectName(t, viewed) }),
    items: PREVIEW_RATIOS.map(({ value, note }): WorkbenchMenuNode => {
      const row = { id: value, label: value, note: t(note), icon: RATIO_ICONS[value], dataAttributes: { 'data-aspect': value } }
      return aspects.includes(value)
        ? { ...row, kind: 'checkbox', checked: true, onCheckedChange: () => { if (many) drop(value) } }
        : { ...row, trailing: <IconPlus aria-hidden="true" />, onSelect: () => { choose(value); if (clip) select(clip.id) } }
    }),
  }
  const menuItem: WorkbenchMenuNode[] = many ? [{
    kind: 'radio', id: 'view', label: t('timelinePreview.aspect.view'), value: viewed, onValueChange: (next) => view(next as PreviewAspectRatio),
    options: aspects.map((aspect) => ({ id: `view-${aspect}`, value: aspect, label: aspectName(t, aspect), icon: RATIO_ICONS[aspect], dataAttributes: { 'data-aspect-view': aspect } })),
  }, add] : [add]
  const menu = (trigger: React.ReactElement, items = menuItem) => <WorkbenchMenu trigger={trigger} side="top" align="end" className="w-[222px]" itemClassName="min-h-9 text-body-sm tabular-nums [&_[data-menu-label-text]]:font-semibold" ariaLabel={t('timelinePreview.aspect.title')} items={items} />
  const node = inline ? <span className="flex items-center gap-0.5">
    <NomiSegmented
      ariaLabel={t('timelinePreview.aspect.title')} value={viewed} onChange={(next) => view(next as PreviewAspectRatio)} density="compact" fit="content"
      className="!auto-cols-auto gap-0.5 p-0.5" itemClassName="flex-row gap-1.5 whitespace-nowrap px-1 py-0.5 text-body-sm tabular-nums"
      options={aspects.map((aspect) => ({
        value: aspect, ariaLabel: aspectName(t, aspect), title: aspectName(t, aspect), dataAttrs: { 'data-aspect-view': aspect },
        label: <><AspectThumb aspect={aspect} clip={clip} height={24} />{aspect === viewed ? aspect : null}</>,
      }))}
    />
    {menu(<WorkbenchIconButton size="sm" className="text-nomi-ink-80" icon={<IconPlus />} label={t('timelinePreview.aspect.addMore')} data-aspect-more="true" />, [add])}
  </span> : menu(
    <WorkbenchButton chevron className={cn('h-7 gap-1.5 bg-nomi-ink-05 px-1.5 text-body-sm font-semibold tabular-nums text-nomi-ink data-[state=open]:bg-nomi-ink-10', narrow && 'px-1')} aria-label={aspectName(t, viewed)} data-aspect-pill={viewed}>
      {narrow ? viewed : <><span className="grid size-4 scale-[.89] place-items-center">{ratioShape(false, viewed)}</span>{aspectName(t, viewed)}</>}
    </WorkbenchButton>,
  )
  return { node, menuItem, many }
}

/** 喇叭：配乐多响是片子的，会导出；我听的声音只管这台电脑放多响。 */
function VolumeButton({ muted, onMutedChange, volume, onVolumeChange }: Pick<PreviewControlBarProps, 'muted' | 'onMutedChange' | 'volume' | 'onVolumeChange'>): JSX.Element {
  const { t } = useTranslation()
  const [open, setOpen] = React.useState(false)
  const anchorRef = React.useRef<HTMLButtonElement | null>(null)
  const close = React.useCallback(() => setOpen(false), [])
  const label = t('timelinePreview.volume')
  return <>
    <WorkbenchIconButton ref={anchorRef} size="sm" className="text-nomi-ink-80" icon={muted ? <IconVolumeOff /> : <IconVolume />} label={label} aria-haspopup="dialog" aria-expanded={open} data-preview-volume="true" onClick={() => setOpen(!open)} />
    {open ? <AnchoredPopover anchorRef={anchorRef} side="top" align="end" gap={6} onClose={close}>
      <div role="dialog" aria-label={label} {...workspaceInputAttributes(true)} className="grid w-[332px] grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 rounded-nomi bg-nomi-paper px-3 py-1.5 text-body-sm text-nomi-ink shadow-nomi-lg ring-1 ring-nomi-line">
        <MusicVolume />
        <span className="flex items-center gap-1 text-nomi-ink-60">{t('timelinePreview.myVolume')}
          <WorkbenchIconButton size="sm" icon={muted ? <IconVolumeOff /> : <IconVolume />} aria-pressed={muted} label={t(muted ? 'timelinePreview.unmute' : 'timelinePreview.mute')} onClick={() => onMutedChange(!muted)} />
        </span>
        <DesignSlider filled aria-label={t('timelinePreview.myVolume')} min={0} max={100} step={5} value={muted ? 0 : Math.round(volume * 100)} onChange={(percent) => onVolumeChange(percent / 100)} />
        <DesignPercentInput aria-label={t('timelinePreview.myVolume')} value={muted ? 0 : Math.round(volume * 100)} onCommit={(percent) => onVolumeChange(Math.min(100, percent) / 100)} />
      </div>
    </AnchoredPopover> : null}
  </>
}

/** 几段配乐一起调：按最响的那段说数，别的跟着一样多地升降。 */
function MusicVolume(): JSX.Element {
  const { t } = useTranslation()
  const shift = useWorkbenchStore((state) => state.shiftTimelineClipAudioGain)
  const tracks = useWorkbenchStore((state) => shownTimeline(state).tracks)
  const clips = React.useMemo(() => tracks.filter((track) => track.type === 'audio').flatMap((track) => track.clips), [tracks])
  const setPercent = (percent: number): void => shift(clips.map((clip) => clip.id), decibelsFromPercent(Math.min(100, percent)))
  const slide = useTimelineSlider(setPercent)
  const label = t('timelinePreview.musicVolume')
  const none = clips.length === 0
  const percent = none ? 0 : volumePercent(resolveClipsMaxGainDb(clips))
  return <>
    <span className="py-2 text-nomi-ink-60">{label}</span>
    {none ? <span className="col-span-2 text-right text-nomi-ink-60">{t('timelinePreview.noMusic')}</span> : <>
      <DesignSlider filled aria-label={label} min={0} max={100} step={1} value={percent} data-inspector-music-volume="true" {...slide} />
      <DesignPercentInput aria-label={label} value={percent} onCommit={setPercent} />
    </>}
  </>
}

function PreviewTimecode({ fps, totalTime }: { fps: number; totalTime: string }): JSX.Element {
  const currentTime = useWorkbenchStore((state) => timelineTimecodePrecise(state.timelinePlayheadFrame || 0, fps))
  return <p className="m-0 flex min-w-0 flex-1 items-center gap-1 whitespace-nowrap text-body-sm leading-5 tabular-nums text-nomi-ink-60 [container-type:inline-size]" title={`${currentTime} / ${totalTime}`} data-preview-timecode>
    <span className="shrink-0 text-nomi-ink [contain:layout_style]" style={{ minWidth: `${totalTime.length - 1}ch` }}>{currentTime}</span>
    <span className="shrink-0 [@container_(max-width:21ch)]:hidden">/ {totalTime}</span>
  </p>
}

export type PreviewControlBarProps = {
  /** 这张卡窄：「文字」只剩图标，画幅只写数。 */
  narrow: boolean
  /** 右下角站着纸人头，右边几颗往左让。 */
  cornerTaken: boolean
  clip: TimelineClip | null | undefined
  playing: boolean
  isEmpty: boolean
  onTogglePlayback: () => void
  onStepFrame: (delta: number) => void
  onRewind: () => void
  fps?: number
  totalTime: string
  muted: boolean
  onMutedChange: (muted: boolean) => void
  volume: number
  onVolumeChange: (volume: number) => void
  isFullscreen: boolean
  onToggleFullscreen: () => void
  onAddText: (style: 'caption' | 'title') => void
  /** 片库收着时，在播放栏最左边放一颗展开钮。 */
  onExpandSource?: () => void
  expandSourceButtonRef?: React.Ref<HTMLButtonElement>
}

export const PreviewControlBar = React.memo(function PreviewControlBar({
  narrow, cornerTaken, clip, playing, isEmpty, onTogglePlayback, onStepFrame, onRewind, fps = 30, totalTime,
  muted, onMutedChange, volume, onVolumeChange, isFullscreen, onToggleFullscreen, onAddText, onExpandSource, expandSourceButtonRef,
}: PreviewControlBarProps): JSX.Element {
  const { t } = useTranslation()
  const { many, ...aspect } = useAspectItem(clip, narrow)
  const autoCaptions = useAutoCaptionsAction()
  const texts: WorkbenchMenuNode[] = [
    { id: 'auto-captions', icon: IconSubtitles, label: autoCaptions.label, disabled: autoCaptions.disabled, disabledReason: autoCaptions.disabledReason, onSelect: autoCaptions.onSelect },
    ...(['caption', 'title'] as const).map((style) => ({ id: style, icon: IconLetterCase, label: t(style === 'caption' ? 'timelinePreview.caption' : 'timelinePreview.titleCard'), onSelect: () => onAddText(style) })),
  ]
  const step = (delta: -1 | 1) => <WorkbenchIconButton size="sm" className="shrink-0 text-nomi-ink-80" label={t(delta < 0 ? 'timelinePreview.previousFrame' : 'timelinePreview.nextFrame')} title={t(delta < 0 ? 'timelinePreview.previousFrameShortcut' : 'timelinePreview.nextFrameShortcut')} icon={delta < 0 ? <IconChevronLeft /> : <IconChevronRight />} onClick={() => onStepFrame(delta)} disabled={isEmpty} />
  const fullscreen = t(isFullscreen ? 'timelinePreview.exitFullscreen' : 'timelinePreview.fullscreen')
  // 放不下时先收「文字」，再收全屏、音量，画幅最后。
  const items: NomiOverflowRowItem[] = [
    {
      id: 'text', priority: 0, pushToEnd: true, menuItem: [{ kind: 'group', id: 'text', label: t('timelinePreview.addText'), items: texts }],
      node: <WorkbenchMenu side="top" align="end" ariaLabel={t('timelinePreview.addText')} items={texts} trigger={
        <WorkbenchButton chevron className="h-7 gap-1 border-0 bg-transparent px-1.5 text-body-sm text-nomi-ink-80" aria-label={t('timelinePreview.addText')} title={t('timelinePreview.addTextHint')}><IconSubtitles />{narrow || many ? null : t('timelinePreview.text')}</WorkbenchButton>
      } />,
    },
    { id: 'aspect', priority: 3, ...aspect },
    {
      id: 'volume', priority: 2, node: <VolumeButton muted={muted} onMutedChange={onMutedChange} volume={volume} onVolumeChange={onVolumeChange} />,
      menuItem: { kind: 'checkbox', label: t('timelinePreview.mute'), icon: IconVolumeOff, checked: muted, onCheckedChange: onMutedChange },
    },
    {
      id: 'fullscreen', priority: 1, menuItem: { label: fullscreen, icon: IconMaximize, onSelect: onToggleFullscreen },
      node: <WorkbenchIconButton size="sm" className="text-nomi-ink-80" label={fullscreen} title={t('timelinePreview.fullscreenPreview')} icon={isFullscreen ? <IconMinimize /> : <IconMaximize />} onClick={onToggleFullscreen} />,
    },
  ]
  return (
    // 左右两格一样宽，播放才在正中。
    <div className="relative mt-2 grid flex-none grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center" role="toolbar" aria-label={t('timelinePreview.controls')} data-preview-controls="true">
      <AutoCaptionsNotice className="absolute bottom-full right-2 z-20 mb-1 max-w-[min(420px,calc(100%-1rem))]" />
      <div className="flex min-w-0 items-center">
        {onExpandSource ? (
          <WorkbenchIconButton
            ref={expandSourceButtonRef}
            size="sm"
            // 时间轴还空着时示例卡（z-5）盖住整块片子区；片库从这里打开，得一直点得到。
            className="relative z-[6] -ml-1.5 shrink-0 text-nomi-ink-80"
            icon={<IconLayoutSidebarLeftExpand />}
            label={t('previewSource.expand')}
            onClick={onExpandSource}
            data-preview-source-expand="true"
          />
        ) : null}
        <PreviewTimecode fps={fps} totalTime={totalTime} />
        <WorkbenchIconButton size="sm" className="shrink-0 text-nomi-ink-80" label={t('timelinePreview.rewind')} icon={<IconPlayerSkipBack />} onClick={onRewind} disabled={isEmpty} />
        {step(-1)}
      </div>
      <WorkbenchIconButton className="mx-0.5 rounded-full bg-nomi-ink-10 text-nomi-ink" iconTier="bar" label={t(playing ? 'timelinePreview.pause' : 'timelinePreview.play')} title={isEmpty ? t('timelinePreview.emptyTimeline') : undefined} icon={playing ? <IconPlayerPause /> : <IconPlayerPlay />} data-preview-play="true" onClick={onTogglePlayback} disabled={isEmpty} />
      <div className={cn('flex min-w-0 items-center', cornerTaken && 'pr-11')}>
        {step(1)}
        <TooltipProvider>
          <NomiOverflowRow groups={[{ id: 'film', items }]} overflowLabel={t('timelineEditor.toolbar.more')} overflowButtonClassName="size-7 text-nomi-ink-80" overflowSide="top" overflowDivider={false} />
        </TooltipProvider>
      </div>
    </div>
  )
})
