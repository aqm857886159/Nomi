import { laneCardNames, laneNextAction } from '../shared/agentLane/laneToolNextAction'
import { getDesktopLocale } from '../desktopLocale'
import { isCurrentShotWrite } from '../shared/agentCapabilities/isShotWrite'
import { seenFirstText } from '../shared/agentCapabilities/seenWrite'
import { describeDraftCanvasLanding, draftCanvasLandingOf, summarizeDraftedShotsForModel } from '../shared/agentLane/draftCanvasLanding'
import { describeGenerateOutcome } from '../shared/agentLane/generateOutcomeReceipt'
import { describeLeftOut, type LeftOutShot } from '../shared/agentCapabilities/generationShotScope'
import type { RuntimeToolCall, RuntimeToolDecision } from '../shared/agentCapabilities/transportContracts'
import type { LaneApprovalDecision } from '../shared/agentLane/laneContracts'
import type { LaneToolNextAction } from '../shared/agentLane/laneToolContract'
import { laneDecisionFacts, laneFailureFromDecision, toolMaySubmitGeneration } from '../shared/agentLane/laneFailureFromDecision'
import { creatorSentenceOf } from '../shared/agentLane/laneToolFailureEnvelope'
import { generateUserDecisionOf, WROTE_INSTEAD_OF_DECIDING } from '../shared/agentLane/generateUserDecision'
import { stopResult, stopSentence, type GenerationStop } from '../shared/storyboardRunFacts'
import type { HandedOverBatchProgress } from '../shared/productionGenerationPresentation'
import type { CanvasWriteResult } from '../shared/agentCapabilities/canvasWrite'
import { canvasWriteNextAction, canvasWriteReceiptText } from './laneCanvasTools'
import { areaEditReceipt } from './laneAreaEdit'
import { LANE_DEFERRED_TOOL_CATALOG } from './laneToolCatalog'
import { bindLaneTool, LaneDomainFailure, type LaneToolDescriptor } from './laneRuntimePort'
import { TAKE_APART_VIDEO_CAPABILITY } from '../shared/agentCapabilities/takeApartVideo'
import { parseChangeId } from '../shared/agentCapabilities/changeId'
import { DIRECTOR_WRITE_CAPABILITY, type DirectorWriteResult } from '../shared/agentCapabilities/directorWrite'
import { isTimelineTool } from '../shared/timeline/timelineTools'
import { directorNextAction, directorReceiptText, directorRejection } from './laneCanvasTools'
import { TURN_GENERATION_HOLD_MESSAGE, TURN_GENERATION_HOLD_NEXT } from './turnGenerationHold'

export interface LaneExtendedPort {
  execute(call: RuntimeToolCall, signal: AbortSignal, onProgress?: (note: string) => void): Promise<RuntimeToolDecision>
  isGenerationHeld?: () => boolean
}

/**
 * 闸真的把一张卡摆到用户面前过吗（`laneApprovalGate.decisionFor` 的结论）。
 *
 * `auto-granted` = 这一档下压根没问；`granted-once` / `granted-session` = 卡出过，**而且用户已经答完了**
 * ——闸跑在 `before_tool`，回执写出来的时候那张卡已经翻篇。两种情况下「现在有一张卡在问你」都是假的。
 * 缺席（没装闸的影子夹具 / 单测）= 不知道，回执就不提卡。
 */
function userAnsweredACard(decision: LaneApprovalDecision | undefined): boolean {
  return decision === 'granted-once' || decision === 'granted-session'
}

const recordOf = (value: unknown): Record<string, unknown> => value && typeof value === 'object' ? value as Record<string, unknown> : {}

/**
 * 文稿方案的 `nothing-to-run` 只说明本次没有启动生成。shots 记录的是范围，不能当作逐镜结果。
 * 它**不是**一个用户决定，所以不走 `GenerateUserDecision`——不给模型编一个他没做过的选择。
 */
