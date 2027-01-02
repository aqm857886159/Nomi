import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconAlertTriangle, IconPlayerPlay } from '@tabler/icons-react'
import { ICON_TIERS, WorkbenchButton } from '../../../design'
import { BatchCounts } from '../../generationCanvas/components/BatchCounts'
import { guardConfirmButtonKey } from '../../generationCanvas/spend/confirmEnter'
import { useProjectStep } from '../../ai/v4/useProjectStep'
import { toast } from '../../../ui/toast'

/**
 * 表头那颗主钮。这份分镜没有要生成的了、下一步是剪或看片时，同一颗钮换成那一步：
 * 做哪一步问下一步的主人，和助手输入框上那张卡是同一件事、同一个函数。
 */
export function StoryboardBatchButton({ label, busy, batch, onGenerate }: {
  label: string
  busy: boolean
  /** 这一批能发的镜头。 */
  batch: Readonly<{ runnable: readonly unknown[] }>
  onGenerate: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const { step, cut, watch } = useProjectStep({ images: 0, script: false })
  const [cutting, setCutting] = React.useState(false)
  const next = !busy && batch.runnable.length === 0 && (step === 'cut' || step === 'watch') ? step : null
  const onClick = (): void => {
    if (!next) { onGenerate(); return }
    if (next === 'watch') { watch(); return }
    setCutting(true)
    void cut((message) => { toast(message, 'error') }).finally(() => setCutting(false))
  }
  return (
    <WorkbenchButton
      variant="primary" onKeyDown={next ? undefined : guardConfirmButtonKey} onClick={onClick} disabled={next ? cutting : busy || batch.runnable.length === 0}
      data-storyboard-batch={next ? undefined : 'true'} data-storyboard-next={next ?? undefined}
    >
      <IconPlayerPlay aria-hidden />
      {next ? t(next === 'cut' ? 'agentPanelV4.nextCutHeader' : 'agentPanelV4.nextWatch') : label}
    </WorkbenchButton>
  )
}

export function StoryboardPlanEditorFooter({ progress, done, failed, issueLabel, summary }: {
  progress: string
  done: number
  failed: number
  issueLabel?: string
  summary?: { images: number; videos: number }
}): JSX.Element {
  const { t } = useTranslation()
  return (
    <footer className="flex min-w-0 flex-wrap items-center justify-end gap-2 px-4 py-2.5 border-t border-nomi-line bg-nomi-paper" data-storyboard-plan-footer="true">
      {issueLabel ? (
        <span className="mr-auto text-caption text-workbench-danger inline-flex items-center gap-[5px] min-w-0">
          <IconAlertTriangle size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} className="shrink-0" aria-hidden />
          <span className="break-words">{issueLabel}</span>
        </span>
      ) : progress ? (
        <span className="mr-auto text-caption text-nomi-ink-60" data-storyboard-progress="true">{progress}</span>
      ) : null}
      {(!summary || done > 0 || failed > 0) && <BatchCounts done={done} failed={failed} />}
      {summary && (
        <span className="text-body-sm font-medium tabular-nums text-nomi-ink" data-storyboard-work-summary="true" aria-live="polite">
          {t('storyboardEditor.batch.missingSummary', {
            count: summary.images,
            videos: t('storyboardEditor.batch.videoCount', { count: summary.videos }),
          })}
        </span>
      )}
    </footer>
  )
}
