import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconArrowBackUp, IconVolume, IconVolumeOff, IconX } from '@tabler/icons-react'
import { CHANGED_VALUE_TONE, DesignChangedValue, DesignPercentInput, DesignSlider, NomiSegmented, WorkbenchButton, WorkbenchIconButton } from '../../../design'
import { filmFrame } from '../../../../electron/shared/filmFrameColors'
import { cn } from '../../../utils/cn'
import { useWorkbenchStore } from '../../workbenchStore'
import { decibelsFromPercent, resolveClipAudio, volumePercent } from '../../timeline/clipAudio'
import { resolveClipFraming } from '../../timeline/clipFraming'
import { useTimelineSlider } from '../../timeline/timelineGesture'
import { parseTimelineTimecode, timelineSeconds, timelineTimecodePrecise } from '../../timeline/timelineTimecode'
import type { TimelineClip } from '../../timeline/timelineTypes'
import { useLiveTimelineAgentStep } from '../../timeline/agent/timelineAgentEdits'
import { isClip, lengthOf } from '../../timeline/agent/timelineChanges'
import { fullClipName } from '../../timeline/timelineClipFace'
import { useTimelineClipName } from '../../timeline/useTimelineClipName'
import { isPortrait } from '../../timeline/kernel/timelineReading'
import { selectViewedAspect } from '../../timeline/composition'
import { previewRatioOf } from '../previewAspectRatios'
import { InspectorGroup, InspectorRow } from './InspectorRow'
import { TextClipFields } from './TextClipFields'
import { ClipTransitionFields } from './ClipTransitionFields'
import { ClipVersions } from './ClipVersions'

/** 淡入淡出有多长：写成「2.00 秒」，敲 `0.5` 或 `0:00.50` 都认；按回车或点到别处才算数，认不出就回到原来的数。 */
function SecondsInput({ frames, was = frames, fps, ariaLabel, onCommit }: { frames: number; was?: number; fps: number; ariaLabel: string; onCommit: (frames: number) => void }): JSX.Element {
  const { t } = useTranslation()
  const inSeconds = (length: number): string => t('timelinePreview.seconds', { value: length ? timelineSeconds(length, fps) : 0 })
  const shown = inSeconds(frames)
  const changed = was !== frames
  return <input
    key={shown} aria-label={ariaLabel} defaultValue={shown} inputMode="decimal"
    title={changed ? t('timelinePreview.previewInspector.was', { value: inSeconds(was) }) : undefined}
    className={cn('h-7 w-0 min-w-0 flex-1 rounded-nomi border-0 px-2.5 text-body-sm tabular-nums outline-none focus:ring-1 focus:ring-nomi-ink-40', changed ? CHANGED_VALUE_TONE : 'bg-nomi-ink-05 text-nomi-ink hover:bg-nomi-ink-10')}
    onFocus={(event) => event.currentTarget.select()}
    onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }}
    onBlur={({ currentTarget: input }) => {
      const typed = parseTimelineTimecode(input.value.replace(/[^\d.:]+$/, ''), fps)
      input.value = shown
      if (typed !== null && typed !== frames) onCommit(typed)
    }}
  />
}

function ClipSize({ clip, was }: { clip: TimelineClip; was?: TimelineClip }): JSX.Element {
  const { t } = useTranslation()
  const aspect = useWorkbenchStore(selectViewedAspect)
  const setFraming = useWorkbenchStore((state) => state.setTimelineClipFraming)
  const { fit, scale, offsetX, offsetY } = resolveClipFraming(clip, aspect)
  const slide = useTimelineSlider((next) => setFraming([clip.id], { scale: next }))
  const label = t('timelinePreview.previewInspector.scale')
  return <InspectorRow label={label}>
    <DesignSlider filled aria-label={label} min={0.5} max={3} step={0.05} value={scale} className="flex-1" {...slide} />
    {scale !== 1 || offsetX !== 0 || offsetY !== 0
      ? <WorkbenchIconButton size="sm" className="-mx-2 size-6" icon={<IconArrowBackUp />} label={t('timelinePreview.previewInspector.reset')} onClick={() => setFraming([clip.id], { fit, scale: 1, offsetX: 0, offsetY: 0 })} />
      : null}
    <DesignPercentInput aria-label={label} value={Math.round(scale * 100)} was={was && Math.round(resolveClipFraming(was, aspect).scale * 100)} onCommit={(percent) => setFraming([clip.id], { scale: percent / 100 })} />
  </InspectorRow>
}

