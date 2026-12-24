import { describe, it, expect } from 'vitest'
import i18n from '../../../../i18n'
import { rescopeArchetypeVariant, specializeArchetypeForVendor, type ModelArchetype } from '../../../../../electron/shared/modelArchetypes'
import { getArchetypeById } from '../../../../../electron/shared/modelArchetypes/builtInCatalog'
import { archetypeModeById, archetypeModeModelEnum, type ResolvedReferenceValues } from './archetypeMeta'
import { ARCHETYPE_WIRE_MODEL, resolveWireModel } from '../../../../../electron/shared/modelArchetypes/wireModelIdentity'
import { archetypeModeChoices } from './channelModeReach'
import { effectiveModeParams } from '../../../../../electron/shared/modelArchetypes/modeParams'
import {
  type ArchetypeArraySlot,
  appendArchetypeArrayValue,
  applyHumanModeChoice,
  applyArchetypeVariantSwitch,
  archetypeModeArraySlots,
  archetypeModeSlots,
  archetypeVariantChoices,
  buildArchetypeInputParams,
  currentArchetypeVariant,
  fixDropdownsBeforeSend,
  ensureArchetypeNodeMeta,
  hasAnyArchetypeReference,
  mergeOrderedReferenceImageUrls,
  modeHasCharacterSlot,
  normalizeArchetypeVariantMeta,
  orderedSentImageReferenceUrls,
  orderedSentMediaReferenceUrls,
} from './archetypeMeta'
import { modeWrittenInMeta } from './modeTestHelpers'

/**
 * 这一镜发到线上的 model 串：渲染层只存选择，值由主进程 owner（wireModelIdentity）在声明了收档案线上名的
 * 内置 op 上解出。这里用一条带声明的 op 问同一个函数。
 */
function wireModelOf(meta: Record<string, unknown>, archetype: ModelArchetype): string {
  return resolveWireModel({
    operation: { wireModel: ARCHETYPE_WIRE_MODEL },
    connection: { vendorKey: '', modelKey: String(meta.modelKey ?? archetype.identifierPatterns[0] ?? ''), modelMeta: { archetypeId: archetype.id } },
    extras: meta,
  })
}


// C2b：模式分段切换 + 命名空间 meta + flat 帧键投影（M2 互斥）的核心逻辑钉死。
// 关键不变量：当前 flat 帧键**只反映当前模式**（切到首帧 → lastFrameUrl 必清空），切回还原。

const SEEDANCE = getArchetypeById('seedance-2')!

describe('archetype 档案 — Seedance 模式', () => {
  it('档案有 文生视频 / 首帧 / 首尾帧 / 全能参考 四模式（2026-06-30 补文生视频），分段标签用 vendor 真名（决策 #2）', () => {
    expect(SEEDANCE.modes.map((m) => m.id)).toEqual(['t2v', 'first', 'firstlast', 'omni'])
    // omni 显示「全能参考」而非「角色参考」——不把多模态能力说窄。
    expect(archetypeModeChoices(SEEDANCE)).toEqual([
      { id: 't2v', vendorTerm: '文生视频', hint: '纯文字描述生成视频，无需参考图' },
      { id: 'first', vendorTerm: '首帧', hint: '单张首帧图驱动生成' },
      { id: 'firstlast', vendorTerm: '首尾帧', hint: '首帧 + 尾帧，过渡更可控' },
      { id: 'omni', vendorTerm: (i18n.getFixedT('zh-CN') as unknown as (key: string) => string)('generationCommon.modeMenu.name.reference'), hint: '多模态参考；最多 9 角色 / 3 视频 / 3 音频' },
    ])
  })

  it('首尾帧模式声明 first_frame + last_frame 两槽', () => {
    const firstlast = SEEDANCE.modes.find((m) => m.id === 'firstlast')!
    expect(firstlast.slots).toEqual([
      { kind: 'first_frame', label: '首帧', min: 1, max: 1 },
      { kind: 'last_frame', label: '尾帧', min: 1, max: 1 },
    ])
  })

})

describe('archetypeModeSlots — 槽位映射到现有 flat 传输键', () => {
  it('首帧 → 仅 firstFrameUrl 槽', () => {
    const first = SEEDANCE.modes.find((m) => m.id === 'first')!
    expect(archetypeModeSlots(first)).toEqual([{ key: 'firstFrameUrl', label: '首帧', group: 'first_frame' }])
  })
  it('首尾帧 → firstFrameUrl + lastFrameUrl 两槽', () => {
    const firstlast = SEEDANCE.modes.find((m) => m.id === 'firstlast')!
    expect(archetypeModeSlots(firstlast)).toEqual([
      { key: 'firstFrameUrl', label: '首帧', group: 'first_frame' },
      { key: 'lastFrameUrl', label: '尾帧', group: 'last_frame' },
    ])
  })
})

describe('存着的方式只当偏好读 — 认不出 / 别的档案的不算', () => {
  it('无命名空间 meta → 落到默认模式', () => {
    expect(modeWrittenInMeta({}, SEEDANCE).id).toBe('t2v')
  })
  it('命名空间 meta 指定 firstlast → 命中', () => {
    const meta = { archetype: { id: 'seedance-2', modeId: 'firstlast' } }
    expect(modeWrittenInMeta(meta, SEEDANCE).id).toBe('firstlast')
  })
  it('modeId 失效 / 属于别的档案 → 回落默认模式', () => {
    expect(modeWrittenInMeta({ archetype: { id: 'other', modeId: 'firstlast' } }, SEEDANCE).id).toBe('t2v')
    expect(modeWrittenInMeta({ archetype: { id: 'seedance-2', modeId: 'ghost' } }, SEEDANCE).id).toBe('t2v')
  })
})

describe('ensureArchetypeNodeMeta — 初次落地', () => {
  it('无命名空间 → 写入默认模式的 archetype 命名空间', () => {
    const patch = ensureArchetypeNodeMeta({}, SEEDANCE)
    expect(patch).not.toBeNull()
    expect((patch!.archetype as { id: string; modeId: string }).id).toBe('seedance-2')
    expect((patch!.archetype as { modeId: string }).modeId).toBe('t2v')
  })
  it('已是该档案（含 variantId）→ 幂等返回 null（不循环）', () => {
    expect(ensureArchetypeNodeMeta({ archetype: { id: 'seedance-2', modeId: 'firstlast', variantId: 'standard' } }, SEEDANCE)).toBeNull()
  })
  it('preserves unrecorded saved parameters on hydration but reconciles them on selection or a profile change', () => {
    const archetype = getArchetypeById('agnes-video-2.5')!
    const raw = { modelKey: 'agnes-video-2.5', modelVendor: 'agnes', size: '960P' }
    const hydrated = ensureArchetypeNodeMeta(raw, archetype)!
    expect(hydrated).toMatchObject({ ...raw, archetype: { id: archetype.id, modeId: 'text' } })
    expect(ensureArchetypeNodeMeta(hydrated, archetype)).toBeNull()
    expect(ensureArchetypeNodeMeta(raw, archetype, 'selection')).toMatchObject({ size: '720P' })
    expect(ensureArchetypeNodeMeta({ ...raw, archetype: { id: 'agnes-video', modeId: 'text' } }, archetype)).toMatchObject({ size: '720P' })
  })
})

