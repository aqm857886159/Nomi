/**
 * 外部 Agent 正在接模型时，模型页顶部那张卡的下半——五步进度与失败态。
 *
 * 只读投影：stage 来自主进程的接入会话（`integrationSessionGet`），这里一格状态都不自己存。
 * 设计定稿 docs/design/2026-09-11-ai-assisted-onboarding-entry.md §Progress。
 */
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconAlertCircle, IconAlertTriangle, IconCircleCheck, IconCircleDashed } from '@tabler/icons-react'
import { DesignButton, ICON_TIERS, NomiLoadingMark } from '../../design'

import { cn } from '../../utils/cn'
import { credentialSaveNotice } from './modelDiscovery'
import type {
  AssistedProgressOutcome,
  AssistedProgressRowState,
  AssistedProgressStep,
  AssistedProgressView,
} from './assistedProgressProjection'

export type AssistedIntegrationProgressProps = {
  view: AssistedProgressView
  /** 会话里那家供应商的名字（`config.name`）。 */
  name: string
  /** 驱动这次接入的宿主显示名；未签名的外部客户端拿不到名字，给 null。 */
  hostLabel: string | null
  /** 主进程给的原始阻塞原因码（`blockingReason.code`），失败时原样显示。 */
  reasonCode?: string | null
  onReturnToGuide: () => void
}

const badgeTone: Record<AssistedProgressOutcome, string> = {
  running: 'bg-nomi-accent-soft text-nomi-accent',
  completed: 'bg-workbench-success-soft text-workbench-success-ink',
  failed: 'bg-workbench-danger-soft text-workbench-danger',
  cancelled: 'bg-nomi-ink-10 text-nomi-ink-60',
}

/**
 * `halted` = 这次接入已经停了（失败/取消）。停了还画一颗转圈的圈 = 界面在说「还在跑」，
 * 而它已经不跑了——这一格是 2026-09-11 看基线截图时抓到的（断言看不见转不转）。
 *
 * 图标只能从 `src/vendor/tablerIcons.ts` 那份**白名单**里挑：`@tabler/icons-react` 在
 * vite.config.ts:231 被 alias 到它，而 tsc 解析的是 node_modules 里的真包——所以引一个
 * 没登记的图标**类型检查照样绿**，运行时才 undefined、整页白屏（2026-09-11 实测：
 * IconCircleX 让设计实验室整趟 warmup-unreachable）。加新图标先往那份白名单里登记。
 */
function StepIcon({ state, outcome }: { state: AssistedProgressRowState; outcome: AssistedProgressOutcome }): JSX.Element {
  const halted = outcome === 'failed' || outcome === 'cancelled'
  if (state === 'done') {
    return <IconCircleCheck size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} className="mt-0.5 shrink-0 text-workbench-success-ink" aria-hidden="true" />
  }
  if (state === 'active') {
    if (halted) {
      return (
        <IconAlertCircle
          size={ICON_TIERS.tool.size}
          stroke={ICON_TIERS.tool.stroke}
          className={cn('mt-0.5 shrink-0', outcome === 'failed' ? 'text-workbench-danger-ink' : 'text-nomi-ink-60')}
          aria-hidden="true"
        />
      )
    }
    return <NomiLoadingMark size={16} decorative className="mt-0.5 shrink-0 text-nomi-accent" />
  }
  return <IconCircleDashed size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} className="mt-0.5 shrink-0 text-nomi-ink-30" aria-hidden="true" />
}

