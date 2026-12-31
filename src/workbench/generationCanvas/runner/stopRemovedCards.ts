import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useGenerationQueueStore, type GenerationQueueEntry } from './generationQueueStore'

/**
 * 东西删了，还没被供应商收下的那一笔就不发了：没轮到的当场取消，供应商忙着没收的请主进程停。
 * 已经收下的不碰（钱已经花了），结果先留着，撤销时落回那张卡。撤销也不会让停掉的又自己发出去。
 */
function stopUnsentShots(projectId: string | null, removed: (nodeId: string) => boolean): void {
  const { entries, batches, cancelEntry } = useGenerationQueueStore.getState()
  for (const entry of entries) {
    if (unsettled(entry) && batches[entry.batchId]?.projectId === projectId && removed(entry.nodeId)) cancelEntry(entry.batchId, entry.nodeId)
  }
}

const unsettled = (entry: GenerationQueueEntry): boolean => entry.state === 'queued' || entry.state === 'running'

/** 删整份分镜（或带着分镜的文稿）：卡还留在画布上，但没发出去的那几镜不再替它花钱。 */
export function stopUnsentShotsOf(designIds: readonly string[]): void {
  const { projectId, nodes } = useGenerationCanvasStore.getState()
  const cards = new Set(nodes.filter((node) => designIds.includes(String(node.meta?.storyboardDesignId ?? ''))).map((node) => node.id))
  if (cards.size) stopUnsentShots(projectId, (nodeId) => cards.has(nodeId))
}

/**
 * 卡从画布上没了：删一张、全选删掉、剪切、按类删、撤销「建卡」、助手和外部写回，都是画布上少了这张卡，看这一处就够。
 * 换项目、关项目不是删卡：那时项目号变了，或者没有新的改动要存。
 */
export function initStopRemovedCards(): () => void {
  return useGenerationCanvasStore.subscribe((state, previous) => {
    if (state.nodes === previous.nodes || state.projectId !== previous.projectId || state.persistRevision === previous.persistRevision) return
    // 拖动时每一帧都会走到这里：手上没有没收尾的就走人。
    if (!useGenerationQueueStore.getState().entries.some(unsettled)) return
    const has = (nodes: typeof state.nodes, nodeId: string) => nodes.some((node) => node.id === nodeId)
    stopUnsentShots(state.projectId, (nodeId) => has(previous.nodes, nodeId) && !has(state.nodes, nodeId))
  })
}
