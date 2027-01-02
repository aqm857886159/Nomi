import { dropKindFromFile } from '../../generationCanvas/model/nodeAssetDrop'
import { numberPromptReferences } from '../../assets/promptMentions'
import { capabilitySupportsUndo } from '../../../../electron/shared/agentCapabilities/registry'
import { isCurrentShotWrite } from '../../../../electron/shared/agentCapabilities/isShotWrite'
import { maskResidentSensitiveText, redactResidentSensitiveText } from '../resident/residentToolText'
import { isReadOnlyToolName, undoSurfaceOf } from '../resident/residentToolDisplay'
import { parseQuestionSheet } from '../v4/agentPanelV4Question'
// Agent lane · 视图投影（纯函数，唯一 owner）
//
// **这一层最重要的一句话是「它不排序」。**
// 今天 `agentPanelV4Projection.sortedItems()` 拿 `createdAt` 加数组下标排一遍，因为宿主
// 那边的记录本来就没有可信顺序（实核：同回合 8 条工具的 `createdAt` 去重后只有 1 个值，
// 助手条目比它们早 107 秒——按它重排会**造出一个假顺序**）。新通路里顺序是 pi 转录记下来的，
// 主进程按走序赋 `sequence`，这里只按 `sequence` 走一遍（方案 §2.2 不变量 I1）。
//
// 三条硬规则，逐条对应一个今天存在的毛病：
//   · **不排序** → 删掉 `sortedItems()` 那把假尺子。
//   · **不 join 第二真相** → 删掉 `agentPanelV4PendingTools`（它自陈存在理由 = 宿主没有
//     运行中工具记录）；运行中状态直接来自 `LanePart.running`。
//   · **不缓存正文** → 删掉 `residentToolProjection` 往 localStorage 写工具正文那条路
//     （清浏览器存储 = 历史收据正文静默清空）。
//
// 输出是**现有的** `V4FlowItem[]` 与 `ContextUsage`——v4 的 8 个积木一行不改，它们只是
// 终于按发生顺序出现。
import type {
  LaneApprovalNote,
  LaneCanvasReference,
  LaneContextUsage,
  LaneMetric,
  LanePart,
  LanePendingApproval,
  LaneProjection,
  LaneQueuedMessage,
  LaneRetry,
} from '../../../../electron/shared/agentLane/laneContracts'
import {
  LANE_APPROVAL_NOTE_TYPE,
  isLaneApprovalNote,
  laneApprovalWasRefused,
  laneToolMetaOf,
  laneToolTextOf,
} from '../../../../electron/shared/agentLane/laneContracts'
import { LANE_WINDOWS_CODING_TOOL_NAMES } from '../../../../electron/shared/agentLane/laneToolGroupNames'
import { handEditReason, type LaneToolPublicFailure } from '../../../../electron/shared/agentLane/laneToolFailureEnvelope'
import type { AssistantFailureFacts } from './laneCommandFailure'
import type { V4InterventionSource } from '../v4/agentPanelV4Intervention'
import { resolveModelToolCapabilityId } from '../../../../electron/shared/agentCapabilities/modelFacingToolRegistry'
import { actionFamilyForCapability } from '../v4/agentPanelV4ActionFamily'
import type {
  ContextUsage,
  ToolReceipt,
  V4Chip,
  V4FlowItem,
  V4ToolStatus,
} from '../v4/agentPanelV4Types'

/**
 * 可见文字**全部**由调用方给（R15：不许在这一层长出硬编码 UI 文案）。
 * 这不只是合规——工具的人话名字本来就该和收据、任务卡、介入槽共用同一份词表
 * （`agentPanelV4Labels.ts`），在这里另起一份就是 R14.1 要横扫的「同一语义两份定义」。
 */
