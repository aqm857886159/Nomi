import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { WorkbenchButton, WorkbenchIconButton } from '../../../design/actions'
import { NomiImage } from '../../../design/media'
import { cn } from '../../../utils/cn'
import { IconX } from './AgentPanelV4Icons'
import type { V4Chip } from './agentPanelV4Types'

const VISIBLE_CHIPS = 3

/** 仅折叠显示，发送、上限判断和批量移除始终使用原数组。 */
export function CanvasSelectionChips<T extends V4Chip>({ nodes, onRemove }: {
  nodes: readonly T[]
  onRemove?: (node: T) => void
}): JSX.Element {
  return (
    <FoldedSelectionChips
      items={nodes}
      renderChip={node => (
        <CanvasSelectionChip key={node.id} chip={node} onRemove={onRemove && (() => onRemove(node))} />
      )}
    />
  )
}

/** 画布和时间轴只共用展开方式。选区、取消动作和数量限制各归原主。 */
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

/** 输入框与已发气泡共享版本和缩略图。历史没有移除动作，也不回画布查当前主图。 */
function CanvasSelectionChip({ chip, onRemove }: { chip: V4Chip; onRemove?: () => void }): JSX.Element {
  const { t } = useTranslation()
  const [failedCover, setFailedCover] = React.useState<string>()
  const version = chip.versionNo == null ? '' : t('generationCommon.versionCards.versionShort', { n: chip.versionNo })
  const deleted = chip.deleted ? t('nodePointer.deleted') : ''
  const title = [chip.label, version, deleted].filter(Boolean).join(' · ')
  const removeLabel = `${t('agentPanelV4.removeChip')} ${title}`
  return (
    <span
      data-board="agent.selection-chip"
      data-v4-chip={chip.kind}
      data-v4-chip-id={chip.id}
      title={title}
      className={cn(
        'group/node-chip inline-flex min-w-0 max-w-full shrink-0 items-center gap-1.5 rounded-nomi-sm border pl-1 text-caption',
        onRemove ? 'h-[26px] pr-1' : 'h-6 pr-2',
        chip.deleted
          ? 'border-dashed border-nomi-warning-edge bg-nomi-warning-soft text-nomi-warning-ink'
          : 'border-nomi-line text-nomi-ink-80',
        onRemove && !chip.deleted && 'bg-nomi-paper hover:bg-nomi-ink-05 focus-within:bg-nomi-ink-05',
      )}
    >
      {!chip.deleted && chip.cover && failedCover !== chip.cover && (
        <NomiImage src={chip.cover} alt="" className="size-[18px] shrink-0 rounded-sm object-cover" onError={() => setFailedCover(chip.cover)} />
      )}
      <span className="min-w-0 max-w-[150px] truncate">{chip.label}</span>
      {version && <span className={cn('shrink-0 whitespace-nowrap', onRemove && !chip.deleted && 'text-nomi-ink-60')}>{onRemove ? version : `· ${version}`}</span>}
      {deleted && <span className="shrink-0 whitespace-nowrap">{deleted}</span>}
      {onRemove && (
        <WorkbenchIconButton
          size="sm"
          iconTier="corner"
          icon={<IconX aria-hidden="true" />}
          label={removeLabel}
          className={cn(
            'size-[18px] shrink-0 rounded-sm hover:bg-transparent focus-visible:outline focus-visible:outline-2 focus-visible:outline-nomi-ink',
            chip.deleted
              ? 'text-nomi-warning-ink hover:text-nomi-warning-ink'
              : 'text-nomi-ink-40 hover:text-nomi-ink-80 group-hover/node-chip:text-nomi-ink-80 focus-visible:text-nomi-ink',
          )}
          onClick={onRemove}
        />
      )}
    </span>
  )
}
