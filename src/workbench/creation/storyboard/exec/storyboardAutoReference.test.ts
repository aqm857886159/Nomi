import { describe, expect, it } from 'vitest'
import { encodeMention, mentionUrlsInOrder } from '../../../assets/promptMentions'
import type { PlanShot, StoryboardPlan } from '../../../generationCanvas/agent/storyboardPlan'
import { autoReferencedMode, autoReferenceFromCanvas, autoReferencePlan } from './storyboardAutoReference'
import { EVERY_VARIANT, resolveModelArchetype } from '../../../../../electron/shared/modelArchetypes'
import { MODEL_ARCHETYPES } from '../../../../../electron/shared/modelArchetypes/builtInCatalog'

/**
 * 分镜侧调用方 `autoReferencePlan`：参考卡出图 → 引用它的镜头「名字后面补 @ + 参考框绑上」，两件一起成。
 * 模型档案是真的（seedance-2-5：t2v 无槽、omni 有 image_ref；veo-3.1：frame 模式只有首尾帧）。
 */
const LINWEI = { anchorId: 'a-linwei', name: '林薇', url: 'nomi-local://asset/linwei.png' }

function shot(over: Partial<PlanShot> = {}): PlanShot {
  return { index: 1, shotId: 'shot-1', durationSec: 5, anchorIds: [], prompt: '林薇冲进后巷', modelKey: 'seedance-2-5', modelVendor: 'kie', modeId: 'omni', ...over }
}

function applySingleShotPlan(row: PlanShot, ready: Parameters<typeof autoReferencePlan>[1], defaults?: Parameters<typeof autoReferencePlan>[3]) {
  const plan: StoryboardPlan = {
    title: 'Scene',
    anchors: ready.map(({ anchorId, name }) => ({ id: anchorId, name, kind: 'character', carrier: 'visual', description: '' })),
    shots: [row],
  }
  return autoReferencePlan(plan, ready, undefined, defaults).shots[0]
}