export interface LaneViewModelLabels {
  /** 工具别名 → 人话动词 + 对象（「读取文稿」）。 */
  toolLabel(toolName: string, args: unknown): string
  toolSummary(toolName: string, args: unknown): string | undefined
  /**
   * 失败 → 面板该印的那段字。
   *
   * `failure` 在时按 `code` 查本地词条（C5 的正路）；缺席（冷读的旧转录、原生工具抛的错）返回 undefined。
   * **不许把模型正文当文案印出去**：那段字是英文、第三人称、还带 `Next:` 指令。
   */
  toolFailure(text: string, failure?: LaneToolPublicFailure): string | undefined
  /**
   * 助手回合带回来的服务商报文 → 面板那一行红字。**原文不进界面**（可能是整段 JSON、带内部分类标记）：
   * 调用方按失败分类给人话 + 下一步，认不出就说「没见过的错误」。
   */
  assistantFailure(text: string, facts?: AssistantFailureFacts): string
  /** 错误已被自动重试化解（同一回合后面接上了成功的回复）时，取代红卡的那一行灰字。 */
  assistantRecovered: string
  /** 失败的展开体：摘要 + 结构化字段（哪个字段、期望什么类型、合法值）。 */
  toolFailureDetail(failure: LaneToolPublicFailure): string
  /** 思考行左侧那个词。 */
  thinkingLabel: string
  /** 数字格式化：token 数、金额。缺省不印，不是印 0。 */
  formatTokens(value: number): string
  formatCost(usd: number): string
  /** 历史里那条用户消息挂过的附件，文件现在解不出来时签上写的那句（「附件不可用」）。 */
  attachmentUnavailable: string
  /**
   * 反问答完之后那一行收据的头两个字（「已回答」）。
   *
   * 为什么它不是 `toolStatus` 那张表里的一个词：协议上这一次确实是一次 `output-denied`
   * ——lane 只有准 / 不准两个答复，带话的那一支是今天唯一能把一句话原样送回模型的路
   * （`laneClient.deny` 的注释）。但**用户没有拒绝任何东西，他回答了一个问题**。
   * 在状态词表里加第八个词会让 `V4ToolStatus` 偏离它登记在案的外部参照（AI Elements 七态，
   * `vocabularies-baseline.json:1449`）；而在这里换一句话，说的正是这一行实际发生的事。
   */
  answered: string
  /** 他按了停、软件关了：那一步没走完，不是失败，也不是他拒绝了。行尾写这个词。 */
  interrupted: string
  rereadAfterHandEdit: string
  /**
   * 技能 key → 用户在技能库里看到的那个名字。
   *
   * **不给默认值、也不在这一层猜**：技能叫什么由技能库单点持有（`skillDisplayTitle`，
   * `/` 菜单与技能库画廊读的也是它），这一层没有那份目录。查不到时说什么由调用方决定
   * （今天是原样印 key——「有这么个技能、但它现在不在这台机器上」是真话，
   * 凭空隐藏那颗 chip 才是把用户做过的操作抹掉）。
   */
  skillLabel(skillKey: string): string
  /**
   * 技能 key → 它的封面 / 预览。和 `skillLabel` 同一份目录、同一个查不到的处置：
   * 没有就不给，chip 落到 `SkillMedia` 自己的图标占位，**不画一个假的色块**。
   * 这一层同样不持有技能目录，所以由调用方喂。缺席（设计实验室、单测）= 没有封面。
   */
  skillMedia?(skillKey: string): { cover?: string; preview?: { url: string; type: 'image' | 'video' } } | undefined
  /** Key by sent reference, not by card: a conversation may cite several versions of the same card. */
  canvasMedia?: ReadonlyMap<LaneCanvasReference, string | null>
}

/** 三类各占百分之几：加起来必须正好等于圈上那个数，所以零头给零头最大的那几类。 */
function partShares(parts: NonNullable<LaneContextUsage['parts']>, percent: number): NonNullable<ContextUsage['parts']> {
  const total = parts.film + parts.talk + parts.other
  const exact = [parts.film, parts.talk, parts.other].map((tokens) => (total > 0 ? (tokens / total) * percent : 0))
  const shares = exact.map(Math.floor)
  const spare = percent - shares.reduce((sum, share) => sum + share, 0)
  exact.map((share, index) => ({ index, left: share - Math.floor(share) }))
    .sort((a, b) => b.left - a.left).slice(0, Math.max(0, spare)).forEach(({ index }) => { shares[index]! += 1 })
  return { film: shares[0]!, talk: shares[1]!, other: shares[2]! }
}

