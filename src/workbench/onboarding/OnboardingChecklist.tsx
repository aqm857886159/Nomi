/**
 * 上手 4 步进度（被动指示，不带走查——引导走查归首页触发的 JourneyTour）。
 *
 * 10-08 外壳重设计：入口从顶栏右簇的「上手 N/4」下拉**收纳进设置「通用」最上面**（设计卡归位表；
 * 09-08 A1 Rail 板「上手清单 → 设置 › 上手，未完成时在设置钮上冒一个点」）。所以这里拆成两件：
 *   - `useOnboardingProgress()`：**常驻**在顶栏里跑（只为设置钮上那个点 + 把达成的步落盘），不画任何东西；
 *   - `OnboardingChecklistSection`：设置「通用」里那一块清单（步骤、下一步高亮、手册入口、不再提示）。
 * 四步随**真实行为**自动打勾：
 *   1 接入模型   = 有可用文本模型（hasTextModel）
 *   2 拆一个镜头 = 画布出现节点
 *   3 生成一张   = 任一节点 status === 'success'
 *   4 导出成片   = 一次 MP4 导出成功（TimelinePreview 处 markChecklistStep）
 * 退出三条路不变：① 4/4 全做完；② 用户点「不再提示」；③ 首次显示满 2 天仍未完成 → 自动永久关闭。
 */
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconCheck, IconChevronRight, IconMap } from '@tabler/icons-react'
import { cn } from '../../utils/cn'
import { DesignButton, DesignProgress, ICON_TIERS } from '../../design'
import { openApimartConnect } from '../../ui/onboarding/apimartConnectRoute'
import type { ChecklistStep } from './onboardingState'
import { useOnboardingProgress } from './onboardingProgress'

/** 设置「关于 › 帮助与引导」里的上手清单。默认做完/关掉/过期后不出现；点进引导子页时传 forceVisible 始终可见。 */
export function OnboardingChecklistSection({ forceVisible = false }: { forceVisible?: boolean } = {}): JSX.Element | null {
  const { t } = useTranslation()
  const progress = useOnboardingProgress()
  const steps: { key: ChecklistStep; label: string; hint: string }[] = [
    { key: 'model', label: t('onboarding.steps.model.label'), hint: t('onboarding.steps.model.hint') },
    { key: 'storyboard', label: t('onboarding.steps.storyboard.label'), hint: t('onboarding.steps.storyboard.hint') },
    { key: 'generated', label: t('onboarding.steps.generated.label'), hint: t('onboarding.steps.generated.hint') },
    { key: 'exported', label: t('onboarding.steps.exported.label'), hint: t('onboarding.steps.exported.hint') },
  ]
  if (!forceVisible && !progress.active) return null
  return (
    <section
      data-onboarding-checklist="settings"
      aria-label={t('onboarding.panelLabel')}
      className="space-y-4 overflow-hidden rounded-nomi-lg border border-nomi-line-soft bg-nomi-ink-05/40"
    >
      <header className="flex items-center gap-2 px-3 pt-3">
        <span className="text-body-sm font-semibold text-nomi-ink">{t('onboarding.panelLabel')}</span>
        <span className="text-caption font-medium tabular-nums text-nomi-ink-40">{progress.doneCount} / {progress.total}</span>
      </header>
      <DesignProgress value={(progress.doneCount / progress.total) * 100} size="xs" className="mx-3" />
      <ul className="m-0 grid list-none gap-1 px-2 sm:grid-cols-2">
        {steps.map((step) => {
          const done = progress.effective[step.key]
          const isNext = !done && step.key === progress.nextKey
          const canConnect = step.key === 'model' && !done
          const body = (
            <span className="flex w-full min-w-0 items-start gap-2 text-left">
              <span
                className={cn(
                  'mt-px grid size-5 shrink-0 place-items-center rounded-full',
                  done ? 'bg-nomi-accent text-nomi-paper' : isNext ? 'border-2 border-nomi-accent' : 'border-2 border-nomi-ink-20',
                )}
              >
                {done ? <IconCheck size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" /> : null}
              </span>
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <span className={cn('block text-body-sm font-medium leading-5', done ? 'text-nomi-ink-40' : isNext ? 'text-nomi-accent' : 'text-nomi-ink')}>
                  {step.label}
                </span>
                {!done ? <span className="mt-px block text-caption font-normal leading-4 text-nomi-ink-60">{step.hint}</span> : null}
              </span>
              {canConnect ? <IconChevronRight size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} className="mt-1 shrink-0 text-nomi-ink-60" aria-hidden="true" /> : null}
            </span>
          )
          return (
            <li
              key={step.key}
              data-step={step.key}
              data-done={done ? 'true' : 'false'}
              className={cn('rounded-nomi-sm', isNext && 'bg-nomi-accent-soft')}
            >
              {canConnect ? (
                <DesignButton
                  type="button"
                  size="xs"
                  variant="subtle"
                  onClick={openApimartConnect}
                  data-onboarding-step-connect="true"
                  className="!block !h-auto w-full !rounded-nomi-sm !border-0 !p-2 text-left hover:bg-nomi-ink-05 [&_.mantine-Button-inner]:!block [&_.mantine-Button-inner]:!h-auto [&_.mantine-Button-inner]:!w-full [&_.mantine-Button-label]:!block [&_.mantine-Button-label]:!h-auto [&_.mantine-Button-label]:!w-full [&_.mantine-Button-label]:!overflow-visible [&_.mantine-Button-label]:!whitespace-normal"
                >
                  {body}
                </DesignButton>
              ) : (
                <div className="p-2">{body}</div>
              )}
            </li>
          )
        })}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-nomi-line-soft px-3 py-2">
        {/* 手册入口：开同一个 nomi-open-handbook 事件。 */}
        <DesignButton
          type="button"
          size="xs"
          variant="subtle"
          leftSection={<IconMap size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden="true" />}
          onClick={() => window.dispatchEvent(new CustomEvent('nomi-open-handbook'))}
          className="text-nomi-accent hover:text-nomi-ink"
        >
          {t('onboarding.fullHandbook')}
        </DesignButton>
        <DesignButton
          type="button"
          size="xs"
          variant="subtle"
          onClick={progress.dismiss}
          className="text-nomi-ink-60 hover:text-nomi-ink"
          data-onboarding-dismiss
        >
          {t('onboarding.dismiss')}
        </DesignButton>
      </div>
    </section>
  )
}
