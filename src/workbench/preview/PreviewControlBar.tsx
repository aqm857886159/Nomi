import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { IconChevronLeft, IconChevronRight, IconLetterCase, IconMaximize, IconMinimize, IconPlayerPause, IconPlayerPlay, IconPlayerSkipBack, IconPlus, IconSubtitles, IconVolume, IconVolumeOff } from '@tabler/icons-react'
import { AnchoredPopover, DesignPercentInput, DesignSlider, NomiSegmented, WorkbenchButton, WorkbenchIconButton, WorkbenchMenu, type WorkbenchMenuNode } from '../../design'
import { cn } from '../../utils/cn'
import { filmFrame } from '../../../electron/shared/filmFrameColors'
import { ratioShape } from '../generationCanvas/nodes/aspectRatioShape'
import { decibelsFromPercent, resolveClipsMaxGainDb, volumePercent } from '../timeline/clipAudio'
import { resolveClipFraming } from '../timeline/clipFraming'
import { selectViewedAspect } from '../timeline/composition'
import { useTimelineSlider } from '../timeline/timelineGesture'
import { workspaceInputAttributes } from '../shortcutSurface'
import { timelineHasVisualClips } from '../timeline/timelineMath'
import { timelineTimecodePrecise } from '../timeline/timelineTimecode'
import type { TimelineClip } from '../timeline/timelineTypes'
import { useWorkbenchStore } from '../workbenchStore'
import type { PreviewAspectRatio } from '../workbenchTypes'
import { PREVIEW_RATIOS, previewRatioOf } from './previewAspectRatios'
import type { PreviewControlsPlace } from './previewStageLayout'
import { ShotCover } from './ShotCover'

// 片子那张卡上的两组按钮：左下是时间和播放，右下是画幅、文字、音量、全屏。
// 竖片两边空着，它们就在两个角上；放不下时落到片子下面，一排站不开就叠成两排（previewStageLayout.placePreviewStage 定）。

/** 「竖版 9:16」。 */
export function aspectName(t: TFunction, aspect: PreviewAspectRatio): string {
  const { width, height } = previewRatioOf(aspect)
  return t(width > height ? 'timelinePreview.aspect.wide' : width < height ? 'timelinePreview.aspect.tall' : 'timelinePreview.aspect.square', { ratio: aspect })
}

/** 按这种画幅画的一小格，里面是片子现在这一镜。 */
export function AspectThumb({ aspect, clip, height }: { aspect: PreviewAspectRatio; clip: TimelineClip | null | undefined; height: number }): JSX.Element {
  const ratio = previewRatioOf(aspect)
  return <span aria-hidden="true" className="relative block flex-none overflow-hidden rounded-sm" style={{ width: Math.round(height * ratio.width / ratio.height), height, background: filmFrame.background }}>
    {clip ? <ShotCover type={clip.type} url={clip.url} thumbnailUrl={clip.thumbnailUrl} fit={resolveClipFraming(clip, aspect).fit} /> : null}
  </span>
}

const RATIO_ICONS = Object.fromEntries(PREVIEW_RATIOS.map(({ value }) => [value, () => <span className="grid size-[18px] flex-none place-items-center text-nomi-ink-80">{ratioShape(false, value)}</span>])) as Record<PreviewAspectRatio, () => JSX.Element>

/** 片子的几种画幅：一种时是一颗药丸，点开再加；两种以上并排放小图，点哪个看哪个。不要的在菜单里点掉勾。
 *  刚加的那种多半要去黑边，所以顺手选中正在看的这一镜，右边马上就能改。
 *  `children` = 同一排后面的几颗：在角上时小图自己竖着叠，「＋」和它们站一排。 */
