// 设计卡「11-12 改向」第 3 步：方式菜单每行的小字 = 档案算出来的纯函数。130+ 个档案 × 每种方式 × 0–4 张图（另加视频 / 音频），
// 中英两轨真翻译：不出空串、不漏 key、能点的就是选了会生效的、置灰的报的数和档案槽上限一致。
// 反例：把置灰判断改成恒不置灰 → 「能点 ⇔ 选了会生效」红；把小字里的数改成档案 max 以外的值 → 「报数和槽上限一致」红。
import { describe, expect, it } from 'vitest'
import i18n from '../../../../i18n'
import { type ArchetypeMode } from '../../../../../electron/shared/modelArchetypes'
import { specializeArchetypeForVendor } from '../../../../../electron/shared/modelArchetypes/entry'
import { MODEL_ARCHETYPES } from '../../../../../electron/shared/modelArchetypes/builtInCatalog'
import { modeForInputs, modeTakenCount, type ModeInput } from '../../../../../electron/shared/modelArchetypes/modeForInputs'
import { buildModeMenu, modeDisplayKind, modeRowName, renderModeMenuText, type ModeMenuText } from './modeMenuModel'

const REFERENCE: ModeInput['slots'] = ['image_ref', 'video_ref', 'source_video', 'first_frame', 'last_frame', 'audio_ref']
const images = (count: number): ModeInput[] => Array.from({ length: count }, () => ({ slots: REFERENCE, asset: 'image' as const }))
const INPUTS: Record<string, ModeInput[]> = {
  none: [], one: images(1), two: images(2), three: images(3), four: images(4),
  video: [{ slots: REFERENCE, asset: 'video' }], imageAndAudio: [...images(1), { slots: REFERENCE, asset: 'audio' }],
}
const video = MODEL_ARCHETYPES.filter((archetype) => archetype.kind === 'video')
const LOCALES = ['zh-CN', 'en'] as const
const tOf = (locale: string) => i18n.getFixedT(locale) as unknown as (key: string, values?: Record<string, unknown>) => string

// 方式名与固定小字按词典键取（check:test-copy-literals）；带数的小字仍写原话，核的是插值结果。
const M = 'generationCommon.modeMenu'
const wordsOf = (locale: string) => {
  const t = tOf(locale)
  return {
    T2V: t(`${M}.name.text`), I2V: t(`${M}.name.image`), FL: t(`${M}.name.firstLast`), REF: t(`${M}.name.reference`),
    textOnly: t(`${M}.textOnly`), oneStart: t(`${M}.oneStart`), startOptionalEnd: t(`${M}.startOptionalEnd`),
  }
}
const ZH = wordsOf('zh-CN')
const EN = wordsOf('en')

function keysOf(text: ModeMenuText): string[] {
  return [text.key, ...(text.list?.items.flatMap(keysOf) ?? []), ...(text.name && typeof text.name !== 'string' ? keysOf(text.name) : [])]
}

const cases = video.flatMap((archetype) => Object.entries(INPUTS).map(([inputName, inputs]) => {
  const resolved = modeForInputs(archetype, inputs, null)
  const menu = buildModeMenu({ nodeKind: 'video', archetype, visible: archetype.modes.map((mode) => ({ id: mode.id, vendorTerm: mode.vendorTerm })), inputs, resolvedModeId: resolved.mode.id })
  return { archetype, inputName, inputs, resolved, menu }
}))

