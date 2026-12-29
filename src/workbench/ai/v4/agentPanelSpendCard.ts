// 付费确认的**纯投影**（D2 第③步起；2026-11-15 拆开）：宿主给的那一次出价 + 每一镜节点此刻的事实 → 两处要画的一切。
//
// 确认只问一件事：花不花。2026-11-15 起拆成两处（设计卡 docs/plan/2026-11-15-spend-ask-split.md）：
//   · 对话里那一组（`pointers`）：这一批镜头一行一个，挂在 Agent 那一条生成记录下面，点了去节点；哪一镜有话要说
//     （参数和这一批的共同值不同、已去掉、失败原因、状态）就写在它自己那一行第二行；
//   · 输入框上方那一条确认（`slot` + `summary` + `notices`）：这一批的共同参数一行 + 「取消」/「生成 N 段」，不画标题问话、不画镜头。
// 参数、提示词、参考只住在画布节点上，每一个字都读节点此刻的样子（`SpendCardShotFacts` 由宿主钩子从节点现读）；想改点那一行去节点里改（设计系统 §1.0）。
//
// 为什么单独一层：这是**钱**的确认，每一句话（几段、哪一镜没发出去、为什么、下一步）都必须能追到产地。住在组件里只能靠
// 截图证明，住在这里能逐条单测。三种样子只由事实决定：
//   · 有镜正在交给画布（`handing_over`）→ 「正在发出 k/N 段」，动作行只说怎么停；
//   · 有镜没发出去 / 结果不确定，或者一段能发的都没有、却有本机判得出发不出去的 → 确认条说「镜 N 没有发出去」+「先不发了 / 再试一次」，原因只写在那一镜自己那一行（2026-11-16 起条上不重复）；
//   · 其余 → 等人决定：「生成」/「生成 N 段」/「生成剩下 N 段」。
// 钱：这一下一共多少写在主按钮上（`spendCardConfirm`：「生成 3 段 · 约 9 积分」），只写这一处；逐镜价不同、或混有算不出的，再由折叠明细逐镜说。
// 带两格的卡（没定过默认视频模型的新装的人，`starter`）没有折叠明细：两格各写整批多少钱给他比，按钮左边写从谁的账户扣、还剩多少。
// 折叠明细统一一条规则（已知镜价不同、或混有算不出价的镜时出现；已知印「约」，未知印 —，底行经 `sumPricesByUnit` + `priceTotalsText` 印仅含已知项的小计，混有未知项时仍写「约」（只有已知项本身是下限口径才写「至少」）并接「另有 N 项没有价格」，不写成总价；全未知整块不出）。
import type { PriceTotals } from '../../../../electron/shared/contracts/vendorPriceTotals'
import type { GenerationHandOverFailure, PendingSpendConfirm, PendingSpendShot } from '../../../desktop/productionRunBridgeTypes'
import { priceTotalsText, printableQuote, sendCostPrinted } from '../../generationCanvas/spend/sendCostFormat'
import type { InterventionData } from './agentPanelV4Types'
import {
  spendCardAccount, spendCardConfirm, spendCardTierChoice, spendCardTierNote, spendCardTierSummary, spendCardTotals,
  type SpendCardMoneyOptions, type SpendCardMoneyShot, type SpendCardTierChoice,
} from './spendCardMoney'
import { formatSeconds } from '../../generation/list/generationListMediaFacts'
import { filmConfirmLabel, filmNotices, type FilmOffer } from './remakeSpendCard'
import { handOverFailureText } from './spendCardFailure'

type Translate = (key: string, options?: Record<string, unknown>) => string

/** 一镜此刻在节点上的样子（宿主钩子从画布节点现读，卡不存副本）。 */
export type SpendCardShotFacts = SpendCardMoneyShot & Readonly<{
  /** 节点在画布上（画布还没载入完时按「在」算：不知道就不说已删除）。 */
  present: boolean
  /** 卡上怎么称呼这一镜：和指向元素标题行同一个名字（分镜号「镜 02」；没有分镜号就是「镜头 N」）。 */
  shotRef: string
  /** 摘要那几样（`nodePointerSummaryFacts`：模型显示名、比例、时长秒、清晰度）。 */
  model: string
  aspect: string | null
  durationSec: number | null
  resolution: string | null
  /** 节点此刻选的模型身份（「Nomi 选的」判据：它就是 Agent 起草时选的那个）。 */
  selected: Readonly<{ providerId: string; modelId: string }> | null
  /** 本机预检（`handOverPrecheck`）判得出这一镜此刻交不出去：原因。只对还没决定的镜有意义。 */
  blocked?: GenerationHandOverFailure
  /** 他在拆解表里说了这一镜「不拍了」（`isDroppedShot`）。 */
  dropped?: boolean
}>

