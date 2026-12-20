import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { useReducedMotion } from '@mantine/hooks'
import { IconPhoto, IconPlayerPause, IconPlayerPlay, IconZoomIn } from '@tabler/icons-react'
import { localizedAsset, showcaseAssetUrl, showcaseCover, type ShowcaseContent, type ShowcaseMedia } from '../../../electron/shared/releaseShowcase'
import { ICON_TIERS, WorkbenchIconButton } from '../../design'
import { cn } from '../../utils/cn'
import { useUpdateLocale } from './useUpdateLocale'

export const mediaControl = 'rounded-pill bg-nomi-overlay-chip text-nomi-media-ink backdrop-blur-md hover:bg-nomi-overlay-chip-strong hover:text-nomi-media-ink'

export function useReleaseAsset(version: string, localMedia?: boolean) {
  const locale = useUpdateLocale()
  return (path: string) => localMedia
    ? `./docs/release-notes/${localizedAsset(path, locale)}`
    : showcaseAssetUrl(version, path, locale)
}

type ZoomHandler = (trigger: HTMLButtonElement) => void
type FrameProps = {
  media: ShowcaseMedia
  resolve: (path: string) => string
  onZoom?: ZoomHandler
  suspended?: boolean
  badge?: string
  compact?: boolean
  children?: React.ReactNode
}

/** The poster stays underneath until the first playing frame. A pause freezes that frame. */
export function MediaFrame({ media, resolve, onZoom, suspended, compact, badge, children }: FrameProps): JSX.Element {
  const { t } = useTranslation()
  const locale = useUpdateLocale()
  const reduced = useReducedMotion(undefined, { getInitialValueInEffect: false })
  const video = React.useRef<HTMLVideoElement>(null)
  const [requested, setRequested] = React.useState<boolean | null>(null)
  const [playing, setPlaying] = React.useState(false)
  const [hasFrame, setHasFrame] = React.useState(false)
  const [failed, setFailed] = React.useState(false)
  const [imageFailed, setImageFailed] = React.useState(false)
  const still = imageFailed ? undefined : showcaseCover(media)
  const clip = !compact && media.kind === 'video' && !failed
  const play = clip && !suspended && (requested ?? !reduced)
  const alt = media.alt[locale]
  const unavailable = !clip && !still
  const zoom = !children && !badge
  const naturalImage = zoom && media.kind === 'image'
  const showDescription = !still && (!clip || !hasFrame)
  const zoomLabel = t('updateReminder.showcase.zoom', { title: alt })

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
    <div data-board={!badge && !suspended ? 'release.media' : undefined} data-showcase-media={compact ? 'teaser' : children ? 'hero' : badge ? 'highlight' : 'zoom'}
      className={cn('relative grid w-full grid-cols-1 overflow-hidden bg-nomi-ink-05',
        !badge && 'rounded-nomi border border-nomi-line', !still && children && 'bg-nomi-overlay-chip-strong')}>
      {!showDescription && !naturalImage && <div aria-hidden="true" className={cn('col-start-1 row-start-1 w-full',
        compact ? 'aspect-[21/9]' : children ? 'aspect-[2/1]' : media.aspectRatio === '16/10' ? 'aspect-[16/10]' : 'aspect-video')} />}
      <div className={cn(!naturalImage && 'absolute inset-0', badge && 'transition-transform duration-nomi-normal motion-safe:group-hover:scale-[1.02] motion-reduce:transition-none motion-reduce:transform-none')}>
        {still && (
          <img src={resolve(still)} alt={clip ? '' : alt} loading={badge ? 'lazy' : 'eager'} decoding="async"
            className={cn(naturalImage ? 'block w-full' : 'absolute inset-0 size-full object-cover', (compact || children) && 'object-top')}
            onError={() => setImageFailed(true)} />
        )}
        {clip && (
          <video ref={video} muted loop playsInline autoPlay={play} preload={play ? 'auto' : 'none'}
            src={resolve(media.src)} poster={still ? resolve(still) : undefined}
            aria-label={alt} className={cn('absolute inset-0 size-full object-cover transition-opacity duration-nomi-normal motion-reduce:transition-none',
              children && 'object-top', hasFrame ? 'opacity-100' : 'opacity-0')}
            onPlaying={() => { setPlaying(true); setHasFrame(true) }} onPause={() => setPlaying(false)} onError={() => setFailed(true)} />
        )}
      </div>
      {showDescription && !compact && (
        <div role="img" aria-label={alt} className={cn('relative col-start-1 row-start-1 flex flex-col items-center justify-center gap-2 break-words px-6 py-12 text-center text-caption',
          children ? 'text-nomi-media-ink' : 'text-nomi-ink-60')}>
          <IconPhoto {...ICON_TIERS.bar} aria-hidden="true" />
          <span>{alt}</span>
          {unavailable && <span>{t('updateReminder.showcase.unavailable')}</span>}
        </div>
      )}
      {onZoom && !unavailable && (
        <button type="button" aria-label={zoomLabel} className="absolute inset-0 cursor-zoom-in border-0 bg-transparent focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-nomi-ink"
          onClick={(event) => onZoom(event.currentTarget)}>
          <span title={zoomLabel} className={cn(mediaControl, 'absolute right-3 top-3 grid size-7 place-items-center',
            badge && 'opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100')}>
            <IconZoomIn {...ICON_TIERS.tool} aria-hidden="true" />
          </span>
        </button>
      )}
      {badge && (
        <span className="pointer-events-none absolute left-3 top-3 inline-flex max-w-[60%] items-center gap-1 break-words rounded-pill bg-nomi-overlay-chip px-2.5 py-1 text-caption font-medium text-nomi-media-ink backdrop-blur-md">
          {clip && <IconPlayerPlay {...ICON_TIERS.corner} aria-hidden="true" />}{badge}
        </span>
      )}
      {clip && (
        <WorkbenchIconButton size="sm" label={t(playing ? 'updateReminder.showcase.pause' : 'updateReminder.showcase.play')}
          icon={playing ? <IconPlayerPause /> : <IconPlayerPlay />}
          className={cn(mediaControl, 'absolute top-3', onZoom ? 'right-12' : 'right-3')}
          onClick={() => setRequested(!playing)} />
      )}
      {children && (
        <div className={cn('pointer-events-none relative col-start-1 self-end bg-gradient-to-t from-nomi-overlay-chip-strong via-nomi-media-veil to-transparent text-nomi-media-ink',
          showDescription ? 'p-4' : compact ? 'row-start-1 p-4 pt-16' : 'row-start-1 p-6 pt-28')}>
          {children}
        </div>
      )}
    </div>
  )
}