/** 主进程量好的数 → 圈和弹窗能印的字。没有的数就缺着，绝不画 0。 */
function contextUsageOf({ context, cost, turnId, turnCost, projectCost }: LaneProjection['usage'], labels: LaneViewModelLabels, lastInput?: string): ContextUsage {
  const estimate = (metric?: LaneMetric): ContextUsage['cost'] => {
    if (!metric) return undefined
    if (metric.state === 'known') return { amount: labels.formatCost(metric.value) }
    if (metric.state === 'not-applicable') return metric.reason === 'local-assistant' ? 'local' : undefined
    // 新开空对话没有应计项。旧投影只给会话一项，仍保留原来的未知态。
    return metric.reason === 'no-settled-turn' && projectCost ? undefined : 'unknown'
  }
  const { tokens, capacity, parts, tidyCost } = context
  const known = tokens.state === 'known'
  const percent = known && capacity ? Math.min(100, Math.round((tokens.value / capacity) * 100)) : undefined
  return {
    ...(percent === undefined ? {} : { percent }),
    ...(context.estimated ? { estimated: true as const } : {}),
    ...(known ? { used: labels.formatTokens(tokens.value) } : {}),
    ...(context.full ? { full: true as const } : {}),
    ...(percent === undefined || !parts ? {} : { parts: partShares(parts, percent) }),
    // 整理后原话可能不在这一页；还看得见时，旧回执不能冒充新一句。
    turnCost: turnId && (!lastInput || turnId === lastInput) ? estimate(turnCost) : undefined,
    cost: estimate(cost),
    projectCost: estimate(projectCost),
    tidyAt: context.tidyAt,
    tidyCost: tidyCost === 'nothing' ? tidyCost
      : tidyCost.state === 'known' ? { amount: labels.formatCost(tidyCost.value) }
        : tidyCost.state === 'unknown' ? 'unknown' : 'free',
  }
}

export interface LaneViewModel {
  items: readonly V4FlowItem[]
  usage: ContextUsage
  running: boolean
  /** Only a host-marked tool stop in the current user turn suppresses the completion hint. */
  toolInterrupted?: boolean
  /**
   * 排着队还没被送出去的插话（v4 的积木⑥「队列行」）。
   *
   * **它不进 `items`**：`items` 是已经发生的事，队列是**还没发生**的事。混进去的话，
   * 用户会在时间线里看到一句他刚打的话排在模型的回答后面，像是模型已经读过它了——
   * 而 `one-at-a-time` 下它要等到下一次请求才被吃进去。
   *
   * 原样带出 `entryId`：撤回那一条要靠它，而「队里最后一条」是猜（队列随时会被消费）。
   */
  queues: readonly LaneQueuedMessage[]
  /**
   * 只在真的在退避时存在。**缺失 = 没在重试**，不是重试了 0 次——面板据此决定画不画那一行，
   * 而一个恒存在的「重试 0/4」会把「一切正常」说成「它在挣扎」。
   */
  retry?: LaneRetry
  /** 正在把前面的对话整理成要点。 */
  compacting?: true
  /**
   * 有一张审批卡在等用户。**它不是流里的一行**——它住在 composer 上方那个介入槽里
   * （v4 定稿的积木 ⑤），所以它不进 `items`；进了就会在滚上去之后消失，而用户正等着答它。
   */
  pending?: LanePendingApproval
}

/**
 * 待决的卡 → 现役介入槽要的那份数据源。
 *
 * 槽的**投影**（kind / 徽标 / 摘要 / 范围那一行）已经有唯一 owner
 * （`agentPanelV4Intervention.ts`），这里只做「把 lane 的词表换成它的词表」这一步——
 * 再写一份 kind 判定就是 R14.1 要横扫的「同一语义两份定义」。
 */
export function laneInterventionSource(pending: LanePendingApproval): V4InterventionSource {
  return {
    toolName: pending.toolName,
    args: pending.args,
    ...(pending.effectClass ? { effectClass: pending.effectClass } : { effectClass: undefined }),
    pendingCount: pending.pendingCount,
  }
}

function receiptFor(
  part: Extract<LanePart, { kind: 'tool' }>,
  labels: LaneViewModelLabels,
  waiting: boolean,
): ToolReceipt {
  const { toolCall } = part
  const toolName = toolCall.name ?? toolCall.title
  const args = toolCall.rawInput
  const status = toolCall.status ?? 'pending'
  const summary = labels.toolSummary(toolName, args)
  const capability = resolveModelToolCapabilityId(toolName, args)
  const progress = status === 'in_progress' ? laneToolMetaOf(toolCall)?.progressNote : undefined
  return {
    toolCallId: toolCall.toolCallId,
    label: labels.toolLabel(toolName, args),
    ...(summary ? { summary: redactResidentSensitiveText(summary) } : {}),
    ...(progress ? { progress: redactResidentSensitiveText(progress) } : {}),
    // 未识别的别名沿用通用图标。剪辑回执认能力，通用撤销虽同属 timeline.write 也可能撤的是画布。
    action: capability ? actionFamilyForCapability(capability, args) : 'write',
    ...(capability === 'timeline.write' && undoSurfaceOf(toolName, args ?? {}) === null ? { timelineEdit: true } : {}),
    // ACP 四态 → AI Elements 七态：pending / in_progress 落定之前不许写 output-available。
    status: waiting ? 'approval-requested' : status === 'in_progress' ? 'input-available' : 'input-streaming',
  }
}

