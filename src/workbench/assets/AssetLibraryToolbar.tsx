import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconChevronLeft, IconFilter, IconFolderPlus, IconLink, IconPlus, IconTrash } from '@tabler/icons-react'
import { cn } from '../../utils/cn'
import { acceptAttrForSurface } from '../../../electron/shared/contracts/mediaImportPolicy'
import { DesignSearchInput, WorkbenchMenu } from '../../design'
import { useEditingImport } from './assetEditingImport'
import { MAX_DROP_ENTRIES } from './assetFileDropIntake'
import { AssetFilterMenu, NewFolderInput } from './AssetLibraryPanelParts'
import type { FilterValue } from './assetLibraryPanelFilters'
import type { AssetKind } from './assetTypes'
import type { AssetLibrarySourceFilter } from './assetLibraryUsage'
import type { AssetProvenance } from './assetProvenance'

type SourceOption = {
  value: AssetLibrarySourceFilter
  labelKey: string
}

export type AssetLibraryToolbarProps = {
  compact: boolean
  uploadInputRef: React.RefObject<HTMLInputElement | null>
  /** 贴分享链接导入（TikHub 解析无水印直链 → 落项目视频素材）。 */
  /** 开合「找参考」面板。语义 = 拿外部素材进来（贴链接 = 已知道要哪条；搜关键词 = 还不知道）。 */
  onPasteLink: () => void
  /** 面板是否展开（按钮据此点亮）。 */
  findOpen?: boolean
  sourceOptions: readonly SourceOption[]
  sourceFilter: AssetLibrarySourceFilter
  onSourceFilterChange: (value: AssetLibrarySourceFilter) => void
  onResetSelection: () => void
  onResetKinds: () => void
  onCloseFilter: () => void
  onResetFolder: () => void
  onCloseNewFolder: () => void
  searchRef: React.RefObject<HTMLInputElement | null>
  query: string
  onQueryChange: (value: string) => void
  projectSelectionEnabled: boolean
  selectedProjectAssetCount: number
  onDeleteSelected: () => void
  newFolderOpen: boolean
  foldersReadOnly?: boolean
  onOpenNewFolder: () => void
  onCreateFolder: (label: string) => void
  filterButtonRef: React.MutableRefObject<HTMLButtonElement | null>
  filterMenuRef: React.MutableRefObject<HTMLDivElement | null>
  visibleKinds: ReadonlySet<AssetKind>
  filterCounts: ReadonlyMap<FilterValue, number>
  visibleProvenances: ReadonlySet<AssetProvenance>
  provenanceCounts: ReadonlyMap<AssetProvenance, number>
  filterOpen: boolean
  filterActive: boolean
  activeFilterLabel: string
  onToggleFilter: () => void
  onToggleKind: (kind: AssetKind) => void
  onShowAllKinds: () => void
  onToggleProvenance: (provenance: AssetProvenance) => void
  folderViewActive: boolean
  activeFolder: { label: string } | null
  folderManagementEnabled: boolean
  scopedAssetCount: number
  onBackToAllAssets: () => void
  onDropToFolder: (folderId: string | null, event: React.DragEvent<HTMLElement>) => void
}

