// 回执和会话投影只认宿主确认的落地关系。投影不需要加载整套生成模型和参数表。
import type { SavedStoryboardRows } from '../storyboard/storyboardSubjectAdapter'
import { canvasCardLink } from '../thingLink'
import { isShotWrite } from '../agentCapabilities/isShotWrite'
import type { LaneMessageEntry } from './laneSnapshotTypes'

export const DRAFT_CANVAS_LANDING_KEY = 'canvasLanding'

export function placedDraftCards(landing: unknown) {
  const { state, shotCount, nodes } = (landing ?? {}) as Record<string, unknown>
  if (state !== 'placed' || typeof shotCount !== 'number' || !Array.isArray(nodes)) return undefined
  return {
    shotCount,
    nodes: nodes.flatMap(node => {
      const { shotId, nodeId } = node ?? {}
      return typeof shotId === 'string' && shotId && typeof nodeId === 'string' && nodeId ? [{ shotId, nodeId }] : []
    }),
  }
}

/** 后续工具用 shotId 引用同方案的锚。给创作者点的地址只用落地节点。 */
export function draftCardPrefix(label: string, shotId: string, title: string, nodeId?: string): string {
  const name = nodeId ? canvasCardLink(title || label, nodeId) : title && JSON.stringify(title)
  return `- ${label}${name ? ' ' + name : ''} (shotId=${shotId}):`
}

/** 文稿有自己的镜头号，只有这次编辑确认了对应的主卡才附链接。 */
export function documentCardLine(row: SavedStoryboardRows[number], facts: string): string {
  const label = row.role === 'anchor' ? 'Anchor' : `Shot ${row.index}`
  const edit = row.projection
  const line = draftCardPrefix(label, row.shotId, row.title, edit?.nodeId) + ' ' + facts
  if (!edit) return line
  const saved = row.written?.map(write => write.field).join(', ') || 'none'
  const status = {
    updated: 'updated', partial: 'partly updated; check the other fields before generating',
    protected: "kept the user's edits", pending: 'update not confirmed yet',
    missing: 'no matching main card', ambiguous: 'could not confirm a unique current card', unchanged: 'no input changed',
  }[edit.state]
  const changed = edit.fields.length ? ' (' + edit.fields.join(', ') + ')' : ''
  return line + ', document changes: ' + saved + ', canvas ' + status + changed
}

/** 草稿号只在方案内唯一。同一轮里两份方案用了同一个号，就不能拿它猜节点。真实节点地址始终优先。 */
export function collectDraftCardLinks(links: Map<string, string | null>, message: LaneMessageEntry['message']): void {
  if (message.role !== 'toolResult' || message.isError || !isShotWrite(message.toolName)) return
  const root = message.details as Record<string, unknown> | undefined
  const rows = Array.isArray(root?.revised) ? root.revised : [root]
  for (const row of rows) {
    const placed = placedDraftCards((row?.drafted ?? row)?.[DRAFT_CANVAS_LANDING_KEY])
    for (const { shotId, nodeId } of placed?.nodes ?? []) {
      links.set(nodeId, null)
      const previous = links.get(shotId)
      links.set(shotId, previous === undefined || previous === nodeId ? nodeId : null)
    }
  }
}