describe('applyHumanModeChoice — 只写偏好，参考值全局保留', () => {
  it('切模式不搬不清参考值（切回照片还在 = 真实用户 F4）', () => {
    let meta: Record<string, unknown> = ensureArchetypeNodeMeta({}, SEEDANCE)!
    meta = applyHumanModeChoice(meta, SEEDANCE, 'firstlast')
    meta = { ...meta, firstFrameUrl: 'F.png', lastFrameUrl: 'L.png', lastFrameRef: 'n2' } // 旧工程：按槽存的首 / 尾帧
    meta = applyHumanModeChoice(meta, SEEDANCE, 'first') // 离开
    // 切换前先按「首尾帧」落成那一份参考列表（#1269）：两张在那个方式下都看得见，所以都不是「先放一边」。
    expect(meta.referenceImageUrls).toEqual(['F.png', 'L.png'])
    expect(meta.referenceParkedUrls).toBeUndefined()
    expect(meta.firstFrameUrl).toBeUndefined()
    expect((meta.archetype as { modeId: string; modeChosenBy: string })).toMatchObject({ modeId: 'first', modeChosenBy: 'human' })
    expect(buildArchetypeInputParams(meta, modeWrittenInMeta(meta, SEEDANCE))).toMatchObject({ first_frame_url: 'F.png' })
    meta = applyHumanModeChoice(meta, SEEDANCE, 'firstlast') // 回来
    expect(buildArchetypeInputParams(meta, modeWrittenInMeta(meta, SEEDANCE))).toMatchObject({ first_frame_url: 'F.png', last_frame_url: 'L.png' })
  })

  // 2026-08-26 走查实测到的真 bug：模式收窄了 select 的**选项**，却没收窄**已存的值**。
  // 火山 Seedance 2.5 的首帧/首尾帧模式官方硬约束 ratio 只能 adaptive。方式按输入现算，渲染层发送前先问方式参数 owner 定键，
  // 再由 fixDropdownsBeforeSend 修下拉（不写回）：放一张首帧 → 发 adaptive；删了图回文生 → 还是 16:9。主进程不调它。
  it('渲染层发送前按现算出的方式修越界的下拉值（不写回）', () => {
    const V25 = getArchetypeById('volcengine-seedance-2-5')!
    const modeOf = (modeId: string) => V25.modes.find((m) => m.id === modeId)!
    const ratioOptionsOf = (modeId: string) => modeOf(modeId).params.find((p) => p.key === 'ratio')!.options.map((o) => o.value)
    // 前提坐实：t2v 宽、first 只剩 adaptive。前提不成立的话这条测试就测了个寂寞。
    expect(ratioOptionsOf('t2v').length).toBeGreaterThan(1)
    expect(ratioOptionsOf('first')).toEqual(['adaptive'])

    const meta = { ...ensureArchetypeNodeMeta({}, V25)!, ratio: '16:9', resolution: '1080p' } // 用户在文生视频里选了 16:9
    const send = (modeId: string) => fixDropdownsBeforeSend({ archetype: V25, modeId }, effectiveModeParams({ archetype: V25, modeId, stored: meta }).params)
    // 关键断言：16:9 不许按首帧方式发出去；存盘不改（回到文生还是 16:9）。
    expect(send('first').ratio).toBe('adaptive')
    expect(meta.ratio).toBe('16:9')
    expect(send('t2v').ratio).toBe('16:9')
    // 反向：模式没收窄的参数不受影响（别夹过头把用户的正常选择也清了）。
    expect(send('first').resolution).toBe('1080p')
  })

  // 2026-11-15 老节点：Seedream 4.5（APIMart）文生图的比例以前列着 auto，老节点可能存着它。现在文生不列 auto，
  // 发送前修成这个方式的默认 1:1（不写回）；切到改图（有 auto）照发 auto。
  it('Seedream 4.5 APIMart：老文生节点存着 size=auto → 发送前修成 1:1；改图照发 auto', () => {
    const seedream = specializeArchetypeForVendor(getArchetypeById('seedream')!, 'apimart')
    const meta = { size: 'auto', resolution: '4K' }
    const send = (modeId: string) => fixDropdownsBeforeSend({ archetype: seedream, modeId }, effectiveModeParams({ archetype: seedream, modeId, stored: meta }).params)
    expect(send('t2i').size).toBe('1:1')
    expect(send('t2i').resolution).toBe('4K')
    expect(send('edit').size).toBe('auto')
    expect(meta.size).toBe('auto')
  })
})

describe('buildArchetypeInputParams — M2 互斥发生在档案驱动的 input 构建（snake 键）', () => {
  it('首帧模式：即便 meta 残留 lastFrameUrl，也只出 first_frame_url（不进 body，避免 422）', () => {
    const meta = { archetype: { id: 'seedance-2', modeId: 'first' }, firstFrameUrl: 'F.png', lastFrameUrl: 'L.png' }
    expect(buildArchetypeInputParams(meta, modeWrittenInMeta(meta, SEEDANCE))).toEqual({ first_frame_url: 'F.png' })
  })
  it('首尾帧模式：first + last 两帧都出', () => {
    const meta = { archetype: { id: 'seedance-2', modeId: 'firstlast' }, firstFrameUrl: 'F.png', lastFrameUrl: 'L.png' }
    expect(buildArchetypeInputParams(meta, modeWrittenInMeta(meta, SEEDANCE))).toEqual({ first_frame_url: 'F.png', last_frame_url: 'L.png' })
  })
  it('references（画布连线）优先于 meta 全局值', () => {
    const meta = { archetype: { id: 'seedance-2', modeId: 'first' }, firstFrameUrl: 'stale.png' }
    expect(buildArchetypeInputParams(meta, modeWrittenInMeta(meta, SEEDANCE), { firstFrameUrl: 'edge.png' })).toEqual({ first_frame_url: 'edge.png' })
  })
  it('空值不出键；Seedance 有变体 → 带 model=默认变体 modelKey（body 用 {{request.params.model}}）', () => {
    const meta = { archetype: { id: 'seedance-2', modeId: 'firstlast' }, firstFrameUrl: '  ' }
    expect(buildArchetypeInputParams(meta, modeWrittenInMeta(meta, SEEDANCE))).toEqual({})
  })
  // 2026-08-20：source_video 单值槽此前只认 meta.sourceVideoUrl，连线来的源视频取不到值 →
  // video_url 键根本不发（HappyHorse 视频编辑「拖一段视频进去」等于白拖）。
  it('source_video 槽：连线来的源视频也要上线（不只认手动上传）', () => {
    const happyhorse = getArchetypeById('happyhorse')!
    const editMode = happyhorse.modes.find((m) => m.id === 'edit')!
    expect(editMode.slots.some((s) => s.kind === 'source_video')).toBe(true)
    const meta = { archetype: { id: happyhorse.id, modeId: 'edit' } }
    const out = buildArchetypeInputParams(meta, modeWrittenInMeta(meta, happyhorse), { referenceVideos: ['https://cdn/src.mp4'] })
    expect(out.video_url).toBe('https://cdn/src.mp4')
  })
  // 「不冒充首帧」不变量：首帧槽连的是视频（尾帧接力）时，抽帧前**不能**把视频 URL 当首帧发出去。
  it('relayFromVideoUrl 永不上线当首帧（抽帧由 relayFrameResolver 在提交前填 firstFrameUrl）', () => {
    const meta = { archetype: { id: 'seedance-2', modeId: 'first' } }
    const refs: ResolvedReferenceValues = { relayFromVideoUrl: 'https://cdn/prev.mp4' }
    const out = buildArchetypeInputParams(meta, modeWrittenInMeta(meta, SEEDANCE), refs)
    expect(out.first_frame_url).toBeUndefined()
  })
})

// ───────────────────────── C3：全能参考数组槽 ─────────────────────────
const OMNI = SEEDANCE.modes.find((m) => m.id === 'omni')!

