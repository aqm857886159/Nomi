import { buildAgentModelEntries } from '../../../generationCanvas/agent/availableModels'
import { buildModelEntryIndex, plannedNodeMetaOf } from '../../../../../electron/shared/canvas/plannedNodeMeta'

/** 测试目录里只有一个按清晰度计价的出图模型：卡上才有问价单，才看得出后来换了清晰度。 */
export const pricedCatalog = () => buildAgentModelEntries([{ value: 'gpt-image-2', label: 'GPT Image 2', vendor: 'apimart', modelKey: 'gpt-image-2', kind: 'image' }])

/** 写在镜头上，就是目录里那个模型的 1K 档。 */
export const PRICED_SHOT = { modelKey: 'gpt-image-2', modelVendor: 'apimart', params: { resolution: '1K' } }

/** 替身落画布时节点带的元数据，走真落画布那一个主人：模型、参数、引用都在，不只抄 `metadata`。 */
export const landedMeta = (node: Parameters<typeof plannedNodeMetaOf>[0]) => plannedNodeMetaOf(node, buildModelEntryIndex(pricedCatalog()))