export function AssistedIntegrationProgress({
  view,
  name,
  hostLabel,
  reasonCode,
  onReturnToGuide,
}: AssistedIntegrationProgressProps): JSX.Element {
  const { t } = useTranslation()
  const stepTitle = (step: AssistedProgressStep): string => t(`onboardingProviders.assistedOnboarding.progress.steps.${step}.title`)
  const failed = view.outcome === 'failed'
  const notice = view.outcome === 'running' && reasonCode?.startsWith('model_discovery_')
    ? credentialSaveNotice({ blockingReason: { code: reasonCode } })
    : null
  const status = {
    running: t('onboardingProviders.assistedOnboarding.progress.running'),
    completed: t('onboardingProviders.assistedOnboarding.progress.done'),
    failed: t('onboardingProviders.assistedOnboarding.progress.failedTitle'),
    cancelled: t('onboardingProviders.assistedOnboarding.progress.cancelledTitle'),
  }

  return (
    <div data-assisted-onboarding-progress={view.outcome} className="flex flex-col gap-2.5">
      <div className="min-w-0">
        {/* 状态胶囊紧跟标题，不推到右缘（2026-09-09 用户拍板的通用行规则）。 */}
        <div className="flex flex-wrap items-center gap-2">
          {/* 停了就别再说「正在接入」——标题和它右边那颗胶囊会互相打脸。 */}
          <span className="min-w-0 text-body-sm font-semibold text-nomi-ink">
            {view.outcome === 'running'
              ? (hostLabel
                ? t('onboardingProviders.assistedOnboarding.progress.title', { host: hostLabel, name })
                : t('onboardingProviders.assistedOnboarding.progress.titleUnknownHost', { name }))
              : (hostLabel
                ? t('onboardingProviders.assistedOnboarding.progress.titleStopped', { host: hostLabel, name })
                : name)}
          </span>
          <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-micro font-semibold', badgeTone[view.outcome])}>
            {status[view.outcome]}
          </span>
        </div>
        {/* 「这个窗口可以关，进度会留着」只在真的还在跑的时候才成立。 */}
        {view.outcome === 'running' ? (
          <div className="mt-0.5 text-micro leading-relaxed text-nomi-ink-40">
            {t('onboardingProviders.assistedOnboarding.progress.hint')}
          </div>
        ) : null}
      </div>

      {notice ? (
        <div
          data-connection-save-notice
          role="status"
          className="border-l-2 border-nomi-warning bg-nomi-ink-05 px-3 py-2 text-caption leading-relaxed text-nomi-ink-60"
        >
          {t(notice.key, notice.values)}
        </div>
      ) : null}

      {failed || view.outcome === 'cancelled' ? (
        <div className={cn('flex items-start gap-2 rounded-nomi-sm px-3 py-2.5', failed ? 'bg-workbench-danger-soft' : 'bg-nomi-ink-05')}>
          {failed && <IconAlertTriangle size={16} stroke={1.7} className="mt-0.5 shrink-0 text-workbench-danger" aria-hidden="true" />}
          <div className="min-w-0 text-caption leading-relaxed text-nomi-ink-80">
            <div className="break-words">
              {t('onboardingProviders.assistedOnboarding.progress.stoppedAt', { step: stepTitle(view.currentStep) })}
              {reasonCode ? ` ${t('onboardingProviders.assistedOnboarding.progress.reason', { code: reasonCode })}` : ''}
            </div>
            <div className="mt-0.5 text-nomi-ink-60">
              {failed
                ? t('onboardingProviders.assistedOnboarding.progress.retryHint')
                : t('onboardingProviders.assistedOnboarding.progress.cancelledHint')}
            </div>
            <DesignButton type="button" size="xs" variant="default" className="mt-2" onClick={onReturnToGuide}>
              {t('onboardingProviders.assistedOnboarding.progress.returnToGuide')}
            </DesignButton>
          </div>
        </div>
      ) : null}

      <ol className="flex flex-col gap-1.5">
        {view.rows.map((row) => (
          <li key={row.step} data-assisted-progress-step={row.step} data-assisted-progress-state={row.state} className="flex items-start gap-2">
            <StepIcon state={row.state} outcome={view.outcome} />
            <span className="min-w-0 flex-1">
              <span className={cn(
                'block text-caption font-semibold',
                row.state === 'pending' ? 'text-nomi-ink-40' : 'text-nomi-ink',
              )}>
                {stepTitle(row.step)}
              </span>
              <span className="mt-0.5 block text-micro leading-relaxed text-nomi-ink-40">
                {t(`onboardingProviders.assistedOnboarding.progress.steps.${row.step}.body`)}
                {' · '}
                {/* 灰字是**真实 stage 名**（integrationContract.ts 的词表），排错时对得上日志。 */}
                <code className="font-mono">{row.stages.join(' → ')}</code>
              </span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  )
}
