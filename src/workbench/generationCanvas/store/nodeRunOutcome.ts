// 节点「一次运行的结局」怎么落到节点上——唯一实现。
//
// 画布 store 的 addNodeResult / setNodeStatus 与「运行所属项目不在前台时按项目读写盘」的投递
// （runner/runProjectDelivery）共用这里：同一个结局，无论落进活的 store 还是关闭项目的盘上副本，
// 节点长得一样，不存在第二份合并规则。
//
// 归属（docs/plan/2026-11-07-shot-result-ownership.md）：运行记录是正本，每个结局按自己的运行记录号找自己那条；
// 节点显示（status / error / progress）是从记录算出来的投影。没有「只认第一条」，被拒 / 取消不回滚快照。
import { recoverableFailureMessage } from '../../../../electron/shared/generationFailureDetect'
import { bodyFingerprint, landWriting, textDocumentDigest } from '../runner/textGenerationDocument'
import { computeMediaMetaPatch, resolveNodeVisualSize, type MediaDimensions } from '../nodes/nodeSizing'
import type { GenerationCanvasNode, GenerationNodeResult, GenerationNodeRunRecord, GenerationNodeStatus, TextWriting, TiptapDocJson } from '../model/generationCanvasTypes'
import { getResultTaskKind, mergeProgress, mergeRunRecord, type NodeProgressInput } from './runRecordHelpers'
import { describeOpaqueFailure } from '../../observability/opaqueFailure'
import { appendNodeResultVersion, resultIdentity } from '../model/nodeResultLifecycle'
import { isProductionRunRecord } from '../../../../electron/shared/productionShotPhase'
import { failedSampleFinalOf } from '../model/sampleFacts'
import { matchNomiErrorCode, tagNomiError } from '../../../../electron/shared/nomiErrorCodes'

export type NodeRunOutcome = (
  | Readonly<{ kind: 'result'; result: GenerationNodeResult; mediaDimensions?: MediaDimensions }>
  /** `text`：文本运行到此刻收到的整段字（项目不在前台时，记录上的那份可能落后）。 */
  | Readonly<{ kind: 'status'; status: GenerationNodeStatus; error?: string; text?: string; settledCredits?: number; settledUsd?: number; durationSeconds?: number }>
  /** 这次运行成立了（记录已规范化：id/startedAt/updatedAt/durationSeconds 已定）：按开始时间插进运行记录。
   *  花钱的那条路只在主进程的准入回执到了才发它；不花钱的本地 / 文本运行开始即发。 */
  | Readonly<{ kind: 'run-started'; run: GenerationNodeRunRecord }>
  /** 花钱的点击、主进程还没准入：只在节点显示上写「排队中」（进度带这次的号），不写运行记录。 */
  | Readonly<{ kind: 'attempt-started'; progress: NodeProgressInput }>
  /** 主进程拒了这一下：它从来不是一次运行。不写记录；它占着显示的话，显示按记录重算。 */
  | Readonly<{ kind: 'attempt-refused'; runId: string }>
  /** 运行中的进度（含首次拿到的 taskId——找回靠它）；undefined = 清掉进度。 */
  | Readonly<{ kind: 'progress'; progress: NodeProgressInput | undefined }>
  /** 文本运行正在写的字（累计整段）：只写进自己那条记录，正文不动。 */
  | Readonly<{ kind: 'text'; runId: string; text: string }>
  /** 创作者点「去重新取回」：这次运行停在失败、任务号还在（钱已花）→ 这条记录翻回可找回，显示从记录算。
   *  唯一能把一条已结束的记录重新打开的口；状态结局（含迟到的查询回话）一律不动已结束的记录。 */
  | Readonly<{ kind: 'retrieval-reopened'; runId: string }>
  /** 主进程说这一镜还有一笔没收尾（开项目、被拒、问要不要再发时同步）：按那一笔自己的记录号写记录，显示从记录算。
   *  渲染端没有这一笔（点下去、还没拿到准入回执就关了）→ 按它建起来的时刻补一条；已经出片的那条不动。 */
  | Readonly<{ kind: 'host-open-run'; runId: string; projectId: string; startedAt: number } & (
    | { reason: 'in_flight' | 'needs_reconcile' }
    | { reason: 'script_stalled'; error: string }
  )>

) & Readonly<{ runId?: string; transient?: boolean }>

