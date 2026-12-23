import { beforeEach, describe, expect, it, vi } from 'vitest'
import { extendAgentStoryboardDesign, patchAgentStoryboardDesign, recordStoryboardDesignSeen, resetStoryboardSeenBaselinesForTest, upsertAgentStoryboardDesign } from './agentStoryboardDesign'
import { createDefaultTimeline } from '../../timeline/kernel/timelineSavedForm'
import { useWorkbenchStore } from '../../workbenchStore'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import type { StoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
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
    expect(upsert('op-1', plan('Seaside', 'A'))).toEqual({ status: 'saved', designId: 'op-1' })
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
      .toEqual({ status: 'saved', shotId: 'shot-1' })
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
    expect(reply).toEqual({ status: 'saved', designId: 'op-1', added: [{ role: 'shot', id: 'shot-2', row: 2 }, { role: 'anchor', id: 'anchor-2', title: 'Alley' }] })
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
    // 决策 3：标题缺省时与手动新建**同一套**命名。2026-09-21 那一套长出了编号
    // （`uniqueDesignTitle`：基名没被占就用基名，占了取最小可用序号），所以「一致」
    // 现在钉的是**同一条规则**：手动拿基名，紧接着的 Agent 方案拿下一个号——
    // 两行不许同名，而这个号也不是 Agent 这条路自己编出来的。
    const manual = useWorkbenchStore.getState().addStoryboardDesign({ initiator: 'user', documentId: 'doc' })!
    expect(manual.title).toBe('分镜方案')
    upsert('op-1', plan('', 'A'))
    expect(designs().find(design => design.id === 'op-1')!.title).toBe('分镜方案 2')
    // 模型给了名字就用模型的，不套编号。
    upsert('op-2', plan('海边黄昏', 'A'))
    expect(designs().find(design => design.id === 'op-2')!.title).toBe('海边黄昏')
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
    const unsavable = nan()
    useWorkbenchStore.getState().hydrateStoryboardDesigns({ doc: [{ id: 'op-9', documentId: 'doc', title: 'Bad', plan: unsavable, committed: false, status: 'draft', sourceDocumentUpdatedAt: 1, createdAt: 1, updatedAt: 1 }] })
    recordStoryboardDesignSeen('p', 'doc', 'op-9', unsavable)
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
    expect(saved).toEqual({ status: 'saved', shotIds: ['shot-1', 'shot-2'] })
    expect(spy).toHaveBeenCalledTimes(1)
    expect(designs()[0]!.plan.shots.map((s) => [s.prompt, s.durationSec])).toEqual([
      ['Clean 1', 5],
      ['Clean 2', 5],
    ])
    spy.mockRestore()
  })
})

