import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../utils/cn'
import { EditingImportContext, isEditingFileDrag } from './assetEditingImport'
import { photosWanted } from '../onboarding/firstFilmPhotoSwap'
import { useEditingBatch } from './useEditingBatch'

/** The editing page and the rail drawer are siblings. Closing either one must not end a pending copy. */
export function EditingBatchProvider({ active, children }: { active: boolean; children: React.ReactNode }): JSX.Element {
  const batch = useEditingBatch()
  const [host, attach] = React.useState<HTMLDivElement | null>(null)
  const session = active ? { ...batch, drawerFeedback: { host, attach } } : null
  return <EditingImportContext value={session}>{children}</EditingImportContext>
}

type Props = React.ComponentProps<'div'> & { region: 'assets' | 'source' | 'stage' | null }

/** These three destinations put files in project assets. Only the timeline owns clip placement. */
export function EditingDropZone({ region, children, className, ...props }: Props): JSX.Element {
  const { t } = useTranslation()
  const batch = React.useContext(EditingImportContext)
  const [over, setOver] = React.useState(false)
  const enabled = !!region && !!batch
  React.useEffect(() => {
    if (!over) return
    const clear = () => setOver(false)
    if (!enabled) { clear(); return }
    window.addEventListener('blur', clear)
    window.addEventListener('dragend', clear)
    window.addEventListener('drop', clear, true)
    return () => {
      window.removeEventListener('blur', clear)
      window.removeEventListener('dragend', clear)
      window.removeEventListener('drop', clear, true)
    }
  }, [over, enabled])

  const onDrag = (event: React.DragEvent<HTMLDivElement>) => {
    if (!enabled || !batch || !event.currentTarget.contains(event.target as Node) || !isEditingFileDrag(event.dataTransfer)) return
    if (region === 'stage') {
      const types = event.type === 'drop'
        ? Array.from(event.dataTransfer.files ?? [], (file) => file.type)
        : Array.from(event.dataTransfer.items ?? [], (item) => item.type)
      if (photosWanted(types)) return
    }
    event.preventDefault()
    event.stopPropagation()
    if (event.type === 'drop') {
      setOver(false)
      if (!batch.value.busy) void batch.drop(event.dataTransfer)
      return
    }
    event.dataTransfer.dropEffect = batch.value.busy ? 'none' : 'copy'
    setOver(true)
  }

  return (
    <div
      {...props}
      className={cn(className, enabled && 'relative')}
      data-editing-import={region ?? undefined}
      onDragEnterCapture={onDrag}
      onDragOverCapture={onDrag}
      onDropCapture={onDrag}
      onDragLeaveCapture={event => {
        if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setOver(false)
      }}
    >
      {region === 'assets' && batch?.drawerFeedback && (
        <div ref={batch.drawerFeedback.attach} className="max-h-[25%] min-w-0 shrink-0 overflow-y-auto overscroll-contain" />
      )}
      {children}
      {enabled && over && (
        <div
          data-editing-import-hint
          role="status"
          className="pointer-events-none absolute inset-0 z-40 grid place-items-center overflow-hidden bg-nomi-ink/5 p-3 ring-2 ring-inset ring-nomi-ink-30"
        >
          <span className="max-w-full break-words rounded-nomi bg-nomi-ink px-3 py-1.5 text-center text-caption font-medium text-nomi-paper shadow-nomi-sm">
            {batch.value.busy ? t('assetLibrary.importBusy') : t('assetLibrary.dropToLibrary')}
          </span>
        </div>
      )}
    </div>
  )
}
