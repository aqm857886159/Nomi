import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { useReducedMotion } from '@mantine/hooks'
import {
  IconArrowRight, IconExternalLink, IconPhoto, IconPlayerPause, IconPlayerPlay, IconSparkles, IconZoomIn,
} from '@tabler/icons-react'
import {
  localizedAsset, showcaseAssetUrl, type ShowcaseAction, type ShowcaseContent, type ShowcaseMedia,
} from '../../../electron/shared/releaseShowcase'
import { DesignModal, ICON_TIERS, NomiLogoMark, WorkbenchButton, WorkbenchIconButton } from '../../design'
import { cn } from '../../utils/cn'
import { useUpdateLocale } from './useUpdateLocale'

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

type FrameProps = {
  media: ShowcaseMedia
  resolve: (path: string) => string
  onZoom?: () => void
  suspended: boolean
}

function MediaFrame({ media, resolve, onZoom, suspended }: FrameProps): JSX.Element {
  const { t } = useTranslation()
  const locale = useUpdateLocale()
  const reduced = useReducedMotion(undefined, { getInitialValueInEffect: false })
  const video = React.useRef<HTMLVideoElement>(null)
  const [requested, setRequested] = React.useState<boolean | null>(null)
  const [playing, setPlaying] = React.useState(false)
  const [failed, setFailed] = React.useState(false)
  const [loaded, setLoaded] = React.useState(false)
  const [imageFailed, setImageFailed] = React.useState(false)
  const still = imageFailed ? undefined : media.kind === 'image' ? media.src : media.poster
  const clip = media.kind === 'video' && !failed
  const play = clip && !suspended && (requested ?? !reduced)
  const alt = media.alt[locale]
  const unavailable = !clip && !still

  React.useEffect(() => {
    const element = video.current
    if (!element) return
    if (!play) { element.pause(); return }
    let live = true
    void element.play().catch(() => { if (live) setRequested(false) })
    return () => { live = false }
  }, [play])
  React.useEffect(() => { if (reduced) setRequested(null) }, [reduced])

  return (
    <div className={cn('group relative grid w-full place-items-center overflow-hidden rounded-nomi-sm bg-nomi-ink-05',
      media.aspectRatio === '16/10' ? 'aspect-[16/10]' : 'aspect-video')}>
      {unavailable || (!still && reduced && !playing) ? (
        <div role="img" aria-label={alt} className="flex flex-col items-center gap-2 p-4 text-center text-caption text-nomi-ink-60">
          <IconPhoto {...ICON_TIERS.bar} aria-hidden="true" />
          <span>{alt}</span>
          {unavailable && <span>{t('updateReminder.showcase.unavailable')}</span>}
        </div>
      ) : null}
      {still && (
        <img src={resolve(still)} alt={alt} loading="lazy" decoding="async"
          className={cn('absolute inset-0 size-full object-contain', !loaded && 'invisible')}
          onLoad={() => setLoaded(true)} onError={() => setImageFailed(true)} />
      )}
      {clip && (
        <video ref={video} muted loop playsInline autoPlay={play} preload={play ? 'auto' : 'none'}
          src={resolve(media.src)} poster={still ? resolve(still) : undefined}
          aria-label={alt} className={cn('absolute inset-0 size-full object-contain', !playing && reduced && requested === null && 'invisible')}
          onPlaying={() => setPlaying(true)} onPause={() => setPlaying(false)} onError={() => setFailed(true)} />
      )}
      {onZoom && !unavailable && (
        <button type="button" aria-label={t('updateReminder.showcase.zoom', { title: alt })}
          className="absolute inset-0 cursor-zoom-in border-0 bg-transparent focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-nomi-ink"
          onClick={onZoom}>
          <span className="absolute bottom-2 right-2 grid size-7 place-items-center rounded-nomi-sm bg-nomi-paper text-nomi-ink opacity-0 shadow-nomi-sm group-hover:opacity-100 group-focus-within:opacity-100">
            <IconZoomIn {...ICON_TIERS.tool} aria-hidden="true" />
          </span>
        </button>
      )}
      {clip && (
        <WorkbenchIconButton size="sm" label={t(playing ? 'updateReminder.showcase.pause' : 'updateReminder.showcase.play')}
          icon={playing ? <IconPlayerPause /> : <IconPlayerPlay />}
          className="absolute bottom-2 left-2 bg-nomi-paper shadow-nomi-sm"
          onClick={() => setRequested(!playing)} />
      )}
      <span className="pointer-events-none absolute inset-0 rounded-nomi-sm border border-nomi-line" aria-hidden="true" />
    </div>
  )
}

export type ShowcaseNavigation = { openCanvas: () => void } | { chooseProject: () => void }

