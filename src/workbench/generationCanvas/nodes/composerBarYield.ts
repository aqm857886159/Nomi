/**
 * 生成底栏挤的时候「谁留下」——画布节点、画布列表详情、分镜行、参考卡四处同一条，只在这里定义一次
 * （2026-11-14 参数面板 PR 独立验收真问题 1：分镜行窄了模型名先被截成「Seedance …」）。
 *
 * 一张按重要性排的清单（能在别处看全的排后面，名字和影响花钱的排前面；2026-11-14 协调裁决的顺序，12-16 调了 ④ 的位置）：
 *   ① 模型名完整（放不下就末尾省略，title 是全名；它是终点：模型名都放不下，后面的一样都不放）；
 *   ② 生成钮上的字（主按钮的标签，最后才让：前面还有能收的格没收，就不许先收它；放不下就只剩「↑」，读屏名不变，悬停提示写钮上原来的字）；
 *   ③ 方式格写全名（放不下就只剩图标，悬停 / 读屏给全名）——方式决定这一镜要放什么输入；
 *      选中的方式没有图标就一直写全名，不在清单里；
 *   ④ 参数摘要从后往前的整值（`summaryFitCandidates`，一个值 → 两个 → 三个），一个值不截半截——
 *      摘要里的值点开面板就能看全；
 *   ⑤ 状态小标（已生成 / 已定稿 / 可找回，占「生成」钮的位置）放不下就只剩图标，悬停 / 读屏给全文；它是状态不是选择，最先让。
 * 挑法：先全收（最省地方的样子），再按清单从要紧的往下一件一件放回，放得下就放、放不下就跳过看下一件
 * （2026-11-21 D-1121-bar-yield-priority-list：「明明有空位置 为什么缩小」）。放不下一个整值的空位就留着，
 * 不截半个值、不拿方式名去换（D-1121-bar-yield-zh-slack-accept）。
 * 高级设置图标、提示词工具不让。判据只有底栏自己的宽（容器宽），不读窗口宽。
 *
 * 留下哪些由 `InlineParameterBar` 量一次，经 `ComposerBarYieldContext` 发给生成钮；方式格读同一个值。
 */
import React from 'react'
import { NOMI_SELECT_CHEVRON_SIZE } from '../../../design/NomiSelect'

export type ComposerYieldStep = {
  /** ② 生成钮只剩「↑」。 */
  sendIconOnly: boolean
  /** ④ 摘要用第几档候选（0 = 全部值）。 */
  summaryIndex: number
  /** ③ 方式格只剩图标。 */
  modeIconOnly: boolean
  /** ⑤ 状态小标只剩图标。 */
  statusIconOnly: boolean
  /** ① 模型名允许末尾省略。 */
  modelEllipsis: boolean
}

export const COMPOSER_YIELD_NONE: ComposerYieldStep = Object.freeze({ sendIconOnly: false, modeIconOnly: false, statusIconOnly: false, summaryIndex: 0, modelEllipsis: false })

/**
 * 按上面的清单挑这只底栏的样子。`fits(step)` 回答「这个样子整条放不放得下」（由底栏用量到的宽答，这里不碰 DOM）。
 * 某一件在这只底栏上没有东西可让（画布的生成钮本来就没字、方式没有图标、摘要只有一个值）就不进清单。
 */
export function composerYieldPick({ sendCollapsible, modeCollapsible, statusCollapsible, summaryCandidates, fits }: {
  sendCollapsible: boolean
  modeCollapsible: boolean
  statusCollapsible: boolean
  /** 摘要从全到简有几档（`summaryFitCandidates(...).length`；没有摘要或不能退 = 1）。 */
  summaryCandidates: number
  fits: (step: ComposerYieldStep) => boolean
}): ComposerYieldStep {
  let step: ComposerYieldStep = {
    sendIconOnly: sendCollapsible,
    modeIconOnly: modeCollapsible,
    statusIconOnly: statusCollapsible,
    summaryIndex: Math.max(0, summaryCandidates - 1),
    modelEllipsis: true,
  }
  const full = { ...step, modelEllipsis: false }
  // ① 模型名是终点：它都放不下，整条只能全收、模型名省略。
  if (!fits(full)) return step
  step = full
  const restores: Partial<ComposerYieldStep>[] = [
    ...(sendCollapsible ? [{ sendIconOnly: false }] : []),
    ...(modeCollapsible ? [{ modeIconOnly: false }] : []),
    ...Array.from({ length: Math.max(0, summaryCandidates - 1) }, (_, index) => ({ summaryIndex: summaryCandidates - 2 - index })),
    ...(statusCollapsible ? [{ statusIconOnly: false }] : []),
  ]
  for (const patch of restores) {
    const next = { ...step, ...patch }
    if (fits(next)) step = next
  }
  return step
}

export function sameComposerYieldStep(a: ComposerYieldStep, b: ComposerYieldStep): boolean {
  return a.sendIconOnly === b.sendIconOnly && a.modeIconOnly === b.modeIconOnly && a.statusIconOnly === b.statusIconOnly && a.summaryIndex === b.summaryIndex && a.modelEllipsis === b.modelEllipsis
}

/**
 * ② 方式格能不能收成图标：选中的方式有图标就收（同一菜单里几种方式共用一个图标也收——全名在悬停、读屏、下拉里都有，
 * 模型名连着价钱，排在它前面；2026-11-14 协调裁决）。没有图标就不收、一直写全名。
 */
export function modeHasIcon(options: readonly { value?: string; glyph?: React.ReactNode; collapsedGlyph?: React.ReactNode; icon?: unknown }[] | undefined, value: string | undefined): boolean {
  const selected = options?.find((option) => option.value === value)
  return Boolean(selected?.glyph || selected?.collapsedGlyph || selected?.icon)
}

