// 任务中心单行组件（Option 2A）：左 44×32 缩略图 + 垂直居中平衡行（min-h-[52px]）+ 样片直出高清钮 + ▾ 折叠历次重试账单。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import {
  IconAlertTriangle,
  IconChevronDown,
  IconChevronUp,
  IconClock,
  IconCloudDownload,
  IconFolder,
  IconLock,
  IconPhoto,
  IconVideo,
} from '@tabler/icons-react'
import {
  DesignProgress,
  ICON_TIERS,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  WorkbenchButton,
  WorkbenchIconButton,
} from '../../design'
import { cn } from '../../utils/cn'
import type { TranslationKey } from '../../i18n/translationKey'
import { formatUsageAgo } from '../../ui/onboarding/assistantActivationState'
import { formatCreditValue } from '../generationCanvas/spend/sendCostFormat'
import { guardConfirmButtonKey } from '../generationCanvas/spend/confirmEnter'
import { formatElapsed } from './taskCenterEntries'
import type { GenerationTaskCenterProjection, OneOffRunRequest, TaskCenterFailureLead, TaskCenterHistoryAttempt, TaskCenterProjection } from './taskCenterProjection'
import { narrateErrorActionLabel } from '../observability/narrate'

const SAMPLE_EXPIRY_LABEL_KEY = {
  days: 'generationCommon.sample.expiry.days',
  hours: 'generationCommon.sample.expiry.hours',
  minutes: 'generationCommon.sample.expiry.minutes',
} as const satisfies Record<'days' | 'hours' | 'minutes', TranslationKey>

/**
 * 行动作的悬停说明（样张 D1-A）。「重新拉取」与付费的「重试」同一种小胶囊，悬停必须说清它只查不花钱；
 * 浮层走设计系统 Tooltip，层级取 popover 档——面板本身在 floatingPanel 档，不抬上去就被面板盖住。
 */
