// Collapse repeated work; uncertain assistant text remains visible (B2a).
import type { ToolReceipt, V4FlowItem, V4ToolStatus } from './agentPanelV4Types'

type Translate = (key: string, options?: Record<string, unknown>) => string

/** 一段「工作」的边界：用户气泡、任务卡、介入相关的任何东西都会把它截断。 */
function isWorkItem(item: V4FlowItem): boolean {
  // A waiting tool stays visible beside its decision, outside the folded work history. So does a
  // timeline edit: what it changed, or that nothing changed, is what replaced asking first.
  // A live retry backoff row also stays outside the collapsed process so its countdown stays visible.
  return (item.kind === 'tool' && item.receipt.status !== 'approval-requested' && !item.receipt.ownRow)
    || item.kind === 'assistant' || (item.kind === 'thinking' && !item.retry)
}

/**
 * 相邻收据折成**一行**时的分组键：同一个动作 + 同一句人话标签才算同一行。
 * 分隔符用转义的 U+0000：标签是人话，任何可见字符都可能出现在里面，撞了就会把两个不同的工具
 * 当成同一组折起来。裸 NUL 会让整个文件对 grep/git 变成二进制（`check:nul-bytes`），所以写转义。
 */
function groupKey(receipt: ToolReceipt): string {
  return `${receipt.action}\u0000${receipt.label}`
}

/**
 * 「这是**同一次自纠**吗」——和「是不是同一行」是两个问题，判据也不同（2026-09-21）。
 *
 * 此前两个问题共用 `action + label` 一把尺子，而 `label` 是跟着参数走的人话摘要：
 * 模型换了参数重发，label 就变了，于是同一次自纠永远被认成两件不同的事——
 * 重试数恒为 0，被退回的那一次永远等不到它的后继，回合结束还挂着一条红条
 * （实测：**成功**的回合里也挂着）。自纠的身份是「它又去做同一类事了」，不是那一次的措辞。
 */
function retryKey(receipt: ToolReceipt): string {
  return receipt.action
}

/**
 * 一组同名收据 → 一行。
 *
 * `status` 取「这一组最后落在哪个态」，但**全失败**是一个独立的说法：
 * 六条里五条失败一条成功，和六条全失败，对用户是两件事。
 */
function toolGroupFor(receipts: readonly ToolReceipt[], t: Translate): V4FlowItem {
  const failures = receipts.filter((receipt) => receipt.status === 'output-error')
  const denials = receipts.filter((receipt) => receipt.status === 'output-denied' && !receipt.answered)
  const allFailed = failures.length === receipts.length
  const allDenied = denials.length === receipts.length
  const last = receipts[receipts.length - 1]!
  const normalizedLastStatus: V4ToolStatus = last.status === 'output-denied' && last.answered ? 'output-available' : last.status
  const status: V4ToolStatus = allFailed
    ? 'output-error'
    : allDenied
      ? 'output-denied'
      : normalizedLastStatus
  // 原因取**第一条**失败的摘要：后面几次是同一个错的复读，第一条才是模型撞上的那堵墙。
  const reason = failures[0]?.summary
  // 全停在同一个词上（都是「中断」）就写那个词：他自己叫停的几步不是「全部失败」。
  const said = (allFailed || allDenied) && receipts.every((receipt) => receipt.trailing === last.trailing) ? last.trailing : undefined
  const trailing = said ? said : allFailed
    ? t('agentPanelV4.toolGroupAllFailed')
    : allDenied
      ? t('agentPanelV4.toolGroupAllDenied')
      : failures.length && denials.length
        ? `${t('agentPanelV4.toolGroupSomeFailed', { count: failures.length })} · ${t('agentPanelV4.toolGroupSomeDenied', { count: denials.length })}`
        : failures.length
          ? t('agentPanelV4.toolGroupSomeFailed', { count: failures.length })
          : denials.length
            ? t('agentPanelV4.toolGroupSomeDenied', { count: denials.length })
            : t('agentPanelV4.toolGroupAllDone')
  return {
    kind: 'tool-group',
    label: receipts[0]!.label,
    action: receipts[0]!.action,
    status,
    count: receipts.length,
    trailing,
    ...(reason ? { reason } : {}),
    receipts,
  }
}