type NodeRunOutcomePatch = Partial<Pick<GenerationCanvasNode, 'size' | 'meta' | 'runs' | 'result' | 'history' | 'resultVersionMax' | 'status' | 'error' | 'progress' | 'contentJson'>>
type NodeDisplay = Pick<GenerationCanvasNode, 'status' | 'error' | 'progress'>
type Runs = readonly GenerationNodeRunRecord[]

export const isLiveRun = (run: GenerationNodeRunRecord | undefined): boolean => run?.status === 'queued' || run?.status === 'running'
const isEndedRun = (run: GenerationNodeRunRecord | undefined): boolean => run?.status === 'success' || run?.status === 'error' || run?.status === 'cancelled'

/** 运行记录新的在前，按开始时间排：晚拿到准入回执的老运行排在比它新的运行后面（同号的旧条目换掉）。 */
function insertRun(runs: Runs, run: GenerationNodeRunRecord): GenerationNodeRunRecord[] {
  const rest = runs.filter((entry) => entry.id !== run.id)
  const index = rest.findIndex((entry) => (entry.startedAt ?? 0) <= (run.startedAt ?? 0))
  return index < 0 ? [...rest, run] : [...rest.slice(0, index), run, ...rest.slice(index)]
}

function replaceRun(runs: Runs, index: number, run: GenerationNodeRunRecord): GenerationNodeRunRecord[] {
  return runs.map((entry, at) => at === index ? run : entry)
}

/** 在跑、且比它新的记录里没有成功的那条（D5）：它说了算。 */
function displayOwningRun(runs: Runs): GenerationNodeRunRecord | undefined {
  const liveIndex = runs.findIndex(isLiveRun)
  if (liveIndex < 0) return undefined
  const successIndex = runs.findIndex((run) => run.status === 'success')
  return successIndex >= 0 && successIndex < liveIndex ? undefined : runs[liveIndex]
}

/** 点下去、主进程还没准入的那一下正占着显示（进度带它的号，记录里没有它）。 */
function optimisticAttempt(node: Pick<GenerationCanvasNode, 'status' | 'progress'>, runs: Runs): string | undefined {
  const runId = node.progress?.runId
  if (!runId || (node.status !== 'queued' && node.status !== 'running')) return undefined
  return runs.some((run) => run.id === runId) ? undefined : runId
}

/** 有人在跑（在跑的记录，或乐观占着的那一下）时的显示；没有 = null。 */
function liveDisplay(node: Pick<GenerationCanvasNode, 'status' | 'error' | 'progress'>, runs: Runs): NodeDisplay | null {
  const owner = displayOwningRun(runs)
  if (owner) {
    return {
      status: owner.status === 'queued' ? 'queued' : 'running',
      error: undefined,
      progress: owner.progress ?? (node.progress?.runId === owner.id ? node.progress : undefined),
    }
  }
  if (optimisticAttempt(node, runs)) return { status: node.status, error: undefined, progress: node.progress }
  return null
}

