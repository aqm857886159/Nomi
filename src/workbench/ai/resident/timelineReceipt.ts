import { makeChangeId, parseChangeId } from '../../../../electron/shared/agentCapabilities/changeId'
import { changedNothing, joinEdits, landedOf, liveTimelineAgentStep, timelineAgentEditOf, type TimelineAgentEdit } from '../../timeline/agent/timelineAgentEdits'
import { timelineChanges } from '../../timeline/agent/timelineChanges'
import { timelineRevision } from '../../timeline/kernel/timelineKernel'
import { focusPreviewTimeline } from '../../timeline/timelineShortcuts'
import { storyboardLabelSource, timelineClipName } from '../../generation/list/storyboardLabels'
import { selectFrameOwner } from '../../generation/list/useDisplayShotLabel'
import { selectCanvasNodeById } from '../../generationCanvas/store/canvasNodeGenerationIndex'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { clipSource } from '../../timeline/clipSource'
import { landingFrame } from '../../timeline/agent/timelinePlanPreview'
import { timelinePlanLines, type PlanTranslate } from '../../timeline/agent/timelinePlanSummary'
import { missesOf } from '../../timeline/agent/timelineReceipt'
import { fullClipName } from '../../timeline/timelineClipFace'
import type { TimelineClip } from '../../timeline/timelineTypes'
import { shownForm } from '../../../ui/app-shell/shell/agentFormStore'
import { useWorkbenchStore } from '../../workbenchStore'
import { laneClient } from '../lane/laneClient'
import type { ToolReceipt } from '../v4/agentPanelV4Types'
import { editingSideNow } from './timelineAgentSurface'
import { redactResidentSensitiveText } from './residentToolText'

/**
 * 回执现在看得见吗：聊天面板开着，且开着的就是发起这一轮的那条对话。剪辑页选中一段时右边是那一段的属性，
 * 下面只露着最近那一问一答，更早的看不见。看不见才另弹提示。
 */
export function timelineReceiptOnScreen(turnId: string | undefined): boolean {
  const { projectAgentDockCollapsed, workspaceMode } = useWorkbenchStore.getState()
  if (!turnId || projectAgentDockCollapsed) return false
  const { parts } = laneClient.projection()
  const covered = workspaceMode === 'preview' && shownForm('preview') !== 'float' && !['chat', 'many'].includes(editingSideNow())
  return covered ? parts.filter(part => part.kind === 'user').at(-1)?.entryId === turnId : parts.some(part => part.entryId === turnId)
}

/**
 * 这次调用所在的那一步撤销：下场，和一撤就一起退掉的全部改动（按先后）。
 * 一步只出一行回执，落在最后那次调用上（leads）。
 */
function timelineReceiptStep(receiptId: string) {
  const step = useWorkbenchStore.getState().timelineHistory.stepOf(makeChangeId('timeline', receiptId))
  if (!step) return undefined
  const ids = step.changeIds.map(changeId => parseChangeId(changeId)!.id)
  return { state: step.state, leads: ids.at(-1) === receiptId, edit: joinEdits(ids.flatMap(id => timelineAgentEditOf(id) ?? [])) }
}

const changesIn = (edit: TimelineAgentEdit) => timelineChanges(edit.states[0], landedOf(edit), edit.operations, edit.sourceRatios)

/** 片段名称走分镜/画布唯一解析口，和时间轴轨道、选区胶囊、历史版本保持一致。 */
function timelineClipLabelResolver(t: PlanTranslate): (clip: TimelineClip) => string {
  const canvas = useGenerationCanvasStore.getState()
  const source = storyboardLabelSource(useWorkbenchStore.getState().storyboardDesignsByDocumentId)
  return (clip) => {
    const ref = clipSource(clip)
    const node = ref?.kind === 'canvas-node' ? selectCanvasNodeById(canvas, ref.nodeId) : undefined
    return fullClipName(timelineClipName(clip, node, source, t, selectFrameOwner(canvas, node)))
  }
}

