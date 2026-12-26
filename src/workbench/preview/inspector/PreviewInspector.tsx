import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconAdjustments, IconChevronDown, IconMovie, IconMusic, IconPhoto, IconSubtitles } from '@tabler/icons-react'
import { DesignNumberInput, DesignSlider, DesignSwitch, DesignTextInput, NomiSegmented, NomiSelect, WorkbenchButton, WorkbenchIconButton } from '../../../design'
import { cn } from '../../../utils/cn'
import { useWorkbenchStore } from '../../workbenchStore'
import { MAX_CLIP_GAIN_DB, MIN_CLIP_GAIN_DB, resolveClipAudio, resolveClipsMaxGainDb } from '../../timeline/clipAudio'
import { resolveClipFraming, usesAutomaticFit } from '../../timeline/clipFraming'
import { useTimelineEditSession } from '../../timeline/timelineGesture'
import { computeTimelineDuration } from '../../timeline/timelineMath'
// 时码只有一份实现（合同 §2.8：用户读时码和秒）。本文件原来自带第三份手抄的 MM:SS，
// 于是同一个起点在属性面板和计划摘要里读出两个不一样的数。
import { parseTimelineTimecode, timelineTimecodePrecise } from '../../timeline/timelineTimecode'
import type { TimelineState } from '../../timeline/timelineTypes'
import { TextClipFields } from './TextClipFields'
import { ClipTransitionFields } from './ClipTransitionFields'
import { PanelRail } from '../PanelRail'
import { isPortrait } from '../../timeline/kernel/timelineReading'
import { PREVIEW_RATIOS } from '../previewAspectRatios'
import { selectViewedAspect, selectCompositionQuality, selectCompositionResolution } from '../../timeline/composition'
import type { PreviewAspectRatio } from '../../workbenchTypes'

function Section({ title, children, defaultOpen = true }: { title: string; children: React.ReactNode; defaultOpen?: boolean }): JSX.Element {
  const [open, setOpen] = React.useState(defaultOpen)
  return <section className="border-b border-[var(--workbench-border)] py-2">
    <button type="button" className="flex w-full items-center justify-between px-3 py-1 text-left text-caption font-semibold text-[var(--workbench-ink)]" aria-expanded={open} onClick={() => setOpen(!open)}><span>{title}</span><IconChevronDown size={14} className={cn('transition-transform', !open && '-rotate-90')} /></button>
    {open ? <div className="space-y-2 px-3 pt-2">{children}</div> : null}
  </section>
}

// 属性栏最窄 200（panelLayout EDITING_PANEL_BOUNDS.inspector.min，1440 开着 Nomi 时就是这个宽）。
// 名字不折行，占它自己那么宽；剩下的都给控件，不够时先缩滑杆——读数、输入框、下拉不被裁。
function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }): JSX.Element {
  return <div className="grid grid-cols-[max-content_minmax(0,1fr)] items-center gap-2 text-caption text-[var(--workbench-muted)]" title={hint}><span className="whitespace-nowrap">{label}</span><span className="flex min-w-0 items-center justify-end gap-1">{children}</span></div>
}

/** 改时间轴内容的滑块：按住拖一次算一步撤销。 */
function TimelineSlider({ onChange, ...props }: Omit<React.ComponentProps<typeof DesignSlider>, 'onPointerDown' | 'onChange' | 'onChangeEnd'> & { onChange: (value: number) => void }): JSX.Element {
  const startEditSession = useTimelineEditSession()
  // 滑杆的数晚一帧才到。松手那一刻已经记好撤销，拖过之后再来的那一下就不收，不然会多出一步；按了 Esc 则一直不收到松手为止。
  const press = React.useRef<'idle' | 'pressed' | 'moved' | 'closed'>('idle')
  return (
    <DesignSlider
      {...props}
      onPointerDown={(event) => {
        press.current = 'pressed'
        startEditSession({
          event,
          fromPress: true,
          onCancel: () => { press.current = 'closed' },
          onEnd: () => { press.current = press.current === 'pressed' ? 'idle' : 'closed' },
        })
      }}
      onChange={(value) => {
        if (press.current === 'closed') return
        if (press.current === 'pressed') press.current = 'moved'
        onChange(value)
      }}
      onChangeEnd={() => { requestAnimationFrame(() => { if (press.current === 'closed') press.current = 'idle' }) }}
    />
  )
}