/**
 * 同一回合里被工具行隔开的助手文本 → **一个气泡**。
 *
 * 为什么这不是「排版偏好」：模型一轮回复在传输上本来就是**一条消息里的若干块**
 * （text / tool-call / text …，pi 的 `content` 数组、AI SDK 的 `UIMessage.parts` 都是这个形状）。
 * 一块一个气泡，等于把「一个人说的一段话」切成三个人说的三句话——用户看到的是
 * 「好，我先看看…」「好的，用 Seedream 4.5…」「已经提交生成了…」三块各自带边距地摊着，
 * 读起来像模型自言自语了三次（2026-09-10 用户反馈 #7）。
 *
 * 合并规则只有两条，都以**转录记下来的事实**为准，不猜：
 *   · 回合边界 = 用户消息。回合是用户说一句、模型答一轮，这是转录里唯一硬的分界。
 *   · 落点 = 这一回合**最后**一段文本的位置。留在第一段那里，流式生长的字就跑到
 *     已经发生的工具行**上面**去了——那是在时间线里倒着写。
 *
 * 段与段之间用空行接：Markdown 里空行才是段落分隔，直接拼会把两段粘成一段。
 * 工具行一个都不动——它们仍按 `sequence` 内联在流里（2026-09-06 拍板「工具调用内联不置顶」）。
 */
function mergeAssistantTextPerTurn(
  items: readonly V4FlowItem[],
  turnOf: readonly number[],
  /**
   * 这一回合用了哪个技能（人话名字）。**凭据盖在合并出来的那个气泡上，不新开一行**：
   * v4 只有 8 个积木，「已使用技能」是助手文本的一个**状态**，不是第九种东西（定稿 Vocabulary 板）。
   * 用户气泡上那颗 chip 说的是「我挂了它」，气泡头这一行说的是「它真的进了这一轮」——
   * 两句话不一样，所以两处都要有（用户反馈 #6：选了技能，对话里一个字都看不到它）。
   */
  skillOfTurn: (turn: number) => string | undefined,
  /** 这一回合有图没给型号看到：和技能凭据一样，写在合并出来的那个气泡上。 */
  picturesUnseenOfTurn: (turn: number) => 'refused' | 'unsupported' | undefined,
): V4FlowItem[] {
  const texts = new Map<number, string[]>()
  const last = new Map<number, number>()
  items.forEach((item, index) => {
    if (item.kind !== 'assistant') return
    const turn = turnOf[index]!
    const bucket = texts.get(turn)
    if (bucket) bucket.push(item.text)
    else texts.set(turn, [item.text])
    last.set(turn, index)
  })
  const merged: V4FlowItem[] = []
  items.forEach((item, index) => {
    if (item.kind !== 'assistant') { merged.push(item); return }
    const turn = turnOf[index]!
    // 不是这一回合最后一段就整条不出：它的正文已经进了那一段的气泡里。
    if (last.get(turn) !== index) return
    const skill = skillOfTurn(turn)
    // 三态与「继续」的落点取**最后一段**：还在流的是它，被打断的也是它。
    const picturesUnseen = picturesUnseenOfTurn(turn)
    merged.push({ ...item, text: texts.get(turn)!.filter(Boolean).join('\n\n'), ...(skill ? { skill } : {}), ...(picturesUnseen ? { picturesUnseen } : {}) })
  })
  return merged
}

/** 原生文件/终端工具名集合（无结构化信封时走清洗兜底摘要）。 */
const NATIVE_TOOL_NAMES = new Set<string>(LANE_WINDOWS_CODING_TOOL_NAMES)

/** 收据七态里，「结果回来了」只有三种可能：成了 / 被闸拒了 / 坏了。 */
function settledStatus(isError: boolean, denied: boolean): V4ToolStatus {
  if (!isError) return 'output-available'
  return denied ? 'output-denied' : 'output-error'
}

