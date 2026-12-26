import React from 'react'
import type { ModelOption } from '../../../../config/models'
import { modelOptionDisplayLabel } from '../../../common/useDedupedModelSelect'

/** 方式刚被输入自动改掉（放多了、原来那种放不下）：行尾说一句「放了 N 张，已改成 X」。 */
export type ModeSwitchNotice = { count: number; allImages: boolean; modeName: string }

/** 模型自己放不下的几张（任何方式都收不下全部）：行尾报数「可灵 4.0 最多用 2 张，第 3 张不会发 / 其余 28 张不会发」。 */
export type ModelLimitNotice = { model: string; max: number; total: number }

/** 这次的方式收下了一部分（不是全部）才报数；模型名问底栏模型钮那一份，两种语言都和底栏逐字相同。 */
export function modelLimitNotice(modelOptions: readonly ModelOption[], option: ModelOption | null, resolution: { status: string; taken: number } | null, total: number): ModelLimitNotice | null {
  const taken = resolution?.taken ?? 0
  return resolution?.status === 'ok' && taken > 0 && taken < total ? { model: modelOptionDisplayLabel(modelOptions, option), max: taken, total } : null
}

/**
 * 参考行行尾的一句 12px 小字（统一规则 5：不写解释句、不放彩色提示条；有后果且一眼可见的说明才写）。
 * 优先级：列表整份用不上（模型不收 / 工作流不认）> 渠道指路 > 模型放不下（报数）> 方式刚被改掉 > 「参考图 N 张」（图片节点加「· 按图改」）。
 */
/** 行尾报数：只有图 →「参考图 N 张」；有两种以上（或只有视频 / 音频）→「图 30 · 视频 10 · 音频 10」。每种都到上限再加「，都放满了」。 */
export function referenceCountText(t: (key: string, values?: Record<string, unknown>) => string, counts: ReferenceKindCounts, full = false): string {
  const kinds = (['image', 'video', 'audio'] as const).filter((kind) => counts[kind] > 0)
  if (!kinds.length) return ''
  const head = kinds.length === 1 && kinds[0] === 'image'
    ? t('assetLibrary.refRow.count', { count: counts.image })
    : kinds.map((kind) => t(kind === 'image' ? 'assetLibrary.refRow.kindImage' : kind === 'video' ? 'assetLibrary.refRow.kindVideo' : 'assetLibrary.refRow.kindAudio', { count: counts[kind] })).join(' · ')
  return full ? `${head}${t('assetLibrary.refRow.allFull')}` : head
}

export type ReferenceKindCounts = { image: number; video: number; audio: number }

/**
 * 参考列表里的图整份用不上时，行尾那句按臂取（不在显示处拼）：
 * - model：认得档案、但这个模型任何方式都不收参考图 → 「这个模型用不上，不会发出去」（发送侧确实一张不发）；
 * - workflow：ComfyUI 工作流只认它声明的参数槽 → 「这个工作流用不上」（没声明那种情况请求参数里其实还带着列表，所以不说「不会发」）。
 */
export type UnusedListReason = 'model' | 'workflow'
const UNUSED_LIST_NOTE: Record<UnusedListReason, string> = {
  model: 'assetLibrary.refRow.unsupportedNote',
  workflow: 'assetLibrary.refRow.workflowUnusedNote',
}

export default function referenceRowTail(t: (key: string, values?: Record<string, unknown>) => string, { unusedListReason, unusedCount, counts, full, marked = false, guidanceNote, modelLimit, switchNotice, imageEdit }: {
  unusedListReason: UnusedListReason | null
  unusedCount: number
  /** 参考数组里各类型放了几个。 */
  counts: ReferenceKindCounts
  /** 每种都到上限。 */
  full?: boolean
  /** 最后一格后面已经写着「3/3」：只放了一种时行尾不再报一遍数。 */
  marked?: boolean
  guidanceNote: React.ReactNode
  modelLimit?: ModelLimitNotice | null
  switchNotice?: ModeSwitchNotice | null
  /** 图片节点放了图：这次是按图改。 */
  imageEdit?: boolean
}): React.JSX.Element | undefined {
  const count = (n: number) => t('assetLibrary.refRow.count', { count: n })
  const unusedNote = unusedListReason && unusedCount > 0 ? <span>{count(unusedCount)} · {t(UNUSED_LIST_NOTE[unusedListReason])}</span> : null
  if (unusedListReason === 'model' || unusedNote) return unusedNote ?? undefined
  const counted = marked && Object.values(counts).filter(Boolean).length <= 1
  const countLabel = counted ? '' : referenceCountText(t, counts, full)
  const countNode = countLabel ? <span>{countLabel}</span> : null
  if (guidanceNote) return <>{countNode}{guidanceNote}</>
  if (modelLimit && modelLimit.total > modelLimit.max) {
    const from = modelLimit.max + 1
    return (
      <span data-reference-tail-kind="model-limit">
        {from === modelLimit.total
          ? t('assetLibrary.refRow.modelLimitOne', { model: modelLimit.model, max: modelLimit.max, from })
          : t('assetLibrary.refRow.modelLimitRange', { model: modelLimit.model, max: modelLimit.max, rest: modelLimit.total - modelLimit.max })}
      </span>
    )
  }
  if (switchNotice) {
    return (
      <span data-reference-tail-kind="mode-switched">
        {t(switchNotice.allImages ? 'assetLibrary.refRow.switchedTo' : 'assetLibrary.refRow.switchedToItems', { count: switchNotice.count })}
        <b className="font-semibold text-nomi-ink-80">{switchNotice.modeName}</b>
      </span>
    )
  }
  if (imageEdit) return <span>{countLabel ? `${countLabel} · ` : ''}{t('assetLibrary.refRow.imageEdit')}</span>
  if (!countNode) return undefined
  return countNode
}
