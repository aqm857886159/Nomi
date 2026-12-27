import { sortEdgesByOrder } from '../../generationCanvas/model/graphOps'
import { resolveLightweightNodePreview } from '../../generationCanvas/components/canvasNodeLevelOfDetail'
import { getGenerationNodeExecutionKind } from '../../generationCanvas/model/generationNodeKinds'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { selectCanvasNodeById } from '../../generationCanvas/store/canvasNodeGenerationIndex'
import type { GenerationCanvasState } from '../../generationCanvas/store/canvasStoreTypes'

/** 台词就写在提示词里（用户 2026-09-06 定，不另开一格）：视频镜第一段引号里的字是这一条说的话，前面的字用来认是谁说的。图里的引号是画上去的字，不算。 */
function firstQuote(node: GenerationCanvasNode | undefined): Readonly<{ said: string; before: string }> | null {
  if (!node || getGenerationNodeExecutionKind(node.kind) !== 'video') return null
  const prompt = node.prompt ?? ''
  const found = /「([^」]+)」|“([^”]+)”|"([^"]+)"/.exec(prompt)
  const said = found?.slice(1).find(Boolean)?.trim()
  return found && said ? { said, before: prompt.slice(0, found.index) } : null
}

/** 这一行写什么：有人说话写原话，没有就写画面（提示词的头一句）。 */
export function shotLineWords(node: GenerationCanvasNode | undefined): Readonly<{ said: string }> | Readonly<{ scene: string }> {
  const quote = firstQuote(node)
  return quote ? { said: quote.said } : { scene: (node?.prompt ?? '').trim().split('\n')[0]!.trim() }
}

/** 引号前面最近一处点到名字的那半句里，先出现的是说话的人：「小周推门，陈阿姨抬头：「……」」是陈阿姨，「小周对陈阿姨说：「……」」是小周。 */
function speakerOf<Image extends { title: string }>(before: string, images: readonly Image[]): Image | undefined {
  for (const clause of before.split(/[，。！？；,!?;\n]|(?<!\b(?:Mr|Mrs|Ms|Dr))\.\s/).reverse()) {
    const named = images.map((image) => ({ image, at: image.title ? clause.indexOf(image.title) : -1 })).filter(({ at }) => at >= 0)
    if (named.length) return named.reduce((first, next) => (next.at < first.at ? next : first)).image
  }
  return undefined
}

/** 还没出画面时那张小图：说话的那个人；认不出是谁就用连着的第一张图，一张都没有就是空串（照旧画种类图标）。 */
export function shotLineReferenceImage(state: Pick<GenerationCanvasState, 'nodes' | 'edges'>, nodeId: string): string {
  const images = sortEdgesByOrder(state.edges.filter((edge) => edge.target === nodeId)).flatMap((edge) => {
    const source = selectCanvasNodeById(state, edge.source)
    const preview = source?.result?.type === 'image' ? resolveLightweightNodePreview(source) : null
    return source && preview ? [{ title: (source.title ?? '').trim(), src: preview.src }] : []
  })
  const quote = firstQuote(selectCanvasNodeById(state, nodeId))
  return ((quote && speakerOf(quote.before, images)) ?? images[0])?.src ?? ''
}
