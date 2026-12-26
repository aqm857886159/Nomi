// 画布节点标题行上的镜头号（用户 10-10：页面里不再有「去列表」入口，切换只在顶栏那一个图标）：
//   - 镜头号：分镜镜头只显示分镜号（「镜 03」/「<分镜名> · 镜 03」，2026-10-08 用户「只留分镜里的号」），
//     不再显示画布全局号「镜头 N」；默认标题「镜头 N」也不再重复一遍。不是分镜镜头的节点照旧。
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { generationNodeDefaultTitles } from '../../generationCanvas/model/generationNodeKinds'
import { cn } from '../../../utils/cn'
import { formatStoryboardShotLabel, isAutoStoryboardShotTitle, useStoryboardShotLabel } from './storyboardLabels'

/** 镜号归分镜，节点名保留行内编辑。聊天指向元素沿用自己的标题间距。 */
export function NodeShotLabel({ node, canvas = false, children }: {
  node: GenerationCanvasNode
  canvas?: boolean
  children?: React.ReactNode
}): JSX.Element {
  const { t } = useTranslation()
  const label = useStoryboardShotLabel(node)
  if (!label) return <>{children}</>
  const autoTitle = isAutoStoryboardShotTitle(node.title, label.number)
    || (canvas && generationNodeDefaultTitles().has(node.title?.trim() ?? ''))
  const title = autoTitle ? null : children
  const attributes = { 'data-shot-number': 'true', 'data-storyboard-shot-label': String(label.number) }
  return (
    <>
      {canvas ? (
        <span {...attributes} className="font-normal tabular-nums">
          {formatStoryboardShotLabel(t, { ...label, firstFrame: false })}
        </span>
      ) : (
        <ShotNumberPill attributes={attributes}>{formatStoryboardShotLabel(t, label)}</ShotNumberPill>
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
