import { describeOpaqueFailure } from '../../../observability/opaqueFailure'
import { lastDeconstructModelChoice } from './shotTableModelChoice'
import { readShotTable, type DeconstructionShotTableDocument } from '../../../../../electron/shared/canvas/shotTable'
import { getDesktopBridge } from '../../../../desktop/bridge'
import { isProjectExecutionContextCurrent, type ProjectExecutionContext } from '../../../project/projectCanvasReadSurface'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { withCanvasGestureContext } from '../../events/canvasGestureContext'
import { pushUndoSnapshot, getUndoJournalGeneration } from '../../events/canvasPatchHistory'
import { interruptPendingCanvasWrite, whenCanvasWriteBoundarySettled } from '../../events/canvasWriteBoundary'
import { resolveNodeVisualSize } from '../nodeSizing'
import { readNodeDeconstruction, type StoredDeconstructionResult } from '../deconstructionTypes'
import { createDeconstructionShotTable, deconstructionResultToShotTable, factRowId } from './shotTableFacts'
import {
  canRestartDeconstruction,
  convergedDeconstructionEntries,
  isDeconstructionRunCancelled,
  markDeconstructionCancelled,
  deconstructionReading,
  needsDeconstructionQuote,
  noteDeconstructionReading,
  noteShotReread,
  registerDeconstructionRun,
  releaseDeconstructionRun,
} from './deconstructionLifecycle'
import i18n from '../../../../i18n'
import { resolveUsableAssistantModelPref } from '../../../ai/resolveUsableAssistantModelPref'

/**
 * 读图腿用哪个模型，随这张表走（整表重拆与单镜重试同一份）：表上记着用户选的 `visionModel` 就是显式身份；
 * 没选过才带「用户在 Agent 面板选的脑」作**软偏好**（主进程判它能不能读图、此刻可不可用，用不了就回自动）。
 */
async function visionLegPayload(table: DeconstructionShotTableDocument) {
  const chosen = table.source.visionModel
  if (chosen) return { vision: chosen }
  const preferred = await resolveUsableAssistantModelPref()
  return preferred?.vendorKey ? { visionPreferred: preferred } : {}
}

/** 问剩余报价和真正开拆带同一张表的输入，单镜重读也沿用同一份读图参数。 */
async function readingInputs(table: DeconstructionShotTableDocument) {
  return {
    ...await visionLegPayload(table),
    customColumns: table.columns.filter(column => column.kind === 'custom').map(column => ({ name: column.columnId, hint: column.hint || column.labelKey })),
  }
}

async function tableRequest(nodeId: string, table: DeconstructionShotTableDocument, videoUrl: string, project: ProjectExecutionContext, requestId: string,
  transcribe: DeconstructionShotTableDocument['source']['transcribeModel'] | 'cloud' = table.source.transcribeModel) {
  return {
    nodeId, videoUrl, requestId, projectId: project.binding.projectId, projectBinding: project.binding,
    ...(transcribe ? { transcribe } : {}), ...await readingInputs(table),
  }
}

