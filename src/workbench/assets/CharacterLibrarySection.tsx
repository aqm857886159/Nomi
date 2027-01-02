import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import {
  CHARACTER_IMAGES, type CharacterCard, type CharacterCatalog, type CharacterImage,
} from '../../../electron/shared/contracts/characterLibrary'
import { DesignModal, WorkbenchButton } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { cn } from '../../utils/cn'
import { MediaLibraryTile } from '../adoption/AddToTimelineButton'
import { isProjectImportCancellation } from '../project/projectCanvasReadSurface'
import { mediaGridColumnsClass } from './assetTypes'
import { placeLibraryCharacter, type CharacterPlacementStatus } from './characterLibraryPlacement'

const PLACEMENT_LABELS = {
  added: 'assetLibrary.characters.status.added',
  'added-variant': 'assetLibrary.characters.status.added-variant',
  'already-added': 'assetLibrary.characters.status.already-added',
  'already-edited': 'assetLibrary.characters.status.already-edited',
  'missing-image': 'assetLibrary.characters.status.missing-image',
  'no-space': 'assetLibrary.characters.status.no-space',
  'no-storyboard': 'assetLibrary.characters.status.no-storyboard',
  unavailable: 'assetLibrary.characters.status.unavailable',
  invalid: 'assetLibrary.characters.status.invalid',
  failed: 'assetLibrary.characters.status.failed',
  cancelled: 'assetLibrary.characters.status.cancelled',
} as const satisfies Record<CharacterPlacementStatus, string>

function CharacterImagePreview({ revision, id, image, alt, lazy }: {
  revision: string
  id: string
  image: CharacterImage
  alt: string
  lazy?: boolean
}): JSX.Element {
  const node = React.useRef<HTMLSpanElement>(null)
  const [visible, setVisible] = React.useState(!lazy)
  const [src, setSrc] = React.useState('')
  React.useEffect(() => {
    if (visible || !node.current) return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setVisible(true)
    })
    observer.observe(node.current)
    return () => observer.disconnect()
  }, [visible])
  React.useEffect(() => {
    if (!visible) return
    let active = true
    const library = getDesktopBridge()?.assets?.characters
    void library?.({ action: 'preview', id, image, revision }).then(result => {
      if (active && result.status === 'preview') setSrc(result.src)
    }, () => undefined)
    return () => { active = false }
  }, [id, image, revision, visible])
  return (
    <span ref={node} className="grid size-full min-h-0 place-items-center">
      {src ? <img className="block size-full min-h-0 object-contain" src={src} alt={alt} decoding="async" /> : null}
    </span>
  )
}