describe('创作者刚改好的一镜，Agent 不会按旧印象盖回去（先红后绿）', () => {
  it('起草 → 创作者手改镜 1 提示词 → Agent 按旧印象改同一镜：被拒、手写仍在、回执带回当前内容；Agent 按新内容再改：写成', () => {
    upsert('op-hand-1', {
      title: '旧城早晨',
      anchors: [],
      shots: [{ index: 1, shotId: 'shot-1', shotKind: 'image', durationSec: 0, anchorIds: [], prompt: '清晨街口，侧逆光' }],
    })
    const hand = structuredClone(designs()[0]!.plan) as StoryboardPlan
    hand.shots[0]!.prompt = '创作者手写：夜里下着大雨，只留一盏路灯'
    useWorkbenchStore.getState().setStoryboardPlan(hand, 'doc', 'op-hand-1')

    const stale = patchAgentStoryboardDesign({
      projectId: 'p',
      documentId: 'doc',
      designId: 'op-hand-1',
      shotId: 'shot-1',
      patch: { prompt: '清晨街口，侧逆光，再亮一点' },
    })
    expect(stale).toMatchObject({
      status: 'stale-field',
      shotId: 'shot-1',
      changedFields: ['prompt'],
      current: expect.objectContaining({ prompt: '创作者手写：夜里下着大雨，只留一盏路灯' }),
      message: 'The creator changed prompt since you last saw it, so nothing was changed.',
    })
    expect(designs()[0]!.plan.shots[0]!.prompt).toBe('创作者手写：夜里下着大雨，只留一盏路灯')

    const adapted = patchAgentStoryboardDesign({
      projectId: 'p',
      documentId: 'doc',
      designId: 'op-hand-1',
      shotId: 'shot-1',
      patch: { prompt: '夜里下着大雨，只留一盏路灯，路面反光更柔和' },
    })
    expect(adapted).toEqual({ status: 'saved', shotId: 'shot-1' })
    expect(designs()[0]!.plan.shots[0]!.prompt).toBe('夜里下着大雨，只留一盏路灯，路面反光更柔和')
  })

  it('手改时长、Agent 改提示词：写得进，时长不变，回执提到「时长」', () => {
    upsert('op-hand-2', {
      title: 'Rain',
      anchors: [],
      shots: [{ index: 1, shotId: 'shot-1', shotKind: 'video', durationSec: 4, anchorIds: [], prompt: '雨夜街角' }],
    })
    const hand = structuredClone(designs()[0]!.plan) as StoryboardPlan
    hand.shots[0]!.durationSec = 8
    useWorkbenchStore.getState().setStoryboardPlan(hand, 'doc', 'op-hand-2')

    const reply = patchAgentStoryboardDesign({
      projectId: 'p',
      documentId: 'doc',
      designId: 'op-hand-2',
      shotId: 'shot-1',
      patch: { prompt: '雨夜街角，霓虹倒影' },
    })
    expect(reply).toMatchObject({
      status: 'saved',
      shotId: 'shot-1',
      otherChangedFields: ['durationSec'],
      otherChangedValues: { durationSec: 8 },
    })
    expect((reply as { notice?: string }).notice).toContain('The creator also changed durationSec on this shot since you last saw it; their changes were kept.')
    expect(designs()[0]!.plan.shots[0]!.prompt).toBe('雨夜街角，霓虹倒影')
    expect(designs()[0]!.plan.shots[0]!.durationSec).toBe(8)
  })

  it('同一轮连改同一镜三次（无手改）：三次都成', () => {
    upsert('op-hand-3', plan('Chain', '第 0 版'))
    for (const next of ['第 1 版', '第 2 版', '第 3 版']) {
      expect(patchAgentStoryboardDesign({
        projectId: 'p',
        documentId: 'doc',
        designId: 'op-hand-3',
        shotId: 'shot-1',
        patch: { prompt: next },
      })).toEqual({ status: 'saved', shotId: 'shot-1' })
    }
    expect(designs()[0]!.plan.shots[0]!.prompt).toBe('第 3 版')
  })

  it('外部客户端（无该会话的已见基线）：照旧能写，回执说明盖掉了什么', () => {
    upsert('op-hand-ext', plan('Ext', '桌面端原稿'))
    const reply = patchAgentStoryboardDesign({
      projectId: 'p',
      documentId: 'doc',
      designId: 'op-hand-ext',
      shotId: 'shot-1',
      patch: { prompt: '外部 MCP 改写' },
      seenSessionId: 'mcp-session:external-client',
      seenOrigin: 'external',
    })
    expect(reply).toMatchObject({
      status: 'saved',
      shotId: 'shot-1',
      overwrittenFields: ['prompt'],
    })
    expect((reply as { notice?: string }).notice).toContain('External write (no seen baseline for this session) overwrote: prompt.')
    expect(designs()[0]!.plan.shots[0]!.prompt).toBe('外部 MCP 改写')
  })

  it('P1-2 回归：setStoryboardPlan 归一化返回 saved.plan 后，基线取 saved.plan，下一轮改同一格不自拦', () => {
    upsert('op-reconcile', {
      title: 'Reconcile',
      anchors: [],
      shots: [{ index: 1, shotId: 'shot-1', shotKind: 'video', durationSec: 4, anchorIds: [], prompt: '起始' }],
    })
    const originalSetter = useWorkbenchStore.getState().setStoryboardPlan
    useWorkbenchStore.setState({
      setStoryboardPlan: (nextPlan, docId, designId, skipHistory, initiator) => {
        const reconciled = structuredClone(nextPlan) as StoryboardPlan
        // 模拟 reconcilePlanShotDurations 在保存时改写了 durationSec（例如 10 → 6）
        reconciled.shots[0]!.durationSec = 6
        return originalSetter(reconciled, docId, designId, skipHistory, initiator)
      },
    })
    try {
      expect(patchAgentStoryboardDesign({
        projectId: 'p',
        documentId: 'doc',
        designId: 'op-reconcile',
        shotId: 'shot-1',
        patch: { prompt: '一改', parameters: { duration: 10 } },
      })).toEqual({ status: 'saved', shotId: 'shot-1' })
      expect(designs()[0]!.plan.shots[0]!.durationSec).toBe(6)

      // 下一轮改同一格 durationSec：若基线错记了归一化前的 10，这里会被误判成 stale-field 自拦
      expect(patchAgentStoryboardDesign({
        projectId: 'p',
        documentId: 'doc',
        designId: 'op-reconcile',
        shotId: 'shot-1',
        patch: { parameters: { duration: 8 } },
      })).toEqual({ status: 'saved', shotId: 'shot-1' })
    } finally {
      useWorkbenchStore.setState({ setStoryboardPlan: originalSetter })
    }
  })

  it('P1-3 回归：批量 patch 含重复 shotId 且第二条改到被手改的字段时，整批拒写、零部分落盘', () => {
    upsert('op-dup-batch', {
      title: 'DupBatch',
      anchors: [],
      shots: [{ index: 1, shotId: 'shot-1', shotKind: 'video', durationSec: 4, anchorIds: [], prompt: '原提示词' }],
    })
    const hand = structuredClone(designs()[0]!.plan) as StoryboardPlan
    hand.shots[0]!.durationSec = 9
    useWorkbenchStore.getState().setStoryboardPlan(hand, 'doc', 'op-dup-batch')

    const reply = patchAgentStoryboardDesign({
      projectId: 'p',
      documentId: 'doc',
      designId: 'op-dup-batch',
      patches: [
        { shotId: 'shot-1', patch: { prompt: '不该落盘的提示词' } },
        { shotId: 'shot-1', patch: { parameters: { duration: 5 } } },
      ],
    })
    expect(reply).toMatchObject({
      status: 'batch-failed',
      failures: [
        expect.objectContaining({
          kind: 'stale-field',
          shotId: 'shot-1',
          changedFields: ['durationSec'],
        }),
      ],
    })
    expect(designs()[0]!.plan.shots[0]!.prompt).toBe('原提示词')
    expect(designs()[0]!.plan.shots[0]!.durationSec).toBe(9)
  })

  it('重启后空内存基线（unseen-in-app，即使 lease.sessionId 不是 desktop-lane）：桌面端未先读就改非空镜头必拒写并返回最新内容，二次改成功', () => {
    upsert('op-reopen', plan('Reopen', '创作者重启前手改的提示词'))
    // Simulate Nomi quitting & reopening: in-memory seen baseline store is cleared while store plan persists.
    resetStoryboardSeenBaselinesForTest()

    const first = patchAgentStoryboardDesign({
      projectId: 'p',
      documentId: 'doc',
      designId: 'op-reopen',
      shotId: 'shot-1',
      patch: { prompt: '旧印象覆盖：不该落盘' },
      // Real residentGenerationAdapterFactory leases carry a random sessionId (not DEFAULT_STORYBOARD_SEEN_SESSION).
      seenSessionId: 'session-restarted-desktop-lease',
      seenOrigin: 'in-app',
    })
    expect(first).toMatchObject({
      status: 'stale-field',
      shotId: 'shot-1',
      changedFields: ['prompt'],
      current: expect.objectContaining({ prompt: '创作者重启前手改的提示词' }),
      message: expect.stringContaining('have not read'),
    })
    expect(designs()[0]!.plan.shots[0]!.prompt).toBe('创作者重启前手改的提示词')

    // After the live content was returned and recorded as seen, the adapted write succeeds.
    const second = patchAgentStoryboardDesign({
      projectId: 'p',
      documentId: 'doc',
      designId: 'op-reopen',
      shotId: 'shot-1',
      patch: { prompt: '创作者重启前手改的提示词（已补冷暖对比）' },
      seenSessionId: 'session-restarted-desktop-lease',
      seenOrigin: 'in-app',
    })
    expect(second).toEqual({ status: 'saved', shotId: 'shot-1' })
    expect(designs()[0]!.plan.shots[0]!.prompt).toBe('创作者重启前手改的提示词（已补冷暖对比）')
  })

  it('重启后批量 patch 同样受 unseen-in-app 保护：整批拒写、零部分落盘', () => {
    upsert('op-reopen-batch', {
      title: 'ReopenBatch',
      anchors: [],
      shots: [
        { index: 1, shotId: 'shot-1', shotKind: 'image', durationSec: 0, anchorIds: [], prompt: '镜 1 原稿' },
        { index: 2, shotId: 'shot-2', shotKind: 'image', durationSec: 0, anchorIds: [], prompt: '镜 2 手改稿' },
      ],
    })
    resetStoryboardSeenBaselinesForTest()

    const reply = patchAgentStoryboardDesign({
      projectId: 'p',
      documentId: 'doc',
      designId: 'op-reopen-batch',
      patches: [
        { shotId: 'shot-1', patch: { prompt: '不该落盘 1' } },
        { shotId: 'shot-2', patch: { prompt: '不该落盘 2' } },
      ],
    })
    expect(reply).toMatchObject({
      status: 'batch-failed',
      failures: [
        expect.objectContaining({ kind: 'stale-field', shotId: 'shot-1', message: expect.stringContaining('have not read') }),
        expect.objectContaining({ kind: 'stale-field', shotId: 'shot-2', message: expect.stringContaining('have not read') }),
      ],
    })
    expect(designs()[0]!.plan.shots.map((shot) => shot.prompt)).toEqual(['镜 1 原稿', '镜 2 手改稿'])
  })
})
