import React, { type JSX } from 'react'
import { createPortal } from 'react-dom'
import { useElementSize } from '@mantine/hooks'
import { useTranslation } from 'react-i18next'
import { IconX } from '@tabler/icons-react'
import { useModalInputLayer } from '../../../design/modalInputLayer'
import { NOMI_OVERLAY_Z_INDEX } from '../../../design/overlayLayers'
import { cn } from '../../../utils/cn'
import { canvasLayerMayHandleInput } from '../../shortcutSurface'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { persistNodeMediaFile } from '../adapters/persistNodeImage'
import { isProjectImportCancellation } from '../adapters/assetImportAdapter'
import type { ProjectExecutionContext } from '../../project/projectCanvasReadSurface'
import { userFailureText } from '../../observability/userText'
import { cropScreenshotRegion, normalizeSelectionRect, selectionToPixelRect } from './screenshotCropGeometry'
import { containedImageBox } from '../nodes/render/cropGridGeometry'
import { computeMediaMetaPatch } from '../nodes/nodeSizing'

type Props = {
  capture: Blob
  project: ProjectExecutionContext
  basePosition: { x: number; y: number }
  categoryId?: string
  onClose: () => void
}

type Point = { x: number; y: number }
type Drag = { pointer: number | null; start: Point; end: Point }

function pointOnImage(event: React.PointerEvent<HTMLDivElement>): Point {
  const rect = event.currentTarget.getBoundingClientRect()
  return { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height }
}

