import React, { type JSX } from 'react'
import { MODEL_ACCESS_ENTRY } from '../../../electron/shared/contracts/modelAccessCapabilities'
import { Group, Stack } from '@mantine/core'
import { IconAlertTriangle, IconCheck, IconRefresh } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import type { DesktopAdapterModeResult, DesktopProviderAdapterRun } from '../../desktop/bridge'
import { DesignButton, DesignProgress, ICON_TIERS, NomiLoadingMark } from '../../design'
import { cn } from '../../utils/cn'
import {
  adapterModelProgressState,
  adapterRunElapsedSeconds,
  adapterRunProgress,
  adapterRunTerminalReasonKey,
  isAdapterRunTerminal,
  shouldShowAdapterModelRecovery,
} from './adapterVerificationViewModel'
import { adapterFailureAdvice } from './adapterFailureAdvice'
import { FeedbackButton } from '../community/FeedbackButton'
import { translateModelDisplayText } from '../../i18n/modelDisplayText'

const MODE_LABEL_KEYS: Record<string, string> = {
  chat: 'chat',
  prompt_refine: 'prompt_refine',
  text_to_image: 'text_to_image',
  image_edit: 'image_edit',
  text_to_video: 'text_to_video',
  image_to_video: 'image_to_video',
  text_to_audio: 'text_to_audio',
  image_to_audio: 'image_to_audio',
  transcribe: 'transcribe',
  text_to_3d: 'text_to_3d',
  image_to_3d: 'image_to_3d',
}
function modeTone(mode: DesktopAdapterModeResult): string {
  if (mode.state === 'verified') return 'bg-workbench-success-soft text-workbench-success-ink'
  if (mode.state === 'failed') return 'bg-workbench-danger-soft text-workbench-danger-ink'
  return 'bg-nomi-ink-05 text-nomi-ink-60'
}

/** 一个模型里最值得解释的那条失败（多模式失败时只讲第一条，别把三段红字堆给用户）。 */
function primaryFailure(model: DesktopProviderAdapterRun['models'][number]): DesktopAdapterModeResult | null {
  return model.modes.find((mode) => mode.state === 'failed') ?? null
}

