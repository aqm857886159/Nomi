import { generationShotEnvelopeOf } from '../../../../electron/shared/generationShotEnvelope'
import { storyboardCardIdentity, type StoryboardCard, type StoryboardCardsReply } from '../../../../electron/shared/storyboardRunFacts'
import { storyboardRows } from '../../../../electron/shared/storyboard/storyboardSubjectAdapter'
import { stableShotId } from '../../../../electron/shared/storyboard/storyboardSubjectIdentity'
import type { StoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import { isVisualAnchor } from '../../generationCanvas/agent/storyboardPromptCompiler'
import { queueRunRecordId, useGenerationQueueStore } from '../../generationCanvas/runner/generationQueueStore'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../../workbenchStore'
import { findAnchorNode } from './exec/storyboardNodeBinding'

/** 会出图的行：参考卡按名字，镜头按表里第几镜。 */
function rowsOf(plan: StoryboardPlan) {
  let number = 0
  return storyboardRows(plan, [...plan.anchors.filter(isVisualAnchor).map(anchor => anchor.id), ...plan.shots.map(stableShotId)]).map(row => {
    const { shotId, title } = generationShotEnvelopeOf(row.saved)
    return { shotId, ...(row.kind === 'shot' ? { number: ++number } : {}), ...(title ? { name: title } : {}) }
  })
}

/** 这张卡在窗口队列里还没了结的那几次。钱有没有花出去由主进程的账本说，这里只报号。 */
function queuedRuns(nodeId: string): string[] {
  const { entries, batches } = useGenerationQueueStore.getState()
  return entries.flatMap(entry => {
    const run = entry.nodeId === nodeId && (entry.state === 'queued' || entry.state === 'running')
      ? queueRunRecordId(batches[entry.batchId], entry) : undefined
    return run ? [run] : []
  })
}

/**
 * 主进程问：这份分镜现在有哪几行、画布上有哪几张卡是它的（`storyboardRuns` 的窗口那一半）。
 * 卡归谁只看落卡时写下的身份：行删了、同一镜另外画的几张，都还是它的。
 * 没给分镜号时，从点名的第一张卡认出是哪份。
 */
export function readStoryboardCards(data: Record<string, unknown>): StoryboardCardsReply {
  const asked = Array.isArray(data.nodeIds) ? data.nodeIds.filter((id): id is string => typeof id === 'string') : []
  const { nodes } = useGenerationCanvasStore.getState()
  const designId = typeof data.designId === 'string' ? data.designId : storyboardCardIdentity(nodes.find(node => node.id === asked[0])?.meta).designId
  const { storyboardDesignsByDocumentId, workbenchDocuments } = useWorkbenchStore.getState()
  const found = workbenchDocuments.flatMap(({ id: documentId }) => (storyboardDesignsByDocumentId[documentId] ?? [])
    .flatMap(({ id, plan }) => id === designId ? [{ designId: id, documentId, plan }] : []))[0]
  // 旧项目的参考卡上没写是哪一张，按名字认（`findAnchorNode`）。
  const oldCards = new Map((found?.plan.anchors ?? []).flatMap(anchor => {
    const node = findAnchorNode(nodes, found.designId, anchor)
    return node ? [[node.id, anchor.id] as const] : []
  }))
  return {
    design: found ? { designId: found.designId, documentId: found.documentId, rows: rowsOf(found.plan) } : null,
    cards: nodes.filter(node => designId ? storyboardCardIdentity(node.meta).designId === designId : node.id === asked[0]).map((node): StoryboardCard => {
      const { shotId = oldCards.get(node.id), frame } = storyboardCardIdentity(node.meta)
      return {
        nodeId: node.id, ...(shotId ? { shotId } : {}), ...(node.title ? { name: node.title } : {}), ...(frame ? { frame } : {}),
        queued: queuedRuns(node.id), ...(node.runs?.[0] ? { lastRun: node.runs[0].id } : {}), hasResult: Boolean(node.result),
      }
    }),
    missing: asked.filter(id => !nodes.some(node => node.id === id)),
  }
}