/** Each capture owns one temporary preview. A new hotkey, cancel or project change retires it. */
export function ScreenshotCropOverlay({ capture, project, basePosition, categoryId, onClose }: Props): JSX.Element {
  const { t } = useTranslation()
  const frame = useElementSize()
  const image = React.useRef<HTMLImageElement>(null)
  const [preview, setPreview] = React.useState<{ url: string; signal: AbortSignal }>()
  const [size, setSize] = React.useState<{ width: number; height: number } | null>(null)
  const [selection, setSelection] = React.useState<Drag | 'whole' | 'reselect'>('whole')
  const drag = typeof selection === 'object' ? selection : null
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const committing = React.useRef(false)
  React.useLayoutEffect(() => {
    // A new hotkey or read-only view can retire the crop without closing the project.
    const lifetime = new AbortController()
    const url = URL.createObjectURL(capture)
    setPreview({ url, signal: AbortSignal.any([project.signal, lifetime.signal]) })
    return () => {
      lifetime.abort()
      URL.revokeObjectURL(url)
    }
  }, [capture, project.signal])

  const stage = containedImageBox(frame, size)
  // Only an untouched preview means "whole". A click, interrupted drag or invalid crop stays blocked.
  const pixels = drag && size ? selectionToPixelRect(normalizeSelectionRect(drag.start, drag.end), size.width, size.height) : null
  const allowed = size && (selection === 'whole' || (drag?.pointer === null && pixels))
  const canvasViewport = typeof document === 'undefined' ? null : document.querySelector<HTMLElement>('.workbench-generation__canvas')
  const cancel = () => { if (!committing.current) onClose() }
  useModalInputLayer(Boolean(canvasViewport), canvasViewport, {
    canHandle: () => canvasLayerMayHandleInput(() => true),
    onEscape: cancel,
    priority: NOMI_OVERLAY_Z_INDEX.applicationModal,
  })

  const commit = async (): Promise<void> => {
    if (!allowed || !size || !image.current || committing.current || !preview || preview.signal.aborted) return
    const { signal } = preview
    committing.current = true
    setBusy(true)
    setError(null)
    try {
      project.assertCurrent()
      const blob = pixels ? await cropScreenshotRegion(image.current, pixels) : capture
      if (signal.aborted) return
      project.assertCurrent()
      if (!blob?.size) { setError(t('generationCommon.screenshot.saveFailed')); return }
      const createdAt = Date.now()
      const file = new File([blob], `screenshot-${createdAt}.png`, { type: 'image/png' })
      const media = await persistNodeMediaFile(file, undefined, { ...project, signal })
      project.assertCurrent()
      if (signal.aborted) return
      if (!media) { setError(t('generationCommon.screenshot.saveFailed')); return }

      const store = useGenerationCanvasStore.getState()
      const dimensions = pixels ? { width: pixels.sw, height: pixels.sh } : size
      const created = store.addNode({
        kind: 'image',
        title: t('generationCommon.screenshot.nodeTitle'),
        position: basePosition,
        ...(categoryId ? { categoryId } : {}),
      })
      const meta = computeMediaMetaPatch({ resultType: 'image', meta: created.meta || {}, ...dimensions })?.meta
      store.updateNode(created.id, {
        result: { id: `screenshot-${createdAt}`, type: 'image', ...media, createdAt },
        ...(meta ? { meta } : {}),
      }, { history: false })
      onClose()
    } catch (cause) {
      if (!signal.aborted && !isProjectImportCancellation(cause)) {
        setError(userFailureText('generationCommon.screenshot.saveFailed', cause, null))
      }
    } finally {
      if (!signal.aborted) {
        committing.current = false
        setBusy(false)
      }
    }
  }

  if (!canvasViewport) return <></>
  return createPortal(
    <div
      className="absolute inset-0 z-application-modal flex h-full w-full flex-col items-center justify-center gap-3 overflow-hidden bg-black/55 p-6"
      role="dialog"
      aria-modal="true"
      aria-label={t('generationCommon.screenshot.title')}
      data-screenshot-crop="true"
    >
      <div className="flex w-full max-w-[900px] items-center justify-between">
        <span className="rounded-full bg-nomi-overlay-chip px-3 py-1 text-body-sm text-nomi-media-ink">{t('generationCommon.screenshot.hint')}</span>
        <button
          type="button"
          className="grid size-8 place-items-center rounded-full border-0 bg-nomi-overlay-chip text-nomi-media-ink cursor-pointer hover:bg-nomi-overlay-chip-strong"
          aria-label={t('generationCommon.screenshot.cancel')}
          disabled={busy}
          onClick={cancel}
        >
          <IconX size={16} stroke={1.8} />
        </button>
      </div>
      <div
        ref={frame.ref}
        className="relative h-[70%] min-h-0 w-full max-w-[900px]"
        onPointerDown={(event) => {
          if (event.target === event.currentTarget && !busy && event.button === 0 && event.isPrimary) {
            setSelection('reselect')
          }
        }}
      >
        <div
          className="absolute touch-none cursor-crosshair select-none overflow-hidden rounded-nomi shadow-nomi-lg"
          style={stage}
          onPointerDown={(event) => {
            if (!size || busy || event.button !== 0 || !event.isPrimary) return
            event.preventDefault()
            event.currentTarget.setPointerCapture(event.pointerId)
            const start = pointOnImage(event)
            setError(null)
            setSelection({ pointer: event.pointerId, start, end: start })
          }}
          onPointerMove={(event) => {
            if (drag?.pointer === event.pointerId) setSelection({ ...drag, end: pointOnImage(event) })
          }}
          onPointerUp={(event) => {
            if (drag?.pointer === event.pointerId) setSelection({ ...drag, pointer: null, end: pointOnImage(event) })
          }}
          onLostPointerCapture={(event) => {
            const id = event.pointerId
            setSelection((prev) => typeof prev === 'object' && prev.pointer === id ? 'reselect' : prev)
          }}
        >
          <img
            ref={image}
            src={preview?.url}
            alt=""
            draggable={false}
            className="block size-full"
            onLoad={({ currentTarget }) => {
              const { naturalWidth: width, naturalHeight: height } = currentTarget
              if (width && height) setSize({ width, height })
              else setError(t('generationCommon.screenshot.unreadable'))
            }}
            onError={() => { setSize(null); setError(t('generationCommon.screenshot.unreadable')) }}
          />
          {pixels && size ? (
            <div
              className="pointer-events-none absolute outline outline-1 outline-nomi-media-ink"
              style={{
                left: `${pixels.sx * 100 / size.width}%`,
                top: `${pixels.sy * 100 / size.height}%`,
                width: `${pixels.sw * 100 / size.width}%`,
                height: `${pixels.sh * 100 / size.height}%`,
                boxShadow: '0 0 0 9999px rgba(0,0,0,0.45)',
              }}
            />
          ) : null}
        </div>
      </div>
      <div className="flex items-center gap-2">
        <span className="rounded-full bg-nomi-overlay-chip px-3 py-1 text-body-sm text-nomi-media-ink empty:hidden" role="status">
          {error ?? (pixels ? t('generationCommon.screenshot.selected', { width: pixels.sw, height: pixels.sh })
              : selection !== 'whole' ? t('generationCommon.screenshot.reselect')
                : size ? t('generationCommon.screenshot.whole', size) : null)}
        </span>
        <button
          type="button"
          data-screenshot-commit="true"
          disabled={busy || !allowed}
          className={cn(
            'inline-flex h-9 items-center rounded-full border-0 px-4 cursor-pointer',
            'bg-nomi-paper text-body font-medium text-nomi-ink hover:bg-nomi-accent hover:text-nomi-paper',
            'transition-colors duration-nomi-fast ease-nomi-fast disabled:opacity-50',
          )}
          onClick={commit}
        >
          {t('generationCommon.screenshot.commit')}
        </button>
      </div>
    </div>,
    canvasViewport,
  )
}
