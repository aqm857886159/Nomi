import React from 'react'
import { useTranslation } from 'react-i18next'
import { useStore } from 'zustand'
import { storyboardLabelSource } from '../../generation/list/storyboardLabels'
import { canvasVersionFocus } from '../../generationCanvas/agent/canvasVersionFocus'
import type { DocumentAnchorRef, TargetRef } from '../../../../electron/shared/capabilityTargeting'
import { useWorkbenchStore } from '../../workbenchStore'
import { dropKindFromFile } from '../../generationCanvas/model/nodeAssetDrop'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { timelineRevision } from '../../timeline/kernel/timelineKernel'
import { documentStateOnPage } from '../../project/documentSessionPort'
import { agentReferenceContext } from './agentReferenceContext'
import { pointedReferenceContext } from './pointedReferenceContext'
import {
  mergeResidentContextHandles, omitResidentCanvasMembers, residentCanvasNodes, residentCanvasSelector,
  residentSelectionInput, resolveResidentSelection, resolveResidentSelectionMembers,
  type AgentContextSnapshot, type ResidentCanvasDraft, type ResidentCanvasOmissions,
} from './residentContextSnapshot'
import i18n from '../../../i18n'
import { readDirectorShotFocus } from '../../generationCanvas/nodes/director/directorSessionRegistry'
import { directorShotContextHandles } from '../../generationCanvas/nodes/director/model/directorShotFocus'
import type { ResidentSurface } from './residentShellDisplay'
import type { V4ComposerReference } from '../v4/agentPanelV4Types'
import type { SkillListItemDto } from '../../api/skillApi'
import { skillDisplaySummary, skillForKey } from '../../skillLibrary/skillDisplay'
import { promptDisplayTitle } from '../../promptLibrary/promptDisplay'
import { useResidentTimelineReferences } from './timelineAgentSurface'
import { laneClient } from '../lane/laneClient'

type ResidentSendContext = Readonly<{
  context: Readonly<{ target: TargetRef; contextSnapshot: AgentContextSnapshot }>
  canvasBlocked: boolean
  activeDocumentId: string
  documentState: Readonly<{ revision: number; contentHash: string; anchor: DocumentAnchorRef }>
}>

/**
 * 在 enqueue **前的同一个同步回合里**把所有域选中读一遍。
 * composer 绝不能发一个「用户打字期间已经变了的」渲染期选中：这份快照由纯构造器冻结，
 * 随请求一起走。选了什么只由 `resolveResidentSelection` 算一次，目标和快照都拿它的结果。
 */
export function captureResidentSendContext(
  surface: ResidentSurface, prompt: string,
  attachments: readonly import('../composer/composerAttachmentTypes').ComposerAttachment[],
  omitted?: ResidentCanvasOmissions | null,
): ResidentSendContext {
  const workbench = useWorkbenchStore.getState()
  const state = useGenerationCanvasStore.getState()
  const projectId = laneClient.context()?.binding?.projectId
  const canvas = projectId && state.projectId !== projectId
    ? { persistRevision: 0, nodes: [], edges: [], selectedNodeIds: [] }
    : state
  const activeDocumentId = workbench.activeDocumentId
  const document = workbench.workbenchDocuments.find((item) => item.id === activeDocumentId)
  // 文稿状态由项目会话层 owner 给：哪一页上都能读、能加在文末；有没有光标和选区也由它按这一页回答。
  const documentState = documentStateOnPage(surface)
  const selection = resolveResidentSelection(residentSelectionInput(surface, {
    document: document
      ? {
          id: document.id,
          revision: documentState.revision,
          anchor: documentState.anchor,
          title: document.title,
        }
      : null,
    workbench,
    canvas: surface === 'generation' ? { ...canvas, nodes: residentCanvasNodes(canvas) } : canvas,
    readTimelineRevision: () => timelineRevision(workbench.timeline),
  }, {
    omitted, focus: canvasVersionFocus.getState(),
    labels: surface === 'generation' ? storyboardLabelSource(workbench.storyboardDesignsByDocumentId) : undefined,
  }))
  const canvasBlocked = selection.canvasMembers.some(member => member.deleted)
  // 3D-BOX：导演台里选中的计划镜头随这一句一起走（「正在改：镜头 N」的数据；模型按镜头名补丁）
  const directorShots = surface === 'generation'
    ? directorShotContextHandles(readDirectorShotFocus(), (index) => i18n.t('director.agent.focusShot', { index }), i18n.t('director.agent.boxPreview'))
    : []
  const snapshot = mergeResidentContextHandles(selection.snapshot, [
    ...directorShots, ...agentReferenceContext(attachments,prompt,canvas.nodes,canvas.persistRevision),
    ...pointedReferenceContext(prompt, { canvas, designs: workbench.storyboardDesignsByDocumentId, timeline: workbench.timeline, timelineRevision: () => timelineRevision(workbench.timeline) }),
  ])
  const target: TargetRef = surface === 'preview' ? { kind: 'timeline', clipIds: selection.timelineClipIds }
    : surface === 'generation' ? { kind: 'canvas', nodeIds: selection.canvasNodeIds }
      : { kind: 'document', documentId: activeDocumentId, anchor: documentState.anchor }
  return Object.freeze({
    context: Object.freeze({ target: Object.freeze(target), contextSnapshot: snapshot }), activeDocumentId, documentState,
    canvasBlocked,
  })
}