describe('autoReferencePlan · 单镜方案', () => {
  it('新补的参考按方案排，保留手工顺序，满槽也不挤掉用户的图', () => {
    const store = { anchorId: 'a-store', name: '旧书店', url: 'nomi-local://asset/store.jpg' }
    const ready = [LINWEI, store]
    const manual = [{ url: 'nomi-local://asset/z.jpg' }, { url: 'nomi-local://asset/a.jpg' }]
    const before = shot({ modelKey: 'gpt-image-2', modelVendor: 'apimart', modeId: 'i2i', prompt: '林薇走进旧书店',
      referenceBindings: { image_ref: manual } })
    const next = applySingleShotPlan(before, ready)
    expect(next.referenceBindings?.image_ref?.map(ref => ref.url)).toEqual([...manual.map(ref => ref.url), LINWEI.url, store.url])
    expect(before.referenceBindings?.image_ref).toHaveLength(2)
    const handPlaced = { ...before, prompt: before.prompt + encodeMention(store.url), referenceBindings: { image_ref: [...manual, store] } }
    expect(applySingleShotPlan(handPlaced, ready).referenceBindings?.image_ref).toEqual([...manual, store, LINWEI])
    const limit = resolveModelArchetype({ modelKey: before.modelKey!, vendorKey: before.modelVendor! }, { variant: EVERY_VARIANT })!
      .modes.find(mode => mode.id === before.modeId)!.slots.find(slot => slot.kind === 'image_ref')!.max!
    const full = Array.from({ length: limit }, (_, i) => ({ url: 'nomi-local://asset/' + i + '.jpg' }))
    const filled = { ...before, referenceBindings: { image_ref: full } }
    expect(full.length).toBeGreaterThan(0)
    expect(applySingleShotPlan(filled, ready)).toBe(filled)
  })

  it('当前模式收参考图：名字后面补 @，同一张图绑进 image_ref（带锚 id），账本记下', () => {
    const next = applySingleShotPlan(shot(), [LINWEI])
    expect(next.prompt).toBe(`林薇${encodeMention(LINWEI.url)}冲进后巷`)
    expect(next.referenceBindings?.image_ref).toEqual([{ url: LINWEI.url, name: '林薇', anchorId: 'a-linwei' }])
    expect(next.autoReferenced).toEqual(['a-linwei'])
    expect(next.modeId).toBe('omni')
  })

  it('用户删掉 @ 之后再跑：不补回来（账本挡住）', () => {
    const once = applySingleShotPlan(shot(), [LINWEI])
    const userDeleted = { ...once, prompt: '林薇冲进后巷', referenceBindings: { image_ref: [] } }
    expect(applySingleShotPlan(userDeleted, [LINWEI])).toBe(userDeleted)
  })

  it('幂等：同一张图出图签名再触发一次，不会出现第二枚 @', () => {
    const once = applySingleShotPlan(shot(), [LINWEI])
    const twice = applySingleShotPlan(once, [LINWEI])
    expect(twice).toBe(once)
    expect(mentionUrlsInOrder(twice.prompt)).toEqual([LINWEI.url])
  })

  it('方案 A：选着文生视频（无参考槽）且还没出过结果 → 放开回自动，按同模型能收参考图的模式发；算出来的不写进行里', () => {
    const next = applySingleShotPlan(shot({ modeId: 't2v' }), [LINWEI])
    expect(next.modeId).toBeUndefined()
    expect(autoReferencedMode(next)?.id).toBe('omni')
    expect(next.referenceBindings?.image_ref?.[0]?.url).toBe(LINWEI.url)
  })

  it('当前是首尾帧模式：人像不塞进首帧槽，放开回自动，按同模型的「参考图」模式发', () => {
    const before = shot({ modelKey: 'veo-3.1', modeId: 'frame' })
    const next = applySingleShotPlan(before, [LINWEI])
    expect(next.modeId).toBeUndefined()
    expect(autoReferencedMode(next)?.id).toBe('reference')
    expect(next.referenceBindings?.first_frame).toBeUndefined()
  })

  it('没选模型 → 照这一种镜头真会用的默认模型补，行上仍是没选；默认模型收不了参考、或此刻不知道是哪个 → 不补', () => {
    const before = shot({ modelKey: undefined, modelVendor: undefined, modeId: undefined })
    const video = { modelKey: 'seedance-2-5', modelVendor: 'kie' }
    const textOnly = { modelKey: 'z-image-turbo', modelVendor: 'apimart' }
    const next = applySingleShotPlan(before, [LINWEI], { image: textOnly, video })
    expect(next).toMatchObject({ prompt: `林薇${encodeMention(LINWEI.url)}冲进后巷`, referenceBindings: { image_ref: [{ url: LINWEI.url }] } })
    expect([next.modelKey, next.modelVendor, next.modeId]).toEqual([undefined, undefined, undefined])
    expect(autoReferencedMode(next, { video })?.id).toBe('omni')
    const picture = { ...before, shotKind: 'image' as const }
    expect(resolveModelArchetype({ modelKey: textOnly.modelKey, vendorKey: textOnly.modelVendor }, { variant: EVERY_VARIANT })?.modes.map(mode => mode.id)).toEqual(['t2i'])
    expect(applySingleShotPlan(picture, [LINWEI], { image: textOnly, video })).toBe(picture)
    expect(applySingleShotPlan(before, [LINWEI])).toBe(before)
  })
})

