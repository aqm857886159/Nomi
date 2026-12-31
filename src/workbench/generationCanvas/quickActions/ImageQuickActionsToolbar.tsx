import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import {
  IconAdjustmentsHorizontal,
  IconBrush,
  IconCamera,
  IconCheck,
  IconCopy,
  IconCrop,
  IconDots,
  IconDownload,
  IconFlipHorizontal,
  IconFlipVertical,
  IconInfoCircle,
  IconLayoutGrid,
  IconLock,
  IconMarquee2,
  IconMaximize,
  IconRotate2,
  IconRotateClockwise2,
  IconScissors,
  IconVideo,
} from '@tabler/icons-react'
import type { WorkbenchMenuIcon, WorkbenchMenuNode } from '../../../design/menu'
import { NomiLoadingMark } from '../../../design'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import {
  FloatingToolbarShell,
  TOOLBAR_ICON as I,
  ToolbarButton,
} from '../nodes/NodeFloatingToolbar'
import { ToolbarActionMenu, ToolbarActionPanel } from '../nodes/ToolbarActionMenu'
import { GridSplitPanel, type GridSplitSpec } from '../nodes/GridSplitPicker'
import type { ImageTransformOp } from '../nodes/useNodeImageEditing'
import { CropGridDecisionControls } from '../nodes/render/ImageCropGridActionBar'
import type { CropGridResult, CropGridSize } from '../nodes/render/ImageCropGridOverlay'
import { useNodeStageHost } from '../nodes/nodeStageHostContext'
import { useResultDownload } from '../nodes/useResultDownload'
import { openWhiteboard } from '../nodes/whiteboard/whiteboardSession'
import { readLayerSplitMark } from '../nodes/whiteboard/whiteboardState'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { readQuickActionMeta } from './deriveFromNode'
import { ImageStageActionRow } from './ImageStageActionRow'
import { quickActionsInGroup, type QuickActionDefinition, type QuickActionId } from './quickActionCatalog'
import type { QuickActionGuide } from './capabilityGuide'

/**
 * 图片节点浮条 · 快捷动作版（2026-12-02 Batch U-2 收口，拍板图 UxU2CanvasToolbar）。
 *
 * 画布态严格收敛到 ≤5 颗主控（+ 外壳自动追加的上时间轴钮 = ≤6 颗直出按钮），全部共享同一几何档（h-7 / 16px / rounded-nomi-sm），
 * 且所有下拉菜单统一走单一 `WorkbenchMenu`（`aria-haspopup="menu"`，无分体按钮、无 dialog 触发混用）：
 *
 *   [生成视频]  [抠图]  [改图 ▾]  [多机位与宫格 ▾]  [⋯ 更多]  [时间轴]
 *
 *   · **改图 ▾**：生成新图（改一块 / 图层分离 / 高清 / 扩图）— 分隔线 — 本机处理（画板 / 裁剪 / 旋转翻转）
 *   · **多机位与宫格 ▾**：多机位与推演（多机位九宫格 / 下一刻 / 前一刻 / 三视图 / 剧情四宫格）— 分隔线 — 切宫格 / 切成 N 张*
 *   · **更多 ⋯**：全屏查看 / 下载原图 — 分隔线 — 生成记录 / 定稿锁定*
 */

export type ImageQuickActionsToolbarProps = {
  reportFeedback: (message: string) => void
  node: GenerationCanvasNode
  editGrid: CropGridSize | null
  editDraft?: CropGridResult | null
  imageOpBusy: boolean
  onGridSplit: (spec: GridSplitSpec) => void
  onCrop: () => void
  onCancelEdit?: () => void
  onConfirmEdit?: (draft: CropGridResult) => void
  onTransform: (op: ImageTransformOp) => void
  onRemoveBackground?: () => void
  removeBackgroundBusy?: boolean
  onPreview: () => void
  onOpenProvenance: () => void
  canFreezeShot?: boolean
  frozen?: boolean
  onToggleFreeze?: () => void
  /** 点不了的快捷动作与原因（效果库缺条目 …）：灰掉、第二行写原因。 */
  quickActionBlocked?: Partial<Record<QuickActionId, string>>
  /**
   * 这一项要的能力此刻没有（目录里没有能做这件事的模型），但有**一步可走的路**：项不灰，第二行说缺什么，
   * 点它走 onSelect（去添加 / 换一个同能力的模型），不派生（2026-10-06 用户：高清没有模型时不能是死路）。
   */
  quickActionGuides?: Partial<Record<QuickActionId, QuickActionGuide>>
  onCreateVideo?: () => void
  onQuickAction: (id: QuickActionId) => void
  /** 「改图 ▾」第一项「改一块」：在这张图上框一块、写一句，原位多一版。 */
  regionEdit: RegionEditEntry
}