function RowActionHint({ hint, children }: { hint?: string; children: React.ReactElement }): JSX.Element {
  if (!hint) return children
  return (
    <TooltipProvider delayDuration={250} disableHoverableContent>
      <Tooltip>
        <TooltipTrigger asChild>{children}</TooltipTrigger>
        <TooltipContent side="left" data-task-action-hint>{hint}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

function ShotThumbnail({
  row,
  failed,
  runningIcon,
}: {
  row: GenerationTaskCenterProjection
  failed: boolean
  runningIcon?: React.ReactNode
}): JSX.Element {
  const isRunning = row.group === 'running'
  const isRecoverable = row.recoverable
  const isQueued = row.group === 'queued'
  const toneClass = failed
    ? 'border-nomi-danger/30 bg-nomi-danger-soft text-nomi-danger'
    : isRunning || isRecoverable
      ? 'border-nomi-line bg-nomi-ink-10 text-nomi-ink-60'
      : 'border-nomi-line bg-nomi-ink-05 text-nomi-ink-40'

  return (
    <div
      data-task-thumbnail={row.nodeId}
      className={cn(
        'flex h-8 w-11 shrink-0 items-center justify-center overflow-hidden rounded-nomi-sm border',
        toneClass,
      )}
    >
      {isRunning ? (
        runningIcon ?? <IconClock size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />
      ) : isRecoverable ? (
        <IconCloudDownload size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />
      ) : failed ? (
        <IconAlertTriangle size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />
      ) : row.thumbnailUrl ? (
        <img src={row.thumbnailUrl} alt="" className="h-full w-full object-cover" />
      ) : isQueued ? (
        <IconClock size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />
      ) : row.mediaKind === 'video' ? (
        <IconVideo size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />
      ) : (
        <IconPhoto size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />
      )}
    </div>
  )
}

function formatSettledCreditText(
  settledCredits: number | undefined,
  language: string,
  t: ReturnType<typeof useTranslation>['t'],
): string | null {
  if (typeof settledCredits === 'number') {
    return t('taskCenter.row.settledCredits', { amount: formatCreditValue(settledCredits, language) })
  }
  return null
}

function oneOffRetryLabel(run: OneOffRunRequest, t: ReturnType<typeof useTranslation>['t']): string {
  return 'sampleFinal' in run
    ? t('generationCommon.sample.retryFinal', { resolution: run.sampleFinal.resolution })
    : t('taskCenter.row.retry')
}

function resolveActionLabel(
  row: TaskCenterProjection,
  t: ReturnType<typeof useTranslation>['t'],
): string {
  const action = row.action
  if (!action) return ''
  if (action.kind === 'cancel_export_job' || action.kind === 'cancel_preview_export') return t('taskCenter.row.cancel')
  if (action.kind === 'reveal_export_output') return t('timelinePreview.showExportedFile')
  if (action.kind === 'return_to_export') return t('taskCenter.exportJob.returnToExport')
  if (action.kind === 'make_sample_hd') return t('generationCommon.sample.paidFinal', { resolution: action.sampleFinal.resolution })
  if (action.kind === 'retry_one_off') return oneOffRetryLabel(action.run, t)
  if (action.kind === 'retry_generation') return t('taskCenter.row.retry')
  if (action.kind === 'fix_failure') return narrateErrorActionLabel(action.lead, 'primary')
  if (action.kind === 'recover_generation') return t('generationCommon.production.runAction.retry-retrieval')
  return row.cancel === 'free' ? t('taskCenter.row.cancel') : t('taskCenter.row.interrupt')
}

export function TaskRow({
  row,
  actionError,
  runningIcon,
  now,
  onReveal,
  onAction,
  onPlayExport,
  onLead,
  onHistoryAction,
}: {
  row: TaskCenterProjection
  actionError?: string
  runningIcon?: React.ReactNode
  now?: number
  onReveal?: (row: TaskCenterProjection) => void
  onAction?: () => void
  onPlayExport?: () => void
  /** 失败行的领头动作（换个模型 / 去模型接入）；付费重跑仍是 onAction，退成行内「仍要重试」。 */
  onLead?: (lead: TaskCenterFailureLead) => void
  onHistoryAction?: (attempt: TaskCenterHistoryAttempt) => void
}): JSX.Element {
  const { t, i18n } = useTranslation()
  const [historyExpanded, setHistoryExpanded] = React.useState(false)
  const failed = row.outcome === 'error' && !row.recoverable
  const revealable = (row.kind === 'generation' || row.kind === 'production_run') && Boolean(onReveal)
  const isGeneration = row.kind === 'generation'
  const historyAttempts = isGeneration ? row.historyAttempts : undefined
  const hasHistory = Boolean(historyAttempts && historyAttempts.length > 0)
  const attemptCount = isGeneration ? row.attemptCount : undefined

  const settledLabel = isGeneration && row.outcome === 'success'
    ? formatSettledCreditText(row.settledCredits, i18n.language, t)
    : null
  const sampleExpiryLabel = isGeneration && row.group === 'done' && row.outcome === 'success' && row.sampleExpiry
    ? row.sampleExpiry.kind === 'expired'
      ? t('generationCommon.sample.expiry.expired')
      : t(SAMPLE_EXPIRY_LABEL_KEY[row.sampleExpiry.kind], { count: row.sampleExpiry.count })
    : null

  // process-feedback 契约：已成功完成的任务行不挂 data-generation-message（仅进行中 / 排队 / 待处理 / 失败行挂它）。
  const showLiveMessageAnchor = isGeneration && (row.group !== 'done' || failed)
  const attemptsLabel = isGeneration && !failed && typeof attemptCount === 'number' && attemptCount >= 2
    ? t('taskCenter.row.attempts', { count: attemptCount })
    : null
  const isPrimaryAction = row.action?.kind === 'make_sample_hd'
  const leadAction = row.action?.kind === 'retry_generation' || row.action?.kind === 'fix_failure' ? row.action : undefined
  const lead = onLead ? leadAction?.lead : undefined
  // 领头动作旁那颗「仍要重试」只在表里给了重试时才有。
  const retryBeside = lead && leadAction?.kind === 'retry_generation' ? onAction : undefined
  const clockNow = now ?? Date.now()
  const relativeTime = isGeneration && row.timestamp && row.group === 'done'
    ? formatUsageAgo(row.timestamp, clockNow, i18n.language, t('taskCenter.row.justNow'))
    : null
  const modelName = isGeneration ? row.modelName : undefined

  return (
    <div
      data-preview-export={row.kind === 'preview_export' ? 'true' : undefined}
      data-task-id={row.id}
      data-task-node-id={isGeneration ? row.nodeId : undefined}
      data-task-group={row.group}
      role={revealable ? 'button' : undefined}
      tabIndex={revealable ? 0 : undefined}
      onClick={() => { if (revealable) onReveal?.(row) }}
      onKeyDown={(event) => {
        if (revealable && (event.key === 'Enter' || event.key === ' ')) onReveal?.(row)
      }}
      className={cn(
        'flex min-h-[52px] flex-col justify-center px-3 py-2 transition-[background] duration-nomi-fast ease-nomi-fast',
        revealable && 'cursor-pointer hover:bg-nomi-ink-05',
      )}
    >
      <div className="flex items-center gap-2.5">
        {isGeneration ? <ShotThumbnail row={row} failed={failed} runningIcon={runningIcon} /> : null}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span data-task-title className={cn('min-w-0 flex-1 truncate text-body-sm', failed ? 'font-medium text-nomi-ink' : 'text-nomi-ink-80')}>
              {row.title}
            </span>
            {relativeTime ? (
              <span data-task-relative-time className="shrink-0 text-micro tabular-nums text-nomi-ink-40">
                {relativeTime}
              </span>
            ) : null}
          </div>

          {modelName && failed ? (
            <div data-task-model-name title={modelName} className="min-w-0 text-micro text-nomi-ink-40 [overflow-wrap:anywhere]">
              {modelName}
            </div>
          ) : null}

          <div
            data-task-settlement={settledLabel || sampleExpiryLabel || attemptsLabel ? 'true' : undefined}
            className={cn(
              'mt-0.5 flex items-center gap-2 text-micro tabular-nums',
              failed ? 'text-nomi-danger' : 'text-nomi-ink-60',
            )}
          >
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5">
              {isGeneration ? (
                <>
                  {showLiveMessageAnchor ? (
                    <span data-generation-message className={failed ? 'min-w-0 break-words' : 'truncate'}>{row.phaseText}</span>
                  ) : (
                    <span className="truncate">{row.phaseText}</span>
                  )}
                  {row.group === 'running' && typeof row.percent === 'number' ? (
                    <span data-task-progress-percent className="shrink-0">· {Math.round(row.percent)}%</span>
                  ) : null}
                  {attemptsLabel ? (
                    <>
                      <span aria-hidden="true" className="text-nomi-ink-40">·</span>
                      <span data-task-attempt-count className="text-nomi-ink-60">{attemptsLabel}</span>
                    </>
                  ) : null}
                  {settledLabel ? (
                    <>
                      <span aria-hidden="true" className="text-nomi-ink-40">·</span>
                      <span data-task-settled-credits className="text-nomi-ink-60">{settledLabel}</span>
                    </>
                  ) : null}
                  {sampleExpiryLabel ? (
                    <>
                      <span aria-hidden="true" className="text-nomi-ink-40">·</span>
                      <span
                        data-task-sample-expiry={row.sampleExpiry?.kind}
                        className={row.sampleExpiry?.warning ? 'text-nomi-warning-ink' : 'text-nomi-ink-60'}
                      >
                        {sampleExpiryLabel}
                      </span>
                    </>
                  ) : null}
                </>
              ) : row.group === 'running' ? (
                <>
                  <span className="truncate">
                    {[row.phaseText, row.elapsedMs !== undefined ? t('taskCenter.row.elapsed', { time: formatElapsed(row.elapsedMs) }) : ''].filter(Boolean).join(' · ')}
                  </span>
                  {row.kind !== 'production_run' && typeof row.percent === 'number' ? (
                    <span data-task-progress-percent className="shrink-0">· {Math.round(row.percent)}%</span>
                  ) : null}
                </>
              ) : row.kind === 'export_job' && row.outcome === 'success' ? (
                <span className={cn('min-w-0 break-words', row.checkWarning && 'text-nomi-warning-ink')}>{row.phaseText}</span>
              ) : (
                <span className="truncate">{row.phaseText}</span>
              )}
            </div>
            {modelName && !failed ? (
              <span data-task-model-name className="max-w-[120px] shrink-0 truncate text-nomi-ink-40">
                {modelName}
              </span>
            ) : null}
          </div>

          {isGeneration && row.promptChanged ? (
            <div data-task-prompt-changed="true" className="mt-0.5 text-micro text-nomi-ink-60">
              {t('generationCommon.observability.progress.promptChangedSinceApproval')}
            </div>
          ) : null}

          {retryBeside ? (
            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5">
              <WorkbenchButton
                size="xs"
                variant="text"
                data-task-action="retry_generation"
                onKeyDown={guardConfirmButtonKey}
                onClick={(event) => {
                  event.stopPropagation()
                  retryBeside()
                }}
              >
                {narrateErrorActionLabel('retry', 'secondary', leadAction?.leadContext ? { context: leadAction.leadContext } : undefined)}
              </WorkbenchButton>
            </div>
          ) : null}
          {row.kind === 'export_job' && row.error ? (
            <div data-task-result-reason className="mt-1 text-micro text-nomi-danger">{row.error}</div>
          ) : null}
          {actionError ? (
            <div role="status" data-task-action-error className="mt-1 text-micro text-workbench-danger">{actionError}</div>
          ) : null}

          {/* 只有真拿到百分比才画进度条。 */}
          {row.group === 'running' && typeof row.percent === 'number' ? (
            <DesignProgress value={row.percent} size="xs" color="var(--nomi-accent)" className="mt-1.5" />
          ) : null}

          {isGeneration && row.cancel === 'none' && row.group === 'running' ? (
            <div className="mt-1 flex items-center gap-1 text-micro text-nomi-ink-40">
              <IconLock size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />
              <span>{t('taskCenter.row.submittedNoStop')}</span>
            </div>
          ) : null}
        </div>

        {((row.action && onAction) || hasHistory) ? (
          <div className="flex shrink-0 items-center gap-1">
            {lead && onLead ? (
              <WorkbenchButton
                size="sm"
                variant="default"
                data-task-lead={lead}
                onClick={(event) => {
                  event.stopPropagation()
                  onLead(lead)
                }}
                className="shrink-0"
              >
                {narrateErrorActionLabel(lead, 'primary', leadAction?.leadContext ? { context: leadAction.leadContext } : undefined)}
              </WorkbenchButton>
            ) : row.action?.kind === 'reveal_export_output' && onAction && onPlayExport ? (
              <>
                <WorkbenchButton size="sm" variant="default" data-task-action="play_export_output" onClick={(event) => {
                  event.stopPropagation()
                  onPlayExport()
                }}>
                  {t('taskCenter.exportJob.revealOutput')}
                </WorkbenchButton>
                <WorkbenchIconButton
                  icon={<IconFolder />}
                  size="sm"
                  iconTier="corner"
                  label={resolveActionLabel(row, t)}
                  data-task-action={row.action.kind}
                  onClick={(event) => {
                    event.stopPropagation()
                    onAction()
                  }}
                />
              </>
            ) : row.action && onAction ? (
              <RowActionHint hint={row.action.kind === 'recover_generation' ? t('taskCenter.row.recoverHint') : undefined}>
                <WorkbenchButton
                  size="sm"
                  variant={isPrimaryAction ? 'primary' : 'default'}
                  data-task-action={row.action.kind}
                  onKeyDown={row.action.kind === 'retry_generation' || row.action.kind === 'retry_one_off' || row.action.kind === 'make_sample_hd' ? guardConfirmButtonKey : undefined}
                  onClick={(event) => {
                    event.stopPropagation()
                    onAction()
                  }}
                  className="shrink-0"
                >
                  {resolveActionLabel(row, t)}
                </WorkbenchButton>
              </RowActionHint>
            ) : null}
            {hasHistory ? (
              <WorkbenchIconButton
                icon={historyExpanded ? <IconChevronUp /> : <IconChevronDown />}
                label={t('taskCenter.row.toggleHistory')}
                size="sm"
                iconTier="corner"
                data-task-history-toggle={row.id}
                aria-expanded={historyExpanded}
                onClick={(event) => {
                  event.stopPropagation()
                  setHistoryExpanded((open) => !open)
                }}
              />
            ) : null}
          </div>
        ) : null}
      </div>

      {hasHistory && historyExpanded ? (
        <div
          data-task-history-list={row.id}
          onClick={(event) => event.stopPropagation()}
          className="ml-[54px] mt-1.5 flex flex-col gap-1 border-l border-nomi-line pl-2.5"
        >
          {historyAttempts!.map((attempt) => {
            const attemptFailed = attempt.outcome === 'error'
            const creditText = attempt.outcome === 'success'
              ? formatSettledCreditText(attempt.settledCredits, i18n.language, t)
              : null
            return (
              <div
                key={attempt.id}
                data-task-history-item={attempt.id}
                className="flex items-center gap-2 text-micro tabular-nums text-nomi-ink-60"
              >
                <span className={cn('min-w-0 flex-1', attemptFailed ? 'break-words' : 'truncate')}>
                  {attempt.attemptIndex !== undefined ? <>{t('taskCenter.row.attemptIndex', { index: attempt.attemptIndex })} · </> : null}
                  <span className={attemptFailed ? 'text-nomi-danger' : undefined}>{attempt.phaseText}</span>
                  {creditText ? ` · ${creditText}` : ''}
                </span>
                {attempt.action?.kind === 'retry_one_off' && onHistoryAction ? (
                  <WorkbenchButton
                    size="sm"
                    data-task-action={attempt.action.kind}
                    onKeyDown={guardConfirmButtonKey}
                    onClick={(event) => {
                      event.stopPropagation()
                      onHistoryAction(attempt)
                    }}
                    className="shrink-0"
                  >
                    {oneOffRetryLabel(attempt.action.run, t)}
                  </WorkbenchButton>
                ) : null}
              </div>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
