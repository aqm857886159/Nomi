import NodeGenerationComposer from './LazyNodeGenerationComposer'
import { notify } from '../../../ui/notificationPolicy'
import React, { type JSX } from 'react'
import { useWhiteboardSession } from './whiteboard/whiteboardSession'
import { resolveNodeRenderKind, isCardRenderKind } from './resolveRenderKind'
import { useLabelCoveredByVersionGrid } from './versionCards/versionGridCoverage'
import { NodeHoverTimelineHandle } from './NodeFloatingToolbar'
import { useNodeDragResize } from './useNodeDragResize'
import { NodeResizeHandles } from './render/CardCommon'
import { cn } from '../../../utils/cn'
import { NodeVideoSessionProvider } from './NodeVideoSession'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useCanvasNodeActions } from '../reactFlow/generationFlowNodeContext'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { NodeGenerationStatus } from './NodeGenerationStatus'
import { sampleRowOwnsProgress } from '../model/sampleFacts'
import { NodeBelowRowSpace, useNodeOutsideRowsHidden } from './nodeOutsideRows'
import { ProductionShotOverlays } from './ProductionShotOverlays'
import { useClearHiddenNodePromptFocus } from './nodePromptFocus'
import { useShouldMountGenerationComposer } from './generationComposerVisibility'
import { TechnicalReviewBadge } from './TechnicalReviewBadge'
import { DerivedReadyBadge } from '../quickActions/DerivedReadyBadge'
import { isDerivedPromptReady } from '../quickActions/deriveFromNode'
import { NodeBelowFailureStrip, NodeSampleRow } from './sampleRow/NodeSampleRow'
import { nodePreservedResultFailure } from '../store/nodeRunOutcome'
import { getNodeResizeBounds, resolveNodeVisualSize } from './nodeSizing'
import { NodeDerivedCopyBadge } from './NodeDerivedCopyBadge'
import { NodeLabelRow } from './NodeLabelRow'
import { NodeLayerSplitStatus } from './NodeLayerSplitStatus'
import { NodeShotLabel } from '../../generation/list/CanvasListLinks'
import { NodeInlineImageTitle } from './NodeImagePreviewActions'
import { hasEmptyCardLabel } from './render/emptyCardLabel'
import { useTranslation } from 'react-i18next'
import { IconX } from '@tabler/icons-react'
import { ICON_TIERS } from '../../../design'
import { useNodeVideoPreviewIntent } from './useNodeVideoPreviewIntent'
import { NodeStageSurface } from './NodeStageSurface'
import type { NodeInlineFailure } from './useNodeImageEditing'

export type BaseGenerationNodeProps = {
  node: GenerationCanvasNode
  selected: boolean
  isMultiSelectActive?: boolean
  readOnly?: boolean
  focusFlash?: boolean
  appear?: boolean
}