const nothingNeededGenerating = (result: unknown): result is { status: 'nothing_to_generate'; shots?: unknown } => recordOf(result).status === 'nothing_to_generate'

/** 点了名、这一次没摆上的镜（文稿的窗口判，画布草稿的主进程判，形状是同一个）。全自动代答把那份结果包在 `drafted` 里。 */
function leftOutOf(result: unknown): readonly LeftOutShot[] {
  const { leftOut } = recordOf(recordOf(result).drafted ?? result)
  return Array.isArray(leftOut) ? leftOut as LeftOutShot[] : []
}

/**
 * 「全自动」档代答之后的那份结果（`generationTransportAdapters.decideByPolicyAfterDraft`）：
 * 封印 → 铸收据 → 决门 → **已经开跑**。认得出它，`generate` 的回执才说得出真话。
 */
const policyStartedGeneration = (result: unknown): boolean => typeof recordOf(recordOf(result).spendDecision).decidedBy === 'string'

/** 这份结果说的是哪份方案。改镜头的结果按方案分行：只改了一份才说得出，改了两份不点名。 */
function operationIdOf(result: unknown): string | undefined {
  const record = recordOf(result)
  if (Array.isArray(record.revised)) return record.revised.length === 1 ? operationIdOf(record.revised[0]) : undefined
  const drafted = recordOf(record.drafted ?? record)
  return [recordOf(drafted.operation).operationId, drafted.operationId].find((id): id is string => typeof id === 'string')
}

/**
 * 开跑之后怎么收尾：不管是他点的、还是全自动代答的，只要真开跑了，回执末尾都是这一句。
 * 只要这一批的，到这里就说完了；后面还要拿它们剪、配字幕、导出的，在同一轮里等到出完再接着做（`check_job` 的 `untilDone`）。
 */
const AFTER_GENERATION_STARTED = 'Live status and results appear automatically in the chat and on the canvas; do not tell the user it is still running or point them elsewhere to check progress. If his request goes on after these results (cutting, captions, export), call check_job with untilDone and carry on when it returns; otherwise finish here.'

/** One receipt for an explicit policy decision that already started generation. */
function startedGenerationAction(result: unknown): LaneToolNextAction {
  const jobId = operationIdOf(result)
  return laneNextAction({ kind: 'job_running', outcome: 'started', ...(jobId ? { jobId, operationId: jobId } : {}),
    userSees: `The user is in full-auto approval mode, so Nomi approved the spend on the authorisation they gave when switching in: generation has started and their provider credit is being spent. No card is waiting for them.` })
}

/**
 * 草稿存好了，用户那边画布上是什么样——**只照宿主报的落地结果说**（`canvasLanding`，见 `draftCanvasLanding.ts`）。
 *
 * 这一句以前是写死的「Saving does not imply canvas placement」：而画布 Agent 的草稿每次改动都当场落成节点，
 * 模型照着回执对用户说「画布上还没有节点」（说反话）。宿主没报落地结果（外部宿主 / 夹具）= 不知道，
 * 只说「存好了、没生成、没花钱」，**不对画布有没有节点下结论**。
 */
export function draftSavedAction(result: unknown, generationHeld: boolean): LaneToolNextAction {
  const canvas = describeDraftCanvasLanding(draftCanvasLandingOf(result), getDesktopLocale())
  const saved = canvas ?? 'Draft changes are saved in the project. This edit did not start generation or incur a charge. This host did not report whether the draft is on the canvas, so do not state what the canvas shows.'
  const holdNotice = generationHeld ? ` ${TURN_GENERATION_HOLD_MESSAGE} ${TURN_GENERATION_HOLD_NEXT}` : ''
  return laneNextAction({ outcome: 'done', undo: { by: 'none' }, userSees: `${saved} ${draftNextStep()}${holdNotice}` })
}