export function AdapterVerificationScreen({
  run,
  onClose,
  onSelfConnect,
  onRetry,
  onCancel,
  onRecoverConnection,
}: {
  run: DesktopProviderAdapterRun
  onClose: () => void
  /** 回到该模型详情，继续补齐输入能力与请求方式。 */
  onSelfConnect?: (modelKey: string, label: string) => void
  /** 重新跑一次验证。缺省时不渲染重验按钮（宿主没接就别给死按钮，设计系统 C1）。 */
  onRetry?: (modelKey?: string) => void
  /** Stop the persisted background task; unlike closing, this aborts main-process work. */
  onCancel?: () => void
  /** Return to the saved connection and focus the field named by the recovery action. */
  onRecoverConnection?: (target: 'baseUrl' | 'apiKey') => void
}): JSX.Element {
  const { t } = useTranslation()
  const terminal = isAdapterRunTerminal(run.stage)
  const [clock, setClock] = React.useState(() => Date.now())
  React.useEffect(() => {
    if (terminal) return
    setClock(Date.now())
    const timer = window.setInterval(() => setClock(Date.now()), 1_000)
    return () => window.clearInterval(timer)
  }, [terminal, run.stage, run.stageStartedAt])
  const progress = adapterRunProgress(run)
  const elapsedSeconds = adapterRunElapsedSeconds(run, clock)
  const progressValue = progress.total > 0 ? (progress.completed / progress.total) * 100 : 0
  const pendingCount = Math.max(0, progress.total - progress.verified)
  const completed = run.stage === 'completed'
  const terminalReasonKey = adapterRunTerminalReasonKey(run.stage)
  const showModelRecovery = shouldShowAdapterModelRecovery(run.stage)
  const needsAttentionCount = run.models.filter((model) => {
    const state = adapterModelProgressState(model, terminal)
    return state === 'failed' || state === 'partial' || state === 'needs_attention'
  }).length
  const allPassed = completed && progress.total > 0 && progress.verified === progress.total && needsAttentionCount === 0

  return (
    <Stack gap={12} data-model-access-entry={MODEL_ACCESS_ENTRY.providerAdapter}>
      <Group gap={10} wrap="nowrap" align="center">
        <span
          className={cn(
            'size-9 rounded-full grid place-items-center shrink-0',
            allPassed
              ? 'bg-workbench-success-soft text-workbench-success-ink'
              : terminal
                ? 'bg-nomi-warning-soft text-nomi-warning-ink'
                : 'bg-nomi-accent-soft text-nomi-accent',
          )}
        >
          {allPassed ? <IconCheck size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} /> : terminal ? <IconAlertTriangle size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} /> : <NomiLoadingMark size={18} />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-body font-semibold text-nomi-ink">
            {terminal
              ? t(`onboardingProviders.adapterVerification.stage.${run.stage}`, { model: run.currentModelKey || '' })
              : t('onboardingProviders.adapterVerification.title.running')}
          </div>
          <div className="text-caption text-nomi-ink-60">
            {terminal
              ? allPassed
                ? t('onboardingProviders.adapterVerification.addedAllPassed')
                : t('onboardingProviders.adapterVerification.addedSomeFailed', { failed: needsAttentionCount })
              : t(`onboardingProviders.adapterVerification.stage.${run.stage}`, { model: run.currentModelKey || '' })}
          </div>
        </div>
      </Group>

      {terminal && needsAttentionCount > 0 ? (
        <div className="rounded-nomi bg-nomi-accent-soft px-3 py-2 text-caption leading-4 text-nomi-ink-80">
          {t('onboardingProviders.adapterVerification.selfCheckMeaning')}
        </div>
      ) : null}

      <div>
        <Group justify="space-between" align="center" mb={5}>
          <span className="text-caption text-nomi-ink-60">
            {t('onboardingProviders.adapterVerification.progress', { completed: progress.completed, total: progress.total })}
          </span>
          <Group gap={7} wrap="nowrap">
            {!terminal && run.repairAttempt > 0 ? (
              <Group gap={4} wrap="nowrap">
                <IconRefresh size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} className="text-nomi-accent" />
                <span className="text-caption text-nomi-accent">
                  {t('onboardingProviders.adapterVerification.repairing', { attempt: run.repairAttempt })}
                </span>
              </Group>
            ) : null}
            <span className="text-caption text-nomi-ink-60">
              {t('onboardingProviders.adapterVerification.elapsed', { seconds: elapsedSeconds })}
            </span>
          </Group>
        </Group>
        <DesignProgress value={progressValue} size="xs" color="var(--nomi-accent)" />
        <p className="m-0 mt-1 text-caption text-nomi-ink-60">
          {t('onboardingProviders.adapterVerification.availabilitySummary', {
            verified: progress.verified,
            pending: pendingCount,
          })}
        </p>
      </div>

      <Stack gap={6} mah={300} style={{ overflowY: 'auto' }}>
        {run.models.map(model => {
          const state = adapterModelProgressState(model, terminal)
          const passed = model.modes.filter(mode => mode.state === 'verified').length
          return (
            <div key={model.modelKey} className="rounded-nomi border border-nomi-line bg-nomi-paper px-3 py-2.5">
              <Group justify="space-between" wrap="nowrap" align="center" gap={8}>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-body-sm font-semibold text-nomi-ink">{translateModelDisplayText(model.labelZh)}</div>
                  <div className="truncate text-caption text-nomi-ink-60">{model.modelKey}</div>
                </div>
                <span
                  className={cn(
                    'inline-flex items-center gap-1.5 px-2 py-1 rounded-full text-micro font-semibold shrink-0',
                    state === 'verified'
                      ? 'bg-workbench-success-soft text-workbench-success-ink'
                      : state === 'failed' || state === 'needs_attention'
                        // 琥珀不用血红：放行之后「没通过」不等于「不能用」，红色会骗人（2026-08-12）。
                        ? 'bg-nomi-warning-soft text-nomi-warning-ink'
                        : state === 'partial'
                          ? 'bg-nomi-accent-soft text-nomi-accent'
                          : 'bg-nomi-ink-05 text-nomi-ink-60',
                  )}
                >
                  {state === 'working' ? <NomiLoadingMark size={11} /> : null}
                  {state === 'failed'
                    ? t('onboardingProviders.adapterVerification.failedBadge')
                    : t(`onboardingProviders.adapterVerification.modelState.${state}`, { passed, total: model.modes.length })}
                </span>
              </Group>
              {model.modes.length > 0 ? (
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {model.modes.map(mode => (
                    <span key={mode.taskKind} title={mode.error} className={cn('px-2 py-1 rounded-full text-micro', modeTone(mode))}>
                      {t(`onboardingProviders.adapterVerification.mode.${MODE_LABEL_KEYS[mode.taskKind] || mode.taskKind}`)}
                    </span>
                  ))}
                </div>
              ) : null}
              {/*
                失败时讲清「发生了什么 + 该怎么办」。原因由归类映射而来（adapterFailureAdvice），
                归类是抛出点查表定好的，不在这里猜措辞。原始报错折叠起来备查——它对普通用户是噪音，
                对来求助的人是唯一线索，两边都不能丢。
              */}
              {showModelRecovery && (state === 'failed' || state === 'needs_attention') ? (() => {
                const failure = state === 'failed' ? primaryFailure(model) : null
                if (!failure) {
                  return (
                    <div className="mt-2.5 flex flex-col gap-2">
                      <p className="m-0 text-caption leading-4 text-nomi-ink-80">
                        {t(state === 'needs_attention'
                          ? 'onboardingProviders.adapterVerification.unfinishedModel'
                          : 'onboardingProviders.adapterVerification.noContract')}
                      </p>
                      {onSelfConnect ? (
                        <Group gap={8} wrap="wrap">
                          <DesignButton
                            size="xs"
                            variant="light"
                            onClick={() => onSelfConnect(model.modelKey, model.labelZh)}
                          >
                        {t('onboardingProviders.adapterVerification.action.manualSetup')}
                          </DesignButton>
                        </Group>
                      ) : null}
                    </div>
                  )
                }
                const advice = adapterFailureAdvice({
                  errorCategory: failure.errorCategory,
                  httpStatus: failure.httpStatus,
                  stage: failure.stage,
                  compileFailureReason: failure.compileFailureReason,
                  selfCheckReason: failure.selfCheckReason,
                })
                const status = failure.httpStatus
                  ? String(failure.httpStatus)
                  : t('onboardingProviders.adapterVerification.whyStatusUnknown')
                return (
                  <div className="mt-2.5 flex flex-col gap-2">
                    <p className="m-0 text-caption leading-4 text-nomi-ink-80">
                      {t(`onboardingProviders.adapterVerification.why.${advice.reasonKey}` as 'onboardingProviders.adapterVerification.why.unknown', { status })}
                    </p>
                    <Group gap={8} wrap="wrap">
                      {advice.action === 'retry' && onRetry ? (
                        <DesignButton size="xs" variant="light" onClick={() => onRetry(model.modelKey)}>
                          {t('onboardingProviders.adapterVerification.retryOne')}
                        </DesignButton>
                      ) : null}
                      {(advice.action === 'fixUrl' || advice.action === 'fixKey') && onRecoverConnection ? (
                        <DesignButton
                          size="xs"
                          variant="light"
                          onClick={() => onRecoverConnection(advice.action === 'fixUrl' ? 'baseUrl' : 'apiKey')}
                        >
                          {t(`onboardingProviders.adapterVerification.action.${advice.action}`)}
                        </DesignButton>
                      ) : null}
                      {onSelfConnect ? (
                        <DesignButton
                          size="xs"
                          variant={advice.action === 'selfConnect' ? 'light' : 'subtle'}
                          onClick={() => onSelfConnect(model.modelKey, model.labelZh)}
                        >
                          {t('onboardingProviders.adapterVerification.action.manualSetup')}
                        </DesignButton>
                      ) : null}
                      {/* 失败面之一（四处共用同一颗钮 + 同一张卡）。那句人话由**适配器域自己的
                          owner** 给：`adapterFailureAdvice` 已经把 reasonKey 算出来了，这里直接取它的译文。 */}
                      <FeedbackButton
                        request={{
                          intent: 'problem',
                          surface: 'model-validation',
                          stage: 'model',
                          errorKind: advice.reasonKey,
                          summary: t(`onboardingProviders.adapterVerification.why.${advice.reasonKey}` as 'onboardingProviders.adapterVerification.why.unknown', { status }),
                          provider: run.vendorKey,
                          model: model.modelKey,
                        }}
                      />
                    </Group>
                    {failure.error ? (
                      <details className="text-micro text-nomi-ink-40">
                        <summary className="cursor-pointer select-none">
                          {t('onboardingProviders.adapterVerification.rawErrorToggle')}
                        </summary>
                        <div className="mt-1 select-text break-words rounded-nomi-sm bg-nomi-ink-05 p-2 font-nomi-mono text-micro text-nomi-ink-60">
                          {failure.error}
                        </div>
                      </details>
                    ) : null}
                  </div>
                )
              })() : null}
            </div>
          )
        })}
      </Stack>

      {terminalReasonKey ? (
        <p className="m-0 rounded-nomi bg-nomi-ink-05 px-3 py-2 text-caption text-nomi-ink-60">
          {t(terminalReasonKey)}
        </p>
      ) : run.error ? (
        <p className="m-0 rounded-nomi bg-workbench-danger-soft px-3 py-2 text-caption text-workbench-danger-ink">
          {run.error}
        </p>
      ) : !terminal ? (
        <p className="m-0 text-caption text-nomi-ink-60">
          {t('onboardingProviders.adapterVerification.backgroundHint')}
        </p>
      ) : run.stage === 'partial' ? (
        <p className="m-0 text-caption text-nomi-ink-60">
          {t('onboardingProviders.adapterVerification.partialHint')}
        </p>
      ) : null}

      <Group justify="flex-end" gap={8}>
        {!terminal && onCancel ? (
          <DesignButton size="xs" variant="subtle" className="text-workbench-danger-ink" onClick={onCancel}>
            {t('onboardingProviders.adapterVerification.cancelRun')}
          </DesignButton>
        ) : null}
        {terminal && needsAttentionCount > 0 && onRetry ? (
          <DesignButton size="xs" variant="subtle" onClick={() => onRetry()}>
            {t('onboardingProviders.adapterVerification.retryAll')}
          </DesignButton>
        ) : null}
        <DesignButton size="xs" variant={terminal ? 'filled' : 'subtle'} onClick={onClose}>
          {terminal ? t('modelSetup.done') : t('onboardingProviders.adapterVerification.runInBackground')}
        </DesignButton>
      </Group>
    </Stack>
  )
}
