import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { CHANGED_VALUE_TONE, DesignPercentInput, DesignSlider, DesignSwitch, WorkbenchButton } from '../../../design'
import { cn } from '../../../utils/cn'
import { useWorkbenchStore } from '../../workbenchStore'
import type { TimelineTextClip } from '../../timeline/timelineTypes'
import { drawTextBox } from '../../timeline/textOverlayCanvas'
import { CAPTION_PRESETS, captionPreset, resolveOverlayTransform } from '../../timeline/textLayout'
import { TEXT_FONTS, DEFAULT_TEXT_FONT_ID } from '../../timeline/textFonts'
import { clampScale } from '../../timeline/overlayTransform'
import { OVERLAY_SCALE_MIN, OVERLAY_SCALE_MAX } from '../../../../electron/shared/agentCapabilities/timelineVisuals'
import { useTimelineSlider } from '../../timeline/timelineGesture'
import { InspectorGroup, InspectorRow } from './InspectorRow'
import { textEntryKey } from '../../../design/textEntry'

/** 只有西文字形的那款拿它当字样，哪种界面语言都一样。 */
const LATIN_GLYPH = 'Aa'

/** 这句写的什么。回车、点「改好了」、点到别处、转去选别的，都算改好；按 Esc 不要刚打的。 */
function Words({ clip, was }: { clip: TimelineTextClip; was?: string }): JSX.Element {
  const { t } = useTranslation()
  const [draft, setDraft] = React.useState<string | null>(null)
  const typed = React.useRef<string | null>(null)
  const write = (next: string | null): void => { typed.current = next; setDraft(next) }
  const keep = React.useCallback(() => {
    const next = typed.current?.trim()
    typed.current = null
    if (next && next !== clip.text) useWorkbenchStore.getState().updateTimelineTextClip(clip.id, next)
  }, [clip.id, clip.text])
  const keepRef = React.useRef(keep)
  React.useEffect(() => { keepRef.current = keep }, [keep])
  React.useEffect(() => () => keepRef.current(), [])
  return <div className="group/words relative mx-4 mb-3 mt-1">
    <textarea
      aria-label={t('timelinePreview.textStyle.words')} data-inspector-words="true" value={draft ?? clip.text} placeholder={t('timelineEditor.textTrack.empty')}
      title={was ? t('timelinePreview.previewInspector.was', { value: was }) : undefined}
      className={cn('block h-[84px] w-full resize-none rounded-panel border-0 px-3.5 py-3 pb-8 text-title leading-6 shadow-[inset_0_0_0_1px_var(--nomi-ink-20)] outline-none focus:shadow-[inset_0_0_0_1.5px_var(--nomi-ink-40)]', was ? CHANGED_VALUE_TONE : 'bg-nomi-paper text-nomi-ink')}
      onChange={(event) => write(event.currentTarget.value)}
      onBlur={() => { keep(); setDraft(null) }}
      onKeyDown={(event) => {
        event.stopPropagation()
        const key = textEntryKey(event)
        if (key === 'cancel') write(null)
        else if (key !== 'submit' || event.shiftKey) return
        event.preventDefault()
        event.currentTarget.blur()
      }}
    />
    <WorkbenchButton className="invisible absolute bottom-2 right-2 h-7 rounded-nomi-sm bg-nomi-ink-10 px-2.5 text-body-sm font-semibold group-focus-within/words:visible">{t('timelinePreview.textStyle.done')}</WorkbenchButton>
  </div>
}

