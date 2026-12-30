/**
 * 框的操作菜单——**框边右键**打开。工具条上的改名 / 折叠 / 删除是直接摆的图标，走同一个执行口（runFrameAction）。
 *
 * 为什么必须同一份：2026-09-06 之前框上右键弹的是「添加节点」（落点被反向定义吞成空白，
 * 见 canvasPointerGestureModel 的四分表），框的改名/解散/整框动作在画布上一个都不可达。
 * 修法不是「再加一个入口」，是让两条手势指向同一张清单——否则它们会慢慢长出不同的项。
 *
 * 层级：L3 收纳（§1.5.1，一次点击可达），不占常驻预算。视觉与 NodeContextMenu 同款，
 * 用户不必学第二种菜单长相。
 */
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import {
  IconLayersSubtract,
  IconPencil,
  IconPlayerPlay,
  IconTimeline,
  IconFrameOff,
  IconTrash,
} from '@tabler/icons-react'
import { cn } from '../../../utils/cn'
import {
  WorkbenchMenu,
  WORKBENCH_MENU_CONTENT_WIDTH as WIDTH,
  type WorkbenchMenuNode,
} from '../../../design/menu'

export type FrameContextMenuAction = 'edit' | 'generate' | 'timeline' | 'collapse' | 'dissolve' | 'delete'

type FrameContextMenuProps = {
  className?: string
  point: { x: number; y: number }
  onClose: () => void
  frameName: string
  /** 框里一个可生成的节点都没有 → 禁用并说明为什么（§1.6 C1：可点即有效，否则禁用+解释）。 */
  canGenerate: boolean
  /** 置灰时的具体原因（共用主人的分行：几个可找回 / 生成中）；不给就用通用那句。 */
  generateDisabledReason?: string
  /** 框里一段可进时间轴的画面都没有 → 同上。 */
  canSendToTimeline: boolean
  timelineDisabledReason?: string
  onAction: (action: FrameContextMenuAction) => void
  onPointerDown?: (event: React.PointerEvent<HTMLDivElement>) => void
}

export default function FrameContextMenu({
  className,
  point,
  onClose,
  frameName,
  canGenerate,
  generateDisabledReason,
  canSendToTimeline,
  timelineDisabledReason,
  onAction,
  onPointerDown,
}: FrameContextMenuProps): JSX.Element {
  const { t } = useTranslation()
  const items: {
    action: FrameContextMenuAction
    label: string
    icon: typeof IconPencil
    hint?: string
    disabled?: boolean
    disabledReason?: string
  }[] = [
    { action: 'edit', label: t('generationCommon.canvas.group.menuEdit'), icon: IconPencil },
    {
      action: 'generate',
      label: t('generationCommon.canvas.group.menuGenerate'),
      icon: IconPlayerPlay,
      disabled: !canGenerate,
      disabledReason: generateDisabledReason ?? t('generationCommon.canvas.group.generateEmpty'),
    },
    {
      action: 'timeline',
      label: t('generationCommon.canvas.group.menuTimeline'),
      icon: IconTimeline,
      disabled: !canSendToTimeline,
      disabledReason: timelineDisabledReason ?? t('generationCommon.canvas.group.timelineEmpty'),
    },
    { action: 'collapse', label: t('generationCommon.canvas.group.menuCollapse'), icon: IconLayersSubtract },
    {
      action: 'dissolve',
      label: t('generationCommon.canvas.group.menuDissolve'),
      icon: IconFrameOff,
      // 解散不是删除：这句灰字就是那个区别本身，不写用户不敢点（实测里最容易被误当成删除的一项）。
      hint: t('generationCommon.canvas.group.menuDissolveHint'),
    },
    // 删除 = 框连同里面的东西一起删（与选中框按 Delete 同一个动作，⌘Z 一次撤回）。空框只能从这里或 Delete 删。
    {
      action: 'delete',
      label: t('generationCommon.canvas.group.menuDelete'),
      icon: IconTrash,
      hint: t('generationCommon.canvas.group.menuDeleteHint'),
    },
  ]

  const nodes: WorkbenchMenuNode[] = []

  for (const { action, hint, ...item } of items) {
    if (action === 'dissolve') {
      nodes.push({ kind: 'separator', id: 'before-dissolve' })
    }
    nodes.push({
      ...item,
      id: action,
      description: hint,
      button: <button type="button" />,
      onSelect: () => onAction(action),
    })
  }

  return (
    <WorkbenchMenu
      open
      point={point}
      items={nodes}
      onOpenChange={(open) => { if (!open) onClose() }}
      ariaLabel={t('generationCommon.canvas.group.moreActions', { name: frameName })}
      contentData={{ 'data-frame-menu': 'true' }}
      className={cn('generation-canvas-v2-toolbar__frame-menu', WIDTH, className)}
      itemClassName="border-0 bg-transparent py-1 text-left"
      onPointerDown={onPointerDown}
    />
  )
}
