import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconClockSearch, IconRefresh } from '@tabler/icons-react'
import { cn } from '../../../utils/cn'
import { DecisionBar, NomiOverflowRow, TooltipProvider, WorkbenchButton, type NomiOverflowRowItem } from '../../../design'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { recoverableCopyKeys } from '../model/recoverableCopy'
import { classifyGenerationError } from '../runner/generationRunController'
import { guardConfirmButtonKey } from '../spend/confirmEnter'
import { NODE_SCROLL_REGION_CLASS_NAME, useNodeScrollMore } from './nodeScrollRegionClassName'
import { copyFailureDetails } from './copyFailureDetails'
import { CopyDetailsButton, TechnicalDetailsBlock, TechnicalDetailsToggle } from '../../observability/ErrorDetailsDisclosure'

/**
 * 可找回态（recoverable）—— 节点正文内联面板。
 *
 * 异步任务轮询超时但**上游可能仍在跑/已出片**：刻意不进红色错误桶（那会误导用户以为白花了钱），
 * 而是中性提示 + 「重新拉取结果」一键找回（query 非 generate，不扣费、不弹确认）。
 * 续查身份来自节点的运行记录号；老记录才用 vendor/modelKey/kind/taskId 重建查询，
 * 故重启 App 后这个按钮照样能把片子拉回来。视觉与 NodeErrorReport 同骨架（铺满正文），但用中性纸底。
 *
 * 最后一次取回失败的原话（node.error）照失败卡的样子给出来：服务商原话 + 复制详情 + 技术详情（#1213）。
 * 以前这里只有固定文案，HTTP 503「无可用渠道」/ 404 / 出站被拦这些各有下一步的原因全被吞掉，
 * 用户点「重新拉取」撞同一堵墙也不知道为什么。三件套与失败卡共用一份实现。
 */
