// 把库条目自带的参考图落到一个节点上（提示词库「放上画布」、生成框「提示词预设」共用；设计卡 Q9：总是新建 + 带参考图 + 选中）。
//
// 唯一写口 addAssetUrlToNode（去重 / 落哪一格同一处），落哪一格按「放进去之后」现算的摆法（不写方式进节点）：
// - 还没挑模型的卡（模型在生成框第一次挂载时才挑，useNodeModelAutoSelect）/ 自定义中转：进通用参考列表，生成框里马上看得见；
//   挑模型时按「卡上已有参考图」读改图 / 图生视频的默认偏好，连上之后按槽落位。
// - 模型这次用不上（不收参考图 / 放不下全部 / ComfyUI 工作流不认）：图照样留在节点上，生成框里淡显「未用到」、行尾如实说，
//   不丢图、不弹「不支持」——先连模型再放、先放再连模型，两种顺序结果一样。
import type { NodeWriteAccess } from './nodeWriteAccess'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { addAssetUrlToNode } from './nodeAssetWrite'

export function applyPromptReferenceImages(nodeId: string, referenceUrls: readonly string[], access: NodeWriteAccess): void {
  const state = useGenerationCanvasStore.getState()
  for (const url of referenceUrls) {
    if (url) addAssetUrlToNode(nodeId, 'image', url, access, { nodes: state.nodes, edges: state.edges }, { keepIfUnused: true })
  }
}