function LibraryUpload({ compact, uploadInputRef }: Pick<AssetLibraryToolbarProps, 'compact' | 'uploadInputRef'>): JSX.Element {
  const { t } = useTranslation()
  const editing = useEditingImport()
  const filesRef = React.useRef<HTMLInputElement>(null)
  const folderRef = React.useRef<HTMLInputElement>(null)
  const trigger = (
    <button
      type="button"
      className={cn(
        'inline-flex items-center justify-center gap-1.5 rounded-full cursor-pointer',
        'bg-nomi-ink text-nomi-paper text-caption font-semibold border-0',
        'transition-[background] duration-nomi-fast ease-nomi-fast hover:bg-nomi-ink-80',
        compact ? 'h-[30px] px-2.5 shrink-0' : 'h-7 px-3',
        editing && 'data-[state=open]:bg-nomi-ink-80 disabled:cursor-not-allowed disabled:opacity-50',
      )}
      aria-label={t('assetLibrary.uploadAssets')}
      disabled={editing?.busy}
      onClick={editing ? undefined : () => uploadInputRef.current?.click()}
    >
      <IconPlus size={compact ? 12 : 13} stroke={2} />
      {t('assetLibrary.upload')}
    </button>
  )

  if (!editing) return trigger

  const choose = ({ currentTarget }: React.ChangeEvent<HTMLInputElement>) => {
    // 清空前同步取出原 File，保住原生文件身份和目录相对路径，同一批也能再次选择。
    // 超量时只需多取一项，交给同一个收件入口整批拒绝并提示，避免先复制海量句柄。
    const picked = currentTarget.files
    const length = Math.min(picked?.length ?? 0, MAX_DROP_ENTRIES + 1)
    const files = Array.from({ length }, (_, index) => picked![index]!)
    currentTarget.value = ''
    if (files.length && !editing.busy) editing.pick(files)
  }
  return (
    <>
      <WorkbenchMenu
        trigger={trigger}
        align="end"
        disabled={editing.busy}
        ariaLabel={t('assetLibrary.uploadAssets')}
        items={[
          { id: 'files', label: t('assetLibrary.chooseFiles'), onSelect: () => filesRef.current?.click() },
          { id: 'folder', label: t('assetLibrary.chooseFolder'), onSelect: () => folderRef.current?.click() },
        ]}
      />
      <input ref={filesRef} hidden type="file" multiple accept={acceptAttrForSurface('asset-library')} onChange={choose} />
      <input ref={folderRef} hidden type="file" multiple webkitdirectory="" onChange={choose} />
    </>
  )
}

/**
 * 素材库工具行。它只负责筛选/搜索/文件夹入口的布局，状态仍由面板持有。
 * 抽出后保持每个消费场景共用同一套控制，不引入第二套资源行为。
 */
