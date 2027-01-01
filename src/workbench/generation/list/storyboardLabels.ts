// 渲染层读「分镜镜头叫什么」的唯一口：画布角标、列表卡、时间轴片段名都从这里拿（概念 owner 在
// electron/shared/canvas/storyboardShotLabel.ts，Agent 的画布摘要走同一个解析口）。
// 名字是派生的，不落盘：分镜改名 / 调序之后，四处一起变。
import React from 'react'
import i18n from '../../../i18n'
import { useWorkbenchStore } from '../../workbenchStore'
import type { StoryboardDesign } from '../../workbenchTypes'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { isEmptyStoryboardPlan, stableShotId } from '../../generationCanvas/agent/storyboardPlan'
import { generationNodeDefaultTitles } from '../../generationCanvas/model/generationNodeKinds'
import { isShotNumberedNode, isValidShotIndex } from '../../../../electron/shared/canvas/shotNumbering'
import {
  resolveStoryboardShotLabel,
  type StoryboardLabelSource,
  type StoryboardShotLabel,
} from '../../../../electron/shared/canvas/storyboardShotLabel'

type Translate = (key: string, options?: Record<string, unknown>) => string
type DesignsByDocumentId = Readonly<Record<string, readonly StoryboardDesign[]>>

const sourceCache = new WeakMap<object, StoryboardLabelSource>()

/** 分镜方案 → 编号源（只带编号要的那几个字段）；同一份 designs 引用只算一次。 */
export function storyboardLabelSource(designsByDocumentId: DesignsByDocumentId): StoryboardLabelSource {
  const cached = sourceCache.get(designsByDocumentId)
  if (cached) return cached
  const source = Object.values(designsByDocumentId).flat().map((design) => ({
    designId: design.id,
    title: (design.title || design.plan.title || '').trim(),
    ...(isEmptyStoryboardPlan(design.plan) ? { blank: true as const } : {}),
    shots: design.plan.shots.map((shot) => ({ shotId: stableShotId(shot), index: shot.index })),
  }))
  sourceCache.set(designsByDocumentId, source)
  return source
}

type DisplayNode = Pick<GenerationCanvasNode, 'kind' | 'categoryId' | 'meta' | 'shotIndex'>
type DisplayShotLabel = StoryboardShotLabel | {
  number: number
  scoped: false
  designTitle: ''
  firstFrame: boolean
}

/** 只给人看的号。只要声明过所属表，就不能因表或镜已删而改用画布号。
 * 无表的首帧只跟唯一关联的视频走，绝不取图上残留的旧号。 */
export function resolveDisplayShotLabel(
  node: DisplayNode | undefined,
  source: StoryboardLabelSource,
  frameOwner?: DisplayNode,
): DisplayShotLabel | null {
  if (!node || node.meta?.referenceSheet === true) return null
  if (node.meta?.storyboardDesignId !== undefined) return resolveStoryboardShotLabel(node, source)
  if (node.meta?.storyboardKeyframe === true) {
    const owner = frameOwner?.kind === 'video' ? resolveDisplayShotLabel(frameOwner, source) : null
    return owner && { ...owner, firstFrame: true }
  }
  if (!isShotNumberedNode(node) || !isValidShotIndex(node.shotIndex)) return null
  return { number: node.shotIndex, scoped: false, designTitle: '', firstFrame: false }
}

/** 「镜 03」/「雨夜 · 镜 03」（首帧图再加「 · 首帧图」）。 */
export function formatStoryboardShotLabel(t: Translate, label: Pick<StoryboardShotLabel, 'number' | 'scoped' | 'designTitle'> & { firstFrame?: boolean }): string {
  const index = String(label.number).padStart(2, '0')
  const base = label.scoped && label.designTitle
    ? t('generationList.shotScoped', { storyboard: label.designTitle, index })
    : t('generationList.shot', { index })
  return label.firstFrame ? `${base} · ${t('generationCommon.shotConversion.firstFrame')}` : base
}

/**
 * 分镜落画布时节点的默认标题就是「镜头 N」（generationCommon.agentRuntime.shotTitle）。
 * 有了分镜号之后它就是第二个号：标题是这句默认话时不再显示，用户改过的标题照常显示。
 */
export function isAutoStoryboardShotTitle(title: string | undefined, number: number): boolean {
  const value = (title || '').trim()
  if (!value) return true
  return ['zh-CN', 'en'].some((lng) => value === i18n.t('generationCommon.agentRuntime.shotTitle', { index: number, lng })
    || value === i18n.t('generationCommon.agentRuntime.shotKeyframeTitle', { index: number, lng }))
}