/**
 * 这条审批记录承载的是**用户的答案**，还是一次否决？
 *
 * · **今天的转录**：用户回答走 `answer` 这条 action，落成 `decision: 'answered'`
 *   （2026-09-21 D4 改动二）；同一次调用的 tool result 是**成功形状**（`isError: false`、
 *   `details.answered`），因为他没有拒绝任何东西——他回答了一个问题。真机 run2/3/4/6/7
 *   的转录里「答上了」一律是这个字，一条 `denied` 都没有。
 * · **D4 之前的转录**：那条路借的是 `deny`，转录里留下的是一条用户从没做过的拒绝
 *   （`decision: 'denied'` + 理由里塞着他的原话）。那些转录**今天还能被回放**，
 *   所以判据保留第二条腿：这次调用的 args 是不是一次提问（`parseQuestionSheet`）。
 *
 * 两条腿的分工要记清楚：新形状读的是**事实**（协议里那个字），老形状读的是**相貌**
 * （args 长得像不像一次提问）。相貌那条只对老转录开——它会把「老转录里一次对提问卡的
 * 真 deny」读成已回答，而那正是 D4 之前面板本来的样子，不是这次新造的错。
 * 非提问工具的真 deny 两条腿都不沾，照旧读作「已拒绝」（阳性对照，单测钉住）。
 */
function laneApprovalWasAnswer(note: LaneApprovalNote, args: unknown): boolean {
  if (note.decision === 'answered') return true
  return note.decision === 'denied' && Boolean(note.reason) && parseQuestionSheet(args) !== undefined
}

/**
 * 把一份有序投影摊成 v4 的流。
 *
 * 走的是 `parts` 的自然顺序——它已经是 `sequence` 递增的（主进程按 pi 转录走序赋值）。
 * 这里**断言**这件事而不是相信它：顺序一旦在某一层被悄悄打乱，面板上看到的就是
 * 「它先做了、后说要做」，而那种错在截图里非常像「模型自己顺序乱」。
 */
