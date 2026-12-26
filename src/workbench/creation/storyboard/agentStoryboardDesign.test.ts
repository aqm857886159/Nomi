import { beforeEach, describe, expect, it, vi } from 'vitest'
import { extendAgentStoryboardDesign, hasAgentStoryboardDesign, patchAgentStoryboardDesign, upsertAgentStoryboardDesign } from './agentStoryboardDesign'
import { createDefaultTimeline } from '../../timeline/kernel/timelineSavedForm'
import { useWorkbenchStore } from '../../workbenchStore'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { createEmptyStoryboardPlan, type StoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import type { StoryboardDesign } from '../../workbenchTypes'
import { planDefaultAspect } from '../../generationCanvas/agent/storyboardShotScope'

const context = vi.hoisted(() => ({ projectId: 'p', current: true }))
vi.mock('../../project/projectCanvasReadSurface', () => ({
  withProjectAction: (action: (value: unknown) => unknown) => action({
    binding: { projectId: context.projectId }, signal: new AbortController().signal,
    assertCurrent: () => { if (!context.current) throw new Error('project changed') },
  }),
}))

const plan = (title: string, prompt: string): StoryboardPlan => ({ title, anchors: [],
  shots: [{ index: 1, shotId: 'shot-1', shotKind: 'image', durationSec: 0, anchorIds: [], prompt }] })
const designs = () => useWorkbenchStore.getState().storyboardDesignsByDocumentId.doc ?? []
const upsert = (designId: string, value: StoryboardPlan, initiator: 'user' | 'agent' = 'agent') => upsertAgentStoryboardDesign({ projectId: 'p', documentId: 'doc', designId, plan: value, initiator })

beforeEach(() => {
  context.projectId = 'p'; context.current = true
  useWorkbenchStore.setState({ timeline: createDefaultTimeline() })
  const store = useWorkbenchStore.getState()
  store.hydrateWorkbenchDocuments([{ id: 'doc', version: 1, title: 'Doc', updatedAt: 1, contentJson: { type: 'doc', content: [] } }], 'doc')
  store.hydrateStoryboardDesigns({})
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
})

describe('the agent writes into the same plan list a hand-made plan lives in', () => {
  it('creates one ordinary plan whose id is the draft id the model holds', () => {
    expect(upsert('op-1', plan('Seaside', 'A'))).toMatchObject({ status: 'saved', designId: 'op-1', savedRows: [{ shotId: 'shot-1', title: 'A' }] })
    expect(designs()).toHaveLength(1)
    expect(designs()[0]).toMatchObject({ id: 'op-1', documentId: 'doc', title: 'Seaside', committed: false, status: 'draft' })
    // 用户手建的方案有的能力，这一条也必须有：它就是同一种东西。
    useWorkbenchStore.getState().renameStoryboardDesign('op-1', 'My cut')
    expect(designs()[0].title).toBe('My cut')
    useWorkbenchStore.getState().deleteStoryboardDesign('op-1', 'doc')
    expect(designs()).toEqual([])
  })

  it('replaces only the plan the model named, never the one that happens to be open', () => {
    upsert('op-1', plan('First', 'A'))
    upsert('op-2', plan('Second', 'B'))
    useWorkbenchStore.getState().setActiveStoryboardId('op-2', 'doc')
    upsert('op-1', plan('First', 'A revised'))
    expect(designs().map(design => design.plan.shots[0].prompt)).toEqual(['A revised', 'B'])
  })

  it('patches one shot and keeps every field the model did not send', () => {
    upsert('op-1', { title: 'Plan', anchors: [], shots: [
      { index: 1, shotId: 'shot-1', shotKind: 'image', durationSec: 0, anchorIds: [], prompt: 'A', modelKey: 'm', modelVendor: 'v' },
      { index: 2, shotId: 'shot-2', shotKind: 'image', durationSec: 0, anchorIds: [], prompt: 'B' },
    ] })
    expect(patchAgentStoryboardDesign({ projectId: 'p', documentId: 'doc', designId: 'op-1', shotId: 'shot-1', patch: { prompt: 'A at dusk' } }))
      .toMatchObject({ status: 'saved', shotId: 'shot-1', savedRows: [{ shotId: 'shot-1', title: 'A at dusk', modelId: 'm', providerId: 'v' }] })
    expect(designs()[0].plan.shots[0]).toMatchObject({ prompt: 'A at dusk', modelKey: 'm', modelVendor: 'v' })
    expect(designs()[0].plan.shots[1].prompt).toBe('B')
  })

  it('appends shots and reference cards to the named plan, numbering shots after the existing ones and never in the anchor range', () => {
    upsert('op-1', { title: 'Plan', anchors: [{ id: 'anchor-1', kind: 'character', carrier: 'visual', name: 'Hero', description: 'red coat' }], shots: [
      { index: 1, shotId: 'shot-1', shotKind: 'image', durationSec: 0, anchorIds: [], prompt: 'A' },
    ] })
    const reply = extendAgentStoryboardDesign({ projectId: 'p', documentId: 'doc', designId: 'op-1', subjects: [
      { index: 0, shotId: 'pending', shotKind: 'image', durationSec: 0, anchorIds: [], prompt: 'B' },
      { id: 'pending-anchor', kind: 'scene', carrier: 'visual', name: 'Alley', description: 'neon' },
    ] })
    expect(reply).toMatchObject({ status: 'saved', designId: 'op-1', plan: designs()[0].plan, durationSeconds: 6,
      savedRows: [{ shotId: 'shot-2', title: 'B' }, { shotId: 'anchor-2', title: 'Alley' }],
      added: [{ role: 'shot', id: 'shot-2', row: 2 }, { role: 'anchor', id: 'anchor-2', title: 'Alley' }] })
    expect(designs()).toHaveLength(1)
    expect(designs()[0].plan.shots.map(shot => [shot.index, shot.shotId, shot.prompt])).toEqual([[1, 'shot-1', 'A'], [2, 'shot-2', 'B']])
    expect(designs()[0].plan.anchors.map(anchor => anchor.id)).toEqual(['anchor-1', 'anchor-2'])
  })

  it('refuses to add to a plan that is gone instead of starting a new one', () => {
    expect(() => extendAgentStoryboardDesign({ projectId: 'p', documentId: 'doc', designId: 'op-missing', subjects: [
      { index: 0, shotId: 'pending', shotKind: 'image', durationSec: 0, anchorIds: [], prompt: 'B' },
    ] })).toThrow('storyboard_design_missing')
    expect(designs()).toEqual([])
  })

  it('answers with the real shots when "shot 1" is a reference card in an older plan, and changes nothing', () => {
    upsert('op-1', { title: 'Old', anchors: [{ id: 'shot-1', kind: 'character', carrier: 'visual', name: 'Hero', description: 'red coat' }], shots: [
      { index: 2, shotId: 'shot-2', shotKind: 'image', durationSec: 0, anchorIds: [], prompt: 'A' },
    ] })
    expect(patchAgentStoryboardDesign({ projectId: 'p', documentId: 'doc', designId: 'op-1', shotId: 'shot-1', patch: { prompt: 'rooftop' } }))
      .toEqual({ status: 'shot-not-found', shotId: 'shot-1', shots: [{ id: 'shot-2', row: 2 }], anchorHoldsShotNumber: true })
    expect(designs()[0].plan.anchors[0].description).toBe('red coat')
    expect(designs()[0].plan.shots[0].prompt).toBe('A')
  })

  it('refuses to invent a plan when the model names one that is gone', () => {
    expect(() => patchAgentStoryboardDesign({ projectId: 'p', documentId: 'doc', designId: 'op-missing', shotId: 'shot-1', patch: { prompt: 'x' } }))
      .toThrow('storyboard_design_missing')
    expect(designs()).toEqual([])
  })

  it('refuses a write aimed at another project or a document that is gone', () => {
    context.projectId = 'other'
    expect(() => upsert('op-1', plan('Seaside', 'A'))).toThrow('storyboard_project_changed')
    context.projectId = 'p'
    expect(() => upsertAgentStoryboardDesign({ projectId: 'p', documentId: 'missing', designId: 'op-1', plan: plan('Seaside', 'A'), initiator: 'agent' }))
      .toThrow('storyboard_document_missing')
    expect(designs()).toEqual([])
  })

  it('falls back to exactly the name a hand-made new plan gets when the model gives no title', () => {
    // 标题缺省时与手动新建**同一套**命名（`uniqueDesignTitle`：基名没被占就用基名，占了取最小可用序号），
    // 两行不许同名，而这个号也不是 Agent 这条路自己编出来的。
    const manual = useWorkbenchStore.getState().addStoryboardDesign({ initiator: 'user', documentId: 'doc' })!
    expect(manual.title).toBe('分镜方案')
    useWorkbenchStore.getState().setStoryboardPlan({ ...manual.plan, shots: manual.plan.shots.map(shot => ({ ...shot, prompt: '他写的' })) }, 'doc', manual.id)
    upsert('op-1', plan('', 'A'))
    expect(designs().find(design => design.id === 'op-1')!.title).toBe('分镜方案 2')
    // 模型给了名字就用模型的，不套编号。
    upsert('op-2', plan('海边黄昏', 'A'))
    expect(designs().find(design => design.id === 'op-2')!.title).toBe('海边黄昏')
  })
})

/**
 * 新项目自带一份空起手式（`projectRepository`）。它就是等人来写的那一份：助手写进它，项目里只有一份；
 * 他动过的（字、素材、模型、时长、放上过画布）是他的东西，助手另起一份，一个字不丢。
 */
describe('项目里只有一份方案：助手写进那份没人动过的起手式', () => {
  const starter = (patch: Partial<StoryboardDesign> = {}): StoryboardDesign => ({
    id: 'starter-doc', documentId: 'doc', title: '', plan: createEmptyStoryboardPlan('16:9'), committed: false, status: 'draft',
    sourceDocumentUpdatedAt: 1, createdAt: 1, updatedAt: 1, ...patch,
  })
  const hydrate = (...items: StoryboardDesign[]) => useWorkbenchStore.getState().hydrateStoryboardDesigns({ doc: items })
  const threeShots = (): StoryboardPlan => ({ title: '护手霜', anchors: [], shots: [1, 2, 3].map(index => ({
    index, shotId: `shot-${index}`, shotKind: 'video', durationSec: 5, anchorIds: [], prompt: `第 ${index} 镜` })) })
  const targets = (data: Record<string, unknown> = {}) => hasAgentStoryboardDesign({ projectId: 'p', inspectTargets: true, ...data }) as Array<{ operationId: string; shotId: string }>

  it('写完只剩一份，身份是模型手里那个；他正看着的跟过去，不留一个指向空处的指针', () => {
    hydrate(starter())
    expect(useWorkbenchStore.getState().activeStoryboardId).toBe('starter-doc')
    upsert('op-1', threeShots())
    expect(designs().map(design => [design.id, design.title, design.plan.shots.length])).toEqual([['op-1', '护手霜', 3]])
    expect(useWorkbenchStore.getState().activeStoryboardId).toBe('op-1')
  })

  it('接着说「第二张改成夜景」：第二镜只在一份方案里，一次改成', () => {
    hydrate(starter())
    upsert('op-1', threeShots())
    expect(targets().filter(row => row.shotId === 'shot-2').map(row => row.operationId)).toEqual(['op-1'])
    expect(patchAgentStoryboardDesign({ projectId: 'p', documentId: 'doc', designId: 'op-1', shotId: 'shot-2', patch: { prompt: '第 2 镜，夜景' } })).toMatchObject({ status: 'saved' })
    expect(designs().map(design => design.plan.shots.map(shot => shot.prompt))).toEqual([['第 1 镜', '第 2 镜，夜景', '第 3 镜']])
  })

  it('老项目里已经有两份（空起手式 + 助手写的那份）：空的不来抢第二镜；点名要它时照样给', () => {
    hydrate(starter(), starter({ id: 'op-old', title: '旧的', plan: threeShots() }))
    expect(targets().map(row => row.operationId)).toEqual(['op-old', 'op-old', 'op-old'])
    expect(targets({ designId: 'starter-doc' }).map(row => row.operationId)).toEqual(['starter-doc', 'starter-doc'])
    hydrate(starter())
    expect(targets()).toHaveLength(2)
  })

  it('往起手式里补镜头：写了三镜就是三镜，不接在两个空镜后面变成五镜', () => {
    hydrate(starter())
    extendAgentStoryboardDesign({ projectId: 'p', documentId: 'doc', designId: 'starter-doc', subjects: threeShots().shots })
    expect(designs().map(design => design.plan.shots.map(shot => [shot.index, shot.shotId, shot.prompt]))).toEqual([[
      [1, 'shot-1', '第 1 镜'], [2, 'shot-2', '第 2 镜'], [3, 'shot-3', '第 3 镜'],
    ]])
  })

  it.each<[string, Partial<StoryboardDesign>]>([
    ['写过字', { plan: { ...createEmptyStoryboardPlan('16:9'), shots: createEmptyStoryboardPlan('16:9').shots.map(shot => ({ ...shot, prompt: '他写的' })) } }],
    ['起过名字', { plan: { ...createEmptyStoryboardPlan('16:9'), title: '他起的' } }],
    ['放过参考图', { plan: { ...createEmptyStoryboardPlan('16:9'), shots: createEmptyStoryboardPlan('16:9').shots.map(shot => ({ ...shot, referenceBindings: { image: [{ url: 'nomi-local://a.png' }] } })) as StoryboardPlan['shots'] } }],
    ['选过模型', { plan: { ...createEmptyStoryboardPlan('16:9'), shots: createEmptyStoryboardPlan('16:9').shots.map(shot => ({ ...shot, modelKey: 'm', modelVendor: 'v' })) } }],
    ['改过时长', { plan: { ...createEmptyStoryboardPlan('16:9'), shots: createEmptyStoryboardPlan('16:9').shots.map(shot => ({ ...shot, durationSec: 8 })) } }],
    ['放上过画布', { committed: true, status: 'committed' }],
  ])('他%s的那份是他的：原样留着，助手另起一份', (_name, touched) => {
    const his = starter(touched)
    hydrate(his)
    upsert('op-1', threeShots())
    expect(designs()).toHaveLength(2)
    expect(designs()[0]).toEqual(his)
  })

  it('他在起手式上只选过画幅：助手没说画幅时跟着他选的', () => {
    hydrate(starter({ plan: createEmptyStoryboardPlan('9:16') }))
    upsert('op-1', threeShots())
    expect(designs()).toHaveLength(1)
    expect(planDefaultAspect(designs()[0].plan)).toBe('9:16')
  })

  it('他自己点「新建」「复制」永远是新的一份', () => {
    hydrate(starter())
    useWorkbenchStore.getState().addStoryboardDesign({ initiator: 'user', documentId: 'doc' })
    useWorkbenchStore.getState().duplicateStoryboardDesign('starter-doc', 'doc')
    expect(designs()).toHaveLength(3)
  })

  it('另一扇门（划词改方案）：起手式没开着也写进它，不另起', () => {
    hydrate(starter())
    useWorkbenchStore.getState().setActiveStoryboardId(null)
    useWorkbenchStore.getState().setStoryboardPlan(threeShots(), 'doc', undefined, true, 'agent')
    expect(designs()).toHaveLength(1)
    expect(designs()[0].plan.shots).toHaveLength(3)
  })
})

describe('程序 / Agent 新建的方案不替用户打开', () => {
  const view = () => { const s = useWorkbenchStore.getState(); return { doc: s.activeDocumentId, design: s.activeStoryboardId } }

  it('Agent 新建一份：进列表，用户正在看的那份不变（原来正看着的是原稿）', () => {
    const before = view()
    upsert('op-1', plan('Seaside', 'A'))
    expect(designs().map(design => design.id)).toEqual(['op-1'])
    expect(view()).toEqual(before)
    expect(before.design).toBeNull()
  })

  it('用户正看着 A 方案，Agent 再新建 B：还在看 A', () => {
    upsert('op-a', plan('A', 'a'))
    useWorkbenchStore.getState().setActiveStoryboardId('op-a', 'doc')
    upsert('op-b', plan('B', 'b'))
    expect(designs()).toHaveLength(2)
    expect(view().design).toBe('op-a')
  })

  it('用户点「新建方案」：新方案被打开（用户的动作才能打开）', () => {
    const design = useWorkbenchStore.getState().addStoryboardDesign({ initiator: 'user', documentId: 'doc' })!
    expect(view()).toEqual({ doc: 'doc', design: design.id })
  })

  it('用户亲手点「拆分镜」发起的方案：照常替他打开（谁发起决定，不是经不经过 Agent 工具）', () => {
    upsert('op-btn', plan('Button', 'a'), 'user')
    expect(view()).toEqual({ doc: 'doc', design: 'op-btn' })
  })

  it('发起人缺了或不认识：拒绝，不猜', () => {
    expect(() => upsertAgentStoryboardDesign({ projectId: 'p', documentId: 'doc', designId: 'x', plan: plan('X', 'a') })).toThrow('storyboard_initiator_required')
    expect(() => upsertAgentStoryboardDesign({ projectId: 'p', documentId: 'doc', designId: 'x', plan: plan('X', 'a'), initiator: 'model' })).toThrow('storyboard_initiator_required')
    expect(designs()).toEqual([])
  })

  it('用户点开 Agent 写好的方案：正常打开', () => {
    upsert('op-1', plan('Seaside', 'A'))
    useWorkbenchStore.getState().setActiveStoryboardId('op-1', 'doc')
    expect(view()).toEqual({ doc: 'doc', design: 'op-1' })
  })

  it('另一扇门：setStoryboardPlan 新建分支同样服从发起人（Agent 新建不打开，用户新建打开）', () => {
    const store = useWorkbenchStore.getState()
    const agent = store.setStoryboardPlan(plan('Agent 的', 'x'), 'doc', undefined, true, 'agent')!
    expect(designs().map(design => design.id)).toEqual([agent.id])
    expect(view().design).toBeNull()
    const user = useWorkbenchStore.getState().setStoryboardPlan(plan('用户的', 'y'), 'doc', undefined, true, 'user')!
    expect(view().design).toBe(user.id)
  })
})

describe('a plan that cannot be saved is refused with field paths, and nothing changes', () => {
  const nan = (): StoryboardPlan => ({ ...plan('Bad', 'A'), shots: [{ ...plan('Bad', 'A').shots[0], durationSec: Number.NaN }] })
  it('upsert returns the rejected reply naming the field instead of a raw zod error', () => {
    const reply = upsert('op-1', nan())
    expect(reply).toMatchObject({ status: 'rejected' })
    expect(JSON.stringify(reply)).toContain('shots[0].durationSec')
    expect(designs()).toEqual([])
  })
  it('patch and extend name the field too and keep the saved version', () => {
    upsert('op-1', plan('Plan', 'A'))
    const before = designs()
    const patched = patchAgentStoryboardDesign({ projectId: 'p', documentId: 'doc', designId: 'op-1', shotId: 'shot-1', patch: { storyboard: { durationSec: Number.NaN } } })
    expect(patched).toMatchObject({ status: 'rejected' })
    expect(JSON.stringify(patched)).toContain('shots[0].durationSec')
    const extended = extendAgentStoryboardDesign({ projectId: 'p', documentId: 'doc', designId: 'op-1', subjects: [{ index: 0, shotId: 'pending', shotKind: 'image', durationSec: Number.NaN, anchorIds: [], prompt: 'C' }] })
    expect(extended).toMatchObject({ status: 'rejected' })
    expect(JSON.stringify(extended)).toContain('subjects[0].durationSec')
    expect(designs()).toBe(before)
  })
  it('a design already holding an unsavable shot is refused by the setter, with the same path', () => {
    useWorkbenchStore.getState().hydrateStoryboardDesigns({ doc: [{ id: 'op-9', documentId: 'doc', title: 'Bad', plan: nan(), committed: false, status: 'draft', sourceDocumentUpdatedAt: 1, createdAt: 1, updatedAt: 1 }] })
    const before = designs()
    const patched = patchAgentStoryboardDesign({ projectId: 'p', documentId: 'doc', designId: 'op-9', shotId: 'shot-1', patch: { prompt: 'B' } })
    expect(patched).toMatchObject({ status: 'rejected' })
    expect(JSON.stringify(patched)).toContain('shots[0].durationSec')
    expect(designs()).toBe(before)
  })
})

describe('a refused plan is explained in the shared field words, never as raw zod text', () => {
  it('upsert with a wrong-typed field returns the field path and what it needs — no zod issue dump, no received value', () => {
    const bad = { title: 'Plan', anchors: [], shots: [{ index: 1, durationSec: 'soon', anchorIds: [], prompt: 'SECRET-PROMPT' }] }
    const reply = upsertAgentStoryboardDesign({ projectId: 'p', documentId: 'doc', designId: 'op-9', plan: bad, initiator: 'agent' })
    expect(reply).toMatchObject({ status: 'rejected' })
    expect((reply as { issues: unknown[] }).issues).toContainEqual({ path: 'shots[0].durationSec', problem: 'needs number, got string' })
    const text = JSON.stringify(reply)
    expect(text).not.toMatch(/"code"|"expected"|"received"|Expected number/)
    expect(text).not.toContain('soon')
    expect(designs()).toEqual([])
  })
})

describe('Agent / 划词拆镜新建方案的默认画幅跟随当前项目画幅（UX-B3）', () => {
  it('未指定画幅且各镜未统一钉死画幅时，新建方案跟随项目画幅（默认 16:9，切换后跟 9:16）', () => {
    upsert('op-default', plan('Landscape', 'A'))
    expect(designs().find(d => d.id === 'op-default')?.plan.aspectRatio).toBe('16:9')
    expect(planDefaultAspect(designs().find(d => d.id === 'op-default')!.plan)).toBe('16:9')

    useWorkbenchStore.getState().setCompositionAspect('9:16')
    upsert('op-portrait', plan('Portrait', 'B'), 'user')
    expect(designs().find(d => d.id === 'op-portrait')?.plan.aspectRatio).toBe('9:16')
    expect(planDefaultAspect(designs().find(d => d.id === 'op-portrait')!.plan)).toBe('9:16')
  })

  it('Agent 显式指定画幅或全镜钉死同一画幅时原样保留，不被项目画幅覆盖', () => {
    upsert('op-explicit', { ...plan('Explicit', 'A'), aspectRatio: '9:16' })
    expect(planDefaultAspect(designs().find(d => d.id === 'op-explicit')!.plan)).toBe('9:16')

    const uniformShots: StoryboardPlan = {
      title: 'Uniform',
      anchors: [],
      shots: [
        { index: 1, shotId: 'shot-1', shotKind: 'image', durationSec: 0, anchorIds: [], prompt: 'A', params: { aspect_ratio: '1:1' } },
        { index: 2, shotId: 'shot-2', shotKind: 'image', durationSec: 0, anchorIds: [], prompt: 'B', params: { aspect_ratio: '1:1' } },
      ],
    }
    upsert('op-uniform', uniformShots)
    const savedUniform = designs().find(d => d.id === 'op-uniform')!.plan
    expect(savedUniform.aspectRatio).toBeUndefined()
    expect(planDefaultAspect(savedUniform)).toBe('1:1')

    upsert('op-profile', { ...plan('ShortDrama', 'C'), profileKey: 'genre.short-drama' })
    const savedProfile = designs().find(d => d.id === 'op-profile')!.plan
    expect(savedProfile.aspectRatio).toBeUndefined()
    expect(planDefaultAspect(savedProfile)).toBe('9:16')
  })

  it('替换已有方案时不回填项目画幅', () => {
    useWorkbenchStore.getState().hydrateStoryboardDesigns({
      doc: [{
        id: 'op-existing',
        documentId: 'doc',
        title: 'Old',
        plan: plan('Old', 'A'),
        committed: false,
        status: 'draft',
        sourceDocumentUpdatedAt: 1,
        createdAt: 1,
        updatedAt: 1,
      }],
    })
    useWorkbenchStore.getState().setCompositionAspect('9:16')
    upsert('op-existing', plan('Old revised', 'B'))
    const replaced = designs().find(d => d.id === 'op-existing')!.plan
    expect(replaced.title).toBe('Old revised')
    expect(replaced.aspectRatio).toBeUndefined()
    expect(planDefaultAspect(replaced)).toBe('')
  })
})

describe('文稿分镜方案批量改镜的原子性（零半截脏写、单次落盘与单步 undo）', () => {
  it('全批合法时单次 setStoryboardPlan 原子更新所有目标镜头；含坏 shotId 或非法字段时合法镜头零脏写、零落盘', () => {
    upsert('op-batch', {
      title: 'BatchPlan',
      anchors: [],
      shots: [
        { index: 1, shotId: 'shot-1', shotKind: 'video', durationSec: 8, anchorIds: [], prompt: 'Origin 1' },
        { index: 2, shotId: 'shot-2', shotKind: 'video', durationSec: 8, anchorIds: [], prompt: 'Origin 2' },
      ],
    })
    const spy = vi.spyOn(useWorkbenchStore.getState(), 'setStoryboardPlan')

    // 反例：[合法 shot-1, 不存在的 shot-ghost, 合法 shot-2] -> 全批汇总报错且 setStoryboardPlan 调用 0 次
    const failed = patchAgentStoryboardDesign({
      projectId: 'p',
      documentId: 'doc',
      designId: 'op-batch',
      patches: [
        { shotId: 'shot-1', patch: { prompt: 'Dirty 1' } },
        { shotId: 'shot-ghost', patch: { prompt: 'Ghost' } },
        { shotId: 'shot-2', patch: { prompt: 'Dirty 2' } },
      ],
    })
    expect(failed).toMatchObject({
      status: 'batch-failed',
      failures: [{ index: 1, kind: 'shot-not-found', shotId: 'shot-ghost' }],
    })
    expect(spy).not.toHaveBeenCalled()
    expect(designs()[0]!.plan.shots.map((s) => s.prompt)).toEqual(['Origin 1', 'Origin 2'])

    // 正例：[shot-1, shot-2] 全合法 -> 单次 setStoryboardPlan 原子写入
    const saved = patchAgentStoryboardDesign({
      projectId: 'p',
      documentId: 'doc',
      designId: 'op-batch',
      patches: [
        { shotId: 'shot-1', patch: { prompt: 'Clean 1', parameters: { duration: 5 } } },
        { shotId: 'shot-2', patch: { prompt: 'Clean 2', parameters: { duration: 5 } } },
      ],
    })
    expect(saved).toEqual({
      status: 'saved', shotIds: ['shot-1', 'shot-2'],
      savedRows: [1, 2].map(index => ({
        index, shotId: `shot-${index}`, role: 'shot', title: `Clean ${index}`,
        aspect: '16:9', durationSec: 5, parameters: { duration: 5 }, anchors: 0, references: 0,
      })),
    })
    expect(spy).toHaveBeenCalledTimes(1)
    expect(designs()[0]!.plan.shots.map((s) => [s.prompt, s.durationSec])).toEqual([
      ['Clean 1', 5],
      ['Clean 2', 5],
    ])
    spy.mockRestore()
  })
})