function useCanvasReferences(
  surface: ResidentSurface, draft: ResidentCanvasDraft, isCurrent: () => boolean,
): readonly V4ComposerReference[] {
  const projectId = laneClient.context()?.binding?.projectId
  const select = React.useMemo(() => residentCanvasSelector(surface, projectId), [surface, projectId])
  const canvas = useGenerationCanvasStore(select)
  const { t } = useTranslation()
  const designs = useWorkbenchStore(state => canvas ? state.storyboardDesignsByDocumentId : null)
  const omitted = useStore(draft)
  const focus = useStore(canvasVersionFocus)
  const members = React.useMemo(() => canvas && designs
    ? resolveResidentSelectionMembers({ canvas: { ...canvas, omitted, focus, labels: storyboardLabelSource(designs) } }, t).canvasMembers
    : [], [canvas, designs, omitted, focus, t])
  if (!canvas) return []
  const omit = (ids: readonly string[]) => {
    if (isCurrent() && select(useGenerationCanvasStore.getState()) === canvas) omitResidentCanvasMembers(draft, canvas, ids)
  }
  const onClearAll = () => omit(members.map(member => member.id))
  return members.map(member => ({
    id: `canvas-node:${member.id}`, canvasNodeId: member.id, kind: 'node', label: member.title,
    cover: member.cover, versionNo: member.canvasResult?.versionNo ?? member.deletedVersionNo, deleted: member.deleted,
    onRemove: () => omit([member.id]), onClearAll,
  }))
}

/** Each reference owns its removal action. The shell never mutates the surface selection. */
export function useResidentComposerContext(surface: ResidentSurface, skills: readonly SkillListItemDto[], skillLabel: (key: string) => string, removeAttachment: (id: string) => void, canvasDraft: ResidentCanvasDraft): readonly V4ComposerReference[] {
  const activeSkill = useWorkbenchStore(state => state.creationActiveSkill)
  const prompt = useWorkbenchStore(state => state.selectedLibraryPrompt)
  const attachments = useWorkbenchStore(state => state.projectAgentAttachments)
  React.useSyncExternalStore(laneClient.subscribe, laneClient.workspace, laneClient.workspace)
  const owner = laneClient.context()
  const address = laneClient.conversation()
  // 项目切换先卸载面板；本地取消不依赖助手已连接。
  const mounted = React.useRef(true)
  React.useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const isCurrent = () => {
    const now = laneClient.conversation()
    return mounted.current && laneClient.context() === owner
      && now?.workspaceId === address?.workspaceId && now?.laneName === address?.laneName && now?.sessionId === address?.sessionId
  }
  const timeline = useResidentTimelineReferences(surface, isCurrent)
  const canvas = useCanvasReferences(surface, canvasDraft, isCurrent)
  const chips: V4ComposerReference[] = attachments.map(attachment => {
    // 还在传的那会儿先用本地这张，传好了换成项目里的。
    const url = attachment.url ?? attachment.previewUrl
    const kind = dropKindFromFile({ type: attachment.contentType, name: attachment.fileName })
    return { id: attachment.id, kind: 'file', label: attachment.fileName, description: attachment.error, ...(url && kind ? { reference: { url, kind } } : {}),
      onRemove: () => { if (isCurrent()) removeAttachment(attachment.id) } }
  })
  if (activeSkill) {
    const skill = skillForKey(skills, activeSkill.key)
    const summary = skill ? skillDisplaySummary(skill, i18n.resolvedLanguage || i18n.language || 'zh-CN') : ''
    chips.push({ id: `skill:${activeSkill.key}`, kind: 'skill', label: skillLabel(activeSkill.key), cover: skill?.cover, preview: skill?.preview,
      illustration: skill?.curation?.preview?.provenance === 'illustration', description: summary || undefined,
      onRemove: () => { if (isCurrent()) useWorkbenchStore.getState().setCreationActiveSkill(null) } })
  } else if (prompt) chips.push({ id: `prompt:${prompt.id}`, kind: 'prompt', label: promptDisplayTitle(prompt), cover: prompt.mediaType === 'image' ? prompt.mediaUrl : undefined,
    preview: prompt.mediaUrl ? { url: prompt.mediaUrl, type: prompt.mediaType } : undefined,
    illustration: prompt.curation?.preview?.provenance === 'illustration', description: prompt.prompt,
    onRemove: () => { if (isCurrent()) useWorkbenchStore.getState().setSelectedLibraryPrompt(null) } })
  return [...chips, ...timeline, ...canvas]
}