/** 节点显示从运行记录算（D5）：在跑的说了算；没有在跑的，最新那条记录说了算。 */
export function projectNodeDisplay(node: Pick<GenerationCanvasNode, 'status' | 'error' | 'progress' | 'result'>, runs: Runs): NodeDisplay {
  const live = liveDisplay(node, runs)
  if (live) return live
  const latest = runs[0]
  if (!latest) return { status: node.result ? 'success' : 'idle', error: undefined, progress: undefined }
  if (latest.status === 'success') return { status: 'success', error: undefined, progress: undefined }
  // 出高清没成不是这一镜失败：样片还在，节点照成功画；原因只挂在记录上，由节点下方那一行说（failedSampleFinalOf）。
  if (latest.status === 'error' && node.result && failedSampleFinalOf(runs)) return { status: 'success', error: undefined, progress: undefined }
  // 已有成品时重新生成失败：保留原图与 success（顶部进度不回退、不盖粉红遮罩），错误由卡下方可关闭提示条呈现。
  if (latest.status === 'error' && node.result?.url) return { status: 'success', error: latest.error || describeOpaqueFailure(null), progress: undefined }
  if (latest.status === 'error') return { status: 'error', error: latest.error || describeOpaqueFailure(null), progress: undefined }
  if (latest.status === 'recoverable') return { status: 'recoverable', error: latest.error || undefined, progress: undefined }
  return { status: 'idle', error: undefined, progress: undefined }
}

/** 已有成品（`result.url`）时保留在节点上的最近一次重生成失败，供卡下方可关闭提示条展示；运行中或可找回时不展示。 */
export function nodePreservedResultFailure(node: Pick<GenerationCanvasNode, 'status' | 'error' | 'result'>): string | null {
  if (!node.result?.url || !node.error) return null
  if (node.status === 'queued' || node.status === 'running' || node.status === 'recoverable') return null
  return node.error
}

/**
 * 节点当前挂着未处理的生成失败（空卡 `status === 'error'`，或已有成品重生成失败保留 `status === 'success'` + `error`）。
 * 批量「重试失败」与整组重试共用这一个真值，避免两处口径漂移。
 */
export function nodeHasGenerationError(node: Pick<GenerationCanvasNode, 'status' | 'error' | 'result'> | undefined | null): boolean {
  if (!node) return false
  return node.status === 'error' || Boolean(nodePreservedResultFailure(node))
}

/** Percent, narration and observation clocks are transient; task identity and takeover survive restart. */
export function nodeProgressChangesRecovery(node: GenerationCanvasNode, patch: NodeRunOutcomePatch): boolean {
  if (patch.status !== undefined && patch.status !== node.status) return true
  if (patch.runs && patch.runs !== node.runs) {
    const before = new Map((node.runs || []).map((run) => [run.id, run]))
    if (patch.runs.length !== before.size) return true
    const changed = patch.runs.some((run) => {
      const previous = before.get(run.id)
      return !previous
        || previous.status !== run.status
        || previous.taskId !== run.taskId
        || previous.taskKind !== run.taskKind
        || previous.settledCredits !== run.settledCredits
        || previous.remoteExpiresAt !== run.remoteExpiresAt
    })
    if (changed) return true
  }
  const progress = patch.progress
  if (!progress) return false
  const owner = node.runs?.find((run) => run.id === progress.runId)
  return (progress.runId !== undefined && progress.runId !== (node.progress?.runId ?? owner?.id))
    || (progress.taskId !== undefined && progress.taskId !== (node.progress?.taskId ?? owner?.taskId))
    || (progress.taskKind !== undefined && progress.taskKind !== (node.progress?.taskKind ?? owner?.taskKind))
}

/**
 * 结果永远进这一镜（钱花了，D4）：带号的结果按号结掉自己那条记录；不带号的只结掉在跑的制作记录（D6），别的记录一个字不动。
 * 比它新的运行已经成功、仍待找回或有未决异常，或已取消旧单晚于新单到达 → 只进版本历史，当前图不动（时间轴据此不对账）；否则成为当前图。
 */
export type NodeRunOutcomeOptions = Readonly<{
  /** Undo/redo rewind resets user-edited `meta` before replaying landed runs; only restore dimensions when the node's active `result` is still this result. */
  restoreLandedMediaMeta?: boolean
}>

