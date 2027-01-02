import React, { type JSX } from 'react'
import { IconAlertTriangle, IconCheck, IconChevronRight, IconPlayerStop } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import type { DesktopHttpCertificationRun } from '../../desktop/onboardingBridgeTypes'
import { DesignButton, ICON_TIERS, IconActionButton, NomiLoadingMark } from '../../design'
import { cn } from '../../utils/cn'
import { AdapterVerificationScreen } from './AdapterVerificationScreen'
import { adapterModelRecovery } from './adapterFailureAdvice'
import { AiAssistedOnboardingSection } from './AiAssistedOnboardingSection'
import { useConnectedModelAssistants } from './useConnectedModelAssistants'
import { adapterRunProgress, isAdapterRunTerminal } from './adapterVerificationViewModel'
import { SettingsPageHeader } from '../../workbench/settings/SettingsPrimitives'
import type { useModelSettingsPageFocus } from './useModelSettingsPageFocus'

function taskIcon(run: DesktopHttpCertificationRun): JSX.Element {
  if (!isAdapterRunTerminal(run.stage)) return <NomiLoadingMark size={16} decorative />
  if (run.stage === 'completed') return <IconCheck size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} aria-hidden="true" />
  return <IconAlertTriangle size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} aria-hidden="true" />
}

export function AdapterTaskList({
  runs,
  onOpen,
  onCancel,
}: {
  runs: DesktopHttpCertificationRun[]
  onOpen: (run: DesktopHttpCertificationRun) => void
  onCancel: (run: DesktopHttpCertificationRun) => void
}): JSX.Element | null {
  const { t } = useTranslation()
  if (runs.length === 0) return null

  return (
    <section className="overflow-hidden rounded-nomi-lg border border-nomi-line-soft bg-nomi-ink-05/40 px-3 py-2" data-adapter-task-list>
      <div className="mb-1 px-1 text-micro font-semibold text-nomi-ink-60">
        {t('onboardingProviders.workspace.tasks')}
      </div>
      <div className="divide-y divide-nomi-line-soft">
        {runs.map((run) => {
          const progress = adapterRunProgress(run)
          const terminal = isAdapterRunTerminal(run.stage)
          return (
            <div key={run.id} className="flex min-h-11 items-center gap-1">
              <DesignButton
                type="button"
                size="xs"
                variant="subtle"
                onClick={() => onOpen(run)}
                className="group !block !h-auto min-w-0 flex-1 !rounded-nomi-sm !border-0 !px-1 !py-1.5 text-left hover:bg-nomi-paper [&_.mantine-Button-inner]:!block [&_.mantine-Button-inner]:!h-auto [&_.mantine-Button-inner]:!w-full [&_.mantine-Button-label]:!block [&_.mantine-Button-label]:!h-auto [&_.mantine-Button-label]:!w-full [&_.mantine-Button-label]:!overflow-visible [&_.mantine-Button-label]:!whitespace-normal"
                aria-label={t('onboardingProviders.workspace.openTask', { name: run.vendorName })}
              >
                <span className="flex w-full min-w-0 items-center gap-2 text-left">
                  <span
                    className={cn(
                      'grid size-7 shrink-0 place-items-center rounded-full',
                      terminal
                        ? run.stage === 'completed'
                          ? 'bg-workbench-success-soft text-workbench-success-ink'
                          : run.stage === 'partial'
                            ? 'bg-nomi-warning-soft text-nomi-warning-ink'
                            : 'bg-workbench-danger-soft text-workbench-danger-ink'
                        : 'bg-nomi-accent-soft text-nomi-accent',
                    )}
                  >
                    {taskIcon(run)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-caption font-semibold text-nomi-ink">{run.vendorName}</span>
                    <span className="block truncate text-micro font-normal text-nomi-ink-60">
                      {t(`onboardingProviders.adapterVerification.stage.${run.stage}`, { model: run.currentModelKey || '' })}
                      {' / '}
                      {t('onboardingProviders.adapterVerification.progress', { completed: progress.completed, total: progress.total })}
                    </span>
                  </span>
                  <IconChevronRight size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} className="shrink-0 text-nomi-ink-60 group-hover:text-nomi-accent" aria-hidden="true" />
                </span>
              </DesignButton>
              {!terminal ? (
                <IconActionButton
                  size={28}
                  onClick={() => onCancel(run)}
                  className="!size-7 shrink-0 text-nomi-ink-60 hover:bg-nomi-paper hover:text-workbench-danger-ink"
                  aria-label={t('onboardingProviders.workspace.cancelTask', { name: run.vendorName })}
                  title={t('onboardingProviders.workspace.cancelTask', { name: run.vendorName })}
                  icon={<IconPlayerStop size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} aria-hidden="true" />}
                />
              ) : null}
            </div>
          )
        })}
      </div>
    </section>
  )
}

