// 画布节点标题行上的镜头号（用户 10-10：页面里不再有「去列表」入口，切换只在顶栏那一个图标）：
//   - 挂表只显示分镜号；无表真镜沿用创建时的号。两者共用一枚标签。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { EditableNodeTitle } from '../../generationCanvas/nodes/render/EditableNodeTitle'
import { generationNodeDefaultTitles } from '../../generationCanvas/model/generationNodeKinds'
import { cn } from '../../../utils/cn'
import { formatStoryboardShotLabel, isAutoStoryboardShotTitle } from './storyboardLabels'
import { useDisplayShotLabel } from './useDisplayShotLabel'

/** 画布只排镜号和自定义名称。聊天指向保留分镜胶囊，不给无表镜补号。 */
export function NodeShotLabel({ node, canvas = false, editable = false, children }: {
  node: GenerationCanvasNode
  canvas?: boolean
  editable?: boolean
  children?: React.ReactNode
}): JSX.Element {
  const { t } = useTranslation()
  const label = useDisplayShotLabel(node)
  if (!label) return <>{children}</>
  // 无表首帧可借唯一视频的镜号，但不继承视频的分镜绑定。
  const hasOwnBinding = 'designId' in label && node.meta?.storyboardDesignId === label.designId
  if (!canvas && !hasOwnBinding) return <>{children}</>
  const autoTitle = isAutoStoryboardShotTitle(node.title, label.number)
    || (canvas && generationNodeDefaultTitles().has(node.title?.trim() ?? ''))
  const title = autoTitle ? null : children
  const attributes = {
    'data-shot-number': 'true',
    'data-storyboard-shot-label': hasOwnBinding ? String(label.number) : undefined,
  }
  const text = formatStoryboardShotLabel(t, canvas ? { ...label, firstFrame: false } : label)
  return (
    <>
      {canvas ? (
        <span {...attributes} className="font-normal tabular-nums">
          {editable && autoTitle && children && !hasOwnBinding ? (
            <span className="pointer-events-auto" data-node-inline-title="true" onPointerDown={event => event.stopPropagation()}>
              <EditableNodeTitle nodeId={node.id} value={node.title || ''} displayValue={text} className="text-[length:inherit] font-normal text-nomi-ink-60" />
            </span>
          ) : text}
        </span>
      ) : (
        <ShotNumberPill attributes={attributes}>{text}</ShotNumberPill>
      )}
      {canvas && title ? ' · ' : null}
      {title}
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