/**
 * 草稿回执的「下一步」——**只此一处**（模型原先读到「没生成、没花钱」就收尾，用户要的图一张也没出）。
 * 它不替用户决定要不要生成：要不要由用户这一轮的原话定；`operationId` 只留在结构化 `nextAction` 与
 * 尾行工具参数区，不写进 `userSees` 人话（#502），免得模型顺手把内部编号复述给创作者。
 */
function draftNextStep(): string {
  return 'Finish after saving edits to existing drafts, including prompt or parameter changes, or a requested draft or plan. Call generate only if the user explicitly asked to generate the media this turn.'
}

/**
 * 写动词成功时用户接下来看到什么（设计正本 §6.2）。
 *
 * ── 为什么它不能是一张静态表（2026-09-18 · T-ED-02）──
 *
 * 这一句是**回执**：它在动作已经做完之后写，讲的是用户此刻看到什么。而这里原来对
 * 改时间轴**无条件**回「时间轴高亮着计划，一张复审卡在问用户要不要应用」——
 * 三档里没有任何一档在这一刻是这样：闸跑在 `before_tool`，`step` / `safe-auto` 那张卡
 * 用户早答完了（答完才轮到执行），`project` 档压根没出过卡。于是模型照着这句话
 * 让用户去点一张不存在的卡，用户等着、以为 Nomi 坏了（2026-09-12「劈成两半」那次）。
 *
 * 修法不是把那句话改对，是**让它从真实的那个结论派生**（`context.approvalDecision`）——
 * 静态表的下一个动词还会再来一次。
 */
