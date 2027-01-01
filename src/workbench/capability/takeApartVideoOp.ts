import type { TakeApartVideoState } from '../../../electron/shared/agentCapabilities/takeApartVideo'
import { readShotTable, type ShotTableDocument } from '../../../electron/shared/canvas/shotTable'
import { deconstructionNextShot } from '../generationCanvas/nodes/shotTable/deconstructionLifecycle'
import { cancelDeconstruction, deconstructToShotTable } from '../generationCanvas/nodes/shotTable/factBridge'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { stripNomiErrorCode } from '../../../electron/shared/nomiErrorCodes'
import type { ProjectExecutionContext } from '../project/projectCanvasReadSurface'

/**
 * 助手拆一条片子：和人点「拆成镜头表」是同一个函数、同一张表、同一道钱闸，这里只多一句「现在到哪了」。
 *
 * 起拆不等它读完：一条长片要读几分钟，等在这里会撞上主进程那头的超时。主进程隔一秒来看一眼（`look`），
 * 看只是看——上次没拆成也不会因为被看了一眼就重来一遍、再花一次钱。
 */

/** 刚起拆、表上还没写成「在拆」的那一小会儿。少了它，头一眼看到的是上一次的「失败了」。 */
const starting = new Map<string, Promise<unknown>>()

/** 助手发起的同一张拆解表才在对话里报价。手动拆片仍在工作台确认。 */
export function agentTakingApart(tableId: string | undefined): boolean {
  const source = tableId && filmNodeId(tableId)
  return Boolean(source && starting.has(source) && tableOf(source)?.nodeId === tableId)
}

export function takeApartVideoOp(data: Readonly<Record<string, unknown>>, project: ProjectExecutionContext | null): TakeApartVideoState {
  const nodeId = typeof data.nodeId === 'string' ? data.nodeId : ''
  const filmId = filmNodeId(nodeId)
  if (!filmId || !project) return noTable(`node ${nodeId} is not a finished film on the canvas`)
  if (data.action === 'start' && !starting.has(filmId)) {
    const run: Promise<unknown> = deconstructToShotTable(filmId, project).finally(() => { if (starting.get(filmId) === run) starting.delete(filmId) })
    starting.set(filmId, run)
  }
  if (data.action === 'stop') {
    const running = tableOf(filmId)
    if (running) cancelDeconstruction(running.nodeId)
    starting.delete(filmId)
  }
  const table = tableOf(filmId)
  if (!table) return noTable(`node ${nodeId} has not been taken apart`)
  const { rows, source: { status, phase, progressDetail, errorMessage } } = table.document
  const facts = { tableNodeId: table.nodeId, shots: rows.length, unreadShots: rows.filter((row) => row.visionFailed).length }
  if (status === 'running') {
    const nextShot = deconstructionNextShot(table.nodeId)
    return { ...facts, status, ...(phase ? { phase } : {}), ...(progressDetail ? { detail: progressDetail } : {}), ...(nextShot ? { nextShot } : {}) }
  }
  if (starting.has(filmId) && status !== 'ready') return { ...facts, status: 'running' }
  // 表在、却没在拆也没拆成：和「拆到一半停了」一样，再叫一次就行。
  if (status === 'idle') return { ...facts, status: 'interrupted' }
  return { ...facts, status, ...(errorMessage ? { detail: stripNomiErrorCode(errorMessage) } : {}) }
}

function noTable(detail: string): TakeApartVideoState {
  return { status: 'failed', shots: 0, unreadShots: 0, detail }
}

function tableOf(filmId: string): { nodeId: string; document: ShotTableDocument } | undefined {
  for (const node of useGenerationCanvasStore.getState().nodes) {
    const document = node.kind === 'shot_table' ? readShotTable(node.meta) : undefined
    if (document?.source.sourceNodeId === filmId) return { nodeId: node.id, document }
  }
  return undefined
}

/** 点名的是片子本身，或者那张拆解表（「接着拆」时它手上可能只有表的 id）。 */
function filmNodeId(nodeId: string): string | undefined {
  const { nodes } = useGenerationCanvasStore.getState()
  const node = nodes.find((entry) => entry.id === nodeId)
  const table = node?.kind === 'shot_table' ? readShotTable(node.meta) : undefined
  const film = table ? nodes.find((entry) => entry.id === table.source.sourceNodeId) : node
  return film?.result?.type === 'video' && film.result.url ? film.id : undefined
}
