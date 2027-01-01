// 试验写法：请求只收素材编号，编号只从画布连线来；地址和缩略图没有格子可放，取原图的事在发送那一层。
import type { TaskRequestDto } from '../../../src/workbench/api/taskApi'

declare const asset: unique symbol
declare const param: unique symbol
/** 只由素材库给出。 */
export type AssetId = string & { readonly [asset]: true }
/** 只由模型参数声明那一处给出；普通字串（地址、缩略图）赋不进来。 */
export type ParamText = string & { readonly [param]: true }

declare const live: unique symbol
/** 只由画布仓库给出：手写一张少了连线的「画布」赋不进来。 */
export type Graph = { readonly [live]: true; edges: readonly { from: string; to: string }[]; assetOf: (nodeId: string) => AssetId }
export class ReferenceCard {
  readonly #ids: readonly AssetId[]
  private constructor(ids: readonly AssetId[]) { this.#ids = ids }
  static of(graph: Graph, nodeId: string): ReferenceCard {
    return new ReferenceCard(graph.edges.filter((edge) => edge.to === nodeId).map((edge) => graph.assetOf(edge.from)))
  }
  ids(): readonly AssetId[] { return this.#ids }
}
export class ReferenceImages {
  readonly #ids: readonly AssetId[]
  private constructor(ids: readonly AssetId[]) { this.#ids = ids }
  static of(card: ReferenceCard): ReferenceImages { return new ReferenceImages(card.ids()) }
  ids(): readonly AssetId[] { return this.#ids }
}

type ReferenceKey = 'referenceImages' | 'referenceImageUrls' | 'styleReferenceImages' | 'characterReferenceImages' | 'compositionReferenceImages' | 'firstFrameUrl' | 'lastFrameUrl'
export type Request = Omit<TaskRequestDto, 'extras'> & {
  images: ReferenceImages
  extras?: Record<string, number | boolean | ParamText | undefined> & Partial<Record<ReferenceKey, never>>
}
