import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconMinus, IconPlus } from '@tabler/icons-react'
import { DesignSwitch, NomiSelect, WorkbenchButton, WorkbenchIconButton } from '../../../design'
import { useWorkbenchStore } from '../../workbenchStore'
import type { TimelineTextClip } from '../../timeline/timelineTypes'
import { drawTextBox } from '../../timeline/textOverlayCanvas'
import { CAPTION_PRESETS, captionPreset, resolveOverlayTransform } from '../../timeline/textLayout'
import { TEXT_FONTS, DEFAULT_TEXT_FONT_ID, type TextFontId } from '../../timeline/textFonts'
import { SCALE_MIN, SCALE_MAX } from '../../timeline/overlayTransform'

const row = 'flex items-center justify-between gap-2 text-caption text-[var(--workbench-muted)]'

function PercentInput({ value, label, commit }: { value: number; label: string; commit: (value: number) => void }): JSX.Element {
  const pct = Math.round(value * 100)
  return <span className="flex items-center gap-1">
    <input key={pct} className="h-6 w-[42px] rounded-[var(--nomi-radius-sm)] border border-[var(--workbench-border)] bg-[var(--nomi-paper)] text-center text-micro font-bold tabular-nums text-[var(--workbench-ink)]"
      inputMode="numeric" aria-label={label} defaultValue={pct}
      onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
      onBlur={({ currentTarget: input }) => {
        const next = /^\d+$/.test(input.value) ? Number(input.value) : pct
        input.value = String(pct)
        if (Number.isFinite(next) && next !== pct) commit(next / 100)
      }} />%
  </span>
}

export function TextClipFields({ clip, portrait, single = false }: { clip: TimelineTextClip; portrait: boolean; single?: boolean }): JSX.Element {
  const { t } = useTranslation()
  const [applyToAll, setAll] = React.useState(!single)
  const update = useWorkbenchStore(state => state.updateCaptions)
  const caption = clip.style === 'caption'
  const preset = captionPreset(clip)
  const sample = t('timelinePreview.textStyle.sample')
  const { scale, position } = resolveOverlayTransform(clip, portrait)
  const updateTransform = useWorkbenchStore((state) => state.updateTimelineTextClipTransform)
  const updateFont = useWorkbenchStore((state) => state.updateTimelineTextClipFont)
  const applyScale = (next: number) => {
    const value = Math.min(SCALE_MAX, Math.max(SCALE_MIN, next))
    if (caption) update(clip.id, applyToAll, { scale: value })
    else updateTransform(clip.id, { scale: value })
  }

  return (
    <>
      {caption && <div className="grid grid-cols-5 gap-1">
        {CAPTION_PRESETS.map(({ preset: id }, index) => (
          <WorkbenchButton key={id} type="button" variant="text" aria-label={`${sample} 0${index + 1}`} aria-pressed={preset.preset === id}
            className="flex h-9 items-center justify-center rounded-[var(--nomi-radius-sm)] bg-nomi-ink-10 hover:bg-nomi-ink-20 aria-pressed:bg-nomi-ink-40"
            onClick={() => update(clip.id, applyToAll, { preset: id })}>
            <canvas width={112} height={96} className="w-full max-w-10" ref={node => {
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
      </div>}
      <label className={row}>
        <span>{t('timelinePreview.textStyle.size')}</span>
        <span className="flex items-center gap-1">
          <WorkbenchIconButton className="h-6 w-6" label={t('timelinePreview.textStyle.decrease')} icon={<IconMinus size={13} />} onClick={() => applyScale(scale - 0.1)} />
          <PercentInput label={t('timelinePreview.textStyle.percentage')} value={scale} commit={applyScale} />
          <WorkbenchIconButton className="h-6 w-6" label={t('timelinePreview.textStyle.increase')} icon={<IconPlus size={13} />} onClick={() => applyScale(scale + 0.1)} />
        </span>
      </label>
      <label className={row}>
        <span>{t('timelinePreview.textStyle.font')}</span>
        <NomiSelect
          ariaLabel={t('timelinePreview.textStyle.font')}
          size="xs"
          value={clip.fontFamily ?? DEFAULT_TEXT_FONT_ID}
          options={TEXT_FONTS.map((font) => ({
            value: font.id,
            label: t(`timelinePreview.textStyle.fonts.${font.id}` as 'timelinePreview.textStyle.fonts.default'),
          }))}
          onChange={(value) => {
            if (caption) update(clip.id, applyToAll, { fontFamily: value as TextFontId })
            else updateFont(clip.id, value as TextFontId)
          }}
        />
      </label>
      {caption && <>
        <label className={row}>{t('timelinePreview.textStyle.color')}
          <input type="color" className="h-6 w-12 cursor-pointer appearance-none border-0 bg-transparent p-0 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-[var(--nomi-radius-sm)] [&::-webkit-color-swatch]:border [&::-webkit-color-swatch]:border-solid [&::-webkit-color-swatch]:border-[var(--workbench-border)]" value={clip.look?.color ?? preset.color}
            onChange={event => update(clip.id, applyToAll, { color: event.currentTarget.value })} />
        </label>
        <label className={row}>{t('timelinePreview.textStyle.position')}
          <PercentInput label={t('timelinePreview.textStyle.position')} value={position.y} commit={y => update(clip.id, applyToAll, { y: Math.min(1, y) })} />
        </label>
        <div className={row}>{t('timelinePreview.textStyle.all')}
          <DesignSwitch color="gray" size="xs" aria-label={t('timelinePreview.textStyle.all')} checked={applyToAll} onChange={e => setAll(e.currentTarget.checked)} />
        </div>
      </>}
    </>
  )
}

