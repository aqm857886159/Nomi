import { describe, expect, it } from 'vitest'
import { SEEDANCE_2_5_ARCHETYPE } from '../../../../../electron/shared/videoCapabilities/seedance25'
import { VEO_3_1_ARCHETYPE } from '../../../../../electron/shared/videoCapabilities/veo31'
import { NANO_BANANA_2_ARCHETYPE } from '../../../../../electron/shared/modelArchetypes/nanoBanana2'
import { SEEDANCE_2_APIMART_ARCHETYPE } from '../../../../../electron/shared/videoCapabilities/seedanceApimart'
import type { ArchetypeMode, ModelArchetype } from '../../../../../electron/shared/modelArchetypes/types'
import type { PlanShot } from '../../../generationCanvas/agent/storyboardPlan'
import { buildArchetypeInputParams } from '../../../generationCanvas/nodes/controls/archetypeMeta'
import { missingRequiredSlots } from './shotRowModel'
import { referenceColumnOf } from './shotReferenceCells'
import { encodeMention, mentionUrlsInOrder } from '../../../assets/promptMentions'
import {
  appendShotBinding,
  followMentions,
  referenceFromAddress,
  removeReferenceWithMention,
  removeBinding,
  reorderShotBinding,
  shotReferenceMetaPatch,
  storyboardAssetSlots,
} from './shotReferenceSlots'
import { modeWrittenInMeta } from '../../../generationCanvas/nodes/controls/modeTestHelpers'

/**
 * 分镜行参考槽的**契约测试**：六种真实模式（Seedance t2v/first/firstlast/omni、Veo frame、Nano edit）
 * 逐项对 brief §D5 的槽矩阵。这里刻意用**真档案**而非夹具——夹具能陪着代码一起错，档案不会。
 */

const modeOf = (archetype: ModelArchetype, id: string): ArchetypeMode => {
  const mode = archetype.modes.find((m) => m.id === id)
  if (!mode) throw new Error(`archetype ${archetype.id} has no mode ${id}`)
  return mode
}

const SEEDANCE_T2V = modeOf(SEEDANCE_2_5_ARCHETYPE, 't2v')
const SEEDANCE_FIRST = modeOf(SEEDANCE_2_5_ARCHETYPE, 'first')
const SEEDANCE_FIRSTLAST = modeOf(SEEDANCE_2_5_ARCHETYPE, 'firstlast')
const SEEDANCE_OMNI = modeOf(SEEDANCE_2_5_ARCHETYPE, 'omni')
const VEO_FRAME = modeOf(VEO_3_1_ARCHETYPE, 'frame')
const NANO_EDIT = modeOf(NANO_BANANA_2_ARCHETYPE, 'edit')
const APIMART_SEEDANCE_2_I2V = modeOf(SEEDANCE_2_APIMART_ARCHETYPE, 'i2v')

const shotOf = (over: Partial<PlanShot> = {}): PlanShot => ({
  index: 1,
  durationSec: 5,
  anchorIds: [],
  prompt: 'p',
  ...over,
})

const bound = (shot: PlanShot, patch: { referenceBindings?: PlanShot['referenceBindings'] }): PlanShot => ({
  ...shot,
  ...patch,
})

describe('storyboardAssetSlots — 按声明逐槽出（不再压成一个匿名 @ 格）', () => {
  it('Seedance 全能参考：三种槽各一个，kind/上限/编号各自独立', () => {
    expect(storyboardAssetSlots(SEEDANCE_OMNI)).toEqual([
      { key: 'image_ref', label: '角色参考', accept: 'image', form: 'array', persistAsEdge: false, numbered: true, max: 30 },
      { key: 'video_ref', label: '参考视频', accept: 'video', form: 'array', persistAsEdge: false, numbered: false, max: 10 },
      { key: 'audio_ref', label: '参考音频', accept: 'audio', form: 'array', persistAsEdge: false, numbered: false, max: 10 },
    ])
  })

  it('Seedance 首尾帧：两个单槽（form=single），都收图', () => {
    expect(storyboardAssetSlots(SEEDANCE_FIRSTLAST).map((s) => [s.key, s.form, s.accept, s.max])).toEqual([
      ['first_frame', 'single', 'image', 1],
      ['last_frame', 'single', 'image', 1],
    ])
  })

  it('Seedance 文生视频：无槽', () => {
    expect(storyboardAssetSlots(SEEDANCE_T2V)).toEqual([])
  })

  it('Veo 首尾帧 / Nano 改图：单槽与数组槽的分界只问 asArray（不是写死的 kind 集合）', () => {
    expect(storyboardAssetSlots(VEO_FRAME).map((s) => [s.key, s.form])).toEqual([
      ['first_frame', 'single'],
      ['last_frame', 'single'],
    ])
    expect(storyboardAssetSlots(NANO_EDIT).map((s) => [s.key, s.form, s.max])).toEqual([['image_ref', 'array', 14]])
  })

  it('每个 mode 的槽 kind 唯一 —— 拿 kind 当持久化键的前提', () => {
    for (const archetype of [SEEDANCE_2_5_ARCHETYPE, VEO_3_1_ARCHETYPE, NANO_BANANA_2_ARCHETYPE]) {
      for (const mode of archetype.modes) {
        const kinds = mode.slots.map((slot) => slot.kind)
        expect(new Set(kinds).size, `${archetype.id}/${mode.id}`).toBe(kinds.length)
      }
    }
  })
})