export type SpendCardView = Readonly<{
  /** 卡上一下动作在路上（按下即置灰，第二下不进）。 */
  busy: boolean
  /** 点了「取消」、宿主还没停稳。 */
  stopping: boolean
  /** 这一批是照一条片子拍的那几镜（或给它们画的图）：按钮和说明行按那条片子说。 */
  film?: FilmOffer | null
  /** 节点刚改过、新价还没回来（最多 `PRICE_HOLD_MS`）：卡上写的还是上一次的数。 */
  repricing?: boolean
}>

export type SpendCardPointer = Readonly<{
  shotId: string
  /** 还没落到画布上的那一镜是空串（指向元素画中性占位、不可点）。 */
  nodeId: string
  shotRef: string
  /** 宿主说了删（制作脱离记录）、节点也不在画布上了：指向元素「已删除」。 */
  removed: boolean
  /** 指向元素状态条上那一个词：这一镜这一次没成 / 现在交不出去。 */
  hostFailure?: string
  /** 失败态里还未发出的那一镜，本次出价的状态词。 */
  hostStatus?: string
  /** 这一镜为什么没发出去 / 发不出去 / 待核对（那一行第二行印它，读屏也念）。 */
  outcome?: string
  /** 行尾那颗小钮：「不生成 ×」（还没决定的，悬停 / 聚焦才露）/「恢复」（去掉了的，常驻）/ 没有。 */
  exclusion: 'exclude' | 'restore' | null
  /** 这一镜和这一批共同值不一样的那几项（「9:16 · 5s」）；都一样时缺席——每行都一样的事只在确认条上说一次。 */
  note?: string
  /** `note` 开头的型号名（挤的时候只让它）。 */
  noteModel?: string
}>

/** 主按钮这一下要交的那几条节点，和它们一共多少（卡上写着的就是这个数）。 */
export type SpendCardAsk = Readonly<{ nodeIds: readonly string[]; totals: PriceTotals }>

export type SpendCardNotice = Readonly<{
  tone: 'danger' | 'neutral'
  text: string
  detail?: string
  /** 这一行当场能办掉：把 `sources` 那几张图接成 `targets` 那几镜的参考。 */
  act?: Readonly<{ label: string; targets: readonly string[]; sources: readonly string[] }>
}>

/** 主按钮那一下做什么（宿主照它接线；卡上那颗按钮的字也是它定的）。 */
type SpendCardPrimary =
  | Readonly<{ kind: 'generate'; shotIds: readonly string[] }>
  | Readonly<{ kind: 'retry'; shotIds: readonly string[] }>
  | Readonly<{ kind: 'locate'; nodeId: string; label: string }>
  /** 余额不够：去那一家的账户页充值。 */
  | Readonly<{ kind: 'topUp'; vendorKey: string; url: string }>
  | Readonly<{ kind: 'none' }>

export type SpendCardModel = Readonly<{
  slot: InterventionData
  /** 对话里那一组：这一次出价的每一镜，一行一个（按计划顺序）。 */
  pointers: readonly SpendCardPointer[]
  /** 确认条第一行：这一批要交的那几镜都一样的参数（模型 · 比例 · 清晰度 · 时长）。只在等人决定时有。 */
  summary?: string
  /** 480p / 720p 两格。只有没定过默认视频模型的新装的人、这一批里又有没点过名的视频时才有。 */
  tier?: SpendCardTierChoice
  asking?: SpendCardAsk
  notices: readonly SpendCardNotice[]
  primary: SpendCardPrimary
}>

type Role = 'sendable' | 'blocked' | 'absent' | 'excluded' | 'deleted' | 'taken' | 'sending' | 'sent' | 'unclear' | 'notSent'

type Entry = Readonly<{ shot: PendingSpendShot; facts: SpendCardShotFacts; role: Role }>