describe('C3 全能参考 — 数组槽声明', () => {
  it('omni 声明 image/video/audio 三类数组槽，character 槽按序编号', () => {
    expect(OMNI.slots).toEqual([
      { kind: 'image_ref', label: '角色参考', min: 0, max: 9, characterIndexed: true },
      { kind: 'video_ref', label: '参考视频', min: 0, max: 3 },
      // requiresAnyOf：Seedance 2.0 的参考音频不能单独用（三家官方文档一致，2026-08-20 核实；
      // 2.5 已解除）。判定见 referenceDependency.ts，契约见 seedance20Contract.test.ts。
      { kind: 'audio_ref', label: '参考音频', min: 0, max: 3, requiresAnyOf: ['image_ref', 'video_ref'] },
    ])
    const arr = archetypeModeArraySlots(OMNI)
    expect(arr.map((s) => [s.metaKey, s.max, s.accept, s.numbered])).toEqual([
      ['referenceImageUrls', 9, 'image', true],
      ['referenceVideoUrls', 3, 'video', false],
      ['referenceAudioUrls', 3, 'audio', false],
    ])
    expect(arr[0].caption).toMatch(/编号/)
  })
  it('omni 无单图 frame 槽；首/尾帧模式无数组槽（互斥）', () => {
    expect(archetypeModeSlots(OMNI)).toEqual([])
    expect(archetypeModeArraySlots(SEEDANCE.modes.find((m) => m.id === 'first')!)).toEqual([])
  })
  it('modeHasCharacterSlot 只在 omni 为真', () => {
    expect(modeHasCharacterSlot(OMNI)).toBe(true)
    expect(modeHasCharacterSlot(SEEDANCE.modes.find((m) => m.id === 'first')!)).toBe(false)
  })
  it('hasAnyArchetypeReference：omni 放了参考数组 → true（修复 omni 误判"需要首帧"锁死生成）', () => {
    const empty = { archetype: { id: 'seedance-2', modeId: 'omni' } }
    expect(hasAnyArchetypeReference(empty, modeWrittenInMeta(empty, SEEDANCE))).toBe(false)
    const withImg = { ...empty, referenceImageUrls: ['c1.png'] }
    expect(hasAnyArchetypeReference(withImg, modeWrittenInMeta(withImg, SEEDANCE))).toBe(true)
    // nomi-local:// 也算「有参考」（传输前 R1 本地化），不做 http 过滤
    const withLocal = { ...empty, referenceVideoUrls: ['nomi-local://asset/p/v.mp4'] }
    expect(hasAnyArchetypeReference(withLocal, modeWrittenInMeta(withLocal, SEEDANCE))).toBe(true)
    // 首帧模式：参考列表里的第一张落首帧槽 → 算「有参考」（列表不分槽存，切到首帧方式就是用第一张当首帧）
    const firstMode = { archetype: { id: 'seedance-2', modeId: 'first' }, referenceImageUrls: ['c1.png'] }
    expect(hasAnyArchetypeReference(firstMode, modeWrittenInMeta(firstMode, SEEDANCE))).toBe(true)
    // 文生方式没有收图的槽 → 列表里有图也不算
    const textMode = { archetype: { id: 'seedance-2', modeId: 't2v' }, referenceImageUrls: ['c1.png'] }
    expect(hasAnyArchetypeReference(textMode, modeWrittenInMeta(textMode, SEEDANCE))).toBe(false)
  })
  // 2026-08-20 用户反馈：参考只从画布边来（没走手动上传）时，判定必须照样看得见。
  it('hasAnyArchetypeReference：连线来的参考（meta 全空）也算——三种槽都要覆盖', () => {
    const omni = { archetype: { id: 'seedance-2', modeId: 'omni' } }
    // 只连了一段参考视频 → 可生成（此前只读 meta，这里恒 false → ↑ 按钮锁死）
    expect(hasAnyArchetypeReference(omni, modeWrittenInMeta(omni, SEEDANCE), { referenceVideos: ['nomi-local://asset/p/v.mp4'] })).toBe(true)
    expect(hasAnyArchetypeReference(omni, modeWrittenInMeta(omni, SEEDANCE), { referenceImages: ['https://cdn/a.png'] })).toBe(true)
    expect(hasAnyArchetypeReference(omni, modeWrittenInMeta(omni, SEEDANCE), { referenceAudios: ['https://cdn/a.mp3'] })).toBe(true)
    // 空 references 仍然是 false（别把「有对象」当成「有参考」）
    expect(hasAnyArchetypeReference(omni, modeWrittenInMeta(omni, SEEDANCE), { referenceVideos: [], referenceImages: [] })).toBe(false)
    // 资产类型要对上槽：首帧模式只有 first_frame 槽，喂一串参考视频不算「有首帧」
    const first = { archetype: { id: 'seedance-2', modeId: 'first' } }
    expect(hasAnyArchetypeReference(first, modeWrittenInMeta(first, SEEDANCE), { referenceVideos: ['https://cdn/v.mp4'] })).toBe(false)
    expect(hasAnyArchetypeReference(first, modeWrittenInMeta(first, SEEDANCE), { firstFrameUrl: 'https://cdn/f.png' })).toBe(true)
    // 尾帧接力：首帧槽连的是视频，抽帧要等提交时才跑 → 判定阶段也得算「已放参考」
    expect(hasAnyArchetypeReference(first, modeWrittenInMeta(first, SEEDANCE), { relayFromVideoUrl: 'https://cdn/prev.mp4' })).toBe(true)
  })
})

describe('C3 全能参考 — 数组 input 构建（M2 互斥含数组槽，snake 键）', () => {
  it('omni 模式：三个数组按 slot 的 inputKey 出（按序保留 character1..9 顺序）', () => {
    const meta = {
      archetype: { id: 'seedance-2', modeId: 'omni' },
      referenceImageUrls: ['c1.png', 'c2.png', 'c3.png'],
      referenceVideoUrls: ['v1.mp4'],
      referenceAudioUrls: [],
      firstFrameUrl: 'stale.png', // 旧数据按槽存的首帧：旧界面在参考方式下看不见它 → 先放一边，不发（#1269 条件 4）
    }
    expect(buildArchetypeInputParams(meta, modeWrittenInMeta(meta, SEEDANCE))).toEqual({
      reference_image_urls: ['c1.png', 'c2.png', 'c3.png'],
      reference_video_urls: ['v1.mp4'],
    })
  })
  it('首帧模式（旧数据）：首帧键在前，参考数组里的图「未用到」，不出', () => {
    const meta = {
      archetype: { id: 'seedance-2', modeId: 'first' },
      firstFrameUrl: 'F.png',
      referenceImageUrls: ['c1.png', 'c2.png'],
    }
    expect(buildArchetypeInputParams(meta, modeWrittenInMeta(meta, SEEDANCE))).toEqual({ first_frame_url: 'F.png' })
  })
})