describe('appendShotBinding — 容量与类型闸', () => {
  const imageSlot = SEEDANCE_OMNI.slots.find((s) => s.kind === 'image_ref')!
  const videoSlot = SEEDANCE_OMNI.slots.find((s) => s.kind === 'video_ref')!
  const firstFrame = SEEDANCE_FIRSTLAST.slots.find((s) => s.kind === 'first_frame')!

  it('视频槽拒图片、图片槽拒视频', () => {
    expect(appendShotBinding(shotOf(), videoSlot, { url: 'a.png' }, 'image')).toEqual({ status: 'wrong-kind', accept: 'video' })
    expect(appendShotBinding(shotOf(), imageSlot, { url: 'a.mp4' }, 'video')).toEqual({ status: 'wrong-kind', accept: 'image' })
    expect(appendShotBinding(shotOf(), imageSlot, { url: 'a.wav' }, 'audio')).toEqual({ status: 'wrong-kind', accept: 'image' })
  })

  it('超上限拒绝，并报出声明的上限', () => {
    const full = shotOf({ referenceBindings: { video_ref: Array.from({ length: 10 }, (_, i) => ({ url: `v${i}.mp4` })) } })
    expect(appendShotBinding(full, videoSlot, { url: 'v10.mp4' }, 'video')).toEqual({ status: 'full', max: 10 })
  })

  it('同 url 重复拒绝；数组槽保序追加', () => {
    const one = appendShotBinding(shotOf(), imageSlot, { url: 'a.png' }, 'image')
    expect(one.status).toBe('added')
    const shot = bound(shotOf(), one.status === 'added' ? one.patch : {})
    expect(appendShotBinding(shot, imageSlot, { url: 'a.png' }, 'image')).toEqual({ status: 'duplicate' })
    const two = appendShotBinding(shot, imageSlot, { url: 'b.png' }, 'image')
    expect(two.status === 'added' && two.patch.referenceBindings?.image_ref?.map((r) => r.url)).toEqual(['a.png', 'b.png'])
  })

  it('单槽是「替换」不是「满了」——首帧就一张，再选一张换掉它', () => {
    const first = appendShotBinding(shotOf(), firstFrame, { url: 'a.png' }, 'image')
    const shot = bound(shotOf(), first.status === 'added' ? first.patch : {})
    const second = appendShotBinding(shot, firstFrame, { url: 'b.png' }, 'image')
    expect(second.status === 'added' && second.patch.referenceBindings?.first_frame?.map((r) => r.url)).toEqual(['b.png'])
  })

  it('未被当前 mode 声明的键原样保留（切模式不删绑定 / 前向兼容）', () => {
    const shot = shotOf({ referenceBindings: { audio_ref: [{ url: 'keep.wav' }], future_slot: [{ url: 'x' }] } })
    const added = appendShotBinding(shot, imageSlot, { url: 'a.png' }, 'image')
    expect(added.status === 'added' && Object.keys(added.patch.referenceBindings ?? {}).sort())
      .toEqual(['audio_ref', 'future_slot', 'image_ref'])
  })
})