export function CharacterLibrarySection({ query }: { query: string }): JSX.Element {
  const { t } = useTranslation()
  const [catalog, setCatalog] = React.useState<CharacterCatalog | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [problem, setProblem] = React.useState('')
  const [selected, setSelected] = React.useState<CharacterCard | null>(null)
  const [pending, setPending] = React.useState(false)
  const [placement, setPlacement] = React.useState<CharacterPlacementStatus | null>(null)
  const running = React.useRef(false)
  const library = getDesktopBridge()?.assets?.characters

  React.useEffect(() => {
    let mounted = true
    const read = async () => {
      try {
        const result = await library?.({ action: 'list' })
        if (!mounted) return
        if (result?.status === 'catalog') setCatalog(result.catalog)
        else if (result?.status === 'invalid') setProblem('invalid')
      } catch {
        if (mounted) setProblem('invalid')
      } finally {
        if (mounted) setLoading(false)
      }
    }
    void read()
    return () => { mounted = false }
  }, [library])

  async function choosePack(): Promise<void> {
    setLoading(true)
    setProblem('')
    setPlacement(null)
    try {
      const result = await library?.({ action: 'choose' })
      if (result?.status === 'catalog') setCatalog(result.catalog)
      else if (result?.status !== 'cancelled') setProblem('invalid')
    } catch {
      setProblem('invalid')
    } finally {
      setLoading(false)
    }
  }

  const labels = {
    headshot: t('assetLibrary.characters.headshot'),
    fullBody: t('assetLibrary.characters.fullBody'),
    expressions: t('assetLibrary.characters.expressions'),
    turnaround: t('assetLibrary.characters.turnaround'),
  }

  async function addCharacter(): Promise<void> {
    if (!selected || !catalog || running.current) return
    running.current = true
    setPending(true)
    setPlacement(null)
    try {
      const status = await placeLibraryCharacter(catalog.revision, selected, labels)
      setPlacement(status)
      if (status === 'added' || status === 'added-variant' || status === 'already-added') setSelected(null)
    } catch (error) {
      setPlacement(isProjectImportCancellation(error) ? 'cancelled' : 'failed')
    } finally {
      running.current = false
      setPending(false)
    }
  }

  const terms = query.trim().normalize('NFKC').toLocaleLowerCase().split(/\s+/).filter(Boolean)
  const cards = (catalog?.characters ?? []).filter(card => {
    const text = [card.id, card.name, card.description, ...card.tags].join(' ').normalize('NFKC').toLocaleLowerCase()
    return terms.every(term => text.includes(term))
  })
  const statusText = placement ? t(PLACEMENT_LABELS[placement]) : null

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4" data-character-library="">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="text-caption text-nomi-ink-60" role="status">
          {loading ? t('assetLibrary.loading') : catalog ? t('assetLibrary.characters.count', { count: cards.length }) : t('assetLibrary.characters.noPack')}
        </span>
        <WorkbenchButton size="sm" disabled={loading} onClick={() => void choosePack()}>
          {t('assetLibrary.characters.choosePack')}
        </WorkbenchButton>
      </div>
      {problem ? <p role="alert" className="mb-2 text-caption text-nomi-ink-80">{t('assetLibrary.characters.status.invalid')}</p> : null}
      {statusText && !selected ? <p role="status" className="mb-2 text-caption text-nomi-ink-80">{statusText}</p> : null}
      {catalog ? (
        <div className={cn('grid gap-x-2 gap-y-[9px]', mediaGridColumnsClass(false))}>
          {cards.map(card => (
            <MediaLibraryTile key={`${catalog.revision}:${card.id}`} portrait={false}
              caption={card.name} captionTitle={card.name}
              media={<CharacterImagePreview revision={catalog.revision} id={card.id} image="headshot" alt="" lazy />}
              surface={content => (
                <WorkbenchButton variant="text" className="block w-full min-w-0 p-0 text-left"
                  aria-haspopup="dialog" data-character-id={card.id} onClick={() => { setPlacement(null); setSelected(card) }}>
                  {content}
                </WorkbenchButton>
              )}
            />
          ))}
        </div>
      ) : null}
      {catalog && selected ? (
        <DesignModal opened title={selected.name} size="md"
          closeOnEscape={!pending} closeOnClickOutside={!pending} withCloseButton={!pending}
          onClose={() => setSelected(null)}
          actions={
            <div className="flex flex-wrap items-center justify-end gap-2 px-4 py-3">
              {statusText ? <span role="status" className="mr-auto text-caption text-nomi-ink-80">{statusText}</span> : null}
              <WorkbenchButton variant="primary" loading={pending} title={t('assetLibrary.characters.addHint')}
                onClick={() => void addCharacter()}>
                {t('assetLibrary.characters.add')}
              </WorkbenchButton>
            </div>
          }>
          {selected.description ? <p className="mb-2 text-body-sm text-nomi-ink-80">{selected.description}</p> : null}
          <div className="grid grid-cols-2 gap-3">
            {CHARACTER_IMAGES.map(role => (
              <figure key={role} className="min-w-0">
                <div className="h-28 overflow-hidden rounded-nomi-sm bg-nomi-ink-05">
                  <CharacterImagePreview key={`${catalog.revision}:${selected.id}:${role}`} revision={catalog.revision}
                    id={selected.id} image={role} alt={labels[role]} />
                </div>
                <figcaption className="mt-1 text-caption text-nomi-ink-60">{labels[role]}</figcaption>
              </figure>
            ))}
          </div>
          <p className="mt-3 text-caption text-nomi-ink-60">{selected.attribution}</p>
        </DesignModal>
      ) : null}
    </div>
  )
}