type HeroProps = Pick<ShowcaseContent, 'hero'> & Pick<FrameProps, 'resolve' | 'compact' | 'onZoom' | 'suspended'> & {
  versionLabel: string
  action?: React.ReactNode
}

export function ReleaseHero({ hero, versionLabel, action, ...frame }: HeroProps): JSX.Element {
  const { badge, headline, summary } = hero[useUpdateLocale()]
  const { media } = hero
  const { compact, resolve } = frame
  const content = (
    <div className="flex min-w-0 flex-col items-start gap-2 break-words">
      <div className="flex max-w-full flex-wrap items-center gap-2 text-caption font-semibold">
        <span data-update-version-span className={cn('rounded-pill px-2.5 py-1 tabular-nums',
          media ? 'border border-nomi-media-ink/20 bg-nomi-overlay-chip backdrop-blur-md' : 'bg-nomi-accent-soft text-nomi-accent')}>{versionLabel}</span>
        {badge && !compact && <span className="max-w-full rounded-pill bg-nomi-accent-soft px-2.5 py-1 text-nomi-accent">{badge}</span>}
      </div>
      {headline && <h3 className={cn('m-0 max-w-full font-bold leading-tight tracking-tight', compact ? 'text-h2' : 'text-h1')}>{headline}</h3>}
      {!compact && summary && <p className={cn('m-0 max-w-full text-body leading-snug', media ? 'text-nomi-media-ink/90' : 'text-nomi-ink-80')}>{summary}</p>}
      {action && <div className="pointer-events-auto mt-1 max-w-full">{action}</div>}
    </div>
  )
  return media ? <MediaFrame key={resolve(media.src)} {...frame} media={media}>{content}</MediaFrame> : content
}
