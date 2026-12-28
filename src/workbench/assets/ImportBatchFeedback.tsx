import React, { type JSX } from 'react'
import { createPortal } from 'react-dom'
import { IconChevronDown, IconChevronUp, IconPlayerStop, IconX } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { DesignProgress, WorkbenchIconButton } from '../../design'
import type { AssetLocalizationEvent } from '../../desktop/bridge'
import { NomiImage } from '../../design/media'
import { EditingImportContext } from './assetEditingImport'
import { ImportFileLabel } from './ImportFileLabel'

const importPhases = {
  preparing: 'assetLibrary.filePreparing',
  copying: 'assetLibrary.fileCopying',
  converting: 'assetLibrary.fileConverting',
  finalizing: 'assetLibrary.fileFinishing',
} as const satisfies Record<NonNullable<AssetLocalizationEvent['phase']>, string>

export type ImportBatchFeedbackProps = {
  /** Settled files, including skipped files. Zero total while discovering files. */
  done: number
  total: number
  /** Import-root-relative display names and localized reasons from the importer. */
  skipped: Array<{ name: string; reason: string }>
  notice?: string
  activeFile?: {
    name: string
    previewUrl?: string
    durationSeconds?: number
    phase?: AssetLocalizationEvent['phase']
    ratio?: number
  }
  onCancel?: () => void
  onDismiss: () => void
}

function ActiveFile({ file }: { file: NonNullable<ImportBatchFeedbackProps['activeFile']> }): JSX.Element {
  const { t } = useTranslation()
  const { phase, ratio, previewUrl } = file
  const [unavailable, setUnavailable] = React.useState(false)
  // 视频没有总时长时转码只发一次 0 表示开始，不显示无从计算的百分比。
  const measured = (phase === 'copying' || phase === 'converting')
    && typeof ratio === 'number' && ratio > 0 && ratio <= 1
  return (
    <div className="flex w-1/2 min-w-0 items-center gap-1.5 text-micro">
      {!unavailable && previewUrl && /^data:image\/(?:jpeg|png);base64,./.test(previewUrl) && (
        <NomiImage src={previewUrl} eager alt="" className="size-7 shrink-0 rounded-nomi-sm object-cover"
          onError={() => setUnavailable(true)} />
      )}
      <div className="min-w-0 flex-1">
        <ImportFileLabel name={file.name} durationSeconds={file.durationSeconds} />
        {phase && <span className="block truncate tabular-nums">
          {t(importPhases[phase])}{measured && <> · {Math.floor(ratio * 100)}%</>}
        </span>}
      </div>
    </div>
  )
}

/** Mount once per batch, keyed by its identity. Only disclosure is local state. */
export function ImportBatchFeedback({
  done, total, skipped, notice, activeFile, onCancel, onDismiss,
}: ImportBatchFeedbackProps): JSX.Element | null {
  const { t } = useTranslation()
  const drawer = React.useContext(EditingImportContext)?.drawerFeedback?.host
  const [expanded, setExpanded] = React.useState(false)
  const listId = React.useId()
  const scanning = total === 0 && !!onCancel && skipped.length === 0
  const running = scanning || done < total || (!!notice && !!onCancel)
  if (!notice && !running && !skipped.length) return null

  const summary = notice && running ? notice : running
    ? scanning ? t('assetLibrary.batchScanning') : t('assetLibrary.batchProgress', { done, total })
    : [notice, skipped.length ? t('assetLibrary.batchSkipped', { count: skipped.length }) : ''].filter(Boolean).join(' · ')
  const reasons = running
    ? ''
    : [...new Set(skipped.map((item) => item.reason))].join(t('assetLibrary.listSeparator'))

  const report = (
    <div className="m-2 min-w-0 shrink-0 rounded-panel bg-nomi-info-soft py-1.5 pl-3.5 pr-2 text-body-sm text-nomi-info-ink ring-1 ring-inset ring-nomi-line">
      <div className="flex min-w-0 items-center gap-2">
        <div role="status" aria-atomic="true" className="min-w-0 flex-1 tabular-nums">
          <span className="block text-balance break-words">{summary}{reasons && <> · {reasons}</>}</span>
          {running && total > 0 && (
            <DesignProgress aria-hidden="true" value={(done / total) * 100} size="xs" className="mt-1" />
          )}
        </div>
        {/* Per-file ticks stay outside the live region. Only the batch advances the progress bar. */}
        {!notice && done < total && activeFile && <ActiveFile key={activeFile.name} file={activeFile} />}
        {running ? (
          onCancel && (
            <WorkbenchIconButton size="sm" icon={<IconPlayerStop />} label={t('assetLibrary.batchStop')} onClick={onCancel} />
          )
        ) : (
          <>
            {skipped.length > 0 && <WorkbenchIconButton
              size="sm"
              icon={expanded ? <IconChevronUp /> : <IconChevronDown />}
              label={expanded ? t('assetLibrary.batchHide') : t('assetLibrary.batchShow')}
              aria-expanded={expanded}
              aria-controls={listId}
              onClick={() => setExpanded((open) => !open)}
            />}
            <WorkbenchIconButton size="sm" icon={<IconX />} label={t('common.close')} onClick={onDismiss} />
          </>
        )}
      </div>
      {!running && skipped.length > 0 && (
        <ul id={listId} hidden={!expanded} tabIndex={0} className="max-h-32 select-text space-y-1 overflow-y-auto overscroll-contain">
          {expanded && skipped.map(({ name, reason }, index) => (
            <li key={`${index}:${name}`} className="break-words">
              <bdi className="break-all font-medium">{name}</bdi> · {reason}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
  // The first receipt opens the drawer over the workspace. Move only the view:
  // closing it must keep the same disclosure state and the same cancel action.
  return drawer ? createPortal(report, drawer) : report
}
