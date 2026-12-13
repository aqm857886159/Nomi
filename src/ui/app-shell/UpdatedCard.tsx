// 更新后第一次打开出一次的「已更新到 x」卡：标题句 + 最多 3 条轻底要点胶囊 + 完整说明 + ✕，只出一次。
// 跳了几版就合成一张（「从 0.22.5 更新到 0.24.0」）。外壳线把它摆进项目库通知位：`<UpdatedCard />`。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconCheck, IconCircleCheck, IconX } from '@tabler/icons-react'
import { ICON_TIERS, PhraseText, WorkbenchIconButton } from '../../design'
import { cn } from '../../utils/cn'
import { buildReleaseNotesUrl, deriveUpdatedCard } from '../../../electron/shared/updateReminder'
import { LIBRARY_STRIP_SURFACE } from './HotfixBanner'
import { FullNotesLink } from './UpdateDialog'
import { useUpdateLocale } from './useUpdateLocale'
import { useUpdater } from './useUpdater'
import { dismissUpdatedCard, useUpdateStore } from './updateStore'

export function UpdatedCardView({ fromVersion, toVersion, headline, items, telemetryFixes, releaseUrl, onDismiss }: {
  /** 跳了几版才给：标题写「从 A 更新到 B」。 */
  fromVersion?: string | null
  toVersion: string
  headline: string | null
  items: readonly string[]
  telemetryFixes?: readonly string[]
  releaseUrl: string
  onDismiss?: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const title = fromVersion
    ? t('updateReminder.updated.titleRange', { from: fromVersion, to: toVersion })
    : t('updateReminder.updated.title', { version: toVersion })
  return (
    <section className={cn('shrink-0 flex items-start gap-3 px-4 py-3', LIBRARY_STRIP_SURFACE)} data-update-updated-card={toVersion}>
      <IconCircleCheck
        size={ICON_TIERS.bar.size}
        stroke={ICON_TIERS.bar.stroke}
        className="mt-0.5 shrink-0 text-nomi-accent"
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-body-sm font-semibold text-nomi-ink">{title}</span>
          {headline ? <span className="text-body-sm text-nomi-ink-60"><PhraseText>{headline}</PhraseText></span> : null}
        </div>
        {items.length ? (
          <ul className="m-0 mt-2 flex list-none flex-wrap gap-1.5 p-0">
            {items.map((item) => (
              <li
                key={item}
                className="inline-flex max-w-full items-center gap-1.5 rounded-nomi-sm bg-nomi-ink-05 px-2 py-0.5 text-caption text-nomi-ink-80"
              >
                <IconCheck
                  size={ICON_TIERS.corner.size}
                  stroke={ICON_TIERS.corner.stroke}
                  className="shrink-0 text-nomi-ink-40"
                  aria-hidden="true"
                />
                <span className="min-w-0 break-words"><PhraseText>{item}</PhraseText></span>
              </li>
            ))}
          </ul>
        ) : null}
        {telemetryFixes?.length ? (
          <div
            data-updated-telemetry-fixes
            className="mt-2.5 flex flex-col gap-1 border-t border-nomi-line pt-2"
          >
            <span className="text-caption font-semibold text-nomi-ink">
              {t('updateReminder.updated.telemetryFixesTitle')}
            </span>
            <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
              {telemetryFixes.map((fix) => (
                <li key={fix} className="text-caption leading-5 text-nomi-ink-80">
                  <PhraseText>{fix}</PhraseText>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
          <FullNotesLink href={releaseUrl} />
          <span data-updated-telemetry-hint className="text-caption text-nomi-ink-40">
            {t('updateReminder.updated.telemetrySettingsHint')}
          </span>
        </div>
      </div>
      <WorkbenchIconButton
        size="sm"
        iconTier="corner"
        label={t('common.close')}
        icon={<IconX aria-hidden="true" />}
        onClick={onDismiss}
        className="shrink-0 border-0 bg-transparent"
      />
    </section>
  )
}

export function UpdatedCard(): JSX.Element | null {
  useUpdater() // 保持对主进程的订阅
  const card = useUpdateStore((state) => state.memory.updatedCard)
  const locale = useUpdateLocale()
  const view = deriveUpdatedCard(card, locale)
  if (!view) return null
  return (
    <UpdatedCardView
      fromVersion={view.fromVersion}
      toVersion={view.toVersion}
      headline={view.headline}
      items={view.items}
      telemetryFixes={view.telemetryFixes}
      releaseUrl={buildReleaseNotesUrl(view.toVersion)}
      onDismiss={dismissUpdatedCard}
    />
  )
}