function nextActionFor(
  verb: string, result: unknown, approvalDecision: LaneApprovalDecision | undefined, generationHeld: boolean,
): LaneToolNextAction | undefined {
  const record = recordOf(result)
  const draftOperationId = operationIdOf(result)
  const confirmed = userAnsweredACard(approvalDecision)
  if (isTimelineTool(verb)) {
    // 闸跑在执行**之前**，所以能走到这一行就说明编辑已经落到时间轴上了。回执讲的是那件事。
    // The canonical changeId is already in the serialized timeline result;
    // keep the provider-facing tail single-source instead of repeating it.
    // 切到已有画幅只换当前视角，没有新增撤销步骤，但切换确实成功。
    if (typeof record.changeId !== 'string' && record.applied === true && typeof record.aspectRatio === 'string') {
      return laneNextAction({ outcome: 'done', undo: { by: 'none' }, userSees: `Switched the current cut to its saved ${record.aspectRatio} view. No undo step was added.` })
    }
    if (typeof record.changeId !== 'string') return laneNextAction({ outcome: 'unchanged', userSees: 'Nothing on the timeline changed, so there is nothing to undo. The notes say what was not possible.' })
    // 改画幅是否画出高亮取决于实际受影响的片段，缺尺寸或都合幅时没有标记。
    const mark = typeof record.aspectRatio === 'string' ? '' : ' and marked on the timeline'
    return laneNextAction({ outcome: 'done', userSees: `The timeline edit is applied${mark}`, undo: { by: 'turn_undo' } })
  }
  if (isCurrentShotWrite(verb)) {
    const saved: LaneToolNextAction = !Array.isArray(record.revised) ? draftSavedAction(result, generationHeld)
      : record.revised.length ? laneNextAction({ outcome: 'done', undo: { by: 'none' }, userSees: 'Saved. Nothing was generated or charged.' })
        : laneNextAction({ outcome: 'unchanged', userSees: 'Nothing changed. Supply the fields to edit in items.' })
    return { ...saved, ...(draftOperationId ? { operationId: draftOperationId } : {}) }
  }
  switch (verb) {
    case 'generate':
      return generateReceipt(result)
    case 'tidy_canvas':
      return canvasWriteNextAction({ operation: 'tidy_canvas' }, result as CanvasWriteResult)
    case 'link_canvas_nodes':
    case 'make_artifact':
    case 'write_node_text': {
      const changeId = typeof record.changeId === 'string' ? record.changeId : undefined
      return laneNextAction({ outcome: 'done', userSees: 'The canvas change is applied', undo: { by: 'undo_tool' }, ...(changeId ? { changeId } : {}) })
    }
    case 'undo': {
      // 同一个动词撤两种面上的改动，回执跟着 changeId 的前缀走（真实测试 ④：撤销画布改动却回「时间线回去了」）。
      const kind = typeof record.changeId === 'string' ? parseChangeId(record.changeId)?.kind : undefined
      return laneNextAction({ outcome: 'done', undo: { by: 'none' }, ...(kind ? { undone: kind } : {}), userSees: kind === 'canvas'
        ? 'The canvas is back to before that change (for a 3D-BOX plan edit: back to its previous revision, and any hand adjustments that edit replaced are restored).'
        : kind === 'storyboard' ? 'The storyboard is back to before that change.'
        : kind === 'version' ? `The timeline is now the kept cut you named; the canvas is untouched.${record.previousCut ? ' The cut it replaced is kept too: undo without a changeId puts it back.' : ''}`
        : 'The timeline is back to before your changes of that turn.' })
    }
    case 'delete_from_canvas':
      // 不可逆动词在每一档都先出确认卡（`capabilityIsHardGated`），但 `kind` 仍从真实结论取：
      // 写死的那一刻，下一个动词就会再来一次 T-ED-02。
      return laneNextAction({ kind: confirmed ? 'user_sees_confirm_card' : 'none', outcome: 'done', undo: { by: 'none' },
        userSees: confirmed ? 'The nodes are gone from the canvas after the user confirmed.' : 'The nodes are gone from the canvas.' })
    case 'export_video':
      return laneNextAction({ kind: 'job_running', outcome: 'started', userSees: 'The export is running; progress shows in the task list.', ...(typeof record.jobId === 'string' ? { jobId: record.jobId } : {}) })
    case 'cancel_job': {
      // 交给过画布的生成：回执跟着逐镜实情走。计划没有整份停掉，就不许说「取消了」。
      const { stop, state } = (record.operation ?? {}) as { stop?: GenerationStop; state?: string }
      if (stop && (stop.alreadySent.length || stop.unclear?.length || (state && state !== 'cancelled'))) {
        const outcome = stopResult(stop)
        const said = { kind: confirmed ? 'user_sees_confirm_card' as const : 'none' as const, userSees: stopSentence(stop) }
        return laneNextAction(outcome === 'done' ? { ...said, outcome, undo: { by: 'none' } } : { ...said, outcome })
      }
      return laneNextAction({ kind: confirmed ? 'user_sees_confirm_card' : 'none', outcome: 'done', undo: { by: 'none' },
        userSees: confirmed
          ? 'The job was cancelled after the user confirmed; credit already spent is not refunded.'
          : 'The job was cancelled; credit already spent is not refunded.' })
    }
    case 'check_job':
      return checkedJobAction(result)
    case 'save_skill':
      return laneNextAction({ outcome: 'done', undo: { by: 'none' }, userSees: 'The skill is in the user\'s library and can be deleted there.' })
    default:
      return undefined
  }
}