function InspectorNumberInput({
  value,
  min,
  max,
  step = 1,
  ariaLabel,
  className,
  onCommit,
}: {
  value: number
  min: number
  max?: number
  step?: number
  ariaLabel: string
  className?: string
  onCommit: (next: number) => void
}): JSX.Element {
  const [draft, setDraft] = React.useState<string | number>(value)
  React.useEffect(() => { setDraft(value) }, [value])
  return (
    <DesignNumberInput
      value={draft}
      min={min}
      max={max}
      step={step}
      allowDecimal={false}
      clampBehavior="blur"
      hideControls
      size="xs"
      aria-label={ariaLabel}
      className={className}
      classNames={{ input: 'text-right text-micro tabular-nums' }}
      styles={{ input: { height: 24, minHeight: 24, paddingInline: 6 } }}
      onChange={(next) => {
        setDraft(next)
        if (typeof next === 'number' && Number.isFinite(next) && next >= min && (max === undefined || next <= max)) {
          onCommit(next)
        }
      }}
      onBlur={() => {
        const numeric = typeof draft === 'number' ? draft : Number(draft)
        if (!Number.isFinite(numeric)) {
          setDraft(value)
          return
        }
        const clamped = Math.max(min, max === undefined ? numeric : Math.min(max, numeric))
        setDraft(clamped)
        if (clamped !== value) onCommit(clamped)
      }}
    />
  )
}

/** 能改的时长：写成 `0:00.50`，直接敲 `0.5` 也认；按回车或点到别处才算数，认不出就回到原来的数。 */
function InspectorTimeInput({ frames, fps, ariaLabel, onCommit }: { frames: number; fps: number; ariaLabel: string; onCommit: (frames: number) => void }): JSX.Element {
  const shown = timelineTimecodePrecise(frames, fps)
  const [draft, setDraft] = React.useState(shown)
  React.useEffect(() => { setDraft(shown) }, [shown])
  return (
    <DesignTextInput
      value={draft}
      size="xs"
      aria-label={ariaLabel}
      className="w-16"
      classNames={{ input: 'text-right text-micro tabular-nums' }}
      styles={{ input: { height: 24, minHeight: 24, paddingInline: 6 } }}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }}
      onBlur={() => {
        const next = parseTimelineTimecode(draft, fps)
        setDraft(shown)
        if (next !== null && next !== frames) onCommit(next)
      }}
    />
  )
}

function TypeIcon({ type }: { type: 'video' | 'image' | 'audio' | 'text' }): JSX.Element {
  if (type === 'video') return <IconMovie size={16} />
  if (type === 'image') return <IconPhoto size={16} />
  if (type === 'audio') return <IconMusic size={16} />
  return <IconSubtitles size={16} />
}

export type PreviewInspectorProps = {
  timeline: TimelineState
  /** 画收起条还是展开内容——按本栏此刻的真实宽度定（PreviewWorkspace），不读存档开关。 */
  collapsed: boolean
  onExpand: () => void
  onCollapse: () => void
}

