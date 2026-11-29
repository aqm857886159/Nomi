// 列表大详情 52px 顶栏右侧的「拿走 / 管理」动作（A1 拍板）：
//   · `NodeDetailTimelineButton`：加到时间轴（图标钮，点击贴尾 + 拖拽载荷，与画布浮条共用 `useToolbarTimelineAction`）；
//   · `NodeDetailMoreMenu`：⋯ 菜单 = 看（全屏查看）→ 拿（下载、生成记录）｜ 管（复制为变体、定稿）。
// 「修这张 / 接着做」不在顶栏：它们是创作动作，留在画面下方一行（见 `ImageStageActionRow` / `NodeVideoFrameToolbar`）。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconCheck, IconCopy, IconDots, IconDownload, IconInfoCircle, IconLock, IconMaximize, IconTimeline } from '@tabler/icons-react'
import {
  WORKBENCH_MENU_TRIGGER_OPEN_CLASS,
  WorkbenchIconButton,
  WorkbenchMenu,
  type WorkbenchMenuIcon,
  type WorkbenchMenuNode,
} from '../../../design'
import { cn } from '../../../utils/cn'
import { anchorFreezeToolbarProps } from '../fixation/freezeAnchor'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useToolbarTimelineAction } from './toolbarTimelineAction'
import { useResultDownload } from './useResultDownload'

const menuIcon = (component: unknown): WorkbenchMenuIcon => component as WorkbenchMenuIcon

export function NodeDetailTimelineButton({ node, readOnly = false }: { node: GenerationCanvasNode; readOnly?: boolean }): JSX.Element | null {
  const action = useToolbarTimelineAction(node.id, readOnly)
  if (!action) return null
  return (
    <WorkbenchIconButton
      icon={<IconTimeline />}
      label={action.label}
      size="sm"
      data-toolbar-action="add-to-timeline"
      draggable
      onClick={action.onClick}
      onDragStart={action.onDragStart}
    />
  )
}

export function NodeDetailMoreMenu({
  node,
  readOnly = false,
  onPreview,
  onOpenProvenance,
  onFeedback,
}: {
  node: GenerationCanvasNode
  readOnly?: boolean
  onPreview: () => void
  onOpenProvenance: () => void
  onFeedback: (message: string) => void
}): JSX.Element | null {
  const { t } = useTranslation()
  const duplicateAsVariant = useGenerationCanvasStore((state) => state.duplicateNodeForRegeneration)
  const { canDownload, downloading, download } = useResultDownload(node, onFeedback)
  const freeze = anchorFreezeToolbarProps(node)
  const resultType = node.result?.type
  const canPreview = Boolean(node.result?.url) && (resultType === 'image' || resultType === 'video')
  const canFreeze = (freeze.isAnchor || freeze.canFreezeShot) && Boolean(freeze.onToggleFreeze)
  const hasResult = Boolean(node.result?.url || node.result?.text)

  const lookItems: WorkbenchMenuNode[] = canPreview
    ? [{
        id: 'detail-fullscreen',
        label: t('generationList.detail.menu.fullscreen'),
        trailing: t('generationList.detail.menu.fullscreenHint'),
        icon: menuIcon(IconMaximize),
        onSelect: onPreview,
      }]
    : []
  const takeItems: WorkbenchMenuNode[] = [
    ...(canDownload
      ? [{
          id: 'detail-download',
          label: t(resultType === 'video' ? 'generationList.detail.menu.downloadVideo' : resultType === 'image' ? 'generationList.detail.menu.download' : 'generationCommon.imageToolbar.download'),
          icon: menuIcon(IconDownload),
          disabled: downloading,
          onSelect: () => download(),
        }]
      : []),
    ...(hasResult
      ? [{
          id: 'detail-provenance',
          label: t('generationList.detail.menu.provenance'),
          trailing: t('generationList.detail.menu.provenanceHint'),
          icon: menuIcon(IconInfoCircle),
          onSelect: onOpenProvenance,
        }]
      : []),
  ]
  const manageItems: WorkbenchMenuNode[] = readOnly
    ? []
    : [
        {
          id: 'detail-duplicate',
          label: t('generationCommon.node.duplicateVariant'),
          icon: menuIcon(IconCopy),
          onSelect: () => { duplicateAsVariant(node.id) },
        },
        ...(canFreeze
          ? [{
              id: 'detail-freeze',
              label: t(freeze.isAnchor
                ? (freeze.frozen ? 'generationCommon.imageToolbar.frozen' : 'generationCommon.imageToolbar.freeze')
                : (freeze.frozen ? 'generationCommon.imageToolbar.shotFinalized' : 'generationCommon.imageToolbar.shotFinalize')),
              ...(freeze.frozen ? {} : { trailing: t('generationList.detail.menu.lockHint') }),
              icon: menuIcon(freeze.frozen ? IconCheck : IconLock),
              dataAttributes: { 'data-toolbar-action': 'toggle-frozen' },
              onSelect: () => { freeze.onToggleFreeze?.() },
            }]
          : []),
      ]

  const sections = [lookItems, takeItems, manageItems].filter((items) => items.length > 0)
  const items: WorkbenchMenuNode[] = sections.flatMap((section, index) =>
    index === 0 ? section : [{ kind: 'separator' as const, id: `detail-sep-${index}` }, ...section])
  if (items.length === 0) return null

  return (
    <WorkbenchMenu
      trigger={(
        <WorkbenchIconButton
          icon={<IconDots />}
          label={t('generationList.moreActions')}
          size="sm"
          data-board="detail.more"
          className={cn(WORKBENCH_MENU_TRIGGER_OPEN_CLASS)}
        />
      )}
      align="end"
      gap={4}
      className="min-w-56"
      items={items}
      ariaLabel={t('generationList.moreActions')}
    />
  )
}