/** 画面和片子的形状不一样时才有这两行：黑边留着，还是铺满去掉。只改正在看的这种画幅。 */
function ClipBars({ clip }: { clip: TimelineClip }): JSX.Element | null {
  const { t } = useTranslation()
  const aspect = useWorkbenchStore(selectViewedAspect)
  const setFraming = useWorkbenchStore((state) => state.setTimelineClipFraming)
  const shots = useWorkbenchStore((state) => state.timeline.tracks).flatMap((track) => track.type === 'audio' ? [] : track.clips)
  const { width, height } = previewRatioOf(aspect)
  const { fit } = resolveClipFraming(clip, aspect)
  // 差得少、已经自动铺满的，没有黑边可说；不知道原片什么形状的照样给选。
  if (clip.sourceAspectRatio && Math.abs(Math.log(clip.sourceAspectRatio * height / width)) < (fit === 'cover' ? 0.031 : 0.005)) return null
  const frame = Math.min(56, Math.round(30 * width / height))
  const same = shots.every((shot) => resolveClipFraming(shot, aspect).fit === fit)
  return <>
    <InspectorRow label={t('timelinePreview.previewInspector.bars')} className="h-[46px]">
      <NomiSegmented
        ariaLabel={t('timelinePreview.previewInspector.bars')} className="flex-1 gap-0.5 p-0.5" itemClassName="flex-row gap-1.5 whitespace-nowrap text-body-sm" allowReselect
        value={fit} onChange={(next) => setFraming([clip.id], { fit: next as 'contain' | 'cover' })}
        options={(['contain', 'cover'] as const).map((value) => ({
          value,
          label: <>
            <span className="overflow-hidden rounded-[3px]" style={{ width: frame, height: Math.round(frame * height / width), background: filmFrame.background }}>
              {clip.thumbnailUrl ? <img src={clip.thumbnailUrl} alt="" draggable={false} className={cn('block size-full', value === 'cover' ? 'object-cover' : 'object-contain')} /> : null}
            </span>
            {t(value === 'cover' ? 'timelinePreview.previewInspector.barsOff' : 'timelinePreview.previewInspector.barsOn')}
          </>,
        }))}
      />
    </InspectorRow>
    {shots.length > 1 ? <div className="flex h-9 items-center pl-16 pr-4">
      <WorkbenchButton className="h-7 rounded-nomi bg-nomi-ink-10 px-3 text-body-sm" disabled={same} onClick={() => setFraming(shots.map((shot) => shot.id), { fit })}>{t('timelinePreview.previewInspector.barsAll', { count: shots.length })}</WorkbenchButton>
    </div> : null}
  </>
}

function ClipSound({ clip, was, fps }: { clip: TimelineClip; was?: TimelineClip; fps: number }): JSX.Element {
  const { t } = useTranslation()
  const setAudio = useWorkbenchStore((state) => state.setTimelineClipAudio)
  const { gainDb, muted, fadeInFrames, fadeOutFrames } = resolveClipAudio(clip.audio, clip.endFrame - clip.startFrame)
  const before = was && resolveClipAudio(was.audio, was.endFrame - was.startFrame)
  const setPercent = (percent: number): void => setAudio([clip.id], { gainDb: decibelsFromPercent(Math.min(100, percent)) })
  const slide = useTimelineSlider(setPercent)
  const label = t('timelinePreview.previewInspector.volume')
  const fadeOut = t('timelinePreview.previewInspector.fadeOut')
  return <>
    <InspectorRow label={label}>
      <WorkbenchIconButton size="sm" className="-mx-1.5 size-7 text-nomi-ink-80" aria-pressed={muted} icon={muted ? <IconVolumeOff /> : <IconVolume />} label={t(muted ? 'timelinePreview.unmute' : 'timelinePreview.mute')} onClick={() => setAudio([clip.id], { muted: !muted })} />
      <DesignSlider filled aria-label={label} min={0} max={100} step={1} value={volumePercent(gainDb)} disabled={muted} className="flex-1" {...slide} />
      <DesignPercentInput aria-label={label} value={volumePercent(gainDb)} was={before && volumePercent(before.gainDb)} disabled={muted} onCommit={setPercent} />
    </InspectorRow>
    <InspectorRow label={t('timelinePreview.previewInspector.fadeIn')}>
      <SecondsInput frames={fadeInFrames} was={before?.fadeInFrames} fps={fps} ariaLabel={t('timelinePreview.previewInspector.fadeIn')} onCommit={(next) => setAudio([clip.id], { fadeInFrames: next })} />
      <span className="shrink-0 text-nomi-ink-60">{fadeOut}</span>
      <SecondsInput frames={fadeOutFrames} was={before?.fadeOutFrames} fps={fps} ariaLabel={fadeOut} onCommit={(next) => setAudio([clip.id], { fadeOutFrames: next })} />
    </InspectorRow>
  </>
}