function resultPatch(
  node: GenerationCanvasNode,
  { result, mediaDimensions, runId, contentJson: landedBody }: Extract<LandedNodeOutcome, { kind: 'result' }>,
  options?: NodeRunOutcomeOptions,
): NodeRunOutcomePatch {
  const runs = node.runs || []
  const index = runId ? runs.findIndex((run) => run.id === runId) : runs.findIndex((run) => isLiveRun(run) && isProductionRunRecord(run))
  const target = index >= 0 ? runs[index] : undefined
  const incomingIdentity = resultIdentity(result)
  const alreadyLanded = Boolean(runId && target?.status === 'success' && incomingIdentity && (
    (result.id && target.resultId === result.id) || target.resultIds?.includes(incomingIdentity)
    || node.history?.some((entry) => resultIdentity(entry) === incomingIdentity)
  ))
  if (alreadyLanded) {
    // 撤销重放：结果还在，正文可能被那一步带回去了。
    if (landedBody) return { contentJson: landedBody }
    if (options?.restoreLandedMediaMeta && mediaDimensions && node.result && resultIdentity(node.result) === incomingIdentity) {
      const restoredMeta = computeMediaMetaPatch({ resultType: result.type, meta: node.meta ?? {}, ...mediaDimensions, durationSeconds: result.durationSeconds })
      if (restoredMeta) return { meta: restoredMeta.meta }
    }
    return {}
  }

  // Older records only stored the last resultId. Carry it forward when the next batch item lands.
  const previousIds = target?.resultIds ?? (target?.resultId ? [target.resultId] : [])
  const patch: NodeRunOutcomePatch = {}
  const completedAt = result.createdAt || Date.now()
  // 写出来的字并进此刻的正文，和这条结果同一笔。重放用落地那一刻记下的整篇，不再判一次。
  const written = landedBody ? { contentJson: landedBody }
    : target?.writing ? landWriting(node.contentJson, { ...target.writing, text: result.text ?? target.writing.text }, true) : {}
  if (target && written.writing) {
    // 写完了，但原文动过：不换。这次不算这一镜的新版本（下游读的还是原文），字留在记录上给创作者看。
    const runsKept = replaceRun(runs, index, mergeRunRecord(target, { status: 'cancelled', writing: written.writing, completedAt }, completedAt))
    return { ...projectNodeDisplay(node, runsKept), runs: runsKept }
  }
  if (written.contentJson) patch.contentJson = written.contentJson
  const nextRuns = target
    ? replaceRun(runs, index, mergeRunRecord(target, {
        status: 'success',
        taskId: result.taskId ?? target.taskId,
        taskKind: getResultTaskKind(result) ?? target.taskKind,
        assetId: result.assetId ?? target.assetId,
        assetRefId: result.assetRefId ?? target.assetRefId,
        settledCredits: result.settledCredits ?? target.settledCredits,
        settledUsd: result.settledUsd ?? target.settledUsd,
        remoteExpiresAt: result.remoteExpiresAt ?? target.remoteExpiresAt,
        resultId: result.id,
        ...(incomingIdentity && { resultIds: [...previousIds, incomingIdentity] }),
        raw: result.raw ?? target.raw,
        completedAt,
        durationSeconds: result.durationSeconds ?? target.durationSeconds,
        progress: undefined,
        error: undefined,
        ...(target.writing ? { writing: undefined, ...sealApprovedText(node, target.writing, written.contentJson) } : {}),
      }, completedAt))
    : node.runs
  if (nextRuns !== node.runs) patch.runs = nextRuns
  const landed = appendNodeResultVersion(node, result)
  patch.history = landed.history
  patch.resultVersionMax = landed.resultVersionMax
  const currentIdentity = node.result ? resultIdentity(node.result) : undefined
  const targetOwnsCurrent = Boolean(target && node.result && (
    target.resultId === node.result.id || (currentIdentity && target.resultIds?.includes(currentIdentity))
  ))
  const lateCancelledTarget = target?.status === 'cancelled' || (target?.status === 'success' && !targetOwnsCurrent)
  const superseded = Boolean(
    (lateCancelledTarget && optimisticAttempt(node, runs))
    || (index > 0 && runs.slice(0, index).some((run) => {
      if (run.status === 'success' || run.status === 'recoverable') return true
      if (run.status === 'error') {
        const code = matchNomiErrorCode(run.error ?? '')
        if (code === 'submission-unknown' || code === 'custom-script-stalled') return true
      }
      return lateCancelledTarget && run.status !== 'cancelled'
    })),
  )
  if (superseded) return { ...patch, ...projectNodeDisplay(node, nextRuns || []) }
  // Freeze the existing visual footprint before switching from placeholder to result.
  // Intrinsic media dimensions still update metadata; they cannot move the canvas on completion.
  if (node.status === 'queued' || node.status === 'running' || isLiveRun(target)) {
    const footprint = resolveNodeVisualSize(node)
    patch.size = footprint
    patch.meta = { ...node.meta, previewHeight: footprint.height }
  }
  const mediaMetaPatch = mediaDimensions
    ? computeMediaMetaPatch({ resultType: result.type, meta: patch.meta ?? node.meta ?? {}, ...mediaDimensions, durationSeconds: result.durationSeconds })
    : null
  if (mediaMetaPatch) patch.meta = mediaMetaPatch.meta
  patch.result = landed.result
  return { ...patch, ...(liveDisplay(node, nextRuns || []) ?? { status: 'success', error: undefined, progress: undefined }) }
}

