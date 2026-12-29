import React, { type JSX } from 'react'
import { createPortal } from 'react-dom'
import { useShallow } from 'zustand/react/shallow'
import { useTranslation } from 'react-i18next'
import { IconPlugConnected } from '@tabler/icons-react'
import { WorkbenchButton } from '../../../../design'
import { useModalEscapeHandler } from '../../../../design/modalInputLayer'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { useFilmstrip } from '../../../../media/useFilmstrip'
import { openApimartConnect } from '../../../../ui/onboarding/apimartConnectRoute'
import { cn } from '../../../../utils/cn'
import { withProjectAction } from '../../../project/projectCanvasReadSurface'
import { useGenerationPageLayerState } from '../../../generation/pageLayerContext'
import { workspaceInputSurfaceIsActive } from '../../../shortcutSurface'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import { CANVAS_LAYER } from '../../reactFlow/canvasLayerOrder'
import { sendCostPrinted } from '../../spend/sendCostFormat'
import { knownDurationOf } from '../extractVideoFrameToNode'
import { useNodeAttachedPanel } from '../nodeAttachedPanel'
import { readNodeMediaAspectRatio } from '../nodeSizing'
import { useDeconstructActions } from './deconstructLegChoice'
import { lastDeconstructModelChoice } from './shotTableModelChoice'
import { deconstructToShotTable } from './factBridge'
import {
  VIDEO_SPLIT_DEMO_COUNT,
  VIDEO_SPLIT_DEMO_OPACITIES,
  computeFilmstripTileIndex,
  dismissVideoSplitFirstDemo,
  estimateDeconstructShotCount,
  resolveVisionPreclickEstimate,
  type VideoSplitFirstDemoView,
} from './shotTableFirstDemo'

type Props = {
  node: GenerationCanvasNode
  demo: VideoSplitFirstDemoView
  reportFeedback: (message: string) => void
}

const SLOTS = Array.from({ length: VIDEO_SPLIT_DEMO_COUNT }, (_, index) => index)

function clampedTileAspect(aspectRatio: number | undefined): number {
  if (typeof aspectRatio !== 'number' || !Number.isFinite(aspectRatio) || aspectRatio <= 0) {
    return 9 / 16
  }
  return Math.max(9 / 16, Math.min(16 / 9, aspectRatio))
}

/**
 * 「拆片子第一次」（引导清单图 33）：画布底部居中 9 格编号缩略条（尾部淡出）+ 单句提问 + 主操作胶囊。
 * 通过 `useGenerationPageLayerState()` 拿到生成页画布格宿主挂载，居中停在底部缩放/加节点条上方，
 * 避免源视频靠边或 700×720 窄窗时裁掉缩略条或主按钮；复用现有 `useFilmstrip` 真帧缓存（零额外模型/费用）。
 */