/** 等出完那一次读回来之后怎么接：他插了话先答他；有没出来的，剪好的、点名问剩下的，不自己重拍；重拍的已经在片子里：他说过要换就换，没说先给他看。 */
function checkedJobAction(result: unknown): LaneToolNextAction | undefined {
  const read = (result ?? {}) as { waitEnded?: string; batchProgress?: HandedOverBatchProgress }
  if (read.waitEnded === 'user_wrote') return laneNextAction({ outcome: 'done', undo: { by: 'none' },
    userSees: 'The user wrote a message, so the wait ended early. Nothing was stopped: everything already sent keeps running and will land on its own. Answer him first, then call check_job with untilDone again if he still wants the rest of the work done.' })
  const progress = read.batchProgress
  if (!progress || progress.inFlightShots.length) return undefined
  const inCut = progress.inCutShots?.length
    ? `Already in the cut: ${laneCardNames(progress.inCutShots)}. The cut keeps playing the take it was given. If you just made one of these again and he already asked for the new take to go into the cut, use swap_clip_media on its clip now without asking again; otherwise show him the new take first and swap it once he agrees.` : ''
  if (!progress.attentionShots.length) return inCut ? laneNextAction({ outcome: 'done', undo: { by: 'none' }, userSees: inCut }) : undefined
  return laneNextAction({ outcome: 'done', undo: { by: 'none' },
    userSees: `${inCut && `${inCut} `}${progress.completedShots.length ? `Ready: ${laneCardNames(progress.completedShots)}. Carry on with these.` : 'None of them is ready.'} Did not come out: ${laneCardNames(progress.attentionShots)}. Name these to the user and ask whether to make them again; do not generate them again on your own.` })
}

/**
 * `generate` 成功返回时，用户在那张报价卡上**已经答完了**（等待住在预检期，见 `laneExtendedDesktopPorts.preflightGenerate`）。
 * 回执从那个真实结论派生，三种都是成功形状——没有任何东西坏了：
 *
 *   · approved   → 钱的那条链已经跑完，任务开跑；
 *   · declined   → 他点了 ×。收回的是**这一次出价**，草稿原样留着（2026-09-22 用户拍板）：
 *                  不要重试、不要替他重新起草，等他说下一步；他要是还想生成，对同一份草稿再 generate；
 *   · redirected → 卡还没答他就打了字。这一次出价收回、草稿留着，那句话是紧跟着的下一条消息，这里不抄。
 *
 * 2026-09-22 之前这里是一条 `isError + STOP`（`user_sees_spend_card`）：回合当场结束，用户点完「生成」
 * 之后没有任何回合接得住结果；而 × 在模型眼里和「工具坏了」是同一个形状，于是它重试、进熔断。
 */
function generateReceipt(result: unknown): LaneToolNextAction {
  const operationId = operationIdOf(result)
  const decision = generateUserDecisionOf(result)
  const areaEdit = areaEditReceipt(result, decision)
  if (areaEdit) return areaEdit
  const decided = generateDecisionAction(result, decision, operationId)
  const receipt = decided.kind === 'job_running' ? { ...decided, userSees: `${decided.userSees} ${AFTER_GENERATION_STARTED}` } : decided
  // 有镜头发不出去时，「开始生成了」这句话不能单独说。
  const stopped = (result as { unavailableShots?: readonly unknown[] } | null)?.unavailableShots?.length
  const leftOut = leftOutOf(result)
  const action = { ...receipt, userSees: [
    ...(stopped ? [`${stopped} of these shots cannot be sent until their model is changed: unavailableShots in the result names each one, why, and what it can switch to. Tell the user.`] : []),
    ...(leftOut.length ? [describeLeftOut(leftOut)] : []),
    receipt.userSees,
  ].join(' ') }
  // 聊天里那一次生成下面挂哪几镜，渲染层只认这一次出价的身份（laneViewModel → GenerationReceiptPointers），只在这一处带：
  // 这一次出价有了「哪几镜交出去」的结论（逐镜结局，或已开跑）就带上。整份收回 / 不用生成的几支不带：没有镜头可挂。
  // 同一份草稿常分几回问（先拍一镜，再拍其余的），单号分不清是哪一回，所以连这一回的号一起带。以前逐支各写各的，整卡批准 / 全自动代答两支漏了，直接生成档的收据下面一镜都挂不上（pb05-b）。
  const handedOut = (decision !== undefined && 'shots' in decision && decision.shots !== undefined) || action.kind === 'job_running'
  if (!operationId || !handedOut) return action
  const presentationId = recordOf(recordOf(recordOf(result).drafted ?? result).operation).presentationId
  return { ...action, operationId, ...(typeof presentationId === 'string' ? { presentationId } : {}) }
}

