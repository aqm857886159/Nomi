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

type DisclosureProps = { raw: string; primary?: React.ReactNode; children?: React.ReactNode }

export function ErrorDetailsDisclosure(props: DisclosureProps): JSX.Element {
  return <Disclosure key={props.raw} {...props} />
}

function Disclosure({ raw, primary, children }: DisclosureProps): JSX.Element {
  const [open, setOpen] = React.useState(false)
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {primary}
        {raw && <CopyDetailsButton raw={raw} />}
        {children}
        {raw && <TechnicalDetailsToggle open={open} onToggle={() => setOpen(value => !value)} />}
      </div>
      {open && <TechnicalDetailsBlock raw={raw} />}
    </div>
  )
}

const UNKNOWN_SURFACE_COPY = {
  playback: { reason: 'generationCommon.error.surface.playback.reason', hint: 'generationCommon.error.surface.playback.hint' },
  shotTable: { reason: 'generationCommon.error.surface.shotTable.reason', hint: 'generationCommon.error.surface.shotTable.hint' },
  rewrite: { reason: 'generationCommon.error.surface.rewrite.reason', hint: 'generationCommon.error.surface.rewrite.hint' },
} as const

type FailureSurface = keyof typeof UNKNOWN_SURFACE_COPY

export function SurfaceFailure({ raw, title, surface }: { raw: string; title?: (reason: string) => string; surface?: FailureSurface }): JSX.Element {
  const { t } = useTranslation()
  const report = describeSurfaceFailure(raw)
  const fallback = report.kind === 'unknown' && surface ? UNKNOWN_SURFACE_COPY[surface] : undefined
  const reason = fallback ? t(fallback.reason) : report.reason
  const hint = fallback ? t(fallback.hint) : report.hint
  const request = { errorKind: report.identity.code, problem: report.identity, summary: reason }
  return <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
    <p className="m-0 font-medium">{title ? title(reason) : reason}</p>
    <p className="m-0 text-nomi-ink-60">{hint}</p>
    <ErrorDetailsDisclosure raw={report.raw}>
      <FeedbackButton request={request} />
    </ErrorDetailsDisclosure>
  </div>
}