export function ShotTableFirstDemoStrip({ node, demo, reportFeedback }: Props): JSX.Element | null {
  const { t, i18n } = useTranslation()
  const panelRef = React.useRef<HTMLDivElement>(null)
  const { host, active } = useGenerationPageLayerState()
  useNodeAttachedPanel(node.id)
  useModalEscapeHandler(active, {
    canHandle: () => workspaceInputSurfaceIsActive(panelRef.current),
    onEscape: () => dismissVideoSplitFirstDemo(node.id),
  })

  const filmstrip = useFilmstrip(node.result?.url)
  const tables = useGenerationCanvasStore(useShallow((state) => state.nodes.filter((card) => card.kind === 'shot_table')))
  const source = React.useMemo(() => lastDeconstructModelChoice(tables), [tables])
  const { action, vision, blockedReason } = useDeconstructActions(source, Boolean(node.result?.url))
  const durationSeconds = knownDurationOf(node)
  const shotCount = estimateDeconstructShotCount(durationSeconds)
  const tileAspect = clampedTileAspect(
    filmstrip?.status === 'ready' ? filmstrip.tileAspect : (readNodeMediaAspectRatio(node) ?? undefined),
  )
  const estimate = React.useMemo(
    () => (action.kind === 'split' ? resolveVisionPreclickEstimate(vision.eligibleOptions, source.visionModel, shotCount) : { known: false as const }),
    [action.kind, shotCount, source.visionModel, vision.eligibleOptions],
  )
  const priceText = estimate.known
    ? sendCostPrinted(
        { kind: 'estimate', origin: 'catalog', unit: 'credits', credits: estimate.credits, source: 'catalog:deconstruct' },
        i18n.language,
        'credits',
        t,
      ).text
    : undefined
  const fallbackPoster = node.result?.thumbnailUrl
  if (host && !active) return null

  const handleConnect = (): void => {
    dismissVideoSplitFirstDemo(node.id)
    openApimartConnect()
  }

  const handleSplit = (): void => {
    dismissVideoSplitFirstDemo(node.id)
    withProjectAction((project) => {
      void deconstructToShotTable(node.id, project).catch((cause: unknown) => {
        reportFeedback(cause instanceof Error ? cause.message : String(cause))
      })
    })
  }

  const content = (
    <div
      ref={panelRef}
      data-video-split-demo=""
      role="region"
      aria-label={t('shotTable.firstDemo.aria')}
      className={cn(
        'nodrag nokey generation-canvas-react-flow__no-pan',
        'pointer-events-auto flex w-[min(868px,calc(100%-32px))] flex-col items-center',
        'rounded-nomi-lg border border-nomi-line-soft bg-nomi-paper/95 px-3.5 py-3 shadow-nomi-md backdrop-blur-sm',
        host ? 'absolute bottom-[74px] left-1/2 -translate-x-1/2' : 'mx-auto',
      )}
      style={{ zIndex: CANVAS_LAYER.selectionToolbar }}
      onPointerDown={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
    >
      <div
        data-video-split-demo-strip=""
        data-board="video-split-demo.shot-strip"
        className="grid w-full grid-cols-9 gap-1.5"
      >
        {SLOTS.map((index) => {
          const revealed = index < demo.visibleCount
          const targetOpacity = VIDEO_SPLIT_DEMO_OPACITIES[index] ?? 0.12
          const tileIndex = filmstrip?.status === 'ready'
            ? computeFilmstripTileIndex(index, VIDEO_SPLIT_DEMO_COUNT, filmstrip.tiles)
            : 0
          return (
            <div
              key={index}
              data-video-split-demo-tile={index + 1}
              className="flex min-w-0 flex-col items-center transition-[opacity,transform] duration-nomi-normal ease-nomi-out"
              style={{
                opacity: revealed ? targetOpacity : 0,
                transform: revealed ? 'translateY(0px)' : 'translateY(6px)',
              }}
            >
              <div
                aria-label={t('shotTable.firstDemo.shotLabel', { index: index + 1 })}
                className="relative max-h-[156px] w-full overflow-hidden rounded-nomi-sm border border-nomi-line-soft bg-nomi-ink-05"
                style={{ aspectRatio: String(tileAspect) }}
              >
                {filmstrip?.status === 'ready' ? (
                  <span
                    aria-hidden="true"
                    className="block size-full bg-no-repeat"
                    style={{
                      backgroundImage: `url(${JSON.stringify(filmstrip.url)})`,
                      backgroundSize: `${filmstrip.tiles * 100}% 100%`,
                      backgroundPosition: `${filmstrip.tiles > 1 ? (tileIndex / (filmstrip.tiles - 1)) * 100 : 0}% 0%`,
                    }}
                  />
                ) : fallbackPoster ? (
                  <img
                    src={fallbackPoster}
                    alt=""
                    draggable={false}
                    className="size-full object-cover"
                  />
                ) : null}
              </div>
              <span className="mt-1 select-none text-caption tabular-nums text-nomi-ink-60">{index + 1}</span>
            </div>
          )
        })}
      </div>
      <div
        data-video-split-demo-bar=""
        className="mt-3 flex flex-wrap items-center justify-center gap-x-3.5 gap-y-2"
      >
        <span
          data-video-split-demo-question=""
          data-board="video-split-demo.question"
          className="select-none text-center text-body-sm text-nomi-ink-60"
        >
          {t('shotTable.firstDemo.question')}
        </span>
        {action.kind === 'connect' ? (
          <WorkbenchButton
            size="md"
            variant="primary"
            data-video-split-demo-cta="connect"
            data-board="video-split-demo.cta"
            className="rounded-pill px-4"
            onClick={handleConnect}
          >
            <IconPlugConnected />
            {t('shotTable.firstDemo.connect')}
          </WorkbenchButton>
        ) : (
          <WorkbenchButton
            size="md"
            variant="primary"
            data-video-split-demo-cta="split"
            data-board="video-split-demo.cta"
            className="rounded-pill px-4"
            disabled={action.disabled}
            title={blockedReason}
            onClick={handleSplit}
          >
            {priceText ? t('shotTable.firstDemo.splitWithPrice', { price: priceText }) : t('shotTable.firstDemo.split')}
          </WorkbenchButton>
        )}
      </div>
    </div>
  )

  return host ? createPortal(content, host) : content
}
