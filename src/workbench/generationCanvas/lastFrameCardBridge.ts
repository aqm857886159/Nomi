// 视频带回来的尾帧 → 旁边落一张图片卡。唯一落卡点：结果不管从哪条路到节点上（画布直接出片、Agent 那条路、
// 项目没开时先落了盘、节点删了又撤销回来），这里看节点上的结果一处就够。
// 落过就把卡号记在结果那一栏上（结果是事实，撤销不带走它），所以同一条视频不会落两张，删掉的卡也不会长回来。
import { useGenerationCanvasStore } from './store/generationCanvasStore'
import type { GenerationCanvasNode, GenerationNodeResult } from './model/generationCanvasTypes'
import { isProjectExecutionContextCurrent, subscribeProjectOpened } from '../project/projectCanvasReadSurface'
import { placeFrameCard } from './nodes/extractVideoFrameToNode'

const resultsOf = (node: GenerationCanvasNode): GenerationNodeResult[] => [node.result, ...(node.history ?? [])].filter((entry): entry is GenerationNodeResult => Boolean(entry))

/** 要了、拿到了、还没落卡的那一版结果。 */
const awaitsCard = (entry: GenerationNodeResult): boolean =>
  entry.type === 'video' && Boolean(entry.url) && Boolean(entry.lastFrame?.url) && !entry.lastFrame?.cardId

/** 把「这条视频的尾帧已经在哪张卡上」写回同一条视频的每一处记录（当前结果和版本列表）。 */
function markLanded(node: GenerationCanvasNode, videoUrl: string, cardId: string): void {
  const mark = (entry: GenerationNodeResult): GenerationNodeResult =>
    entry.url === videoUrl && entry.lastFrame ? { ...entry, lastFrame: { ...entry.lastFrame, cardId } } : entry
  useGenerationCanvasStore.getState().updateNode(node.id, {
    ...(node.result ? { result: mark(node.result) } : {}),
    ...(node.history ? { history: node.history.map(mark) } : {}),
  }, { history: false, origin: 'runtime' })
}

export function landPendingLastFrameCards(): void {
  // 任何一张卡动一下都会走到这里（拖动时每帧一次）：先一遍挑出真有待落的，没有就走人。
  const waiting = useGenerationCanvasStore.getState().nodes.filter((node) => resultsOf(node).some(awaitsCard))
  for (const { id } of waiting) {
    // 上一张卡的写入会换掉 nodes，逐个重读。
    const node = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === id)
    if (!node) continue
    for (const entry of resultsOf(node)) {
      const url = entry.lastFrame?.url
      if (!awaitsCard(entry) || !entry.url || !url) continue
      const current = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === id)!
      // 同一个视频文件换了个结果号再到（重开项目时的补投）：认已经落过的那一张。
      const landed = resultsOf(current).find((other) => other.url === entry.url && other.lastFrame?.cardId)?.lastFrame?.cardId
      const cardId = landed ?? placeFrameCard(current, 'last', { url }, { select: false })?.id
      if (cardId) markLanded(useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === id)!, entry.url, cardId)
    }
  }
}

export function initLastFrameCardBridge(): () => void {
  let unsubscribeStore: () => void = () => undefined
  const unsubscribeOpened = subscribeProjectOpened((project) => {
    unsubscribeStore()
    let queued = false
    // 排到这一拍写完之后再落卡：不插进别人正在进行的那一笔画布写入里。
    const schedule = (): void => {
      if (queued) return
      queued = true
      queueMicrotask(() => {
        queued = false
        if (isProjectExecutionContextCurrent(project)) landPendingLastFrameCards()
      })
    }
    unsubscribeStore = useGenerationCanvasStore.subscribe((state, previous) => {
      if (state.nodes !== previous.nodes) schedule()
    })
    schedule()
  })
  return () => {
    unsubscribeOpened()
    unsubscribeStore()
  }
}