describe('removeBinding / reorderShotBinding', () => {
  const shot = shotOf({ referenceBindings: { image_ref: [{ url: 'a' }, { url: 'b' }, { url: 'c' }] } })

  it('删指定位置；越界不动', () => {
    expect(removeBinding(shot.referenceBindings, 'image_ref', 'b')?.image_ref?.map((r) => r.url)).toEqual(['a', 'c'])
    expect(removeBinding(shot.referenceBindings, 'image_ref', '不在这一槽')).toBeNull()
  })

  it('重排改的是发送顺序（characterIndexed 的 ①②③ 是语义不是装饰）', () => {
    expect(reorderShotBinding(shot, 'image_ref', 2, 0)?.referenceBindings?.image_ref?.map((r) => r.url)).toEqual(['c', 'a', 'b'])
    expect(reorderShotBinding(shot, 'image_ref', 1, 1)).toBeNull()
  })
})

describe('missingRequiredSlots — 按声明算，绑定能让它变绿', () => {
  // 计划首帧记在**生成时真正填的那个槽**上：模式有首帧槽就是首帧槽，没有就是 image_ref[0]
  // （落画布时首帧图用一条 first_frame 边喂视频；发送侧把它同时放进 firstFrameUrl 与 referenceImages）。
  // 这里曾经钉的是「只认 first_frame 槽」——于是只有 image_ref 的图生视频模式（APIMart Seedance 2.0 i2v 等
  // 18 个）开了首帧也永远红、永远进不了批量，生成时那张首帧却照样发了出去。
  it('planned video keyframes credit the slot generation actually fills (first_frame, else image_ref)', () => {
    const planned = shotOf({ shotKind: 'video', keyframe: { enabled: true } })
    expect(missingRequiredSlots(SEEDANCE_FIRST, planned, [])).toEqual([])
    expect(missingRequiredSlots(VEO_FRAME, planned, [])).toEqual([])
    expect(missingRequiredSlots(SEEDANCE_FIRSTLAST, planned, []).map(slot => slot.kind)).toEqual(['last_frame'])
    expect(missingRequiredSlots(NANO_EDIT, planned, [])).toEqual([])
    expect(missingRequiredSlots(APIMART_SEEDANCE_2_I2V, planned, [])).toEqual([])
  })

  it('APIMart Seedance 2.0 图生视频 + 开了首帧：不缺参考；没开首帧才缺', () => {
    expect(missingRequiredSlots(APIMART_SEEDANCE_2_I2V, shotOf({ keyframe: { enabled: true } }), [])).toEqual([])
    expect(missingRequiredSlots(APIMART_SEEDANCE_2_I2V, shotOf(), []).map(slot => slot.kind)).toEqual(['image_ref'])
    expect(missingRequiredSlots(APIMART_SEEDANCE_2_I2V, shotOf({ shotKind: 'image', keyframe: { enabled: true } }), []).map(slot => slot.kind))
      .toEqual(['image_ref'])
  })

  it('数组槽里计划首帧与已绑定参考都会发出去，两者相加（min=2 的多帧模式）', () => {
    const twoRequired = { ...APIMART_SEEDANCE_2_I2V, slots: APIMART_SEEDANCE_2_I2V.slots.map(slot => ({ ...slot, min: 2 })) }
    expect(missingRequiredSlots(twoRequired, shotOf({ keyframe: { enabled: true } }), []).map(slot => slot.kind)).toEqual(['image_ref'])
    expect(missingRequiredSlots(twoRequired, shotOf({ keyframe: { enabled: true }, referenceBindings: { image_ref: [{ url: 'b.png' }] } }), []))
      .toEqual([])
  })

  it('disabled keyframes and image shots do not supply a planned first frame', () => {
    for (const shot of [shotOf({ keyframe: { enabled: false } }), shotOf({ shotKind: 'image', keyframe: { enabled: true } })]) {
      expect(missingRequiredSlots(SEEDANCE_FIRST, shot, []).map(slot => slot.kind)).toEqual(['first_frame'])
    }
    expect(missingRequiredSlots(SEEDANCE_FIRST, shotOf({ keyframe: { enabled: true } }), [])).toEqual([])
  })

  it('a planned first frame and a bound first frame do not count as two sources', () => {
    const mode = { ...SEEDANCE_FIRST, slots: SEEDANCE_FIRST.slots.map(slot => ({ ...slot, min: 2 })) }
    const planned = shotOf({ keyframe: { enabled: true }, referenceBindings: { first_frame: [{ url: 'frame.png' }] } })
    expect(missingRequiredSlots(mode, planned, []).map(slot => slot.kind)).toEqual(['first_frame'])
  })

  it('Seedance 首尾帧：空 → 两个都缺；填了首帧 → 只剩尾帧；都填 → 不缺', () => {
    expect(missingRequiredSlots(SEEDANCE_FIRSTLAST, shotOf(), []).map((s) => s.kind)).toEqual(['first_frame', 'last_frame'])
    const half = shotOf({ referenceBindings: { first_frame: [{ url: 'a.png' }] } })
    expect(missingRequiredSlots(SEEDANCE_FIRSTLAST, half, []).map((s) => s.kind)).toEqual(['last_frame'])
    const full = shotOf({ referenceBindings: { first_frame: [{ url: 'a.png' }], last_frame: [{ url: 'b.png' }] } })
    expect(missingRequiredSlots(SEEDANCE_FIRSTLAST, full, [])).toEqual([])
  })

  it('Seedance 首帧模式：一个必填槽，绑定后清零', () => {
    expect(missingRequiredSlots(SEEDANCE_FIRST, shotOf(), []).map((s) => s.kind)).toEqual(['first_frame'])
    expect(missingRequiredSlots(SEEDANCE_FIRST, shotOf({ referenceBindings: { first_frame: [{ url: 'a.png' }] } }), []))
      .toEqual([])
  })

  it('Veo 首尾帧：同一 mode 内必填度不同 —— 首帧必填、尾帧可选', () => {
    expect(missingRequiredSlots(VEO_FRAME, shotOf(), []).map((s) => s.kind)).toEqual(['first_frame'])
  })

  it('Seedance 文生视频 / 全能参考：无必填槽，恒不红', () => {
    expect(missingRequiredSlots(SEEDANCE_T2V, shotOf(), [])).toEqual([])
    expect(missingRequiredSlots(SEEDANCE_OMNI, shotOf(), [])).toEqual([])
  })

  it('Nano 改图：image_ref min=1，一条绑定即满足', () => {
    expect(missingRequiredSlots(NANO_EDIT, shotOf(), []).map((s) => s.kind)).toEqual(['image_ref'])
    expect(missingRequiredSlots(NANO_EDIT, shotOf({ referenceBindings: { image_ref: [{ url: 'a.png' }] } }), []))
      .toEqual([])
  })
})

