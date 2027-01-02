// 助手说「把这儿改成……」：窗口这一半。把那句话放进图上那份草稿、打开「改一块」；他框好了就开口问、等他点头，还没框就停在这儿等他拖。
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
import { regionEditSourceOf } from './regionEdit'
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
    const initialText = regionDraftOf(node).text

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
    const draft = regionDraftOf(current)
    const userTypedNewer = draft.text !== initialText && draft.text.trim().length > 0
    if (!draft.rect) {
      // 无框时仅在草稿为空白才预填；创作者已写下或读图期间新补的内容优先保留，不回退覆盖。
      if (!draft.text.trim()) updateRegionDraft(current, { text: area.change })
      // 框和写字框只画在选中的卡上：要他现在动手，就把这张卡选中。
      useGenerationCanvasStore.getState().selectNode(current.id)
      return refused('no-box')
    }
    if (!userTypedNewer) updateRegionDraft(current, { text: area.change })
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