export function TextClipFields({ clip, was, portrait, children }: { clip: TimelineTextClip; was?: TimelineTextClip; portrait: boolean; children: React.ReactNode }): JSX.Element {
  const { t } = useTranslation()
  const [applyToAll, setAll] = React.useState(false)
  const updateCaptions = useWorkbenchStore((state) => state.updateCaptions)
  const updateTransform = useWorkbenchStore((state) => state.updateTimelineTextClipTransform)
  const updateFont = useWorkbenchStore((state) => state.updateTimelineTextClipFont)
  const caption = clip.style === 'caption'
  const preset = captionPreset(clip)
  const { scale, position } = resolveOverlayTransform(clip, portrait)
  const before = was && resolveOverlayTransform(was, portrait)
  const setScale = (next: number): void => {
    if (caption) updateCaptions(clip.id, applyToAll, { scale: clampScale(next) })
    else updateTransform(clip.id, { scale: next })
  }
  const slide = useTimelineSlider(setScale)
  const size = t('timelinePreview.textStyle.size')
  const all = t('timelinePreview.textStyle.all')
  const sample = t('timelinePreview.textStyle.sample')
  const colorLabel = t('timelinePreview.textStyle.color')
  // 标题和字幕同一行控件；标题只改自己（「所有字幕」的开关状态不带过来）。
  const colorRow = <InspectorRow label={colorLabel} end>
    <input type="color" aria-label={colorLabel} className="h-6 w-12 cursor-pointer appearance-none border-0 bg-transparent p-0 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-nomi-sm [&::-webkit-color-swatch]:border [&::-webkit-color-swatch]:border-solid [&::-webkit-color-swatch]:border-nomi-ink-20" value={clip.look?.color ?? preset.color}
      onChange={(event) => updateCaptions(clip.id, caption && applyToAll, { color: event.currentTarget.value })} />
  </InspectorRow>
  return <>
    <Words clip={clip} was={was && was.text !== clip.text ? was.text : undefined} />
    <div className="grid grid-cols-5 gap-1.5 px-4 pb-2" role="group" aria-label={t('timelinePreview.textStyle.font')}>
      {TEXT_FONTS.map(({ id, stack }) => {
        const picked = (clip.fontFamily ?? DEFAULT_TEXT_FONT_ID) === id
        return <WorkbenchButton key={id} variant="text" aria-pressed={picked} data-text-font={id}
          className={cn('h-[60px] min-w-0 flex-col gap-0 rounded-nomi font-normal text-nomi-ink', picked ? 'bg-nomi-paper shadow-[inset_0_0_0_2px_var(--nomi-ink)]' : 'bg-nomi-ink-05 hover:bg-nomi-ink-10')}
          onClick={() => { if (caption) updateCaptions(clip.id, applyToAll, { fontFamily: id }); else updateFont(clip.id, id) }}
        >
          <span className="text-h2 font-medium leading-[26px]" style={{ fontFamily: stack }}>{id === 'serif-en' ? LATIN_GLYPH : t('timelinePreview.textStyle.glyph')}</span>
          <span className={cn('max-w-full truncate text-caption leading-4', !picked && 'text-nomi-ink-60')}>{t(`timelinePreview.textStyle.fonts.${id}`)}</span>
        </WorkbenchButton>
      })}
    </div>
    <InspectorRow label={size}>
      <DesignSlider filled aria-label={size} min={OVERLAY_SCALE_MIN} max={OVERLAY_SCALE_MAX} step={0.05} value={scale} className="flex-1" {...slide} />
      <DesignPercentInput aria-label={size} value={Math.round(scale * 100)} was={before && Math.round(before.scale * 100)} onCommit={(percent) => setScale(percent / 100)} />
    </InspectorRow>
    {caption ? <InspectorRow label={all} end>
      <DesignSwitch color="gray" size="xs" aria-label={all} checked={applyToAll} onChange={(event) => setAll(event.currentTarget.checked)} />
    </InspectorRow> : colorRow}
    {children}
    {caption ? <InspectorGroup title={t('timelinePreview.textStyle.look')}>
      <div className="grid grid-cols-5 gap-1.5 px-4 py-1.5">
        {CAPTION_PRESETS.map(({ preset: id }, index) => (
          <WorkbenchButton key={id} type="button" variant="text" aria-label={`${sample} 0${index + 1}`} aria-pressed={preset.preset === id}
            className="flex h-10 items-center justify-center rounded-nomi bg-nomi-ink-10 hover:bg-nomi-ink-20 aria-pressed:bg-nomi-ink-40"
            onClick={() => updateCaptions(clip.id, applyToAll, { preset: id })}>
            <canvas width={112} height={96} className="w-full max-w-10" ref={(node) => {
              const ctx = node?.getContext('2d')
              if (!ctx) return
              ctx.clearRect(0, 0, 112, 96)
              ctx.save()
              ctx.translate(-34, -12)
              drawTextBox(ctx, { ...clip, look: { preset: id }, fontFamily: undefined, text: sample, scale: id === 'legacy-bar' ? 4 : 5, position: { x: 0.5, y: 0.5 } }, 180, 120)
              ctx.restore()
            }} />
          </WorkbenchButton>
        ))}
      </div>
      {colorRow}
      <InspectorRow label={t('timelinePreview.textStyle.position')} end>
        <DesignPercentInput aria-label={t('timelinePreview.textStyle.position')} value={Math.round(position.y * 100)} was={before && Math.round(before.position.y * 100)} onCommit={(percent) => updateCaptions(clip.id, applyToAll, { y: Math.min(1, percent / 100) })} />
      </InspectorRow>
    </InspectorGroup> : null}
  </>
}
