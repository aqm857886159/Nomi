import { readFileSync } from 'node:fs'
import { buildMentionCandidates } from '../nodes/mentionCandidates'
import { resolveMentionReference } from '../model/canvasReferenceConnection'
import { useGenerationQueueStore } from '../runner/generationQueueStore'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { encodeMention } from '../../assets/promptMentions'
import { applyCanvasAutoReference, canvasMentionOptions, createCanvasAutoReferenceCountSelector, isReferenceTargetBusy, planCanvasAutoReference } from './canvasAutoReference'
import { useGenerationCanvasStore } from './generationCanvasStore'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { GENERATION_NODE_KINDS, generationNodeDefaultTitles, getGenerationNodeDefaultTitle } from '../model/generationNodeKinds'
import { SUPPORTED_LOCALES } from '../../../i18n'

/**
 * 画布侧自动引用调用方：与分镜同一个 owner（insertAutoMentions），绑定走手动 @ 同一条路（真边 + 能力闸 + 落槽判据）。
 * 2026-10-05 用户：「画布里面我们也可以自动引用呀」。
 */
const URL = 'nomi-local://asset/xiaozhang.png'

function source(over: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode {
  return {
    id: 'src', kind: 'image', title: '小张', categoryId: 'shots', position: { x: 0, y: 0 }, status: 'success',
    result: { id: 'r1', type: 'image', url: URL, createdAt: 1 }, ...over,
  } as GenerationCanvasNode
}

function target(over: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode {
  return {
    id: 'tgt', kind: 'video', title: '镜头', categoryId: 'shots', position: { x: 400, y: 0 }, status: 'idle',
    prompt: '小张在雨里奔跑，镜头跟拍',
    meta: { modelKey: 'seedance-2-5', modelVendor: 'kie', archetype: { id: 'seedance-2.5', modeId: 'omni' } },
    ...over,
  } as GenerationCanvasNode
}

function preview(nodes: GenerationCanvasNode[]) {
  return planCanvasAutoReference(nodes, [], 'tgt', isReferenceTargetBusy(useGenerationQueueStore.getState(), 'tgt'))
}

describe('planCanvasAutoReference', () => {
  it('提示词里写了出图节点的标题 → 标题后面补 @，走参考边', () => {
    const plans = preview([source(), target()])
    expect(plans?.links).toHaveLength(1)
    expect(plans?.prompt).toBe(`小张${encodeMention(URL)}在雨里奔跑，镜头跟拍`)
    expect(plans?.autoReferenced).toEqual(['src'])
  })

  it('存着文生视频的偏好也照样补参考（方式不写进节点，连上之后按输入现算成能收图的那种）', () => {
    const t2v = target({ meta: { modelKey: 'seedance-2-5', modelVendor: 'kie', archetype: { id: 'seedance-2.5', modeId: 't2v' } } })
    const plans = preview([source(), t2v])
    expect(plans?.links).toHaveLength(1)
    expect(plans).not.toHaveProperty('switchToModeId')
  })

  it('不碰：已出图的节点、在跑的节点、分镜方案落出来的节点、别的分区、账本里补过的', () => {
    const cases: Partial<GenerationCanvasNode>[] = [
      { result: { id: 'x', type: 'video', url: 'nomi-local://asset/x.mp4', createdAt: 1 } } as Partial<GenerationCanvasNode>,
      { status: 'success' }, { status: 'running' }, { status: 'recoverable' }, { status: 'queued' },
      { meta: { storyboardDesignId: 'd1', modelKey: 'seedance-2-5', modelVendor: 'kie' } },
      { meta: { productionRunId: 'run', productionShotId: 'shot' } },
      { categoryId: 'other' } as Partial<GenerationCanvasNode>,
      { meta: { modelKey: 'seedance-2-5', modelVendor: 'kie', archetype: { id: 'seedance-2.5', modeId: 'omni' }, autoReferenced: ['src'] } },
    ]
    for (const over of cases) expect(preview([source(), target(over)])).toBeNull()
  })

  it('标题太短或是系统默认标题 → 不当名字用', () => {
    expect(preview([source({ title: '张' }), target({ prompt: '张三在跑' })])).toBeNull()
    expect(preview([source({ title: '参考图片' }), target({ prompt: '按参考图片里的样子' })])).toBeNull()
  })

  /**
   * 2026-10-06 独立验收 V-1042：没改名的图片节点标题是「图片」，出图后把「让这张图片动起来」改成「让这张图片@动起来」，
   * 一张无关的图进了付费请求。清单从建节点用的同一个函数取（全部节点类型 × 全部界面语言），不手抄。
   */
  describe('普查：每一种节点类型的默认标题（中英）都不当名字', () => {
    const titles = [...new Set(SUPPORTED_LOCALES.flatMap((lng) => GENERATION_NODE_KINDS.map((kind) => getGenerationNodeDefaultTitle(kind, lng).trim())))]
      .filter((title) => title.length >= 2)
    it('清单不是空的，且都在 generationNodeDefaultTitles 里', () => {
      expect(titles.length).toBeGreaterThan(GENERATION_NODE_KINDS.length)
      for (const title of titles) expect(generationNodeDefaultTitles().has(title), title).toBe(true)
    })
    for (const title of titles) {
      it(`「${title}」`, () => {
        expect(preview([source({ title }), target({ prompt: `让这张${title}动起来` })])).toBeNull()
      })
    }
    it('对照：同一句话里换成用户起的名字就会补（这条普查不是空转）', () => {
      expect(preview([source({ title: '小张' }), target({ prompt: '让这张小张动起来' })])?.links).toHaveLength(1)
    })
  })

  it('真建节点不改名（工厂给的默认标题）出图 → 不补', () => {
    const created = useGenerationCanvasStore.getState()
    created.restoreSnapshot({ nodes: [target({ prompt: `让这张${getGenerationNodeDefaultTitle('image')}动起来` })], edges: [], groups: [] })
    const node = useGenerationCanvasStore.getState().addNode({ kind: 'image', categoryId: 'shots' })
    const state = useGenerationCanvasStore.getState()
    const withResult = state.nodes.map((candidate) => candidate.id === node.id ? { ...candidate, status: 'success', result: { id: 'r', type: 'image', url: URL, createdAt: 1 } } as GenerationCanvasNode : candidate)
    expect(preview(withResult)).toBeNull()
  })

  /** 名字互为前缀：「小张」出图、「小张三」不管出没出图，「小张三走进巷子」都不能变成「小张@三…」。 */
  describe('前缀名字 × 出图状态', () => {
    const XIAOZHANG3 = 'nomi-local://asset/xiaozhang3.png'
    for (const longerDone of [false, true]) {
      it(`「小张」出图、「小张三」${longerDone ? '已' : '未'}出图 → 「小张三走进巷子」不补「小张」`, () => {
        const longer = source({ id: 'src3', title: '小张三', ...(longerDone ? {} : { result: undefined, status: 'idle' }) } as Partial<GenerationCanvasNode>)
        if (longerDone) (longer as { result: unknown }).result = { id: 'r3', type: 'image', url: XIAOZHANG3, createdAt: 1 }
        const plans = preview([source(), longer, target({ prompt: '小张三走进巷子' })])
        expect(plans?.links.some(link => link.key === 'src') ?? false).toBe(false)
      })
    }
    it('「小张三」出图 → 补在「小张三」后面（不是「小张」后面）', () => {
      const longer = source({ id: 'src3', title: '小张三', result: { id: 'r3', type: 'image', url: XIAOZHANG3, createdAt: 1 } } as Partial<GenerationCanvasNode>)
      const plans = preview([source(), longer, target({ prompt: '小张三走进巷子' })])
      expect(plans?.prompt).toBe(`小张三${encodeMention(XIAOZHANG3)}走进巷子`)
    })
  })

  it('名字不在提示词里 → 不往末尾塞', () => {
    expect(preview([source(), target({ prompt: '她在雨里奔跑' })])).toBeNull()
  })
})

describe('applyCanvasAutoReference', () => {
  beforeEach(() => {
    useGenerationCanvasStore.setState({ nodes: [source(), target()], edges: [], selectedNodeIds: [] })
  })

  it('写进画布：建一条 src → tgt 的参考边、提示词补 @、账本记来源节点；再触发一次不重复', () => {
    applyCanvasAutoReference('tgt')
    const state = useGenerationCanvasStore.getState()
    expect(state.edges.filter((edge) => edge.source === 'src' && edge.target === 'tgt')).toHaveLength(1)
    const node = state.nodes.find((candidate) => candidate.id === 'tgt')!
    expect(node.prompt).toBe(`小张${encodeMention(URL)}在雨里奔跑，镜头跟拍`)
    expect((node.meta as Record<string, unknown>).autoReferenced).toEqual(['src'])
    applyCanvasAutoReference('tgt')
    expect(useGenerationCanvasStore.getState().edges).toHaveLength(1)
  })
})


it('A7: real queue entries, rather than node.status, prevent automatic reference changes', () => {
  useGenerationQueueStore.setState({ entries: [], batches: {} })
  const batchId = useGenerationQueueStore.getState().enqueueBatch([['tgt']], 'p')
  expect(target().status).toBe('idle')
  expect(preview([source(), target()])).toBeNull()
  useGenerationQueueStore.getState().markSettled(batchId, 'tgt', 'cancelled')
  expect(preview([source(), target()])?.links).toHaveLength(1)
  useGenerationQueueStore.setState({ entries: [], batches: {} })
})

it('only links the chosen target, in one undo step, then hides the action', () => {
  const other = source({ id: 'other', title: 'Rain', result: { ...source().result!, url: 'nomi-local://asset/rain.png' } })
  const chosen = target({ prompt: '小张 Rain' })
  const store = useGenerationCanvasStore
  store.getState().restoreSnapshot({ nodes: [source(), other, chosen, target({ id: 'else' })], edges: [], groups: [] })
  applyCanvasAutoReference('tgt')
  expect(store.getState().edges.map(edge => edge.target)).toEqual(['tgt', 'tgt'])
  expect(store.getState().nodes.find(node => node.id === 'tgt')?.meta?.autoReferenced).toEqual(['other', 'src'])
  expect(store.getState().nodes.find(node => node.id === 'else')?.prompt).toBe(target().prompt)
  expect(preview(store.getState().nodes)).toBeNull()
  store.getState().undo()
  expect(store.getState().edges).toHaveLength(0)
  expect(store.getState().nodes.find(node => node.id === 'tgt')?.prompt).toBe(chosen.prompt)
})

function named(id: string, title: string, x = 0): GenerationCanvasNode {
  return source({ id, title, position: { x, y: 0 }, result: { ...source().result!, id, url: `nomi-local://asset/${id}.png` } })
}

it('ranks mentioned > anchor > nearest left before the menu limit, with no duplicates', () => {
  const shot = target()
  const nodes = [shot, ...Array.from({ length: 25 }, (_, i) => named(String(i), 'Far', i)),
    named('near', 'Rain', 380), named('right', 'Sky', 401), { ...named('hero', 'Hero', 510), kind: 'character' as const }, source()]
  const items = buildMentionCandidates({ target: shot, nodes, edges: [], libraryAssets: [], currentLabel: String, query: '', limit: Infinity })
  const { options } = canvasMentionOptions(shot, nodes, [], items)
  expect(options.slice(0, 3).map(item => item.sourceNodeId)).toEqual(['src', 'hero', 'near'])
  expect(options.filter(item => 'reason' in item).map(item => item.reason)).toEqual(['mentionInPrompt', 'mentionAnchor', 'mentionNearby'])
  expect(new Set(options.map(item => item.key)).size).toBe(items.length)
})

it('English requires a whole word and existing incoming edges exclude matches', () => {
  const rain = named('rain', 'Rain')
  expect(preview([rain, target({ prompt: 'Rainbow' })])).toBeNull()
  const shot = target({ prompt: 'Rain, Rain!' })
  expect(preview([rain, shot])?.links).toHaveLength(1)
  expect(planCanvasAutoReference([rain, shot], [{ id: 'e', source: rain.id, target: shot.id }], shot.id, false)).toBeNull()
})

it('refuses frame conflicts and counts only the remaining real slots', () => {
  const shot = target({ meta: { archetype: { id: 'seedance-2', modeId: 'omni' } }, prompt: '小张 Rain' })
  const refs = Array.from({ length: 20 }, (_, i) => named('ref' + i, 'Plate'))
  const nodes = [source(), named('rain', 'Rain'), shot, ...refs]
  const frame = [{ id: 'frame', source: refs[0]!.id, target: shot.id, mode: 'first_frame' as const }]
  expect(resolveMentionReference(shot, nodes, frame, 'image')).toMatchObject({ reason: 'blocked_by_frame_edges' })
  expect(planCanvasAutoReference(nodes, frame, shot.id, false)).toBeNull()
  const edges = refs.map(node => ({ id: node.id, source: node.id, target: shot.id, mode: 'reference' as const }))
  const max = edges.findIndex((_, i) => !resolveMentionReference(shot, nodes, edges.slice(0, i), 'image').ok)
  expect(max).toBeGreaterThan(0)
  expect(resolveMentionReference(shot, nodes, edges.slice(0, max), 'image')).toMatchObject({ reason: 'full' })
  expect(planCanvasAutoReference(nodes, edges.slice(0, max), shot.id, false)).toBeNull()
  expect(planCanvasAutoReference(nodes, edges.slice(0, max - 1), shot.id, false)?.links).toHaveLength(1)
})

it('rolls the whole gesture back when the second edge fails to land', () => {
  const store = useGenerationCanvasStore
  const connectNodes = store.getState().connectNodes
  const shot = target({ prompt: '小张 Rain' })
  const nodes = [source(), named('rain', 'Rain'), shot]
  let attempts = 0
  store.setState({ nodes, edges: [], connectNodes(...args) { if (++attempts === 1) connectNodes(...args) } })
  try {
    applyCanvasAutoReference(shot.id)
    expect(attempts).toBe(2)
    expect(store.getState().edges).toEqual([])
    expect(store.getState().nodes.find(node => node.id === shot.id)).toMatchObject(shot)
  } finally { store.setState({ connectNodes }) }
})

it('does not mount a background auto-reference subscription', () => {
  expect(readFileSync(new globalThis.URL('../../NomiStudioApp.tsx', import.meta.url), 'utf8')).not.toContain('initCanvasAutoReferenceBridge')
})

it('caches generationNodeDefaultTitles across calls', () => {
  expect(generationNodeDefaultTitles()).toBe(generationNodeDefaultTitles())
})

it('skips replanning on unrelated drags, progress ticks, and unrelated edges', () => {
  const planner = vi.fn(planCanvasAutoReference)
  const src = source()
  const other = named('other', '路人', 120)
  const shot = target({ prompt: '小张 在雨里' })
  const selector = createCanvasAutoReferenceCountSelector(shot.id, false, planner)

  expect(selector({ nodes: [src, other, shot], edges: [] })).toBe(1)
  expect(planner).toHaveBeenCalledTimes(1)

  // Unrelated node dragged + progress/status update + target dragged + unrelated edge added
  const movedOther = { ...other, position: { x: 240, y: 80 }, status: 'running' as const, meta: { progress: 0.4 } }
  const movedShot = { ...shot, position: { x: 640, y: 120 } }
  const unrelatedEdge = { id: 'e-other', source: src.id, target: other.id, mode: 'reference' as const }
  expect(selector({ nodes: [src, movedOther, movedShot], edges: [unrelatedEdge] })).toBe(1)
  expect(planner).toHaveBeenCalledTimes(1)

  // Relevant changes still recompute immediately: source renamed, incoming edge added, prompt edited
  const renamedSrc = { ...src, title: '老王' }
  expect(selector({ nodes: [renamedSrc, movedOther, movedShot], edges: [unrelatedEdge] })).toBe(0)
  expect(planner).toHaveBeenCalledTimes(2)

  const editedShot = { ...movedShot, prompt: '老王 在雨里' }
  expect(selector({ nodes: [renamedSrc, movedOther, editedShot], edges: [unrelatedEdge] })).toBe(1)
  expect(planner).toHaveBeenCalledTimes(3)

  const incomingEdge = { id: 'e-in', source: renamedSrc.id, target: editedShot.id, mode: 'reference' as const }
  expect(selector({ nodes: [renamedSrc, movedOther, editedShot], edges: [unrelatedEdge, incomingEdge] })).toBe(0)
  expect(planner).toHaveBeenCalledTimes(4)
})
