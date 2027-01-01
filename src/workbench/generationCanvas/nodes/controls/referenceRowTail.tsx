import React from 'react'
import { isReferenceImageSlot } from '../../../../../electron/shared/modelArchetypes/anchorPolicy'
import type { ModelOption } from '../../../../config/models'
import { modelOptionDisplayLabel } from '../../../common/useDedupedModelSelect'
import { referenceCapacity, type ReferenceSendTally } from './referenceRowModel'
import { modeRowName, type ModeMenuRow } from './modeMenuModel'
import type { ArchetypeMode } from '../../../../../electron/shared/modelArchetypes'

/** 方式刚被输入自动改掉（放多了、原来那种放不下）：行尾说一句「放了 N 张，已改成 X」。 */
export type ModeSwitchNotice = { count: number; allImages: boolean; modeName: string }

/** 眼下这个生成方式的名字（底栏方式钮那一份），和别的方式每一样最多收几件。 */
export type ReferenceModeContext = { name: string; elsewhere: ReferenceKindCounts; takesCards?: string }

/** 这次有放进来却发不出的东西：模型名问底栏模型钮那一份，两种语言都和底栏逐字相同。 */
export type ModelLimitNotice = ReferenceSendTally & { model: string; mode?: ReferenceModeContext | undefined }

/** 方式刚被输入换掉时行尾那一句要的三样；方式钮里没有这一行就不说。 */
export function modeSwitchNotice(
  t: Parameters<typeof modeRowName>[0],
  notice: { count: number } | null,
  modeInputs: { inputs: ReadonlyArray<{ asset: string }> } | null | undefined,
  row: ModeMenuRow | undefined,
): ModeSwitchNotice | null {
  if (!notice || !row) return null
  return { count: notice.count, allImages: Boolean(modeInputs?.inputs.every((input) => input.asset === 'image')), modeName: modeRowName(t, row) }
}

/** 眼下这个方式叫什么、换得到的别的方式（方式钮里列的那几行）各能收几件。没有方式钮就没有「换个方式」可说。 */
export function referenceModeContext(
  t: Parameters<typeof modeRowName>[0],
  menu: { rows: ReadonlyArray<ModeMenuRow> } | null | undefined,
  archetype: { modes: ReadonlyArray<ArchetypeMode> } | null | undefined,
  current: { id: string } | null | undefined,
): ReferenceModeContext | undefined {
  const row = menu?.rows.find((item) => item.id === current?.id)
  if (!row || !menu || !archetype) return undefined
  const others = archetype.modes.filter((mode) => mode.id !== row.id && menu.rows.some((item) => item.id === mode.id))
  const reference = others.find((mode) => mode.slots.some(isReferenceImageSlot))
  const referenceRow = reference && menu.rows.find((item) => item.id === reference.id)
  return { name: modeRowName(t, row), elsewhere: referenceCapacity(others), ...(referenceRow ? { takesCards: modeRowName(t, referenceRow) } : {}) }
}

export function modelLimitNotice(modelOptions: readonly ModelOption[], option: ModelOption | null, tally: ReferenceSendTally, skipImages = false, mode?: ReferenceModeContext): ModelLimitNotice | null {
  // skipImages：图层分离放多了图那一半归底栏上方那句；放进来的视频 / 音频照样在这里说。
  const notSent = skipImages ? { ...tally.notSent, image: 0 } : tally.notSent
  if (!tally.lastFrameAsReference && !tally.heldCards?.length && !tally.unsentImages?.length && !Object.values(notSent).some((count) => count > 0)) return null
  return { ...tally, model: modelOptionDisplayLabel(modelOptions, option), mode, notSent }
}

/** 三类各自的几句话；键写全，不拼。 */
const NOT_SENT_KEYS = {
  image: { unused: 'assetLibrary.refRow.notUsedOne.image', unusedMany: 'assetLibrary.refRow.notUsed.image', one: 'assetLibrary.refRow.limitOne.image', rest: 'assetLibrary.refRow.limitRest.image' },
  video: { unused: 'assetLibrary.refRow.notUsedOne.video', unusedMany: 'assetLibrary.refRow.notUsed.video', one: 'assetLibrary.refRow.limitOne.video', rest: 'assetLibrary.refRow.limitRest.video' },
  audio: { unused: 'assetLibrary.refRow.notUsedOne.audio', unusedMany: 'assetLibrary.refRow.notUsed.audio', one: 'assetLibrary.refRow.limitOne.audio', rest: 'assetLibrary.refRow.limitRest.audio' },
} as const