/** 写的时候正文没人动过：这一版就是批准过的那份输入写出来的，记下指纹，同一批里接着它的节点才放行。换掉了原文的，原文一起留下。 */
function sealApprovedText(node: GenerationCanvasNode, writing: TextWriting, landed: TiptapDocJson | undefined): Pick<GenerationNodeRunRecord, 'textDocumentDigest' | 'replaced'> {
  if (!landed || bodyFingerprint(node.contentJson) !== writing.before) return {}
  return { textDocumentDigest: textDocumentDigest(landed), ...(writing.into === 'end' ? {} : { replaced: node.contentJson }) }
}

type StatusOutcome = Extract<NodeRunOutcome, { kind: 'status' }>

/** Keep the upstream reply on the run while a free poll is in flight or returns a local observation. */
function outcomeError(node: GenerationCanvasNode, outcome: StatusOutcome, target?: GenerationNodeRunRecord): string | undefined {
  const { status, error } = outcome
  if (status === 'error') return error || node.error || describeOpaqueFailure(null)
  if (status === 'recoverable' || (outcome.transient && status === 'running')) {
    // Old projects may carry the reason only on the displayed node. Never borrow another run’s reply.
    const displayed = target === node.runs?.[0] ? node.error : undefined
    return recoverableFailureMessage(error, target?.error, displayed)
  }
  return undefined
}

/**
 * 带号：只改这次自己那条（已结束的不改），显示按记录算。不带号：改最新那条没结束的，显示照给的（D6）。
 * 「可找回」只从记录来（D5）：节点有运行记录、却没有一条没结束的，不带号的「可找回」写不出来，显示照记录重算——
 * 否则显示说可找回、记录说失败，下一次按号的写（重开后的续查）一重算，卡片就翻回红卡（2026-12-07 付费找回 PR0）。
 * 要把一条已结束的记录翻回可找回，只有 retrieval-reopened 这一个口。
 * 别的不带号显示（批量里上游失败的红、等待中的空闲）照旧照给的写；没有运行记录的节点，显示就是它唯一的账。
 */