/** 这一镜在这一次出价里此刻是哪一种（只看宿主的结局 + 节点在不在 + 本机预检）。 */
function roleOf(shot: PendingSpendShot, facts: SpendCardShotFacts): Role {
  // 拆解表里说了「不拍了」、宿主那本账还没跟上的一瞬：已经是去掉了，不当成要处理的那一镜。
  if (facts.dropped && facts.present && (shot.offer === 'undecided' || shot.offer === 'not_sent')) return 'excluded'
  switch (shot.offer) {
    case 'removed': return facts.present ? 'excluded' : 'deleted'
    case 'taken_by_canvas': return 'taken'
    case 'handing_over': return 'sending'
    case 'sent': return 'sent'
    case 'unknown': return 'unclear'
    // 节点已经不在画布上：再试也交不出去，不当成要处理的那一镜（宿主随后记成脱离）。
    case 'not_sent': return facts.present && shot.nodeId ? 'notSent' : 'absent'
    case 'undecided': return !shot.nodeId || !facts.present ? 'absent' : facts.blocked ? 'blocked' : 'sendable'
  }
}

const BRAKE_COPY = {
  'retry-limit': 'agentPanelV4.brakeRetry.title',
  'out-of-plan': 'agentPanelV4.brakeOutOfPlan.title',
  stopped: 'agentPanelV4.brakeStopped.title',
} as const

/** 这一叠说「视频 · 段」还是「图片 · 张」：有视频就说视频（标题、页脚、「生成剩下」、停下那一句都读它）。 */
function spendCardSaysVideo(shots: readonly Pick<PendingSpendShot, 'kind'>[]): boolean {
  return shots.some((shot) => shot.kind === 'video')
}

/**
 * 点了「取消」之后那一句（卡这时已经关了，它是唯一说这件事的地方）：宿主数着交出去几段、没发几段，只说事实。
 * 一段都没剩（取消落在最后一段交出去之后）就照实说它们都已经发出去、会照常生成——不说「已停下」。
 */
export function spendCardStoppedMessage(
  shots: readonly Pick<PendingSpendShot, 'kind'>[],
  stopped: Readonly<{ sent: number; notSent: number }>,
  t: Translate,
): string {
  const video = spendCardSaysVideo(shots)
  // 一段都还没交出去（按了「生成」立刻「取消」，取消先到）：「发出了 0 段」是一句没有信息的话，照实说没发出去。
  if (stopped.sent === 0 && stopped.notSent > 0) {
    return t(video ? 'agentPanelV4.spendBatchNoneSentVideo' : 'agentPanelV4.spendBatchNoneSentImage', { count: stopped.notSent })
  }
  if (stopped.notSent > 0) {
    return t(video ? 'agentPanelV4.spendBatchStoppedVideo' : 'agentPanelV4.spendBatchStoppedImage', { sent: stopped.sent, count: stopped.notSent, total: stopped.sent + stopped.notSent })
  }
  return t(video ? 'agentPanelV4.spendBatchAllSentVideo' : 'agentPanelV4.spendBatchAllSentImage', { sent: stopped.sent, count: stopped.sent })
}

const join = (parts: ReadonlyArray<string | null | undefined | false>, separator = ' · '): string =>
  parts.filter((part): part is string => Boolean(part)).join(separator)

/**
 * 参数那一行的拼法（SpendAskSplit 板 ask.params「Seedance 2（Nomi 选的）· 16:9」）：前一段以全角右括号收尾时，
 * 括号自带的留白已经够了，分隔点前不再加空格，否则读成「）  · 」一段空隙。
 */
const joinParams = (parts: ReadonlyArray<string | null | undefined | false>): string =>
  parts.filter((part): part is string => Boolean(part)).reduce((line, part) => (line ? `${line}${line.endsWith('）') ? '· ' : ' · '}${part}` : part), '')

function distinct<T>(values: readonly T[]): T[] {
  return [...new Set(values)]
}

type Dimension = 'model' | 'aspect' | 'resolution' | 'duration'
const DIMENSIONS: readonly Dimension[] = ['model', 'aspect', 'resolution', 'duration']

const dimensionValue = (fact: SpendCardShotFacts, dimension: Dimension): string =>
  dimension === 'duration' ? (fact.durationSec ? String(fact.durationSec) : '') : (fact[dimension] ?? '')

