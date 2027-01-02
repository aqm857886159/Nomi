import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconArrowBackUp, IconMinus, IconPlus, IconVolume, IconVolumeOff, IconX } from '@tabler/icons-react'
import { TRANSITION_TYPES, type TimelineTransitionType } from '../../../../electron/shared/timeline/transitionTypes'
import { CHANGED_VALUE_TONE, DesignChangedValue, DesignPercentInput, DesignSlider, NomiSegmented, WorkbenchButton, WorkbenchIconButton } from '../../../design'
import { filmFrame } from '../../../../electron/shared/filmFrameColors'
import { cn } from '../../../utils/cn'
import { useWorkbenchStore } from '../../workbenchStore'
import { decibelsFromPercent, resolveClipAudio, volumePercent } from '../../timeline/clipAudio'
import { previewRatioOf } from '../previewAspectRatios'
import { clampFramingScale, hasFramingBarsChoice, resolveClipFraming } from '../../timeline/clipFraming'
import { FRAMING_SCALE_MIN, FRAMING_SCALE_MAX } from '../../../../electron/shared/agentCapabilities/timelineVisuals'
import { useTimelineSlider } from '../../timeline/timelineGesture'
import { parseTimelineTimecode, timelineSeconds, timelineTimecodePrecise } from '../../timeline/timelineTimecode'
import { pictureRows, type TimelineClip, type TimelineState } from '../../timeline/timelineTypes'
import { useLiveTimelineAgentStep } from '../../timeline/agent/timelineAgentEdits'
import { isClip, lengthOf } from '../../timeline/agent/timelineChanges'
import { layerOf } from '../../timeline/kernel/timelineClips'
import { sourceLeft } from '../../timeline/kernel/timelineGeometry'
import { fullClipName } from '../../timeline/timelineClipFace'
import { useSpokenClipName, useTimelineClipName } from '../../timeline/useTimelineClipName'
import { isPortrait } from '../../timeline/kernel/timelineReading'
import { selectViewedAspect } from '../../timeline/composition'
import { ShotCover } from '../ShotCover'
import { InspectorGroup, InspectorRow } from './InspectorRow'
import { TextClipFields } from './TextClipFields'
import { ClipVersions } from './ClipVersions'
import { textEntryKey } from '../../../design/textEntry'
import { resolveOpenSeams, resolveTimelineTransitionFeedback } from '../../timeline/timelineVisualFeedback'
import type { TimelineSeamSelection } from '../../workbenchStore'

/** 一段时间有多长：写成「2.00 秒」，敲 `0.5` 或 `0:00.50` 都认；按回车或点到别处才算数，认不出就回到原来的数。 */
function SecondsInput({ frames, was = frames, fps, ariaLabel, className, onCommit }: { frames: number; was?: number; fps: number; ariaLabel: string; className?: string; onCommit: (frames: number) => void }): JSX.Element {
  const { t } = useTranslation()
  const inSeconds = (length: number): string => t('timelinePreview.seconds', { value: length ? timelineSeconds(length, fps) : 0 })
  const shown = inSeconds(frames)
  const changed = was !== frames
  return <input
    key={shown} aria-label={ariaLabel} defaultValue={shown} inputMode="decimal"
    title={changed ? t('timelinePreview.previewInspector.was', { value: inSeconds(was) }) : undefined}
    className={cn('h-7 w-0 min-w-0 flex-1 rounded-nomi border-0 px-2.5 text-body-sm tabular-nums outline-none focus:ring-1 focus:ring-nomi-ink-40', changed ? CHANGED_VALUE_TONE : 'bg-nomi-ink-05 text-nomi-ink hover:bg-nomi-ink-10', className)}
    onFocus={(event) => event.currentTarget.select()}
    onKeyDown={(event) => { if (textEntryKey(event) === 'submit') event.currentTarget.blur() }}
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
    <DesignSlider filled aria-label={label} min={FRAMING_SCALE_MIN} max={FRAMING_SCALE_MAX} step={0.05} value={scale} className="flex-1" {...slide} />
    {scale !== 1 || offsetX !== 0 || offsetY !== 0
      ? <WorkbenchIconButton size="sm" className="-mx-2 size-6" icon={<IconArrowBackUp />} label={t('timelinePreview.previewInspector.reset')} onClick={() => setFraming([clip.id], { fit, scale: 1, offsetX: 0, offsetY: 0 })} />
      : null}
    <DesignPercentInput aria-label={label} value={Math.round(scale * 100)} was={was && Math.round(resolveClipFraming(was, aspect).scale * 100)} onCommit={(percent) => setFraming([clip.id], { scale: clampFramingScale(percent / 100) })} />
  </InspectorRow>
}

