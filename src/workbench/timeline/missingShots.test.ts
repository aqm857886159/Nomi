import { describe, expect, it } from 'vitest'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import type { StoryboardDesign } from '../workbenchTypes'
import { missingShotGaps, shotNumbers } from './missingShots'
import type { TimelineClip, TimelineTrack } from './timelineTypes'

// 时间轴上那段空，什么时候该说「镜 03 还没有」。少说一处，用户不知道缺了哪镜；多说一处，他自己留的空、自己删的镜都会被催着去生成。

const design = (id: string, count: number) => ({
  id, title: id, plan: { title: id, anchors: [], shots: Array.from({ length: count }, (_, index) => ({ index: index + 1, shotId: `${id}-${index + 1}` })) },
}) as unknown as StoryboardDesign
const node = (designId: string, number: number, url?: string, rest: Partial<GenerationCanvasNode> = {}) => ({
  id: `${designId}-node-${number}`, kind: 'video', title: '', position: { x: 0, y: 0 },
  meta: { storyboardDesignId: designId, shotId: `${designId}-${number}` }, ...(url ? { result: { id: 'r', type: 'video', url, createdAt: 1 } } : {}), ...rest,
}) as GenerationCanvasNode
const clip = (sourceNodeId: string, startFrame: number, endFrame: number, type: TimelineClip['type'] = 'video') => ({
  id: `clip-${sourceNodeId}-${startFrame}`, type, sourceNodeId, label: '', startFrame, endFrame, frameCount: endFrame - startFrame, offsetStartFrame: 0, offsetEndFrame: 0,
}) as TimelineClip
const track = (clips: TimelineClip[], id = 'videoTrack') => ({ id, type: id === 'audioTrack' ? 'audio' : 'visual', label: id, clips }) as TimelineTrack

const designs = { doc: [design('a', 8), design('b', 8)] }
const shots = [1, 2, 4, 5, 6, 7].map((number) => node('a', number, `nomi-local://${number}`))
/** 镜 02 在 0–60，镜 04 从 100 起，中间空 40 帧。 */
const row = track([clip('a-node-2', 0, 60), clip('a-node-4', 100, 160)])
const said = (tracks: TimelineTrack[], nodes: GenerationCanvasNode[], on = tracks[0]!) => missingShotGaps(on, tracks, designs, nodes)
  .map((gap) => `${gap.startFrame}–${gap.endFrame} 缺 ${gap.shots.map((shot) => shot.number).join('、')}`)

describe('时间轴上的空档缺的是哪一镜', () => {
  it('镜 02 和镜 04 中间空着，镜 03 还没生成：说缺镜 03，框正好是那段空', () => {
    expect(said([row], shots)).toEqual(['60–100 缺 3'])
    const [gap] = missingShotGaps(row, [row], designs, shots)
    expect(gap).toMatchObject({ documentId: 'doc', designId: 'a', shots: [{ shotId: 'a-3', node: null }] })
  })

  it('建过节点但还没有画面，也算缺，并且带着那个节点（正在生成、没生成出来都从它看）', () => {
    const [gap] = missingShotGaps(row, [row], designs, [...shots, node('a', 3, undefined, { status: 'error' })])
    expect(gap?.shots[0]?.node?.id).toBe('a-node-3')
  })

  it('连着缺两镜，写在同一个框里', () => {
    expect(said([track([clip('a-node-2', 0, 60), clip('a-node-5', 100, 160)])], shots.filter((item) => item.id !== 'a-node-4'))).toEqual(['60–100 缺 3、4'])
  })

  it.each([
    ['镜 03 早就生成好了，是他自己没放上来', [row], [...shots, node('a', 3, 'nomi-local://3')]],
    ['两镜挨着，中间没有空', [track([clip('a-node-2', 0, 60), clip('a-node-4', 60, 160)])], shots],
    ['镜号是连着的，空是他自己留的', [track([clip('a-node-4', 0, 60), clip('a-node-5', 100, 160)])], shots],
    ['镜 04 排在镜 02 前面，次序是他自己调的', [track([clip('a-node-4', 0, 60), clip('a-node-2', 100, 160)])], shots],
    ['两段出自两份分镜', [track([clip('a-node-2', 0, 60), clip('b-node-4', 100, 160)])], [...shots, node('b', 4, 'nomi-local://b4')]],
    ['后一段是自己导入的素材', [track([clip('a-node-2', 0, 60), clip('asset:x', 100, 160)])], shots],
    ['那段空上已经盖着一张图片', [row, track([clip('asset:still', 70, 90, 'image')], 'imageTrack')], shots],
    ['只有一段', [track([clip('a-node-2', 0, 60)])], shots],
  ] as const)('不说：%s', (_, tracks, nodes) => {
    expect(said([...tracks], [...nodes])).toEqual([])
  })

  it('底下只有配乐，不算盖着', () => {
    expect(said([row, track([clip('asset:music', 0, 400, 'audio')], 'audioTrack')], shots)).toEqual(['60–100 缺 3'])
  })
})

it('连着的镜号写成一截，断开的分开写', () => {
  expect(shotNumbers([3])).toBe('03')
  expect(shotNumbers([3, 4, 5, 7])).toBe('03–05, 07')
})