export function NodeRecoverableReport({
  node,
  onRecover,
  onReleaseRegenerate,
  onDismiss,
  belowResult = false,
}: {
  node: Pick<GenerationCanvasNode, 'id' | 'runs' | 'error' | 'meta'>
  onRecover: () => void
  onReleaseRegenerate?: () => void
  onDismiss?: () => void
  /** 有旧成品时由外层提示行定位与量高，不覆盖预览。 */
  belowResult?: boolean
}): JSX.Element {
  const { t } = useTranslation()
  const copy = recoverableCopyKeys(node)
  const [pending, setPending] = React.useState(false)
  const [showRaw, setShowRaw] = React.useState(false)
  const { className: scrollClassName, ...scrollProps } = useNodeScrollMore()
  const lastFailure = typeof node.error === 'string' && node.error.trim() ? node.error : ''
  const report = React.useMemo(() => (lastFailure ? classifyGenerationError(lastFailure) : null), [lastFailure])

  const handleRecover = React.useCallback(
    (event: React.MouseEvent) => {
      event.stopPropagation()
      if (pending) return
      setPending(true)
      onRecover()
    },
    [onRecover, pending],
  )

  const handleDismiss = React.useCallback(
    (event: React.MouseEvent) => {
      event.stopPropagation()
      onDismiss?.()
    },
    [onDismiss],
  )

  const regenerateLabel = t('generationCommon.observability.action.releaseRegenerate.main')
  const handleRegenerate = React.useCallback(
    (event?: { stopPropagation: () => void }) => {
      event?.stopPropagation()
      onReleaseRegenerate?.()
    },
    [onReleaseRegenerate],
  )
  const dismissLabel = t('generationCommon.recoverable.dismiss')
  const textButton = 'shrink-0 whitespace-nowrap text-caption text-nomi-ink-40 hover:text-nomi-ink'
  const detailItems: NomiOverflowRowItem[] = [
    ...(onReleaseRegenerate ? [{
      id: 'regenerate',
      node: (
        <WorkbenchButton size="sm" variant="default" onKeyDown={guardConfirmButtonKey} onClick={handleRegenerate} aria-label={regenerateLabel} className="shrink-0 whitespace-nowrap">
          {regenerateLabel}
        </WorkbenchButton>
      ),
      menuItem: { label: regenerateLabel, onSelect: () => handleRegenerate() },
    }] : []),
    ...(report ? [{
      id: 'copy',
      node: <CopyDetailsButton raw={report.raw} />,
      menuItem: { label: t('generationCommon.error.copyDetails'), onSelect: () => { void copyFailureDetails(report.raw) } },
    }] : []),
    ...(onDismiss ? [{
      id: 'dismiss',
      node: <button type="button" onClick={handleDismiss} className={textButton}>{dismissLabel}</button>,
      menuItem: { label: dismissLabel, onSelect: () => onDismiss() },
    }] : []),
    ...(report ? [{
      id: 'technical',
      node: <TechnicalDetailsToggle open={showRaw} onToggle={() => setShowRaw((value) => !value)} />,
      menuItem: { kind: 'checkbox' as const, label: t('generationCommon.error.technicalDetails'), checked: showRaw, onCheckedChange: () => setShowRaw((value) => !value) },
    }] : []),
  ]

  return (
    <div
      role="status"
      aria-label={t(copy.aria)}
      className={cn(
        'flex flex-col rounded-nomi p-4',
        belowResult ? 'relative' : 'absolute inset-0 z-[5]',
        // 不透明纸底盖住棋盘格占位；细描边用中性 line（非 danger）——一眼是「等待中/可找回」不是「失败」。
        'bg-nomi-paper border border-nomi-line',
      )}
    >
      <div className="flex items-start gap-2">
        <IconClockSearch size={16} stroke={1.6} className="mt-[1px] shrink-0 text-nomi-ink-60" />
        <span className="select-text cursor-text text-body font-bold leading-snug text-nomi-ink">
          {t(copy.title)}
        </span>
      </div>
      <div {...scrollProps} className={cn(NODE_SCROLL_REGION_CLASS_NAME, scrollClassName, 'min-h-0 flex-1 overflow-y-auto')}>
        <p className="mt-2 select-text cursor-text text-caption leading-relaxed text-nomi-ink-60">
          {t(copy.description)}
        </p>
        {report && showRaw ? (
          <div className="mt-2">
            {/* 可找回卡正文只讲「怎么取回」，不摆原话：判成「原话放正文」的那份也收在这里，原话仍只出现一处。 */}
            <TechnicalDetailsBlock raw={report.raw} quote={report.providerMessage ?? report.bodyQuote?.text} />
          </div>
        ) : null}
      </div>

      {/* 一行、永不出卡：主操作「重新取回」在最右、任何宽度都露在外面，其余在它左边，收进设计系统唯一的 NomiOverflowRow（和失败卡同一套，
          量出来放不下才从右往左收进「⋯」；「再发一次」排第一，所以最后才收，进菜单后走同一个确认流程）。 */}
      <div data-board="retired.fail-footer-overflow">
        <DecisionBar
          className="flex-nowrap"
          leading={
            <TooltipProvider delayDuration={120}>
              <NomiOverflowRow
                groups={[{ id: 'recoverable-actions', items: detailItems }]}
                overflowLabel={t('generationCommon.error.moreActions')}
                overflowButtonClassName="size-6"
                className="min-h-7 justify-end [&>[data-overflow-item]:not([data-overflow-item=technical])>*]:mr-1 [&>[data-overflow-item=technical]]:pr-0"
              />
            </TooltipProvider>
          }
          primaryLabel={<>
            <IconRefresh className={cn(pending && 'animate-spin')} />
            {pending ? t('generationCommon.recoverable.recovering') : t('generationCommon.production.runAction.retry-retrieval')}
          </>}
          primaryDisabled={pending}
          onPrimary={handleRecover}
        />
      </div>
    </div>
  )
}
