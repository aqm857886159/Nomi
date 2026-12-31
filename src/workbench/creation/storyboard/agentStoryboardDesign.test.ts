import { beforeEach, describe, expect, it, vi } from 'vitest'
import { extendAgentStoryboardDesign, hasAgentStoryboardDesign, patchAgentStoryboardDesign, upsertAgentStoryboardDesign } from './agentStoryboardDesign'
import { createDefaultTimeline } from '../../timeline/kernel/timelineSavedForm'
import { arrangeStoryboardToTimeline } from '../../generationCanvas/agent/sendStoryboardToTimeline'
import { resetAdoptionRegistry } from '../../adoption/adoptionProposalRegistry'
import { selectPrimaryAspect } from '../../timeline/composition'
import { useWorkbenchStore } from '../../workbenchStore'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { ownPendingCanvasWrite, whenCanvasWriteBoundarySettled } from '../../generationCanvas/events/canvasWriteBoundary'
import { createEmptyStoryboardPlan, isUntouchedStarterPlan, type StoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import type { StoryboardDesign } from '../../workbenchTypes'
import { overriddenAspectCount, planDefaultAspect, resolveShotParams, setPlanDefaultAspect } from '../../generationCanvas/agent/storyboardShotScope'
import { storyboardProfileForKey } from '../../generationCanvas/agent/storyboardProfiles'
import { readCurrentWorkbenchProjectPayload, restoreWorkbenchProjectPayload } from '../../project/workbenchProjectSession'
import { normalizePayload } from '../../project/projectNormalize'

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
const upsert = (designId: string, value: StoryboardPlan, ask?: { turnId: string; askedAt?: number }) => upsertAgentStoryboardDesign({ projectId: 'p', documentId: 'doc', designId, plan: value, ...(ask ? { ask } : {}) })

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

  it('文稿重做 · 首帧、重名主卡和没有变化的原值不能证明主镜已改', () => {
    upsert('op-1', plan('Plan', 'A'))
    const graph = useGenerationCanvasStore.getState()
    const address = { projectId: 'p', documentId: 'doc', designId: 'op-1', shotId: 'shot-1' }
    const edit = (prompt: string) => patchAgentStoryboardDesign({ ...address, patch: { prompt } })
    const meta = { storyboardDesignId: 'op-1', shotId: 'shot-1' }
    graph.addNode({ kind: 'image', prompt: 'A', meta: { ...meta, storyboardKeyframe: true } })
    expect(edit('B')).toMatchObject({ savedRows: [{ projection: { state: 'missing', fields: [] } }] })
    graph.addNode({ kind: 'image', prompt: 'B', meta })
    expect(edit('B')).toMatchObject({ savedRows: [{ written: [], projection: { state: 'unchanged', fields: [] } }] })
    graph.addNode({ kind: 'image', prompt: 'B', meta })
    expect(edit('C')).toMatchObject({ savedRows: [{ projection: { state: 'ambiguous', fields: [] } }] })
  })

  it('文稿重做 · 另一笔画布写入尚未结束时只承认文稿，延后投影不冒充当场生效', async () => {
    upsert('op-1', plan('Plan', 'A'))
    const graph = () => useGenerationCanvasStore.getState()
    const node = graph().addNode({ kind: 'image', prompt: 'A', meta: { storyboardDesignId: 'op-1', shotId: 'shot-1' } })
    const release = await ownPendingCanvasWrite('foreign-receipt', () => false)
    try {
      const reply = patchAgentStoryboardDesign({ projectId: 'p', documentId: 'doc', designId: 'op-1', shotId: 'shot-1', patch: { prompt: 'B' } })
      expect(graph().nodes.find(n => n.id === node.id)?.prompt).toBe('A')
      expect(reply).toMatchObject({ status: 'saved', savedRows: [{ projection: { state: 'pending', nodeId: node.id, fields: [] } }] })
    } finally {
      release()
      await whenCanvasWriteBoundarySettled()
    }
    expect(graph().nodes.find(n => n.id === node.id)?.prompt).toBe('B')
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
    expect(() => upsertAgentStoryboardDesign({ projectId: 'p', documentId: 'missing', designId: 'op-1', plan: plan('Seaside', 'A') }))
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

/**
 * 左边跟不跟着助手翻过去，只在他这句话开始写分镜的那一刻判一次：左边空着就打开、边写边长；
 * 他在写字、在看别的、在画布或剪辑页，一点不动。一律不打开、一律抢过去，下面都有一条会红。
 */
describe('助手写分镜时左边跟不跟：空着就打开，他在用就不动', () => {
  const state = () => useWorkbenchStore.getState()
  const view = () => ({ page: state().workspaceMode, doc: state().activeDocumentId, design: state().activeStoryboardId })
  const wrote = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '他写的一句' }] }] }
  const begin = (askedAt?: number, turnId = 'turn-1') => state().beginStoryboardWriting({ turnId, documentId: 'doc', ...(askedAt === undefined ? {} : { askedAt }) })
  const extend = (designId: string) => extendAgentStoryboardDesign({ projectId: 'p', documentId: 'doc', designId, subjects: plan('', '补的一镜').shots })
  beforeEach(() => {
    state().endStoryboardWriting()
    state().hydrateWorkbenchDocuments([{ id: 'doc', version: 1, title: 'Doc', updatedAt: 1, contentJson: { type: 'doc', content: [] } }], 'doc')
    state().setWorkspaceMode('creation')
  })

  it('左边空着：一开始写就翻到分镜页，落地时他看着的就是助手写的那一份', () => {
    begin()
    expect(view()).toMatchObject({ page: 'storyboard', design: designs()[0].id })
    expect(isUntouchedStarterPlan(designs()[0].plan)).toBe(true)
    expect(upsert('op-1', plan('护手霜', 'A'))).toMatchObject({ status: 'saved', open: true })
    expect(designs()).toHaveLength(1)
    expect(view()).toMatchObject({ page: 'storyboard', design: 'op-1' })
  })

  it.each<[string, () => void]>([
    ['纸上有字', () => state().setWorkbenchDocument({ ...state().workbenchDocuments[0], contentJson: wrote })],
    ['在看另一篇', () => { state().addWorkbenchDocument() }],
    ['在看另一份分镜', () => {
      const his = state().addStoryboardDesign({ initiator: 'user', documentId: 'doc', source: plan('他的', '他写的') })!
      state().openStoryboardDesign(his.id, 'doc')
    }],
    ['在画布页', () => state().setWorkspaceMode('generation')],
    ['在剪辑页', () => state().setWorkspaceMode('preview')],
  ])('他%s：从开始写到写完，左边一点不动，分镜照样写好', (_name, using) => {
    using()
    const before = view()
    begin()
    expect(view()).toEqual(before)
    expect(upsert('op-1', plan('护手霜', 'A'))).toMatchObject({ status: 'saved', open: false })
    expect(extend('op-1')).toMatchObject({ status: 'saved', open: false })
    expect(view()).toEqual(before)
    expect(designs().find(design => design.id === 'op-1')?.plan.shots).toHaveLength(2)
  })

  it('只判一次：开始写之后他去了别处，后面再写几次也不把他拉回来；下一句话重新判', () => {
    begin()
    upsert('op-1', plan('护手霜', 'A'))
    state().setWorkspaceMode('creation'); state().setActiveStoryboardId(null)
    begin()
    expect(extend('op-1')).toMatchObject({ open: false })
    expect(view()).toMatchObject({ page: 'creation', design: null })
    state().endStoryboardWriting()
    begin(undefined, 'turn-2')
    extend('op-1')
    expect(view()).toMatchObject({ page: 'storyboard', design: 'op-1' })
  })

  it('只判一次：开始写的时候他在写字，写到一半他删空了，也不抢过去', () => {
    state().setWorkbenchDocument({ ...state().workbenchDocuments[0], contentJson: wrote })
    begin()
    state().setWorkbenchDocument({ ...state().workbenchDocuments[0], contentJson: { type: 'doc', content: [] } })
    upsert('op-1', plan('护手霜', 'A'))
    expect(view()).toMatchObject({ page: 'creation', design: null })
  })

  it('他点「拆成镜头」：纸上有字也打开，那一刻之后又改过稿子就不动', () => {
    state().setWorkbenchDocument({ ...state().workbenchDocuments[0], contentJson: wrote })
    const asked = state().workbenchDocuments[0].updatedAt
    begin(asked)
    expect(upsert('op-btn', plan('拆出来的', 'a'), { turnId: 'turn-1', askedAt: asked })).toMatchObject({ open: true })
    expect(view()).toMatchObject({ page: 'storyboard', design: 'op-btn' })
    state().endStoryboardWriting()
    state().setWorkspaceMode('creation'); state().setActiveStoryboardId(null)
    begin(asked - 1, 'turn-2')
    expect(upsert('op-btn-2', plan('又拆一次', 'a'), { turnId: 'turn-2', askedAt: asked - 1 })).toMatchObject({ open: false })
    expect(view()).toMatchObject({ page: 'creation', design: null })
  })

  it('写得快，方案比「开始写了」先到：照样认得他点的是「拆成镜头」，回执说打开、左边就真是那份；后到的那一声不再重判', () => {
    state().setWorkbenchDocument({ ...state().workbenchDocuments[0], contentJson: wrote })
    const asked = state().workbenchDocuments[0].updatedAt
    expect(upsert('op-btn', plan('拆出来的', 'a'), { turnId: 'turn-1', askedAt: asked })).toMatchObject({ open: true })
    expect(view()).toMatchObject({ page: 'storyboard', design: 'op-btn' })
    expect(designs()).toHaveLength(1)
    state().setWorkspaceMode('creation'); state().setActiveStoryboardId(null)
    begin(asked)
    expect(view()).toMatchObject({ page: 'creation', design: null })
  })

  it('已经有写过的方案时不猜写进哪份：开始写先不动，落下来是哪份就打开哪份', () => {
    upsert('op-old', plan('上一条', 'A'))
    state().setWorkspaceMode('creation'); state().setActiveStoryboardId(null)
    begin()
    expect(view()).toMatchObject({ page: 'creation', design: null })
    upsert('op-new', plan('这一条', 'B'))
    expect(view()).toMatchObject({ page: 'storyboard', design: 'op-new' })
  })

  it('外部助手直接写进来（没有这句话）：按此刻判，同一条规矩', () => {
    expect(upsert('op-1', plan('Seaside', 'A'))).toMatchObject({ open: true })
    upsert('op-2', plan('B', 'b'))
    expect(view()).toMatchObject({ page: 'storyboard', design: 'op-1' })
  })

  it('他自己点「新建方案」、点开一份：看的就是那份', () => {
    const his = state().addStoryboardDesign({ initiator: 'user', documentId: 'doc' })!
    expect(view().design).toBe(his.id)
    upsert('op-1', plan('Seaside', 'A'))
    state().openStoryboardDesign('op-1', 'doc')
    expect(view()).toEqual({ page: 'storyboard', doc: 'doc', design: 'op-1' })
    state().openStoryboardDesign('不在了', 'doc')
    expect(view().design).toBe('op-1')
  })

  it('那句话的样子不对：拒绝，不猜，也不留半份', () => {
    expect(() => upsertAgentStoryboardDesign({ projectId: 'p', documentId: 'doc', designId: 'x', plan: plan('X', 'a'), ask: { askedAt: 1 } })).toThrow()
    expect(designs()).toEqual([])
  })

  it('另一扇门：setStoryboardPlan 新建分支同一个判断', () => {
    state().setWorkspaceMode('generation')
    const agent = state().setStoryboardPlan(plan('Agent 的', 'x'), 'doc', undefined, true, 'agent')!
    expect(designs().map(design => design.id)).toEqual([agent.id])
    expect(view()).toMatchObject({ page: 'generation', design: null })
    const user = state().setStoryboardPlan(plan('用户的', 'y'), 'doc', undefined, true, 'user')!
    expect(view().design).toBe(user.id)
  })
})