function statusPatch(node: GenerationCanvasNode, outcome: StatusOutcome): NodeRunOutcomePatch {
  const { status, runId, settledCredits, settledUsd, durationSeconds } = outcome
  const runs = node.runs || []
  const index = runId ? runs.findIndex((run) => run.id === runId) : runs.findIndex((run) => !isEndedRun(run))
  const target = index >= 0 ? runs[index] : undefined
  if (!runId && !target && runs.length && status === 'recoverable') return projectNodeDisplay(node, runs)
  const nextError = outcomeError(node, outcome, target)
  // 停下、断掉也是一次运行的结尾：收到的字在这里并一次。
  const writing = (status === 'idle' || status === 'error') && !isEndedRun(target) ? target?.writing : undefined
  const written = writing ? landWriting(node.contentJson, { ...writing, text: outcome.text ?? writing.text }, false) : {}
  const body = written.contentJson ? { contentJson: written.contentJson } : {}
  const nextRuns = target && !isEndedRun(target)
    ? replaceRun(runs, index, mergeRunRecord(target, {
        status: status === 'idle' ? 'cancelled' : status,
        error: nextError,
        ...(writing ? { writing: written.writing } : {}),
        ...(settledCredits !== undefined ? { settledCredits } : {}),
        ...(settledUsd !== undefined ? { settledUsd } : {}),
        ...(durationSeconds !== undefined ? { durationSeconds } : {}),
      }))
    : node.runs
  const preserveGoodResult = status === 'error' && Boolean(node.result?.url)
  if (!runId) return { ...body, status: preserveGoodResult ? 'success' : status, error: target && status === 'running' ? undefined : nextError, progress: status === 'queued' || status === 'running' ? node.progress : undefined, runs: nextRuns }
  if (target) return { ...body, ...projectNodeDisplay(node, nextRuns || []), runs: nextRuns }
  // 记录里没有这个号：只有点下去还没准入、正占着显示的那一下能动显示。
  return optimisticAttempt(node, runs) === runId ? { status: preserveGoodResult ? 'success' : status, error: nextError, progress: undefined } : {}
}

/**
 * 「去重新取回」落到节点上（store 与装载时收口老存盘共用这一份）：
 * 只翻「失败、但任务号还在」的那一条；成功、取消、在跑、已经可找回的一个字不改（重复点是空操作）。
 */
export function retrievalReopenedPatch(node: Pick<GenerationCanvasNode, 'status' | 'error' | 'progress' | 'result' | 'runs'>, runId: string): NodeRunOutcomePatch {
  const runs = node.runs || []
  const index = runs.findIndex((run) => run.id === runId)
  const target = index >= 0 ? runs[index] : undefined
  if (!target || target.status !== 'error' || !String(target.taskId || '').trim()) return {}
  const nextRuns = replaceRun(runs, index, mergeRunRecord(target, { status: 'recoverable', error: target.error || node.error }))
  return { ...projectNodeDisplay(node, nextRuns), runs: nextRuns }
}

const SUBMISSION_UNKNOWN_TAG = 'NOMI_ERR::submission-unknown::'
/** 主进程说「交出去了、结果不明」时记录上的原话：出口据此分类成「先去核对再重发」。 */
const HOST_SUBMISSION_UNKNOWN = tagNomiError('submission-unknown', 'Previous submission result was not received')

/**
 * 主进程开着的那一笔落到节点上：身份是它自己的记录号，不是节点上最新那条。
 * 还在路上 → 这条记录可找回（重开后按这个号续查）；结果不明 → 这条记录失败、带「先去核对」的码。
 * 主进程是占用的正本：渲染端自己猜的取消 / 失败 / 在跑都让位；出过片的那条不动。
 */
function hostOpenRunPatch(node: GenerationCanvasNode, outcome: Extract<NodeRunOutcome, { kind: 'host-open-run' }>): NodeRunOutcomePatch {
  const runs = node.runs || []
  const index = runs.findIndex((run) => run.id === outcome.runId)
  const target = index >= 0 ? runs[index] : undefined
  if (target?.status === 'success' || (target?.projectId && target.projectId !== outcome.projectId)) return {}
  // A late failure can fill a blank after a crash but must not displace a different attempt.
  const stalled = outcome.reason === 'script_stalled'
  if (stalled && !target && (node.result || runs.length || node.error || (node.progress?.runId && node.progress.runId !== outcome.runId))) return {}
  const next = stalled
    ? { status: 'error' as const, error: outcome.error, taskId: undefined }
    : outcome.reason === 'in_flight'
      ? { status: 'recoverable' as const, error: target?.error }
      : { status: 'error' as const, error: target?.error?.includes(SUBMISSION_UNKNOWN_TAG) ? target.error : HOST_SUBMISSION_UNKNOWN }
  if (target && target.status === next.status && target.error === next.error && !(stalled && target.taskId)) return {}
  const nextRuns = target
    ? replaceRun(runs, index, mergeRunRecord(target, next))
    : insertRun(runs, { id: outcome.runId, projectId: outcome.projectId, startedAt: outcome.startedAt, updatedAt: outcome.startedAt, ...next })
  const display = projectNodeDisplay(stalled ? node : { ...node, progress: undefined }, nextRuns)
  return { ...display, runs: nextRuns }
}

