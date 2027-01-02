import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon3dCubeSphere, IconAlertTriangle, IconCheck, IconEye, IconEyeOff, IconFolder, IconMusic, IconPhoto, IconTrash, IconX } from '@tabler/icons-react'
import { useImportNotice } from './importFileNotice'
import { ImportFileLabel, MeasuredDuration } from './ImportFileLabel'
import type { AssetCaption } from './assetShotNames'
import { cn } from '../../utils/cn'
import { NomiImage } from '../../design/media'
import { DesignEmptyState, ICON_TIERS, Tooltip, TooltipContent, TooltipTrigger, WorkbenchButton, WorkbenchIconButton } from '../../design'
import { MediaLibraryTile } from '../adoption/AddToTimelineButton'
import type { ReferencePlatform } from '../../../electron/shared/contracts/referenceSearch'
import { AssetThumb } from './AssetTile'
import { assetPixelRatio, mediaGridColumnsClass, mediaGridIsPortrait, type AssetKind, type AssetRef } from './assetTypes'
import { isAssetGridActivationKey, type AssetGridActivationEvent, type AssetLibrarySourceFilter } from './assetLibraryUsage'
import { ASSET_KIND_FILTER_VALUES, FILTER_OPTIONS, type FilterValue } from './assetLibraryPanelFilters'
import { ASSET_PROVENANCE_OPTIONS, type AssetProvenance } from './assetProvenance'
import { textEntryKey } from '../../design/textEntry'

export function AssetLibraryHeader({ count, hideCount, onClose }: {
  count: number
  hideCount: boolean
  onClose?: (() => void) | undefined
}): JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="flex items-center gap-2 border-b border-nomi-line px-4 pb-3 pt-3.5">
      <b className="text-title font-bold text-nomi-ink">{t('assetLibrary.title')}</b>
      <span hidden={hideCount} className="text-caption text-nomi-ink-40">· {count}</span>
      <span className="flex-1" />
      {onClose ? <WorkbenchIconButton icon={<IconX />} size="sm" label={t('assetLibrary.close')} onClick={onClose} /> : null}
    </div>
  )
}

const KIND_LABEL_KEY: Record<Exclude<AssetKind, 'video'>, string> = {
  image: 'assetLibrary.image',
  audio: 'assetLibrary.audio',
  model3d: 'assetLibrary.model3d',
}

const KIND_ICON: Record<Exclude<AssetKind, 'video'>, typeof IconPhoto> = {
  image: IconPhoto,
  audio: IconMusic,
  model3d: Icon3dCubeSphere,
}

function AssetKindBadge({ kind, compact = false, iconOnly = false, inline = false }: { kind: AssetKind; compact?: boolean; iconOnly?: boolean; inline?: boolean }): JSX.Element | null {
  const { t } = useTranslation()
  if (kind === 'video') return null // AssetThumb 已有播放三角。
  const Icon = KIND_ICON[kind]
  return (
    <span
      className={cn(
        !inline && 'absolute left-1.5 top-1.5',
        'inline-flex items-center gap-1 rounded-full',
        'bg-nomi-ink text-nomi-paper shadow-nomi-sm',
        compact ? 'px-1.5 py-0.5 text-micro leading-none' : 'px-2 py-0.5 text-micro leading-none',
      )}
    >
      <Icon size={compact ? 10 : 11} stroke={1.8} aria-hidden="true" />
      {iconOnly ? <span className="sr-only">{t(KIND_LABEL_KEY[kind])}</span> : t(KIND_LABEL_KEY[kind])}
    </span>
  )
}

type FilterRow = {
  key: string
  labelKey: string
  count: number
  selected: boolean
  onClick: () => void
}

