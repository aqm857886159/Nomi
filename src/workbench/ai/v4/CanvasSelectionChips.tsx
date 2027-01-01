import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { AnchoredPopover } from '../../../design'
import { WorkbenchButton, WorkbenchIconButton } from '../../../design/actions'
import { NomiImage } from '../../../design/media'
import { cn } from '../../../utils/cn'
import { useHoverLink, useNodeExternalHighlightStore } from '../../generationCanvas/store/nodeExternalHighlightStore'
import { classifyCanvasSelectionMode } from './agentPanelV4Logic'
import { IconX } from './AgentPanelV4Icons'
import type { V4Chip } from './agentPanelV4Types'

function CardStack({ nodes }: { nodes: readonly V4Chip[] }): JSX.Element {
  const covers = nodes.filter(node => node.cover && !node.deleted).slice(0, 3)
  return covers.length ? (
    <span aria-hidden="true" className="flex shrink-0 -space-x-1.5">
      {covers.map((node, index) => (
        <NomiImage key={node.id ?? index} src={node.cover!} alt="" className="size-5 rounded-sm border border-nomi-paper object-cover" />
      ))}
    </span>
  ) : (
    <span aria-hidden="true" className="relative size-4 shrink-0">
      <span className="absolute left-0 top-0 size-3 rounded-sm border border-nomi-ink-40" />
      <span className="absolute bottom-0 right-0 size-3 rounded-sm border border-nomi-ink-60 bg-nomi-paper" />
    </span>
  )
}

/** Only the presentation folds. History keeps its frozen names and versions. */
export function CanvasSelectionChips<T extends V4Chip>({ nodes, onRemove, onClearAll }: {
  nodes: readonly T[]
  onRemove?: (node: T) => void
  onClearAll?: () => void
}): JSX.Element | null {
  const { t } = useTranslation()
  if (!nodes.length) return null
  const mode = classifyCanvasSelectionMode(nodes)
  const folded = onRemove ? mode === 'stacked' : nodes.length > 4
  const renderItems = () => nodes.map((node, index) => (
    <CanvasSelectionChip
      key={node.id ?? index}
      chip={node}
      thumbnail={mode === 'thumbs' && Boolean(onRemove)}
      inGrid={folded}
      onRemove={onRemove && (() => onRemove(node))}
    />
  ))
  if (!folded) return <>{renderItems()}</>
  return (
    <CanvasSelectionSummary nodes={nodes} summary={t('agentPanelV4.canvasCards', { count: nodes.length })} onClearAll={onClearAll}>
      {renderItems}
    </CanvasSelectionSummary>
  )
}

function CanvasSelectionSummary({ nodes, summary, onClearAll, children }: {
  nodes: readonly V4Chip[]
  summary: string
  onClearAll?: () => void
  children: () => React.ReactNode
}): JSX.Element {
  const { t } = useTranslation()
  const anchor = React.useRef<HTMLSpanElement>(null)
  const [expanded, setExpanded] = React.useState(false)
  return (
    <span ref={anchor} data-v4-chip-summary="node" className="inline-flex h-7 max-w-full items-center rounded-nomi-sm border border-nomi-line bg-nomi-paper text-nomi-ink-80">
      <WorkbenchButton
        variant="text" size="sm"
        aria-expanded={expanded}
        aria-haspopup="dialog"
        className="h-full min-w-0 gap-1.5 px-1.5 text-caption font-normal hover:bg-nomi-ink-05"
        onClick={() => setExpanded(value => !value)}
      >
        <CardStack nodes={nodes} />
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
      {expanded && (
        <AnchoredPopover anchorRef={anchor} side="top" gap={8} onClose={() => setExpanded(false)} initialFocus={false}>
          <div role="dialog" aria-label={summary} className="grid max-h-[min(420px,60vh)] w-[312px] max-w-full grid-cols-2 gap-1 overflow-y-auto overscroll-contain rounded-nomi border border-nomi-line bg-nomi-paper p-2 shadow-nomi-lg">
            {children()}
          </div>
        </AnchoredPopover>
      )}
    </span>
  )
}

