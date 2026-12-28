// 参考 URL 解析的**唯一**底层助手：从节点 result 取可用 URL、按白名单校验、按 `nodeId[:resultId]`
// 引用定位。generationReferenceResolver（生成期）与 referenceSlots（能力驱动槽解析）共用这一份，
// 不再各写一套（P1 单一真相源）。
export { collectLocalAssetUrls } from '../../../../electron/catalog/assetValueScheme'
import { asUrl, findNodeResultUrl } from '../../../../electron/shared/canvas/canvasReferenceUrl'
export { asUrl, findNodeResultUrl, resultUrl } from '../../../../electron/shared/canvas/canvasReferenceUrl'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

/** 把一个「可能是直接 URL、可能是节点引用」的值解析成 URL。 */
export function resolveReferenceUrl(nodesById: Map<string, GenerationCanvasNode>, reference: unknown): string {
  const directUrl = asUrl(reference)
  if (directUrl) return directUrl
  if (typeof reference !== 'string') return ''
  return findNodeResultUrl(nodesById, reference)
}
