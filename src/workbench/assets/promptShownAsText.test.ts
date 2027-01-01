import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { encodeMention } from './promptMentions'
import { spokenRow } from '../ai/v4/useAgentPanelV4Data'
import { SpokenWords } from '../ai/v4/AgentPanelV4Message'
import { shotLabel } from '../../../electron/shared/generationShotEnvelope'
import { promptFirstLine } from '../../../electron/productionRun/productionRunDraftSummary'
import { shotPresentation } from '../creation/storyboard/shotPresentation'
import { deriveStoryboardRowRuntimes } from '../creation/storyboard/exec/storyboardRowStatus'
import { buildStoryboardBatchPlanRows } from '../creation/storyboard/exec/storyboardFrameActions'
import { buildClipFromGenerationNode } from '../generationCanvas/model/buildClipFromGenerationNode'

// 镜头没起名、提示词里 @ 了一张图时，拿提示词当名字的那些地方不许露内部写法。
it('拿提示词当一行字显示的地方，不露 @[', async () => {
  const prompt = `小满${encodeMention('nomi-local://asset/p/assets/generated/a.jpg')}在便利店门口收伞`
  const plan = { title: '雨天', anchors: [], shots: [{ shotId: 's2', index: 2, prompt, shotKind: 'video' as const, durationSec: 5, anchorIds: [] }] }
  const ctx = { plan, initiator: 'user' as const, documentId: 'doc', designId: 'design' }
  const runtime = deriveStoryboardRowRuntimes({ ...ctx, imageModelOptions: [], videoModelOptions: [], nodes: [] })
  const rows = await buildStoryboardBatchPlanRows(
    ctx,
    { rows: runtime, anchors: [], linked: [] },
    new Map(),
    null,
  )
  // 排着队、没发出去的那一行：取字同一处，画的时候引用变成标签。
  const row = spokenRow({ text: prompt }, '')
  const shown = [
    renderToStaticMarkup(createElement(SpokenWords, { text: row.title, pointed: row.pointed })),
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
