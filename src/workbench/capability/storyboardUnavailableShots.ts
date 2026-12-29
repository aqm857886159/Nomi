// 「生成分镜」里发不出去的那几镜：回给 Agent 的回包点名哪几镜、哪个字段、为什么、能换成哪几个。
// 原因就是发送那一步的那一句（`resolveExecutableNodeFromCatalog`，节点卡和分镜行读的也是它）；
// 能换成哪几个就是认名字那一份候选（`plannedNodeIdentity`）。这里不另判。
import { plannedNodeIdentity } from '../../../electron/shared/agentCapabilities/canvasWrite'
import { isAgentConfigurableModel } from '../../../electron/shared/agentCapabilities/availableModels'
import { matchNomiErrorCode, stripNomiErrorCode } from '../../../electron/shared/nomiErrorCodes'
import type { StoryboardUnavailableShot } from '../../../electron/shared/agentLane/generateUserDecision'
import { listAvailableModelsForAgent } from '../generationCanvas/agent/availableModels'
import type { PlanShot } from '../generationCanvas/agent/storyboardPlan'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { resolveExecutableNodeFromCatalog } from '../generationCanvas/runner/catalogTaskResolve'

const STOPPED_BY_MODEL = new Set(['model-disabled', 'model-paused', 'api-key-missing', 'model-config'])

export async function unavailableStoryboardShots(shots: readonly PlanShot[], nodes: readonly GenerationCanvasNode[]): Promise<StoryboardUnavailableShot[]> {
  const found = await Promise.all(shots.map(async (shot) => {
    const { modelKey, modelVendor } = shot
    if (!modelKey) return null
    const kind = shot.shotKind === 'image' ? 'image' as const : 'video' as const
    const stored = nodes.find((node) => node.meta?.shotId === shot.shotId && node.meta?.modelKey === modelKey)
    const node: GenerationCanvasNode = { id: shot.shotId!, title: '', position: { x: 0, y: 0 }, kind,
      meta: { ...stored?.meta, modelKey, modelVendor } }
    try {
      await resolveExecutableNodeFromCatalog(node, {})
      return null
    } catch (error) {
      const message = (error as Error).message
      if (!STOPPED_BY_MODEL.has(matchNomiErrorCode(message) ?? '')) return null
      return { shotId: shot.shotId!, field: `shots.${shot.shotId}.modelKey`, reason: stripNomiErrorCode(message), kind, modelKey, modelVendor }
    }
  }))
  const stopped = found.filter((value) => value !== null)
  if (!stopped.length) return []
  const models = (await listAvailableModelsForAgent()).filter(isAgentConfigurableModel)
  return stopped.map(({ kind, modelKey, modelVendor, ...shot }) => {
    try {
      plannedNodeIdentity(models.filter((model) => model.kind === kind), modelKey, modelVendor)
      return { ...shot, allowedValues: [] }
    } catch (error) {
      return { ...shot, allowedValues: (error as { details?: { allowedValues?: string[] } }).details?.allowedValues ?? [] }
    }
  })
}