describe('shotReferenceColumn — 三形态（v6：一个槽一个格）', () => {
  it('无槽 → 不吃参考；无档案 → 契约未知；有槽 → 逐槽一格 + 当前绑定', () => {
    // 不吃参考的是**这个模式**，不是这个模型（2026-09-06 用户在打包版上读到「此模型不吃参考」）。
    // 不给档案 = 指不出去处，只说模式名——不编一个不存在的替代模式。
    expect(referenceColumnOf(SEEDANCE_T2V, shotOf().referenceBindings))
      .toEqual({ kind: 'none-accepted', modeLabel: SEEDANCE_T2V.vendorTerm })
    // 给了档案，而这个档案里确实有吃参考的模式 → 把去处和能挂什么一起说清。
    const withArchetype = referenceColumnOf(SEEDANCE_T2V, shotOf().referenceBindings, SEEDANCE_2_5_ARCHETYPE)
    if (withArchetype.kind !== 'none-accepted') throw new Error('t2v 应当是不吃参考那一态')
    expect(withArchetype.switchTo?.modeLabel).toBeTruthy()
    expect(withArchetype.switchTo?.slotLabel).toBeTruthy()
    expect(withArchetype.switchTo?.modeLabel).not.toBe(SEEDANCE_T2V.vendorTerm)
    expect(referenceColumnOf(null, shotOf().referenceBindings)).toEqual({ kind: 'unknown-contract' })
    const column = referenceColumnOf(SEEDANCE_OMNI, shotOf({ referenceBindings: { video_ref: [{ url: 'v.mp4' }] } }).referenceBindings)
    expect(column.kind).toBe('cells')
    if (column.kind === 'cells') {
      expect(column.cells.map((cell) => cell.key)).toEqual(['image_ref', 'video_ref', 'audio_ref'])
      expect(column.cells.map((cell) => cell.bindings.length)).toEqual([0, 1, 0])
    }
  })

  it('已知六种真实档案的槽数都 ≤ 3——参考列「固定单行三格」是按真实数据定的上限，不是拍脑袋', () => {
    for (const mode of [SEEDANCE_T2V, SEEDANCE_FIRST, SEEDANCE_FIRSTLAST, SEEDANCE_OMNI, VEO_FRAME, NANO_EDIT]) {
      expect(mode.slots.length).toBeLessThanOrEqual(3)
    }
  })
})