const VISIBLE_CHIPS = 3
/** 时间轴片段沿用行内展开。 */
export function FoldedSelectionChips<T>({ items, renderChip, summary }: {
  items: readonly T[]
  renderChip: (item: T, index: number) => JSX.Element
  summary?: string
}): JSX.Element {
  const { t } = useTranslation()
  const [expanded, setExpanded] = React.useState(false)
  const more = items.length - VISIBLE_CHIPS
  const action = more <= 0 ? '' : expanded ? t('agentPanelV4.collapse') : t('nodePointer.more', { count: more })
  return (
    <>
      {items.slice(0, VISIBLE_CHIPS).map(renderChip)}
      {more > 0 && (
        <WorkbenchButton
          variant="text"
          size="sm"
          aria-expanded={expanded}
          aria-label={summary ? `${action} · ${summary}` : undefined}
          className="h-[26px] shrink-0 rounded-nomi-sm bg-nomi-ink-05 px-2 font-normal text-nomi-ink-80 hover:bg-nomi-ink-10 hover:text-nomi-ink-80 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-nomi-ink"
          onClick={() => setExpanded(value => !value)}
        >
          {action}
        </WorkbenchButton>
      )}
      {expanded && items.slice(VISIBLE_CHIPS).map((item, i) => renderChip(item, VISIBLE_CHIPS + i))}
    </>
  )
}

function CanvasSelectionChip({ chip, thumbnail, inGrid, onRemove }: {
  chip: V4Chip
  thumbnail: boolean
  inGrid: boolean
  onRemove?: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const [failedCover, setFailedCover] = React.useState<string>()
  const nodeId = chip.deleted ? undefined : chip.canvasNodeId
  const hover = useHoverLink(nodeId ?? '', Boolean(nodeId))
  const lit = useNodeExternalHighlightStore(state => state.hoverNodeId === nodeId)
  const version = chip.versionNo == null ? '' : t('generationCommon.versionCards.versionShort', { n: chip.versionNo })
  const deleted = chip.deleted ? t('nodePointer.deleted') : ''
  const label = chip.label.trim() || t('agentPanelV4.canvasBlankCard')
  const title = [label, version, deleted].filter(Boolean).join(' · ')
  const square = thumbnail && failedCover !== chip.cover
  return (
    <span
      data-board="agent.selection-chip"
      data-v4-chip={chip.kind}
      data-v4-chip-id={chip.id}
      data-chip-lit={lit ? 'true' : undefined}
      title={title}
      onMouseEnter={nodeId ? hover.on : undefined}
      onMouseLeave={nodeId ? hover.off : undefined}
      className={cn(
        'group/node-chip inline-flex min-w-0 max-w-full shrink-0 items-center rounded-nomi-sm border text-caption text-nomi-ink-80',
        square ? 'relative size-7' : 'gap-1.5 pl-1',
        !square && (onRemove ? 'pr-1' : 'pr-2'),
        inGrid ? 'h-10 border-transparent' : 'border-nomi-line',
        !inGrid && !square && 'h-[26px]',
        chip.deleted && 'border-dashed border-nomi-warning-edge bg-nomi-warning-soft text-nomi-warning-ink',
        onRemove && !chip.deleted && 'bg-nomi-paper hover:bg-nomi-ink-05 focus-within:bg-nomi-ink-05',
        lit && 'border-nomi-ink ring-1 ring-nomi-ink',
      )}
    >
      {!chip.deleted && chip.cover && failedCover !== chip.cover && (
        <NomiImage src={chip.cover} alt={square ? title : ''} className={cn('shrink-0 rounded-nomi-sm object-cover', square ? 'size-full' : inGrid ? 'size-8' : 'size-[18px]')} onError={() => setFailedCover(chip.cover)} />
      )}
      {!square && <span className={cn('truncate', inGrid ? 'flex-1' : 'max-w-[150px]')}>{label}</span>}
      {!square && version && (!onRemove || chip.deleted) && <span className="shrink-0 whitespace-nowrap">{version}</span>}
      {deleted && <span className="shrink-0 whitespace-nowrap">{deleted}</span>}
      {onRemove && (
        <WorkbenchIconButton
          size="sm" iconTier="corner" icon={<IconX aria-hidden="true" />}
          label={`${t('agentPanelV4.removeChip')} ${title}`}
          className={cn(
            'size-[18px] shrink-0 rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-nomi-ink',
            square ? 'absolute right-0 top-0 bg-nomi-paper text-nomi-ink opacity-0 group-hover/node-chip:opacity-100 group-focus-within/node-chip:opacity-100'
              : chip.deleted ? 'text-nomi-warning-ink' : 'text-nomi-ink-60 hover:text-nomi-ink',
          )}
          onClick={onRemove}
        />
      )}
    </span>
  )
}