/** 画面和片子的形状不一样时才有这两行：黑边留着，还是铺满去掉。只改正在看的这种画幅。 */
function ClipBars({ clip }: { clip: TimelineClip }): JSX.Element | null {
  const { t } = useTranslation()
  const aspect = useWorkbenchStore(selectViewedAspect)
  const setFraming = useWorkbenchStore((state) => state.setTimelineClipFraming)
  // 「几镜都这样」只算和它同一排的：叠在上面的图自己有大小和位置，不跟着正片的镜头一起换。
  const shots = useWorkbenchStore((state) => state.timeline.tracks).find((track) => track.clips.some((shot) => shot.id === clip.id))?.clips ?? []
  const { width, height } = previewRatioOf(aspect)
  const { fit } = resolveClipFraming(clip, aspect)
  if (!hasFramingBarsChoice(clip, aspect)) return null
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
            <span className="relative overflow-hidden rounded-sm" style={{ width: frame, height: Math.round(frame * height / width), background: filmFrame.background }}>
              <ShotCover type={clip.type} url={clip.url} thumbnailUrl={clip.thumbnailUrl} fit={value} />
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

/** muteable = 这一行开头带不带静音钮；上面已经问过「声音听谁的」的就不带。 */
function ClipSound({ clip, was, fps, muteable = true }: { clip: TimelineClip; was?: TimelineClip; fps: number; muteable?: boolean }): JSX.Element {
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
      {muteable ? <WorkbenchIconButton size="sm" className="-mx-1.5 size-7 text-nomi-ink-80" aria-pressed={muted} icon={muted ? <IconVolumeOff /> : <IconVolume />} label={t(muted ? 'timelinePreview.unmute' : 'timelinePreview.mute')} onClick={() => setAudio([clip.id], { muted: !muted })} /> : null}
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

/** 主行以外的画面：盖多久、声音听谁的、多大。 */
function LayerClipFields({ clip, was, timeline, over }: { clip: TimelineClip; was?: TimelineClip; timeline: TimelineState; over: boolean }): JSX.Element {
  const { t } = useTranslation()
  const resize = useWorkbenchStore((state) => state.resizeTimelineClip)
  const setAudio = useWorkbenchStore((state) => state.setTimelineClipAudio)
  const fps = timeline.fps || 30, step = Math.max(1, Math.round(fps / 10)), length = lengthOf(clip)
  const row = timeline.tracks.find((track) => track.clips.includes(clip))?.clips ?? []
  const next = row[row.indexOf(clip) + 1], room = Math.min(sourceLeft(clip, 'right'), next ? next.startFrame - clip.endFrame : Infinity)
  // 声音和它一起响的那一镜：主行上和它同时的时间最长的。
  const shared = (shot: TimelineClip) => Math.min(shot.endFrame, clip.endFrame) - Math.max(shot.startFrame, clip.startFrame)
  const shot = [...pictureRows(timeline)[0]?.clips ?? []].sort((left, right) => shared(right) - shared(left))[0]
  const shotName = useTimelineClipName(shot), spoken = useSpokenClipName()
  const { muted } = resolveClipAudio(clip.audio, length)
  const label = t(over ? 'timelinePreview.previewInspector.covers' : 'timelinePreview.previewInspector.duration')
  const sound = t('timelinePreview.previewInspector.sound')
  return <>
    <InspectorRow label={label}>
      <div className="flex min-w-0 flex-1 items-center rounded-nomi bg-nomi-ink-05" data-clip-length="true">
        <WorkbenchIconButton size="sm" className="size-7 text-nomi-ink-80" icon={<IconMinus />} label={t('timelinePreview.previewInspector.shorter')} disabled={length <= step} onClick={() => resize(clip.id, 'right', -step)} />
        <SecondsInput className="text-center" frames={length} was={was && lengthOf(was)} fps={fps} ariaLabel={label} onCommit={(next) => resize(clip.id, 'right', Math.max(1, next) - length)} />
        <WorkbenchIconButton size="sm" className="size-7 text-nomi-ink-80" icon={<IconPlus />} label={room > 0 ? t('timelinePreview.previewInspector.longer') : t(sourceLeft(clip, 'right') > 0 ? 'timelinePreview.previewInspector.nextIsHere' : 'timelineEditor.agentPlan.why_source_end')} disabled={room <= 0} onClick={() => resize(clip.id, 'right', step)} />
      </div>
    </InspectorRow>
    {clip.type !== 'video' ? null : shot && shared(shot) > 0 ? <>
      <InspectorRow label={sound}>
        <NomiSegmented
          ariaLabel={sound} className="flex-1 gap-0.5 p-0.5" itemClassName="min-w-0 truncate text-body-sm"
          value={muted ? 'shot' : 'both'} onChange={(next) => setAudio([clip.id], { muted: next === 'shot' })}
          options={[{ value: 'shot', label: t('timelinePreview.previewInspector.onlyShot', { name: spoken(shotName, true) }) }, { value: 'both', label: t('timelinePreview.previewInspector.bothSounds') }]}
        />
      </InspectorRow>
      {muted ? null : <ClipSound clip={clip} was={was} fps={fps} muteable={false} />}
    </> : <ClipSound clip={clip} was={was} fps={fps} />}
    <ClipSize clip={clip} was={was} />
  </>
}

/** 选中的是哪一段或接缝：竖条的颜色说类型，后面是名字和多长。「×」回到和 Nomi 的对话。 */
function Head({ type, name, hint, seconds, was, onClose }: { type: 'video' | 'image' | 'audio' | 'text' | 'seam'; name: string; hint?: string; seconds: string; was?: string; onClose?: () => void }): JSX.Element {
  const { t } = useTranslation()
  const select = useWorkbenchStore((state) => state.setTimelineSelection)
  return <header className="flex h-12 flex-none items-center gap-2 pl-4 pr-2.5" data-testid="preview-inspector-object" data-object-type={type}>
    <span aria-hidden="true" className={cn('h-4 w-1 flex-none rounded-pill', type === 'audio' ? 'bg-workbench-audio' : type === 'text' ? 'bg-workbench-text' : 'bg-nomi-ink-40')} />
    <h3 className="m-0 truncate text-body font-semibold text-nomi-ink" title={hint ?? name}>{name}</h3>
    {was ? <DesignChangedValue was={was} className="text-body-sm">{seconds}</DesignChangedValue> : <span className="flex-none text-body-sm tabular-nums text-nomi-ink-60">{seconds}</span>}
    <span className="flex-1" />
    <WorkbenchIconButton size="sm" className="text-nomi-ink-80" icon={<IconX />} label={t('timelinePreview.previewInspector.close')} data-inspector-close="true" onClick={onClose ?? (() => select([]))} />
  </header>
}

/** 接缝属性视图：右边直接看两镜自己的画面，三张卡选直接切 / 叠化 / 闪黑；点直接切即移除已有转场。 */
function SeamInspector({ seam, timeline }: { seam: TimelineSeamSelection; timeline: TimelineState }): JSX.Element | null {
  const { t } = useTranslation()
  const selectTimelineSeam = useWorkbenchStore((state) => state.selectTimelineSeam)
  const setTimelineTransition = useWorkbenchStore((state) => state.setTimelineTransition)
  const removeTimelineTransition = useWorkbenchStore((state) => state.removeTimelineTransition)
  const existing = (timeline.transitions ?? []).find((item) => item.fromClipId === seam.fromClipId && item.toClipId === seam.toClipId)
  const [feedback] = resolveTimelineTransitionFeedback(timeline.tracks, [existing ?? { ...seam, type: 'dissolve' }])
  const fromClip = feedback?.from ?? timeline.tracks.flatMap((track) => track.clips).find((clip) => clip.id === seam.fromClipId)
  const toClip = feedback?.to ?? timeline.tracks.flatMap((track) => track.clips).find((clip) => clip.id === seam.toClipId)
  const fromName = useTimelineClipName(fromClip)
  const toName = useTimelineClipName(toClip)
  const spoken = useSpokenClipName()
  if (!feedback || (!fromClip && !toClip && !existing)) return null

  const fps = timeline.fps || 30
  const fromLabel = fromClip ? spoken(fromName, true) : seam.fromClipId
  const toLabel = toClip ? spoken(toName, true) : seam.toClipId
  const activeType: TimelineTransitionType = !existing || existing.type === 'cut' ? 'cut' : existing.type
  const maxFrames = Math.max(1, Math.floor(Math.min((fromClip?.endFrame ?? 1) - (fromClip?.startFrame ?? 0), (toClip?.endFrame ?? 1) - (toClip?.startFrame ?? 0)) - 1))
  const currentDuration = Math.min(maxFrames, Math.max(1, feedback.durationFrames ?? Math.min(15, maxFrames)))
  const row = fromClip ? timeline.tracks.find((track) => track.clips.includes(fromClip)) : undefined
  const applicableSeams = row && activeType !== 'cut'
    ? resolveOpenSeams(row, { type: activeType, durationFrames: currentDuration }).map((item) => ({
      ...item.transition,
      durationFrames: item.durationFrames || undefined,
    }))
    : []

  const choose = (type: TimelineTransitionType) => {
    if (type === 'cut') {
      if (existing) removeTimelineTransition(seam.fromClipId, seam.toClipId)
      return
    }
    setTimelineTransition({ fromClipId: seam.fromClipId, toClipId: seam.toClipId, type, durationFrames: currentDuration })
  }

  return <>
    <Head
      type="seam"
      name={t('timelinePreview.previewInspector.seamTitle', { from: fromLabel, to: toLabel })}
      seconds={t('timelineEditor.transition.pickerTitle')}
      onClose={() => selectTimelineSeam(null)}
    />
    <div key={`${seam.fromClipId}:${seam.toClipId}`} className="min-h-0 flex-1 overflow-y-auto pb-6 text-nomi-ink" data-inspector-fields="true" data-seam-inspector="true">
      {!feedback.connected && feedback.reason ? (
        <div className="flex flex-col gap-3 px-4 pt-2">
          <p className="m-0 text-body-sm text-nomi-ink-60">{t(`timelineEditor.transition.reasons.${feedback.reason}`)}</p>
          {existing ? (
            <WorkbenchButton
              size="sm"
              className="self-start rounded-nomi bg-nomi-ink-10 px-3 text-body-sm"
              data-seam-remove-invalid="true"
              onClick={() => { removeTimelineTransition(seam.fromClipId, seam.toClipId); selectTimelineSeam(null) }}
            >
              {t('timelineEditor.transition.remove')}
            </WorkbenchButton>
          ) : null}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-2.5 px-4 pb-2 pt-1" role="radiogroup" aria-label={t('timelineEditor.transition.pickerTitle')}>
            {TRANSITION_TYPES.map((type) => {
              const active = type === activeType
              return (
                <WorkbenchButton
                  key={type}
                  variant="text"
                  role="radio"
                  aria-checked={active}
                  data-seam-transition-option={type}
                  className={cn(
                    'h-auto flex-col items-stretch gap-1.5 rounded-nomi p-0 text-center text-body-sm hover:bg-transparent active:bg-transparent',
                    active ? 'font-semibold text-nomi-ink' : 'font-normal text-nomi-ink-60 hover:text-nomi-ink',
                  )}
                  onClick={() => choose(type)}
                >
                  <span
                    className={cn(
                      'relative block h-[78px] w-full overflow-hidden rounded-nomi bg-black',
                      active && 'ring-2 ring-nomi-paper shadow-[0_0_0_4px_var(--nomi-ink)]',
                    )}
                    aria-hidden="true"
                  >
                    {fromClip ? (
                      <span
                        className={cn(
                          'absolute inset-y-0 left-0 overflow-hidden',
                          type === 'dissolve' ? 'w-[66%] [mask-image:linear-gradient(90deg,#000_50%,transparent)]' : type === 'fade' ? 'w-1/2 [mask-image:linear-gradient(90deg,#000_20%,transparent)]' : 'w-1/2',
                        )}
                      >
                        <ShotCover type={fromClip.type} url={fromClip.url} thumbnailUrl={fromClip.thumbnailUrl} fit="cover" />
                      </span>
                    ) : null}
                    {toClip ? (
                      <span
                        className={cn(
                          'absolute inset-y-0 overflow-hidden',
                          type === 'dissolve' ? 'left-[34%] w-[66%] [mask-image:linear-gradient(270deg,#000_50%,transparent)]' : type === 'fade' ? 'left-1/2 w-1/2 [mask-image:linear-gradient(270deg,#000_20%,transparent)]' : 'left-1/2 w-1/2',
                        )}
                      >
                        <ShotCover type={toClip.type} url={toClip.url} thumbnailUrl={toClip.thumbnailUrl} fit="cover" />
                      </span>
                    ) : null}
                  </span>
                  <span className="truncate">{t(`timelineEditor.transition.types.${type}`)}</span>
                </WorkbenchButton>
              )
            })}
          </div>
          {activeType !== 'cut' ? (
            <InspectorGroup>
              <InspectorRow label={t('timelineEditor.transition.durationLabel')}>
                <div className="flex min-w-0 flex-1 items-center rounded-nomi bg-nomi-ink-05">
                  <WorkbenchIconButton
                    size="sm"
                    className="size-7 text-nomi-ink-80"
                    icon={<IconMinus />}
                    label={t('timelineEditor.transition.durationShorter')}
                    disabled={currentDuration <= 1}
                    onClick={() => setTimelineTransition({ fromClipId: seam.fromClipId, toClipId: seam.toClipId, type: activeType, durationFrames: Math.max(1, currentDuration - 1) })}
                  />
                  <output aria-label={t('timelineEditor.transition.durationLabel')} className="flex-1 text-center text-body-sm tabular-nums text-nomi-ink">
                    {t('timelinePreview.seconds', { value: timelineSeconds(currentDuration, fps) })}
                  </output>
                  <WorkbenchIconButton
                    size="sm"
                    className="size-7 text-nomi-ink-80"
                    icon={<IconPlus />}
                    label={t('timelineEditor.transition.durationLonger')}
                    disabled={currentDuration >= maxFrames}
                    onClick={() => setTimelineTransition({ fromClipId: seam.fromClipId, toClipId: seam.toClipId, type: activeType, durationFrames: Math.min(maxFrames, currentDuration + 1) })}
                  />
                </div>
              </InspectorRow>
              {applicableSeams.length > 1 ? (
                <div className="flex h-9 items-center pl-16 pr-4">
                  <WorkbenchButton
                    className="h-7 rounded-nomi bg-nomi-ink-10 px-3 text-body-sm"
                    title={t('timelineEditor.context.applyTransitionAll')}
                    data-seam-apply-all="true"
                    onClick={() => setTimelineTransition(applicableSeams)}
                  >
                    {t('timelinePreview.previewInspector.seamAll')}
                  </WorkbenchButton>
                </div>
              ) : null}
            </InspectorGroup>
          ) : null}
        </>
      )}
    </div>
  </>
}

/** 剪辑页右边那张卡，选中一段或接缝时的样子：头和它的属性。没选、选了好几段时什么都不出。 */
export default function PreviewInspector(): JSX.Element | null {
  const { t } = useTranslation()
  const timeline = useWorkbenchStore((state) => state.timeline)
  const selectedSeam = useWorkbenchStore((state) => state.selectedTimelineSeam)
  const selectedId = useWorkbenchStore((state) => state.selectedTimelineClipIds.length === 1 ? state.selectedTimelineClipIds[0] : '')
  const portrait = isPortrait(useWorkbenchStore(selectViewedAspect))
  const clip = React.useMemo(() => timeline.tracks.flatMap((track) => track.clips).find((entry) => entry.id === selectedId), [selectedId, timeline.tracks])
  const text = clip ? undefined : timeline.textClips.find((entry) => entry.id === selectedId)
  const name = useTimelineClipName(clip)
  const step = useLiveTimelineAgentStep()
  if (selectedSeam) return <SeamInspector seam={selectedSeam} timeline={timeline} />
  const target = clip ?? text
  if (!target) return null
  // Nomi 刚改到这一段、还能一下撤掉：改过的数标蓝，原来是多少划掉写在旁边。
  const was = step?.changes.flatMap((change) => change.kind === 'edited' && change.asked && change.now.id === target.id ? [change.was] : [])[0]
  const clipWas = was && isClip(was) ? was : undefined
  const fps = timeline.fps || 30
  const seconds = t('timelinePreview.seconds', { value: timelineSeconds(target.endFrame - target.startFrame, fps) })
  const lengthWas = was && lengthOf(was) !== lengthOf(target) ? timelineSeconds(lengthOf(was), fps) : undefined
  const shot = name.shot ? fullClipName({ ...name, storyboard: '' }) : name.title
  // 不在主行上的画面：盖在上面（正数）还是垫在下面（负数）。
  const layer = clip && clip.type !== 'audio' ? layerOf(timeline, timeline.tracks.find((track) => track.clips.includes(clip))?.id) ?? 0 : 0
  // 字幕和配乐才写这两行；一镜排在第几、多长，时间轴和卡头上都有。
  const when = <InspectorGroup>
    <InspectorRow label={t('timelinePreview.previewInspector.start')}><span className="tabular-nums">{timelineTimecodePrecise(target.startFrame, fps)}</span></InspectorRow>
    <InspectorRow label={t('timelinePreview.previewInspector.duration')}><span className="tabular-nums">{seconds}</span></InspectorRow>
  </InspectorGroup>
  return <>
    {text
      ? <Head type="text" seconds={seconds} was={lengthWas} hint={text.text || t('timelineEditor.textTrack.empty')} name={t(text.style === 'title' ? 'timelinePreview.titleCard' : 'timelinePreview.caption')} />
      : <Head type={clip!.type} seconds={seconds} was={lengthWas} hint={fullClipName(name)} name={clip!.type === 'audio' ? t('timelinePreview.previewInspector.music', { name: name.title || shot }) : layer ? t(layer > 0 ? 'timelinePreview.previewInspector.over' : 'timelinePreview.previewInspector.under', { name: name.title || shot }) : shot} />}
    <div key={target.id} className="min-h-0 flex-1 overflow-y-auto pb-6 text-nomi-ink [mask-image:linear-gradient(#000_calc(100%-26px),transparent)]" data-inspector-fields="true">
      {text ? <TextClipFields clip={text} was={was && !isClip(was) ? was : undefined} portrait={portrait}>{when}</TextClipFields>
        : clip!.type === 'audio' ? <><ClipSound clip={clip!} was={clipWas} fps={fps} />{when}</>
          : layer ? <LayerClipFields clip={clip!} was={clipWas} timeline={timeline} over={layer > 0} />
          : <>
            <ClipVersions clip={clip!} />
            <ClipBars clip={clip!} />
            <ClipSize clip={clip!} was={clipWas} />
            {clip!.type === 'video' ? <InspectorGroup title={t('timelinePreview.previewInspector.ownSound', { name: name.shot || name.title })}><ClipSound clip={clip!} was={clipWas} fps={fps} /></InspectorGroup> : null}
          </>}
    </div>
  </>
}