/** 那一行和展开后的几句，有话说的行就单独留着。整段连起来说：前一次没落到、后一次补上了的，不再说没落到。 */
function receiptText(edit: TimelineAgentEdit, t: PlanTranslate): Pick<ToolReceipt, 'ownRow' | 'summary' | 'output' | 'changes'> {
  const changes = changesIn(edit)
  const misses = missesOf(edit.operations, edit.states)
  const clipLabel = timelineClipLabelResolver(t)
  const lines = timelinePlanLines(changes, misses, landedOf(edit), t, clipLabel).map(redactResidentSensitiveText)
  // 点名要改的才数，被带着挪位置的不数；有一处没照要求就不给数，那几句得照原样看得见。
  const asked = misses.length ? [] : changes.filter(change => change.asked)
  const count = asked.length ? timelinePlanLines(asked, [], landedOf(edit), t, clipLabel).length : 0
  return {
    ownRow: true,
    ...(lines.length <= 1
      ? { summary: lines[0], output: undefined }
      : { summary: undefined, output: lines.map(line => `- ${line}`).join('\n') }),
    ...(count ? { changes: count } : {}),
  }
}

/** 「查看」：切到剪辑页，正在看历史版本就先回到现在这版，播放头到第一处改动，选中那一段（右边就是它的属性），键盘焦点交给时间轴。 */
export function showTimelineReceiptChange(receiptProposalId: string): void {
  const step = timelineReceiptStep(receiptProposalId)
  if (!step?.edit.states.length) return
  const workbench = useWorkbenchStore.getState()
  const changes = changesIn(step.edit)
  const frame = landingFrame(changes, workbench.timeline)
  workbench.setWorkspaceMode('preview')
  workbench.closeTimelineVersions()
  if (frame !== undefined) workbench.setTimelinePlayhead(frame)
  const here = new Set([...workbench.timeline.tracks.flatMap(track => track.clips), ...workbench.timeline.textClips].map(item => item.id))
  const changed = changes.flatMap(change => change.marks.filter(mark => mark.kind !== 'removed' && here.has(mark.clipId)))[0]
  if (changed) workbench.setTimelineSelection([changed.clipId])
  focusPreviewTimeline()
}

/**
 * 回执和提示上的「撤销」只退 Agent 那一步。创作者在它之后又改过：一帧不动，带他到时间轴上自己按 ⌘Z。
 */
export function undoTimelineReceipt(receiptProposalId: string): boolean {
  if (liveTimelineAgentStep()?.metadata.receiptProposalId !== receiptProposalId) {
    showTimelineReceiptChange(receiptProposalId)
    return false
  }
  useWorkbenchStore.getState().undoTimeline()
  return true
}

/**
 * 聊天里那一行时间轴回执：列的就是旁边「撤销」会退掉的全部改动（撤销历史里的那一步），能不能在这儿撤、
 * 能跳过去看、撤掉了没有也从同一步现算。同一步里更早的调用不再单独列改动。
 * 什么都没变的那次没有这一步：只说没有变化和为什么，没有「撤销」和「查看」。
 * 本次会话之外的旧回执没有这些事实，照旧。
 */
export function timelineReceiptFacts(
  receiptIds: ReadonlyMap<string, string>,
  liveReceiptId: string | undefined,
  t: PlanTranslate,
): (toolCallId: string) => Partial<ToolReceipt> | undefined {
  return (toolCallId) => {
    const receiptId = receiptIds.get(toolCallId)
    const edit = receiptId && timelineAgentEditOf(receiptId)
    if (!receiptId || !edit) return undefined
    if (changedNothing(edit)) return edit.intoNext ? { summary: undefined } : { ...receiptText(edit, t), expanded: true }
    const step = timelineReceiptStep(receiptId)
    if (!step) {
      return timelineRevision(edit.states[0]) === timelineRevision(landedOf(edit))
        ? { ...receiptText(edit, t), expanded: true }
        : undefined
    }
    if (!step.leads) return { summary: undefined }
    const { state } = step
    return {
      ...receiptText(step.edit, t),
      ...(state === 'undone'
        ? { undone: true, expanded: true, trailing: t('agentPanelV4.receiptUndone') }
        : {
            jumpable: true,
            // 可撤和「你改过」长一个样；点下去能不能直接退，撤销历史说了算。
            ...(receiptId === liveReceiptId || state === 'latest' ? { undoable: true, expanded: true } : {}),
            ...(receiptId !== liveReceiptId && state === 'latest' ? { undoHint: t('agentPanelV4.capErrUndoStaleRevisionHint') } : {}),
          }),
    }
  }
}
