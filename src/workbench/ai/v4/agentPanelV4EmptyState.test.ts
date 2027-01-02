// 开场那三句点完进输入框，下一步卡上的话点了就发给模型。最怕的是它变成一排好看的假按钮：字写得漂亮，发出去模型手里没有那个工具。
// 前半对着真的能力表和模型工具面查，不复述清单；后半证明「拍到哪了」和画布、时间轴说的是同一件事。
import { describe, expect, it } from 'vitest'
import { modelFacingToolSpecs } from '../../../../electron/shared/agentCapabilities/modelFacingToolRegistry'
import { enAgentPanelV4, zhAgentPanelV4 } from '../../../i18n/locales/agentPanelV4'
import { createEmptyStoryboardPlan, type StoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { deriveShotRowExec, isShotRowCompleted } from '../../creation/storyboard/exec/storyboardRowStatus'
import { createDefaultTimeline } from '../../timeline/kernel/timelineSavedForm'
import type { StoryboardDesign } from '../../workbenchTypes'
import { filmLineParts, FIRST_FILMS, NEXT_STEPS, nextStep, projectGlance, type ShotCell } from './agentPanelV4EmptyState'

const LOCALES = [zhAgentPanelV4, enAgentPanelV4] as unknown as readonly Record<string, string | undefined>[]
const text = (locale: Record<string, string | undefined>, key: unknown): string => {
  const leaf = String(key).replace(/^agentPanelV4\./, '')
  return locale[leaf] ?? locale[`${leaf}_other`] ?? ''
}

describe('空对话里能点的每一句', () => {
  it('发出去之后，模型手里真有那个工具；两种语言都写了', () => {
    const reachable = new Set(modelFacingToolSpecs('internal').map((spec) => String(spec.contractId)))
    const lines = [...FIRST_FILMS.map(({ needs, line }) => ({ needs, key: line })), ...Object.values(NEXT_STEPS).flatMap(({ needs, say, ask }) => [{ needs, key: say }, { needs, key: ask }])]
    for (const { needs, key } of lines) {
      expect(reachable.has(needs), `${key} 靠的 ${needs}，模型手里没有`).toBe(true)
      for (const locale of LOCALES) expect(text(locale, key), key).not.toBe('')
    }
  })

  it('三条短片的句子都有能换成自己的词，记号不会进输入框', () => {
    for (const film of FIRST_FILMS) for (const locale of LOCALES) {
      const parts = filmLineParts(text(locale, film.line))
      expect(parts.some((part) => part.swap), film.id).toBe(true)
      expect(parts.map((part) => part.text).join('')).not.toMatch(/[⟦⟧]/)
    }
    expect(filmLineParts('给⟦牙膏⟧拍一条')).toEqual([{ text: '给', swap: false }, { text: '牙膏', swap: true }, { text: '拍一条', swap: false }])
  })
})

const cell = (done: boolean, placed = false): ShotCell => ({ image: null, done, placed })
describe('现在该做哪一步', () => {
  const none = { images: 0, script: false }
  it('还没有镜头：写了稿就拆，只放了图就写稿，什么都没放不出卡', () => {
    expect(nextStep([], none)).toBeNull()
    expect(nextStep([], { images: 3, script: false })).toBe('write')
    expect(nextStep([], { images: 3, script: true })).toBe('split')
  })

  it('差的先配好；拍完没排全就剪成一条；全排上了才是看片', () => {
    expect(nextStep([cell(true), cell(false)], none)).toBe('finish')
    expect(nextStep([cell(true, true), cell(true)], none)).toBe('cut')
    expect(nextStep([cell(true, true), cell(true, true)], none)).toBe('watch')
  })
})

describe('这个项目拍到哪了', () => {
  const video = (id: string, shotIndex: number, extra: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode => ({
    id, kind: 'video', title: id, categoryId: 'shots', position: { x: 0, y: 0 }, size: { width: 1, height: 1 }, shotIndex, ...extra,
  } as GenerationCanvasNode)
  const shot = (id: string): NonNullable<GenerationCanvasNode['result']> => ({ id: `${id}-r`, type: 'video', url: `nomi-local://${id}.mp4`, thumbnailUrl: `nomi-local://${id}.webp`, createdAt: 1 })
  const empty = createDefaultTimeline()
  const design = (id: string, plan: StoryboardPlan): StoryboardDesign => ({
    id, documentId: 'doc', title: plan.title, plan, committed: false, status: 'draft', sourceDocumentUpdatedAt: 1, createdAt: 1, updatedAt: 1,
  })
  const planOf = (title: string, shotIds: readonly string[]): StoryboardPlan => ({
    title, anchors: [], shots: shotIds.map((shotId, position) => ({ shotId, index: position + 1, durationSec: 5, anchorIds: [], prompt: shotId })),
  })

  it('只统计写过提示词或已有结果的图片，不把空白卡算成镜头', () => {
    const nodes = Array.from({ length: 14 }, (_, i) => video(String(i), i + 1, { kind: 'image', title: '图片' }))
    const shots = () => projectGlance({ nodes, edges: [] }, {}, null, empty).shots
    expect(shots()).toEqual([])
    expect(projectGlance({ nodes: [...nodes, video('v', 15, { title: '视频' })], edges: [] }, {}, null, empty).shots).toEqual([])
    nodes[0] = { ...nodes[0]!, prompt: '夜雨' }
    expect(shots()).toHaveLength(1)
    nodes[1] = { ...nodes[1]!, result: { id: 'still', type: 'image', url: 'nomi-local://a.png', createdAt: 1 } }
    expect(shots()).toHaveLength(2)
  })

  it('按镜号排；只有首帧图的还不算拍好；段数只数画面', () => {
    const timeline = { ...empty, tracks: empty.tracks.map((track) => ({ ...track,
      clips: track.id === 'videoTrack' ? [{ id: 'c1', type: 'video', sourceNodeId: 'b', label: 'b', startFrame: 0, endFrame: empty.fps * 4, frameCount: empty.fps * 4, offsetStartFrame: 0, offsetEndFrame: 0 } as (typeof track.clips)[number]] : [] })) }
    const still = { id: 'k-r', type: 'image' as const, url: 'nomi-local://k.png', thumbnailUrl: 'nomi-local://k.webp', createdAt: 1 }
    const glance = projectGlance({ nodes: [video('c', 3, { result: still }), video('b', 2, { result: shot('b') }), video('a', 1)], edges: [] }, {}, null, timeline)
    expect(glance.shots.map(({ number, done, placed }) => ({ number, done, placed }))).toEqual([
      { number: 1, done: false, placed: false }, { number: 2, done: true, placed: true }, { number: 3, done: false, placed: false },
    ])
    expect(glance).toMatchObject({ clips: 1, seconds: 4 })
    expect(glance.storyboard).toBeUndefined()
  })

  it('分镜里写了、还没放上画布的也算还差；同一镜出过两版只算一镜；两份分镜时说清数的是哪一份', () => {
    const inDesign = (id: string, designId: string, shotId: string, shotIndex: number, done = false) =>
      video(id, shotIndex, { meta: { storyboardDesignId: designId, shotId }, ...(done ? { result: shot(id) } : {}) })
    const designs = { doc: [design('d1', planOf('雨夜', ['s1'])), design('d2', planOf('天亮', ['t1', 't2']))] }
    const nodes = [inDesign('n1', 'd1', 's1', 1, true), inDesign('n2', 'd2', 't1', 2, true), inDesign('n3', 'd2', 't1', 3)]
    const latest = projectGlance({ nodes, edges: [] }, designs, null, empty)
    expect(latest.storyboard).toBe('天亮')
    expect(latest.shots.map(({ number, done }) => [number, done])).toEqual([[1, true], [2, false]])
    expect(projectGlance({ nodes, edges: [] }, designs, 'd1', empty).storyboard).toBe('雨夜')
  })

  it('整版改成视频以后，原来出好的图不算拍完：和分镜表同一个数', () => {
    const plan = planOf('雨夜', ['s1', 's2'])
    const nodes = plan.shots.map((row) => video(row.shotId!, row.index, {
      kind: 'image', meta: { storyboardDesignId: 'd', shotId: row.shotId }, result: { id: `${row.shotId}-r`, type: 'image', url: 'nomi-local://a.png', createdAt: 1 },
    }))
    const count = (shotKind: 'image' | 'video') => {
      const edited = { ...plan, shots: plan.shots.map((row) => ({ ...row, shotKind })) }
      const table = edited.shots.filter((shot) => isShotRowCompleted(deriveShotRowExec({ plan: edited, shot, designId: 'd', nodes, mode: null }))).length
      const panel = projectGlance({ nodes, edges: [] }, { doc: [design('d', edited)] }, 'd', empty).shots
      return { table, panel: panel.filter(({ done }) => done).length, total: panel.length }
    }
    expect(count('image')).toEqual({ table: 2, panel: 2, total: 2 })
    expect(count('video')).toEqual({ table: 0, panel: 0, total: 2 })
  })

  it('已有成品的镜头在重出中或重出失败时，助手面板也不把已完成数往回掉', () => {
    const plan = { ...planOf('雨夜', ['s1', 's2']), shots: planOf('雨夜', ['s1', 's2']).shots.map((row) => ({ ...row, shotKind: 'image' as const })) }
    const nodes = [
      video('s1', 1, {
        kind: 'image', status: 'running', meta: { storyboardDesignId: 'd', shotId: 's1' },
        result: { id: 's1-r', type: 'image', url: 'nomi-local://a.png', createdAt: 1 },
      }),
      video('s2', 2, {
        kind: 'image', status: 'error', error: 'HTTP 500', meta: { storyboardDesignId: 'd', shotId: 's2' },
        result: { id: 's2-r', type: 'image', url: 'nomi-local://b.png', createdAt: 1 },
      }),
    ]
    const panel = projectGlance({ nodes, edges: [] }, { doc: [design('d', plan)] }, 'd', empty).shots
    expect(panel.filter(({ done }) => done)).toHaveLength(2)
  })

  it('新项目自带的两行空分镜不算镜头：什么都没有就还是第一次，画布上直接加的镜头照样数得到', () => {
    const designs = { doc: [design('starter', createEmptyStoryboardPlan())] }
    expect(projectGlance({ nodes: [], edges: [] }, designs, 'starter', empty).shots).toEqual([])
    const loose = projectGlance({ nodes: [video('a', 1, { result: shot('a') }), video('b', 2), video('c', 3)], edges: [] }, designs, 'starter', empty)
    expect(loose.shots.map(({ number, done }) => [number, done])).toEqual([[1, true], [2, false], [3, false]])
    expect(loose.storyboard).toBeUndefined()
  })
})
