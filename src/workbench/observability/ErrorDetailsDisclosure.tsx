import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconChevronDown, IconChevronRight } from '@tabler/icons-react'
import { WorkbenchButton } from '../../design/actions'
import { describeSurfaceFailure } from './classifyError'
import { FeedbackButton } from '../../ui/community/FeedbackButton'
import i18n from '../../i18n'
import { cn } from '../../utils/cn'
import { NODE_SCROLL_REGION_CLASS_NAME } from '../generationCanvas/nodes/nodeScrollRegionClassName'
import { copyFailureDetails } from '../generationCanvas/nodes/copyFailureDetails'

/** 展开后的原始错误全文（可选中、可滚动）。 */
export function TechnicalDetailsBlock({ raw, quote }: { raw: string; quote?: string }): JSX.Element {
  return (
    <pre
      className={cn(NODE_SCROLL_REGION_CLASS_NAME, 'mb-2 max-h-[88px] select-text overflow-auto whitespace-pre-wrap break-all rounded-nomi-sm bg-nomi-ink-05 p-2 font-nomi-mono text-micro text-nomi-ink-60')}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {quote && <span className="block text-nomi-ink-60">{i18n.t('generationCommon.error.providerMessage')}{quote}</span>}
      {raw}
    </pre>
  )
}

/**
 * 卡片正文里的服务商原话——只给 taxonomy 判成「原话放正文」的那几类（`GenerationErrorReport.bodyQuote`）。
 * 标明是谁说的；默认最多两行，量出来放不下才给「展开」，点开看全文。和技术详情里的原话二选一，同一句只出现一处。
 * 展开后不把卡撑破：外层正文区是 flex 列，这块跟着收到剩余高度为止、原话在自己框里滚，「收起」是框里不收缩的最后一行，
 * 所以永远整颗可见、不压按钮行（12-16 样张：展开态「收起」被按钮行盖住半截、末行被切）。最矮也留够两行原话加开关，
 * 节点再小就交给外层正文区滚。底部 mb-2 和技术详情块同一个间距，不贴按钮行。
 */
