import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconDots } from '../../../vendor/tablerIcons'
import { cn } from '../../../utils/cn'
import { WorkbenchIconButton, WorkbenchMenu, WORKBENCH_MENU_TRIGGER_OPEN_CLASS } from '../../../design'
import type { BrowserBookmark } from './NomiBrowserDialogModel'

export type BrowserBookmarkOverflowMenuProps = {
  bookmarks: readonly BrowserBookmark[]
  onOpenChange?: (open: boolean) => void
  onOpenBookmark: (url: string) => void
  onRenameBookmark?: (bookmark: BrowserBookmark) => void
  onRemoveBookmark?: (bookmarkId: string) => void
}

export function BrowserBookmarkOverflowMenu({
  bookmarks,
  onOpenChange,
  onOpenBookmark,
  onRenameBookmark,
  onRemoveBookmark,
}: BrowserBookmarkOverflowMenuProps): React.ReactElement | null {
  const { t } = useTranslation()
  if (bookmarks.length === 0) return null
  return (
    <WorkbenchMenu
      align="end"
      ariaLabel={t('browserAssets.moreBookmarks')}
      onOpenChange={onOpenChange}
      className="w-[280px]"
      trigger={
        <WorkbenchIconButton
          icon={<IconDots aria-hidden="true" />}
          label={t('browserAssets.moreBookmarks')}
          size="sm"
          className={cn('shrink-0', WORKBENCH_MENU_TRIGGER_OPEN_CLASS)}
        />
      }
      items={() => bookmarks.map((bookmark) => ({
        kind: 'group' as const,
        id: bookmark.id,
        label: bookmark.title,
        labelClassName: 'truncate',
        items: [
          {
            id: `open-${bookmark.id}`,
            label: t('browserAssets.open'),
            onSelect: () => onOpenBookmark(bookmark.url),
          },
          {
            id: `rename-${bookmark.id}`,
            label: t('browserAssets.rename'),
            disabled: !onRenameBookmark,
            onSelect: () => onRenameBookmark?.(bookmark),
          },
          {
            id: `remove-${bookmark.id}`,
            label: t('browserAssets.delete'),
            danger: true,
            disabled: !onRemoveBookmark,
            onSelect: () => onRemoveBookmark?.(bookmark.id),
          },
        ],
      }))}
    />
  )
}