describe('请求体构造 —— 走档案的 inputKey / asArray，分镜侧零供应商分支', () => {
  const bodyFor = (archetype: ModelArchetype, modeId: string, shot: PlanShot): Record<string, unknown> => {
    const mode = modeOf(archetype, modeId)
    const meta = { archetype: { id: archetype.id, modeId, variantId: '' }, ...shotReferenceMetaPatch(mode, shot.referenceBindings) }
    return buildArchetypeInputParams(meta, modeWrittenInMeta(meta, archetype))
  }

  it('Seedance 首尾帧：两个单槽各发单值（asArray=false）', () => {
    const shot = shotOf({ referenceBindings: { first_frame: [{ url: 'a.png' }], last_frame: [{ url: 'b.png' }] } })
    expect(bodyFor(SEEDANCE_2_5_ARCHETYPE, 'firstlast', shot)).toMatchObject({
      first_frame_url: 'a.png',
      last_frame_url: 'b.png',
    })
  })

  it('Seedance 全能参考：三个数组槽各发各的键，保序', () => {
    const shot = shotOf({
      referenceBindings: {
        image_ref: [{ url: 'i1.png' }, { url: 'i2.png' }],
        video_ref: [{ url: 'v1.mp4' }],
        audio_ref: [{ url: 'a1.wav' }],
      },
    })
    const body = bodyFor(SEEDANCE_2_5_ARCHETYPE, 'omni', shot)
    expect(body.reference_image_urls).toEqual(['i1.png', 'i2.png'])
    expect(body.reference_video_urls).toEqual(['v1.mp4'])
    expect(body.reference_audio_urls).toEqual(['a1.wav'])
  })

  it('Veo 首尾帧：档案声明 combineSlotsInto.flat → 合成有序 image_urls，不发扁平键', () => {
    const shot = shotOf({ referenceBindings: { first_frame: [{ url: 'a.png' }], last_frame: [{ url: 'b.png' }] } })
    const body = bodyFor(VEO_3_1_ARCHETYPE, 'frame', shot)
    expect(body.image_urls).toEqual(['a.png', 'b.png'])
    expect(body.first_frame_url).toBeUndefined()
  })

  it('Nano 改图：inputKey 覆盖 → image_urls 数组', () => {
    const shot = shotOf({ referenceBindings: { image_ref: [{ url: 'a.png' }] } })
    expect(bodyFor(NANO_BANANA_2_ARCHETYPE, 'edit', shot).image_urls).toEqual(['a.png'])
  })

  it('只发当前 mode 声明的槽：切到文生视频后，别的模式的绑定不进请求体', () => {
    const shot = shotOf({ referenceBindings: { first_frame: [{ url: 'a.png' }], image_ref: [{ url: 'i.png' }] } })
    const body = bodyFor(SEEDANCE_2_5_ARCHETYPE, 't2v', shot)
    expect(body.first_frame_url).toBeUndefined()
    expect(body.reference_image_urls).toBeUndefined()
  })

  it('删掉绑定后 meta 写空 —— 不让刚删的首帧还留在节点上被发出去', () => {
    // 图片进节点那一份参考列表（写空列表），旧的按槽存的首 / 尾帧键一并清掉（置 undefined）
    const firstLast = shotReferenceMetaPatch(SEEDANCE_FIRSTLAST, shotOf().referenceBindings)
    expect(firstLast.referenceImageUrls).toEqual([])
    expect(firstLast).toHaveProperty('firstFrameUrl', undefined)
    expect(firstLast).toHaveProperty('lastFrameUrl', undefined)
    expect(shotReferenceMetaPatch(SEEDANCE_OMNI, shotOf().referenceBindings))
      .toMatchObject({ referenceImageUrls: [], referenceVideoUrls: [], referenceAudioUrls: [] })
  })

  it('首尾帧绑定进参考列表，按槽的声明顺序：首帧在前、尾帧在后', () => {
    const shot = { ...shotOf(), referenceBindings: { first_frame: [{ url: 'F.png' }], last_frame: [{ url: 'L.png' }] } } as PlanShot
    expect(shotReferenceMetaPatch(SEEDANCE_FIRSTLAST, shot.referenceBindings).referenceImageUrls).toEqual(['F.png', 'L.png'])
  })
})

