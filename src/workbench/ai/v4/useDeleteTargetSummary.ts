// 删画布的确认卡那一行：写出删的是哪几张（创作者在任何页都能被问到，不能只给个数）。
// 名字沿用画布读面已有的两样：有镜号说镜号，没有说节点名；不另算一套。
import { useTranslation } from 'react-i18next'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { selectCanvasNodeById } from '../../generationCanvas/store/canvasNodeGenerationIndex'
import { formatStoryboardShotLabel, storyboardLabelSource } from '../../generation/list/storyboardLabels'
import { useWorkbenchStore } from '../../workbenchStore'
import { resolveStoryboardShotLabel } from '../../../../electron/shared/canvas/storyboardShotLabel'
import { isCanvasDeleteToolName } from '../resident/residentToolDisplay'

const NAMED = 2
// 节点名可以是整段描述；卡上是一行指认，不是正文。按字符（不劈开代理对）截。
const NAME_MAX = 24
const clip = (name: string): string => {
  const chars = Array.from(name)
  return chars.length > NAME_MAX ? `${chars.slice(0, NAME_MAX).join('')}…` : name
}

export function useDeleteTargetSummary(toolName: string | undefined, args: unknown): string | undefined {
  const { t } = useTranslation()
  const designs = useWorkbenchStore((state) => state.storyboardDesignsByDocumentId)
  // 选择器只回一个字符串：画布上别的节点在变时面板不跟着重渲。
  return useGenerationCanvasStore((state) => {
    if (!toolName || !isCanvasDeleteToolName(toolName, args)) return undefined
    const ids = (args as { nodeIds?: unknown } | null)?.nodeIds
    if (!Array.isArray(ids) || !ids.length) return undefined
    const nodes = ids.slice(0, NAMED).map((id) => selectCanvasNodeById(state, String(id)))
    // 画布上读不到（项目还没载完、id 不存在）时退回原来的个数句，不编名字。
    if (nodes.some((node) => !node)) return undefined
    const names = nodes.map((node) => {
      const shot = resolveStoryboardShotLabel(node!, storyboardLabelSource(designs))
      if (shot) return formatStoryboardShotLabel(t, shot)
      return clip(node!.title?.trim() || t('nodePointer.untitled'))
    }).join(t('agentResident.toolDeleteNamesSeparator'))
    return ids.length > NAMED
      ? t('agentResident.toolDeleteNamesMore', { names, total: ids.length, rest: ids.length - NAMED })
      : names
  })
}
