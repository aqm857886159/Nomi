import { expect, it } from 'vitest'
import { encodeMention } from './promptMentions'
import { shotLabel } from '../../../electron/shared/generationShotEnvelope'
import { promptFirstLine } from '../../../electron/productionRun/productionRunDraftSummary'
import { shotPresentation } from '../creation/storyboard/shotPresentation'
import { buildStoryboardBatchPlanRows } from '../creation/storyboard/exec/storyboardFrameActions'
import { buildClipFromGenerationNode } from '../generationCanvas/model/buildClipFromGenerationNode'

// 镜头没起名、提示词里 @ 了一张图时，拿提示词当名字的那些地方不许露内部写法。
it('拿提示词当一行字显示的地方，不露 @[', async () => {
  const prompt = `小满${encodeMention('nomi-local://asset/p/assets/generated/a.jpg')}在便利店门口收伞`
  const rows = await buildStoryboardBatchPlanRows(
    { plan: { anchors: [], shots: [] }, rows: [] } as never,
    { rows: [{ shot: { shotId: 's2', index: 2, prompt, shotKind: 'video', anchorIds: [] } } as never], anchors: [] },
    new Map(),
    null,
  )
  const shown = [
    rows[0]!.label,
    shotLabel({ role: 'anchor', candidate: { prompt } }),
    promptFirstLine(prompt),
    shotPresentation({ prompt }, 0).title,
    buildClipFromGenerationNode({ id: 'n1', kind: 'image', title: '', prompt, position: { x: 0, y: 0 }, result: { id: 'r', type: 'image', url: 'nomi-local://a.png', createdAt: 1 } } as never)!.label,
  ]
  for (const words of shown) {
    expect(words).not.toContain('@[')
    expect(words).toContain('小满')
  }
})