function TryAction({ action, navigation, onClose }: {
  action: ShowcaseAction
  navigation: ShowcaseNavigation
  onClose: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const label = action.label[useUpdateLocale()]
  if (action.kind === 'open-url') {
    return (
      <a data-showcase-action={action.kind} className="inline-flex items-center gap-1 text-body-sm font-medium text-nomi-accent" href={action.target}
        rel="noreferrer" target="_blank" onClick={onClose}>{label}<IconExternalLink {...ICON_TIERS.corner} aria-hidden="true" /></a>
    )
  }
  const run = () => {
    onClose()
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
    <WorkbenchButton data-showcase-action={action.kind} variant="accent" size="sm" iconTier="corner" onClick={run}
      className="h-auto min-h-7 whitespace-normal px-0 text-left">
      {action.kind === 'open-canvas' && 'chooseProject' in navigation ? t('updateReminder.showcase.chooseProject') : label}
      <IconArrowRight aria-hidden="true" />
    </WorkbenchButton>
  )
}

type Props = {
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
export function ReleaseShowcaseView({ showcase, title, currentVersion, actions, onClose, navigation, localMedia, testId }: Props): JSX.Element {
  const { t } = useTranslation()
  const locale = useUpdateLocale()
  const { hero, highlights, version } = showcase
  const groups = showcase.improvements[locale]
  const hidden = showcase.hiddenGroups?.[locale] ?? 0
  const fixes = showcase.telemetryFixes[locale]
  const [zoom, setZoom] = React.useState<ShowcaseMedia | null>(null)
  const beforeZoom = React.useRef<HTMLElement | null>(null)
  const grid = React.useRef<HTMLDivElement>(null)
  const preview = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    if (zoom) preview.current?.focus()
    else if (beforeZoom.current) {
      beforeZoom.current.focus({ preventScroll: true })
      beforeZoom.current = null
    }
  }, [zoom])
  const resolve = (path: string) => localMedia
    ? `./docs/release-notes/${localizedAsset(path, locale)}`
    : showcaseAssetUrl(version, path, locale)
  const frame = (media: ShowcaseMedia) => (
    <MediaFrame key={resolve(media.src)} media={media} resolve={resolve} suspended={!!zoom}
      onZoom={() => {
        beforeZoom.current = document.activeElement as HTMLElement
        setZoom(media)
      }} />
  )
  const close = () => {
    if (!zoom) { onClose(); return }
    setZoom(null)
  }
  const navigate = (event: React.KeyboardEvent) => {
    if (zoom || event.altKey || event.metaKey || event.ctrlKey || !grid.current || !highlights.length) return
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (!step) return
    event.preventDefault()
    const cards = Array.from(grid.current.querySelectorAll<HTMLElement>('article'))
    const index = cards.findIndex((card) => card.contains(event.target as Node))
    const next = index < 0 ? (step > 0 ? 0 : cards.length - 1) : (index + step + cards.length) % cards.length
    const card = cards[next]
    const target = card.querySelector<HTMLElement>('button, a') ?? card
    target.focus()
    card.scrollIntoView({ block: 'nearest' })
  }
  const action = (target?: ShowcaseAction) => navigation && target
    ? <TryAction action={target} navigation={navigation} onClose={onClose} /> : null
  const versionLabel = currentVersion && currentVersion !== version
    ? t('updateReminder.showcase.range', { from: currentVersion, version })
    : t('updateReminder.showcase.version', { version })
  return (
    <DesignModal opened centered withinPortal={false} closeOnClickOutside={false} innerScroll
      testId={testId} onKeyDown={navigate} onClose={close} size={zoom ? 1040 : 640}
      title={zoom ? zoom.alt[locale] : title} closeButtonProps={{ 'aria-label': t('common.close') }}
      classNames={{ header: 'border-b border-nomi-line-soft', title: 'block m-0 text-title font-semibold text-nomi-ink' }}
      header={(name) => (
        <span className="flex min-w-0 flex-1 items-center gap-2">
          {navigation ? <IconSparkles {...ICON_TIERS.bar} className="shrink-0 text-nomi-accent" aria-hidden="true" /> : <NomiLogoMark size={22} />}
          {name}
        </span>
      )}
      actions={!zoom && <footer className="border-t border-nomi-line-soft pt-3">{actions}</footer>}
    >
      {zoom && (
        <div ref={preview} tabIndex={-1} className="pt-4">
          <MediaFrame key={resolve(zoom.src)} media={zoom} resolve={resolve} suspended={false} />
        </div>
      )}
      <div className={cn('min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain pt-4', zoom && 'hidden')}>
        <section className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-caption font-medium">
            <span data-update-version-span className="rounded-pill bg-nomi-accent-soft px-2 py-0.5 tabular-nums text-nomi-accent">{versionLabel}</span>
            {hero[locale].badge && <span className="text-nomi-ink-60">{hero[locale].badge}</span>}
          </div>
          {hero[locale].headline && <h3 className="m-0 break-words text-h1 font-semibold leading-tight tracking-tight">{hero[locale].headline}</h3>}
          {hero[locale].summary && <p className="m-0 text-body leading-snug text-nomi-ink-80">{hero[locale].summary}</p>}
          {hero.media && frame(hero.media)}
          {action(hero.action)}
          {!hero[locale].headline && !groups.length && !fixes.length && <p className="text-body-sm text-nomi-ink-60">{t('updateReminder.showcase.empty')}</p>}
        </section>
        {!!highlights.length && (
          <div ref={grid} className="grid grid-cols-2 gap-3">
            {highlights.map((card, index) => (
              <article key={index} tabIndex={-1} className={cn('flex min-w-0 flex-col gap-2 rounded-nomi border border-nomi-line p-2 focus-within:border-nomi-ink-40',
                index === 2 && highlights.length === 3 && 'col-span-2')}>
                {frame(card.media)}
                <div className="flex flex-1 flex-col items-start gap-1 px-1 pb-1">
                  <span className="text-caption font-medium text-nomi-accent">{card[locale].badge}</span>
                  <h4 className="m-0 break-words text-body font-semibold">{card[locale].headline}</h4>
                  <p className="m-0 flex-1 break-words text-body-sm leading-snug text-nomi-ink-60">{card[locale].summary}</p>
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
