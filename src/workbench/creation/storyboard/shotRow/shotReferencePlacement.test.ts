import { describe, expect, it } from 'vitest'
import { SEEDANCE_2_5_ARCHETYPE } from '../../../../../electron/shared/videoCapabilities/seedance25'
import { NANO_BANANA_2_ARCHETYPE } from '../../../../../electron/shared/modelArchetypes/nanoBanana2'
import type { ModelArchetype } from '../../../../../electron/shared/modelArchetypes/types'
import { encodeMention } from '../../../assets/promptMentions'
import { followMentions, placeReference, type ReferenceRow } from './shotReferencePlacement'
import { referenceFromAddress } from './shotReferenceSlots'

/** 用真档案，不用夹具：夹具能陪着代码一起错，档案不会。 */
const rowOf = (archetype: ModelArchetype, id: string, canSwitchMode = true): ReferenceRow => {
  const mode = archetype.modes.find((candidate) => candidate.id === id)
  if (!mode) throw new Error(`archetype ${archetype.id} has no mode ${id}`)
  return { mode, archetype, canSwitchMode }
}
const OMNI = rowOf(SEEDANCE_2_5_ARCHETYPE, 'omni')
const FIRST = rowOf(SEEDANCE_2_5_ARCHETYPE, 'first')
const FIRSTLAST = rowOf(SEEDANCE_2_5_ARCHETYPE, 'firstlast')
const NANO_T2I = rowOf(NANO_BANANA_2_ARCHETYPE, 't2i')
const NANO_T2I_DONE = rowOf(NANO_BANANA_2_ARCHETYPE, 't2i', false)

const A = 'nomi-local://asset/a.png'
const B = 'nomi-local://asset/b.png'
const C = 'nomi-local://asset/c.png'
const CLIP = 'nomi-local://asset/p/run.mp4'
const SOUND = 'nomi-local://asset/p/rain.mp3?v=2'
const words = (...urls: string[]) => `走过${urls.map(encodeMention).join('，')}`
type Latest = Parameters<typeof followMentions>[1]
const follow = (row: ReferenceRow, latest: Latest, next: string) => {
  const { patch, refused } = followMentions(row, latest, next, referenceFromAddress)
  return { patch, refused: refused.map(({ url, status }) => [url, status]) }
}

describe('字变了，参考列跟着变（打 @、粘贴、撤销回来、删掉是同一条路）', () => {
  it('少一枚：那张图在所有槽里的绑定一起删；没被 @ 过的参考不受影响', () => {
    expect(follow(OMNI, { prompt: words(A), referenceBindings: { image_ref: [{ url: A }, { url: B }], first_frame: [{ url: A }] } }, '走过'))
      .toEqual({ patch: { referenceBindings: { image_ref: [{ url: B }], first_frame: [] } }, refused: [] })
  })

  it('多一枚：接在已有的参考后面，已有的不动；已经摆着的不再放一次', () => {
    expect(follow(OMNI, { prompt: words(A), referenceBindings: { image_ref: [{ url: A, name: '陈默' }, { url: B }] } }, words(A, B, C)))
      .toEqual({ patch: { referenceBindings: { image_ref: [{ url: A, name: '陈默' }, { url: B }, { url: C }] } }, refused: [] })
  })

  it('按种类进各自的槽', () => {
    expect(follow(OMNI, { prompt: '' }, words(CLIP, SOUND, A)).patch.referenceBindings)
      .toEqual({ video_ref: [{ url: CLIP }], audio_ref: [{ url: SOUND }], image_ref: [{ url: A }] })
  })

  it('首尾帧：先填空着的；都有图了就不换他摆好的那张', () => {
    expect(follow(FIRSTLAST, { prompt: '', referenceBindings: { first_frame: [{ url: A }] } }, words(B, C)))
      .toEqual({ patch: { referenceBindings: { first_frame: [{ url: A }], last_frame: [{ url: B }] } }, refused: [[C, 'full']] })
  })

  it('用一张换另一张：先拿走旧的，腾出来的那一格放新的', () => {
    expect(follow(FIRST, { prompt: words(A), referenceBindings: { first_frame: [{ url: A }] } }, words(B)))
      .toEqual({ patch: { referenceBindings: { first_frame: [{ url: B }] } }, refused: [] })
  })

  it('不知道是什么模型：放不下', () => {
    expect(follow({ mode: null, archetype: null, canSwitchMode: true }, { prompt: '' }, words(A))).toEqual({ patch: {}, refused: [[A, 'no-slot']] })
  })

  it('老项目里字里有、参考列里没有的那枚：改别的字不动它，方式也不换', () => {
    expect(follow(NANO_T2I, { prompt: words(A) }, `${words(A)}了`)).toEqual({ patch: {}, refused: [] })
  })
})

describe('文生图、文生视频里放一张图：「+」、@、粘贴同一个判断', () => {
  it('没出过结果：换成能收图的方式，图一起放进去', () => {
    const patch = { modeId: 'edit', referenceBindings: { image_ref: [{ url: A }] } }
    expect(follow(NANO_T2I, { prompt: '' }, words(A))).toEqual({ patch, refused: [] })
    expect(placeReference(NANO_T2I, {}, referenceFromAddress(A), true)).toEqual({ status: 'placed', patch })
  })

  it('出过结果、正在出：不换，图不放', () => {
    expect(follow(NANO_T2I_DONE, { prompt: '' }, words(A))).toEqual({ patch: {}, refused: [[A, 'no-slot']] })
    expect(placeReference(NANO_T2I_DONE, {}, referenceFromAddress(A), true)).toMatchObject({ status: 'no-slot' })
  })

  it('换过去也收不了的（给图片镜头一段视频）：不换', () => {
    expect(follow(NANO_T2I, { prompt: '' }, words(CLIP))).toEqual({ patch: {}, refused: [[CLIP, 'wrong-kind']] })
  })

  it('这张图以前摆过、现在的方式用不上它：换过去，不重复放', () => {
    expect(follow(NANO_T2I, { prompt: '', referenceBindings: { image_ref: [{ url: A }] } }, words(A))).toEqual({ patch: { modeId: 'edit' }, refused: [] })
    expect(follow(NANO_T2I_DONE, { prompt: '', referenceBindings: { image_ref: [{ url: A }] } }, words(A)).refused).toEqual([[A, 'no-slot']])
  })

  it('满了：说得出是哪一格、最多几张', () => {
    const slot = NANO_BANANA_2_ARCHETYPE.modes.find((mode) => mode.id === 'edit')!.slots[0]!
    const full = Array.from({ length: slot.max! }, (_, index) => ({ url: `nomi-local://asset/${index}.png` }))
    expect(placeReference(NANO_T2I, { referenceBindings: { image_ref: full } }, referenceFromAddress(A), true)).toEqual({ url: A, status: 'full', slot, max: slot.max })
  })
})