describe('删参考 ↔ 删 @（反馈 #7：删掉参考时提示词里的 @ 一起删，反过来删 @ 也同步删参考）', () => {
  const A = 'nomi-local://asset/a.png'
  const B = 'nomi-local://asset/b.png'
  const prompt = `近景，${encodeMention(A)} 霓虹下，${encodeMention(B)} 反光`

  it('删一张参考：绑定删掉 + 指向它的 @ 一起删', () => {
    const next = removeReferenceWithMention(prompt, { image_ref: [{ url: A }, { url: B }] }, 'image_ref', A)!
    expect(next.bindings.image_ref).toEqual([{ url: B }])
    expect(mentionUrlsInOrder(next.prompt)).toEqual([B])
  })

  it('同一张图还在别的槽里绑着 → @ 留着（它仍会被发出去）', () => {
    const next = removeReferenceWithMention(prompt, { image_ref: [{ url: A }], first_frame: [{ url: A }] }, 'image_ref', A)!
    expect(mentionUrlsInOrder(next.prompt)).toEqual([A, B])
  })

  it('index 越界 → null（调用方跳过写入）', () => {
    expect(removeReferenceWithMention(prompt, { image_ref: [{ url: A }] }, 'image_ref', B)).toBeNull()
  })
})

describe('字变了，参考列跟着变（打 @、粘贴、撤销回来、删掉是同一条路）', () => {
  const A = 'nomi-local://asset/a.png'
  const B = 'nomi-local://asset/b.png'
  const C = 'nomi-local://asset/c.png'
  const words = (...urls: string[]) => `走过${urls.map(encodeMention).join('，')}`
  const follow = (mode: ArchetypeMode | null, latest: Pick<PlanShot, 'prompt' | 'referenceBindings'>, next: string) => followMentions(mode, latest, next, referenceFromAddress)

  it('少一枚：那张图在所有槽里的绑定一起删；没被 @ 过的参考不受影响', () => {
    expect(follow(SEEDANCE_OMNI, { prompt: words(A), referenceBindings: { image_ref: [{ url: A }, { url: B }], first_frame: [{ url: A }] } }, '走过'))
      .toEqual({ bindings: { image_ref: [{ url: B }], first_frame: [] }, refused: [] })
  })

  it('多一枚：接在已有的参考后面，已有的不动；已经摆着的不再放一次', () => {
    expect(follow(SEEDANCE_OMNI, { prompt: words(A), referenceBindings: { image_ref: [{ url: A, name: '陈默' }, { url: B }] } }, words(A, B, C)))
      .toEqual({ bindings: { image_ref: [{ url: A, name: '陈默' }, { url: B }, { url: C }] }, refused: [] })
  })

  it('按种类进各自的槽', () => {
    const [clip, sound] = ['nomi-local://asset/p/run.mp4', 'nomi-local://asset/p/rain.mp3?v=2']
    expect(follow(SEEDANCE_OMNI, { prompt: '' }, words(clip, sound, A)).bindings)
      .toEqual({ video_ref: [{ url: clip }], audio_ref: [{ url: sound }], image_ref: [{ url: A }] })
  })

  it('首尾帧：先填空着的；都有图了就不换他摆好的那张', () => {
    expect(follow(SEEDANCE_FIRSTLAST, { prompt: '', referenceBindings: { first_frame: [{ url: A }] } }, words(B, C)))
      .toEqual({ bindings: { first_frame: [{ url: A }], last_frame: [{ url: B }] }, refused: [C] })
  })

  it('用一张换另一张：先拿走旧的，腾出来的那一格放新的', () => {
    expect(follow(SEEDANCE_FIRST, { prompt: words(A), referenceBindings: { first_frame: [{ url: A }] } }, words(B)))
      .toEqual({ bindings: { first_frame: [{ url: B }] }, refused: [] })
  })

  it('这个模式收不了图，或不知道是什么模式：放不下', () => {
    expect(follow(SEEDANCE_T2V, { prompt: '' }, words(A))).toEqual({ bindings: undefined, refused: [A] })
    expect(follow(null, { prompt: '' }, words(A)).refused).toEqual([A])
  })

  it('老项目里字里有、参考列里没有的那枚：改别的字不动它', () => {
    expect(follow(SEEDANCE_T2V, { prompt: words(A) }, `${words(A)}了`)).toEqual({ bindings: undefined, refused: [] })
  })

  it('没有变化返回同一个对象', () => {
    const bindings = { image_ref: [{ url: A }] }
    expect(follow(SEEDANCE_OMNI, { prompt: words(A), referenceBindings: bindings }, `${words(A)}了`).bindings).toBe(bindings)
  })
})
