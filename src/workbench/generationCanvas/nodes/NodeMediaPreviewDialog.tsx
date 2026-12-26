import { canvasLayerMayHandleInput } from '../../shortcutSurface'
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { createPortal } from 'react-dom'
import { IconX } from '@tabler/icons-react'
import { NomiImage } from '../../../design/media'
import { useModalInputLayer } from '../../../design/modalInputLayer'
import { NOMI_OVERLAY_Z_INDEX } from '../../../design/overlayLayers'
import { cn } from '../../../utils/cn'
import { useVideoPlaybackHeal } from '../../../media/useVideoPlaybackHeal'
import { VideoPlaybackStatusOverlay } from '../../../media/VideoPlaybackStatusOverlay'

type Props = {
  mediaType: 'image' | 'video'
  url: string
  title: string
  onClose: () => void
  /** 几版之间翻页（版本卡片的预览）：← 上一版、→ 下一版。没有就不响应方向键。 */
  onStep?: (delta: 1 | -1) => void
}

// 图片 / 视频节点共用的画布内预览。Portal 到生成画布外层（而非 document.body），只覆盖红框区域，
// 同时能压住该区域内独立挂载的助手、时间轴把手和导航工具栏。
export default function NodeMediaPreviewDialog({ mediaType, url, title, onClose, onStep }: Props): JSX.Element {
  const { t } = useTranslation()
  // 此前这里的 <video> 连 onError 都没有：点开大图播不了 = 纯黑 + 零提示，用户无从判断也无从修。
  const heal = useVideoPlaybackHeal({ rawUrl: url, openedByHand: true })
  const [media, setMedia] = React.useState<{ url: string; width: number; height: number }>()
  const viewport = media && media.url === heal.playbackUrl && media.width > 0 && media.height > 0
    ? { aspectRatio: media.width / media.height, width: `${100 * media.width / media.height}cqh` }
    : undefined
  const closeButtonRef = React.useRef<HTMLButtonElement | null>(null)
  const canvasViewport =
    typeof document === 'undefined' ? null : document.querySelector<HTMLElement>('.workbench-generation__canvas')
  useModalInputLayer(Boolean(canvasViewport), canvasViewport, {
    canHandle: () => canvasLayerMayHandleInput(() => true),
    onEscape: onClose,
    priority: NOMI_OVERLAY_Z_INDEX.applicationModal,
    ...(onStep ? { onArrow: onStep } : {}),
  })

  React.useEffect(() => {
    // 还焦点归 useModalInputLayer（点名盖住一格的层关掉时还给打开它的元素）。
    // 下面的画布、列表、页内层、Agent 浮窗点不点得动不归这里：useModalInputLayer 登记了「盖住这一格」，
    // GenerationWorkspace 按登记表在渲染里算 inert（modalInputLayer.ts 的 useRegionCoveredByModalInputLayer）。
    // 遮罩只有 40% 黑：`inert` 只挡得住交互，挡不住「看见」——工具条、导航栈、节点浮条
    // 会继续浮在大图上面（2026-09-11 迁移等价审计 §③ 行 4；规则被 `903d992f6` 误删）。
    // 收起哪些由 CSS 一处声明（reactFlow/generationCanvasReactFlow.css 的媒体预览段），
    // 这里只负责挂/摘这面旗子，关闭后原布局与交互自动恢复。
    // Escape 与方向键由 modalInputLayer.ts 唯一派发器只派给栈顶层（不再自挂 document keydown）。
    const previousPreviewState = canvasViewport?.getAttribute('data-media-preview-open') ?? null
    canvasViewport?.setAttribute('data-media-preview-open', 'true')
    closeButtonRef.current?.focus()

    return () => {
      if (canvasViewport) {
        if (previousPreviewState === null) canvasViewport.removeAttribute('data-media-preview-open')
        else canvasViewport.setAttribute('data-media-preview-open', previousPreviewState)
      }
    }
  }, [canvasViewport])

  const mediaTypeLabel =
    mediaType === 'video' ? t('generationCommon.imagePreview.video') : t('generationCommon.imagePreview.image')
  const dialogTitle = title.trim() || mediaTypeLabel

  if (!canvasViewport) return <></>

  return createPortal(
    <div
      className={cn(
        // z-application-modal（9000）：接管画布工作区的预览层，仍在所有 dialog/confirmation 之下。
        // portal 的按键会沿 React 树回到选中节点。nokey 让 React Flow 也放行视频快进和输入法。
        'nokey absolute inset-0 z-application-modal flex h-full w-full items-center justify-center overflow-hidden overscroll-contain p-6 pt-16',
        'bg-black/40 [container-type:size]',
      )}
      role="dialog"
      aria-label={t('generationCommon.imagePreview.mediaAria', { title: dialogTitle })}
      onPointerDown={(event) => {
        event.stopPropagation()
        if (event.target === event.currentTarget) onClose()
      }}
      // 这是挂在节点里的门户：React 合成事件会顺着组件树冒回节点，点「关闭」就会选中节点、浮出生成框，
      // 双击还会被节点当成「打开预览」。两个调用者都在节点里，所以在弹层根上一次截住。
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <span
        className={cn(
          'pointer-events-none absolute left-4 top-4 z-[2] max-w-[calc(100%-80px)] truncate rounded-full px-3 py-1.5',
          'bg-nomi-overlay-chip-strong border border-nomi-media-ink/20 text-caption font-medium text-nomi-media-ink shadow-nomi-sm backdrop-blur-sm',
        )}
      >
        {t('generationCommon.imagePreview.mediaHeader', { type: mediaTypeLabel, title: dialogTitle })}
      </span>
      <button
        ref={closeButtonRef}
        type="button"
        className={cn(
          'absolute right-4 top-4 z-[3] grid size-9 place-items-center rounded-full cursor-pointer',
          'border border-nomi-media-ink/20 bg-nomi-overlay-chip-strong text-nomi-media-ink shadow-nomi-md hover:bg-nomi-overlay-chip',
          'focus-visible:outline-2 focus-visible:outline-nomi-paper focus-visible:outline-offset-2',
        )}
        aria-label={t('generationCommon.imagePreview.closeMedia')}
        title={t('generationCommon.imagePreview.closeMediaEsc')}
        onClick={onClose}
      >
        <IconX size={18} stroke={1.8} />
      </button>

      {mediaType === 'video' ? (
        <div style={viewport} className="relative flex min-w-0 max-h-full max-w-full" onPointerDown={(event) => event.stopPropagation()} onClick={heal.playAgain}>
          <video
            key={heal.playbackUrl}
            src={heal.playbackUrl}
            className={cn('min-w-0 max-h-full max-w-full rounded-nomi object-contain shadow-nomi-lg', viewport && 'absolute inset-0 size-full')}
            aria-label={dialogTitle}
            crossOrigin="use-credentials"
            controls
            autoPlay
            playsInline
            preload="metadata"
            onError={heal.onError}
            onLoadedMetadata={event => {
              heal.onLoadedMetadata(event)
              const { videoWidth, videoHeight } = event.currentTarget
              setMedia({ url: heal.playbackUrl, width: videoWidth, height: videoHeight })
            }}
          />
          <VideoPlaybackStatusOverlay
            healingText={heal.healingText}
            failureText={heal.failureText}
            className="rounded-nomi"
          />
        </div>
      ) : (
        <NomiImage
          src={url}
          eager
          alt={dialogTitle}
          className="max-h-full max-w-full rounded-nomi object-contain shadow-nomi-lg select-none"
          onPointerDown={(event) => event.stopPropagation()}
        />
      )}
    </div>,
    canvasViewport,
  )
}