function AspectKinds({ clip, corner, narrow, children }: { clip: TimelineClip | null | undefined; corner: boolean; narrow: boolean; children: React.ReactNode }): JSX.Element {
  const { t } = useTranslation()
  const viewed = useWorkbenchStore(selectViewedAspect)
  const aspects = useWorkbenchStore((state) => state.timeline.aspects) ?? [viewed]
  const choose = useWorkbenchStore((state) => state.setCompositionAspect)
  const view = useWorkbenchStore((state) => state.viewCompositionAspect)
  const drop = useWorkbenchStore((state) => state.dropCompositionAspect)
  const select = useWorkbenchStore((state) => state.selectTimelineClip)
  const many = aspects.length > 1
  const items = (): WorkbenchMenuNode[] => [{
    kind: 'group', id: 'aspects', labelClassName: 'text-body-sm font-semibold text-nomi-ink',
    label: many ? t('timelinePreview.aspect.addMore') : timelineHasVisualClips(useWorkbenchStore.getState().timeline) ? t('timelinePreview.aspect.add', { name: aspectName(t, viewed) }) : t('timelinePreview.aspect.title'),
    items: PREVIEW_RATIOS.map(({ value }): WorkbenchMenuNode => {
      const row = { id: value, label: value, note: t(`timelinePreview.aspect.notes.${value.replace(':', 'x') as '16x9'}`), icon: RATIO_ICONS[value], dataAttributes: { 'data-aspect': value } }
      return aspects.includes(value)
        ? { ...row, kind: 'checkbox', checked: true, onCheckedChange: () => { if (many) drop(value) } }
        : { ...row, trailing: <IconPlus aria-hidden="true" />, onSelect: () => { choose(value); if (clip) select(clip.id) } }
    }),
  }]
  const menu = (trigger: React.ReactElement) => <WorkbenchMenu trigger={trigger} side="top" align="end" className="w-[222px]" itemClassName="min-h-9 text-body-sm tabular-nums [&_[data-menu-label-text]]:font-semibold" ariaLabel={t('timelinePreview.aspect.title')} items={items} />
  const row = (first: React.ReactNode) => <span className="flex flex-none items-center gap-0.5">{first}{children}</span>
  if (!many) return row(menu(
    <WorkbenchButton chevron className="mr-0.5 h-7 gap-1.5 bg-nomi-ink-05 px-1.5 text-body-sm font-semibold tabular-nums text-nomi-ink data-[state=open]:bg-nomi-ink-10" data-aspect-pill={viewed}>
      <span className="grid size-4 scale-[.89] place-items-center">{ratioShape(false, viewed)}</span>{aspectName(t, viewed)}
    </WorkbenchButton>,
  ))
  return <>
    <NomiSegmented
      ariaLabel={t('timelinePreview.aspect.title')} value={viewed} onChange={(next) => view(next as PreviewAspectRatio)} density="compact" fit="content"
      className={cn('max-w-full gap-0.5 overflow-x-auto p-0.5', corner ? '!grid-flow-row' : '!auto-cols-auto')}
      itemClassName={cn('flex-row gap-1.5 whitespace-nowrap py-[3px] pl-1 pr-2 text-body-sm tabular-nums', corner && 'justify-start')}
      options={aspects.map((aspect) => ({
        value: aspect, ariaLabel: aspectName(t, aspect), dataAttrs: { 'data-aspect-view': aspect },
        label: <><AspectThumb aspect={aspect} clip={clip} height={24} />{corner || aspect === viewed || (aspects.length < 3 && !narrow) ? aspectName(t, aspect) : null}</>,
      }))}
    />
    {row(menu(<WorkbenchIconButton size="sm" className="text-nomi-ink-80" icon={<IconPlus />} label={t('timelinePreview.aspect.addMore')} data-aspect-more="true" />))}
  </>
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
  const tracks = useWorkbenchStore((state) => state.timeline.tracks)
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
  // 播放时每帧都在变：宽先定好（冒号和点各占半格），整页不用跟着重排。这样圈起来的字没有自己的基线，两段靠下沿对齐，行高 24 和 19 的字脚正好在一条线上。
  return <p className="m-0 flex items-end gap-1.5 whitespace-pre pb-2 pl-2 text-body-sm leading-[19px] tabular-nums text-nomi-ink-60" data-preview-timecode>
    <b className="h-6 text-h2 font-semibold leading-6 text-nomi-ink [contain:strict]" style={{ width: `${Math.max(currentTime.length, totalTime.length) - 1}ch` }}>{currentTime}</b><span>/ {totalTime}</span>
  </p>
}

export type PreviewControlBarProps = {
  place: PreviewControlsPlace
  /** 这张卡窄：只有正在看的那种画幅写字，「片头」「文字」只剩图标。 */
  narrow: boolean
  /** 右下角站着纸人头，按钮往左让。 */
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
}