/**
 * 「哪样不会发」这一句，图、视频、音频各一小句：这一样发了几件 =「最多用 M，第 K 不会发」，一件都没发 =「用不上」。
 * 两个数都来自落槽结果（referenceSendTally）。
 * 主语：换个生成方式就能多收这一样 → 写方式名（用不上的是这个方式，不是这个模型）；哪种方式都不行 → 写模型名。
 */
export function notSentText(t: (key: string, values?: Record<string, unknown>) => string, { model, mode, sent, notSent, heldCards, unsentImages = [] }: ModelLimitNotice, skipImages = false): string {
  // 和分镜表行上同一句：点名哪几张不发、哪种方式收得下。
  const separator = t('storyboardEditor.anchorPolicy.nameSeparator')
  const names = (heldCards ?? []).join(separator)
  const held = !names ? [] : [mode?.takesCards
    ? t('storyboardEditor.anchorPolicy.rowIgnored', { names, mode: mode.name, other: mode.takesCards })
    : t('storyboardEditor.anchorPolicy.rowIgnoredNoAlt', { names, mode: mode?.name ?? model })]
  const named = unsentImages.length ? [t('assetLibrary.refRow.notSentNamed', { names: unsentImages.join(separator) })] : []
  const counts = (['image', 'video', 'audio'] as const)
    .flatMap((kind) => {
      const keys = NOT_SENT_KEYS[kind]
      const max = sent[kind]
      const rest = kind === 'image' ? notSent.image - unsentImages.length : notSent[kind]
      if (rest <= 0 || (skipImages && kind === 'image')) return []
      const subject = mode && mode.elsewhere[kind] > max ? mode.name : model
      if (!max) return [t(rest === 1 ? keys.unused : keys.unusedMany, { subject, count: rest })]
      // count = 收几件：句子里的名词跟着它分单复数。
      return [rest === 1 ? t(keys.one, { subject, max, count: max, from: max + 1 }) : t(keys.rest, { subject, max, count: max, rest })]
    })
    // 主语是中文方式名时，模板里给型号名留的那个空格去掉（「首尾帧用不上视频」）。
    .map((text) => text.replace(/(\p{Script=Han}) (?=\p{Script=Han})/gu, '$1'))
  return [...held, ...named, ...counts].join(t('assetLibrary.refRow.sentenceJoin'))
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
  // 整个模型不收参考图时图那半句已经说了（unusedNote），视频 / 音频照样要说。
  const notSent = modelLimit ? notSentText(t, modelLimit, Boolean(unusedNote)) : ''
  const lastFrame = modelLimit?.lastFrameAsReference ? t('assetLibrary.refRow.lastFrameAsReference') : ''
  const sendNotice = [notSent, lastFrame].filter(Boolean).join(t('assetLibrary.refRow.sentenceJoin'))
  const sendNoticeNode = sendNotice ? <span data-reference-tail-kind={notSent ? 'model-limit' : 'last-frame-as-reference'} className="min-w-0 whitespace-normal text-right">{sendNotice}</span> : null
  if (unusedListReason === 'model' || unusedNote) return unusedNote || sendNoticeNode ? <>{unusedNote}{sendNoticeNode}</> : undefined
  const counted = marked && Object.values(counts).filter(Boolean).length <= 1
  const countLabel = counted ? '' : referenceCountText(t, counts, full)
  const countNode = countLabel ? <span>{countLabel}</span> : null
  // 有东西发不出时先说它（会花钱的后果），指路提示跟在后面。
  if (guidanceNote) return <>{sendNoticeNode ?? countNode}{guidanceNote}</>
  if (sendNoticeNode) return sendNoticeNode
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