describe('切片1 — 画布边参考图喂进档案 image 槽（修边投递裂开）', () => {
  // option 2（2026-06-25 用户拍板）：合并顺序统一成「连线在前、上传在后」——与面板编号①②③、@ 候选、
  // @ 投影 character{N} 同口径，杜绝「面板①与模型 character1 不是同一张」。
  it('omni：边参考图并入 reference_image_urls，连线在前+上传去重保序', () => {
    const meta = { archetype: { id: 'seedance-2', modeId: 'omni' }, referenceImageUrls: ['c1.png', 'c2.png'] }
    expect(buildArchetypeInputParams(meta, modeWrittenInMeta(meta, SEEDANCE), { referenceImages: ['c2.png', 'e1.png'] })).toEqual({
      reference_image_urls: ['c2.png', 'e1.png', 'c1.png'], // 边 c2/e1 在前，上传 c1 追加，c2 去重
    })
  })
  it('纯边参考（meta 无数组）也进槽——agent 连 character_ref 边的常见场景，此前被丢', () => {
    const meta = { archetype: { id: 'seedance-2', modeId: 'omni' } }
    expect(buildArchetypeInputParams(meta, modeWrittenInMeta(meta, SEEDANCE), { referenceImages: ['e1.png'] })).toEqual({
      reference_image_urls: ['e1.png'],
    })
  })
  it('截到 slot.max（omni image ≤9）：边 3 + meta 8 → 9（连线在前优先保留），封死 vendor 422', () => {
    const meta = { archetype: { id: 'seedance-2', modeId: 'omni' }, referenceImageUrls: ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8'] }
    const result = buildArchetypeInputParams(meta, modeWrittenInMeta(meta, SEEDANCE), { referenceImages: ['e1', 'e2', 'e3'] })
    expect(result.reference_image_urls).toEqual(['e1', 'e2', 'e3', 'm1', 'm2', 'm3', 'm4', 'm5', 'm6'])
  })
  it('图片边不污染 video/audio 槽', () => {
    const meta = { archetype: { id: 'seedance-2', modeId: 'omni' }, referenceVideoUrls: ['v1.mp4'] }
    expect(buildArchetypeInputParams(meta, modeWrittenInMeta(meta, SEEDANCE), { referenceImages: ['e1.png'] })).toEqual({
      reference_image_urls: ['e1.png'],
      reference_video_urls: ['v1.mp4'],
    })
  })
  it('M2：首帧模式无 image_ref 槽，边参考图不泄漏进 body', () => {
    const meta = { archetype: { id: 'seedance-2', modeId: 'first' }, firstFrameUrl: 'F.png' }
    expect(buildArchetypeInputParams(meta, modeWrittenInMeta(meta, SEEDANCE), { referenceImages: ['e1.png'] })).toEqual({ first_frame_url: 'F.png' })
  })
})

describe('D1 — 切变体夹取越界参数值（4k→fast 不再漏发被供应商打回）', () => {
  const APIMART = getArchetypeById('seedance-2-apimart')!
  it('标准(含4k) → 快速(仅480/720)：存量 4k 夹回默认 720p', () => {
    const meta = { archetype: { id: 'seedance-2-apimart', modeId: 't2v', variantId: 'standard' }, resolution: '4k', size: '21:9' }
    const next = applyArchetypeVariantSwitch(meta, APIMART, 'fast')
    expect(next.resolution).toBe('720p') // 4k 不在 fast 选项内 → 夹回 defaultValue
    expect((next.archetype as { variantId: string }).variantId).toBe('fast')
    expect(next.size).toBe('21:9') // size 在 fast 仍允许（同选项）→ 不动
  })
  it('标准 → Mini(仅480/720)：存量 1080p 夹回默认 720p', () => {
    expect(applyArchetypeVariantSwitch({ archetype: { id: 'seedance-2-apimart', modeId: 't2v', variantId: 'standard' }, resolution: '1080p' }, APIMART, 'mini').resolution).toBe('720p')
  })
  it('切回标准(含全集)：不夹取（4k 合法保留）', () => {
    expect(applyArchetypeVariantSwitch({ archetype: { id: 'seedance-2-apimart', modeId: 't2v', variantId: 'fast' }, resolution: '720p' }, APIMART, 'standard').resolution).toBe('720p')
  })
})

describe('option 2 单源 — 「有序参考图」连线在前、上传在后（面板/@/发送共用）', () => {
  it('mergeOrderedReferenceImageUrls：边在前、上传在后、去重、截到 maxCap', () => {
    expect(mergeOrderedReferenceImageUrls(['e1', 'e2'], ['u1', 'u2'], 9)).toEqual(['e1', 'e2', 'u1', 'u2'])
    expect(mergeOrderedReferenceImageUrls(['e1', 'u1'], ['u1', 'u2'], 9)).toEqual(['e1', 'u1', 'u2']) // u1 去重
    expect(mergeOrderedReferenceImageUrls(['e1', 'e2', 'e3'], ['u1', 'u2'], 4)).toEqual(['e1', 'e2', 'e3', 'u1']) // 截到 4，连线优先
    expect(mergeOrderedReferenceImageUrls([], ['u1'], 0)).toEqual(['u1']) // maxCap≤0 不截
    expect(mergeOrderedReferenceImageUrls([' ', 'e1', ''], ['u1'], 9)).toEqual(['e1', 'u1']) // 空白过滤
  })

  it('orderedSentImageReferenceUrls = buildArchetypeInputParams 给 image 槽的同一份列表（character{N} 编号锚点）', () => {
    const meta = { archetype: { id: 'seedance-2', modeId: 'omni' }, referenceImageUrls: ['u1.png', 'u2.png'] }
    const edges = ['e1.png', 'u2.png']
    const ordered = orderedSentImageReferenceUrls(meta, modeWrittenInMeta(meta, SEEDANCE), edges)
    expect(ordered).toEqual(['e1.png', 'u2.png', 'u1.png']) // 连线在前、u2 去重、上传 u1 追加
    // 与实际发送的 reference_image_urls 逐位一致——@ 投影 character{N} 才不会张冠李戴。
    expect(buildArchetypeInputParams(meta, modeWrittenInMeta(meta, SEEDANCE), { referenceImages: edges }).reference_image_urls).toEqual(ordered)
  })

  it('当前模式无 image 数组槽（首帧模式）→ []（@ 投影回退 no-op）', () => {
    const meta = { archetype: { id: 'seedance-2', modeId: 'first' }, firstFrameUrl: 'F.png' }
    expect(orderedSentImageReferenceUrls(meta, modeWrittenInMeta(meta, SEEDANCE), ['e1.png'])).toEqual([])
  })

  it('omni 的图/视频/音频分别按各自槽顺序编号，顺序与发送输入一致', () => {
    const meta = {
      archetype: { id: 'seedance-2', modeId: 'omni' },
      referenceImageUrls: ['u-image.png'],
      referenceVideoUrls: ['u-video.mp4'],
      referenceAudioUrls: ['u-audio.mp3'],
    }
    expect(orderedSentMediaReferenceUrls(meta, modeWrittenInMeta(meta, SEEDANCE), {
      image: ['e-image.png'],
      video: ['e-video.mp4'],
      audio: ['e-audio.mp3'],
    })).toEqual([
      { url: 'e-image.png', kind: 'image', index: 1 },
      { url: 'u-image.png', kind: 'image', index: 2 },
      { url: 'e-video.mp4', kind: 'video', index: 1 },
      { url: 'u-video.mp4', kind: 'video', index: 2 },
      { url: 'e-audio.mp3', kind: 'audio', index: 1 },
      { url: 'u-audio.mp3', kind: 'audio', index: 2 },
    ])
  })
})

describe('appendArchetypeArrayValue — 单源去重/上限（拖入/连线/手动加共用）', () => {
  const slot: ArchetypeArraySlot = { metaKey: 'referenceImageUrls', label: '角色参考', min: 0, max: 2, accept: 'image', numbered: true }
  it('空 → empty；空白串也算空', () => {
    expect(appendArchetypeArrayValue({}, slot, '').status).toBe('empty')
    expect(appendArchetypeArrayValue({}, slot, '   ').status).toBe('empty')
  })
  it('正常追加 → added + 带 next（trim 后入列）', () => {
    expect(appendArchetypeArrayValue({ referenceImageUrls: ['a.png'] }, slot, ' b.png ')).toEqual({ status: 'added', next: ['a.png', 'b.png'] })
  })
  it('已存在 → duplicate（静默，不重复）', () => {
    expect(appendArchetypeArrayValue({ referenceImageUrls: ['a.png'] }, slot, 'a.png').status).toBe('duplicate')
  })
  it('到上限 → full（调用方 toast，别静默丢）', () => {
    expect(appendArchetypeArrayValue({ referenceImageUrls: ['a.png', 'b.png'] }, slot, 'c.png').status).toBe('full')
  })
})

// ───────────────────────── C4：HappyHorse 4 模式合 1 ─────────────────────────
const HAPPY = getArchetypeById('happyhorse')!

describe('C4 HappyHorse — 档案 + per-mode enum + 模型契约 input 键', () => {
  it('4 模式各有不同 modelEnum（M3）', () => {
    expect(HAPPY.modes.map((m) => [m.id, m.modelEnum])).toEqual([
      ['t2v', 'happyhorse/text-to-video'],
      ['i2v', 'happyhorse/image-to-video'],
      ['ref', 'happyhorse/reference-to-video'],
      ['edit', 'happyhorse/video-edit'],
    ])
  })

  it('archetypeModeModelEnum 取当前模式 enum（Seedance 无 enum → null）', () => {
    expect(archetypeModeModelEnum(archetypeModeById(HAPPY, 'ref'))).toBe('happyhorse/reference-to-video')
    expect(archetypeModeModelEnum(archetypeModeById(SEEDANCE, 'first'))).toBeNull()
  })

  it('i2v：单图首帧但 input 是 image_urls[正好 1]（asArray 包成数组）+ 带 model enum', () => {
    const meta = { archetype: { id: 'happyhorse', modeId: 'i2v' }, firstFrameUrl: 'F.png' }
    expect(buildArchetypeInputParams(meta, modeWrittenInMeta(meta, HAPPY))).toEqual({ image_urls: ['F.png'] })
  })

  it('ref：角色图走 reference_image（不是 Seedance 的 reference_image_urls）', () => {
    const meta = { archetype: { id: 'happyhorse', modeId: 'ref' }, referenceImageUrls: ['c1', 'c2'] }
    expect(buildArchetypeInputParams(meta, modeWrittenInMeta(meta, HAPPY))).toEqual({ reference_image: ['c1', 'c2'] })
  })

  it('edit：source_video → video_url + 参考图 → reference_image', () => {
    const meta = { archetype: { id: 'happyhorse', modeId: 'edit' }, sourceVideoUrl: 'src.mp4', referenceImageUrls: ['r1'] }
    expect(buildArchetypeInputParams(meta, modeWrittenInMeta(meta, HAPPY))).toEqual({ video_url: 'src.mp4', reference_image: ['r1'] })
  })

  it('t2v：无参考槽，只带 model enum', () => {
    const meta = { archetype: { id: 'happyhorse', modeId: 't2v' } }
    expect(buildArchetypeInputParams(meta, modeWrittenInMeta(meta, HAPPY))).toEqual({})
  })

  it('video-edit 的「参考图」不是角色槽：不编号、无 character 说明、不触发 prompt 提示', () => {
    const edit = HAPPY.modes.find((m) => m.id === 'edit')!
    const refSlot = archetypeModeArraySlots(edit).find((s) => s.metaKey === 'referenceImageUrls')!
    expect(refSlot.numbered).toBe(false)
    expect(refSlot.caption).toBeUndefined()
    expect(modeHasCharacterSlot(edit)).toBe(false)
    // 而「角色参考」模式是角色槽
    expect(modeHasCharacterSlot(HAPPY.modes.find((m) => m.id === 'ref')!)).toBe(true)
  })

  it('i2v 模式标量参数无 aspect_ratio（U3：无比例时直接不渲染）', () => {
    const i2v = HAPPY.modes.find((m) => m.id === 'i2v')!
    expect(i2v.params.map((p) => p.key)).not.toContain('aspect_ratio')
    const t2v = HAPPY.modes.find((m) => m.id === 't2v')!
    expect(t2v.params.map((p) => p.key)).toContain('aspect_ratio')
  })
})

describe('combineSlotsInto — 角色对象数组合并（通用原语）', () => {
  // 假想第二个「role-数组」模型：键名与 Seedance 不同（frames_with_roles ≠ image_with_roles）。
  // 它只靠档案声明就能用，buildArchetypeInputParams 零改动 → 证明通用、非 Seedance 专用（P4）。
  const FAKE_ROLE_MODEL: ModelArchetype = {
    id: 'fake-roles', family: 'fake', label: 'Fake', kind: 'video',
    defaultModeId: 'fl', transportTaskKind: 'image_to_video', identifierPatterns: ['fake-roles'],
    modes: [{
      id: 'fl', intent: 'firstlast', vendorTerm: 'FL', hint: '', promptRequired: true,
      transportTaskKind: 'image_to_video',
      slots: [
        { kind: 'first_frame', label: 'F', min: 1, max: 1 },
        { kind: 'last_frame', label: 'L', min: 0, max: 1 },
      ],
      combineSlotsInto: { key: 'frames_with_roles' },
      params: [],
    }],
  }

  it('合并键名来自档案声明（不写死 image_with_roles）+ role 由 kind 派生 + 删扁平键', () => {
    const meta = { archetype: { id: 'fake-roles', modeId: 'fl' } }
    const out = buildArchetypeInputParams(meta, modeWrittenInMeta(meta, FAKE_ROLE_MODEL), { firstFrameUrl: 'F.png', lastFrameUrl: 'L.png' })
    expect(out).toEqual({
      frames_with_roles: [
        { url: 'F.png', role: 'first_frame' },
        { url: 'L.png', role: 'last_frame' },
      ],
    })
    expect(out.first_frame_url).toBeUndefined()
    expect(out.last_frame_url).toBeUndefined()
  })

  it('只有有 url 的槽进数组（尾帧空 → 数组只含首帧，绝不放 {url:undefined}）', () => {
    const meta = { archetype: { id: 'fake-roles', modeId: 'fl' } }
    const out = buildArchetypeInputParams(meta, modeWrittenInMeta(meta, FAKE_ROLE_MODEL), { firstFrameUrl: 'F.png' })
    expect(out).toEqual({ frames_with_roles: [{ url: 'F.png', role: 'first_frame' }] })
  })

  it('slot.roleName 覆盖 kind 派生的 role（vendor 措辞不同时）', () => {
    const custom: ModelArchetype = {
      ...FAKE_ROLE_MODEL,
      modes: [{
        ...FAKE_ROLE_MODEL.modes[0],
        slots: [{ kind: 'first_frame', label: 'F', min: 1, max: 1, roleName: 'opening' }],
      }],
    }
    const out = buildArchetypeInputParams({ archetype: { id: 'fake-roles', modeId: 'fl' } }, custom.modes[0]!, { firstFrameUrl: 'F.png' })
    expect(out).toEqual({ frames_with_roles: [{ url: 'F.png', role: 'opening' }] })
  })
})

describe('apimart Seedance 首尾帧 — image_with_roles（combineSlotsInto 落地）', () => {
  const SEEDANCE_APIMART = getArchetypeById('seedance-2-apimart')!

  it('首尾帧模式 → image_with_roles:[首帧,尾帧]，无扁平键、无 image_urls（与 image_urls 互斥）；带默认变体 model', () => {
    const meta = { archetype: { id: 'seedance-2-apimart', modeId: 'firstlast' } }
    const out = buildArchetypeInputParams(meta, modeWrittenInMeta(meta, SEEDANCE_APIMART), { firstFrameUrl: 'F.png', lastFrameUrl: 'L.png' })
    expect(out).toEqual({
      // 无 variantId → 回落默认 Fast；catalog 仍只有基础标准行。
      image_with_roles: [
        { url: 'F.png', role: 'first_frame' },
        { url: 'L.png', role: 'last_frame' },
      ],
    })
    expect(out.image_urls).toBeUndefined()
    expect(out.first_frame_url).toBeUndefined()
  })

  it('只首帧 → image_with_roles 只含首帧（+ 默认变体 model）', () => {
    const meta = { archetype: { id: 'seedance-2-apimart', modeId: 'firstlast' } }
    const out = buildArchetypeInputParams(meta, modeWrittenInMeta(meta, SEEDANCE_APIMART), { firstFrameUrl: 'F.png' })
    expect(out).toEqual({ image_with_roles: [{ url: 'F.png', role: 'first_frame' }] })
  })

  it('档案有 文生/图生/全能参考/首尾帧 四模式 + seed 参数全模式可见', () => {
    expect(SEEDANCE_APIMART.modes.map((m) => m.id)).toEqual(['t2v', 'i2v', 'omni', 'firstlast'])
    for (const mode of SEEDANCE_APIMART.modes) {
      expect(mode.params.map((p) => p.key)).toContain('seed')
    }
  })
})

describe('APIMart Grok Imagine 1.5 — 文生/图生档案投影', () => {
  const GROK = getArchetypeById('grok-imagine-1.5-video')!

  it('文生模式提供比例/清晰度/6–30 秒；图生模式隐藏比例并限制最多 7 图', () => {
    const t2v = GROK.modes.find((m) => m.id === 't2v')!
    const i2v = GROK.modes.find((m) => m.id === 'i2v')!
    expect(t2v.params.map((p) => p.key)).toEqual(['size', 'quality', 'duration'])
    expect(t2v.params.find((p) => p.key === 'duration')).toMatchObject({ min: 6, max: 30, defaultValue: 6 })
    expect(i2v.params.map((p) => p.key)).toEqual(['quality', 'duration'])
    expect(i2v.slots[0]).toMatchObject({ kind: 'image_ref', inputKey: 'image_urls', min: 1, max: 7 })
  })

  it('图生模式把有序参考图投影到 image_urls', () => {
    const meta = { archetype: { id: 'grok-imagine-1.5-video', modeId: 'i2v' }, referenceImageUrls: ['a.png', 'b.png'] }
    expect(buildArchetypeInputParams(meta, modeWrittenInMeta(meta, GROK))).toEqual({ image_urls: ['a.png', 'b.png'] })
  })
})

// ───────────────────────── S1/S2：变体轴（Seedance 合并）─────────────────────────
const SEEDANCE_APIMART = getArchetypeById('seedance-2-apimart')!

describe('变体轴 — currentArchetypeVariant 回落', () => {
  it('无 variantId → 回落默认变体 Fast', () => {
    expect(currentArchetypeVariant(SEEDANCE_APIMART, {})?.id).toBe('fast')
    expect(currentArchetypeVariant(SEEDANCE_APIMART, { archetype: { id: 'seedance-2-apimart', modeId: 't2v' } })?.id).toBe('fast')
  })
  it('显式 variantId 命中', () => {
    const meta = { archetype: { id: 'seedance-2-apimart', modeId: 't2v', variantId: 'fast' } }
    expect(currentArchetypeVariant(SEEDANCE_APIMART, meta)?.id).toBe('fast')
  })
  it('失效 variantId / 属于别的档案 → 回落默认', () => {
    expect(currentArchetypeVariant(SEEDANCE_APIMART, { archetype: { id: 'seedance-2-apimart', modeId: 't2v', variantId: 'ghost' } })?.id).toBe('fast')
    expect(currentArchetypeVariant(SEEDANCE_APIMART, { archetype: { id: 'other', modeId: 't2v', variantId: 'standard' } })?.id).toBe('fast')
  })
  it('无 variants 档案 → null（如 HappyHorse）', () => {
    expect(currentArchetypeVariant(getArchetypeById('happyhorse')!, {})).toBeNull()
  })
  it('kie Seedance 合并后有标准/快速两变体（默认标准）', () => {
    const kie = getArchetypeById('seedance-2')!
    expect(currentArchetypeVariant(kie, {})?.id).toBe('standard')
    expect(currentArchetypeVariant(kie, { archetype: { id: 'seedance-2', modeId: 'first', variantId: 'fast' } })?.id).toBe('fast')
  })
  it('archetypeVariantChoices 只列当前官方三模式', () => {
    expect(archetypeVariantChoices(SEEDANCE_APIMART)).toEqual([
      { id: 'standard', label: 'Seedance 2.0' },
      { id: 'fast', label: 'Fast' },
      { id: 'mini', label: 'Mini' },
    ])
    // kie Seedance 合并后 3 变体（标准 / 快速 / Mini）。
    expect(archetypeVariantChoices(getArchetypeById('seedance-2')!)).toEqual([
      { id: 'standard', label: '标准' },
      { id: 'fast', label: '快速' },
      { id: 'mini', label: 'Mini' },
    ])
    // 无 variants → 空（UI 不显示该段）。
    expect(archetypeVariantChoices(getArchetypeById('happyhorse')!)).toEqual([])
  })
})

describe('变体轴 — 发出的 model（线上 model 由 wireModelIdentity 解出）', () => {
  // 钉死：三模式各发对自己的 modelKey。
  it.each([
    ['standard', 'doubao-seedance-2.0'],
    ['fast', 'doubao-seedance-2.0-fast'],
    ['mini', 'doubao-seedance-2.0-mini'],
  ])('变体 %s → 线上 model = %s', (variantId, expected) => {
    const meta = { archetype: { id: 'seedance-2-apimart', modeId: 't2v', variantId } }
    expect(wireModelOf(meta, SEEDANCE_APIMART)).toBe(expected)
  })
  it('无 variantId → 线上 model 取默认变体 modelKey（绝不缺 model 键，否则 apimart body 丢 model）', () => {
    const meta = { archetype: { id: 'seedance-2-apimart', modeId: 't2v' } }
    expect(wireModelOf(meta, SEEDANCE_APIMART)).toBe('doubao-seedance-2.0-fast')
  })
  it('即使档案同时有变体与 modelEnum，投影也不带 model', () => {
    // 构造一个既有变体又有 modelEnum 的假档案，证明变体优先。
    const fake: ModelArchetype = {
      id: 'fake-v', family: 'f', label: 'F', kind: 'video', defaultModeId: 'm',
      transportTaskKind: 'text_to_video', identifierPatterns: ['fake-v'],
      modes: [{ id: 'm', intent: 'text', vendorTerm: 'M', hint: '', promptRequired: true, slots: [], params: [], modelEnum: 'enum-model' }],
      variants: [{ id: 'v1', label: 'V1', modelKey: 'variant-model' }],
      defaultVariantId: 'v1',
    }
    // 渲染层的档案投影永远不带 model（2026-10-16）：发哪个 model 串只问主进程 wireModelIdentity。
    const out = buildArchetypeInputParams({ archetype: { id: 'fake-v', modeId: 'm', variantId: 'v1' } }, fake.modes[0]!)
    expect(out).not.toHaveProperty('model')
  })
})

describe('变体轴 — params 收窄（specializeArchetypeForVariant）', () => {
  it('fast 变体：resolution 选项收窄到 480/720（无 1080）', () => {
    const fast = rescopeArchetypeVariant(SEEDANCE_APIMART, { variantId: 'fast', modelId: undefined })
    for (const mode of fast.modes) {
      const res = mode.params.find((p) => p.key === 'resolution')
      expect(res?.options.map((o) => o.value)).toEqual(['480p', '720p'])
    }
  })
  it('Mini 变体：同样收窄 480/720', () => {
    const mini = rescopeArchetypeVariant(SEEDANCE_APIMART, { variantId: 'mini', modelId: undefined })
    const res = mini.modes[0].params.find((p) => p.key === 'resolution')
    expect(res?.options.map((o) => o.value)).toEqual(['480p', '720p'])
  })
  it('standard 变体：resolution 含 4k（基础档独占的 2026-06 4K 升级）', () => {
    const arch = rescopeArchetypeVariant(SEEDANCE_APIMART, { variantId: 'standard', modelId: undefined })
    const res = arch.modes[0].params.find((p) => p.key === 'resolution')
    expect(res?.options.map((o) => o.value)).toEqual(['480p', '720p', '1080p', '4k'])
  })
  it('无 variantId → 取默认 Fast（仅 480/720）', () => {
    const arch = rescopeArchetypeVariant(SEEDANCE_APIMART, { variantId: undefined, modelId: undefined })
    const res = arch.modes[0].params.find((p) => p.key === 'resolution')
    expect(res?.options.map((o) => o.value)).toEqual(['480p', '720p'])
  })
})

describe('变体轴 — 切换 applyArchetypeVariantSwitch', () => {
  it('切变体只改 variantId，保留 modeId 与参考值', () => {
    let meta: Record<string, unknown> = { archetype: { id: 'seedance-2-apimart', modeId: 'firstlast' }, firstFrameUrl: 'F.png' }
    meta = applyArchetypeVariantSwitch(meta, SEEDANCE_APIMART, 'fast')
    expect((meta.archetype as { modeId: string; variantId: string })).toEqual({ id: 'seedance-2-apimart', modeId: 'firstlast', variantId: 'fast' })
    expect(meta.firstFrameUrl).toBe('F.png')
  })
  it('无效 variantId → 回落默认 Fast', () => {
    const meta = applyArchetypeVariantSwitch({ archetype: { id: 'seedance-2-apimart', modeId: 't2v' } }, SEEDANCE_APIMART, 'ghost')
    expect((meta.archetype as { variantId: string }).variantId).toBe('fast')
  })
  it('切模式后变体跟随保留（正交，互不影响）', () => {
    let meta: Record<string, unknown> = applyArchetypeVariantSwitch({ archetype: { id: 'seedance-2-apimart', modeId: 't2v' } }, SEEDANCE_APIMART, 'mini')
    meta = applyHumanModeChoice(meta, SEEDANCE_APIMART, 'i2v')
    // 方式菜单里手点的记成人手偏好（modeChosenBy），变体照旧跟着。
    expect((meta.archetype as { modeId: string; variantId: string })).toEqual({ id: 'seedance-2-apimart', modeId: 'i2v', modeChosenBy: 'human', variantId: 'mini' })
  })
})

describe('变体轴 — 旧项目迁移 normalizeArchetypeVariantMeta（最大风险点）', () => {
  // 旧项目钉死的变体全串 → 归一成**基础 modelKey**（= 折叠后 picker 唯一选项，否则选择显示空）+ variantId 承载变体。
  it.each([
    ['doubao-seedance-2.0-fast', 'fast'],
    ['doubao-seedance-2.0-mini', 'mini'],
    ['doubao-seedance-2.0-face', 'standard'],
    ['doubao-seedance-2.0-fast-face', 'fast'],
  ])('旧变体全串 %s → modelKey 折叠成基础 doubao-seedance-2.0 + variantId=%s', (oldKey, expectedVariant) => {
    const meta = { modelKey: oldKey, archetype: { id: 'seedance-2-apimart', modeId: 'i2v' } }
    const patch = normalizeArchetypeVariantMeta(meta, SEEDANCE_APIMART)
    expect(patch?.modelKey).toBe('doubao-seedance-2.0') // 基础串，能在折叠后的 picker 命中
    expect(patch?.archetype).toEqual({ id: 'seedance-2-apimart', modeId: 'i2v', variantId: expectedVariant })
  })
  it('modelKey 已是 catalog 基础行 → 不改写 modelKey（缺 variantId 由默认 Fast 补齐）', () => {
    const meta = { modelKey: 'doubao-seedance-2.0', archetype: { id: 'seedance-2-apimart', modeId: 't2v' } }
    expect(normalizeArchetypeVariantMeta(meta, SEEDANCE_APIMART)).toBeNull()
  })

  // ⚠️ 本函数**供应商无关**（签名里根本没有 vendor），而变体的 identifierPatterns 是裸串——
  // 不同供应商完全可以用同一个裸串命名不同的行。Runway 的真实 modelKey `veo3.1` 就正好等于
  // veo-3.1 档案 fast 变体的 pattern。下面这条把这个「危险但有意」的行为钉住：函数照折不误，
  // **所以调用方必须先确认这个 (vendor, modelKey) 在当前目录里解析不到**，才可以调它。
  // 2026-09-02 R13 真机走查抓到过这个：少了那道闸，活着的 Runway 节点被改写成 APIMart 的基础串，
  // 供应商却还留在 runway —— veo3.1 显示成另一家的模式栏/参数，seedance2 直接把生成面板打崩
  // （(runway, bytedance/seedance-2) 这个组合在目录里不存在）。闸在 useNodeModelAutoSelect。
  it('供应商无关：别家的真实 modelKey 撞上本档案变体 pattern 时照折 → 调用方必须先排除「活着的行」', () => {
    const veo = getArchetypeById('veo-3.1')!
    expect(veo.variants?.some((v) => (v.identifierPatterns ?? []).includes('veo3.1'))).toBe(true)
    // Runway 的 veo3.1 是活着的行，但本函数看不见 vendor，仍会把它折成 APIMart 的基础串。
    const patch = normalizeArchetypeVariantMeta({ modelKey: 'veo3.1' }, veo)
    expect(patch?.modelKey).toBe('veo3.1-fast')
    expect(patch?.archetype.variantId).toBe('fast')
  })
  it('旧无连字符变体串 doubao-seedance-2-0-fast → 基础 + fast（identifierPatterns 收纳）', () => {
    const patch = normalizeArchetypeVariantMeta({ modelKey: 'doubao-seedance-2-0-fast' }, SEEDANCE_APIMART)
    expect(patch?.modelKey).toBe('doubao-seedance-2.0')
    expect(patch?.archetype.variantId).toBe('fast')
  })
  it('已归一（基础 modelKey + variantId）→ 幂等 null（不循环写、不冲掉已选变体）', () => {
    const meta = { modelKey: 'doubao-seedance-2.0', archetype: { id: 'seedance-2-apimart', modeId: 'i2v', variantId: 'fast' } }
    expect(normalizeArchetypeVariantMeta(meta, SEEDANCE_APIMART)).toBeNull()
  })
  it.each([
    ['face', 'standard'],
    ['fast-face', 'fast'],
  ])('已折叠节点的旧 variantId=%s → 当前有效 variantId=%s', (legacyId, expectedId) => {
    const meta = { modelKey: 'doubao-seedance-2.0', archetype: { id: 'seedance-2-apimart', modeId: 'i2v', variantId: legacyId } }
    expect(normalizeArchetypeVariantMeta(meta, SEEDANCE_APIMART)?.archetype.variantId).toBe(expectedId)
  })
  it('无 variants 档案 / 认不出的 modelKey → null', () => {
    expect(normalizeArchetypeVariantMeta({ modelKey: 'whatever' }, getArchetypeById('happyhorse')!)).toBeNull()
    expect(normalizeArchetypeVariantMeta({ modelKey: 'unknown' }, SEEDANCE_APIMART)).toBeNull()
  })
})

describe('KIE Seedance 标准/Fast 合并到变体轴（2026-06-16）', () => {
  const KIE = getArchetypeById('seedance-2')!
  it('旧 fast 节点 bytedance/seedance-2-fast → 折叠成基础 + variantId=fast', () => {
    const patch = normalizeArchetypeVariantMeta({ modelKey: 'bytedance/seedance-2-fast', archetype: { id: 'seedance-2', modeId: 'first' } }, KIE)
    expect(patch?.modelKey).toBe('bytedance/seedance-2')
    expect(patch?.archetype).toEqual({ id: 'seedance-2', modeId: 'first', variantId: 'fast' })
  })
  it('旧标准节点 modelKey 已是基础 → 不迁移（回落 standard）', () => {
    expect(normalizeArchetypeVariantMeta({ modelKey: 'bytedance/seedance-2', archetype: { id: 'seedance-2', modeId: 'first' } }, KIE)).toBeNull()
  })
  it('变体 model 串：标准发 bytedance/seedance-2、快速发 -fast（body {{request.params.model}} 读它）', () => {
    const std = { archetype: { id: 'seedance-2', modeId: 'first', variantId: 'standard' }, firstFrameUrl: 'F.png' }
    const fast = { archetype: { id: 'seedance-2', modeId: 'first', variantId: 'fast' }, firstFrameUrl: 'F.png' }
    expect(wireModelOf(std, KIE)).toBe('bytedance/seedance-2')
    expect(wireModelOf(fast, KIE)).toBe('bytedance/seedance-2-fast')
  })
})

describe('变体轴 — ensureArchetypeNodeMeta 初始化变体', () => {
  it('首次落地：写默认模式 + 默认变体', () => {
    const patch = ensureArchetypeNodeMeta({}, SEEDANCE_APIMART)
    expect((patch!.archetype as { id: string; modeId: string; variantId: string })).toEqual({ id: 'seedance-2-apimart', modeId: 't2v', variantId: 'fast' })
  })
  it('旧 meta 有档案但缺 variantId → 补默认变体（升级）', () => {
    const patch = ensureArchetypeNodeMeta({ archetype: { id: 'seedance-2-apimart', modeId: 'i2v' }, resolution: '4k' }, SEEDANCE_APIMART)
    expect((patch!.archetype as { variantId: string }).variantId).toBe('fast')
    expect((patch!.archetype as { modeId: string }).modeId).toBe('i2v')
    expect(patch!.resolution).toBe('720p')
  })
  it('已有有效 variantId → 幂等 null', () => {
    expect(ensureArchetypeNodeMeta({ archetype: { id: 'seedance-2-apimart', modeId: 'i2v', variantId: 'fast' } }, SEEDANCE_APIMART)).toBeNull()
  })
  it.each([
    ['face', 'standard'],
    ['fast-face', 'fast'],
  ])('旧 variantId=%s → 对账为当前有效 id=%s', (legacyId, expectedId) => {
    const patch = ensureArchetypeNodeMeta({ archetype: { id: 'seedance-2-apimart', modeId: 'i2v', variantId: legacyId } }, SEEDANCE_APIMART)
    expect((patch!.archetype as { variantId: string }).variantId).toBe(expectedId)
  })
})

// ───── apimart 参数补全（2026-06-16）：fixedParams 注入 + flat 合并 + 新变体 model 串 ─────
describe('apimart 参数补全 — fixedParams / flat 合并 / 变体 model', () => {
  const VEO = getArchetypeById('veo-3.1')!
  const HAILUO = getArchetypeById('hailuo-2.3')!
  const QWEN = getArchetypeById('qwen-image')!
  const OMNI = getArchetypeById('omni-flash-ext')!

  it('Veo 参考图模式：fixedParams 注入 generation_type=reference + 默认变体 model', () => {
    const meta = { archetype: { id: 'veo-3.1', modeId: 'reference', variantId: 'fast' } }
    expect(buildArchetypeInputParams(meta, modeWrittenInMeta(meta, VEO), { referenceImages: ['a.png'] })).toEqual({
      image_urls: ['a.png'], generation_type: 'reference',
    })
  })

  it('Veo 首尾帧模式：flat 合并 → image_urls 有序 [首,尾] + generation_type=frame', () => {
    const meta = { archetype: { id: 'veo-3.1', modeId: 'frame', variantId: 'fast' }, firstFrameUrl: 'F.png', lastFrameUrl: 'L.png' }
    expect(buildArchetypeInputParams(meta, modeWrittenInMeta(meta, VEO))).toEqual({
      image_urls: ['F.png', 'L.png'], generation_type: 'frame',
    })
  })

  it('Veo 首尾帧：只有首帧 → image_urls 仅 [首]', () => {
    const meta = { archetype: { id: 'veo-3.1', modeId: 'frame', variantId: 'fast' }, firstFrameUrl: 'F.png' }
    expect(buildArchetypeInputParams(meta, modeWrittenInMeta(meta, VEO))).toEqual({ image_urls: ['F.png'], generation_type: 'frame' })
  })

  // Sora 2 已于 2026-09-28 退役（上游关停），档案随之删除；变体 model 串由下面三家继续覆盖。
  it('变体 model 串：选 Pro/quality/Fast → 线上 model = 变体 modelKey', () => {
    expect(wireModelOf({ archetype: { id: 'veo-3.1', modeId: 't2v', variantId: 'quality' } }, VEO)).toBe('veo3.1-quality')
    expect(wireModelOf({ archetype: { id: 'hailuo-2.3', modeId: 't2v', variantId: 'fast' } }, HAILUO)).toBe('MiniMax-Hailuo-2.3-Fast')
    expect(wireModelOf({ archetype: { id: 'qwen-image', modeId: 't2i', variantId: 'pro' } }, QWEN)).toBe('qwen-image-2.0-pro')
  })

  it('Omni 参考图融合：fixedParams 注入 generation_type=reference（避 3 图被拒）', () => {
    const meta = { archetype: { id: 'omni-flash-ext', modeId: 'i2v' } }
    expect(buildArchetypeInputParams(meta, modeWrittenInMeta(meta, OMNI), { referenceImages: ['a.png', 'b.png', 'c.png'] })).toEqual({
      image_urls: ['a.png', 'b.png', 'c.png'], generation_type: 'reference',
    })
  })

  it('duration 用数值 option 的 select：option value 是 number（发整数避 400）', () => {
    const dur = HAILUO.modes[0].params.find((p) => p.key === 'duration')!
    expect(dur.type).toBe('select')
    expect(dur.options.map((o) => o.value)).toEqual([6, 10])
  })
})

describe('火山方舟 Seedance — 档案投影', () => {
  const VOLC = getArchetypeById('volcengine-seedance-2')!

  it('四模式：文生 / 首帧 / 首尾帧 / 全能参考；变体为标准/Fast/Mini', () => {
    expect(VOLC.modes.map((m) => m.id)).toEqual(['t2v', 'first', 'firstlast', 'omni'])
    expect(archetypeVariantChoices(VOLC)).toEqual([
      { id: 'standard', label: '标准' },
      { id: 'fast', label: '快速' },
      { id: 'mini', label: 'Mini' },
    ])
  })

  it('首帧模式：ratio 字段 + 默认变体 model 使用火山官方 Model ID', () => {
    const meta = { archetype: { id: 'volcengine-seedance-2', modeId: 'first' }, firstFrameUrl: 'F.png' }
    expect(buildArchetypeInputParams(meta, modeWrittenInMeta(meta, VOLC))).toEqual({
      volcengine_first_image_content: { type: 'image_url', image_url: { url: 'F.png' }, role: 'first_frame' },
    })
    // **刻意没有 seed**：2026-08-26 照官方一手文档（doc 1520757 参数表）逐项对账，seed / camera_fixed
    // 的支持列只有 1.5 pro / 1.0 pro / 1.0 pro fast，2.0 系列与 2.5 都不支持。
    // 这条推翻了 2026-07-31 那次「补齐 seed」——那次对的是**中转的交付文档**，它把全 family 的字段
    // 并成了一张表，看不出逐模型差异。一手出处才算数（R5）。
    expect(VOLC.modes[0].params.map((p) => p.key)).toEqual(['ratio', 'resolution', 'duration', 'generate_audio'])
  })

  it('fast 变体：线上 model 发 fast Model ID', () => {
    const meta = { archetype: { id: 'volcengine-seedance-2', modeId: 't2v', variantId: 'fast' } }
    expect(wireModelOf(meta, VOLC)).toBe('doubao-seedance-2-0-fast-260128')
  })

  it('mini 变体：线上 model 发 mini Model ID', () => {
    const meta = { archetype: { id: 'volcengine-seedance-2', modeId: 't2v', variantId: 'mini' } }
    expect(wireModelOf(meta, VOLC)).toBe('doubao-seedance-2-0-mini-260615')
  })

  it('首尾帧：图像 item 带 first_frame / last_frame role', () => {
    const meta = { archetype: { id: 'volcengine-seedance-2', modeId: 'firstlast' }, firstFrameUrl: 'F.png', lastFrameUrl: 'L.png' }
    expect(buildArchetypeInputParams(meta, modeWrittenInMeta(meta, VOLC))).toEqual({
      volcengine_first_role_image_content: { type: 'image_url', image_url: { url: 'F.png' }, role: 'first_frame' },
      volcengine_last_role_image_content: { type: 'image_url', image_url: { url: 'L.png' }, role: 'last_frame' },
    })
  })

  // role 的五个取值全部来自官方 `content[].role` 字段表。以前只有图片带 role，参考视频/音频
  // 裸奔（半接），2026-07-31 逐项对账抓出。这条锁住五个都在。
  it('全能参考：数组参考转成火山 content item 数组，图/视频/音频都带官方 role', () => {
    const meta = {
      archetype: { id: 'volcengine-seedance-2', modeId: 'omni' },
      referenceImageUrls: ['c1.png'],
      referenceVideoUrls: ['v1.mp4'],
      referenceAudioUrls: ['a1.mp3'],
    }
    expect(buildArchetypeInputParams(meta, modeWrittenInMeta(meta, VOLC))).toEqual({
      volcengine_image_contents: [{ type: 'image_url', image_url: { url: 'c1.png' }, role: 'reference_image' }],
      volcengine_video_contents: [{ type: 'video_url', video_url: { url: 'v1.mp4' }, role: 'reference_video' }],
      volcengine_audio_contents: [{ type: 'audio_url', audio_url: { url: 'a1.mp3' }, role: 'reference_audio' }],
    })
  })
})

describe('asArray:false 的数组路由槽 → 单图字符串（Agnes i2v，2026-07-06 Windows 用户群反馈）', () => {
  const AGNES = getArchetypeById('agnes-video')!
  it('i2v 模式 image 槽（image_ref + asArray:false + max 1）发字符串，不发数组——Agnes Go 后端 Alias.image 是 string', () => {
    const meta = { archetype: { id: 'agnes-video', modeId: 'i2v' } }
    const out = buildArchetypeInputParams(meta, modeWrittenInMeta(meta, AGNES), { referenceImages: ['https://cdn/first.png'] })
    expect(out.image).toBe('https://cdn/first.png')
    expect(Array.isArray(out.image)).toBe(false)
  })
  it('未声明 asArray 的数组槽照旧发数组（Seedance omni 不受影响）', () => {
    const meta = { archetype: { id: 'seedance-2', modeId: 'omni' }, referenceImageUrls: ['https://cdn/a.png', 'https://cdn/b.png'] }
    const out = buildArchetypeInputParams(meta, modeWrittenInMeta(meta, SEEDANCE))
    const arrayValues = Object.values(out).filter((v) => Array.isArray(v))
    expect(arrayValues.length).toBeGreaterThan(0)
  })
})
