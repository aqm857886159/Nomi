import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import {
  IconArrowRight, IconChevronLeft, IconChevronRight, IconExternalLink, IconSparkles,
} from '@tabler/icons-react'
import type { ShowcaseAction, ShowcaseContent, ShowcaseMedia } from '../../../electron/shared/releaseShowcase'
import { DesignModal, ICON_TIERS, NomiLogoMark, WorkbenchButton, WorkbenchIconButton } from '../../design'
import { cn } from '../../utils/cn'
import { MediaFrame, ReleaseHero } from './ReleaseShowcaseMedia'
import { mediaControl, useReleaseAsset, useUpdateLocale } from './useUpdateLocale'

export function FullNotesLink({ href }: { href: string }): JSX.Element {
  const { t } = useTranslation()
  return (
    <a href={href} target="_blank" rel="noreferrer"
      className="inline-flex items-center gap-1 text-caption text-nomi-ink-60 no-underline hover:text-nomi-ink">
      {t('updateReminder.dialog.fullNotes')}
      <IconExternalLink {...ICON_TIERS.corner} aria-hidden="true" />
    </a>
  )
}

export type ShowcaseNavigation = ({ openCanvas: () => void } | { chooseProject: () => void }) & {
  leaveSettings?: () => void
}

function TryAction({ action, navigation, onClose, overlay }: {
  overlay?: boolean
  action: ShowcaseAction
  navigation: ShowcaseNavigation
  onClose: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const label = action.label[useUpdateLocale()]
  const style = cn('inline-flex max-w-full items-center gap-1 whitespace-normal text-left text-body-sm font-semibold',
    overlay ? 'rounded-pill border border-nomi-media-ink/30 bg-nomi-overlay-chip px-3 py-1.5 text-nomi-media-ink backdrop-blur-md hover:bg-nomi-overlay-chip-strong hover:text-nomi-media-ink'
      : 'min-h-7 px-0 text-nomi-accent hover:text-nomi-accent hover:underline')
  if (action.kind === 'open-url') {
    return (
      <a data-showcase-action={action.kind} className={style} href={action.target}
        rel="noreferrer" target="_blank" onClick={onClose}>{label}<IconExternalLink {...ICON_TIERS.corner} aria-hidden="true" /></a>
    )
  }
  const run = () => {
    onClose()
    if (action.kind === 'open-canvas' || action.kind === 'open-docs') navigation.leaveSettings?.()
    switch (action.kind) {
      case 'open-settings': window.dispatchEvent(new CustomEvent('nomi-open-settings', { detail: { tab: action.target } })); break
      case 'open-docs': window.dispatchEvent(new CustomEvent('nomi-open-handbook')); break
      case 'open-canvas':
        if ('openCanvas' in navigation) navigation.openCanvas()
        else navigation.chooseProject()
        break
    }
  }
  return (
    <WorkbenchButton data-showcase-action={action.kind} variant="text" size="sm" iconTier="corner" onClick={run}
      className={style}>
      {action.kind === 'open-canvas' && 'chooseProject' in navigation ? t('updateReminder.showcase.chooseProject') : label}
      <IconArrowRight aria-hidden="true" />
    </WorkbenchButton>
  )
}

type Props = {
  opened?: boolean
  withinPortal?: boolean
  showcase: ShowcaseContent
  title: string
  currentVersion?: string | null
  actions: React.ReactNode
  onClose: () => void
  navigation?: ShowcaseNavigation
  localMedia?: boolean
  testId?: string
}

/** One Mantine layer for both the release and its zoom view. Escape unwinds one step at a time. */
export function ReleaseShowcaseView({ opened = true, withinPortal = false, showcase, title, currentVersion, actions, onClose, navigation, localMedia, testId }: Props): JSX.Element {
  const { t } = useTranslation()
  const locale = useUpdateLocale()
  const { hero, highlights, version } = showcase
  const groups = showcase.improvements[locale]
  const hidden = showcase.hiddenGroups?.[locale] ?? 0
  const fixes = showcase.telemetryFixes[locale]
  const resolve = useReleaseAsset(version, localMedia)
  const gallery = [hero, ...highlights].flatMap(({ media }) => media ? [media] : [])
  const [zoomIndex, setZoomIndex] = React.useState<number | null>(null)
  const zoom = zoomIndex === null ? undefined : gallery[zoomIndex]
  const beforeZoom = React.useRef<HTMLButtonElement | null>(null)
  const grid = React.useRef<HTMLDivElement>(null)
  const preview = React.useRef<HTMLDivElement>(null)
  const zoomed = !!zoom
  React.useEffect(() => {
    if (!opened) setZoomIndex(null)
  }, [opened])
  React.useLayoutEffect(() => {
    if (zoomed) preview.current?.focus()
    else if (beforeZoom.current) {
      beforeZoom.current.focus({ preventScroll: true })
      beforeZoom.current = null
    }
  }, [zoomed])
  const openZoom = (media: ShowcaseMedia) => (trigger: HTMLButtonElement) => {
    beforeZoom.current = trigger
    setZoomIndex(gallery.indexOf(media))
  }
  const stepZoom = (step: number) => {
    // The keyed player unmounts on every step. Keep keyboard focus on the persistent stage.
    if (preview.current?.querySelector('[data-showcase-media]')?.contains(document.activeElement)) {
      preview.current.focus({ preventScroll: true })
    }
    setZoomIndex((index) => index === null ? null : (index + step + gallery.length) % gallery.length)
  }
  const close = () => {
    if (zoomed) setZoomIndex(null)
    else onClose()
  }
  const navigate = (event: React.KeyboardEvent) => {
    if (event.altKey || event.metaKey || event.ctrlKey) return
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (!step) return
    if (zoomed) {
      event.preventDefault()
      stepZoom(step)
      return
    }
    if (!grid.current || !highlights.length) return
    event.preventDefault()
    const cards = Array.from(grid.current.querySelectorAll<HTMLElement>('article'))
    const index = cards.findIndex((card) => card.contains(event.target as Node))
    const next = index < 0 ? (step > 0 ? 0 : cards.length - 1) : (index + step + cards.length) % cards.length
    const card = cards[next]
    const target = card.querySelector<HTMLElement>('button, a') ?? card
    target.focus()
    card.scrollIntoView({ block: 'nearest' })
  }
  const action = (target?: ShowcaseAction, overlay = false) => navigation && target
    ? <TryAction overlay={overlay} action={target} navigation={navigation} onClose={onClose} /> : null
  const versionLabel = currentVersion && currentVersion !== version
    ? t('updateReminder.showcase.range', { from: currentVersion, version })
    : t('updateReminder.showcase.version', { version })
  return (
    <DesignModal opened={opened} centered withinPortal={withinPortal} closeOnClickOutside={!!navigation} innerScroll
      testId={testId} onKeyDown={navigate} onClose={close} size={zoom ? 1040 : 760}
      title={zoom ? zoom.alt[locale] : title} closeButtonProps={{ 'aria-label': t('common.close') }}
      classNames={{ header: 'border-b border-nomi-line-soft', title: 'block m-0 text-title font-semibold text-nomi-ink' }}
      header={(name) => (
        <span className="flex min-w-0 flex-1 items-center gap-2">
          {zoom ? <span aria-hidden="true" className="shrink-0 text-caption tabular-nums text-nomi-ink-60">{(zoomIndex ?? 0) + 1} / {gallery.length}</span>
            : navigation ? <IconSparkles {...ICON_TIERS.bar} className="shrink-0 text-nomi-accent" aria-hidden="true" /> : <NomiLogoMark size={22} />}
          {name}
        </span>
      )}
      actions={!zoom && <footer data-board="release.footer" className="border-t border-nomi-line-soft pt-3">{actions}</footer>}
    >
      {zoom && (
        <div ref={preview} data-showcase-zoom tabIndex={-1} className="relative mt-4 shrink-0" aria-live="polite">
          <MediaFrame key={zoomIndex} media={zoom} resolve={resolve} />
          {gallery.length > 1 && (
            <>
              <WorkbenchIconButton className={cn(mediaControl, 'absolute left-3 top-1/2 -translate-y-1/2')}
                icon={<IconChevronLeft />} label={t('updateReminder.showcase.previous')} onClick={() => stepZoom(-1)} />
              <WorkbenchIconButton className={cn(mediaControl, 'absolute right-3 top-1/2 -translate-y-1/2')}
                icon={<IconChevronRight />} label={t('updateReminder.showcase.next')} onClick={() => stepZoom(1)} />
            </>
          )}
        </div>
      )}
      <div data-board="release.content" className={cn('min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain pt-4', zoom && 'hidden')}>
        <section>
          <ReleaseHero hero={hero} versionLabel={versionLabel} resolve={resolve} suspended={zoomed}
            onZoom={hero.media && openZoom(hero.media)} action={action(hero.action, !!hero.media)} />
          {!hero[locale].headline && !groups.length && !fixes.length && <p className="text-body-sm text-nomi-ink-60">{t('updateReminder.showcase.empty')}</p>}
        </section>
        {!!highlights.length && (
          <div ref={grid} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {highlights.map((card, index) => (
              <article key={index} tabIndex={-1} className={cn('group flex min-w-0 flex-col overflow-hidden rounded-nomi border border-nomi-line bg-nomi-ink-05 focus-within:border-nomi-ink-40',
                index === 2 && highlights.length === 3 && 'sm:col-span-2')}>
                {card.media && <MediaFrame key={resolve(card.media.src)} media={card.media} badge={card[locale].badge}
                  resolve={resolve} suspended={zoomed} onZoom={openZoom(card.media)} />}
                <div className="flex flex-1 flex-col items-start gap-1 p-3.5">
                  <h4 className="m-0 max-w-full break-words text-body font-bold">{card[locale].headline}</h4>
                  <p className="m-0 max-w-full flex-1 break-words text-body-sm leading-snug text-nomi-ink-60">{card[locale].summary}</p>
                  {action(card.action)}
                </div>
              </article>
            ))}
          </div>
        )}
        {(groups.length > 0 || hidden > 0) && (
          <details open={!hero.media} className="border-t border-nomi-line-soft pt-3 text-body-sm">
            <summary className="cursor-pointer font-medium">{t('updateReminder.showcase.improvements')}</summary>
            {groups.map(({ heading, items }, index) => (
              <section key={index} className="mt-3">
                {heading && <h4 className="m-0 text-caption font-semibold">{heading}</h4>}
                <ul className="m-0 mt-1 space-y-1 pl-4 text-nomi-ink-80">{items.map((item, i) => <li key={i}>{item}</li>)}</ul>
              </section>
            ))}
            {hidden > 0 && <p className="text-caption text-nomi-ink-60">{t('updateReminder.dialog.moreGroups', { count: hidden })}</p>}
          </details>
        )}
        {!!fixes.length && (
          <section data-updated-telemetry-fixes className="space-y-2 rounded-nomi-sm bg-nomi-ink-05 p-3 text-body-sm">
            <h4 className="m-0 font-semibold">{t('updateReminder.updated.telemetryFixesTitle')}</h4>
            <ul className="m-0 space-y-1 pl-4 text-nomi-ink-80">{fixes.map((fix) => <li key={fix}>{fix}</li>)}</ul>
          </section>
        )}
        {(navigation || fixes.length > 0) && (
          <p className="m-0 text-caption text-nomi-ink-60">{t('updateReminder.updated.telemetrySettingsHint')}</p>
        )}
      </div>
    </DesignModal>
  )
}