export async function quoteRemainingShots(nodeId: string, table: DeconstructionShotTableDocument, project: ProjectExecutionContext, signal: AbortSignal) {
  const video = getDesktopBridge()?.video
  const url = useGenerationCanvasStore.getState().nodes.find(node => node.id === table.source.sourceNodeId)?.result?.url
  if (!video || !url) return null
  const request = await tableRequest(nodeId, table, url, project, crypto.randomUUID())
  if (signal.aborted || project.signal.aborted) return null
  const cancel = () => stopMainDeconstruction(request.requestId)
  signal.addEventListener('abort', cancel, { once: true })
  try {
    return await video.quoteDeconstruction(request)
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

/**
 * 撤主进程那次拆解（按 requestId，2026-10-27）。不等回话：撤了之后主进程不再起新的抽帧 / 读图 / 转写、
 * 不再进付费闸，那次 `deconstruct` 回 `null`。已经过了付费闸的那一次照常结算（在途断开是第二刀）。
 */
function stopMainDeconstruction(requestId: string): void {
  void getDesktopBridge()?.video?.cancelDeconstruct?.({ requestId })
}

async function writeTable(
  tableNodeId: string,
  canWrite: () => boolean,
  update: (current: DeconstructionShotTableDocument) => DeconstructionShotTableDocument | undefined,
  userEdit = false,
): Promise<boolean> {
  await whenCanvasWriteBoundarySettled()
  if (!canWrite()) return false
  const store = useGenerationCanvasStore.getState()
  const node = store.nodes.find((entry) => entry.id === tableNodeId)
  const current = readShotTable(node?.meta)
  if (!node || current?.source.kind !== 'deconstruction' || !('columns' in current)) return false
  const next = update(current)
  if (!next) return false
  const patch = { meta: { ...node.meta, shotTable: next } }
  if (!userEdit) store.applyRunOutcome(tableNodeId, { kind: 'writeback', patch })
  else {
    pushUndoSnapshot()
    // eslint-disable-next-line background-writeback/no-restricted-syntax -- 他亲手改表的一笔，要撤得掉
    store.updateNode(tableNodeId, patch, { history: false })
  }
  return true
}

/** One source, one view. Reopening legacy evidence migrates it without calling the model again. */
export function ensureDeconstructionShotTable(sourceNodeId: string): string | undefined {
  const store = useGenerationCanvasStore.getState()
  const existing = store.nodes.find((node) => {
    const table = readShotTable(node.meta)
    return node.kind === 'shot_table' && table?.source.kind === 'deconstruction' && table.source.sourceNodeId === sourceNodeId
  })
  if (existing) { store.selectNodes([existing.id]); return existing.id }
  const source = store.nodes.find((node) => node.id === sourceNodeId)
  if (!source) return undefined
  let table = createDeconstructionShotTable(sourceNodeId, source.title)
  const legacy = readNodeDeconstruction(source.meta)
  if (legacy) table = deconstructionResultToShotTable(table, legacy)
  // 新表带上这个项目最近一次拆解选过的读图 / 转写模型：表建出来、还没拆，用户在下方拆解栏看得见也改得了（2026-10-18 拆解前选模型）。
  table = { ...table, source: { ...table.source, ...lastDeconstructModelChoice(store.nodes) } }
  interruptPendingCanvasWrite()
  pushUndoSnapshot()
  return withCanvasGestureContext({ source: 'user', txnId: `shot-table-${sourceNodeId}-${Date.now()}`, suppressUndoBarriers: true }, () => {
    // 事实表 + 出处边是一个原子动作；源不是视频（拆解入口）→ 返回 null，什么都不建。已有的表走上面的 existing 分支，不再连边。
    const node = store.addDerivedOutput({
      sourceNodeId,
      kind: 'shot-table',
      node: {
        kind: 'shot_table', title: source.title, categoryId: source.categoryId,
        position: { x: source.position.x + resolveNodeVisualSize(source).width + 80, y: source.position.y },
        meta: { shotTable: table },
      },
    })
    if (!node) return undefined
    store.selectNodes([node.id])
    return node.id
  })
}

/** 拆着的时候他点过「重读这一镜」、读出来了的：整份结果里它还是「没读出来」，换成重读回来的那份。台词以整份为准。 */
function withRereads(result: StoredDeconstructionResult, tableNodeId: string): StoredDeconstructionResult {
  const shots = result.shots.map((shot) => {
    const again = shot.visionFailed ? deconstructionReading(tableNodeId)?.find((entry) => entry.index === shot.index)?.read : undefined
    return again && !again.visionFailed ? { ...again, dialogue: shot.dialogue, carriedOver: shot.carriedOver } : shot
  })
  return { ...result, shots, failedShotIndexes: shots.filter((shot) => shot.visionFailed).map((shot) => shot.index) }
}

/** The returned promise owns the engine call; progress never advances on timers. */
export async function deconstructToShotTable(
  sourceNodeId: string,
  project: ProjectExecutionContext,
  /**
   * 这次对白走哪条转写线。不给 = 沿用自动解析。
   * `'cloud'` 是本地那条挂了之后用户点「改用云端重试」传进来的——**必须是显式动作**，
   * 代码不许在失败时自己切（那样用户会在不知情的情况下花钱，也就再没人知道本地那条坏了）。
   */
  transcribe?: { vendorKey: string; modelKey: string } | 'cloud',
  resumeQuoteId?: string,
): Promise<string | undefined> {
  const { projectId } = project.binding
  const generation = getUndoJournalGeneration()
  // 发起拆解那一刻签发的原项目仍有效才写回（A→B→A 也不复活）。
  const canWrite = () => getUndoJournalGeneration() === generation && isProjectExecutionContextCurrent(project)
  const id = ensureDeconstructionShotTable(sourceNodeId)
  if (!id) return undefined
  const store = useGenerationCanvasStore.getState()
  const source = store.nodes.find((node) => node.id === sourceNodeId)
  const table = readShotTable(store.nodes.find((node) => node.id === id)?.meta)
  if (!source || !table || table.source.kind !== 'deconstruction' || !('columns' in table)) return id
  // 能不能再起一次由终态 owner 答（`running` 会起第二条，`ready` 已经有结果）。
  // 中断 / 取消都是可以再起的终态——它们正是「找回入口」通向的地方。
  if (!canRestartDeconstruction(table.source.status)) return id
  // 其它入口只能选中停在涨价的表，不能替他点还没看过的新价。
  if (needsDeconstructionQuote(table.source) && !resumeQuoteId) return id
  const deconstruct = getDesktopBridge()?.video?.deconstruct
  if (!deconstruct || !projectId || !source.result?.url) {
    await writeTable(id, canWrite, current => ({ ...current, source: { ...current.source, status: 'failed', errorMessage: i18n.t('generationCommon.node.deconstruct.desktopOnly') } }))
    return id
  }
  const started = await writeTable(id, canWrite, current => !canRestartDeconstruction(current.source.status)
    ? undefined : { ...current, source: { ...current.source, status: 'running', errorMessage: undefined, failureKind: undefined }, updatedAt: new Date().toISOString() })
  if (!started || !canWrite()) return id
  const requestId = crypto.randomUUID()
  // 在飞登记：从这里到 finally 之间，`running` 这一格才由一个**活着的 promise** 作保。
  // 登记与这个渲染进程同寿命——进程没了它自然空，下次读回来的 running 会被判为中断。
  registerDeconstructionRun(id, requestId)
  // 项目被换走 / 窗口要关：撤主进程那次拆解（同一个取消口；主进程按项目会话复核也会自己停）。
  const stopMain = (): void => { stopMainDeconstruction(requestId) }
  project.signal.addEventListener('abort', stopMain, { once: true })
  const unsubscribe = getDesktopBridge()?.video?.onDeconstructionProgress?.((event) => {
    if (event.requestId !== requestId || event.projectId !== projectId || !canWrite()) return
    if ('reading' in event) { noteDeconstructionReading(id, requestId, event.reading); return }
    // detail 是阶段内部那句更细的话（本地转写的下载/分段进度）。主进程按用户语言生成好再发，
    // 渲染层原样显示——同一句话不在两边各拼一次。
    void writeTable(id, canWrite, current => ({ ...current, source: { ...current.source, phase: event.phase, progressDetail: event.detail || undefined } }))
  })
  try {
    const request = await tableRequest(id, table, source.result.url, project, requestId, transcribe)
    if (project.signal.aborted || !canWrite() || isDeconstructionRunCancelled(id, requestId)) return id
    const result = await deconstruct({ ...request, resumeQuoteId })
    // 主进程回 null = 这次拆解被停下了（用户取消 / 项目换了 / 窗口没了）：不写结果、不落失败；
    // 表的终态由取消那一下（已取消）或下面 finally 的收敛（已中断）给。
    if (!result) return id
    // A completion from a departed project must never write into its successor.
    if (!canWrite()) return id
    // 用户在这次跑的中途按了「取消」：结果作废，取消态是终态，不许被迟到的 ready 拽回去。
    if (isDeconstructionRunCancelled(id, requestId)) return id
    // 报价卡上他说了不：和点「取消拆解」是同一件事，不是失败。
    if ('declined' in result) { cancelDeconstruction(id); return id }
    if (result.retryShot) return id
    await writeTable(id, canWrite, current => deconstructionResultToShotTable({ ...current, source: { ...current.source, progressDetail: undefined } }, withRereads(result, id)))
  } catch (error) {
    if (!canWrite()) return id
    if (isDeconstructionRunCancelled(id, requestId)) return id
    // 引擎侧任何一条挂了（ffmpeg 子进程被杀 / 供应商超时 / 抽帧失败）都在这里落失败态并带上原话。
    await writeTable(id, canWrite, current => ({ ...current, source: { ...current.source, status: 'failed', progressDetail: undefined, errorMessage: describeOpaqueFailure(error) } }))
  } finally {
    project.signal.removeEventListener('abort', stopMain)
    unsubscribe?.()
    releaseDeconstructionRun(id, requestId)
    // 终态兜底：上面每一条 `return id` 都是「这次调用不许把结果写进这张表」，
    // 但**表不能因此停在 running**——那正是 T-ED-06 那一格。
    settleInterruptedDeconstructions()
  }
  return id
}

/**
 * 把当前画布上所有「停在 running 却没有在飞调用」的表收敛到中断态。
 *
 * 为什么是**整张画布扫一遍**而不是只写发起时那个 id：收敛不是一次「完成结果」，
 * 它不携带引擎的任何产出，而是一句关于**此刻这张画布**的真话——
 * 「这个节点上没有活着的调用」。所以它不需要、也不该套那道「原项目仍当前」的写回闸
 * （那道闸挡的是迟到的**结果**）；反过来，正因为判据只来自当前画布 + 当前在飞登记，
 * 它也不可能把话写进别的项目：换了项目，扫的就是那个项目的画布，结论照样为真。
 */
function settleInterruptedDeconstructions(): void {
  const store = useGenerationCanvasStore.getState()
  // 扫描与判据都在 owner 那一份里；这里只负责**怎么落笔**——走 updateNode 而不是直接
  // setState，才会进持久化与事件日志（收敛结果本身也要能跨重启留下来）。
  for (const { node, table } of convergedDeconstructionEntries(store.nodes)) {
    store.applyRunOutcome(node.id, { kind: 'writeback', patch: { meta: { ...node.meta, shotTable: { ...table, updatedAt: new Date().toISOString() } } } })
  }
}

/**
 * 用户取消这次拆解：撤主进程那次拆解（第二条 IPC，按 requestId；2026-10-27 之前 invoke 没有取消口，
 * 取消只是把结果作废、主进程照样把报价的调用发满），同时**把这次调用的结果作废**：迟到的东西不再写进表。
 *
 * 为什么取消是独立一格而不是 `failed`：没出错，是用户不要了。把它记成失败会在日志、
 * 在「这台机器上拆解成功率」里都留下一条假的失败。
 */
export function cancelDeconstruction(tableNodeId: string): void {
  // 没有在飞的调用却停在 running = 这次拆解**早就已经死了**（进程重启前留下的影子）。
  // 那一下点击仍然必须有反应：按 owner 的判据落中断态，而不是一颗点不动的按钮——
  // 「看着能点、点了没事」正是 T-ED-06 那一格的另一种形态。
  const requestId = markDeconstructionCancelled(tableNodeId)
  if (!requestId) { settleInterruptedDeconstructions(); return }
  // 当场撤：主进程不再起新的抽帧 / 读图 / 转写，不再进付费闸（已经过了闸的那一次照常结算）。
  stopMainDeconstruction(requestId)
  const store = useGenerationCanvasStore.getState()
  const node = store.nodes.find((entry) => entry.id === tableNodeId)
  const table = readShotTable(node?.meta)
  if (!node || table?.source.kind !== 'deconstruction' || !('columns' in table)) return
  store.applyRunOutcome(tableNodeId, { kind: 'writeback', patch: { meta: { ...node.meta, shotTable: {
    ...table,
    // 同 convergeDeconstructionTable：取消没有原因可抄，那句话在渲染时按当前语言取。
    source: { ...table.source, status: 'cancelled', phase: undefined, progressDetail: undefined, errorMessage: undefined },
    updatedAt: new Date().toISOString(),
  } } } })
}


/** Retry one failed analysis while preserving measured evidence, custom edits and selection on every other row. */
export async function retryShot(tableNodeId: string, rowId: string, project: ProjectExecutionContext): Promise<void> {
  const { projectId } = project.binding
  const generation = getUndoJournalGeneration()
  const canvas = useGenerationCanvasStore.getState()
  const table = readShotTable(canvas.nodes.find(node => node.id === tableNodeId)?.meta)
  if (!table || table.source.kind !== 'deconstruction' || !('rows' in table) || !table.rows || !projectId) return
  // 还没拆完时表里没有行，这一镜在读着的那份里。
  const reading = deconstructionReading(tableNodeId)?.find(shot => factRowId(shot.index) === rowId)
  const shot = reading ?? table.rows.find(item => item.rowId === rowId)
  const source = canvas.nodes.find(node => node.id === table.source.sourceNodeId)
  const deconstruct = getDesktopBridge()?.video?.deconstruct
  if (!shot || !source?.result?.url || !deconstruct || project.signal.aborted) return
  const order = 'index' in shot ? shot.index : shot.order
  const inputs = await readingInputs(table)
  if (project.signal.aborted || getUndoJournalGeneration() !== generation || !isProjectExecutionContextCurrent(project)) return
  // 单镜重试也走同一条停止边界：没有取消按钮（不改界面），项目被换走 / 窗口要关时撤主进程那 1 次读图。
  const requestId = crypto.randomUUID()
  const stopMain = (): void => { stopMainDeconstruction(requestId) }
  project.signal.addEventListener('abort', stopMain, { once: true })
  noteShotReread(tableNodeId, order, undefined)
  const result = await deconstruct({ requestId, projectBinding: project.binding, videoUrl: source.result.url, projectId, shotIndexes: [order],
    retryShotRange: { startSeconds: shot.startSeconds, endSeconds: shot.endSeconds }, nodeId: tableNodeId, ...inputs,
  }).catch((error: unknown) => {
    noteShotReread(tableNodeId, order, reading?.read)
    throw error
  }).finally(() => project.signal.removeEventListener('abort', stopMain))
  // 主进程回 null = 这次重试被停下了（项目换了 / 窗口没了）；报价卡上他说了不：都不写表、不报错。
  if (!result) return
  if ('declined' in result) { noteShotReread(tableNodeId, order, reading?.read); return }
  const canWrite = () => getUndoJournalGeneration() === generation && isProjectExecutionContextCurrent(project)
  if (!canWrite()) return
  // 那次拆解还没完：先记在它名下，整份回来时一起落进表；已经完了，直接改这一行。
  if (noteShotReread(tableNodeId, order, result.shots.find(shot => shot.index === order) ?? reading?.read)) return
  await writeTable(tableNodeId, canWrite, latest => {
    const fresh = deconstructionResultToShotTable(latest, result).rows.find(item => item.rowId === rowId)
    if (!fresh) return undefined
    const rows = latest.rows.map(item => item.rowId !== rowId ? item : {
      ...fresh, rowId: item.rowId, order: item.order, startSeconds: item.startSeconds, endSeconds: item.endSeconds,
      durationSeconds: item.durationSeconds, keyframeRef: item.keyframeRef ?? fresh.keyframeRef,
      cells: { ...fresh.cells, dialogue: item.cells.dialogue ?? '' }, carriedOver: item.carriedOver,
    })
    return { ...latest, rows, source: { ...latest.source, failedShotIndexes: rows.filter(item => item.visionFailed).map(item => item.order) },
      revision: latest.revision + 1, updatedAt: new Date().toISOString() }
  }, true)
}