function FilterOptionRow({ row }: { row: FilterRow }): JSX.Element {
  const { t } = useTranslation()
  const EyeIcon = row.selected ? IconEye : IconEyeOff
  const muted = row.count === 0 && !row.selected
  return (
    <button
      type="button"
      role="option"
      aria-selected={row.selected}
      className={cn(
        'grid h-8 items-center gap-2 rounded-nomi-sm border-0 px-1.5',
        'bg-transparent text-left text-caption transition-colors duration-nomi-fast ease-nomi-fast',
        'cursor-pointer text-nomi-ink-60 hover:bg-nomi-ink-05 hover:text-nomi-ink',
        muted && 'text-nomi-ink-40',
        row.selected && 'bg-nomi-accent-soft font-semibold text-nomi-ink',
      )}
      style={{ gridTemplateColumns: '20px minmax(42px, 1fr) auto' }}
      onClick={row.onClick}
    >
      <EyeIcon size={15} stroke={1.8} aria-hidden="true" />
      <span className="min-w-0 whitespace-nowrap">{t(row.labelKey)}</span>
      <span
        className={cn(
          'min-w-7 justify-self-end rounded-nomi-sm px-1.5 py-0.5 text-center text-micro leading-none tabular-nums',
          row.selected
            ? 'bg-nomi-paper text-nomi-accent'
            : muted
              ? 'text-nomi-ink-30'
              : 'bg-nomi-ink-05 text-nomi-ink-40',
        )}
      >
        {row.count}
      </span>
    </button>
  )
}

/**
 * 素材漏斗：种类 + 来源两条轴同住一个菜单。
 * 「来源」不另起一个常驻控件（§1.5 硬规则 2：一功能一个家）——它和种类是同一件事的两个维度，
 * 用户的问句都是「只看 X」。
 */
export function AssetFilterMenu({
  selectedKinds,
  counts,
  selectedProvenances,
  provenanceCounts,
  setNodeRef,
  onToggleKind,
  onShowAll,
  onToggleProvenance,
}: {
  selectedKinds: ReadonlySet<AssetKind>
  counts: ReadonlyMap<FilterValue, number>
  selectedProvenances: ReadonlySet<AssetProvenance>
  provenanceCounts: ReadonlyMap<AssetProvenance, number>
  setNodeRef: (node: HTMLDivElement | null) => void
  onToggleKind: (kind: AssetKind) => void
  onShowAll: () => void
  onToggleProvenance: (provenance: AssetProvenance) => void
}): JSX.Element {
  const { t } = useTranslation()
  const allSelected = ASSET_KIND_FILTER_VALUES.every((kind) => selectedKinds.has(kind))

  return (
    <div
      ref={setNodeRef}
      className={cn(
        'absolute right-0 top-[calc(100%+6px)] z-[5] rounded-nomi border border-nomi-line bg-nomi-paper',
        'p-2 shadow-nomi-lg',
      )}
      style={{ width: 176 }}
      role="dialog"
      aria-label={t('assetLibrary.kindFilter')}
    >
      <div className="grid gap-0.5" role="listbox" aria-label={t('assetLibrary.kinds')} aria-multiselectable="true">
        {FILTER_OPTIONS.map((option) => {
          const kind = option.value === 'all' ? null : option.value
          return (
            <FilterOptionRow
              key={option.value}
              row={{
                key: option.value,
                labelKey: option.labelKey,
                count: counts.get(option.value) ?? 0,
                selected: kind === null ? allSelected : selectedKinds.has(kind),
                onClick: kind === null ? onShowAll : () => onToggleKind(kind),
              }}
            />
          )
        })}
      </div>
      <div className="my-1.5 h-px bg-nomi-line" role="presentation" />
      <div className="px-1.5 pb-1 text-micro leading-none text-nomi-ink-40">{t('assetLibrary.provenance')}</div>
      <div className="grid gap-0.5" role="listbox" aria-label={t('assetLibrary.provenance')} aria-multiselectable="true">
        {ASSET_PROVENANCE_OPTIONS.map((option) => (
          <FilterOptionRow
            key={option.value}
            row={{
              key: option.value,
              labelKey: option.labelKey,
              count: provenanceCounts.get(option.value) ?? 0,
              selected: selectedProvenances.has(option.value),
              onClick: () => onToggleProvenance(option.value),
            }}
          />
        ))}
      </div>
    </div>
  )
}