/**
 * 相邻同名的收据切成若干段；只有 ≥2 的那段才折。
 *
 * 一轮落定后还没做成的那一次自己占一行，原因就写在这一行上、只写一次（2026-12-27：此前行上一句、底下红条又一句，
 * 两处都截断）。整段都没成 = 同一堵墙的复读，并进这一行计数，原因取第一次撞上的那句。
 * 说不出原因的仍是普通收据：行尾已经写着「失败」。
 */
function emitTools(receipts: readonly ToolReceipt[], unresolved: ReadonlySet<ToolReceipt>, t: Translate): V4FlowItem[] {
  const out: V4FlowItem[] = []
  const flush = (run: readonly ToolReceipt[]): void => {
    if (!run.length) return
    const last = run[run.length - 1]!
    const allFailed = run.every((receipt) => receipt.status === 'output-error')
    const told = unresolved.has(last) ? (allFailed ? run.find((receipt) => receipt.summary) : last.summary ? last : undefined) : undefined
    if (told) {
      if (!allFailed) flush(run.slice(0, -1))
      out.push({ kind: 'tool-failed', receipt: { ...told, summary: told.summary! }, count: allFailed ? run.length : 1 })
    } else out.push(run.length === 1 ? { kind: 'tool', receipt: last } : toolGroupFor(run, t))
  }
  let run: ToolReceipt[] = []
  for (const receipt of receipts) {
    // 停止和待核对各说各的，不能并入相邻的「全做完」或「全失败」。
    if (receipt.stopOutcome || stoppedByUser(receipt) || receipt.rereadAfterHandEdit) {
      flush(run); run = []
      flush([receipt])
      continue
    }
    if (run.length && groupKey(run[0]!) !== groupKey(receipt)) { flush(run); run = [] }
    run.push(receipt)
  }
  flush(run)
  return out
}

// 「待核对」优先。旧生成单认停止指针，关闭时的读片进度认工具留下的具名回执；裸取消码可能来自别处。
const stoppedByUser = (receipt: ToolReceipt): boolean => receipt.stopOutcome !== 'check'
  && (receipt.stopOutcome === 'stopped' || receipt.generation?.stopped === true
    || (receipt.failure?.code === 'capability_cancelled' && Boolean(receipt.failure.creatorSentence)))

type FlowTiming = {
  turns: readonly { turnId: string; createdAt: string; updatedAt: string }[]
  liveTurnId?: string
  elapsedSeconds: number
}

function isStretchRunning(
  stretch: readonly V4FlowItem[],
  receipts: readonly ToolReceipt[],
  turn: FlowTiming['turns'][number] | undefined,
  timing: FlowTiming | undefined,
  live: boolean | undefined,
  awaitingUser: boolean | undefined,
  index: number,
  end: number,
  lastUserIndex: number,
  flowLength: number,
): boolean {
  if (turn) return timing?.liveTurnId === turn.turnId
  if (live === false) return false
  const tail = stretch[stretch.length - 1]
  const stretchSettledByAssistant = stretch.some(item => item.kind === 'assistant' && item.status === 'interrupted')
    || (tail?.kind === 'assistant' && tail.status !== 'streaming')
  const inLiveTail = live === true && !awaitingUser && index > lastUserIndex
    && end === flowLength && !stretchSettledByAssistant
  if (inLiveTail) return true
  if (awaitingUser || (live !== undefined && index <= lastUserIndex)) return false
  return receipts.some(receipt => receipt.status === 'input-streaming' || receipt.status === 'input-available')
    || stretch.some(item => item.kind === 'thinking'
      ? item.streaming === true
      : item.kind === 'assistant' && item.status === 'streaming')
}

function countActiveRetries(attempts: readonly ToolReceipt[], currentActive: ToolReceipt | undefined): number {
  if (!currentActive || currentActive.rereadAfterHandEdit) return 0
  const activeIndex = attempts.lastIndexOf(currentActive)
  const activeKey = retryKey(currentActive)
  let currentRetries = 0
  for (let i = activeIndex - 1; i >= 0; i -= 1) {
    const prior = attempts[i]!
    if (retryKey(prior) !== activeKey) continue
    if (prior.status === 'output-error') currentRetries += 1
    else break
  }
  return currentRetries
}