// 只在已经认出镜号的展示面去掉系统占位。原始标题仍交给编辑和持久化。
export function customShotTitle(title: string | undefined, number: number): string {
  const value = title?.trim() ?? ''
  return generationNodeDefaultTitles().has(value) || isAutoStoryboardShotTitle(value, number) ? '' : value
}

// 画布标题行与助手选区同名。首帧借镜号，不额外显示角色。
export function canvasLabelParts(title: string | undefined, label: DisplayShotLabel | null, t: Translate) {
  return {
    shot: label ? formatStoryboardShotLabel(t, { ...label, firstFrame: false }) : '',
    title: label ? customShotTitle(title, label.number) : title?.trim() ?? '',
  }
}

/** 这个节点的分镜编号（不是分镜镜头 = null）。 */
export function useStoryboardShotLabel(node: { meta?: Record<string, unknown> | null } | undefined): StoryboardShotLabel | null {
  const designs = useWorkbenchStore((state) => state.storyboardDesignsByDocumentId)
  return React.useMemo(() => (node ? resolveStoryboardShotLabel(node, storyboardLabelSource(designs)) : null), [designs, node])
}

/** 画布全局镜号写进文字的那几句默认话（「镜头 7」「Shot 7」「镜头 7 首帧」…），两种语言都认。 */
function defaultShotTextPatterns(): RegExp[] {
  const marker = 'INDEX_PLACEHOLDER'
  const escapeText = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return ['zh-CN', 'en'].flatMap((lng) => [
    i18n.t('generationCommon.agentRuntime.shotTitle', { index: marker, lng }),
    i18n.t('generationCommon.agentRuntime.shotKeyframeTitle', { index: marker, lng }),
    i18n.t('generationCommon.shotConversion.shot', { index: marker, lng }),
  ].map((template) => new RegExp('^' + escapeText(template).split(marker).join('\\d+') + '$')))
}

/** 持久化在时间轴片段 / 节点里的老文字是不是「镜头 N」这种全局号——是就不能给人看。 */
function isPersistedGlobalShotText(value: string | undefined): boolean {
  const text = (value || '').trim()
  return Boolean(text) && defaultShotTextPatterns().some((pattern) => pattern.test(text))
}

export type TimelineClipName = {
  /** 分镜名：项目里不止一份分镜时才有。 */
  storyboard: string
  /** 「镜 03」。无表的独立镜头也用同一写法。 */
  shot: string
  /** 「03」。片段很窄时只写得下它。 */
  number: string
  /** 首帧图、用户改过的标题，或者素材自己的名字。 */
  title: string
}

const titled = (title: string): TimelineClipName => ({ storyboard: '', shot: '', number: '', title })

/** 画布上一个节点的名字，分成几截。时间轴片段和片库的格子都从这里拿。 */
export function nodeDisplayName(title: string | undefined, label: DisplayShotLabel | null, t: Translate): TimelineClipName {
  if (!label) return titled(isPersistedGlobalShotText(title) ? '' : (title || '').trim())
  const number = String(label.number).padStart(2, '0')
  return {
    storyboard: label.scoped ? label.designTitle : '',
    shot: t('generationList.shot', { index: number }),
    number,
    title: [label.firstFrame ? t('generationCommon.shotConversion.firstFrame') : '', customShotTitle(title, label.number)].filter(Boolean).join(' · '),
  }
}

/**
 * 时间轴片段的名字，按能单独丢掉的几截给：每次都按 resolver 重新算，不拿持久化的旧文字当真。
 *   - 来自分镜镜头：分镜号（+ 用户改过的标题）；
 *   - 无表真镜读已有身份，挂表断链、无身份的素材只显示名字；
 *   - 节点没了：片段自己的名字，但「镜头 N」这种老全局号不显示；
 *   - 不是节点生成的片段（导入的素材 / 文字片段）：照旧用片段自己的名字。
 */
export function timelineClipName(
  clip: { label?: string; text?: string; sourceNodeId?: string },
  node: GenerationCanvasNode | undefined,
  source: StoryboardLabelSource,
  t: Translate,
  frameOwner?: GenerationCanvasNode,
): TimelineClipName {
  const own = clip.label || clip.text || ''
  if (node) return nodeDisplayName(node.title, resolveDisplayShotLabel(node, source, frameOwner), t)
  if (clip.sourceNodeId) return titled(isPersistedGlobalShotText(own) ? '' : own)
  return titled(own || clip.sourceNodeId || '')
}
