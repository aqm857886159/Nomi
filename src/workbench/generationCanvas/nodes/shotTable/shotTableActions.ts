import { readShotTable, type DeconstructionShotTableDocument } from '../../../../../electron/shared/canvas/shotTable'
import { shotLearnedFrom, withShotDropped } from '../../../../../electron/shared/canvas/remake'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'

/** Edits operate on the latest document, preserving unrelated edits and immutable measured fields. */
export function editShotTableFacts(nodeId: string, edit: (table: DeconstructionShotTableDocument) => DeconstructionShotTableDocument): void {
  const store = useGenerationCanvasStore.getState()
  const node = store.nodes.find(candidate => candidate.id === nodeId)
  const table = readShotTable(node?.meta)
  if (!node || !table) return
  const next = { ...edit(table) }
  // 手改台词即使行数没变也不能沿用旧人名。整体换入新分析时由它自己配对。
  if (table.film && next.film === table.film && next.rows !== table.rows) {
    const before = new Map(table.rows.map(row => [row.rowId, row.cells.dialogue]))
    next.rows = next.rows.map(row => {
      if (!row.cells.speakers || before.get(row.rowId) === row.cells.dialogue) return row
      const cells = { ...row.cells }
      delete cells.speakers
      return { ...row, cells }
    })
  }
  store.updateNode(nodeId, { meta: { ...node.meta, shotTable: { ...next, revision: table.revision + 1, updatedAt: new Date().toISOString() } } })
}

/** 「不拍了」/「找回」：改的是拆解表自己那份名单，画布上那张卡和原片那一行都不动，⌘Z 撤得回来。 */
export function setShotDropped(shotNodeId: string, dropped: boolean): void {
  const store = useGenerationCanvasStore.getState()
  const learned = shotLearnedFrom(store.nodes.find(candidate => candidate.id === shotNodeId)?.meta)
  const table = learned && store.nodes.find(candidate => candidate.id === learned.tableNodeId)
  if (!table?.meta) return
  const meta = withShotDropped(table.meta, shotNodeId, dropped)
  if (meta !== table.meta) store.updateNode(table.id, { meta })
}
