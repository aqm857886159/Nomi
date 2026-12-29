import type { ExportSelfCheck, ExportTimeRange } from '../../../electron/shared/contracts/exportTypes'
import i18n from '../../i18n'

const ORIENTATION_KEYS = {
  square: 'timelinePreview.exportCheck.square',
  landscape: 'timelinePreview.exportCheck.landscape',
  portrait: 'timelinePreview.exportCheck.portrait',
} as const

const AUDIO_KEYS = {
  audible: 'timelinePreview.exportCheck.audible',
  silent: 'timelinePreview.exportCheck.silent',
  muted: 'timelinePreview.exportCheck.muted',
  missing: 'timelinePreview.exportCheck.missing',
  noTrack: 'timelinePreview.exportCheck.noTrack',
} as const

const BLACK_KEYS = {
  mostlyBlack: 'timelinePreview.exportCheck.mostlyBlack',
  someBlack: 'timelinePreview.exportCheck.someBlack',
  clear: 'timelinePreview.exportCheck.clear',
} as const

export function exportMarkers(check?: ExportSelfCheck, pictureGaps?: ExportTimeRange[]) {
  if (!check?.contentDecoded || check.black === 'none') return []
  const measured = Array.isArray(check.blackRanges) && check.blackRanges.length > 0
  const ranges = measured ? check.blackRanges : pictureGaps
  if (!Array.isArray(ranges)) return []
  return ranges.flatMap(span => {
    if (!span || !Number.isFinite(span.startSeconds) || !Number.isFinite(span.endSeconds) ||
      !(span.startSeconds >= 0 && span.startSeconds < span.endSeconds && span.endSeconds <= check.durationSeconds)) return []
    return [{
      at: span.startSeconds,
      label: i18n.t(measured ? 'timelinePreview.exportCheck.blackRange' : 'timelinePreview.exportCheck.pictureGap', {
        from: Math.round(span.startSeconds * 100) / 100, to: Math.round(span.endSeconds * 100) / 100,
      }),
    }]
  })
}

/** Only measured facts cross the job boundary. Use the current language even for a reopened job. */
export function exportCheckReceipt(check: ExportSelfCheck): { summary: string; warningCount: number } {
  if (!check.contentDecoded) return { summary: i18n.t('timelinePreview.exportCheck.unreadable'), warningCount: 1 }

  const { width, height, durationSeconds, audio, audioExpected, black } = check
  const orientation = width === height ? 'square' : width > height ? 'landscape' : 'portrait'
  const audioKey = audio === 'present' ? 'audible'
    : audio === 'silent' ? (audioExpected ? 'silent' : 'muted')
      : (audioExpected ? 'missing' : 'noTrack')
  const blackKey = black === 'mostly' ? 'mostlyBlack' : black === 'some' ? 'someBlack' : 'clear'
  const position = exportMarkers(check)[0]?.label
  const facts = i18n.t('timelinePreview.exportCheck.summary', {
    orientation: i18n.t(ORIENTATION_KEYS[orientation]),
    width, height, seconds: Math.round(durationSeconds * 100) / 100,
    audio: i18n.t(AUDIO_KEYS[audioKey]),
    black: position && black === 'some' ? position : [i18n.t(BLACK_KEYS[blackKey]), position].filter(Boolean).join(' · '),
  })
  return {
    summary: `${i18n.t('timelinePreview.exportComplete')} · ${facts}`,
    warningCount: Number(audioExpected && audio !== 'present') + Number(black === 'mostly'),
  }
}