export function ProviderQuote({ text, className }: { text: string; className?: string }): JSX.Element {
  const { t } = useTranslation()
  const textRef = React.useRef<HTMLParagraphElement>(null)
  const [open, setOpen] = React.useState(false)
  const [clamped, setClamped] = React.useState(false)
  React.useLayoutEffect(() => {
    const element = textRef.current
    if (!element || open) return
    const measure = () => setClamped(element.scrollHeight > element.clientHeight + 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [text, open])
  return (
    <figure
      data-provider-quote
      className={cn(
        'm-0 mb-2 flex flex-col rounded-nomi-sm bg-nomi-ink-05 px-2 py-1.5 text-caption leading-relaxed',
        open && 'min-h-[calc(3lh+0.75rem)]',
        className,
      )}
    >
      <p
        ref={textRef}
        className={cn('m-0 select-text cursor-text break-words text-nomi-ink', open ? cn(NODE_SCROLL_REGION_CLASS_NAME, 'min-h-0 overflow-y-auto') : 'line-clamp-2')}
        onPointerDown={open ? (event) => event.stopPropagation() : undefined}
      >
        <span className="text-nomi-ink-40">{t('generationCommon.error.providerMessage')}</span>
        {text}
      </p>
      {clamped || open ? (
        <WorkbenchButton
          size="sm"
          aria-expanded={open}
          onClick={(event) => {
            event.stopPropagation()
            setOpen(value => !value)
          }}
          className="h-auto shrink-0 self-start border-0 bg-transparent p-0 text-micro text-nomi-ink-40 hover:text-nomi-ink"
        >
          {open ? t('generationCommon.error.quoteCollapse') : t('generationCommon.error.quoteExpand')}
        </WorkbenchButton>
      ) : null}
    </figure>
  )
}

/** 「复制详情」：把原始错误全文放进剪贴板，点后短暂显示「已复制」。 */
export function CopyDetailsButton({ raw }: { raw: string }): JSX.Element {
  const { t } = useTranslation()
  const [copied, setCopied] = React.useState(false)
  const handleCopy = React.useCallback(
    async (event: React.MouseEvent) => {
      event.stopPropagation()
      if (await copyFailureDetails(raw)) {
        setCopied(true)
        window.setTimeout(() => setCopied(false), 1200)
      }
    },
    [raw],
  )
  return (
    <WorkbenchButton size="sm" onClick={handleCopy} className="h-auto border-0 bg-transparent p-0 shrink-0 whitespace-nowrap text-caption text-nomi-ink-40 hover:text-nomi-ink">
      {copied ? t('generationCommon.error.copied') : t('generationCommon.error.copyDetails')}
    </WorkbenchButton>
  )
}

/** 「技术详情」开关（展开 / 收起 TechnicalDetailsBlock）。 */
export function TechnicalDetailsToggle({ open, onToggle }: { open: boolean; onToggle: () => void }): JSX.Element {
  const { t } = useTranslation()
  return (
    <WorkbenchButton
      size="sm" iconTier="corner"
      onClick={(event) => {
        event.stopPropagation()
        onToggle()
      }}
      aria-expanded={open}
      className="h-auto border-0 bg-transparent p-0 inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap text-micro text-nomi-ink-40 hover:text-nomi-ink-60"
    >
      {t('generationCommon.error.technicalDetails')}
      {open ? <IconChevronDown aria-hidden /> : <IconChevronRight aria-hidden />}
    </WorkbenchButton>
  )
}

type DisclosureProps = { raw: string; quote?: string; primary?: React.ReactNode; children?: React.ReactNode }

export function ErrorDetailsDisclosure(props: DisclosureProps): JSX.Element {
  const copyText = [props.quote, props.raw].filter(Boolean).join('\n')
  return <Disclosure key={copyText} {...props} copyText={copyText} />
}

function Disclosure({ raw, quote, primary, children, copyText }: DisclosureProps & { copyText: string }): JSX.Element {
  const [open, setOpen] = React.useState(false)
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {primary}
        {copyText && <CopyDetailsButton raw={copyText} />}
        {children}
        {copyText && <TechnicalDetailsToggle open={open} onToggle={() => setOpen(value => !value)} />}
      </div>
      {open && <TechnicalDetailsBlock raw={raw} quote={quote} />}
    </div>
  )
}

const UNKNOWN_SURFACE_COPY = {
  export: { reason: 'timelinePreview.exportFailed', hint: 'generationCommon.production.description.submissionUnknown' },
  playback: { reason: 'generationCommon.error.surface.playback.reason', hint: 'generationCommon.error.surface.playback.hint' },
  shotTable: { reason: 'generationCommon.error.surface.shotTable.reason', hint: 'generationCommon.error.surface.shotTable.hint' },
  shotTableDialogue: { reason: 'generationCommon.error.surface.shotTableDialogue.reason', hint: 'generationCommon.error.surface.shotTableDialogue.hint' },
  rewrite: { reason: 'generationCommon.error.surface.rewrite.reason', hint: 'generationCommon.error.surface.rewrite.hint' },
} as const

type FailureSurface = keyof typeof UNKNOWN_SURFACE_COPY

export function SurfaceFailure({ raw, title, surface, primary }: { raw: string; title?: (reason: string, recognized: boolean) => string; surface?: FailureSurface; primary?: React.ReactNode }): JSX.Element {
  const { t } = useTranslation()
  const report = describeSurfaceFailure(raw)
  const fallback = report.kind === 'unknown' && surface ? UNKNOWN_SURFACE_COPY[surface] : undefined
  const reason = fallback ? t(fallback.reason) : report.reason
  const hint = fallback ? t(fallback.hint) : report.hint
  const request = { errorKind: report.identity.code, problem: report.identity, summary: reason }
  return <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
    <p className="m-0 font-medium">{title ? title(reason, report.kind !== 'unknown') : reason}</p>
    <p className="m-0 text-nomi-ink-60">{hint}</p>
    <ErrorDetailsDisclosure raw={report.raw} primary={primary}>
      <FeedbackButton request={request} />
    </ErrorDetailsDisclosure>
  </div>
}