function resolveProcessLabel(params: {
  running: boolean
  activeProgress: string | undefined
  attempt: number
  currentActive: ToolReceipt | undefined
  streamingAssistant: boolean
  streamingThoughtLabel: string | undefined
  summaryLabel: string
  t: Translate
}): string {
  const { running, activeProgress, attempt, currentActive, streamingAssistant, streamingThoughtLabel, summaryLabel, t } = params
  if (!running) return summaryLabel
  if (activeProgress) return activeProgress
  if (attempt > 0) return t('agentPanelV4.processAttempt', { count: attempt })
  if (currentActive) return currentActive.label
  if (streamingAssistant) return summaryLabel
  return streamingThoughtLabel || t('agentPanelV4.thinkingLabel')
}

function resolveProcessOutcome(params: {
  running: boolean
  receipts: readonly V4ToolReceipt[]
  stretch: readonly V4FlowItem[]
  unresolved: readonly V4ToolReceipt[]
  checks: readonly V4ToolReceipt[]
  retried: readonly V4ToolReceipt[]
  last: V4ToolReceipt
  t: Translate
}): { failed: string; stopped: boolean; summaryLabel: string } {
  const { running, receipts, stretch, unresolved, checks, retried, last, t } = params
  // 选择连接没完成时，设置页可能已经打开。收起后也保留窗口给出的具体原因。
  const first = unresolved[0]
  const selection = first?.failure?.code === 'model_connection_not_found' || first?.failure?.code === 'model_selection_interrupted'
    ? first.summary : undefined
  const failed = [
    unresolved.length > 1
      ? t('agentPanelV4.processFailedMore', { count: unresolved.length, name: selection || first!.label })
      : first && (selection || t('agentPanelV4.processFailed', { name: first.label })),
    checks.length > 0 && t('agentPanelV4.spendCard.pointerUnclear'),
  ].filter(Boolean).join(' · ')
  // 拆片的中断句带着镜号，比通用的停止提示更具体。真正的失败和待核对仍优先。
  const progress = last.failure?.code === 'capability_cancelled' && stoppedByUser(last) ? last.summary : undefined
  const stopped = Boolean(!running && !failed && (progress || (!retried.length && receipts.some(stoppedByUser)
    && !stretch.some(item => item.kind === 'assistant' && item.status === 'interrupted'))))
  const summaryLabel = stopped ? progress ?? t('agentPanelV4.stoppedNotice')
    : retried.length ? t('agentPanelV4.processSummaryWithRetries', { count: retried.length, tools: receipts.length })
    : t('agentPanelV4.processSummary', { count: receipts.length })
  return { failed, stopped, summaryLabel }
}