// 文件夹瓦片（素材面收敛 2026-07-22 转正）：排网格最前,点击进入;素材拖到瓦片上=归属进夹。
export function FolderGridCell({
  id,
  label,
  count,
  compact = false,
  manageable = true,
  onOpen,
  onDelete,
  onDropAssets,
}: {
  id: string
  label: string
  count: number
  compact?: boolean
  manageable?: boolean
  onOpen: (folderId: string) => void
  onDelete: (folderId: string) => void
  onDropAssets: (folderId: string, event: React.DragEvent<HTMLDivElement>) => void
}): JSX.Element {
  const { t } = useTranslation()
  const [dragOver, setDragOver] = React.useState(false)
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={t('assetLibrary.openFolder', { label })}
      className={cn(
        'group relative flex flex-col items-center justify-center gap-1 overflow-hidden rounded-nomi-sm border bg-nomi-paper',
        'cursor-pointer transition-[border-color,background,box-shadow] duration-nomi-fast ease-nomi-fast',
        compact ? 'mb-2.5 h-[92px] w-full' : 'aspect-square',
        dragOver ? 'border-nomi-ink-40 bg-nomi-accent-soft shadow-nomi-md' : 'border-nomi-line hover:border-nomi-ink-20 hover:bg-nomi-ink-05',
      )}
      style={compact ? { breakInside: 'avoid' } : undefined}
      onClick={() => onOpen(id)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || !isAssetGridActivationKey(event.key)) return
        event.preventDefault()
        onOpen(id)
      }}
      onDragOver={(event) => {
        if (!manageable) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
        setDragOver(true)
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(event) => {
        if (!manageable) return
        setDragOver(false)
        onDropAssets(id, event)
      }}
    >
      <IconFolder size={compact ? 22 : 26} stroke={1.6} className={cn(dragOver ? 'text-nomi-accent' : 'text-nomi-ink-40')} aria-hidden="true" />
      <span className="max-w-[90%] truncate text-caption text-nomi-ink" title={label}>{label}</span>
      <span className="text-micro tabular-nums text-nomi-ink-40">{count}</span>
      {manageable ? <button
        type="button"
        className={cn(
          'absolute right-1.5 top-1.5 grid size-6 place-items-center rounded-nomi-sm border-0 bg-transparent',
          'cursor-pointer text-transparent transition-colors duration-nomi-fast ease-nomi-fast',
          'hover:bg-workbench-danger-soft hover:text-workbench-danger group-hover:text-nomi-ink-40 focus-visible:text-workbench-danger',
        )}
        aria-label={t('assetLibrary.deleteFolder', { label })}
        title={t('assetLibrary.deleteFolderHint')}
        onClick={(event) => {
          event.stopPropagation()
          onDelete(id)
        }}
      >
        <IconTrash size={13} stroke={2} aria-hidden="true" />
      </button> : null}
    </div>
  )
}

