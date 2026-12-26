// 画布节点标题行上的镜头号（用户 10-10：页面里不再有「去列表」入口，切换只在顶栏那一个图标）：
//   - 挂表只显示分镜号；无表真镜沿用创建时的号。两者共用一枚标签。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { ShotIdentity } from '../../../../electron/shared/canvas/shotNumbering'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { ShotPreviewOverlays } from '../../generationCanvas/nodes/ConvertShotToVideoButton'
import { EditableNodeTitle } from '../../generationCanvas/nodes/render/EditableNodeTitle'
import { SUPPORTED_LOCALES } from '../../../i18n'
import { getGenerationNodeDefaultTitle } from '../../generationCanvas/model/generationNodeKinds'
import { cn } from '../../../utils/cn'
import { formatStoryboardShotLabel, isAutoStoryboardShotTitle } from './storyboardLabels'
import { useDisplayShotLabel } from './useDisplayShotLabel'

/**
 * 节点框外标题行里的镜头号 + 标题（`children` = 标题件）。
 * 分镜镜头：分镜号一枚（同 ShotPreviewOverlays 的样子），标题是落画布时的默认「镜头 N」就不再显示；
 * 没有可靠身份时只显示原有角色与标题。
 */
export function NodeShotLabel({ node, shotRole, children, editable }: {
  node: GenerationCanvasNode
  shotRole?: ShotIdentity['shotRole']
  editable?: boolean
  children?: React.ReactNode
}): JSX.Element {
  const { t } = useTranslation()
  const label = useDisplayShotLabel(node)
  // 只有画布宿主传入 shotRole。聊天里的历史节点指向沿用原有分镜名和标题。
  if (!label || (!shotRole && !('designId' in label))) {
    const titleShowsRole = children && shotRole === 'video' && SUPPORTED_LOCALES.some(locale => node.title?.trim() === getGenerationNodeDefaultTitle('video', locale))
    return <>{!titleShowsRole && <ShotPreviewOverlays shotRole={shotRole} />}{children}</>
  }
  const autoTitle = isAutoStoryboardShotTitle(node.title, label.number)
  const text = formatStoryboardShotLabel(t, label)
  return (
    <>
      <ShotNumberPill attributes={{ 'data-shot-number': 'true', 'data-storyboard-shot-label': 'designId' in label && node.meta?.storyboardDesignId ? String(label.number) : undefined }}>
        {editable && autoTitle && children && !('designId' in label) ? (
          <span className="pointer-events-auto" data-node-inline-title="true" onPointerDown={event => event.stopPropagation()}>
            <EditableNodeTitle nodeId={node.id} value={node.title || ''} displayValue={text} className="text-[length:inherit] font-normal" />
          </span>
        ) : text}
      </ShotNumberPill>
      {autoTitle ? null : children}
    </>
  )
}

/**
 * 镜号那一枚小胶囊（边线、圆角、字号同标题行）。聊天里的指向元素在节点已删除时只剩宿主给的镜号快照，
 * 也画这一枚（2026-10-23 D2），样子只有这一份。
 */
export function ShotNumberPill({ children, className, attributes }: {
  children: React.ReactNode
  className?: string
  attributes?: { [key: `data-${string}`]: string | undefined }
}): JSX.Element {
  return (
    <span {...attributes} className={cn('inline-flex shrink-0 items-center rounded-nomi-sm border border-nomi-line bg-nomi-paper/90 px-2 py-0.5 font-normal tabular-nums text-nomi-ink pointer-events-none', className)}>
      {children}
    </span>
  )
}