describe('方式菜单穷举（视频档案 × 每种方式 × 0–4 张图）', () => {
  it('覆盖了全部视频档案，只有一种方式的不出菜单', () => {
    expect(video.length).toBeGreaterThan(40)
    for (const { archetype, menu } of cases) expect(Boolean(menu), archetype.id).toBe(archetype.modes.length > 1)
  })

  it('能点 ⇔ 选了它 owner 真按它发（放得下全部输入）；带勾的就是这次真发的', () => {
    const wrong: string[] = []
    for (const { archetype, inputName, inputs, resolved, menu } of cases) {
      if (!menu) continue
      if (menu.activeId !== resolved.mode.id) wrong.push(`${archetype.id}/${inputName}: active`)
      for (const row of menu.rows) {
        const takesEffect = modeForInputs(archetype, inputs, { modeId: row.id, chosenBy: 'human' }).mode.id === row.id
        if (row.disabled === takesEffect) wrong.push(`${archetype.id}/${inputName}/${row.id}`)
      }
      if (menu.rows.find((row) => row.id === resolved.mode.id)?.disabled && resolved.taken === inputs.length) wrong.push(`${archetype.id}/${inputName}: resolved row greyed`)
    }
    expect(wrong).toEqual([])
  })

  it('中英两轨：名字和小字都不空、key 都在词典里', () => {
    const wrong: string[] = []
    for (const locale of LOCALES) {
      const t = tOf(locale)
      for (const { archetype, inputName, menu } of cases) {
        for (const row of menu?.rows ?? []) {
          const name = modeRowName(t, row)
          const description = renderModeMenuText(t, row.description)
          if (!name.trim() || !description.trim()) wrong.push(`${locale}/${archetype.id}/${inputName}/${row.id}: empty`)
          for (const key of keysOf(row.description)) if (!i18n.exists(key, { lng: locale, count: 2 }) && !i18n.exists(`${key}_other`, { lng: locale })) wrong.push(`${locale}: ${key}`)
          if (/\{\{|undefined|NaN|Infinity/.test(description)) wrong.push(`${locale}/${archetype.id}/${inputName}/${row.id}: ${description}`)
        }
      }
    }
    expect([...new Set(wrong)]).toEqual([])
  })

  it('置灰行报的数和档案对得上：已放几件 = 输入数，最多几张 = 这个方式按槽上限收得下的数', () => {
    const wrong: string[] = []
    for (const { archetype, inputName, inputs, menu } of cases) {
      for (const row of menu?.rows ?? []) {
        if (!row.disabled || !inputs.length) continue
        const mode = archetype.modes.find((candidate) => candidate.id === row.id) as ArchetypeMode
        const values = row.description.values ?? {}
        if (/takes(One|UpTo|None)|textTakesNone/.test(row.description.key) && values.count !== inputs.length) wrong.push(`${archetype.id}/${inputName}/${row.id}: count`)
        if (/takesUpTo/.test(row.description.key) && values.taken !== modeTakenCount(mode, inputs)) wrong.push(`${archetype.id}/${inputName}/${row.id}: taken`)
        if (/takesOne/.test(row.description.key) && modeTakenCount(mode, inputs) !== 1) wrong.push(`${archetype.id}/${inputName}/${row.id}: one`)
      }
    }
    expect(wrong).toEqual([])
  })

  it('能点的全能参考行报的上限 = 档案槽上限（Seedance 2.5：最多 30 张图、10 段视频、10 段音频）', () => {
    const seedance = cases.find((item) => item.archetype.id === 'seedance-2.5' && item.inputName === 'one')!
    const row = seedance.menu!.rows.find((candidate) => candidate.id === 'omni')!
    expect(renderModeMenuText(tOf('zh-CN'), row.description)).toBe('最多 30 张图、10 段视频、10 段音频')
    expect(renderModeMenuText(tOf('en'), row.description)).toBe('Up to 30 images, 10 videos, 10 audio clips')
    for (const { archetype, menu } of cases) {
      for (const row of menu?.rows ?? []) {
        if (row.disabled || row.description.key !== 'generationCommon.modeMenu.upTo') continue
        const mode = archetype.modes.find((candidate) => candidate.id === row.id)!
        const imageMax = mode.slots.filter((item) => item.kind === 'image_ref' || item.kind === 'first_frame' || item.kind === 'last_frame').reduce((sum, item) => sum + (item.max ?? 1), 0)
        const item = row.description.list!.items.find((candidate) => candidate.key.endsWith('limitImages'))
        if (item) expect(item.values!.count, `${archetype.id}/${row.id}`).toBe(Math.min(imageMax, mode.maxTotalReferences ?? Infinity))
      }
    }
  })

  it('样张 A / B / D 的原话（Seedance 2.5）', () => {
    const zh = tOf('zh-CN')
    const line = (inputName: string) => Object.fromEntries(cases.find((item) => item.archetype.id === 'seedance-2.5' && item.inputName === inputName)!.menu!.rows.map((row) => [modeRowName(zh, row), [renderModeMenuText(zh, row.description), row.disabled]]))
    expect(line('none')).toEqual({ [ZH.T2V]: [ZH.textOnly, false], [ZH.I2V]: ['先放 1 张图', true], [ZH.FL]: ['先放 2 张图', true], [ZH.REF]: ['先放图、视频或音频', true] })
    expect(line('one')).toMatchObject({ [ZH.T2V]: ['已放 1 张图，文生视频不带图', true], [ZH.I2V]: [ZH.oneStart, false], [ZH.REF]: ['最多 30 张图、10 段视频、10 段音频', false] })
    expect(line('three')).toEqual({
      [ZH.T2V]: ['已放 3 张图，文生视频不带图', true], [ZH.I2V]: ['已放 3 张，图生视频只用 1 张', true],
      [ZH.FL]: ['已放 3 张，首尾帧最多 2 张', true], [ZH.REF]: ['最多 30 张图、10 段视频、10 段音频', false],
    })
    // 连进一段参考视频：图生视频只能取它的尾帧当接力首帧——不算收下，灰掉报「用不上」；按全能参考发（2026-11-12）。
    expect(line('video')).toMatchObject({ [ZH.I2V]: ['已放 1 件素材，这种方式一件也用不上', true], [ZH.REF]: ['最多 30 张图、10 段视频、10 段音频', false] })
  })

  // 2026-11-12 真 App 复现（tests/ux/mode-bar-replay.walk.mjs）：APIMart Seedance 2.0 的菜单里两行都叫「图生视频」、两行没图标。
  // 反例：撞名消解退回「撞了就都用档案真名、类改成 other」→ 下面三条红。
  const everyMenu = () => MODEL_ARCHETYPES.filter((archetype) => archetype.kind === 'video').flatMap((raw) => [undefined, 'apimart', 'kie', 'official'].map((vendor) => {
    const archetype = vendor ? specializeArchetypeForVendor(raw, vendor) : raw
    const menu = buildModeMenu({ nodeKind: 'video', archetype, visible: archetype.modes.map((mode) => ({ id: mode.id, vendorTerm: mode.vendorTerm })), inputs: [], resolvedModeId: archetype.modes[0]!.id })
    return { label: `${archetype.id}${vendor ? `@${vendor}` : ''}`, archetype, menu }
  }))

  it('同一个菜单里没有两行同名（全部视频档案 × 每个渠道特化 × 中英两轨）', () => {
    const wrong: string[] = []
    for (const locale of LOCALES) {
      const t = tOf(locale)
      for (const { label, menu } of everyMenu()) {
        const names = (menu?.rows ?? []).map((row) => modeRowName(t, row))
        if (new Set(names).size !== names.length) wrong.push(`${locale}/${label}: ${names.join(' / ')}`)
      }
    }
    expect([...new Set(wrong)]).toEqual([])
  })

  it('按槽形状认得出的方式每行都有图标（撞名消解不把类丢成 other）', () => {
    const wrong: string[] = []
    for (const { label, archetype, menu } of everyMenu()) {
      for (const row of menu?.rows ?? []) {
        const mode = archetype.modes.find((candidate) => candidate.id === row.id)!
        if (row.kind === 'other' && modeDisplayKind(archetype, mode) !== 'other') wrong.push(`${label}/${row.id}`)
      }
    }
    expect(wrong).toEqual([])
  })

  it('APIMart Seedance 2.0 的四行：文生视频 / 图生视频 / 全能参考 / 首尾帧，小字按槽说', () => {
    const item = cases.find((candidate) => candidate.archetype.id === 'seedance-2-apimart' && candidate.inputName === 'one')!
    const zh = tOf('zh-CN')
    expect(item.menu!.rows.map((row) => [modeRowName(zh, row), row.kind, renderModeMenuText(zh, row.description)])).toEqual([
      [ZH.T2V, 'text', '已放 1 张图，文生视频不带图'],
      [ZH.I2V, 'image', '最多 9 张图'],
      [ZH.REF, 'reference', '最多 9 张图、3 段视频、3 段音频'],
      [ZH.FL, 'firstLast', ZH.startOptionalEnd],
    ])
    expect(item.menu!.rows.map((row) => modeRowName(tOf('en'), row))).toEqual([EN.T2V, EN.I2V, EN.REF, EN.FL])
  })

  it.each(['flux-3-video', 'flux-3-video-sample'])('%s 单段续拍保留动作名和同菜单的图生视频', (id) => {
    const { archetype, menu } = cases.find((item) => item.archetype.id === id && item.inputName === 'video')!
    const extension = archetype.modes.find((mode) => mode.id === 'v2v')!
    expect(menu!.rows.map((row) => [row.id, modeRowName(tOf('zh-CN'), row), row.kind])).toEqual([
      ['t2v', ZH.T2V, 'text'],
      ['i2v', ZH.I2V, 'image'],
      ['v2v', extension.vendorTerm, 'reference'],
    ])
    expect(menu!.rows.find((row) => row.id === 'v2v')!.disabled).toBe(false)
  })

  it('lets the creator choose a Muse source task without attaching a video first', () => {
    const item = cases.find(row => row.archetype.id === 'muse-video-ext' && row.inputName === 'none')!
    expect(item.resolved.mode.id).toBe('t2v')
    for (const id of ['v2v', 'edit', 'extend']) {
      expect(item.menu?.rows.find(row => row.id === id)?.disabled).toBe(false)
    }
  })

  it('可灵 4.0 保留文生和图生，放一段视频可选参考、编辑与续写', () => {
    const kling = cases.find((item) => item.archetype.id === 'kling-v4' && item.inputName === 'none')!
    expect(kling.menu!.rows.map((row) => row.id)).toEqual(['t2v', 'i2v', 'reference', 'edit', 'extend'])
    expect(kling.menu!.rows.slice(0, 2).map((row) => modeRowName(tOf('zh-CN'), row))).toEqual([ZH.T2V, ZH.I2V])
    const withVideo = cases.find((item) => item.archetype.id === 'kling-v4' && item.inputName === 'video')!
    expect(withVideo.menu!.rows.filter((row) => !row.disabled).map((row) => row.id)).toEqual(['reference', 'edit', 'extend'])
    const two = cases.find((item) => item.archetype.id === 'kling-v4' && item.inputName === 'two')!
    expect(modeForInputs(two.archetype, two.inputs, { modeId: 'i2v', chosenBy: 'unknown' }))
      .toMatchObject({ mode: { id: 'i2v' }, status: 'ok', taken: 2 })
  })
})

// 2026-11-14 模型档案第一批验收 C2：可灵「视频编辑」没放视频时写成「还要再放 1 张图」——缺什么就说什么。
// 判据从档案槽 derive：必填槽（min > 0）按主素材（首帧格算图、源视频 / 参考视频算视频、参考音频算音频）数，
// 缺的只有一种素材 → 说那种；缺好几种 → 说「件素材」。
describe('「还要再放」说的是真缺的那种素材', () => {
  const primary = (kind: string): 'image' | 'video' | 'audio' => kind === 'video_ref' || kind === 'source_video' ? 'video' : kind === 'audio_ref' ? 'audio' : 'image'
  const NOUN = { image: 'Images', video: 'Videos', audio: 'Audios' } as const
  it('全部视频档案 × 方式 × 输入：needsMore 的名词和缺的素材一致', () => {
    const wrong: string[] = []
    let seen = 0
    for (const { archetype, inputName, inputs, menu } of cases) {
      if (!menu) continue
      for (const row of menu.rows) {
        if (!row.description.key.startsWith(`${M}.needsMore`)) continue
        seen += 1
        const mode = archetype.modes.find((candidate) => candidate.id === row.id)!
        const short = (['image', 'video', 'audio'] as const).filter((asset) => {
          const need = mode.slots.filter((slot) => primary(slot.kind) === asset).reduce((sum, slot) => sum + slot.min, 0)
          return need > inputs.filter((input) => input.asset === asset).length
        })
        const expected = short.length === 1 ? `${M}.needsMore${NOUN[short[0]!]}` : `${M}.needsMoreItems`
        if (row.description.key !== expected) wrong.push(`${archetype.id}/${inputName}/${row.id}: ${row.description.key} ≠ ${expected}`)
      }
    }
    expect(seen).toBeGreaterThan(0)
    expect(wrong).toEqual([])
  })

  // 同一类的另一处：还没放东西时那句「先放…」。Seedance 2.5「视频编辑」必须有源视频，以前写成「先放图、视频或音频」。
  it('还没放东西时「先放…」：有必填素材就只列必填的那几种', () => {
    const wrong: string[] = []
    let seen = 0
    for (const { archetype, inputName, menu } of cases) {
      if (!menu || inputName !== 'none') continue
      for (const row of menu.rows) {
        if (row.description.key !== `${M}.needKinds`) continue
        seen += 1
        const mode = archetype.modes.find((candidate) => candidate.id === row.id)!
        const required = (['image', 'video', 'audio'] as const).filter((asset) => mode.slots.some((slot) => slot.min > 0 && primary(slot.kind) === asset))
        if (required.length === 0) continue
        const listed = (row.description.list?.items ?? []).map((item) => item.key.replace(`${M}.kind`, ''))
        const expected = required.map((asset) => NOUN[asset])
        if (JSON.stringify(listed) !== JSON.stringify(expected)) wrong.push(`${archetype.id}/${row.id}: ${listed.join('+')} ≠ ${expected.join('+')}`)
      }
    }
    expect(seen).toBeGreaterThan(0)
    expect(wrong).toEqual([])
  })
})