describe('autoReferencePlan', () => {
  it('old ungenerated keyframe receives visible bindings using the image model, and generated keyframes stay untouched', () => {
    const row = shot({ frames: [{ id: 'frame-1', source: { kind: 'generate', prompt: '林薇回头' } }], modeId: 't2v' })
    const plan: StoryboardPlan = { title: 'Scene', anchors: [{ id: LINWEI.anchorId, name: LINWEI.name, kind: 'character', carrier: 'visual', description: '' }], shots: [row] }
    const anchorNode = { id: 'anchor-linwei', kind: 'image' as const, position: { x: 0, y: 0 }, title: LINWEI.name,
      meta: { storyboardDesignId: 'design', anchorId: LINWEI.anchorId }, status: 'success' as const,
      result: { id: 'r-linwei', type: 'image' as const, url: LINWEI.url, createdAt: 1 } }
    const defaults = { modelKey: 'gpt-image-2', modelVendor: 'apimart', modeId: 't2i' }
    const next = autoReferenceFromCanvas(plan, 'design', [anchorNode], [], { image: defaults })
    const nextFrame = next.shots[0].frames?.[0]?.source as Extract<NonNullable<PlanShot['frames']>[number]['source'], { kind: 'generate' }>
    expect(nextFrame.modelKey).toBeUndefined()
    expect(nextFrame.modelVendor).toBeUndefined()
    expect(nextFrame).toMatchObject({ referenceBindings: { image_ref: [{ url: LINWEI.url, anchorId: LINWEI.anchorId }] } })
    expect(nextFrame.prompt).toContain(encodeMention(LINWEI.url))
    const inheritedPlan: StoryboardPlan = { ...plan, shots: [{ ...row, prompt: `林薇${encodeMention(LINWEI.url)}回头`, frames: [{ id: 'frame-1', source: { kind: 'generate', prompt: '' } }] }] }
    const inherited = autoReferenceFromCanvas(inheritedPlan, 'design', [anchorNode], [], { image: defaults })
    const inheritedFrame = inherited.shots[0].frames?.[0]?.source as Extract<NonNullable<PlanShot['frames']>[number]['source'], { kind: 'generate' }>
    expect(inheritedFrame.referenceBindings).toEqual(nextFrame.referenceBindings)
    expect(inheritedFrame.prompt).toBe(inheritedPlan.shots[0].prompt)
    expect(next.shots[0].modeId).toBeUndefined()
    expect(autoReferencedMode(next.shots[0])?.id).toBe('omni')
    expect(next.shots[0].prompt).toBe(`林薇${encodeMention(LINWEI.url)}冲进后巷`)
    expect(next.shots[0].referenceBindings).toEqual(nextFrame.referenceBindings)
    expect(next.shots[0].autoReferenced).toEqual([LINWEI.anchorId])
    expect(autoReferenceFromCanvas(next, 'design', [anchorNode], [], { image: defaults })).toBe(next)
    expect(autoReferenceFromCanvas(plan, 'design', [anchorNode, { id: 'frame', kind: 'image', position: { x: 0, y: 0 }, title: 'Frame',
      meta: { storyboardDesignId: 'design', shotId: row.shotId, storyboardKeyframe: true },
      result: { id: 'result', type: 'image', url: LINWEI.url, createdAt: 1 } }], [], { image: defaults })).toBe(plan)
  })

  it('整份方案：只动名字出现的镜；没变化返回同一个对象', () => {
    const plan: StoryboardPlan = {
      title: 't', anchors: [],
      shots: [shot(), shot({ index: 2, shotId: 'shot-2', prompt: '她回头' })],
    }
    const next = autoReferencePlan(plan, [LINWEI])
    expect(next.shots[0].prompt).toContain(encodeMention(LINWEI.url))
    expect(next.shots[1]).toBe(plan.shots[1])
    expect(autoReferencePlan(next, [LINWEI])).toBe(next)
    expect(autoReferencePlan(plan, [])).toBe(plan)
  })

  it('已出结果（或在跑、可找回）的镜整镜不动：模式收得了参考图也不补 @、不绑参考（与画布只改未出图节点同一条线）', () => {
    // 两种起步模式都试：收得了参考图的 omni、收不了的 t2v——都不许动。
    for (const modeId of ['omni', 't2v']) {
      const plan: StoryboardPlan = { title: 't', anchors: [], shots: [shot({ shotId: 'shot-done', modeId })] }
      const next = autoReferencePlan(plan, [LINWEI], new Set(['shot-done']))
      expect(next, modeId).toBe(plan)
      expect(next.shots[0].prompt).toBe('林薇冲进后巷')
    }
  })
})