/** `description` = 菜单第二行（这次换哪个模型、为什么点不了）。 */
export type RegionEditEntry = Readonly<{ description?: string; disabled?: boolean; onSelect: () => void }>

function quickActionItems(
  actions: readonly QuickActionDefinition[],
  t: TFunction,
  blocked: ImageQuickActionsToolbarProps['quickActionBlocked'],
  onPick: (id: QuickActionId) => void,
  guides?: ImageQuickActionsToolbarProps['quickActionGuides'],
): WorkbenchMenuNode[] {
  return actions.map((action) => {
    const dataAttributes = action.id === 'layer-split' ? { 'data-board': 'layers.entry' } : undefined
    const guide = guides?.[action.id]
    if (guide) {
      return {
        id: `quick-${action.id}`,
        label: t(action.labelKey),
        icon: action.icon as unknown as WorkbenchMenuIcon,
        description: guide.description,
        ...(dataAttributes ? { dataAttributes } : {}),
        onSelect: guide.onSelect,
      }
    }
    const reason = blocked?.[action.id]
    return {
      id: `quick-${action.id}`,
      label: t(action.labelKey),
      icon: action.icon as unknown as WorkbenchMenuIcon,
      disabled: Boolean(reason),
      ...(reason ? { description: reason, disabledReason: reason } : {}),
      ...(dataAttributes ? { dataAttributes } : {}),
      onSelect: () => onPick(action.id),
    }
  })
}

const menuIcon = (component: unknown): WorkbenchMenuIcon => component as WorkbenchMenuIcon

