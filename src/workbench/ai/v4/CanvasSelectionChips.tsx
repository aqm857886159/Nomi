import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { WorkbenchButton, WorkbenchIconButton } from '../../../design/actions'
import { NomiImage } from '../../../design/media'
import { cn } from '../../../utils/cn'
import { generationNodeDefaultTitles } from '../../generationCanvas/model/generationNodeKinds'
import { useCanvasHoverHighlightStore } from '../../generationCanvas/store/canvasHoverHighlightStore'
import { IconX } from './AgentPanelV4Icons'
import type { V4Chip } from './agentPanelV4Types'

function rawCanvasNodeId(chipId: string): string | null {
  const prefix = 'canvas-node:'
  return chipId.startsWith(prefix) ? chipId.slice(prefix.length) || null : null
}

function isGenericFallbackNodeLabel(label: string): boolean {
  return generationNodeDefaultTitles().has(label.trim())
}

export function classifyCanvasSelectionMode(nodes: readonly V4Chip[]) {
  if (nodes.length && nodes.length <= 4 && nodes.every(node => node.cover && !node.deleted)) return 'thumbs'
  return nodes.length === 1 ? 'single' : 'stacked'
}

function CardStack({ nodes }: { nodes: readonly V4Chip[] }): JSX.Element {
  const covers = nodes.filter(node => node.cover && !node.deleted).slice(0, 3)
  return covers.length ? (
    <span className="flex shrink-0 -space-x-1.5">
      {covers.map((node, index) => (
        <NomiImage key={node.id ?? index} src={node.cover!} alt="" className="size-4 rounded-sm border border-nomi-paper object-cover" />
      ))}
    </span>
  ) : (
    <span aria-hidden="true" className="relative size-4 shrink-0">
      <span className="absolute left-0 top-0 size-3 rounded-sm border border-nomi-ink-40" />
      <span className="absolute bottom-0 right-0 size-3 rounded-sm border border-nomi-ink-60 bg-nomi-paper" />
    </span>
  )
}

export function CanvasSelectionChips<T extends V4Chip>({ nodes, onRemove, onClearAll }: {
  nodes: readonly T[]
  onRemove?: (node: T) => void
  onClearAll?: () => void
}): JSX.Element | null {
  const { t } = useTranslation()
  if (!nodes.length) return null
  const mode = classifyCanvasSelectionMode(nodes)
  const blank = nodes.every(node => !node.cover && !node.deleted)
  return (
    <FoldedSelectionChips
      items={nodes}
      collapseToSummary={mode === 'stacked'}
      summary={blank ? t('agentPanelV4.canvasBlankCards', { count: nodes.length }) : t('agentPanelV4.canvasCards', { count: nodes.length })}
      leading={<CardStack nodes={nodes} />}
      onClearAll={onRemove && (onClearAll ?? (() => nodes.forEach(onRemove)))}
      renderChip={(node, index) => (
        <CanvasSelectionChip
          key={node.id ?? index}
          chip={node}
          thumbnail={mode === 'thumbs' && Boolean(onRemove)}
          blankIndex={mode === 'stacked' ? index + 1 : undefined}
          onRemove={onRemove && (() => onRemove(node))}
        />
      )}
    />
  )
}