// 新建文件夹内联输入（Enter 建 / Esc 收）——Electron 无 window.prompt,就地小表单。
export function NewFolderInput({
  onCreate,
  onCancel,
}: {
  onCreate: (label: string) => void
  onCancel: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const inputRef = React.useRef<HTMLInputElement>(null)
  React.useEffect(() => {
    inputRef.current?.focus()
  }, [])
  return (
    <input
      ref={inputRef}
      type="text"
      placeholder={t('assetLibrary.newFolderPlaceholder')}
      aria-label={t('assetLibrary.newFolderNameAria')}
      className={cn(
        'h-8 w-36 rounded-nomi-sm border border-nomi-ink-40 bg-nomi-paper px-2 text-caption text-nomi-ink outline-none',
      )}
      onKeyDown={(event) => {
        const key = textEntryKey(event)
        if (key === 'submit') {
          const value = event.currentTarget.value.trim()
          if (value) onCreate(value)
          onCancel()
        }
        if (key === 'cancel') onCancel()
      }}
      onBlur={onCancel}
    />
  )
}

function assetDurationBadge(asset: AssetRef, showDuration: boolean): JSX.Element | undefined {
  if (!showDuration || (asset.kind !== 'audio' && asset.kind !== 'video')) return undefined
  const seconds = asset.durationSeconds
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return undefined
  return <MeasuredDuration seconds={seconds} className="pointer-events-auto" />
}

// 警告占用角标位置时仍在原行保留完整镜名。悬停、读屏和操作始终用全称。
function assetTileLabel(asset: AssetRef, caption: AssetCaption | undefined, separateNumber: boolean) {
  const displayName = caption?.full ?? asset.name
  const shot = separateNumber ? caption?.videoShot : undefined
  return {
    displayName,
    shotNumber: shot?.number,
    captionLine: <ImportFileLabel name={caption?.title ?? asset.name} title={displayName} version={caption?.version} visibleName={shot?.title} />,
  }
}

export const AssetGridCell = React.memo(function AssetGridCell({
  asset,
  caption,
  showDuration = false,
  compact = false,
  gridPortrait = false,
  selected = false,
  selectable = false,
  draggable = true,
  dragHint: dragHintProp,
  onSelect,
  onToggleSelect,
  onDragStartAsset,
  onPreview,
  onAddToTimeline,
  revealAdd = false,
  onDelete,
}: {
  asset: AssetRef
  caption?: AssetCaption
  showDuration?: boolean
  compact?: boolean
  /** 整个素材库按多数真实像素长宽算出的格子形状（false = 16:9，true = 9:16）。 */
  gridPortrait?: boolean
  selected?: boolean
  selectable?: boolean
  draggable?: boolean
  dragHint?: string
  onSelect?: (asset: AssetRef, event: AssetGridActivationEvent) => void
  /** 右上角对勾＝多选开关（加进 / 移出，不动其它已选）；不传则对勾只是状态标记。 */
  onToggleSelect?: (asset: AssetRef) => void
  onDragStartAsset?: (asset: AssetRef, event: React.DragEvent<HTMLDivElement>) => void
  /** 双击放大预览（#52）；缺省则不响应双击。 */
  onPreview?: (asset: AssetRef) => void
  /** 剪辑页点卡片预览，悬停或键盘走到时右上角出浅色圆「+」接到片尾。 */
  onAddToTimeline?: (asset: AssetRef) => void
  /** 设计实验室取景用：固定露出右上角「+」。 */
  revealAdd?: boolean
  /** 结果级删除；只删这一张/这一段，不删除承载它的画布节点。 */
  onDelete?: (asset: AssetRef) => void
}): JSX.Element {
  const { t } = useTranslation()
  const durationBadge = compact ? assetDurationBadge(asset, showDuration) : undefined
  const warning = useImportNotice(asset.renderUrl)
  const notice = warning && <IconAlertTriangle role="img" aria-label={warning} className={cn(!compact && 'absolute left-1.5 top-1.5', 'rounded-nomi-sm bg-nomi-paper text-nomi-warning-ink')} {...ICON_TIERS.tool} />
  const { displayName, shotNumber, captionLine } = assetTileLabel(asset, caption, compact && !!onAddToTimeline && !notice)
  const thumb = caption ? { ...asset, name: displayName } : asset
  const canDrag = draggable && asset.kind !== 'model3d'
  const handleDragStart = React.useCallback((event: React.DragEvent<HTMLDivElement>) => {
    if (!canDrag || !onDragStartAsset) {
      event.preventDefault()
      return
    }
    onDragStartAsset(asset, event)
  }, [asset, canDrag, onDragStartAsset])
  const handleClick = React.useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    onSelect?.(asset, event)
  }, [asset, onSelect])
  const handleKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!onSelect || event.target !== event.currentTarget || !isAssetGridActivationKey(event.key)) return
    event.preventDefault()
    onSelect(asset, {
      metaKey: event.metaKey,
      ctrlKey: event.ctrlKey,
      shiftKey: event.shiftKey,
      currentTarget: event.currentTarget,
    })
  }, [asset, onSelect])
  const handleDoubleClick = React.useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    event.stopPropagation()
    onPreview?.(asset)
  }, [asset, onPreview])
  const dragHint = dragHintProp ?? (canDrag
    ? asset.kind === 'audio' ? t('assetLibrary.dragAudio') : t('assetLibrary.dragCanvas')
    : asset.kind === 'model3d' ? t('assetLibrary.previewModel3d') : t('assetLibrary.selectableProjectAsset'))
  const checkClassName = cn(
    !compact && 'absolute right-1.5 top-1.5',
    'grid size-5 place-items-center rounded-pill border shadow-nomi-sm',
    selected
      ? 'border-nomi-ink bg-nomi-ink text-nomi-paper'
      : 'border-nomi-line bg-nomi-paper/85 text-transparent group-hover:text-nomi-ink-40',
  )
  const check = !selectable ? null : onToggleSelect ? (
    <button
      type="button"
      className={cn(checkClassName, 'z-[2] cursor-pointer hover:border-nomi-ink-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nomi-ink')}
      data-asset-select-toggle={displayName}
      aria-pressed={selected}
      aria-label={t('assetLibrary.toggleSelectNamed', { name: displayName })}
      draggable={false}
      onClick={(event) => {
        event.stopPropagation()
        onToggleSelect(asset)
      }}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <IconCheck size={12} stroke={2.4} aria-hidden="true" />
    </button>
  ) : (
    <span className={checkClassName} aria-hidden="true">
      <IconCheck size={12} stroke={2.4} />
    </span>
  )
  const deleteButton = onDelete ? (
    <button
      type="button"
      className={cn(
        !compact && 'absolute right-1.5 top-1.5',
        'z-[2] grid size-6 place-items-center rounded-nomi-sm border border-workbench-danger/20',
        'bg-nomi-paper text-workbench-danger shadow-nomi-sm opacity-0 transition-[opacity,background] duration-nomi-fast ease-nomi-fast',
        'hover:bg-workbench-danger-soft focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-workbench-danger/25',
        'group-hover:opacity-100',
      )}
      aria-label={t('assetLibrary.deleteNamed', { name: displayName })}
      title={t('assetLibrary.deleteProjectAsset')}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation()
        onDelete(asset)
      }}
    >
      <IconTrash size={13} stroke={2} aria-hidden="true" />
    </button>
  ) : null

  const interaction = {
    draggable: canDrag,
    onDragStart: handleDragStart,
    onDoubleClick: onPreview ? handleDoubleClick : undefined,
    'aria-selected': selectable ? selected : undefined,
    ...(onSelect ? {
      role: 'button',
      tabIndex: 0,
      'aria-label': onAddToTimeline ? t('assetLibrary.previewAria', { name: displayName }) : displayName,
      'aria-haspopup': onAddToTimeline ? 'dialog' as const : undefined,
      onClick: handleClick,
      onKeyDown: handleKeyDown,
    } : {}),
  }
  const cursorClass = canDrag ? 'cursor-grab active:cursor-grabbing' : onPreview || selectable ? 'cursor-pointer' : 'cursor-default'
  if (compact) {
    const compactMedia = asset.kind === 'image' ? (
      <NomiImage className="block size-full object-contain" thumbnailSrc={asset.thumbUrl} src={asset.renderUrl} alt={displayName} />
    ) : asset.kind === 'video' ? (
      <div className="relative size-full"><AssetThumb asset={thumb} fit="contain" /></div>
    ) : (
      <AssetThumb asset={thumb} fit="contain" />
    )
    return (
      <MediaLibraryTile
        portrait={gridPortrait}
        active={selected}
        revealAdd={revealAdd}
        media={compactMedia}
        shotNumber={shotNumber}
        topLeft={notice ?? <AssetKindBadge kind={asset.kind} compact iconOnly={!!onAddToTimeline} inline />}
        topRight={!onAddToTimeline ? (check ?? deleteButton) : undefined}
        duration={durationBadge}
        caption={captionLine}
        captionTitle={displayName}
        addToTimeline={onAddToTimeline ? { name: displayName, onAdd: () => onAddToTimeline(asset) } : undefined}
        surface={(content) => (
          <Tooltip>
            <TooltipTrigger asChild>
              <div {...interaction} className={cn('group block w-full min-w-0 text-left', cursorClass)}>
                {content}
              </div>
            </TooltipTrigger>
            <TooltipContent side="top">{`${displayName} · ${warning || dragHint}`}</TooltipContent>
          </Tooltip>
        )}
      />
    )
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          {...interaction}
          className={cn(
            'group relative flex aspect-square items-center justify-center overflow-hidden rounded-nomi-sm border border-nomi-line bg-nomi-ink-05',
            cursorClass,
          )}
        >
          <AssetThumb asset={thumb} />
          {notice ?? <AssetKindBadge kind={asset.kind} />}
          {check}
          {deleteButton}
          <span className="absolute bottom-0 left-0 right-0 truncate bg-gradient-to-t from-[oklch(0_0_0/0.6)] to-transparent px-1.5 pb-1 pt-2.5 text-micro text-nomi-paper">
            {captionLine}
          </span>
        </div>
      </TooltipTrigger>
      <TooltipContent side="top">{`${displayName} · ${warning || dragHint}`}</TooltipContent>
    </Tooltip>
  )
})