export function AssetLibraryToolbar({
  compact,
  uploadInputRef,
  onPasteLink,
  findOpen = false,
  sourceOptions,
  sourceFilter,
  onSourceFilterChange,
  onResetSelection,
  onResetKinds,
  onCloseFilter,
  onResetFolder,
  onCloseNewFolder,
  searchRef,
  query,
  onQueryChange,
  projectSelectionEnabled,
  selectedProjectAssetCount,
  onDeleteSelected,
  newFolderOpen,
  foldersReadOnly = false,
  onOpenNewFolder,
  onCreateFolder,
  filterButtonRef,
  filterMenuRef,
  visibleKinds,
  filterCounts,
  visibleProvenances,
  provenanceCounts,
  filterOpen,
  filterActive,
  activeFilterLabel,
  onToggleFilter,
  onToggleKind,
  onShowAllKinds,
  onToggleProvenance,
  folderViewActive,
  activeFolder,
  folderManagementEnabled,
  scopedAssetCount,
  onBackToAllAssets,
  onDropToFolder,
}: AssetLibraryToolbarProps): JSX.Element {
  const { t } = useTranslation()
  const charactersActive = sourceFilter === 'characters'
  const pasteLinkButton = (
    <button
      type="button"
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full border border-nomi-line bg-nomi-paper',
        'cursor-pointer text-nomi-ink-60 transition-[background,color,border-color] duration-nomi-fast ease-nomi-fast',
        'hover:border-nomi-ink-20 hover:bg-nomi-ink-05 hover:text-nomi-ink',
        compact ? 'h-[30px] w-[30px]' : 'h-7 w-7',
        findOpen && 'border-transparent bg-nomi-accent-soft text-nomi-accent',
      )}
      aria-label={t('assetLibrary.findReference.entry')}
      title={t('assetLibrary.findReference.entry')}
      aria-expanded={findOpen}
      data-find-open={findOpen}
      onClick={onPasteLink}
    >
      <IconLink size={compact ? 14 : 15} stroke={1.8} aria-hidden="true" />
    </button>
  )

  const deleteSelectedButton = projectSelectionEnabled ? (
    <button
      type="button"
      className={cn(
        'inline-flex h-8 min-w-10 shrink-0 items-center justify-center gap-1.5 rounded-nomi-sm border text-caption font-semibold tabular-nums',
        'transition-[background,color,border-color] duration-nomi-fast ease-nomi-fast',
        selectedProjectAssetCount > 0
          ? 'cursor-pointer border-workbench-danger/20 bg-workbench-danger-soft px-2 text-workbench-danger hover:bg-workbench-danger-soft/80'
          : 'cursor-default border-nomi-line bg-nomi-ink-05 px-2 text-nomi-ink-30',
      )}
      disabled={selectedProjectAssetCount === 0}
      aria-disabled={selectedProjectAssetCount === 0}
      aria-label={selectedProjectAssetCount > 0 ? t('assetLibrary.deleteSelection', { count: selectedProjectAssetCount }) : t('assetLibrary.deleteProjectAsset')}
      title={selectedProjectAssetCount > 0 ? t('assetLibrary.deleteSelection', { count: selectedProjectAssetCount }) : t('assetLibrary.selectProjectAssetFirst')}
      onMouseDown={(event) => event.stopPropagation()}
      onClick={onDeleteSelected}
    >
      <IconTrash size={15} stroke={2} aria-hidden="true" />
      <span>{selectedProjectAssetCount}</span>
    </button>
  ) : null

  const sourceTabs = (
    <div
      className={cn(
        'inline-flex bg-nomi-ink-05 rounded-full p-0.5',
        compact ? 'min-w-0 flex-1 overflow-hidden' : 'shrink-0',
      )}
      role="tablist"
      aria-label={t('assetLibrary.sourceFilter')}
    >
      {sourceOptions.map((option) => {
        const active = sourceFilter === option.value
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={active}
            // 窄栏里放不下就在自己的格子里省略、悬停看全名——此前字不裁不换行，直接画到隔壁标签和链接钮上。
            title={t(option.labelKey)}
            className={cn(
              'rounded-full text-caption cursor-pointer border-0 bg-transparent whitespace-nowrap',
              'transition-[background,color] duration-nomi-fast ease-nomi-fast',
              compact ? 'min-w-0 flex-1 overflow-hidden text-ellipsis px-1.5 py-1' : 'px-2.5 py-1',
              active
                ? 'bg-nomi-paper text-nomi-ink font-semibold shadow-nomi-sm'
                : 'text-nomi-ink-60 hover:text-nomi-ink',
            )}
            onClick={() => {
              onSourceFilterChange(option.value)
              onResetSelection()
              onResetKinds()
              onCloseFilter()
              onResetFolder()
              onCloseNewFolder()
            }}
          >
            {t(option.labelKey)}
          </button>
        )
      })}
    </div>
  )

  const categoryFilterButton = (
    <div className="relative shrink-0">
      <button
        ref={filterButtonRef}
        type="button"
        className={cn(
          'inline-flex items-center justify-center gap-1.5 rounded-nomi-sm border border-nomi-line bg-nomi-paper',
          'cursor-pointer text-caption text-nomi-ink-60 transition-[background,color,border-color] duration-nomi-fast ease-nomi-fast',
          'hover:border-nomi-ink-20 hover:bg-nomi-ink-05 hover:text-nomi-ink',
          compact ? 'h-8 px-2.5' : 'h-8 px-3',
          (filterOpen || filterActive) && 'border-nomi-ink-20 bg-nomi-ink-05 text-nomi-ink',
        )}
        aria-label={t('assetLibrary.categoryFilter')}
        aria-haspopup="dialog"
        aria-expanded={filterOpen}
        aria-pressed={filterActive}
        title={t('assetLibrary.categoryTitle', { label: activeFilterLabel })}
        onClick={onToggleFilter}
      >
        <IconFilter size={15} stroke={1.8} aria-hidden="true" />
        {/*
          窄栏平时只放图标（密度优先），但**一旦真的在筛**就必须把筛的是什么写出来：
          2026-09-08 真机走查——从「找参考」回来落在「只看参考」上，左侧栏是 compact，
          屏幕上只剩 1 条素材而没有任何一个字说明原因，看起来就像素材丢了（卡点④）。
        */}
        {!compact || filterActive ? <span className="truncate">{activeFilterLabel}</span> : null}
      </button>
      {filterOpen ? (
        <AssetFilterMenu
          selectedKinds={visibleKinds}
          counts={filterCounts}
          selectedProvenances={visibleProvenances}
          provenanceCounts={provenanceCounts}
          setNodeRef={(node) => {
            filterMenuRef.current = node
          }}
          onToggleKind={onToggleKind}
          onShowAll={onShowAllKinds}
          onToggleProvenance={onToggleProvenance}
        />
      ) : null}
    </div>
  )

  return (
    <div className={cn('grid gap-2', compact ? 'px-3 py-3' : 'px-3 py-2.5')}>
      <div className={cn('flex min-w-0 items-center gap-2')}>
        {sourceTabs}
        {!charactersActive ? <>{pasteLinkButton}<LibraryUpload compact={compact} uploadInputRef={uploadInputRef} /></> : null}
      </div>
      <div className="flex min-w-0 items-center gap-2">
        <DesignSearchInput ref={searchRef} className="min-w-0 flex-1 focus-within:border-nomi-ink-40"
          placeholder={t(charactersActive ? 'assetLibrary.characters.search' : 'assetLibrary.search')}
          ariaLabel={t(charactersActive ? 'assetLibrary.characters.search' : 'assetLibrary.searchAria')}
          value={query} onChange={onQueryChange} />
        {deleteSelectedButton}
        {!charactersActive ? categoryFilterButton : null}
        {projectSelectionEnabled ? (
          newFolderOpen && !foldersReadOnly ? (
            <NewFolderInput onCreate={onCreateFolder} onCancel={onCloseNewFolder} />
          ) : (
            <span
              title={foldersReadOnly ? t('assetLibrary.foldersUnreadableTitle') : t('assetLibrary.newFolder')}
              style={{ display: 'contents' }}
            >
              <button
                type="button"
                className={cn(
                  'inline-flex h-8 shrink-0 items-center justify-center rounded-nomi-sm border border-nomi-line bg-nomi-paper px-2.5',
                  'text-nomi-ink-60 transition-[background,color,border-color] duration-nomi-fast ease-nomi-fast',
                  foldersReadOnly
                    ? 'cursor-not-allowed opacity-50'
                    : 'cursor-pointer hover:border-nomi-ink-20 hover:bg-nomi-ink-05 hover:text-nomi-ink',
                )}
                disabled={foldersReadOnly}
                aria-disabled={foldersReadOnly}
                aria-label={t('assetLibrary.newFolder')}
                onClick={onOpenNewFolder}
              >
                <IconFolderPlus size={15} stroke={1.8} aria-hidden="true" />
              </button>
            </span>
          )
        ) : null}
      </div>
      {folderViewActive && activeFolder ? (
        <div className="flex min-w-0 items-center gap-1.5">
          <button
            type="button"
            className={cn(
              'inline-flex shrink-0 items-center gap-0.5 rounded-nomi-sm border-0 bg-transparent px-1.5 py-1',
              'cursor-pointer text-caption text-nomi-accent transition-colors duration-nomi-fast ease-nomi-fast hover:bg-nomi-ink-05',
            )}
            aria-label={t('assetLibrary.backToAllAssets')}
            title={t(folderManagementEnabled ? 'assetLibrary.backDropToRemove' : 'assetLibrary.backToAllAssets')}
            onClick={onBackToAllAssets}
            onDragOver={folderManagementEnabled ? (event) => {
              event.preventDefault()
              event.dataTransfer.dropEffect = 'copy'
            } : undefined}
            onDrop={folderManagementEnabled ? (event) => onDropToFolder(null, event) : undefined}
          >
            <IconChevronLeft size={14} stroke={2} aria-hidden="true" />
            {t('common.back')}
          </button>
          <span className="min-w-0 truncate text-caption text-nomi-ink-40">／ {activeFolder.label} · {scopedAssetCount}</span>
        </div>
      ) : null}
    </div>
  )
}
