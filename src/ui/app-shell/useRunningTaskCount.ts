import { isUnsettledQueueEntry, useGenerationQueueStore } from '../../workbench/generationCanvas/runner/generationQueueStore'
import { useGenerationCanvasStore } from '../../workbench/generationCanvas/store/generationCanvasStore'
import { isLiveGenerationStatus } from '../../workbench/generationCanvas/store/runRecordHelpers'
import { useProductionRunStore } from '../../workbench/production/productionRunStore'

/**
 * 现在有几个任务在跑：画布上排队 / 生成中的节点数 + 正在跑 / 暂停中 / 导出中的制作流程各算一个。
 * 更新弹窗据此决定能不能给「重启以更新」——有任务在跑时只说明「退出时自动装」，不让重启打断。
 */
export function useRunningTaskCount(): number {
  const cardIds = useGenerationCanvasStore((state) => state.nodes.filter((node) => isLiveGenerationStatus(node.status)).map((node) => node.id).join('\n'))
  // 排队和整批暂停着等「继续」的镜头只记在队列里（别的项目的也在），同一张卡只数一次。
  const queueIds = useGenerationQueueStore((state) => state.entries.filter(isUnsettledQueueEntry).map((entry) => entry.nodeId).join('\n'))
  const productionActive = useProductionRunStore((state) => {
    const status = state.run?.status
    return status === 'running' || status === 'pausing' || status === 'exporting'
  })
  return new Set(`${cardIds}\n${queueIds}`.split('\n').filter(Boolean)).size + (productionActive ? 1 : 0)
}