function generateDecisionAction(result: unknown, decision: ReturnType<typeof generateUserDecisionOf>, operationId: string | undefined): LaneToolNextAction {
  // 付费卡（逐镜）：回执只渲染宿主给的逐镜结局（`describeGenerateOutcome`），一个字都不自己加。
  if (decision?.outcome === 'card_closed') {
    const receipt = describeGenerateOutcome(decision.shots)
    return { ...receipt, ...(receipt.kind === 'job_running' && operationId ? { jobId: operationId } : {}) }
  }
  if (decision?.outcome === 'redirected' && decision.shots) {
    const receipt = describeGenerateOutcome(decision.shots)
    return { ...receipt, ...(receipt.kind === 'job_running' && operationId ? { jobId: operationId } : {}),
      userSees: `${WROTE_INSTEAD_OF_DECIDING} ${receipt.userSees} Do what his message asks: update_shots for changes, generate on this same draft when he wants it made.` }
  }
  if (decision?.outcome === 'approved') {
    return laneNextAction({ kind: 'job_running', outcome: 'started', ...(operationId ? { jobId: operationId, operationId } : {}),
      userSees: `The user approved the priced card, so generation has started and their provider credit is being spent. No card is waiting any more. Do not call generate again for this draft.` })
  }
  if (decision?.outcome === 'declined') {
    return laneNextAction({ outcome: 'not_started',
      userSees: 'The user closed the priced card without approving it. Nothing was generated and nothing was spent. He withdrew this quote, not the draft: the shots, parameters and his own edits are all still there, and so are the placeholder nodes on the canvas. Do not call generate again right now and do not redraft on your own: acknowledge it briefly and ask what he would like instead. If he asks for it again later, call generate on this same draft (revise it first with update_shots if he wants changes).' })
  }
  // 逐镜结局没读回来：卡上可能已经有镜交出去了，不替账本说「没花钱」，也不叫它整批再来一次。
  if (decision?.outcome === 'redirected') {
    return laneNextAction({ outcome: 'unknown',
      userSees: `${WROTE_INSTEAD_OF_DECIDING} That quote was withdrawn and the draft is kept. Nomi could not read back which shots had already been started from the card, so do not say that nothing was generated or that nothing was spent. Do what his message asks (update_shots for changes). Before calling generate again, read this draft and leave out every shot that is already generating.` })
  }
  if (policyStartedGeneration(result)) return startedGenerationAction(result)
  // 手改是否保留看逐镜编辑回执。点名失去绑定由查址端拒绝，不能从空范围推断。
  if (nothingNeededGenerating(result) && leftOutOf(result).length) {
    const editedAfterNod = leftOutOf(result).every((entry) => entry.reason === 'changed')
    return laneNextAction({
      outcome: 'not_started',
      userSees: editedAfterNod
        ? 'Those shots left the batch after being edited, so nothing was sent and nothing was spent.'
        : 'No card was offered: nothing started and nothing was spent.',
    })
  }
  if (nothingNeededGenerating(result)) {
    const scope = Array.isArray(result.shots) && result.shots.length === 0
      ? 'This generation scope is empty.'
      : 'There was nothing to generate in this request.'
    return laneNextAction({ outcome: 'not_started',
      userSees: `${scope} No approval to generate was recorded. Nothing started and nothing was spent. Preserve the user's edits and existing versions. Base any explanation on the shot receipts and current canvas. Do not retry automatically.` })
  }
  // 卡摆出去了，却没有任何结论随结果回来：预检期那次等待没跑（宿主没接 `toolLifecycle.approved`）。
  // 这里**不许**顺着说「已经开始生成」——那句话只属于上面那一支。照实报错，模型据此不会谎报。
  throw new LaneDomainFailure({
    code: 'generation_approval_unavailable',
    message: 'generate put a priced card in front of the user, but this host did not wait for his answer, so there is no decision to report. Generation has NOT started and nothing has been spent.',
    nextAction: 'Do not claim generation started. Tell the user the confirmation step did not run in this session and ask him to try again.',
  })
}

