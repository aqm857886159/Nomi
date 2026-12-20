import type { ExportSelfCheck } from '../../../electron/shared/contracts/exportTypes'
import i18n from '../../i18n'

/** Only measured facts cross the job boundary. Use the current language even for a reopened job. */
export function exportCheckReceipt(check: ExportSelfCheck): { summary: string; warningCount: number } {
  if (!check.contentDecoded) return { summary: i18n.t('timelinePreview.exportCheck.unreadable'), warningCount: 1 }

  const { width, height, durationSeconds, audio, audioExpected, black } = check
  const orientation = width === height ? 'square' : width > height ? 'landscape' : 'portrait'
  const audioKey = audio === 'present' ? 'audible'
    : audio === 'silent' ? (audioExpected ? 'silent' : 'muted')
      : (audioExpected ? 'missing' : 'noTrack')
  const blackKey = black === 'mostly' ? 'mostlyBlack' : black === 'some' ? 'someBlack' : 'clear'
  const facts = i18n.t('timelinePreview.exportCheck.summary', {
    orientation: i18n.t(`timelinePreview.exportCheck.${orientation}`),
    width, height, seconds: Math.round(durationSeconds * 100) / 100,
    audio: i18n.t(`timelinePreview.exportCheck.${audioKey}`),
    black: i18n.t(`timelinePreview.exportCheck.${blackKey}`),
  })
  return {
    summary: `${i18n.t('timelinePreview.exportComplete')} · ${facts}`,
    warningCount: Number(audioExpected && audio !== 'present') + Number(black === 'mostly'),
  }
}