/** 折叠只改变展示；发送和逐项排除仍使用原选区。 */
export function FoldedSelectionChips<T extends V4Chip>({
  items, renderChip, summary, leading, onClearAll,
  collapseToSummary = items.length > 4 || (items.length > 3 && new Set(items.map(item => item.label)).size < items.length),
}: {
  items: readonly T[]
  renderChip: (item: T, index: number) => JSX.Element
  summary: string
  collapseToSummary?: boolean
  leading?: JSX.Element
  onClearAll?: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const [expanded, setExpanded] = React.useState(false)
  if (!collapseToSummary || items.length < 2) return <>{items.map(renderChip)}</>
  return (
    <>
      <span data-v4-chip-summary={items[0]?.kind} className="inline-flex h-7 max-w-full items-center rounded-nomi-sm border border-nomi-line bg-nomi-paper text-nomi-ink-80">
        <WorkbenchButton
          variant="text"
          size="sm"
          aria-expanded={expanded}
          className="h-full min-w-0 gap-1.5 px-2 text-caption font-normal hover:bg-nomi-ink-05"
          onClick={() => setExpanded(value => !value)}
        >
          {leading}
          <span className="truncate">{summary}</span>
        </WorkbenchButton>
        {onClearAll && (
          <WorkbenchIconButton
            size="sm" iconTier="corner" icon={<IconX aria-hidden="true" />}
            className="mr-1 size-[18px] shrink-0 text-nomi-ink-60"
            label={t('agentPanelV4.clearCanvasSelection')}
            data-v4-clear-canvas-selection="true"
            onClick={onClearAll}
          />
        )}
      </span>
      {expanded && items.map(renderChip)}
    </>
  )
}

function CanvasSelectionChip({ chip, thumbnail, blankIndex, onRemove }: {
  chip: V4Chip
  thumbnail: boolean
  blankIndex?: number
  onRemove?: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const [failedCover, setFailedCover] = React.useState<string>()
  const nodeId = rawCanvasNodeId(chip.id ?? '')
  const lit = useCanvasHoverHighlightStore(state => nodeId !== null && state.hoveredNodeId === nodeId)
  const leave = React.useCallback(() => {
    const hover = useCanvasHoverHighlightStore.getState()
    if (nodeId && hover.hoveredNodeId === nodeId) hover.setHoveredNodeId(null)
  }, [nodeId])
  React.useEffect(() => leave, [leave])
  const version = chip.versionNo == null ? '' : t('generationCommon.versionCards.versionShort', { n: chip.versionNo })
  const deleted = chip.deleted ? t('nodePointer.deleted') : ''
  const label = !chip.deleted && !chip.cover && isGenericFallbackNodeLabel(chip.label)
    ? blankIndex ? t('agentPanelV4.canvasBlankCardIndex', { n: blankIndex }) : t('agentPanelV4.canvasBlankCards', { count: 1 })
    : chip.label
  const title = [label, version, deleted].filter(Boolean).join(' · ')
  const square = thumbnail && failedCover !== chip.cover
  return (
    <span
      data-board="agent.selection-chip"
      data-v4-chip={chip.kind}
      data-v4-chip-id={chip.id}
      data-chip-lit={lit ? 'true' : undefined}
      title={title}
      onMouseEnter={nodeId && !chip.deleted ? () => useCanvasHoverHighlightStore.getState().setHoveredNodeId(nodeId) : undefined}
      onMouseLeave={leave}
      className={cn(
        'inline-flex max-w-full shrink-0 items-center rounded-nomi-sm border border-nomi-line text-caption text-nomi-ink-80',
        square ? 'relative group/thumb-chip size-7' : 'min-w-0 gap-1.5 pl-1',
        !square && (onRemove ? 'h-[26px] pr-1' : 'h-6 pr-2'),
        chip.deleted && 'border-dashed border-nomi-warning-edge bg-nomi-warning-soft text-nomi-warning-ink',
        onRemove && !chip.deleted && 'bg-nomi-paper hover:bg-nomi-ink-05 focus-within:bg-nomi-ink-05',
        lit && 'ring-2 ring-nomi-accent border-nomi-accent',
      )}
    >
      {!chip.deleted && chip.cover && failedCover !== chip.cover && (
        <NomiImage src={chip.cover} alt={square ? title : ''} className={cn('shrink-0 object-cover', square ? 'size-full rounded-nomi-sm' : 'size-[18px] rounded-sm')} onError={() => setFailedCover(chip.cover)} />
      )}
      {!square && <span className="min-w-0 max-w-[150px] truncate">{label}</span>}
      {!square && version && <span className={cn('shrink-0 whitespace-nowrap', onRemove && !chip.deleted && 'text-nomi-ink-60')}>{onRemove ? version : `· ${version}`}</span>}
      {deleted && <span className="shrink-0 whitespace-nowrap">{deleted}</span>}
      {onRemove && (
        <WorkbenchIconButton
          size="sm"
          iconTier="corner"
          icon={<IconX aria-hidden="true" />}
          label={`${t('agentPanelV4.removeChip')} ${title}`}
          className={cn(
            'size-[18px] shrink-0 rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-nomi-ink',
            square && 'absolute right-0 top-0 bg-nomi-paper text-nomi-ink opacity-0 group-hover/thumb-chip:opacity-100 group-focus-within/thumb-chip:opacity-100',
            !square && (chip.deleted ? 'text-nomi-warning-ink' : 'text-nomi-ink-60 hover:text-nomi-ink'),
          )}
          onClick={onRemove}
        />
      )}
    </span>
  )
}
