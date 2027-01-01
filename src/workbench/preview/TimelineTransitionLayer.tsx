import { filmFrame } from '../../../electron/shared/filmFrameColors'
import React, { type JSX } from 'react'
import { NomiImage } from '../../design/media'
import { cn } from '../../utils/cn'
import type { TimelineClip } from '../timeline/timelineTypes'
import type { PreviewAspectRatio } from '../workbenchTypes'
import { resolveOpacities, type ResolvedTimelineTransition, type VisualLayer } from '../timeline/timelineTransition'
import { resolveClipFraming } from '../timeline/clipFraming'
import { useMissingFiles } from '../timeline/timelineFiles'
import { useWorkbenchStore } from '../workbenchStore'
import { framingToMediaStyle, hasNonIdentityFramingTransform, mediaFitClass, useFramingSourceRatio } from './previewMediaFraming'
import { videoStageOverlay } from './previewVideoStagePlan'

type StageSize = { width: number; height: number } | null

export function StageImage({ clip, aspectRatio, stageSize, backdrop }: {
  clip: TimelineClip; aspectRatio: PreviewAspectRatio; stageSize: StageSize; backdrop?: boolean
}): JSX.Element | null {
  const missing = useMissingFiles()
  const source = useFramingSourceRatio(clip.url, clip.sourceAspectRatio)
  if (!clip.url || missing.has(clip.url)) return null
  const framing = resolveClipFraming(clip, aspectRatio)
  return (
    <NomiImage
      eager
      className={cn('workbench-preview-player__image absolute inset-0 h-full w-full bg-transparent select-none',
        backdrop && 'z-[1]', hasNonIdentityFramingTransform(framing) && 'will-change-transform', mediaFitClass(framing))}
      src={clip.url}
      alt={clip.label || ''}
      onLoad={({ currentTarget }) => source.measure(currentTarget.naturalWidth, currentTarget.naturalHeight)}
      style={framingToMediaStyle(framing, stageSize, source.ratio)}
    />
  )
}

// DOM 始终按出片、入片排序，一行在上面就排在后面。主行保持入片合成状态稳定，只改变上方停帧和黑幕。
// 叠在上面的那几行不铺底：两段各按自己的分量相加，没画面的地方一直露着下面，和成片同一个算法。
export function PreviewStageLayer({ resolved, playing, row, children }: {
  resolved: ResolvedTimelineTransition | null
  playing: boolean
  row: 'backdrop' | 'main' | 'over'
  children: React.ReactNode
}): JSX.Element {
  const layerRef = React.useRef<HTMLDivElement>(null)
  const blackRef = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    const layer = layerRef.current
    if (!resolved || !layer) return
    const outgoing = layer.children[0] as HTMLElement
    const incoming = layer.children[1] as HTMLElement
    const { startFrame, endFrame, transition } = resolved
    const progressAt = (frame: number) => frame >= startFrame && frame < endFrame
      ? (frame - startFrame) / (endFrame - startFrame)
      : undefined
    const apply = (progress: number) => {
      const blend = resolveOpacities(transition.type, progress)
      layer.dataset.transitionProgress = progress.toFixed(3)
      const overlay = videoStageOverlay(blend)
      outgoing.style.opacity = String(row === 'backdrop' ? blend.outgoingOpacity : overlay.outgoing)
      if (row !== 'main') incoming.style.opacity = String(blend.incomingOpacity)
      if (blackRef.current) blackRef.current.style.opacity = String(overlay.black)
    }
    // 首次绘制前只写一次。播放时取最新帧，暂停时覆盖上次订阅留在 DOM 上的进度。
    const liveProgress = playing ? progressAt(useWorkbenchStore.getState().timelinePlayheadFrame) : undefined
    apply(liveProgress ?? resolved.progress)
    if (!playing) return
    return useWorkbenchStore.subscribe((state, prev) => {
      if (state.timelinePlayheadFrame === prev.timelinePlayheadFrame) return
      const progress = progressAt(state.timelinePlayheadFrame)
      if (progress !== undefined) apply(progress)
    })
  }, [playing, resolved, row])

  return (
    <div
      ref={layerRef}
      className={cn(
        'absolute inset-0 overflow-hidden pointer-events-none isolate',
        row === 'backdrop' ? 'z-[1]' : 'z-[2]',
        resolved && 'workbench-preview-transition',
      )}
      data-transition-type={resolved?.transition.type}
      data-transition-progress={resolved?.progress.toFixed(3)}
      data-stage-row={row}
      style={{ backgroundColor: resolved && row !== 'over' ? filmFrame.background : undefined }}
    >
      {children}
      {row === 'main' && resolved?.backdrop === 'black' && (
        <div ref={blackRef} className="absolute inset-0 z-[1]" style={{ backgroundColor: filmFrame.background }} aria-hidden="true" />
      )}
    </div>
  )
}

export function BackdropLayer({ layer, playing, aspectRatio, stageSize }: {
  layer: VisualLayer; playing: boolean; aspectRatio: PreviewAspectRatio; stageSize: StageSize
}): JSX.Element {
  const { clip, transition } = layer
  if (!transition) return <StageImage clip={clip} aspectRatio={aspectRatio} stageSize={stageSize} backdrop />
  const frame = (image: TimelineClip, opacity: number) => (
    <div className="absolute inset-0" style={{ opacity, backgroundColor: filmFrame.background }} aria-hidden="true">
      <StageImage clip={image} aspectRatio={aspectRatio} stageSize={stageSize} />
    </div>
  )
  return (
    <PreviewStageLayer resolved={transition} playing={playing} row="backdrop">
      {frame(transition.fromClip, transition.outgoingOpacity)}
      {frame(transition.toClip, transition.incomingOpacity)}
    </PreviewStageLayer>
  )
}