describe('autoReferencePlan：前缀名字 × 出图状态（方案里全部参考卡名都参与最长匹配）', () => {
  const XZ = { anchorId: 'a-xz', name: '小张', url: 'nomi-local://asset/xz.png' }
  const XZ3 = { anchorId: 'a-xz3', name: '小张三', url: 'nomi-local://asset/xz3.png' }
  const anchors = [
    { id: 'a-xz', kind: 'character' as const, name: '小张', description: '', carrier: 'visual' as const },
    { id: 'a-xz3', kind: 'character' as const, name: '小张三', description: '', carrier: 'visual' as const },
  ]
  const cases = [
    { ready: [XZ], want: '小张三走进巷子' },
    { ready: [XZ3], want: `小张三${encodeMention(XZ3.url)}走进巷子` },
    { ready: [XZ, XZ3], want: `小张三${encodeMention(XZ3.url)}走进巷子` },
    { ready: [], want: '小张三走进巷子' },
  ]
  for (const { ready, want } of cases) {
    it(`出图的：${ready.map((image) => image.name).join('、') || '无'}`, () => {
      const plan: StoryboardPlan = { title: 't', anchors, shots: [shot({ prompt: '小张三走进巷子' })] }
      expect(autoReferencePlan(plan, ready).shots[0].prompt).toBe(want)
    })
  }
})

/**
 * 类级普查（逃逸账本 AUD-20261005-04 的类检查）：**登记表里每一个**视频 / 图片档案、每一种模式起步，
 * 自动引用的结果只有两种——@ 和参考绑定一起出现，或者两样都没有。不许出现「@ 有了、图发不出去」
 * （模式收不了参考却插了芯片）或「参考绑了、提示词里看不见」。
 */
describe('普查：所有档案 × 所有起步模式，@ 与绑定一起成、一起不成', () => {
  const imageSlotKinds = new Set(['image_ref'])
  for (const archetype of MODEL_ARCHETYPES.filter((candidate) => candidate.kind === 'video' || candidate.kind === 'image')) {
    const modelKey = archetype.identifierPatterns?.[0] ?? archetype.id
    for (const mode of archetype.modes) {
      it(`${archetype.id} · ${mode.id}`, () => {
        const before: PlanShot = { index: 1, shotId: 'shot-1', durationSec: 5, anchorIds: [], prompt: '林薇冲进后巷', modelKey, modeId: mode.id }
        const resolvedHere = resolveModelArchetype({ modelKey, vendorKey: null }, { variant: EVERY_VARIANT })
        if (resolvedHere?.id !== archetype.id) return // 识别串命中了别的档案：这一格不归它
        const next = applySingleShotPlan(before, [LINWEI])
        const mentioned = mentionUrlsInOrder(next.prompt).includes(LINWEI.url)
        const finalMode = autoReferencedMode(next)
        const bound = Object.entries(next.referenceBindings ?? {}).some(([slot, bindings]) => imageSlotKinds.has(slot) && bindings.some((binding) => binding.url === LINWEI.url))
        expect(mentioned, '@ 与绑定必须一起出现或一起不出现').toBe(bound)
        if (bound) expect(finalMode?.slots.some((slot) => slot.kind === 'image_ref'), '绑上了却落在收不了参考图的模式里（发不出去）').toBe(true)
      })
    }
  }
})

/** 画布 2026-12-26 改成写到名字按 Tab 连、只认「· 定妆」前面那一截、同名只连一张；分镜表这一刀不跟着变，老方案打开不许多出参考。 */
describe('分镜表还按老规矩：整个卡名对得上才补', () => {
  const ready = (anchorId: string, name: string) => ({ anchorId, name, url: `nomi-local://asset/${anchorId}.png` })
  const chip = (anchorId: string) => encodeMention(`nomi-local://asset/${anchorId}.png`)

  it.each([['林夏 · 定妆', '林夏推开门'], ['深夜便利店', '便利店的灯亮着'], ['林夏', '看图1 的人']])('卡叫「%s」、字里写「%s」：不动', (name, prompt) => {
    const before = shot({ prompt })
    expect(applySingleShotPlan(before, [ready('a', name)])).toBe(before)
  })

  it('整个卡名写在字里就补；两张卡同名，两张都补（老方案里存着的就是这样）', () => {
    expect(applySingleShotPlan(shot({ prompt: '林夏 · 定妆推开门' }), [ready('a', '林夏 · 定妆')]).prompt).toBe(`林夏 · 定妆${chip('a')}推开门`)
    const both = applySingleShotPlan(shot({ prompt: '陈默回头' }), [ready('a', '陈默'), ready('b', '陈默')])
    expect(both.prompt).toBe(`陈默${chip('b')}${chip('a')}回头`)
    expect(both.referenceBindings?.image_ref).toHaveLength(2)
  })
})