function runStartedPatch(node: GenerationCanvasNode, run: GenerationNodeRunRecord): NodeRunOutcomePatch {
  // 上一次没换上的字、换掉的原文，留到这里为止。
  const earlier = (node.runs || []).map((entry) => (entry.writing || entry.replaced) && isEndedRun(entry) ? { ...entry, writing: undefined, replaced: undefined } : entry)
  const runs = insertRun(earlier, run)
  return { ...projectNodeDisplay(node, runs), runs }
}

function attemptStartedPatch(node: GenerationCanvasNode, progress: NodeProgressInput): NodeRunOutcomePatch {
  // 已经有一次在跑（记录里的，或先点、还没拿到准入回执的那一下）：它说了算，这一下等主进程的回话。
  if (displayOwningRun(node.runs || []) || optimisticAttempt(node, node.runs || [])) return {}
  return { status: 'queued', error: undefined, progress: mergeProgress(undefined, progress) }
}

function attemptRefusedPatch(node: GenerationCanvasNode, runId: string): NodeRunOutcomePatch {
  if (node.progress?.runId !== runId) return {}
  return projectNodeDisplay({ ...node, progress: undefined }, node.runs || [])
}

/** 进度按号收账（D2）：只写在跑的那条记录；显示只在这次正占着显示时跟着动。不带号的进度（本机处理、取回）落在跑的那条。 */
function progressPatch(node: GenerationCanvasNode, outcome: Extract<NodeRunOutcome, { kind: 'progress' }>): NodeRunOutcomePatch {
  const { progress, runId: outcomeRunId } = outcome
  if (!progress) return { progress: undefined }
  const runs = node.runs || []
  const runId = progress.runId ?? outcomeRunId ?? runs.find(isLiveRun)?.id
  const index = runId ? runs.findIndex((run) => run.id === runId) : -1
  const target = index >= 0 ? runs[index] : undefined
  // 底是同一次运行的进度：有记录读记录上的，没有就读显示上的（运行号不同的 mergeProgress 整份不要）。
  const nextProgress = mergeProgress(target?.progress ?? node.progress, progress, runId)
  const owner = displayOwningRun(runs)
  const nextStatus = node.status === 'queued' ? 'running' : node.status || 'running'
  if (target) {
    if (!isLiveRun(target)) return {}
    const nextRuns = replaceRun(runs, index, mergeRunRecord(target, {
      status: target.status === 'queued' ? 'running' : target.status,
      progress: nextProgress,
      taskId: nextProgress.taskId ?? target.taskId,
      taskKind: nextProgress.taskKind ?? target.taskKind,
    }, nextProgress.updatedAt))
    if (owner?.id !== target.id) return { runs: nextRuns }
    return { status: 'running', error: undefined, progress: nextProgress, runs: nextRuns }
  }
  if (!runId) return { status: nextStatus, error: outcome.transient && !runs.length ? node.error : undefined, progress: nextProgress }
  // 记录里没有这个号：只有点下去还没准入、正占着显示的那一下能动显示。
  if (node.progress?.runId === runId && !owner) return { status: nextStatus, error: undefined, progress: nextProgress }
  return {}
}

function writingPatch(node: GenerationCanvasNode, { runId, text }: Extract<NodeRunOutcome, { kind: 'text' }>): NodeRunOutcomePatch {
  const runs = node.runs || []
  const index = runs.findIndex((run) => run.id === runId)
  const target = runs[index]
  if (!isLiveRun(target) || !target?.writing || target.writing.text === text) return {}
  return { runs: replaceRun(runs, index, { ...target, writing: { ...target.writing, text } }) }
}