/** 选中的是哪一段：竖条的颜色说类型，后面是名字和多长。「×」回到和 Nomi 的对话。 */
function Head({ type, name, hint, seconds, was }: { type: 'video' | 'image' | 'audio' | 'text'; name: string; hint?: string; seconds: string; was?: string }): JSX.Element {
  const { t } = useTranslation()
  const select = useWorkbenchStore((state) => state.setTimelineSelection)
  return <header className="flex h-12 flex-none items-center gap-2 pl-4 pr-2.5" data-testid="preview-inspector-object" data-object-type={type}>
    <span aria-hidden="true" className={cn('h-4 w-1 flex-none rounded-pill', type === 'audio' ? 'bg-workbench-audio' : type === 'text' ? 'bg-workbench-text' : 'bg-nomi-ink-40')} />
    <h3 className="m-0 truncate text-body font-semibold text-nomi-ink" title={hint ?? name}>{name}</h3>
    {was ? <DesignChangedValue was={was} className="text-body-sm">{seconds}</DesignChangedValue> : <span className="flex-none text-body-sm tabular-nums text-nomi-ink-60">{seconds}</span>}
    <span className="flex-1" />
    <WorkbenchIconButton size="sm" className="text-nomi-ink-80" icon={<IconX />} label={t('timelinePreview.previewInspector.close')} data-inspector-close="true" onClick={() => select([])} />
  </header>
}

/** 剪辑页右边那张卡，选中一段时的样子：头和它的属性。没选、选了好几段时什么都不出。 */
export default function PreviewInspector(): JSX.Element | null {
  const { t } = useTranslation()
  const timeline = useWorkbenchStore((state) => state.timeline)
  const selectedId = useWorkbenchStore((state) => state.selectedTimelineClipIds.length === 1 ? state.selectedTimelineClipIds[0] : '')
  const portrait = isPortrait(useWorkbenchStore(selectViewedAspect))
  const clip = React.useMemo(() => timeline.tracks.flatMap((track) => track.clips).find((entry) => entry.id === selectedId), [selectedId, timeline.tracks])
  const text = clip ? undefined : timeline.textClips.find((entry) => entry.id === selectedId)
  const name = useTimelineClipName(clip)
  const step = useLiveTimelineAgentStep()
  const target = clip ?? text
  if (!target) return null
  // Nomi 刚改到这一段、还能一下撤掉：改过的数标蓝，原来是多少划掉写在旁边。
  const was = step?.changes.flatMap((change) => change.kind === 'edited' && change.asked && change.now.id === target.id ? [change.was] : [])[0]
  const clipWas = was && isClip(was) ? was : undefined
  const fps = timeline.fps || 30
  const seconds = t('timelinePreview.seconds', { value: timelineSeconds(target.endFrame - target.startFrame, fps) })
  const lengthWas = was && lengthOf(was) !== lengthOf(target) ? timelineSeconds(lengthOf(was), fps) : undefined
  const shot = name.shot ? fullClipName({ ...name, storyboard: '' }) : name.title
  const when = <InspectorGroup>
    <InspectorRow label={t('timelinePreview.previewInspector.start')}><span className="tabular-nums">{timelineTimecodePrecise(target.startFrame, fps)}</span></InspectorRow>
    <InspectorRow label={t('timelinePreview.previewInspector.duration')}><span className="tabular-nums">{seconds}</span></InspectorRow>
    {clip && clip.type !== 'image' && (clip.offsetStartFrame > 0 || clip.offsetEndFrame > 0) ? <InspectorRow label={t('timelinePreview.previewInspector.sourceWindow')}>
      <span className="tabular-nums" data-inspector-source-window="true">{timelineTimecodePrecise(clip.offsetStartFrame, fps)} – {timelineTimecodePrecise(clip.frameCount - clip.offsetEndFrame, fps)}</span>
    </InspectorRow> : null}
  </InspectorGroup>
  return <>
    {text
      ? <Head type="text" seconds={seconds} was={lengthWas} hint={text.text} name={t(text.style === 'title' ? 'timelinePreview.titleCard' : 'timelinePreview.caption')} />
      : <Head type={clip!.type} seconds={seconds} was={lengthWas} hint={fullClipName(name)} name={clip!.type === 'audio' ? t('timelinePreview.previewInspector.music', { name: name.title || shot }) : shot} />}
    <div key={target.id} className="min-h-0 flex-1 overflow-y-auto pb-6 text-nomi-ink [mask-image:linear-gradient(#000_calc(100%-26px),transparent)]" data-inspector-fields="true">
      {text ? <TextClipFields clip={text} was={was && !isClip(was) ? was : undefined} portrait={portrait}>{when}</TextClipFields>
        : clip!.type === 'audio' ? <><ClipSound clip={clip!} was={clipWas} fps={fps} />{when}</>
          : <>
            <ClipVersions clip={clip!} />
            <ClipBars clip={clip!} />
            <ClipSize clip={clip!} was={clipWas} />
            {clip!.type === 'video' ? <InspectorGroup title={t('timelinePreview.previewInspector.ownSound', { name: name.shot || name.title })}><ClipSound clip={clip!} was={clipWas} fps={fps} /></InspectorGroup> : null}
            {when}
            <InspectorGroup title={t('timelinePreview.previewInspector.groups.transition')}><ClipTransitionFields clip={clip!} timeline={timeline} /></InspectorGroup>
          </>}
    </div>
  </>
}