export function AdapterTaskWorkspace({
  run,
  savedBaseUrlFor,
  assistedModelKey,
  assistantFocus,
  onAssistedConnect,
  onBack,
  onDone,
  onCancel,
  onRetry,
  onSelfConnect,
  onRecoverConnection,
}: {
  run?: DesktopHttpCertificationRun
  savedBaseUrlFor: (modelKey: string) => string | undefined
  assistedModelKey?: string
  assistantFocus?: ReturnType<typeof useModelSettingsPageFocus>
  onAssistedConnect: (modelKey: string) => void
  onBack: () => void
  /** 底部「完成 / 后台运行」：任务成功后带人去模型落脚的那条连接（finishAdapterRunNavigation）；页头返回仍是退一层。 */
  onDone: () => void
  onCancel: () => void
  onRetry: (modelKey?: string) => void
  onSelfConnect: (modelKey: string) => void
  onRecoverConnection: (target: 'baseUrl' | 'apiKey') => void
}): JSX.Element {
  const { t } = useTranslation()
  const selected = assistedModelKey && run?.models.find(model => model.modelKey === assistedModelKey)
  const { ref, clients } = useConnectedModelAssistants()
  const task = run && selected && clients.length ? adapterModelRecovery(run, selected, savedBaseUrlFor(selected.modelKey))?.task : undefined
  return (
    <div
      ref={ref}
      className="flex h-full min-h-0 flex-col"
      data-model-settings-page="verification"
      data-adapter-run-id={run?.id}
      onKeyDownCapture={assistantFocus?.onKeyDownCapture}
      onFocusCapture={assistantFocus?.onFocusCapture}
    >
      <SettingsPageHeader
        title={run?.vendorName || t('onboardingProviders.workspace.taskMissingTitle')}
        subtitle={task ? t('onboardingProviders.assistedOnboarding.task.title') : undefined}
        backLabel={t('common.back')}
        onBack={onBack}
      />
      <div className="mx-auto w-full max-w-[760px] flex-1 overflow-y-auto p-5">
        {task ? (
          <>
            <AiAssistedOnboardingSection key={`${run?.id}/${task.modelKey}`} session={null} task={{ ...task, clients }} />
            <div className="mt-3 flex justify-end">
              <DesignButton size="xs" variant="subtle" onClick={() => onSelfConnect(task.modelKey)}>
                {t('onboardingProviders.adapterVerification.action.manualSetup')}
              </DesignButton>
            </div>
          </>
        ) : run ? (
          <AdapterVerificationScreen
            run={run}
            savedBaseUrlFor={savedBaseUrlFor}
            assistantButtonRef={assistantFocus?.buttonRef}
            onAssistedConnect={clients.length ? onAssistedConnect : undefined}
            onClose={onDone}
            onCancel={onCancel}
            onRetry={onRetry}
            onSelfConnect={(modelKey) => onSelfConnect(modelKey)}
            onRecoverConnection={onRecoverConnection}
          />
        ) : (
          <div className="border-l-2 border-nomi-warning bg-nomi-ink-05 px-3 py-2 text-caption text-nomi-ink-60">
            {t('onboardingProviders.workspace.taskMissing')}
          </div>
        )}
      </div>
    </div>
  )
}