/** 剪辑侧栏素材库统一网格：同库每格同宽同高，按多数真实像素长宽定 16:9 / 9:16。 */
export function AssetCompactGrid({
  items,
  allItems = items,
  renderItem,
}: {
  items: readonly AssetRef[]
  allItems?: readonly AssetRef[]
  renderItem: (asset: AssetRef, gridPortrait: boolean) => JSX.Element
}): JSX.Element {
  const portrait = React.useMemo(() => mediaGridIsPortrait(allItems.map(assetPixelRatio)), [allItems])
  return (
    <div
      data-asset-grid-aspect={portrait ? '9:16' : '16:9'}
      className={cn('grid gap-x-2 gap-y-[9px]', mediaGridColumnsClass(portrait))}
    >
      {items.map((asset) => renderItem(asset, portrait))}
    </div>
  )
}

export function AssetLibraryEmptyState({
  sourceEmpty,
  sourceFilter,
  referencePlatform,
  hasQuery,
  filterActive,
  findOpen,
  onResetFilters,
  onToggleFind,
}: {
  sourceEmpty: boolean
  sourceFilter: AssetLibrarySourceFilter
  referencePlatform: ReferencePlatform
  hasQuery: boolean
  filterActive: boolean
  findOpen: boolean
  onResetFilters: () => void
  onToggleFind: () => void
}): JSX.Element {
  const { t } = useTranslation()
  return (
    <DesignEmptyState
      density="inline"
      icon={<IconPhoto {...ICON_TIERS.empty} className="text-nomi-ink-30" />}
      title={sourceEmpty ? (sourceFilter === 'project' ? t('assetLibrary.noProjectAssets') : t('assetLibrary.noAssets')) : t('assetLibrary.noMatches')}
      description={
        sourceEmpty
          ? t('assetLibrary.findReference.emptyDesc', {
              platform: t(`assetLibrary.findReference.platform.${referencePlatform}`),
            })
          : t('assetLibrary.noMatchesDescription')
      }
      action={
        !sourceEmpty && (hasQuery || filterActive) ? (
          // 卡点③：筛空了不能只留一句「没有匹配」——原因看不见，出口也得就手。
          <WorkbenchButton
            data-reset-filters
            className="rounded-full border-nomi-line bg-nomi-paper px-4 font-normal text-nomi-ink hover:bg-nomi-ink-05"
            onClick={onResetFilters}
          >
            {hasQuery
              ? filterActive ? t('assetLibrary.clearSearchAndFilters') : t('assetLibrary.clearSearch')
              : t('assetLibrary.showAllFilters')}
          </WorkbenchButton>
        ) : sourceEmpty && !findOpen ? (
          <WorkbenchButton
            variant="primary"
            data-find-reference-cta
            className="rounded-full px-4"
            onClick={onToggleFind}
          >
            {t('assetLibrary.findReference.entry')}
          </WorkbenchButton>
        ) : undefined
      }
    />
  )
}