/** 导出被拒 = 这一步没做成：抛出去，对话里那一行才说没导成，而不是「完成」。 */
function throwIfExportRefused(toolName: string, result: unknown): void {
  const refused = result as { accepted?: boolean; code?: string; message?: string } | null
  if (toolName !== 'export_video' || refused?.accepted !== false) return
  throw new LaneDomainFailure({
    ...laneFailureFromDecision({ toolName, code: refused.code === 'stale_revision' ? refused.code : undefined, fallbackCode: 'export_not_started',
      message: refused.message, nextAction: 'No export is running. Tell the user why, as this result says. Export again only after that is fixed.' }),
    ...creatorSentenceOf(refused.message),
  })
}

/**
 * 经领域端口执行的那些。Visibility groups do not transfer execution ownership: timeline reads keep their typed port
 * (`laneTimelineTools.ts`) and taking a film apart keeps its own (`laneTakeApart.ts`);
 * `list_models` is native-assembled (`laneModelRead.mts`) and never reaches here.
 */
export const LANE_EXTENDED_TOOL_CATALOG = Object.freeze(LANE_DEFERRED_TOOL_CATALOG
  .filter(spec => spec.contractId !== 'timeline.read' && spec.contractId !== TAKE_APART_VIDEO_CAPABILITY.id))

export function createExtendedLaneTools(port: LaneExtendedPort): LaneToolDescriptor[] {
  return LANE_EXTENDED_TOOL_CATALOG
    .map(spec => bindLaneTool(spec, async (args, context) => {
      const decision = await port.execute({ toolCallId: context.toolCallId, toolName: spec.name, args }, context.signal, context.onProgress)
      // 域端口给了一句比 code 更具体的话（#785：常驻生成面此刻的相——按配置关掉 / 还在起 / 装配抛了）
      // 就带给模型；只有 code 的照旧。否则 owner 说得再清楚，模型看到的仍是一句零信息的「不可用」。
      if (!decision.ok) throw new LaneDomainFailure(laneFailureFromDecision({
        toolName: spec.name,
        ...laneDecisionFacts(decision),
        args,
        fallbackCode: 'capability_execution_failed',
        nextAction: 'Read the current project state and review the current identifiers and approval before requesting a new action.'
          + (toolMaySubmitGeneration(spec.name) ? ' Do not repeat an unknown paid submission.' : ''),
      }))
      const shownFirst = seenFirstText(decision.result)
      if (shownFirst) return { ok: true, text: shownFirst, details: decision.result, nextAction: laneNextAction({ outcome: 'unchanged', userSees: 'Nothing changed yet.' }) }
      if (spec.contractId === DIRECTOR_WRITE_CAPABILITY.id) {
        const directorResult = decision.result as DirectorWriteResult
        if (!directorResult.applied) throw new LaneDomainFailure(directorRejection(directorResult, spec.name))
        return { ok: true, text: directorReceiptText(directorResult), details: directorResult, nextAction: directorNextAction(directorResult) }
      }
      throwIfExportRefused(spec.name, decision.result)
      const text = isCurrentShotWrite(spec.name)
        ? summarizeDraftedShotsForModel(decision.result, operationIdOf(decision.result)) ?? 'Draft saved. Read the project for its current shot identifiers.'
        : spec.name === 'tidy_canvas'
          ? canvasWriteReceiptText({ operation: 'tidy_canvas' }, decision.result as CanvasWriteResult)
          : JSON.stringify(decision.result ?? null)
      const nextAction = nextActionFor(spec.name, decision.result, context.approvalDecision, Boolean(port.isGenerationHeld?.()))
      return { ok: true, text, details: decision.result, ...(nextAction ? { nextAction } : {}) }
    }))
}