function BaseGenerationNodeImpl({
  node,
  selected,
  isMultiSelectActive: isMultiSelectActiveProp,
  readOnly = false,
  focusFlash = false,
  appear = false,
}: BaseGenerationNodeProps): JSX.Element {
  const { t } = useTranslation()
  const [feedback, setFeedback] = React.useState<string | null>(null)
  const [inlineFailure, setInlineFailure] = React.useState<NodeInlineFailure | null>(null)
  const reportFeedback = React.useCallback((message: string) => {
    notify({ identity: `BaseGenerationNodeImpl:${node.id}`, reason: 'interaction', message, level: 'inline', present: setFeedback })
  }, [node.id])
  const dismissFeedback = React.useCallback(() => setFeedback(null), [])
  const dismissInlineFailure = React.useCallback(() => setInlineFailure(null), [])
  const {
    selectNode,
    captureHistory,
    commitPersistedChange,
    moveNode,
    moveSelectedNodes,
    updateNode,
  } = useCanvasNodeActions()
  const isMultiSelectActive = Boolean(
    selected && (isMultiSelectActiveProp ?? useGenerationCanvasStore.getState().selectedNodeIds.length > 1),
  )
  const sizeBounds = getNodeResizeBounds(node)
  const videoPreview = useNodeVideoPreviewIntent(node.result?.type === 'video')

  const status = node.status || 'idle'
  const renderKind = resolveNodeRenderKind(node)
  const isCardKind = isCardRenderKind(renderKind)
  const isTextKind = node.kind === 'text'
  const hasResult = Boolean(node.result?.url)
  const mediaPreviewPriority = selected || focusFlash
  const visualSize = resolveNodeVisualSize(node)
  const {
    preview,
    flowManagedDrag: flowManagedLayout,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handleResizePointerDown,
  } = useNodeDragResize({
    reportFeedback,
    node,
    selected,
    readOnly,
    isMultiSelectActive,
    sizeBounds,
    visualSize,
    selectNode,
    captureHistory,
    moveNode,
    moveSelectedNodes,
    updateNode,
    commitPersistedChange,
  })
  const { x, y } = preview?.position ?? node.position
  const outsideRowsHidden = useNodeOutsideRowsHidden()
  const whiteboardOpen = useWhiteboardSession((state) => state.nodeId === node.id) && !readOnly
  const composerWanted = useShouldMountGenerationComposer(selected && !isMultiSelectActive && !readOnly ? node : undefined)
  useClearHiddenNodePromptFocus(node.id, composerWanted, readOnly)
  const composerMounted = React.useDeferredValue(composerWanted)
  const [sampleRowSpace, setSampleRowSpace] = React.useState(0)
  const [failureStripSpace, setFailureStripSpace] = React.useState(0)
  const belowRowSpace = sampleRowSpace + failureStripSpace
  const hasBelowNotice = Boolean(feedback?.trim() || inlineFailure?.message.trim() || nodePreservedResultFailure(node))
  const outgoingEdgeCount = useGenerationCanvasStore((state) => (
    hasBelowNotice ? state.edges.filter((edge) => edge.source === node.id).length : 0
  ))
  const prevOutgoingEdgeCountRef = React.useRef<number | null>(null)
  const prevResultKeyRef = React.useRef(`${node.result?.id ?? ''}:${node.result?.url ?? ''}`)
  React.useEffect(() => {
    const resultKey = `${node.result?.id ?? ''}:${node.result?.url ?? ''}`
    const resultChanged = resultKey !== prevResultKeyRef.current
    prevResultKeyRef.current = resultKey
    if (status === 'queued' || status === 'running' || whiteboardOpen || resultChanged) {
      setFeedback(null)
      setInlineFailure(null)
      if (whiteboardOpen && nodePreservedResultFailure(node)) {
        useGenerationCanvasStore.getState().dismissNodeError(node.id)
      }
    }
  }, [status, whiteboardOpen, node])
  React.useEffect(() => {
    if (!hasBelowNotice) {
      prevOutgoingEdgeCountRef.current = null
      return
    }
    if (prevOutgoingEdgeCountRef.current !== null && outgoingEdgeCount > prevOutgoingEdgeCountRef.current) {
      setFeedback(null)
      setInlineFailure(null)
      if (nodePreservedResultFailure(node)) useGenerationCanvasStore.getState().dismissNodeError(node.id)
    }
    prevOutgoingEdgeCountRef.current = outgoingEdgeCount
  }, [hasBelowNotice, outgoingEdgeCount, node])
  const [hovered, setHovered] = React.useState(false)
  const [focusedWithin, setFocusedWithin] = React.useState(false)
  const showHoverTimelineHandle = !readOnly && (hovered || focusedWithin)
  const labelCovered = useLabelCoveredByVersionGrid(
    node.id,
    { x: node.position.x, y: node.position.y, width: visualSize.width, height: visualSize.height },
    !selected && !node.resultStackOpen,
  )

  return (
    <article
      className={cn(
        'generation-canvas-v2-node',
        flowManagedLayout ? 'relative' : 'absolute',
        'p-0 border-0 rounded-none bg-transparent shadow-none',
        'cursor-grab select-none touch-none overflow-visible',
        'data-[selected=true]:z-[5]',
        'block isolate group/node [&_[data-generation-message]]:min-w-0 [&_[data-generation-message]]:[overflow-wrap:anywhere]',
        labelCovered && '[&_[data-node-label-row]]:invisible',
      )}
      data-label-covered={labelCovered ? 'true' : undefined}
      data-node-id={node.id}
      data-kind={node.kind}
      data-selected={selected ? 'true' : 'false'}
      data-focus-flash={focusFlash ? 'true' : 'false'}
      data-appear={appear ? 'true' : undefined}
      data-status={status}
      style={{
        transform: flowManagedLayout ? undefined : `translate(${x}px, ${y}px)`,
        ...(preview?.size ?? visualSize),
        gridTemplateRows: `${visualSize.height}px`,
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onMouseEnter={readOnly ? undefined : () => setHovered(true)}
      onMouseLeave={readOnly ? undefined : () => setHovered(false)}
      onFocus={readOnly ? undefined : () => setFocusedWithin(true)}
      onBlur={readOnly ? undefined : (event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocusedWithin(false)
      }}
      onPointerEnter={videoPreview.onPointerEnter}
      onPointerLeave={videoPreview.onPointerLeave}
    >
      <NodeLabelRow reserveTimelineHandle={showHoverTimelineHandle && !(selected && !isMultiSelectActive)}>
        <NodeShotLabel node={node} canvas>
          {(!isCardKind && !isTextKind) || hasEmptyCardLabel({ isCardKind, isTextKind, hasResult, contentJson: node.contentJson })
            ? <NodeInlineImageTitle nodeId={node.id} value={node.title || ''} readOnly={readOnly} />
            : null}
        </NodeShotLabel>
      </NodeLabelRow>
      <div data-node-inline-status className="pointer-events-none absolute inset-x-0 bottom-[calc(100%+40px)] z-[4] flex h-7 items-center gap-2 [&_[data-generation-message]]:truncate [&_[data-generation-status]]:bg-nomi-paper/90">
        <div className={cn('contents pointer-events-auto', (outsideRowsHidden || labelCovered) && 'invisible')}>
          <TechnicalReviewBadge meta={node.meta} />
          <DerivedReadyBadge node={node} />
          {!whiteboardOpen ? <NodeLayerSplitStatus node={node} /> : null}
          {node.derivedFrom ? <NodeDerivedCopyBadge derivedFrom={node.derivedFrom} /> : null}
        </div>
        {sampleRowOwnsProgress(node) ? null : <NodeGenerationStatus node={node} summaryInCard />}
      </div>

      <NodeStageSurface
        host="canvas"
        node={node}
        selected={selected}
        isMultiSelectActive={isMultiSelectActive}
        readOnly={readOnly}
        mediaPreviewPriority={mediaPreviewPriority}
        visualSize={visualSize}
        videoPreviewRequested={videoPreview.requested}
        derivedReady={isDerivedPromptReady(node)}
        onFeedback={reportFeedback}
        onDismissFeedback={dismissFeedback}
        onInlineFailure={setInlineFailure}
      />
      {!isCardKind && !isTextKind ? (
        <NodeSampleRow node={node} onFeedback={reportFeedback} readOnly={readOnly} onSpace={composerWanted ? setSampleRowSpace : undefined} />
      ) : null}
      <NodeBelowFailureStrip
        node={node}
        failure={inlineFailure}
        onDismissFailure={dismissInlineFailure}
        readOnly={readOnly}
        offsetTop={sampleRowSpace}
        onSpace={composerWanted ? setFailureStripSpace : undefined}
      />
      {feedback?.trim() && !inlineFailure && !nodePreservedResultFailure(node) ? (
        <div
          role="status"
          data-node-below-info-strip="true"
          className="absolute inset-x-0 z-[4] flex items-center gap-1.5 rounded-nomi-sm border border-nomi-line bg-nomi-paper px-2 py-1 text-caption text-nomi-ink-60 shadow-nomi-sm"
          style={{ top: `calc(100% + ${8 + sampleRowSpace}px)`, visibility: outsideRowsHidden ? 'hidden' : undefined }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{feedback}</span>
          <button
            type="button"
            onClick={(event) => { event.stopPropagation(); dismissFeedback() }}
            aria-label={t('common.close')}
            className="-mr-0.5 inline-grid size-5 shrink-0 cursor-pointer place-items-center rounded-nomi-sm border-0 bg-transparent text-nomi-ink-40 hover:bg-nomi-ink-05 hover:text-nomi-ink"
          >
            <IconX size={ICON_TIERS.corner.size} stroke={ICON_TIERS.corner.stroke} aria-hidden />
          </button>
        </div>
      ) : null}

      {showHoverTimelineHandle ? <NodeHoverTimelineHandle nodeId={node.id} readOnly={readOnly} /> : null}
      <ProductionShotOverlays reportFeedback={reportFeedback} node={node} selected={selected && !isMultiSelectActive} />
      {composerWanted && composerMounted ? (
        <NodeBelowRowSpace.Provider value={belowRowSpace}>
          <NodeGenerationComposer onFeedback={reportFeedback} node={node} visualSize={visualSize} readOnly={readOnly} />
        </NodeBelowRowSpace.Provider>
      ) : null}
      {selected && !readOnly && !flowManagedLayout ? (
        <NodeResizeHandles onResizePointerDown={handleResizePointerDown} />
      ) : null}
    </article>
  )
}

const BaseGenerationNode = React.memo(
  (props: BaseGenerationNodeProps) => props.node.result?.type === 'video'
    ? <NodeVideoSessionProvider key={`${props.node.id}:${props.node.result?.url}`} node={props.node} writable={!props.readOnly}><BaseGenerationNodeImpl {...props} /></NodeVideoSessionProvider>
    : <BaseGenerationNodeImpl {...props} />,
  (prev, next) =>
    prev.node === next.node &&
    prev.selected === next.selected &&
    prev.isMultiSelectActive === next.isMultiSelectActive &&
    prev.readOnly === next.readOnly &&
    prev.focusFlash === next.focusFlash &&
    prev.appear === next.appear,
)
BaseGenerationNode.displayName = 'BaseGenerationNode'
export default BaseGenerationNode
