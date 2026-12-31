import { describe, expect, it } from 'vitest'
import i18n from '../../../../i18n'
import { modelLimitNotice, notSentText, referenceCountText } from './referenceRowTail'
import { referenceCapacity } from './referenceRowModel'
import { MODEL_ARCHETYPES } from '../../../../../electron/shared/modelArchetypes/builtInCatalog'
import type { ModelOption } from '../../../../config/models'

// 行尾报数（边界样张 K1，用户 2026-11-12「按推荐做」）：只有图 →「参考图 N 张」；两种以上 →「图 30 · 视频 10 · 音频 10」。
// 用真词典，不在测试里抄第二份文案。
const tOf = (locale: string) => i18n.getFixedT(locale) as unknown as (key: string, values?: Record<string, unknown>) => string
const zh = tOf('zh-CN')
const en = tOf('en')

describe('referenceCountText', () => {
  it('什么都没放 → 不报数', () => {
    expect(referenceCountText(zh, { image: 0, video: 0, audio: 0 })).toBe('')
  })

  it('只有图 → 参考图 N 张（视频、音频不算进「参考图」）', () => {
    expect(referenceCountText(zh, { image: 4, video: 0, audio: 0 })).toBe(zh('assetLibrary.refRow.count', { count: 4 }))
    expect(referenceCountText(en, { image: 1, video: 0, audio: 0 })).toBe(en('assetLibrary.refRow.count', { count: 1 }))
  })

  // 模型档案第一批验收 C7：英文放 1 张图时写成「1 references」。单复数跟着数走。
  it('英文单复数：1 reference / 2 references', () => {
    expect(referenceCountText(en, { image: 1, video: 0, audio: 0 })).toBe('1 reference')
    expect(referenceCountText(en, { image: 2, video: 0, audio: 0 })).toBe('2 references')
    expect(referenceCountText(zh, { image: 1, video: 0, audio: 0 })).toBe('参考图 1 张')
  })

  it('两种以上 → 按类型报数，顺序固定 图 · 视频 · 音频', () => {
    expect(referenceCountText(zh, { image: 30, video: 10, audio: 10 })).toBe('图 30 · 视频 10 · 音频 10')
    expect(referenceCountText(en, { image: 30, video: 10, audio: 10 })).toBe('30 images · 10 videos · 10 audio')
    expect(referenceCountText(en, { image: 1, video: 1, audio: 0 })).toBe('1 image · 1 video')
  })

  it('只有视频 / 只有音频也按类型报，不叫「参考图」', () => {
    expect(referenceCountText(zh, { image: 0, video: 2, audio: 0 })).toBe('视频 2')
    expect(referenceCountText(zh, { image: 0, video: 0, audio: 3 })).toBe('音频 3')
  })

  it('每种都到上限 → 末尾加「，都放满了」', () => {
    expect(referenceCountText(zh, { image: 30, video: 10, audio: 10 }, true)).toBe('图 30 · 视频 10 · 音频 10，都放满了')
    expect(referenceCountText(en, { image: 30, video: 10, audio: 10 }, true)).toBe('30 images · 10 videos · 10 audio, all full')
  })
})

describe('「哪样不会发」那一句', () => {
  const kling = { value: 'apimart:kling-4.0', label: '可灵 4.0', vendor: 'apimart', kind: 'video', meta: { canonicalModelId: 'kling-4.0' } } as unknown as ModelOption
  const tally = (sent: [number, number], notSent: [number, number]) => ({ sent: { image: sent[0], video: sent[1], audio: 0 }, notSent: { image: notSent[0], video: notSent[1], audio: 0 } })

  it('全发得出 → 不说', () => {
    expect(modelLimitNotice([kling], kling, tally([2, 0], [0, 0]))).toBeNull()
  })

  it('图多了一张 → 最多用几张；视频一段都用不上 → 用不上；两样一起说', () => {
    const notice = modelLimitNotice([kling], kling, tally([2, 0], [1, 1]))!
    const model = notice.model
    for (const t of [zh, en]) {
      expect(notSentText(t, notice)).toBe([
        t('assetLibrary.refRow.limitOne.image', { subject: model, max: 2, from: 3 }),
        t('assetLibrary.refRow.notUsedOne.video', { subject: model }),
      ].join(t('assetLibrary.refRow.sentenceJoin')))
    }
  })

  // 2026-12-31：Seedance 2 在首尾帧下挂一段视频，行尾写「Seedance 2 用不上视频」——换成全能参考它就收。用不上的是这个方式。
  it('同一个模型、同一段视频：换个方式能收 → 主语是方式名；哪种方式都收不下 → 主语是模型名', () => {
    const seedance = { value: 'apimart:seedance-2', label: 'Seedance 2', vendor: 'apimart', kind: 'video', meta: { canonicalModelId: 'seedance-2' } } as unknown as ModelOption
    const archetype = MODEL_ARCHETYPES.find((item) => item.id === 'seedance-2')!
    const context = (currentId: string, name: string) => ({ name, elsewhere: referenceCapacity(archetype.modes.filter((mode) => mode.id !== currentId)) })
    const video = (sent: number, notSent: number) => ({ sent: { image: 0, video: sent, audio: 0 }, notSent: { image: 0, video: notSent, audio: 0 } })

    const framesName = zh('generationCommon.modeMenu.name.firstLast')
    const referenceName = zh('generationCommon.modeMenu.name.reference')

    // 首尾帧：全能参考收视频 → 这句以方式名开头（中文名后面不留给型号名的那个空格）。
    const inFrames = modelLimitNotice([seedance], seedance, video(0, 1), false, context('firstlast', framesName))!
    const framesSentence = notSentText(zh, inFrames)
    expect(framesSentence.startsWith(framesName)).toBe(true)
    expect(framesSentence).not.toContain(' ')
    expect(framesSentence).not.toContain(seedance.label)

    // 全能参考已经收满：别的方式收不下更多，说模型。
    const inReference = modelLimitNotice([seedance], seedance, video(3, 1), false, context('omni', referenceName))!
    expect(notSentText(zh, inReference)).toBe(zh('assetLibrary.refRow.limitOne.video', { subject: seedance.label, max: 3, count: 3, from: 4 }))

    // 哪种方式都不收：没有别的方式能收时说模型。
    const nowhere = modelLimitNotice([seedance], seedance, video(0, 1), false, { name: framesName, elsewhere: referenceCapacity([]) })!
    expect(notSentText(zh, nowhere)).toBe(zh('assetLibrary.refRow.notUsedOne.video', { subject: seedance.label }))
  })
})