/** 发给底栏自己画的唯一生成钮的那一份：默认 = 没在让（不在这只底栏里的用法一个像素不变）。 */
export const ComposerBarYieldContext = React.createContext<Pick<ComposerYieldStep, 'sendIconOnly' | 'statusIconOnly'>>({ sendIconOnly: false, statusIconOnly: false })

/** 方式格的图标宽（Tabler size）：只在收起态画的图标（`NomiSelectOption.collapsedGlyph`）按这个量让位省下的宽，调用方画图标也用它。 */
export const MODE_GLYPH_SIZE = 14

/** 状态小标收成图标时的图标宽（Tabler size）；量具按它算省下的宽，`ComposerStatusTag` 画图标也用它。 */
export const STATUS_GLYPH_SIZE = 12

/** 让位量具的一格尺子：块级、max-content 宽、不折行；所有量宽的文字（摘要、方式名、生成钮、模型名）用同一把。 */
export function composerRuler(text: string, fontWeight: string): HTMLSpanElement {
  const span = document.createElement('span')
  span.textContent = text
  Object.assign(span.style, { display: 'block', width: 'max-content', whiteSpace: 'pre', fontWeight })
  return span
}

/** 尺子上的格：摘要每一档、方式名、生成钮上的字、模型名（各宿主同一份）。 */
export type ComposerRulerSlots<T> = { summaries: readonly T[]; mode: T; send: T; model: T }

/** 尺子上格的先后（唯一一份）：底栏量具按它排，校准走查从关闭的影子根读回时按 `composerRulerSlots` 拆，谁都不按位置数。 */
export function composerRulerOrder<T>(slots: ComposerRulerSlots<T>): T[] {
  return [...slots.summaries, slots.mode, slots.send, slots.model]
}

/** `composerRulerOrder` 的反向：按同一份先后把尺子上的格拆回名字。 */
export function composerRulerSlots<T>(ordered: readonly T[]): ComposerRulerSlots<T> {
  const summaries = ordered.length - 3
  if (summaries < 1) throw new Error(`composerRulerSlots: ruler has ${ordered.length} slots; needs at least one summary + mode + send + model`)
  return { summaries: ordered.slice(0, summaries), mode: ordered[summaries], send: ordered[summaries + 1], model: ordered[summaries + 2] }
}

/** 一只底栏量到的宽（调用方从 DOM 读）；`composerBarWidth` 用它算任一样子整条要多宽。 */
export type ComposerBarMeasure = {
  /** 身份格写全的宽：模型名不省略、方式格写全名。 */
  identity: number
  /** 方式格收成图标省下的宽（`modeCollapseDelta`）；没有方式格 = 0。 */
  modeDelta: number
  /** 摘要格：除字以外的外框、每一档的字宽、摘要格前的缝；没有摘要 = null。 */
  summary: { frame: number; candidates: readonly number[]; gap: number } | null
  /** 生成钮：钮上有字 = 字宽（外框见 `COMPOSER_SEND_FRAME`）；没字 = 本来占的宽。 */
  send: { label: number } | { occupied: number }
  /** 其余不让的件与它们之间的缝（不含状态小标）。 */
  fixed: number
  /** 状态小标两种宽（`statusTagMeasure`）；没有小标 = 0。 */
  status: (iconOnly: boolean) => number
}

/**
 * 某个样子整条底栏要多宽：底栏挑样子（`fits`）和校准走查（对照真画出来的宽）共用这一份，走查不另抄算式。
 * `sendFrame` 是生成钮的外框（`ComposerSendButton` 的 `COMPOSER_SEND_FRAME`，跟着绘制组件放）。
 */
export function composerBarWidth(measure: ComposerBarMeasure, step: ComposerYieldStep, sendFrame: { label: number; icon: number }): number {
  const { summary, send } = measure
  return measure.identity - (step.modeIconOnly ? measure.modeDelta : 0)
    + (summary ? summary.frame + summary.candidates[step.summaryIndex] + summary.gap : 0)
    + ('label' in send ? step.sendIconOnly ? sendFrame.icon : send.label + sendFrame.label : send.occupied)
    + measure.fixed + measure.status(step.statusIconOnly)
}

/** 方式格收成图标省下的宽：字 + 字前的缝 + 下拉小箭头（+ 箭头前的缝）；图标只在收起态画（`collapsedGlyph`）的，收起后多出一个图标宽要扣掉。 */
export function modeCollapseDelta(textWidth: number, columnGap: number, option: { glyph?: React.ReactNode } | undefined): number {
  return option?.glyph ? textWidth + columnGap * 2 + NOMI_SELECT_CHEVRON_SIZE : textWidth + columnGap + NOMI_SELECT_CHEVRON_SIZE - MODE_GLYPH_SIZE
}

/** 状态小标（已生成…）在底栏里的两种宽：展开 = 字宽 + 左右内边距，收起 = 图标 + 左右内边距。没有小标或还没量到字宽时不进清单。 */
export function statusTagMeasure(row: HTMLElement): { tag: HTMLElement | null; collapsible: boolean; width: (iconOnly: boolean) => number } {
  const tag = row.querySelector<HTMLElement>('[data-yield-status-tag]')
  const textWidth = Number(tag?.dataset.yieldTextWidth)
  const collapsible = Boolean(tag) && Number.isFinite(textWidth)
  const style = tag ? getComputedStyle(tag) : null
  const frame = (parseFloat(style?.paddingLeft ?? '') || 0) + (parseFloat(style?.paddingRight ?? '') || 0)
  return { tag, collapsible, width: (iconOnly) => collapsible ? frame + (iconOnly ? STATUS_GLYPH_SIZE : textWidth) : 0 }
}