describe('先写参考卡、再写镜头：整片画幅跟着第一批镜头', () => {
  const vertical = (index: number, ratio = '9:16') => ({ index, shotId: 'pending', shotKind: 'video', durationSec: 5, anchorIds: [], prompt: `第 ${index} 镜`, params: { aspect_ratio: ratio } })
  const cards = (): StoryboardPlan => ({ title: '', shots: [], anchors: [{ id: 'anchor-1', kind: 'prop', carrier: 'visual', name: '护手霜', description: '磨砂铝管' }] })
  const extend = (...subjects: unknown[]) => extendAgentStoryboardDesign({ projectId: 'p', documentId: 'doc', designId: 'op-1', subjects })

  it('三镜都是竖屏：整片就是竖屏，没有一镜算「和整片不一样」，预览也跟着竖过来', () => {
    upsert('op-1', cards())
    expect(planDefaultAspect(designs()[0].plan)).toBe('16:9')
    extend(vertical(1), vertical(2), vertical(3))
    expect([planDefaultAspect(designs()[0].plan), overriddenAspectCount(designs()[0].plan)]).toEqual(['9:16', 0])
    expect(selectPrimaryAspect(useWorkbenchStore.getState())).toBe('9:16')
  })

  it('已经有镜头了再加一镜竖的：整片不变，那一镜是例外', () => {
    upsert('op-1', cards())
    extend(vertical(1), vertical(2))
    extend(vertical(3, '16:9'))
    expect([planDefaultAspect(designs()[0].plan), overriddenAspectCount(designs()[0].plan)]).toEqual(['9:16', 1])
  })

  it('参考卡已经明确选横版时，第一批全竖也不改整片选择', () => {
    upsert('op-1', { ...cards(), aspectRatio: '16:9' })
    extend(vertical(1), vertical(2))
    expect([planDefaultAspect(designs()[0].plan), overriddenAspectCount(designs()[0].plan)]).toEqual(['16:9', 2])
  })

  it('这批镜头没说画幅、或说得不一样：整片保持原来的', () => {
    upsert('op-1', cards())
    extend(vertical(1), vertical(2, '1:1'))
    expect(planDefaultAspect(designs()[0].plan)).toBe('16:9')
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
    const reply = upsertAgentStoryboardDesign({ projectId: 'p', documentId: 'doc', designId: 'op-9', plan: bad })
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
    const draft = designs().find(d => d.id === 'op-default')!.plan
    expect(draft.aspectRatio).toBeUndefined()
    expect(storyboardProfileForKey(draft.profileKey)).toEqual(storyboardProfileForKey())
    expect(planDefaultAspect(draft)).toBe('16:9')
    expect(resolveShotParams(draft, draft.shots[0]!)).toEqual({ aspect_ratio: '16:9' })

    useWorkbenchStore.getState().setCompositionAspect('9:16')
    upsert('op-portrait', plan('Portrait', 'B'))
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
  it('全批合法时一次原子更新所有目标镜头；含坏 shotId 或非法字段时合法镜头零脏写、零落盘', () => {
    upsert('op-batch', {
      title: 'BatchPlan',
      anchors: [],
      shots: [
        { index: 1, shotId: 'shot-1', shotKind: 'video', durationSec: 8, anchorIds: [], prompt: 'Origin 1' },
        { index: 2, shotId: 'shot-2', shotKind: 'video', durationSec: 8, anchorIds: [], prompt: 'Origin 2' },
      ],
    })
    // 落盘次数看项目的存盘号：一次写 = 加一。
    const writes = () => useWorkbenchStore.getState().persistRevision
    const before = writes()

    // 反例：[合法 shot-1, 不存在的 shot-ghost, 合法 shot-2] -> 全批汇总报错且一次都不写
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
    expect(writes()).toBe(before)
    expect(designs()[0]!.plan.shots.map((s) => s.prompt)).toEqual(['Origin 1', 'Origin 2'])

    // 正例：[shot-1, shot-2] 全合法 -> 一次原子写入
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
      status: 'saved', shotIds: ['shot-1', 'shot-2'], open: false,
      changeId: expect.stringMatching(/^storyboard:v1:/),
      notice: 'Replaced shot-1 durationSec, shot-1 prompt, shot-2 durationSec, shot-2 prompt',
      savedRows: [1, 2].map(index => ({
        index, role: 'shot', shotId: 'shot-' + index, title: 'Clean ' + index, durationSec: 5,
        anchors: 0, aspect: '16:9', parameters: {}, references: 0,
        projection: { state: 'missing', fields: [] },
        written: ['durationSec', 'prompt'].map(field => ({
          target: ['shot', 'doc', 'op-batch', 'shot-' + index], field,
          coverage: 'full', stamp: expect.stringMatching(/^sha256-[0-9a-f]{64}$/),
        })),
      })),
    })
    expect(writes()).toBe(before + 1)
    expect(designs()[0]!.plan.shots.map((s) => [s.prompt, s.durationSec])).toEqual([
      ['Clean 1', 5],
      ['Clean 2', 5],
    ])
  })
})

