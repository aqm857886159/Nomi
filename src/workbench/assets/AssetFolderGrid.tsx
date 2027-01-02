import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { CatalogNoticeBanner } from '../../ui/onboarding/ModelCatalogNotices'
import { FolderGridCell } from './AssetLibraryPanelParts'
import type { useAssetFolders } from './useAssetFolders'

type AssetFolderGridProps = {
  visible: boolean
  folderApi: ReturnType<typeof useAssetFolders>
  manageable: boolean
  gridCols: number
  folderCounts: ReadonlyMap<string, number>
  onOpen: (id: string) => void
  onDelete: (id: string) => void
  onDropAssets: (folderId: string, event: React.DragEvent<HTMLElement>) => void
}

/**
 * 项目素材库的文件夹区块：读坏提示横幅 + 文件夹网格。
 * 横幅复用设置页的 CatalogNoticeBanner，不新造第二套提示外观。
 */
export function AssetFolderGrid({
  visible,
  folderApi,
  manageable,
  gridCols,
  folderCounts,
  onOpen,
  onDelete,
  onDropAssets,
}: AssetFolderGridProps): JSX.Element | null {
  const { t } = useTranslation()
  if (!visible) return null
  const folders = folderApi.state.folders

  return (
    <>
      {folderApi.readError ? (
        <CatalogNoticeBanner
          className="mb-2.5 mt-0"
          marker="asset-folders-unreadable"
          title={t('assetLibrary.foldersUnreadableTitle')}
          body={t('assetLibrary.foldersUnreadableBody', { path: folderApi.readError.filePath || '' })}
          action={{ label: t('common.reload'), onClick: folderApi.reload }}
        />
      ) : null}
      {folders.length > 0 ? (
        <div
          className="grid gap-2.5 pb-2.5"
          style={{ gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))` }}
          role="list"
          aria-label={t('assetLibrary.foldersAria')}
        >
          {folders.map((folder) => (
            <FolderGridCell
              key={folder.id}
              id={folder.id}
              label={folder.label}
              count={folderCounts.get(folder.id) ?? 0}
              manageable={manageable}
              onOpen={onOpen}
              onDelete={onDelete}
              onDropAssets={onDropAssets}
            />
          ))}
        </div>
      ) : null}
    </>
  )
}
