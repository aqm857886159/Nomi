import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { isNodeGenerating } from '../generationCanvas/store/runRecordHelpers'

/** 没事 / 正在生成 / 没生成出来 / 文件不在了 / 还没有画面 */
export type ClipStateKind = 'ready' | 'generating' | 'failed' | 'lost' | 'absent'

/** 要创作者动手的两种，样子一样。 */
export const isWrong = (kind: ClipStateKind): boolean => kind === 'failed' || kind === 'lost'

/** 几件事同时发生时先说哪件，只在这里定：正在重新生成的不喊丢了；丢了的先说丢了，那时连上一版也放不出来。 */
export function clipStateKind(node: Pick<GenerationCanvasNode, 'status'> | undefined, queued: boolean, url: string, missing: ReadonlySet<string>): ClipStateKind {
  if (isNodeGenerating(node?.status, queued)) return 'generating'
  if (missing.has(url)) return 'lost'
  if (node?.status === 'error') return 'failed'
  return url ? 'ready' : 'absent'
}