describe('写完分镜后全片改竖', () => {
  const designId = 'draft-vertical'
  const store = useWorkbenchStore.getState
  const twoShots = (): StoryboardPlan => ({
    title: '窗前', anchors: [], shots: [1, 2].map(index => ({
      index, shotId: 'shot-' + index, shotKind: 'video', durationSec: 5, anchorIds: [], prompt: '向窗边走 ' + index,
    })),
  })
  const makeVertical = () => patchAgentStoryboardDesign({
    projectId: 'p', documentId: 'doc', designId,
    patches: [1, 2].map(index => ({ shotId: 'shot-' + index, patch: { parameters: { aspect_ratio: '9:16' } } })),
  })

  it.each(['新建空白', '起手式选回横版', '旧空白横版'] as const)('%s：保存重开再让助手写镜，未选和明选不能靠数值猜', mode => {
    const starter = store().addStoryboardDesign({ initiator: 'user', documentId: 'doc' })!
    if (mode === '旧空白横版') {
      const legacy = { title: '', anchors: [], shots: starter.plan.shots, aspectRatio: '16:9' }
      store().hydrateStoryboardDesigns({ doc: [{ ...starter, plan: legacy }] })
    } else if (mode === '起手式选回横版') {
      const portrait = setPlanDefaultAspect(starter.plan, '9:16')
      store().setStoryboardPlan(portrait, 'doc', starter.id)
      store().setStoryboardPlan(setPlanDefaultAspect(portrait, '16:9'), 'doc', starter.id)
    }
    const snapshot = JSON.stringify(readCurrentWorkbenchProjectPayload())
    restoreWorkbenchProjectPayload(normalizePayload(JSON.parse(snapshot)), 'p')
    const blank = designs()[0]!.plan
    expect(blank.aspectRatio).toBe(mode === '新建空白' ? undefined : '16:9')
    expect(isUntouchedStarterPlan(blank)).toBe(true)
    expect(upsert(designId, twoShots())).toMatchObject({ status: 'saved', savedRows: [{ aspect: '16:9' }, { aspect: '16:9' }] })
    expect(designs().map(design => design.id)).toEqual([designId])
    expect(makeVertical()).toMatchObject({ status: 'saved' })
    const expected = mode === '新建空白' ? '9:16' : '16:9'
    expect([planDefaultAspect(designs()[0]!.plan), selectPrimaryAspect(store())]).toEqual([expected, expected])
  })

  it('起手式明确选横版后直接补两镜，不能用一致的竖镜替换整片选择', () => {
    const starter = store().addStoryboardDesign({ initiator: 'user', documentId: 'doc' })!
    store().setStoryboardPlan(setPlanDefaultAspect(starter.plan, '16:9'), 'doc', starter.id)
    const subjects = twoShots().shots.map(shot => ({ ...shot, params: { aspect_ratio: '9:16' } }))
    expect(extendAgentStoryboardDesign({ projectId: 'p', documentId: 'doc', designId: starter.id, subjects })).toMatchObject({ status: 'saved' })
    const saved = designs()[0]!.plan
    expect([saved.aspectRatio, overriddenAspectCount(saved), selectPrimaryAspect(store())]).toEqual(['16:9', 2, '16:9'])
  })

  it('逐镜追加到两镜，回执和实际出图仍用项目默认，后改两镜才跟着竖过来', () => {
    const [first, second] = twoShots().shots
    expect(upsert(designId, { ...twoShots(), shots: [first!] })).toMatchObject({
      status: 'saved', savedRows: [{ shotId: 'shot-1', aspect: '16:9' }],
    })
    expect(extendAgentStoryboardDesign({ projectId: 'p', documentId: 'doc', designId, subjects: [second!] }))
      .toMatchObject({ status: 'saved', savedRows: [{ shotId: 'shot-2', aspect: '16:9' }] })
    const draft = designs()[0]!.plan
    expect(draft.shots.map(shot => resolveShotParams(draft, shot).aspect_ratio)).toEqual(['16:9', '16:9'])
    expect(makeVertical()).toMatchObject({ status: 'saved', savedRows: [{ aspect: '9:16' }, { aspect: '9:16' }] })
    expect(selectPrimaryAspect(store())).toBe('9:16')
  })

  it.each(['未指定', '保存重开', '首镜明设后追加同值', '整片明设后追加同值', '同值手选', '明定整片横版', '项目先选横版', '手调时间轴', '旧档横版'] as const)('%s：两镜均改竖后，预览、按顺序排好都尊重明确选择', async mode => {
    resetAdoptionRegistry()
    const wide = { ...twoShots(), aspectRatio: '16:9' }
    if (mode === '项目先选横版') store().setCompositionAspect('16:9')
    if (mode === '旧档横版') {
      store().hydrateStoryboardDesigns({ doc: [{
        id: designId, documentId: 'doc', title: wide.title, plan: wide, committed: false, status: 'draft',
        sourceDocumentUpdatedAt: 1, createdAt: 1, updatedAt: 1,
      }] })
    } else if (mode === '首镜明设后追加同值' || mode === '整片明设后追加同值') {
      const [first, second] = wide.shots.map(shot => ({ ...shot, params: { aspect_ratio: '16:9' } }))
      const initial = mode === '整片明设后追加同值' ? wide : twoShots()
      expect(upsert(designId, { ...initial, shots: [first!] })).toMatchObject({ status: 'saved' })
      expect(extendAgentStoryboardDesign({ projectId: 'p', documentId: 'doc', designId, subjects: [second!] }))
        .toMatchObject({ status: 'saved', savedRows: [{ shotId: 'shot-2', aspect: '16:9' }] })
      expect(patchAgentStoryboardDesign({ projectId: 'p', documentId: 'doc', designId, shotId: 'shot-1', patch: { prompt: '看向窗外' } }))
        .toMatchObject({ status: 'saved', savedRows: [{ shotId: 'shot-1', aspect: '16:9' }] })
      const draft = designs()[0]!.plan
      expect(draft.shots.map(shot => resolveShotParams(draft, shot).aspect_ratio)).toEqual(['16:9', '16:9'])
    } else {
      expect(upsert(designId, mode === '明定整片横版' ? wide : twoShots())).toMatchObject({ status: 'saved' })
    }
    if (mode === '同值手选') store().setStoryboardPlan(setPlanDefaultAspect(designs()[0]!.plan, '16:9'), 'doc', designId)
    if (mode !== '未指定') {
      const snapshot = JSON.stringify(readCurrentWorkbenchProjectPayload())
      restoreWorkbenchProjectPayload(normalizePayload(JSON.parse(snapshot)), 'p')
      expect(planDefaultAspect(designs()[0]!.plan)).toBe('16:9')
    }
    if (mode === '手调时间轴') {
      store().setCompositionAspect('16:9')
      expect(store().timeline.aspectAuthority).toBe('explicit')
    }
    expect(selectPrimaryAspect(store())).toBe('16:9')
    expect(makeVertical()).toMatchObject({ status: 'saved', shotIds: ['shot-1', 'shot-2'] })
    const saved = designs()[0]!.plan
    expect(saved.shots.map(shot => shot.params?.aspect_ratio)).toEqual(['9:16', '9:16'])
    const preview = selectPrimaryAspect(store())
    useGenerationCanvasStore.setState({ edges: [], nodes: saved.shots.map(({ index }) => ({
      id: 'video-' + index, kind: 'video', shotIndex: index, title: '镜头 ' + index, position: { x: 0, y: 0 },
      meta: { storyboardDesignId: designId, aspect_ratio: '9:16' },
      result: { id: 'take-' + index, type: 'video', url: 'portrait-' + index + '.mp4', durationSeconds: 5, createdAt: index },
    })) })
    const placed = await arrangeStoryboardToTimeline({ storyboardDesignId: designId })
    expect(placed).toMatchObject({ ok: true, placed: 2 })
    expect(placed.sent.map(clip => clip.nodeId)).toEqual(['video-1', 'video-2'])
    const expected = mode === '未指定' || mode === '保存重开' || mode === '首镜明设后追加同值' ? '9:16' : '16:9'
    expect({ preview, placed: selectPrimaryAspect(store()) }).toEqual({ preview: expected, placed: expected })
    if (mode !== '手调时间轴') expect(planDefaultAspect(saved)).toBe(expected)
    if (mode === '手调时间轴') expect(store().timeline.aspectAuthority).toBe('explicit')
  })
})
