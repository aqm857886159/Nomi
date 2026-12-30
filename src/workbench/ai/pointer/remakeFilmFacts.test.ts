import { describe, expect, it } from 'vitest'
import type { GenerationCanvasEdge, GenerationCanvasNode, GenerationNodeResult } from '../../generationCanvas/model/generationCanvasTypes'
import type { TimelineClip, TimelineTrack } from '../../timeline/timelineTypes'
import { isFinishedTake, nodeWhenTaken, selectFilmPictures, selectFinishedFilm, selectTakeShot, takeChoice } from './remakeFilmFacts'

const take = (id: string, createdAt = 1): GenerationNodeResult => ({ id, type: 'video', url: `nomi-local://${id}.mp4`, createdAt })
const shot = (id: string, shotIndex: number, extra: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode & { result: GenerationNodeResult } => ({
  id, kind: 'video', title: id, prompt: `老叮说：「${id}」`, position: { x: 0, y: 0 }, status: 'success', shotIndex, result: take(id), ...extra,
  meta: { learnedFrom: { tableNodeId: 'table', rowIds: [] }, ...extra.meta },
}) as GenerationCanvasNode & { result: GenerationNodeResult }
const unshot = (id: string, shotIndex: number) => shot(id, shotIndex, { status: 'idle', result: undefined })
const clip = (nodeId: string, url: string, startFrame = 0) => ({ id: `${nodeId}-${startFrame}`, sourceNodeId: nodeId, url, startFrame, endFrame: startFrame + 30 }) as TimelineClip
const timeline = (...clips: TimelineClip[]) => ({ tracks: [{ id: 'v', type: 'visual', clips } as unknown as TimelineTrack] })

describe('参考图出好了，放大给他认', () => {
  const image = (id: string, extra: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode => ({
    id, kind: 'image', title: id, prompt: `画${id}`, position: { x: 0, y: 0 }, status: 'success', result: { id, type: 'image', url: `nomi-local://${id}.png`, createdAt: 1 }, ...extra,
  })
  const given = image('知时', { kind: 'asset', prompt: '' })
  const carry = (source: string, target: string): GenerationCanvasEdge => ({ id: `${source}-${target}`, source, target, mode: 'reference' })
  const film = (id: string, index: number) => shot(id, index, { status: 'idle', result: undefined, meta: { modelKey: 'seedance-2', modelVendor: 'apimart' } })
  const nodes = [film('a', 1), film('b', 2), image('老叮'), image('阿慢'), given, image('路人')]
  const edges = [carry('老叮', 'a'), carry('知时', 'a'), carry('老叮', 'b'), carry('阿慢', 'b')]

  it('这条片子要画的人都在这一回：人放大，他给的产品图跟在下面', () => {
    expect(selectFilmPictures(['老叮', '阿慢'], nodes, edges)).toEqual({
      painted: [{ nodeId: '老叮', name: '老叮' }, { nodeId: '阿慢', name: '阿慢' }], given: [{ nodeId: '知时', name: '知时' }],
    })
  })
  it('后来只重出了一个人：只放他，不把产品图再摆一遍', () => {
    expect(selectFilmPictures(['阿慢'], nodes, edges)).toEqual({ painted: [{ nodeId: '阿慢', name: '阿慢' }], given: [] })
  })
  it('有一张没出好、夹着这条片子没用到的图、或是他自己给的图：照旧一行行', () => {
    expect(selectFilmPictures(['老叮', '阿慢'], nodes.map((node) => node.id === '阿慢' ? { ...node, status: 'error' as const } : node), edges)).toBeNull()
    expect(selectFilmPictures(['老叮', '路人'], nodes, edges)).toBeNull()
    expect(selectFilmPictures(['知时'], nodes, edges)).toBeNull()
  })
})

describe('刚拍好的那一镜', () => {
  it('照片子拍的、出好了的视频才换成大卡；没照谁拍的一镜照旧', () => {
    expect(isFinishedTake(shot('a', 1))).toBe(true)
    expect(isFinishedTake(shot('a', 1, { status: 'error' }))).toBe(false)
    expect(isFinishedTake({ ...shot('a', 1), meta: {} })).toBe(false)
  })

  it('说得出是第几镜、说了什么；别的镜拍没拍起来、还剩几镜（划掉的不算）', () => {
    const table = { id: 'table', kind: 'shot_table', title: '', prompt: '', position: { x: 0, y: 0 }, status: 'success', meta: { remake: { dropped: ['d'] } } } as unknown as GenerationCanvasNode
    const nodes = [table, shot('b', 2), unshot('a', 1), unshot('c', 3), unshot('d', 4)]
    expect(selectTakeShot('b', nodes, [])).toEqual({ number: 2, words: ['b'], look: '老叮', underway: false, left: 2 })
    expect(selectTakeShot('b', [table, shot('b', 2), shot('a', 1), unshot('d', 4)], [])).toMatchObject({ underway: true, left: 0 })
  })

  it('他后来在卡上换了型号，拍好的这一条照旧说当时用的那一档', () => {
    const sent = { modelKey: 'seedance-2', resolution: '480p' }
    const node = shot('a', 1, { meta: { modelKey: 'seedance-2', resolution: '1080p' } })
    expect(nodeWhenTaken(node, { ...take('a'), provenance: { provider: 'apimart', timestamp: 1, params: { extras: sent } } } as GenerationNodeResult).meta).toEqual(sent)
    expect(nodeWhenTaken(node, take('a'))).toBe(node)
  })
})

describe('新旧两条要不要他挑', () => {
  const twice = shot('a', 1, { result: take('new', 2), history: [take('new', 2), take('old', 1)] })

  it('只拍过一条：没得挑', () => {
    expect(takeChoice(shot('a', 1), timeline())).toEqual({ now: take('a'), inFilm: false })
  })
  it('还没进片子、又重拍了一条：和上一条比；他挑回旧的就不再问', () => {
    expect(takeChoice(twice, timeline())).toMatchObject({ now: take('new', 2), before: take('old', 1), inFilm: false })
    expect(takeChoice({ ...twice, result: take('old', 1) }, timeline())).toEqual({ now: take('old', 1), inFilm: false })
  })
  it('片子里用着旧的：左边放片子里那条；换进去了就不再问；认不出用的是哪条也不乱问', () => {
    expect(takeChoice(twice, timeline(clip('a', 'nomi-local://old.mp4')))).toEqual({ now: take('new', 2), before: take('old', 1), inFilm: true })
    expect(takeChoice(twice, timeline(clip('a', 'nomi-local://new.mp4')))).toEqual({ now: take('new', 2), inFilm: true })
    expect(takeChoice(twice, timeline(clip('a', 'nomi-local://elsewhere.mp4')))).toEqual({ now: take('new', 2), inFilm: true })
  })
})

describe('片子好了没有', () => {
  const nodes = [shot('a', 1), shot('b', 2)]
  it('每一镜都在时间轴上才算好；封面是第一段；差一镜不算', () => {
    expect(selectFinishedFilm(nodes, [], timeline(clip('b', 'nomi-local://b.mp4', 60), clip('a', 'nomi-local://a.mp4')))).toEqual({ shots: 2, nodeId: 'a', cover: take('a') })
    expect(selectFinishedFilm(nodes, [], timeline(clip('a', 'nomi-local://a.mp4')))).toBeNull()
  })
  it('时间轴上是别的东西（不是照片子拍的）：没有这张卡', () => {
    expect(selectFinishedFilm([{ ...shot('x', 1), meta: {} }], [], timeline(clip('x', 'nomi-local://x.mp4')))).toBeNull()
  })
})