export function laneViewModel(
  projection: LaneProjection, labels: LaneViewModelLabels, undoableToolCallId?: string,
  /** 成功那一行由领域主人补充的事实（时间轴改了哪几处、能不能撤 / 跳过去看）。 */
  receiptFacts?: (toolCallId: string) => Partial<ToolReceipt> | undefined,
): LaneViewModel {
  const items: V4FlowItem[] = []
  /**
   * 每一条流项属于第几回合。**它不是第二份顺序真相**——顺序仍然只有 `sequence` 一个来源；
   * 这里记的是「用户上一次说话之后」这件事，而合并气泡与技能凭据都以回合为单位。
   */
  const turnOf: number[] = []
  /**
   * 「这次调用没跑起来」的宿主记录，**先扫一遍收齐，再进主循环**。
   *
   * 为什么不能边走边收（2026-09-21 真机抓到）：真实转录里这三条是**这个顺序**——
   * `assistant(toolCall) → toolResult → nomi.ui.approval → assistant`。
   * 记录是在 `before_tool` 里 append 的，而 pi 把 toolResult 排在它前面。
   * 边走边收的那一版在读到 toolResult 那一刻 `denials` 还是空的，于是**每一次**
   * 拒绝/回答都被读成「坏了」——用户刚刚答完一个问题，屏幕上写着「⚠ 失败」。
   *
   * 这条 bug 一直在（不是这次改出来的），而单测看不见它：夹具是手写的，
   * 顺序按「先 note 后 result」摆，那个顺序真实转录里从来不出现。
   * 收齐之后顺序就不再是判据的一部分——这类 bug 也就没有地方再长出来。
   */
  const denials = new Map<string, LaneApprovalNote>()
  for (const part of projection.parts) {
    if (part.kind !== 'host-note' || part.noteType !== LANE_APPROVAL_NOTE_TYPE) continue
    if (isLaneApprovalNote(part.data) && laneApprovalWasRefused(part.data)) denials.set(part.data.toolCallId, part.data)
  }
  /** 这一回合挂着的技能（来自开启这一回合的那条用户消息）。缺席 = 这一轮没挂技能。 */
  const skillOfTurn = new Map<number, string>()
  const picturesUnseenOfTurn = new Map<number, 'refused' | 'unsupported'>()
  /** 他最后一句话在哪。更早的那次停止只留「已停止」：话已经往下说了，再点「继续」会把后面的都丢掉。 */
  const lastSaid = projection.parts.reduce((at, part) => part.kind === 'user' ? part.sequence : at, -1)
  let turnId: string | undefined
  let toolInterrupted = false
  let turn = 0
  let sourceDocumentId: string | undefined
  let identity: string | undefined
  const push = (item: V4FlowItem): void => { turnOf.push(turn); items.push({ ...item, ...(identity ? { identity } : {}) }) }

  let previous = -1
  for (const part of projection.parts) {
    identity = part.entryId ? `${part.entryId}:${part.contentIndex}` : undefined
    if (part.sequence <= previous) {
      throw new Error(`Lane projection is out of order at sequence ${part.sequence} (previous ${previous})`)
    }
    previous = part.sequence

    // 宿主记录不占流里的一行。审批拒收的那句话 pi 已经一字不改地做成了那次调用的
    // tool result（探针 §4.2 臂 B），所以它只用来把那一行的状态从「坏了」改成它实际是什么
    // ——同一句话说两遍是在骗用户，让他以为发生了两件事。收集在上面那一趟预扫里。
    if (part.kind === 'host-note') continue
    if (part.kind === 'pictures-unseen') {
      picturesUnseenOfTurn.set(turn, part.reason)
      continue
    }
    if (part.kind === 'error') {
      push(part.recovered
        ? { kind: 'error', reason: labels.assistantRecovered, recovered: true, raw: part.text }
        : { kind: 'error', ...(turnId ? { turnId } : {}), reason: labels.assistantFailure(part.text, { transient: part.transient, fault: part.fault }), raw: part.text,
          ...(part.transient ? { transient: true } : {}), ...(part.fault ? { fault: part.fault } : {}) })
      continue
    }
    if (part.kind === 'user') {
      // 用户说话 = 新回合开始。这是转录里唯一硬的回合分界（模型一轮回复内部没有分界可言）。
      turnId = part.entryId
      toolInterrupted = false
      turn += 1
      sourceDocumentId = part.storyboardTarget?.sourceDocumentId
      // 名字只从 `labels.skillLabel`（技能库的 `skillDisplayTitle`）来。快照的 `name` 是主进程按 SKILL.md
      // 记下的**标识**、与 key 同值——把它当名字印，composer 上挂的「分镜规划」发出去就成了
      // `workbench-storyboard-planner`（8e89e19ce 那次回归）。快照只回答另一件事：主进程这一轮
      // **确实注入了**这份技能，有它才出回复头上那行凭据（S20）。
      const skillName = part.skillKey ? labels.skillLabel(part.skillKey) : undefined
      if (skillName && part.skillSnapshot) skillOfTurn.set(turn, skillName)
      const skillChip: V4Chip | undefined = part.skillKey && skillName
        ? { kind: 'skill', label: skillName, ...labels.skillMedia?.(part.skillKey) } : undefined
      // 附件签只读这条消息自己的 claim 投影（主进程 join 好的文件名）；解不出来的照样画一颗「附件不可用」，
      // 不让它从历史里消失。
      const mediaReferences = numberPromptReferences((part.attachments ?? []).flatMap(attachment => {
        const display=attachment.display
        if (!display) return []
        const kind = dropKindFromFile({ type:display.contentType, name:display.fileName })
        return kind ? [{ url:display.url, kind }] : []
      }))
      const fileChips: V4Chip[] = (part.attachments ?? []).map(attachment => ({
        id: attachment.assetId, kind: 'file' as const, label: attachment.display?.fileName ?? labels.attachmentUnavailable,
        ...(mediaReferences.some(reference=>reference.url===attachment.display?.url)
          ? { reference:mediaReferences.find(reference=>reference.url===attachment.display?.url) } : {}),
      }))
      const canvasChips = (part.canvasReferences ?? []).map((reference): V4Chip => {
        const cover = labels.canvasMedia?.get(reference)
        return {
          id: `canvas-node:${reference.targetId}`, kind: 'node', label: reference.title,
          ...(reference.canvasResult ? { versionNo: reference.canvasResult.versionNo } : {}),
          ...(cover === null ? { deleted: true as const } : cover ? { cover } : {}),
        }
      })
      const chips = [...fileChips, ...(skillChip ? [skillChip] : []), ...canvasChips]
      push({ kind: 'user', text: part.text, ...(part.aboutClipId ? { aboutClipId: part.aboutClipId } : {}), ...(part.pointed ? { pointed: part.pointed } : {}), ...(chips.length ? { chips } : {}) })
      continue
    }
    if (part.kind === 'assistant-text') {
      push({ kind: 'assistant', text: part.text, status: part.interrupted ? 'interrupted' : part.streaming ? 'streaming' : 'complete',
        ...(part.interrupted && part.sequence < lastSaid ? {} : {
          ...(part.continuationEntryId ? { continuationEntryId: part.continuationEntryId } : {}),
          ...(part.retryInputEntryId ? { retryInputEntryId: part.retryInputEntryId } : {}) }) })
      continue
    }
    if (part.kind === 'tidied') {
      // 助手在说话、在整理时先不给改：那一刻存进去的会和它正在写的撞上。
      push({ kind: 'tidied', text: maskResidentSensitiveText(part.text), entryId: part.entryId,
        ...(part.editable && !projection.running && !projection.compacting ? { source: part.text } : {}) })
      continue
    }
    if (part.kind === 'thinking') {
      push({ kind: 'thinking', label: labels.thinkingLabel, meta: '', text: part.text, streaming: part.streaming })
      continue
    }
    if (part.kind === 'tool') {
      const { toolCall } = part
      const meta = laneToolMetaOf(toolCall)
      // 缺席起因调用的结果（跨分页截断等）不凭空造一行，以免掩盖上游缺调用的 bug。
      if (meta?.resultOnly) continue
      const toolName = toolCall.name ?? toolCall.title
      const args = toolCall.rawInput
      const status = toolCall.status ?? 'pending'
      // 本次工具的最终回执比旧的取消注记更具体。待核对不能回退为已停止。
      const isError = status === 'failed'
      const stopOutcome = isError ? meta?.stopOutcome : undefined
      if (stopOutcome) toolInterrupted = true
      const denial = stopOutcome ? undefined : denials.get(toolCall.toolCallId)
      const stopped = meta?.failure?.code === 'generation_cancelled' || meta?.failure?.code === 'capability_cancelled'
        || denial?.decision === 'cancelled'
      if (toolName === 'generate' && !stopOutcome && stopped) {
        const id = args && typeof args === 'object' && 'operationId' in args ? args.operationId : undefined
        const operationId = typeof id === 'string' ? id.trim() : undefined
        const receipt = receiptFor(part, labels, false)
        push({ kind: 'tool', receipt: {
          ...receipt,
          status: 'output-available',
          trailing: '',
          summary: operationId ? undefined : labels.toolFailure('', { code: 'generation_cancelled' }),
          ...(operationId ? { generation: { operationId, stopped: true } } : {}),
        } })
        continue
      }
      if (status === 'pending' || status === 'in_progress') {
        const waitingOnOffer = projection.awaitingDecisionToolCallIds?.includes(toolCall.toolCallId) === true
        const waitingOnApproval = projection.pending?.effectClass === 'spend' && projection.pending.toolCallId === toolCall.toolCallId
        push({ kind: 'tool', receipt: receiptFor(part, labels, waitingOnOffer || waitingOnApproval) })
        continue
      }
      const baseReceipt = receiptFor(part, labels, false)
      const { summary: _summary, ...withoutSummary } = baseReceipt
      if (stopOutcome === 'stopped') {
        push({ kind: 'tool', receipt: { ...withoutSummary, status: 'output-denied', stopOutcome: 'stopped' } })
        continue
      }
      const refused = meta?.failure
      if (isError && !stopOutcome && denial === undefined && refused && handEditReason(refused.code, refused.staleReason).staleReason) {
        push({ kind: 'tool', receipt: { ...withoutSummary, status: 'output-error', rereadAfterHandEdit: true,
          label: labels.rereadAfterHandEdit, trailing: '' } })
        continue
      }
      const text = laneToolTextOf(toolCall)
      const undone = meta?.nextAction?.undone
      // 读到了、文件和命令跑完没报错，就是做完了；别的动作自己说结果，没说就是不知道。
      const outcome = isError ? undefined : meta?.nextAction?.outcome
        ?? (NATIVE_TOOL_NAMES.has(toolName) || isReadOnlyToolName(toolName, args) ? 'done' : undefined)
      let failureEnvelope = isError ? meta?.failure : undefined
      let failure = isError ? labels.toolFailure(text, meta?.failure) : undefined
      // 展开体和「没做成」那一行写的都是它：整段原因，字段一条一行。
      let failureText = failureEnvelope ? labels.toolFailureDetail(failureEnvelope) : undefined
      if (isError && !meta?.failure && !failure) {
        if (NATIVE_TOOL_NAMES.has(toolName)) {
          failureEnvelope = { code: 'tool_execution_failed', recoveryAction: 'feedback' }
          const firstLine = redactResidentSensitiveText(text.split(/\r?\n/, 1)[0]?.replace(/\bNext:.*$/i, '').trim() ?? '')
          failure = firstLine || labels.toolFailure(text, failureEnvelope) || undefined
          failureText = failure
        }
      }
      const nonEmptyId = (value: unknown): string | undefined =>
        typeof value === 'string' && value.trim() ? value.trim() : undefined
      const generationOperationId = !isError && toolName === 'generate'
        ? nonEmptyId(meta?.nextAction?.operationId)
          ?? (meta?.nextAction?.kind === 'job_running' ? nonEmptyId(meta.nextAction.jobId) : undefined)
        : undefined
      const generationRound = generationOperationId ? nonEmptyId(meta?.nextAction?.presentationId) : undefined
      const writtenOperationId = !isError && isCurrentShotWrite(toolName)
        ? nonEmptyId(meta?.nextAction?.operationId)
        : undefined
      push({
        kind: 'tool',
        receipt: denial !== undefined
          ? laneApprovalWasAnswer(denial, args)
            // 没带原话的，是他在输入框里打字答的：那句话就是下面那条消息，这一行只说「已回答」。
            ? { ...withoutSummary, status: 'output-denied', answered: true as const, label: labels.answered,
                ...(denial.reason ? { summary: redactResidentSensitiveText(denial.reason) } : {}), trailing: '' }
            : { ...withoutSummary, status: 'output-denied', ...(denial.decision === 'cancelled' ? { trailing: labels.interrupted } : {}) }
          // 摘要说的是打算做什么。没做成的不留它，只留结果那个词。
          : { ...(isError || (outcome && outcome !== 'done') ? withoutSummary : baseReceipt), status: settledStatus(isError, false),
            ...(outcome ? { outcome } : {}),
            ...(stopOutcome === 'check' ? { stopOutcome: 'check' as const } : {}),
            ...(failure ? { summary: redactResidentSensitiveText(failure) } : {}),
            ...(undone ? { summary: labels.toolSummary(toolName, { undone }) } : {}),
            ...(failureEnvelope ? { failure: failureEnvelope } : {}),
            ...(failureEnvelope?.code === 'capability_cancelled' ? { trailing: labels.interrupted } : {}),
            ...(!isError && toolCall.toolCallId === undoableToolCallId
              && capabilitySupportsUndo(resolveModelToolCapabilityId(toolName, args) ?? toolName, args) ? { undoable: true } : {}),
            ...(generationOperationId ? { generation: { operationId: generationOperationId, ...(generationRound ? { presentationId: generationRound } : {}) } } : {}),
            ...(writtenOperationId ? { storyboard: { operationId: writtenOperationId, ...(sourceDocumentId ? { documentId: sourceDocumentId } : {}) } } : {}),
            output: isError && failureText ? redactResidentSensitiveText(failureText) : undefined,
            ...(isError ? {} : receiptFacts?.(toolCall.toolCallId)) },
      })
      continue
    }
  }

  return {
    items: mergeAssistantTextPerTurn(items, turnOf, (at) => skillOfTurn.get(at), (at) => picturesUnseenOfTurn.get(at)),
    running: projection.running,
    ...(toolInterrupted ? { toolInterrupted } : {}),
    // 队列原样带出去：这一层不合并、不去重、不改顺序——pi 的 FIFO 就是用户打字的顺序。
    queues: projection.queues,
    ...(projection.retry ? { retry: projection.retry } : {}),
    ...(projection.compacting ? { compacting: true } : {}),
    ...(projection.pending ? { pending: projection.pending } : {}),
    usage: contextUsageOf(projection.usage, labels, turnId),
  }
}

/**
 * 流末尾要不要放那一行等待（「正在想 / 正在重试」+ 秒表）。秒表是那一行自带的：中间少放一帧，行就卸掉重挂、从 0 数。
 * 整理前面对话的时候不放：输入框上面那一行已经在说它在做什么。
 */
export function showsLaneWaitingRow(last: { kind: string } | undefined, view: { running: boolean; retry?: LaneRetry; compacting?: true }, awaitingUser: boolean): boolean {
  if (view.compacting) return false
  return Boolean(view.retry) || (view.running && !awaitingUser && (!last || last.kind === 'user' || last.kind === 'error' || last.kind === 'tidied'))
}