export default function ImageQuickActionsToolbar(props: ImageQuickActionsToolbarProps): JSX.Element {
  const {
    reportFeedback, node, editGrid, editDraft = null, imageOpBusy, onGridSplit, onCrop, onCancelEdit, onConfirmEdit, onTransform, onRemoveBackground,
    removeBackgroundBusy = false, onPreview, onOpenProvenance, canFreezeShot = false, frozen = false, onToggleFreeze,
    quickActionBlocked, quickActionGuides, onQuickAction, regionEdit,
  } = props
  const { t } = useTranslation()
  const host = useNodeStageHost()
  const duplicateAsVariant = useGenerationCanvasStore((state) => state.duplicateNodeForRegeneration)
  const { downloading, download } = useResultDownload(node, reportFeedback)
  const imageUrl = node.result?.type === 'image' ? node.result.url || '' : ''
  const busy = editGrid !== null || imageOpBusy || removeBackgroundBusy
  const derivedGrid = readQuickActionMeta(node)?.grid
  const [gridPickerOpen, setGridPickerOpen] = React.useState(false)
  const multiGridAnchorRef = React.useRef<HTMLSpanElement>(null)

  const featured = quickActionsInGroup('featured')[0]
  const more = quickActionsInGroup('more')
  const refines = quickActionsInGroup('refine')

  const deriveActions = React.useMemo(
    () => (featured ? [featured, ...more] : [...more]),
    [featured, more],
  )
  const deriveActionItems = quickActionItems(deriveActions, t, quickActionBlocked, onQuickAction, quickActionGuides)
  // 记住展开时的宽度，收起后用同一个阈值恢复，避免两个布局来回切换。
  const [expandedWidth, setExpandedWidth] = React.useState(0)
  const compact = expandedWidth > 0
  const measureActions = (available: number, required: number): void => {
    if (!compact && required > Math.ceil(available)) setExpandedWidth(required)
    else if (compact && available >= expandedWidth) setExpandedWidth(0)
  }
  const removeLabel = t(removeBackgroundBusy ? 'generationCommon.imageToolbar.removingBackground' : 'generationCommon.imageToolbar.removeBackground')
  const derivedGridItems: WorkbenchMenuNode[] = derivedGrid
    ? [{
        id: 'split-derived-grid',
        label: t('generationCommon.quickActions.splitInto', { count: derivedGrid.rows * derivedGrid.cols }),
        icon: menuIcon(IconLayoutGrid),
        disabled: busy || !imageUrl,
        onSelect: () => onGridSplit(derivedGrid),
      }]
    : []

  const transformItems: WorkbenchMenuNode[] = ([
    { op: 'rotate-left' as const, icon: IconRotate2, key: 'generationCommon.imageToolbar.rotateLeft' as const },
    { op: 'rotate-right' as const, icon: IconRotateClockwise2, key: 'generationCommon.imageToolbar.rotateRight' as const },
    { op: 'flip-h' as const, icon: IconFlipHorizontal, key: 'generationCommon.imageToolbar.flipHorizontal' as const },
    { op: 'flip-v' as const, icon: IconFlipVertical, key: 'generationCommon.imageToolbar.flipVertical' as const },
  ]).map(({ op, icon, key }) => ({ id: `transform-${op}`, label: t(key), icon: menuIcon(icon), onSelect: () => onTransform(op) }))

  const makeRefineItems = (
    openGridPicker: (() => void) | undefined,
    includeWhiteboard = false,
  ): WorkbenchMenuNode[] => [
    { kind: 'group', id: 'refine-generate', label: t('generationCommon.quickActions.groups.generate'), items: [
      {
        id: 'region-edit',
        label: t('generationCommon.regionEdit.title'),
        icon: menuIcon(IconMarquee2),
        disabled: busy || !imageUrl || regionEdit.disabled,
        dataAttributes: { 'data-toolbar-action': 'region-edit' },
        ...(regionEdit.description ? { description: regionEdit.description } : {}),
        ...(regionEdit.disabled && regionEdit.description ? { disabledReason: regionEdit.description } : {}),
        onSelect: regionEdit.onSelect,
      },
      ...quickActionItems(refines, t, quickActionBlocked, onQuickAction, quickActionGuides),
    ] },
    { kind: 'separator', id: 'refine-sep' },
    {
      kind: 'group',
      id: 'refine-local',
      label: t('generationCommon.quickActions.groups.local'),
      items: [
        ...(includeWhiteboard
          ? [{
              id: 'whiteboard-open',
              label: t('generationCommon.imageToolbar.whiteboard'),
              icon: menuIcon(IconBrush),
              disabled: busy || !imageUrl,
              dataAttributes: {
                'data-toolbar-action': 'whiteboard-open',
                ...(readLayerSplitMark(node.result) ? { 'data-board': 'layers.entry-whiteboard-hint' } : {}),
              },
              onSelect: () => { void openWhiteboard(node.id) },
            }]
          : []),
        { id: 'crop', label: t('generationCommon.imageToolbar.crop'), icon: menuIcon(IconCrop), onSelect: onCrop },
        ...(openGridPicker ? [{ id: 'split-grid', label: t('generationList.detail.splitGrid'), icon: menuIcon(IconLayoutGrid), onSelect: openGridPicker }, ...derivedGridItems] : []),
        ...transformItems,
      ],
    },
  ]

  if (host === 'list-detail') {
    return (
      <ImageStageActionRow
        node={node}
        busy={busy}
        imageUrl={imageUrl}
        featured={featured}
        deriveItems={deriveActionItems}
        makeRefineItems={makeRefineItems}
        removeBackgroundBusy={removeBackgroundBusy}
        onRemoveBackground={onRemoveBackground}
        onCreateVideo={props.onCreateVideo}
        onGridSplit={onGridSplit}
      />
    )
  }

  if (editGrid !== null) {
    return (
      <FloatingToolbarShell
        ariaLabel={t('generationCommon.imageToolbar.aria')}
        nodeId={null}
        dataBoard="u2.image-toolbar.shell"
        avoidBottomDocks
      >
        <div data-crop-grid-action-bar="canvas" className="inline-flex items-center">
          <CropGridDecisionControls
            editGrid={editGrid}
            draft={editDraft}
            busy={imageOpBusy}
            onCancel={() => onCancelEdit?.()}
            onConfirm={(confirmed) => onConfirmEdit?.(confirmed)}
          />
        </div>
      </FloatingToolbarShell>
    )
  }

  const refineItems = makeRefineItems(undefined, true)

  const multiGridItems: WorkbenchMenuNode[] = [
    {
      kind: 'group',
      id: 'derive-angles',
      label: t('generationCommon.quickActions.groups.derive'),
      items: deriveActionItems,
    },
    { kind: 'separator', id: 'derive-grid-sep' },
    {
      id: 'split-grid',
      label: t('generationList.detail.splitGrid'),
      icon: menuIcon(IconLayoutGrid),
      disabled: busy || !imageUrl,
      dataAttributes: { 'data-toolbar-grid-entry': 'true' },
      onSelect: () => setGridPickerOpen(true),
    },
    ...derivedGridItems,
  ]

  const moreMenuItems: WorkbenchMenuNode[] = [
    {
      id: 'fullscreen',
      label: t('generationCommon.imageToolbar.fullscreen'),
      icon: menuIcon(IconMaximize),
      disabled: !imageUrl,
      onSelect: onPreview,
    },
    {
      id: 'download',
      label: t('generationCommon.imageToolbar.download'),
      icon: menuIcon(IconDownload),
      disabled: downloading,
      onSelect: download,
    },
    {
      id: 'duplicate-variant',
      label: t('generationCommon.node.duplicateVariant'),
      icon: menuIcon(IconCopy),
      onSelect: () => { duplicateAsVariant(node.id) },
    },
    ...(compact && onRemoveBackground ? [{
      id: 'remove-background',
      label: removeLabel,
      icon: menuIcon(IconScissors),
      disabled: busy,
      onSelect: onRemoveBackground,
    }] : []),
    { kind: 'separator', id: 'more-info-sep' },
    {
      id: 'provenance',
      label: t('generationCommon.provenance.view'),
      icon: menuIcon(IconInfoCircle),
      onSelect: onOpenProvenance,
    },
    ...(canFreezeShot && onToggleFreeze
      ? [{
          id: 'toggle-frozen',
          label: frozen ? t('generationCommon.imageToolbar.shotFinalized') : t('generationCommon.imageToolbar.shotFinalize'),
          icon: menuIcon(frozen ? IconCheck : IconLock),
          dataAttributes: { 'data-toolbar-action': 'toggle-frozen' },
          onSelect: onToggleFreeze,
        }]
      : []),
  ]

  return (
    <>
      <FloatingToolbarShell
        ariaLabel={t('generationCommon.imageToolbar.aria')}
        nodeId={node.id}
        onWidthMeasured={onRemoveBackground ? measureActions : undefined}
        dataBoard="u2.image-toolbar.shell"
      >
        {imageUrl && node.kind === 'image' ? (
          <ToolbarButton
            icon={<IconVideo size={I.size} stroke={I.stroke} />}
            label={t('creationAi.selection.video')}
            disabled={busy || node.status === 'queued' || node.status === 'running' || !props.onCreateVideo}
            onClick={() => props.onCreateVideo?.()}
          />
        ) : null}
        {onRemoveBackground && !compact ? (
          <ToolbarButton
            icon={removeBackgroundBusy ? <NomiLoadingMark size={I.size} /> : <IconScissors size={I.size} stroke={I.stroke} />}
            label={removeLabel}
            title={t('generationCommon.imageToolbar.removeBackgroundHint')}
            disabled={busy}
            ariaBusy={removeBackgroundBusy}
            onClick={onRemoveBackground}
          />
        ) : null}
        <ToolbarActionMenu
          id="refine"
          refineNodeId={node.id}
          dataBoard="u2.image-toolbar.menus"
          icon={<IconAdjustmentsHorizontal size={I.size} stroke={I.stroke} />}
          label={t('generationCommon.quickActions.refine')}
          menuLabel={t('generationCommon.quickActions.refineMenu')}
          items={refineItems}
          disabled={busy}
        />
        <span ref={multiGridAnchorRef} className="inline-flex">
          <ToolbarActionMenu
            id="more-effects"
            icon={<IconCamera size={I.size} stroke={I.stroke} />}
            label={t('generationCommon.quickActions.multiAngleAndGrid')}
            menuLabel={t('generationCommon.quickActions.multiAngleAndGrid')}
            items={multiGridItems}
            disabled={!imageUrl}
          />
        </span>
        <ToolbarActionMenu
          id="more-actions"
          icon={<IconDots size={I.size} stroke={I.stroke} />}
          label={t('generationCommon.imageToolbar.more')}
          menuLabel={t('generationCommon.imageToolbar.moreMenu')}
          hideChevron
          items={moreMenuItems}
        />
      </FloatingToolbarShell>
      {gridPickerOpen ? (
        <ToolbarActionPanel
          anchorRef={multiGridAnchorRef}
          anchorRect={() => {
            const zone = multiGridAnchorRef.current
            if (!zone) return new DOMRect()
            const own = zone.getBoundingClientRect()
            const row = zone.closest('[data-node-floating-toolbar]')?.getBoundingClientRect()
            if (!row) return own
            return new DOMRect(own.left, Math.min(own.top, row.top), own.width, Math.max(own.bottom, row.bottom) - Math.min(own.top, row.top))
          }}
          side="top"
          gap={6}
          onClose={() => setGridPickerOpen(false)}
        >
          <GridSplitPanel onPick={(spec) => { setGridPickerOpen(false); onGridSplit(spec) }} />
        </ToolbarActionPanel>
      ) : null}
    </>
  )
}