/** 这一批里哪几项逐镜不同（只看要交的那几镜）。 */
function differingDimensions(facts: readonly SpendCardShotFacts[]): ReadonlySet<Dimension> {
  return new Set(DIMENSIONS.filter((dimension) => distinct(facts.map((fact) => dimensionValue(fact, dimension))).length > 1))
}

const modelText = (model: string, pickedByNomi: boolean, t: Translate): string => (model && pickedByNomi
  ? t('agentPanelV4.spendCard.summaryPickedModel', { model, picked: t('agentPanelV4.spendParamsModelPicked') })
  : model)

/**
 * 确认条第一行（板 2026-11-15 ask.params）：这一批都一样的那几项——模型（Nomi 选的）· 比例 · 清晰度 · 时长；
 * 逐镜不同的那一项不写在这里（它回到各自那一行第二行，见 `spendCardShotNote`），不拆成「×2 · ×1」。
 * 时长说的是每一段多长（多段时「每段 8s」），不加总：加总不是哪一镜的参数。
 */
export function spendCardCommonParams(facts: readonly SpendCardShotFacts[], t: Translate, pickedByNomi = false): string | undefined {
  const first = facts[0]
  if (!first) return undefined
  const differing = differingDimensions(facts)
  const keep = (dimension: Dimension): boolean => !differing.has(dimension)
  const seconds = keep('duration') && first.durationSec ? formatSeconds(first.durationSec) : null
  const line = joinParams([
    keep('model') ? modelText(first.model, pickedByNomi, t) : null,
    keep('aspect') ? first.aspect : null,
    keep('resolution') ? first.resolution : null,
    seconds ? (facts.length > 1 ? t('agentPanelV4.spendCard.perShotSeconds', { value: seconds }) : seconds) : null,
  ])
  return line || undefined
}

/** 这一镜那一行第二行：和这一批共同值不一样的那几项（只写这一镜自己的值）；都一样就没有。 */
function spendCardShotNote(fact: SpendCardShotFacts, differing: ReadonlySet<Dimension>, t: Translate, pickedByNomi = false): string | undefined {
  const line = joinParams([
    differing.has('model') ? modelText(fact.model, pickedByNomi, t) : null,
    differing.has('aspect') ? (fact.aspect ?? t('agentPanelV4.spendCard.summaryAuto')) : null,
    differing.has('resolution') ? fact.resolution : null,
    differing.has('duration') && fact.durationSec ? formatSeconds(fact.durationSec) : null,
  ])
  return line || undefined
}

/** 主按钮说做什么：几段（带两格的卡说几条）；有一部分已经在画布上单独出了，就说剩下几段。一段都交不出去时只说「生成」，不印「全部生成（0）」。 */
function confirmAction(ask: { count: number; single: boolean; remaining: boolean; video: boolean; tiered: boolean }, t: Translate): string {
  const { count, remaining, video } = ask
  if (ask.tiered) return t(remaining ? 'agentPanelV4.spendCard.tier.generateRest' : 'agentPanelV4.spendCard.tier.generate', { count })
  if (ask.single || count === 0) return t('agentPanelV4.spendCard.generate')
  if (remaining) return t(video ? 'agentPanelV4.spendConfirmRemainingVideo' : 'agentPanelV4.spendConfirmRemainingImage', { count })
  return t(video ? 'agentPanelV4.spendCard.generateAll' : 'agentPanelV4.spendCard.generateAllImage', { count })
}

// 已过期的出价需要用户点名重新确认，不能借同一卡上其他镜的重试一起交出去。
const needsRequote = (entry: Entry): boolean => entry.role === 'notSent' && entry.shot.failure?.code === 'generation_requote_required'

function entriesOf(shots: readonly PendingSpendShot[], facts: readonly SpendCardShotFacts[]): Entry[] {
  return shots.map((shot, index) => ({ shot, facts: facts[index]!, role: roleOf(shot, facts[index]!) }))
    .filter((entry) => Boolean(entry.facts))
}

// 动作、金额、余额都跟同一组能重试的镜走。不连带未决定的镜，也不借机重新交过期出价。
function retryOffer(entries: readonly Entry[]) {
  return entries.filter((entry) => entry.role === 'notSent' && !needsRequote(entry) && entry.shot.failure?.kind !== 'parameter_rejected')
}

