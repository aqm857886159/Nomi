// 助手说「把这儿改成……」：窗口这一半。把他说的框和那句话放进图上那份草稿、打开「改一块」、开口问他，等他点头。
// 模型、参数、价钱、圈图、发送全是写字框那一条路，这里一样都不另做。
import {
  areaEditSchema, type AreaEditRefusal, type AreaEditReply,
} from '../../../../electron/shared/agentCapabilities/areaEdit'
import { loadChannelMappings } from '../../../config/modelCatalogCache'
import { loadGenerationModelOptions } from '../adapters/modelOptionsAdapter'
import { isGenerationNodeBusy } from '../components/canvasProductionScope'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { vendorMappingsReader } from '../nodes/controls/useChannelCreateBody'
import { readImageDimensions } from '../nodes/director/panels/imageFile'
import { selectCanvasNodeById } from '../store/canvasNodeGenerationIndex'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { regionEditSourceOf, regionFromBox } from './regionEdit'
import { askRegionEdit, declineRegionEditAsk, isRegionEditAsked } from './regionEditAsk'
import { chooseRegionEdit } from './regionEditModels'
import { noteRegionSourceSize, openRegionEdit, regionDraftKey, regionDraftOf, updateRegionDraft } from './regionEditSession'

/** 收回得比问出来还早（目录还在载、图还在量）：到了开口那一步就不问了。 */
const withdrawn = new Set<string>()
const preparing = new Set<string>()

const refused = (reason: AreaEditRefusal): AreaEditReply => ({ status: 'refused', reason })
const nodeNow = (nodeId: string): GenerationCanvasNode | undefined => selectCanvasNodeById(useGenerationCanvasStore.getState(), nodeId)

export async function editAreaForAgent(data: Record<string, unknown>): Promise<AreaEditReply> {
  const area = areaEditSchema.parse(data.area)
  const requestId = String(data.requestId)
  preparing.add(requestId)
  try {
    const node = nodeNow(area.nodeId)
    if (!node) return refused('no-node')
    const source = regionEditSourceOf(node)
    if (!source) return refused('no-picture')
    const rect = area.box ? regionFromBox(area.box) : regionDraftOf(node).rect
    if (!rect) return refused(area.box ? 'box-too-small' : 'no-box')

    const [options, mappings, size] = await Promise.all([
      loadGenerationModelOptions('image', 'image_edit'), loadChannelMappings(), readImageDimensions(source.url).catch(() => null),
    ])
    const current = nodeNow(area.nodeId)
    if (withdrawn.has(requestId)) return { status: 'decided', decision: 'declined' }
    if (!current || regionDraftKey(current) !== regionDraftKey(node)) return { status: 'decided', decision: 'unavailable' }
    if (isGenerationNodeBusy(current) || isRegionEditAsked(current.id)) return refused('busy')
    if (!size) return refused('no-picture')

    const readMappings = vendorMappingsReader(mappings)
    const choice = chooseRegionEdit({ node: current, meta: regionDraftOf(current).meta, options, readMappings, size })
    if (choice.kind === 'none') return refused('no-model')
    if (choice.kind === 'size') return refused(choice.block)

    noteRegionSourceSize(source.url, size)
    openRegionEdit(current.id)
    updateRegionDraft(current, { rect, text: area.change })
    return { status: 'decided', decision: await askRegionEdit({ id: requestId, node: current, options, readMappings }) }
  } finally {
    preparing.delete(requestId)
    withdrawn.delete(requestId)
  }
}

export function withdrawAreaEdit(data: Record<string, unknown>): { ok: true } {
  const requestId = String(data.requestId)
  if (preparing.has(requestId)) withdrawn.add(requestId)
  declineRegionEditAsk(requestId)
  return { ok: true }
}