export const PreviewControlBar = React.memo(function PreviewControlBar({
  place, narrow, cornerTaken, clip, playing, isEmpty, onTogglePlayback, onStepFrame, onRewind, fps = 30, totalTime,
  muted, onMutedChange, volume, onVolumeChange, isFullscreen, onToggleFullscreen, onAddText,
}: PreviewControlBarProps): JSX.Element {
  const { t } = useTranslation()
  const many = useWorkbenchStore((state) => (state.timeline.aspects?.length ?? 1) > 1)
  const corner = place === 'corner'
  const stacked = place === 'stacked'
  return (
    <div className={cn('pointer-events-none absolute inset-x-3 bottom-3 z-[3] flex [&>*]:pointer-events-auto', stacked ? 'flex-col gap-1' : 'items-end justify-between gap-2')} role="toolbar" aria-label={t('timelinePreview.controls')} data-preview-controls={place}>
      <div data-control-scope="transport" className="flex-none">
        <PreviewTimecode fps={fps} totalTime={totalTime} />
        <div className="flex items-center gap-0.5 text-nomi-ink-80">
          <WorkbenchButton className="h-7 gap-1 border-0 bg-transparent px-1.5 text-body-sm" aria-label={t('timelinePreview.rewind')} title={t('timelinePreview.rewind')} onClick={onRewind} disabled={isEmpty}><IconPlayerSkipBack />{narrow ? null : t('timelinePreview.rewind')}</WorkbenchButton>
          <WorkbenchIconButton size="sm" className="text-nomi-ink-80" label={t('timelinePreview.previousFrame')} title={t('timelinePreview.previousFrameShortcut')} icon={<IconChevronLeft />} onClick={() => onStepFrame(-1)} disabled={isEmpty} />
          <WorkbenchIconButton className="mx-0.5 size-10 rounded-full bg-nomi-ink-10 text-nomi-ink [&>svg]:size-5" iconTier="bar" label={t(playing ? 'timelinePreview.pause' : 'timelinePreview.play')} title={isEmpty ? t('timelinePreview.emptyTimeline') : undefined} icon={playing ? <IconPlayerPause /> : <IconPlayerPlay />} data-preview-play="true" onClick={onTogglePlayback} disabled={isEmpty} />
          <WorkbenchIconButton size="sm" className="text-nomi-ink-80" label={t('timelinePreview.nextFrame')} title={t('timelinePreview.nextFrameShortcut')} icon={<IconChevronRight />} onClick={() => onStepFrame(1)} disabled={isEmpty} />
        </div>
      </div>
      <div data-control-scope="overlay" className={cn('flex min-w-0 gap-0.5', !stacked && 'mb-1.5 justify-end', corner && many ? 'flex-col items-end gap-1' : 'items-center', cornerTaken && 'mr-12')}>
        <AspectKinds clip={clip} corner={corner} narrow={narrow}>
          <WorkbenchMenu
            side="top" align="end" ariaLabel={t('timelinePreview.addText')}
            trigger={<WorkbenchButton chevron className="h-7 gap-1 border-0 bg-transparent px-1.5 text-body-sm text-nomi-ink-80" aria-label={t('timelinePreview.addText')} title={t('timelinePreview.addTextHint')} data-tour-target="captions"><IconSubtitles />{corner || !narrow ? t('timelinePreview.text') : null}</WorkbenchButton>}
            items={(['caption', 'title'] as const).map((style) => ({ id: style, icon: IconLetterCase, label: t(style === 'caption' ? 'timelinePreview.caption' : 'timelinePreview.titleCard'), onSelect: () => onAddText(style) }))}
          />
          <VolumeButton muted={muted} onMutedChange={onMutedChange} volume={volume} onVolumeChange={onVolumeChange} />
          <WorkbenchIconButton size="sm" className="text-nomi-ink-80" label={t(isFullscreen ? 'timelinePreview.exitFullscreen' : 'timelinePreview.fullscreen')} title={t('timelinePreview.fullscreenPreview')} icon={isFullscreen ? <IconMinimize /> : <IconMaximize />} onClick={onToggleFullscreen} />
        </AspectKinds>
      </div>
    </div>
  )
})