function billedEntries(shots: readonly PendingSpendShot[], facts: readonly SpendCardShotFacts[]) {
  const entries = entriesOf(shots, facts)
  const retry = retryOffer(entries)
  return retry.length ? retry : entries.filter((entry) => entry.role === 'sendable')
}

export function spendCardBatchNodeIds(shots: readonly PendingSpendShot[], facts: readonly SpendCardShotFacts[]): string[] {
  return billedEntries(shots, facts).map(({ shot }) => shot.nodeId!)
}

export function spendCardPayeeKey(shots: readonly PendingSpendShot[], facts: readonly SpendCardShotFacts[]): string | undefined {
  if (!facts.some((fact) => fact.starter)) return undefined
  const billed = billedEntries(shots, facts)
  const vendors = new Set(billed.flatMap((entry) => entry.facts.vendorKey ? [entry.facts.vendorKey] : []))
  return vendors.size === 1 ? [...vendors][0] : undefined
}

/** 失败时条上那一段：标题、主按钮（原因写在没成的那一行，条上不重复）。 */
function attentionView(attention: Entry, entries: readonly Entry[], t: Translate): Readonly<{ title: string; primary: SpendCardPrimary; confirmLabel: string; retryFacts?: readonly SpendCardShotFacts[] }> {
  const shot = attention.facts.shotRef
  const locate = (label: string): SpendCardPrimary => ({ kind: 'locate', nodeId: attention.shot.nodeId ?? '', label })
  if (attention.role === 'unclear') {
    // 结果未知：可能已经扣费，不说没花钱；下一步是去节点上核对，不是再发一次（钱可能已经花了）。
    return { title: t('agentPanelV4.spendCard.failedTitle.unclear', { shot }), primary: locate(shot), confirmLabel: t('agentPanelV4.spendCard.goCheck', { shot }) }
  }
  const failure: GenerationHandOverFailure = (attention.role === 'blocked' ? attention.facts.blocked : attention.shot.failure) ?? { kind: 'not_sent', code: 'not_sent' }
  if (attention.role === 'blocked') {
    // 还没按就判得出发不出去：参数那一类去节点里改，节点在忙 / 要核对那一类去节点上看。
    const label = failure.kind === 'parameter_rejected' ? t('agentPanelV4.spendCard.goEdit', { shot }) : t('agentPanelV4.spendCard.goCheck', { shot })
    return { title: t('agentPanelV4.spendCard.failedTitle.blocked', { shot }), primary: locate(shot), confirmLabel: label }
  }
  if (needsRequote(attention)) {
    return { title: t('agentPanelV4.spendCard.failedTitle.notSent', { shot }), primary: locate(shot), confirmLabel: t('agentPanelV4.spendCard.goCheck', { shot }) }
  }
  if (failure.kind === 'parameter_rejected') {
    return { title: t('agentPanelV4.spendCard.failedTitle.rejected', { shot }), primary: locate(shot), confirmLabel: t('agentPanelV4.spendCard.goEdit', { shot }) }
  }
  // 没发出去（没花钱）：「再试一次」只重发没发出去的那几镜（不连带还没决定的）。
  const retry = retryOffer(entries)
  return {
    title: t('agentPanelV4.spendCard.failedTitle.notSent', { shot }),
    primary: { kind: 'retry', shotIds: retry.map((entry) => entry.shot.shotId) },
    confirmLabel: t('agentPanelV4.spendCard.retry'),
    retryFacts: retry.map((entry) => entry.facts),
  }
}

/**
 * 卡上要画的一切。`facts` 与 `pending.shots` 一一对应（宿主钩子从节点现读）。`undefined` = 这一次出价没有能摆的镜。
 */