/** One process per work stretch. Assistant text remains visible even before a call. */
export function collapseV4Flow(
  flow: readonly V4FlowItem[],
  t: Translate,
  timing?: FlowTiming,
  live?: boolean,
  awaitingUser?: boolean,
): readonly V4FlowItem[] {
  const out: V4FlowItem[] = []
  let lastUserIndex = -1
  for (let i = flow.length - 1; i >= 0; i -= 1) {
    if (flow[i]!.kind === 'user') { lastUserIndex = i; break }
  }
  let index = 0
  while (index < flow.length) {
    if (!isWorkItem(flow[index]!)) { out.push(flow[index]!); index += 1; continue }
    let end = index
    while (end < flow.length && isWorkItem(flow[end]!)) end += 1
    const stretch = flow.slice(index, end)
    const receipts = stretch.flatMap(item => item.kind === 'tool' ? [item.receipt] : [])
    if (!receipts.length) { out.push(...stretch); index = end; continue }
    const last = receipts[receipts.length - 1]!
    const turn = timing?.turns.find(entry => entry.turnId === last.turnId)
    const running = isStretchRunning(stretch, receipts, turn, timing, live, awaitingUser, index, end, lastUserIndex, flow.length)
    const work = stretch.filter(item => item.kind !== 'assistant')
    // 叫停下一次并不说明上一次失败已经解决；待核对的写入也不能算作重试。
    const attempts = receipts.filter(receipt => !receipt.rereadAfterHandEdit && !receipt.stopOutcome && !stoppedByUser(receipt))
    const checks = running ? [] : receipts.filter(receipt => receipt.stopOutcome === 'check')
    // An unsuccessful attempt counts as a retry only if the same operation was attempted again.
    const retried = attempts.filter((receipt, at) => receipt.status === 'output-error'
      && attempts.slice(at + 1).some(next => retryKey(next) === retryKey(receipt)))
    // 「还没解决」只有**回合落定之后**才算得准（2026-09-21）。
    //
    // 回合还在跑的时候，刚被退回、模型正准备重发的那一次后面**当然**还没有后继——
    // 按这个判据它就是「未解决」，于是当场弹一条红条：停止钮还亮着，上面已经排了三条红
    // （真截图 v4-reconcile/now-A1-panel.png）。判据没错，只是算早了一拍。
    // 定稿的规则是「每个时刻只有一个东西在动」＋「失败跟着它那一行走」——跑着的时候
    // 那个「在动的东西」就是过程行自己，它会在摘要里说「第 N 次尝试」。
    const unresolved = running ? [] : attempts.filter((receipt, at) => receipt.status === 'output-error'
      && !attempts.slice(at + 1).some(next => retryKey(next) === retryKey(receipt)))
    const duration = turn ? (running ? timing!.elapsedSeconds : (Date.parse(turn.updatedAt) - Date.parse(turn.createdAt)) / 1000) : undefined
    const elapsed = duration !== undefined && Number.isFinite(duration) ? `${Math.max(0, Math.round(duration))}s` : undefined
    // Thinking is one process-level disclosure, never a receipt between tools.
    // Keep original receipt indices for actions; merging thoughts must not reindex tools.
    const details: { item: V4FlowItem; index: number }[] = []
    let taken = 0
    for (const item of emitTools(receipts, new Set([...unresolved, ...checks]), t)) {
      const first = receipts[taken]!
      details.push({ item, index: index + stretch.findIndex(entry => entry.kind === 'tool' && entry.receipt === first) })
      taken += item.kind === 'tool-group' || item.kind === 'tool-failed' ? item.count : 1
    }
    const thoughts = stretch.filter(item => item.kind === 'thinking')
    const text = thoughts.map(item => item.text).filter(Boolean).join('\n\n')
    if (!running && text) details.unshift({
      item: { kind: 'thinking', label: t('agentPanelV4.thinkingDone'), meta: '', text, streaming: false },
      index: index + stretch.findIndex(item => item.kind === 'thinking'),
    })
    const activeReceipts = receipts.filter(receipt => receipt.status === 'input-streaming' || receipt.status === 'input-available')
    const currentActive = activeReceipts.at(-1)
    const currentRetries = running ? countActiveRetries(attempts, currentActive) : 0
    // 回合中说重试（2026-09-21 用户拍板②）：摘要一句「第 N 次尝试」，展开才见那句灰字。
    const attempt = currentRetries > 0 ? currentRetries + 1 : 0
    const activeProgress = activeReceipts.filter(receipt => receipt.progress).at(-1)?.progress
    const streamingThought = [...thoughts].reverse().find(item => item.streaming === true)
    const streamingAssistant = stretch.some(item => item.kind === 'assistant' && item.status === 'streaming')
    const { failed, stopped, summaryLabel } = resolveProcessOutcome({
      running,
      receipts,
      stretch,
      unresolved,
      checks,
      retried,
      last,
      t,
    })
    out.push({
      identity: stretch[0]?.identity ? `${stretch[0].identity}:process` : undefined, kind: 'process', running, toolCount: receipts.length, retries: retried.length,
      ...(failed ? { failed } : {}),
      // 展开才见的那句灰字。**不做成一条 thinking 明细**：明细里的 kind 有各自的契约
      // （C77：跑着的过程行不摆思考明细），借它的壳说别的话迟早撞车。
      ...(attempt > 0 ? { retryNote: t('agentPanelV4.processRetryingDetail') } : {}),
      label: resolveProcessLabel({
        running,
        activeProgress,
        attempt,
        currentActive,
        streamingAssistant,
        streamingThoughtLabel: streamingThought?.label,
        summaryLabel,
        t,
      }),
      ...(stopped ? { stopped: true as const } : {}),
      ...(elapsed ? { elapsed } : {}), details,
      segments: work.flatMap(item => item.kind === 'thinking' ? [item.meta || item.label] : []),
    })
    out.push(...stretch.filter(item => item.kind === 'assistant'))
    index = end
  }
  return Object.freeze(out)
}
