import { describe, expect, it } from 'vitest'
import { withLaneToolMeta, type LanePart, type LaneProjection } from '../../../../electron/shared/agentLane/laneContracts'
import { createEmptyStoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import { stillBeingWritten, storyboardWritingOf } from './storyboardWriting'

const target = { projectId: 'p', sourceDocumentId: 'doc', sourceDocumentRevision: 3, plans: [{ id: 'op-old', title: '上一条' }], requestId: 'turn-1' }
const said = (storyboardTarget: unknown = target) => ({ kind: 'user', text: '给我做一条护手霜短片', ...(storyboardTarget ? { storyboardTarget } : {}) }) as unknown as LanePart
type ToolCall = Extract<LanePart, { kind: 'tool' }>['toolCall']
const write = (name: string, rawInput: unknown, status: ToolCall['status'] = 'in_progress', operationId?: string) => {
  const toolCall = { toolCallId: `${name}-${status}`, name, title: name, status, rawInput } as ToolCall
  return { kind: 'tool', toolCall: operationId ? withLaneToolMeta(toolCall, { nextAction: { operationId } } as never) : toolCall } as LanePart
}
const writing = (...parts: LanePart[]) => storyboardWritingOf({ running: true, parts } as Pick<LaneProjection, 'running' | 'parts'>)
const shots = (...prompts: string[]) => ({ shots: prompts.map((prompt) => ({ prompt, durationSec: 5 })) })

describe('助手此刻在写哪一份、写出了什么', () => {
  it('话还没写完，写到哪算到哪：半截的参数也读得出已经写出来的那几镜', () => {
    expect(writing(said(), write('add_shots', { ...shots('挤一点在手背'), aspectRatio: '9:16' }))).toMatchObject({
      turnId: 'turn-1', documentId: 'doc', aspectRatio: '9:16', shots: [{ index: 1, prompt: '挤一点在手背', durationSec: 5 }],
    })
    expect(writing(said(), write('add_shots', '{"shots":[{"prom'))).toMatchObject({ shots: [], anchors: [] })
  })

  it('参考卡写出名字才有一张；种类认不出的先不画', () => {
    const cards = { anchors: [{ kind: 'character', title: '小满', prompt: '短发' }, { kind: 'prop', prompt: '还没起名' }, { kind: '不认识', title: 'x' }] }
    expect(writing(said(), write('add_anchors', cards))?.anchors).toMatchObject([{ kind: 'character', name: '小满', description: '短发' }])
  })

  it.each<[string, () => ReturnType<typeof writing>]>([
    ['助手停了', () => storyboardWritingOf({ running: false, parts: [said(), write('add_shots', shots('a'))] })],
    ['没在写分镜', () => writing(said(), write('read_canvas', {}))],
    ['话是在画布页说的', () => writing(said(null), write('add_shots', shots('a')))],
    ['写分镜是上一句话的事', () => writing(said(), write('add_shots', shots('a')), said())],
  ])('%s：没有在写的', (_name, read) => {
    expect(read()).toBeNull()
  })

  it('写进哪一份：先前落地的那次说了算；半截的编号不算数，说另起一份就是另起', () => {
    expect(writing(said(), write('add_anchors', {}, 'completed', 'op-1'), write('add_shots', shots('a')))?.designId).toBe('op-1')
    expect(writing(said(), write('add_shots', { ...shots('a'), operationId: 'op-o' }))?.designId).toBeUndefined()
    expect(writing(said(), write('add_shots', { ...shots('a'), operationId: 'op-old' }))?.designId).toBe('op-old')
    expect(writing(said(), write('add_anchors', {}, 'completed', 'op-1'), write('add_shots', { ...shots('a'), operationId: 'new' }))?.designId).toBeUndefined()
  })

  it('没写成的那次不画；写完落地的也不画', () => {
    expect(writing(said(), write('add_shots', shots('写坏的'), 'failed'))?.shots).toEqual([])
    expect(writing(said(), write('add_shots', shots('落地的'), 'completed', 'op-1'), write('add_shots', shots('正在写的')))?.shots.map(shot => shot.prompt)).toEqual(['正在写的'])
  })
})

describe('已经落地的不画两遍', () => {
  const now = writing(said(), write('add_shots', shots('一', '二')))!
  const landed = (...prompts: string[]) => ({
    ...createEmptyStoryboardPlan(), title: '护手霜', shots: prompts.map((prompt, at) => ({ index: at + 1, durationSec: 5, anchorIds: [], prompt })),
  })

  it('起手式那两行空镜让位：从第一镜数起', () => {
    expect(stillBeingWritten(now, createEmptyStoryboardPlan()).shots.map(({ index, prompt }) => [index, prompt])).toEqual([[1, '一'], [2, '二']])
  })

  it('落了一镜：只剩没落的那镜，接着往下数', () => {
    expect(stillBeingWritten(now, landed('一')).shots.map(({ index, prompt }) => [index, prompt])).toEqual([[2, '二']])
  })

  it('全落了：一镜都不画', () => {
    expect(stillBeingWritten(now, landed('一', '二')).shots).toEqual([])
  })
})