export function projectSpendCard(
  pending: PendingSpendConfirm,
  facts: readonly SpendCardShotFacts[],
  view: SpendCardView,
  t: Translate,
  /**
   * 逐镜价怎么印：和发送键同一个出口（`sendCostPrinted`），跟着界面语言与用户在发送键上选的单位走。
   * 必填：漏传不会报错，只会悄悄按某个默认语言 / 单位印，和键上那一格对不上。
   */
  options: SpendCardMoneyOptions,
): SpendCardModel | undefined {
  const entries = entriesOf(pending.shots, facts).sort((a, b) => a.shot.index - b.shot.index)
  if (entries.length === 0) return undefined
  const single = entries.length === 1
  const has = (role: Role) => entries.some((entry) => entry.role === role)
  const pick = (...roles: Role[]) => entries.filter((entry) => roles.includes(entry.role))
  const sendable = pick('sendable')
  const sending = has('sending')
  // 「Nomi 选的」只说这一下要交的那几镜（还没决定、节点在画布上）。
  const about = pick('sendable', 'blocked')
  const pickedByNomi = about.length > 0 && about.every((entry) => entry.facts.selected
    && entry.facts.selected.providerId === entry.shot.draftedModel.providerId
    && entry.facts.selected.modelId === entry.shot.draftedModel.modelId)
  // 逐镜不同的那几项只看主按钮这一下要交的那几镜（和确认条上的共同参数同一个集合）。
  const asking = sendable.map((entry) => entry.facts)
  const differing = differingDimensions(asking)
  const money = view.repricing ? { ...options, repricing: true } : options
  const tier = spendCardTierChoice(asking, money, t)
  // 失败时的确认条：没发出去 / 结果不确定的那一镜；一段能发的都没有时，本机判得出发不出去的那一镜也是（有能发的时它只占一行说明）。
  const attention = sending ? undefined : entries.find((entry) => (entry.role === 'notSent' && !needsRequote(entry))
    || entry.role === 'unclear' || (entry.role === 'blocked' && sendable.length === 0)) ?? entries.find(needsRequote)
  const saysVideo = spendCardSaysVideo(sendable.length ? sendable.map((entry) => entry.shot) : entries.map((entry) => entry.shot))
  const brake = pending.brake ? { summary: t(BRAKE_COPY[pending.brake.reason]) } : {}
  // 那一行第二行的原因（和确认条上那一句同一个产地）：没发出去 / 参数被拒 / 现在发不出去 / 待核对。
  const outcomeOf = (entry: Entry): string | undefined => {
    if (entry.role === 'unclear') return t('agentPanelV4.spendCard.failure.unclear')
    if (entry.role === 'notSent') return handOverFailureText(entry.shot.failure ?? { kind: 'not_sent', code: 'not_sent' }, t)
    if (entry.role === 'blocked' && entry.facts.blocked) return handOverFailureText(entry.facts.blocked, t)
    return undefined
  }

  const pointers: SpendCardPointer[] = entries.map((entry) => {
    const outcome = outcomeOf(entry)
    const note = entry.role !== 'sendable' ? undefined
      : tier ? spendCardTierNote(entry.facts, asking, t)
        : differing.size ? spendCardShotNote(entry.facts, differing, t, pickedByNomi) : undefined
    return {
      shotId: entry.shot.shotId,
      nodeId: entry.shot.nodeId ?? '',
      shotRef: entry.facts.shotRef,
      removed: entry.role === 'deleted',
      ...(entry.role === 'blocked' ? { hostFailure: t('agentPanelV4.spendCard.pointerCannotSend') }
        : entry.role === 'notSent' ? { hostFailure: t('agentPanelV4.spendCard.pointerFailed') }
          : entry.role === 'unclear' ? { hostFailure: t('agentPanelV4.spendCard.pointerUnclear') } : {}),
      ...(outcome ? { outcome } : {}),
      ...(attention && (entry.role === 'sendable' || entry.role === 'blocked') ? { hostStatus: t('agentPanelV4.spendCard.pointerNotSentYet') } : {}),
      // 「不生成 ×」只在多段、还没在交的时候（只有一段时「不生成」就是「取消」）；去掉了的那一镜常驻「恢复」。
      exclusion: single || sending ? null
        : entry.role === 'sendable' || entry.role === 'blocked' ? 'exclude'
          : entry.role === 'excluded' ? 'restore' : null,
      ...(note ? { note } : {}),
      ...(note && tier && note.startsWith(`${entry.facts.model} · `) ? { noteModel: entry.facts.model } : {}),
    }
  })

  if (sending) {
    // 交给画布之后还有镜在交：确认条只剩一行「正在发出 k/N 段」+「取消」（板 2026-11-15 ask.sending），不画标题。
    // k = 已经落定的 + 正在交的这一段。
    const inFlight = pick('sending', 'sent', 'unclear', 'notSent')
    const settled = inFlight.filter((entry) => entry.role !== 'sending').length
    const total = inFlight.length
    const progressKey = saysVideo ? 'agentPanelV4.spendBatchProgressVideo' : 'agentPanelV4.spendBatchProgressImage'
    return {
      slot: Object.freeze({
        kind: 'spend' as const,
        title: '',
        ...brake,
        progress: { hint: view.stopping ? t('agentPanelV4.spendBatchStopping') : t(progressKey, { current: Math.min(total, settled + 1), total }) },
      }),
      pointers, notices: [], primary: { kind: 'none' },
    }
  }

  const funding = (items: readonly SpendCardShotFacts[]) => {
    const account = spendCardAccount(items, money, t)
    const topUp = account?.short && options.payee?.topUpUrl ? { vendorKey: options.payee.vendorKey, url: options.payee.topUpUrl } : undefined
    return { account, topUp }
  }

  const showFailure = (failed: Entry): SpendCardModel => {
    const shown = attentionView(failed, entries, t)
    const dismissLabel = t('agentPanelV4.spendCard.decline')
    const retryEmpty = shown.primary.kind === 'retry' && shown.primary.shotIds.length === 0
    // 重试时参数可能已改，按这次会交的镜头重新报。等新价时不把暂留的旧数当成新价。
    const next = shown.retryFacts
    const waiting = Boolean(next && view.repricing)
    const { account, topUp } = funding(next && !waiting ? next : [])
    const confirm = next && !waiting ? spendCardConfirm(shown.confirmLabel, next, false, money, t).label : shown.confirmLabel
    // 失败行要留给原因；几镜档位不同，就把各自的档位留在这条摘要里。
    const summary = next && join([
      spendCardCommonParams(next, t),
      ...(differingDimensions(next).has('resolution') ? next.map((fact) => fact.resolution && join([fact.shotRef, fact.resolution], ' ')) : []),
    ])
    // 原因只说一遍（用户 2026-11-16）：写在没成的那一行第二行（`outcome`），条上不再摆一行红字原因。
    return {
      slot: Object.freeze({
        kind: 'spend' as const,
        title: shown.title,
        ...brake,
        failed: true as const,
        dismissLabel,
        ...(account ? { account } : {}),
        confirmLabel: topUp ? t('generationCommon.composer.sendCostLowBalance.topUp') : confirm,
        ...(topUp ? { confirmIcon: 'external' as const } : {}),
        ...(shown.primary.kind === 'locate' ? { confirmIcon: 'locate' as const } : {}),
        ...(view.busy || retryEmpty || waiting ? { actionsDisabled: true as const } : {}),
      }),
      pointers, ...(summary ? { summary } : {}),
      // 只在旧卡需要收回时解释操作。还有别的镜可重试或待决定，不引导用户关整张卡。
      notices: needsRequote(failed) && !entries.some((entry) => entry.shot.offer === 'undecided')
        ? [{ tone: 'neutral', text: t('agentPanelV4.spendCard.reconfirmAfterDismiss', { dismissLabel }) }]
        : [],
      primary: topUp ? { kind: 'topUp', ...topUp } : shown.primary,
    }
  }
  if (attention) return showFailure(attention)

  // 等人决定。N = 主按钮这一下会交出去的段数（去掉的、被删的、节点上已经点过 ↑ 的、本机判得出发不出去的都不算）。
  const count = sendable.length
  const asked = count + pick('blocked', 'absent').filter((entry) => entry.shot.offer === 'undecided').length
  // 节点上点过 ↑ 的（画布接走了）或早先交出去的：卡上剩下的就说「生成剩下 N 段」（板 card.generate）。
  const remaining = has('taken') || has('sent') || has('unclear')
  const film = view.film ?? undefined
  const action = (film && filmConfirmLabel(film, sendable.map((entry) => entry.shot.nodeId!), t))
    ?? confirmAction({ count, single, remaining, video: saysVideo, tiered: Boolean(tier) }, t)
  const { account, topUp } = funding(asking)
  const confirm = spendCardConfirm(action, asking, Boolean(tier), money, t)
  // 钱（统一部分报价规则，与批量条 / 确认卡共用 `sumPricesByUnit` + `priceTotalsText`）：
  // 已知镜价不同、或混有算不出价的镜时折叠明细印每镜价 + 仅含已知项的小计（不写成总价）；全未知（无已知价）整块不印。
  // 每镜已知那一格就是这一镜发送键上印的那一格（同一个出口 `sendCostPrinted`，逐字相同）；「同价」按印出来的字比。
  // 本机跑（`kind: 'local'`）已知不要钱，原样交给 `sumPricesByUnit` 跳过（不计入 `unknownCount` 也不算成 0）。
  const printed = sendable.map((entry) => {
    const quote = printableQuote(entry.facts.price)
    return quote ? sendCostPrinted(quote, options.locale, options.unit, t) : null
  })
  const known = printed.filter((item): item is NonNullable<typeof item> => item !== null)
  const totals = spendCardTotals(asking)
  const uniformKnown = known.length > 0 && known.every((item) => item.text === known[0]!.text && item.unit === known[0]!.unit)
  const showPerItem = !tier && totals.subtotals.length >= 1 && (totals.unknownCount > 0 || !uniformKnown)
  const subtotalPrinted = showPerItem
    ? priceTotalsText({ ...totals, unknownCount: 0 }, options.locale, options.unit, t)
    : null
  const notices: SpendCardNotice[] = []
  for (const entry of pick('blocked')) {
    notices.push({ tone: 'danger', text: t('agentPanelV4.spendCard.blockedNotice', { shot: entry.facts.shotRef, reason: handOverFailureText(entry.facts.blocked!, t) }) })
  }
  if (film) {
    notices.push(...filmNotices(film, sendable.map((entry) => ({
      nodeId: entry.shot.nodeId!,
      price: { vendorKey: entry.facts.vendorKey ?? entry.facts.selected?.providerId ?? '', price: entry.facts.price },
    })), t, options))
  }
  const summary = tier ? spendCardTierSummary(asking, t) : spendCardCommonParams(asking, t, pickedByNomi)
  return {
    slot: Object.freeze({
      kind: 'spend' as const,
      spendConfirmationId: pending.quoteId,
      // 等人决定时不画标题问话（板 2026-11-15 ask.title）：按钮已经说了要做什么、几段。一段都不剩要交的才说那一句（现行「没有要生成的了」）。
      title: asked > 0 ? '' : t('agentPanelV4.spendCard.titleNothing'),
      ...brake,
      ...(subtotalPrinted && subtotalPrinted.amount !== null
        ? {
          price: {
            perItemLabel: t('agentPanelV4.spendParamsPerItem'),
            perItem: sendable.map((entry, index) => {
              const item = printed[index]
              return {
                label: join([entry.facts.shotRef, entry.facts.model, entry.facts.aspect, entry.facts.durationSec ? formatSeconds(entry.facts.durationSec) : null]),
                amount: item ? item.text : '—',
                unit: item ? item.unit : ('none' as const),
              }
            }),
            subtotal: {
              label: t('generationCommon.batchPlan.estCost'),
              amount: subtotalPrinted.amount,
            },
            ...(totals.unknownCount > 0
              ? { summary: t('agentPanelV4.spendPriceUnknownMore', { count: totals.unknownCount }) }
              : {}),
          },
        }
        : {}),
      ...(account ? { account } : {}),
      confirmLabel: topUp ? t('generationCommon.composer.sendCostLowBalance.topUp') : confirm.label,
      ...(confirm.reserve ? { confirmReserve: confirm.reserve } : {}),
      ...(topUp ? { confirmIcon: 'external' as const } : {}),
      // 带两格的卡：刚改过、价还没回来的那一瞬不让按——按下去扣的不是此刻写着的那个数。
      ...(view.busy || count === 0 || (tier && view.repricing) ? { actionsDisabled: true as const } : {}),
    }),
    pointers, ...(summary ? { summary } : {}), ...(tier ? { tier, asking: { nodeIds: sendable.map((entry) => entry.shot.nodeId ?? ''), totals } } : {}), notices,
    primary: topUp ? { kind: 'topUp', ...topUp } : { kind: 'generate', shotIds: sendable.map((entry) => entry.shot.shotId) },
  }
}