/** 这个结局落到节点上要改哪些字段（store 用 Object.assign 应用到草稿；盘上副本 spread 成新节点）。 */
export function nodeRunOutcomePatch(node: GenerationCanvasNode, outcome: NodeRunOutcome | LandedNodeOutcome, options?: NodeRunOutcomeOptions): NodeRunOutcomePatch {
  switch (outcome.kind) {
    case 'result': return resultPatch(node, outcome, options)
    case 'status': return statusPatch(node, outcome)
    case 'run-started': return runStartedPatch(node, outcome.run)
    case 'attempt-started': return attemptStartedPatch(node, outcome.progress)
    case 'attempt-refused': return attemptRefusedPatch(node, outcome.runId)
    case 'progress': return progressPatch(node, outcome)
    case 'retrieval-reopened': return retrievalReopenedPatch(node, outcome.runId)
    case 'host-open-run': return hostOpenRunPatch(node, outcome)
    case 'text': return writingPatch(node, outcome)
    case 'content': return { contentJson: outcome.contentJson }
  }
}

/**
 * 落地 = 系统事实，不是用户编辑：生成结果 / 文本定稿。整写的门（撤销 / 重做、外部写、放回节点）怎么对待它们，
 * 只由画布写边界的统一提交口决定（store/canvasDocumentCommit.ts）。
 */
export type LandedNodeOutcome =
  /** `contentJson`：文本结果并进正文之后的整篇。 */
  | (Extract<NodeRunOutcome, { kind: 'result' }> & Readonly<{ contentJson?: TiptapDocJson }>)
  /** 没有结果版本、只有正文：停下 / 断掉时接上的那半段；旧版本的文本定稿也这么记。 */
  | Readonly<{ kind: 'content'; contentJson: TiptapDocJson }>

/** 一个结局落下去之后日志上记什么：正文动了就连整篇一起记。没换上的结果不是落地，不记。 */
export function landedRecord<T extends HeldNodeOutcome>(outcome: T, patch: NodeRunOutcomePatch): T | LandedNodeOutcome | undefined {
  const { contentJson } = patch
  if (outcome.kind !== 'result') return contentJson ? { kind: 'content', contentJson } : outcome
  if (patch.runs?.some((run) => run.id === outcome.runId && run.writing)) return undefined
  return contentJson ? { ...outcome, contentJson } : outcome
}

/**
 * 节点不在时到达的结局（生成中被删了——删节点不取消上游任务，钱已花）：按 nodeId 暂存在 store，
 * 任何一扇门把节点带回来时由统一提交口按顺序落上去。除了落地，运行开始 / 结束状态、被拒也要记——节点回来时它的运行态只能从这里来。
 */
export type HeldNodeOutcome =
  | LandedNodeOutcome
  | Extract<NodeRunOutcome, { kind: 'status' }>
  | Extract<NodeRunOutcome, { kind: 'run-started' }>
  | Extract<NodeRunOutcome, { kind: 'attempt-refused' }>
  | Extract<NodeRunOutcome, { kind: 'retrieval-reopened' }>
  | Extract<NodeRunOutcome, { kind: 'host-open-run' }>

/** Reapply every system-owned outcome in arrival order when a node returns to the document. */
export function reapplyLandedOutcomes(
  node: GenerationCanvasNode,
  outcomes: readonly HeldNodeOutcome[],
): { node: GenerationCanvasNode; outcomes: HeldNodeOutcome[] } {
  return outcomes.reduce<{ node: GenerationCanvasNode; outcomes: HeldNodeOutcome[] }>((current, outcome) => {
    const patch = nodeRunOutcomePatch(current.node, outcome)
    const record = landedRecord(outcome, patch)
    return { node: { ...current.node, ...patch }, outcomes: record ? [...current.outcomes, record] : current.outcomes }
  }, { node, outcomes: [] })
}
