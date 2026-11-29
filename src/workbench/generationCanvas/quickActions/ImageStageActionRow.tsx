import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconAdjustmentsHorizontal, IconBrush, IconLayoutGrid, IconScissors, IconVideo } from '@tabler/icons-react'
import type { WorkbenchMenuNode } from '../../../design/menu'
import { NomiLoadingMark } from '../../../design'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { TOOLBAR_ICON as I, ToolbarButton, ToolbarDivider, ToolbarIconButton } from '../nodes/NodeFloatingToolbar'
import { GridSplitPanel, type GridSplitSpec } from '../nodes/GridSplitPicker'
import { ToolbarActionMenu, ToolbarActionPanel } from '../nodes/ToolbarActionMenu'
import { openWhiteboard } from '../nodes/whiteboard/whiteboardSession'
import { readLayerSplitMark } from '../nodes/whiteboard/whiteboardState'
import type { QuickActionDefinition, QuickActionId } from './quickActionCatalog'
import type { QuickActionGuide } from './capabilityGuide'

/**
 * 列表大详情里图片镜的「一行轻按钮」（A1 拍板：画面下方一行、无外框）：
 *   「修这张」= 抠图 · 画板 · 改图▾（含「切宫格」）｜「接着做」= 生成视频 · 多机位▾。
 * 与画布浮条 `ImageQuickActionsToolbar` 共用同一组按钮原子、同一份派生宿主与菜单项；
 * 全屏 / 下载 / 生成记录 / 复制为变体 / 定稿 / 上时间轴住顶栏，不在这一行重复。
 */
export type ImageStageActionRowProps = {
  node: GenerationCanvasNode
  busy: boolean
  imageUrl: string
  derivedGrid?: GridSplitSpec
  featured?: QuickActionDefinition
  featuredBlocked?: string
  featuredGuide?: QuickActionGuide
  moreItems: WorkbenchMenuNode[]
  /** 改图菜单；`openGridPicker` 给了就在「本机处理」段补一项「切宫格」（打开现役 GridSplitPicker 面板）。 */
  makeRefineItems: (openGridPicker: (() => void) | undefined) => WorkbenchMenuNode[]
  removeBackgroundBusy: boolean
  onRemoveBackground?: () => void
  onCreateVideo?: () => void
  onGridSplit: (spec: GridSplitSpec) => void
  onQuickAction: (id: QuickActionId) => void
}

export function ImageStageActionRow(props: ImageStageActionRowProps): JSX.Element {
  const { node, busy, imageUrl, derivedGrid, featured, featuredBlocked, featuredGuide, moreItems, makeRefineItems } = props
  const { t } = useTranslation()
  const [gridOpen, setGridOpen] = React.useState(false)
  const refineZoneRef = React.useRef<HTMLSpanElement>(null)
  const refineItems = React.useMemo(() => makeRefineItems(() => setGridOpen(true)), [makeRefineItems])

  return (
    <div
      className="inline-flex max-w-full flex-wrap items-center justify-end gap-0.5"
      data-node-floating-toolbar="true"
      data-node-stage-inline-toolbar="true"
      role="toolbar"
      aria-label={t('generationCommon.imageToolbar.aria')}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      {props.onRemoveBackground ? (
        <ToolbarButton
          icon={props.removeBackgroundBusy ? <NomiLoadingMark size={I.size} /> : <IconScissors size={I.size} stroke={I.stroke} />}
          label={props.removeBackgroundBusy ? t('generationCommon.imageToolbar.removingBackground') : t('generationCommon.imageToolbar.removeBackground')}
          title={t('generationCommon.imageToolbar.removeBackgroundHint')}
          disabled={busy}
          ariaBusy={props.removeBackgroundBusy}
          onClick={props.onRemoveBackground}
        />
      ) : null}
      <ToolbarIconButton
        icon={<IconBrush size={I.size} stroke={I.stroke} />}
        actionId="whiteboard-open"
        dataBoard={readLayerSplitMark(node.result) ? 'layers.entry-whiteboard-hint' : undefined}
        title={t(readLayerSplitMark(node.result) ? 'generationCommon.imageToolbar.whiteboardLayersHint' : 'generationCommon.imageToolbar.whiteboardHint')}
        ariaLabel={t('generationCommon.imageToolbar.whiteboard')}
        disabled={busy || !imageUrl}
        onClick={() => void openWhiteboard(node.id)}
      />
      <span ref={refineZoneRef} className="inline-flex">
        <ToolbarActionMenu
          id="refine"
          icon={<IconAdjustmentsHorizontal size={I.size} stroke={I.stroke} />}
          label={t('generationCommon.quickActions.refine')}
          menuLabel={t('generationCommon.quickActions.refineMenu')}
          items={refineItems}
          disabled={busy}
        />
      </span>
      {gridOpen ? (
        <ToolbarActionPanel
          anchorRef={refineZoneRef}
          anchorRect={() => refineZoneRef.current?.getBoundingClientRect() ?? new DOMRect()}
          side="bottom"
          gap={6}
          onClose={() => setGridOpen(false)}
        >
          <GridSplitPanel onPick={(spec) => { setGridOpen(false); props.onGridSplit(spec) }} />
        </ToolbarActionPanel>
      ) : null}
      {derivedGrid ? (
        <ToolbarButton
          icon={<IconLayoutGrid size={I.size} stroke={I.stroke} />}
          label={t('generationCommon.quickActions.splitInto', { count: derivedGrid.rows * derivedGrid.cols })}
          title={t('generationCommon.quickActions.splitIntoHint', derivedGrid)}
          disabled={busy || !imageUrl}
          onClick={() => props.onGridSplit(derivedGrid)}
        />
      ) : null}
      <ToolbarDivider />
      {imageUrl && node.kind === 'image' ? (
        <ToolbarButton
          icon={<IconVideo size={I.size} stroke={I.stroke} />}
          label={t('creationAi.selection.video')}
          disabled={busy || node.status === 'queued' || node.status === 'running' || !props.onCreateVideo}
          onClick={() => props.onCreateVideo?.()}
        />
      ) : null}
      <ToolbarActionMenu
        id="more-effects"
        iconOnly
        icon={null}
        label={t('generationCommon.quickActions.moreEffects')}
        menuLabel={t('generationCommon.quickActions.moreEffects')}
        items={moreItems}
        disabled={!imageUrl}
        primary={featured ? {
          icon: <featured.icon size={I.size} stroke={I.stroke} />,
          label: t('generationList.detail.multiAngle'),
          ariaLabel: t(featured.labelKey),
          title: featuredGuide?.description ?? featuredBlocked ?? t(featured.labelKey),
          disabled: !imageUrl || (!featuredGuide && Boolean(featuredBlocked)),
          onClick: featuredGuide ? featuredGuide.onSelect : () => props.onQuickAction(featured.id),
        } : undefined}
      />
    </div>
  )
}