export default function PreviewInspector({ timeline, collapsed, onExpand, onCollapse }: PreviewInspectorProps): JSX.Element {
  const { t } = useTranslation()
  const aspectRatio = useWorkbenchStore(selectViewedAspect)
  const setAspectRatio = useWorkbenchStore((state) => state.setCompositionAspect)
  const viewAspectRatio = useWorkbenchStore((state) => state.viewCompositionAspect)
  const selectedIds = useWorkbenchStore((state) => state.selectedTimelineClipIds)
  const setFraming = useWorkbenchStore((state) => state.setTimelineClipFraming)
  const setAudio = useWorkbenchStore((state) => state.setTimelineClipAudio)
  const shiftAudioGain = useWorkbenchStore((state) => state.shiftTimelineClipAudioGain)
  const exportResolution = useWorkbenchStore(selectCompositionResolution)
  const exportQuality = useWorkbenchStore(selectCompositionQuality)
  const setCompositionResolution = useWorkbenchStore((state) => state.setCompositionResolution)
  const setCompositionQuality = useWorkbenchStore((state) => state.setCompositionQuality)
  const clip = React.useMemo(() => timeline.tracks.flatMap((track) => track.clips).find((entry) => selectedIds.includes(entry.id)) ?? null, [selectedIds, timeline])
  const textClip = clip ? null : timeline.textClips.find((entry) => selectedIds.includes(entry.id)) ?? null
  const firstCaption = timeline.textClips.find(entry => entry.style === 'caption')
  const portrait = isPortrait(aspectRatio)
  const objectType: 'video' | 'image' | 'audio' | 'text' | null = textClip ? 'text' : clip ? clip.type : null
  const framing = resolveClipFraming(clip ?? undefined, aspectRatio)
  const audio = resolveClipAudio(clip?.audio, clip ? clip.endFrame - clip.startFrame : 0)
  const fps = timeline.fps || 30
  const target = textClip ?? clip
  const objectName = target ? (clip?.label || textClip?.text || '') : t('timelinePreview.previewInspector.wholeFilm')
  const objectKind = objectType
    ? t(({ video: 'timelinePreview.previewInspector.types.video', image: 'timelinePreview.previewInspector.types.image', audio: 'timelinePreview.previewInspector.types.audio', text: 'timelinePreview.previewInspector.types.text' } as const)[objectType])
    : t('timelinePreview.previewInspector.project')
  // 「整体音量」按相对 dB 差值调整所有音频轨片段的 clip.audio.gainDb（锚点为最响一段，
  // 手势内基于 gestureBase() 重算以保留触底拉回后的相对差）。空轨时明着禁用并说明为什么。
  const audioClips = React.useMemo(
    () => timeline.tracks.filter((track) => track.type === 'audio').flatMap((track) => track.clips),
    [timeline],
  )
  const overallGainDb = Math.round(resolveClipsMaxGainDb(audioClips))
  const durationFrames = target ? target.endFrame - target.startFrame : computeTimelineDuration(timeline)
  // 收起态与素材栏共用同一个 PanelRail：宽度由面板系统的 collapsedSize 决定，组件里不再各写一个 w-8。
  if (collapsed) return <PanelRail icon={<IconAdjustments size={16} />} label={t('timelinePreview.previewInspector.railLabel')} title={t('timelinePreview.previewInspector.expand')} horizontalLabel onClick={onExpand} />
  return <aside className="flex h-full min-w-0 flex-col overflow-y-auto border-l border-[var(--workbench-border)] bg-[var(--workbench-surface)]" aria-label={t('timelinePreview.previewInspector.aria')}>
    <header className="flex h-10 flex-none items-center justify-between border-b border-[var(--workbench-border)] px-3"><div className="flex items-center gap-2 text-body-sm font-semibold"><IconAdjustments size={16} />{t('timelinePreview.previewInspector.title')}</div><WorkbenchIconButton label={t('timelinePreview.previewInspector.collapse')} title={t('timelinePreview.previewInspector.collapse')} icon={<IconChevronDown size={16} />} onClick={onCollapse} /></header>
    <div className="min-h-0 flex-1 overflow-y-auto">
      {/* 类型色条用**现役轨道色相**：视频 = --workbench-video，字幕 = --workbench-text，
          图片与整片 = --workbench-accent（图片轨的点就是 accent，没有 --workbench-image 这个 token）。 */}
      <div className="flex items-center gap-2 border-b border-[var(--workbench-border)] px-3 py-2" data-testid="preview-inspector-object" data-object-type={objectType ?? 'film'}>
        <span className={cn('h-6 w-1 rounded-pill', objectType === 'video' ? 'bg-[var(--workbench-video)]' : objectType === 'audio' ? 'bg-[var(--workbench-audio)]' : objectType === 'text' ? 'bg-[var(--workbench-text)]' : 'bg-[var(--workbench-accent)]')} />
        {objectType ? <TypeIcon type={objectType} /> : <IconMusic size={16} />}
        {/* 「对象名 + 类型·时长」（合同 §2.3）。整片态的类型写「项目」而不是再写一遍「整片」——
            名字已经是「整片」了，副行重复一次是白噪音；时长给整条时间轴的长度，比一个死词有用。 */}
        <div className="min-w-0">
          <div className="truncate text-caption font-semibold">{objectName}</div>
          <div className="text-micro text-[var(--workbench-muted)]">{objectKind} · {timelineTimecodePrecise(durationFrames, fps)}</div>
        </div>
      </div>
      {!objectType ? <>
        <Section title={t('timelinePreview.previewInspector.groups.display')}><Field label={t('timelinePreview.previewInspector.aspectRatio')}><NomiSelect ariaLabel={t('timelinePreview.previewInspector.aspectRatio')} size="xs" value={aspectRatio} options={PREVIEW_RATIOS.map((ratio) => ({ value: ratio.value, label: ratio.label }))} onChange={(value) => (timeline.aspects?.includes(value as PreviewAspectRatio) ? viewAspectRatio : setAspectRatio)(value as PreviewAspectRatio)} /></Field></Section>
        <Section title={t('timelinePreview.previewInspector.groups.export')}><Field label={t('timelinePreview.previewInspector.resolution')}><NomiSelect ariaLabel={t('timelinePreview.previewInspector.resolution')} size="xs" value={exportResolution} options={[{ value: '720p', label: '720p' }, { value: '1080p', label: '1080p' }]} onChange={(value) => setCompositionResolution(value as '720p' | '1080p')} /></Field><Field label={t('timelinePreview.previewInspector.quality')}><NomiSelect ariaLabel={t('timelinePreview.previewInspector.quality')} size="xs" value={exportQuality} options={[{ value: 'small', label: t('timelinePreview.previewInspector.qualities.small') }, { value: 'standard', label: t('timelinePreview.previewInspector.qualities.standard') }, { value: 'high', label: t('timelinePreview.previewInspector.qualities.high') }]} onChange={(value) => setCompositionQuality(value as 'small' | 'standard' | 'high')} /></Field></Section>
        <Section title={t('timelinePreview.previewInspector.groups.audio')}><Field label={t('timelinePreview.previewInspector.overallVolume')} hint={audioClips.length ? undefined : t('timelinePreview.previewInspector.overallVolumeEmpty')}><TimelineSlider aria-label={t('timelinePreview.previewInspector.overallVolume')} min={MIN_CLIP_GAIN_DB} max={MAX_CLIP_GAIN_DB} step={1} value={overallGainDb} disabled={audioClips.length === 0} title={audioClips.length ? undefined : t('timelinePreview.previewInspector.overallVolumeEmpty')} className="w-24" data-inspector-music-volume="true" onChange={(gainDb) => shiftAudioGain(audioClips.map((entry) => entry.id), gainDb)} /><span className="w-10 flex-none text-right tabular-nums">{t('timelinePreview.previewInspector.decibels', { value: overallGainDb })}</span></Field></Section>
        {firstCaption && <Section title={t('timelinePreview.textStyle.captions')}>
          <TextClipFields key="film" clip={firstCaption} portrait={portrait} />
        </Section>}
      </> : objectType === 'text' && textClip ? <>
        <Section title={t('timelinePreview.previewInspector.groups.text')}><TextClipFields key={`${textClip.id}-${selectedIds.length === 1}`} clip={textClip} portrait={portrait} single={selectedIds.length === 1} /></Section>
        <Section title={t('timelinePreview.previewInspector.groups.time')}><Field label={t('timelinePreview.previewInspector.start')}><span className="tabular-nums">{timelineTimecodePrecise(textClip.startFrame, fps)}</span></Field><Field label={t('timelinePreview.previewInspector.duration')}><span className="tabular-nums">{timelineTimecodePrecise(textClip.endFrame - textClip.startFrame, fps)}</span></Field></Section>
      </> : clip ? <>
        {clip.type !== 'audio' ? (
          <Section title={t('timelinePreview.previewInspector.groups.display')}>
            <Field label={t('timelinePreview.previewInspector.fit')}>
              <NomiSegmented
                ariaLabel={t('timelinePreview.previewInspector.fit')}
                density="compact"
                fit="content"
                className="gap-0.5 p-0.5"
                itemClassName="px-2 py-0.5 text-micro"
                value={framing.fit}
                allowReselect={usesAutomaticFit(clip, aspectRatio)}
                options={[
                  { value: 'contain', label: t('timelinePreview.contain') },
                  { value: 'cover', label: t('timelinePreview.cover') },
                ]}
                onChange={(value) => setFraming(clip.id, { fit: value as 'contain' | 'cover' })}
              />
            </Field>
            <Field label={t('timelinePreview.previewInspector.scale')}>
              <TimelineSlider aria-label={t('timelinePreview.previewInspector.scale')} min={0.5} max={3} step={0.05} value={framing.scale} className="w-20" onChange={(scale) => setFraming(clip.id, { scale })} />
              <span className="w-10 flex-none text-right tabular-nums">{Math.round(framing.scale * 100)}%</span>
            </Field>
            <Field label={t('timelinePreview.previewInspector.reset')}>
              <WorkbenchButton className="h-6 px-2 text-micro" onClick={() => setFraming(clip.id, { fit: 'contain', scale: 1, offsetX: 0, offsetY: 0 })}>{t('timelinePreview.previewInspector.reset')}</WorkbenchButton>
            </Field>
          </Section>
        ) : null}
        <Section title={t('timelinePreview.previewInspector.groups.time')}><Field label={t('timelinePreview.previewInspector.start')}><span className="tabular-nums">{timelineTimecodePrecise(clip.startFrame, fps)}</span></Field><Field label={t('timelinePreview.previewInspector.duration')}><span className="tabular-nums">{timelineTimecodePrecise(clip.endFrame - clip.startFrame, fps)}</span></Field>{clip.type !== 'image' && (clip.offsetStartFrame > 0 || clip.offsetEndFrame > 0) ? <Field label={t('timelinePreview.previewInspector.sourceWindow')}><span className="tabular-nums text-micro" data-inspector-source-window="true">{timelineTimecodePrecise(clip.offsetStartFrame, fps)} – {timelineTimecodePrecise(clip.frameCount - clip.offsetEndFrame, fps)}</span></Field> : null}</Section>
        {clip.type !== 'image' ? (
          <Section title={t('timelinePreview.previewInspector.groups.audio')}>
            <Field label={t('timelinePreview.previewInspector.volumeDb')}>
              <TimelineSlider aria-label={t('timelinePreview.previewInspector.volumeDb')} min={-60} max={0} step={1} value={audio.gainDb} className="w-20" onChange={(gainDb) => setAudio([clip.id], { gainDb })} />
              <InspectorNumberInput
                value={audio.gainDb}
                min={-60}
                max={0}
                step={1}
                ariaLabel={t('timelinePreview.previewInspector.volumeDbInput')}
                className="w-12 flex-none"
                onCommit={(gainDb) => setAudio([clip.id], { gainDb })}
              />
            </Field>
            <Field label={t('timelinePreview.previewInspector.muted')}>
              <DesignSwitch
                size="xs"
                checked={audio.muted}
                aria-label={t('timelinePreview.previewInspector.muted')}
                onChange={(event) => setAudio([clip.id], { muted: event.currentTarget.checked })}
              />
            </Field>
            <Field label={t('timelinePreview.previewInspector.fadeIn')}>
              <InspectorTimeInput frames={audio.fadeInFrames} fps={fps} ariaLabel={t('timelinePreview.previewInspector.fadeIn')} onCommit={(fadeInFrames) => setAudio([clip.id], { fadeInFrames })} />
            </Field>
            <Field label={t('timelinePreview.previewInspector.fadeOut')}>
              <InspectorTimeInput frames={audio.fadeOutFrames} fps={fps} ariaLabel={t('timelinePreview.previewInspector.fadeOut')} onCommit={(fadeOutFrames) => setAudio([clip.id], { fadeOutFrames })} />
            </Field>
          </Section>
        ) : null}
        {clip.type !== 'audio' ? <Section title={t('timelinePreview.previewInspector.groups.transition')}><ClipTransitionFields clip={clip} timeline={timeline} /></Section> : null}
      </> : null}
    </div>
  </aside>
}
