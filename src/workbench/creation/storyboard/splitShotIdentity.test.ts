/**
 * 采纳「拆成几镜」「并成一镜」以后，每一行还是自己那张卡，助手改一镜只动那一镜。
 *
 * 断言落在创作者看得见的结果上（稿上的字、行认到哪张卡），不只看号重不重：
 * 号是手段，「改第 3 镜把第 2 镜也盖了」「推门那行挂着坐下的卡」才是坏处。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { patchAgentStoryboardDesign, upsertAgentStoryboardDesign } from './agentStoryboardDesign'
import { findShotNode } from './exec/storyboardNodeBinding'
import { applyMergeSuggestion, applySplitSuggestion } from '../../generationCanvas/agent/storyboardStrategy'
import { stableShotId, type PlanShot, type StoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { useWorkbenchStore } from '../../workbenchStore'

vi.mock('../../project/projectCanvasReadSurface', () => ({
  withProjectAction: (action: (value: unknown) => unknown) => action({
    binding: { projectId: 'p' }, signal: new AbortController().signal, assertCurrent: () => {},
  }),
}))

const DESIGN = 'op-1'
const shot = (index: number, prompt: string, more: Partial<PlanShot> = {}): PlanShot =>
  ({ index, prompt, shotKind: 'video', durationSec: 5, anchorIds: [], ...more })
const planOf = (shots: PlanShot[]): StoryboardPlan => ({ title: '推门', anchors: [], shots })

const split = (plan: StoryboardPlan, shotId: string, seconds: number[]): StoryboardPlan => applySplitSuggestion(plan, {
  shotId, pieces: seconds.map((durationSec) => ({ durationSec })),
} as unknown as Parameters<typeof applySplitSuggestion>[1])
const merge = (plan: StoryboardPlan, shotIds: string[]): StoryboardPlan => applyMergeSuggestion(plan, {
  shotIds, durationSec: 10,
} as unknown as Parameters<typeof applyMergeSuggestion>[1])

/** 每一行一张自己的卡，卡上写着落卡时那一行的画面描述。 */
const cardsOf = (plan: StoryboardPlan): GenerationCanvasNode[] => plan.shots.map((row, position) => ({
  id: `card-${position + 1}`, kind: 'video', title: row.prompt, prompt: row.prompt, position: { x: 0, y: 0 },
  meta: { storyboardDesignId: DESIGN, shotId: stableShotId(row) },
} as unknown as GenerationCanvasNode))
const cardTitles = (plan: StoryboardPlan, cards: GenerationCanvasNode[]): Array<string | null> =>
  plan.shots.map((row) => findShotNode(cards, DESIGN, row)?.title ?? null)

const savedPrompts = (): string[] =>
  useWorkbenchStore.getState().storyboardDesignsByDocumentId.doc[0].plan.shots.map((row) => row.prompt)

beforeEach(() => {
  const store = useWorkbenchStore.getState()
  store.hydrateWorkbenchDocuments([{ id: 'doc', version: 1, title: 'Doc', updatedAt: 1, contentJson: { type: 'doc', content: [] } }], 'doc')
  store.hydrateStoryboardDesigns({})
})

describe('拆完再改一镜，只动那一镜', () => {
  const numbered = planOf([shot(1, '推门', { shotId: 'shot-1', durationSec: 40 }), shot(2, '坐下', { shotId: 'shot-2' })])

  it.each([
    ['行上有号的稿，同一镜拆两次', numbered],
    ['行上没号的稿，同一镜拆两次', planOf([shot(1, '推门', { durationSec: 40 }), shot(2, '坐下')])],
  ])('%s', (_name, start) => {
    const once = split(start, 'shot-1', [15, 15, 10])
    const twice = split(once, stableShotId(once.shots[0]), [8, 7])
    expect(twice.shots.map((row) => row.durationSec)).toEqual([8, 7, 15, 10, 5])

    for (const position of twice.shots.keys()) {
      useWorkbenchStore.getState().hydrateStoryboardDesigns({})
      upsertAgentStoryboardDesign({ projectId: 'p', documentId: 'doc', designId: DESIGN, plan: twice, initiator: 'agent' })
      const reply = patchAgentStoryboardDesign({
        projectId: 'p', documentId: 'doc', designId: DESIGN, shotId: stableShotId(twice.shots[position]), patch: { prompt: '只改这一镜' },
      })
      expect(reply).toMatchObject({ status: 'saved' })
      expect(savedPrompts()).toEqual(twice.shots.map((row, at) => (at === position ? '只改这一镜' : row.prompt)))
    }
  })
})

describe('拆、并以后，后面的行还认自己的卡', () => {
  const unnumbered = planOf([shot(1, '推门', { durationSec: 30 }), shot(2, '坐下'), shot(3, '回头')])
  const numbered = planOf(unnumbered.shots.map((row) => ({ ...row, shotId: `shot-${row.index}` })))

  it.each([['没号', unnumbered], ['有号', numbered]])('%s的稿拆一镜：拆出来的是新镜，没有卡；坐下、回头照旧', (_name, start) => {
    const cards = cardsOf(start)
    expect(cardTitles(split(start, 'shot-1', [15, 15]), cards)).toEqual(['推门', null, '坐下', '回头'])
    expect(cardTitles(split(split(start, 'shot-1', [15, 15]), 'shot-1', [8, 7]), cards)).toEqual(['推门', null, null, '坐下', '回头'])
  })

  it.each([['没号', unnumbered], ['有号', numbered]])('%s的稿并两镜，回头那行还是回头那张卡', (_name, start) => {
    const cards = cardsOf(start)
    expect(cardTitles(merge(start, ['shot-1', 'shot-2']), cards)).toEqual(['推门', '回头'])
    expect(cardTitles(split(merge(start, ['shot-1', 'shot-2']), 'shot-1', [5, 5]), cards)).toEqual(['推门', null, '回头'])
  })

  it('刚删掉、还能撤销的那一镜，它的号不给拆出来的新镜', () => {
    const plan = planOf(numbered.shots.slice(0, 2))
    const [, piece] = applySplitSuggestion(plan, { shotId: 'shot-1', pieces: [{ durationSec: 15 }, { durationSec: 15 }] } as unknown as Parameters<typeof applySplitSuggestion>[1], ['shot-3']).shots
    expect(stableShotId(piece)).toBe('shot-4')
  })
})
