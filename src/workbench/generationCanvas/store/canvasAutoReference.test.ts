import { readFileSync } from 'node:fs'
import { buildMentionCandidates } from '../nodes/mentionCandidates'
import { resolveMentionReference } from '../model/canvasReferenceConnection'
import { useGenerationQueueStore } from '../runner/generationQueueStore'
import { describe, expect, it } from 'vitest'
import { encodeMention } from '../../assets/promptMentions'
import { promptDoc } from '../../assets/promptDoc.testkit'
import { promptReferenceOffer } from '../../assets/promptReferenceOffer'
import { applyCanvasAutoReference, CANVAS_AUTO_REFERENCED_META_KEY, canvasCallSheet, canvasMentionOptions, disconnectByHand, isReferenceTargetBusy, promptPatch, withDismissedReferences } from './canvasAutoReference'
import { useGenerationCanvasStore } from './generationCanvasStore'
import { removeFromArray } from '../nodes/controls/referenceWrites'
import { applyCanvasToolCall } from '../agent/applyCanvasToolCall'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { GENERATION_NODE_KINDS, generationNodeDefaultTitles, getGenerationNodeDefaultTitle } from '../model/generationNodeKinds'
import { SUPPORTED_LOCALES } from '../../../i18n'
import { priceRequest } from '../spend/useNodePricePreview'
import { runCatalogGenerationTask } from '../runner/catalogTaskActions'
import type { TaskRequestDto } from '../../api/taskApi'

/**
 * 写到名字按 Tab 就连上，画布这一侧：这张卡的字里现在叫得到谁、连得上几张；连上走手动 @ 同一条路（真边 + 能力闸 + 落槽判据）。
 * 不按 Tab 什么都不写（2026-12-26 用户拍板；之前是 2026-10-06 的「名字写到就补」和 2026-12-23 的方案 B）。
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

/** 字早写好的那张卡，末尾那颗标签会连上谁（来源卡 id，按写到的先后）。 */
function called(nodes: GenerationCanvasNode[], edges: GenerationCanvasEdge[] = [], busy = false): string[] {
  const sheet = canvasCallSheet(nodes, edges, 'tgt', busy)
  const prompt = nodes.find(node => node.id === 'tgt')?.prompt ?? ''
  const offer = sheet && promptReferenceOffer({ doc: promptDoc(prompt), caret: null, whole: true, skipped: new Set() }, { ...sheet, shot: '' })
  return offer && offer.kind !== 'full' ? offer.picks.map(pick => pick.image.key) : []
}

function named(id: string, title: string, x = 0): GenerationCanvasNode {
  return source({ id, title, position: { x, y: 0 }, result: { ...source().result!, id, url: `nomi-local://asset/${id}.png` } })
}

describe('叫得到谁', () => {
  it('字里写了出图卡的名字', () => { expect(called([source(), target()])).toEqual(['src']) })

  it('存着文生视频的偏好也照样叫得到（方式不写进节点，连上之后按输入现算成能收图的那种）', () => {
    expect(called([source(), target({ meta: { modelKey: 'seedance-2-5', modelVendor: 'kie', archetype: { id: 'seedance-2.5', modeId: 't2v' } } })])).toEqual(['src'])
  })

  /** 2026-12-26 拍板：不看分区、分镜落下来的卡也给。以前这几种一律不碰，因为那时是自动补；现在他按了 Tab 才写。 */
  it('别的分区、分镜落下来的、出过图的卡：照样给', () => {
    const cases: Partial<GenerationCanvasNode>[] = [
      { categoryId: 'other' } as Partial<GenerationCanvasNode>,
      { meta: { storyboardDesignId: 'd1', modelKey: 'seedance-2-5', modelVendor: 'kie', archetype: { id: 'seedance-2.5', modeId: 'omni' } } },
      { status: 'success', result: { id: 'x', type: 'video', url: 'nomi-local://asset/x.mp4', createdAt: 1 } } as Partial<GenerationCanvasNode>,
    ]
    for (const over of cases) expect(called([source(), target(over)]), JSON.stringify(over)).toEqual(['src'])
  })

  it('排队、在跑、可找回：不给', () => {
    for (const status of ['running', 'recoverable', 'queued'] as const) expect(called([source(), target({ status })]), status).toEqual([])
    useGenerationQueueStore.setState({ entries: [], batches: {} })
    const queue = useGenerationQueueStore.getState
    const batchId = queue().enqueueBatch([['tgt']], 'p')
    expect(target().status).toBe('idle')
    expect(called([source(), target()], [], isReferenceTargetBusy(queue(), 'tgt'))).toEqual([])
    queue().markSettled(batchId, 'tgt', 'cancelled')
    expect(called([source(), target()], [], isReferenceTargetBusy(queue(), 'tgt'))).toEqual(['src'])
    useGenerationQueueStore.setState({ entries: [], batches: {} })
  })

  it('卡名只认分隔号前那一截', () => {
    expect(called([source({ title: '小张 · 定妆' }), target()])).toEqual(['src'])
    expect(called([source({ title: '图片 · 定妆' }), target({ prompt: '让这张图片动起来' })])).toEqual([])
  })

  it('标题太短或是系统默认标题 → 不当名字用', () => {
    expect(called([source({ title: '张' }), target({ prompt: '张三在跑' })])).toEqual([])
    expect(called([source({ title: '参考图片' }), target({ prompt: '按参考图片里的样子' })])).toEqual([])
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
        expect(called([source({ title }), target({ prompt: `让这张${title}动起来` })])).toEqual([])
      })
    }
    it('对照：同一句话里换成用户起的名字就叫得到（这条普查不是空转）', () => {
      expect(called([source({ title: '小张' }), target({ prompt: '让这张小张动起来' })])).toEqual(['src'])
    })
  })

  it('真建节点不改名（工厂给的默认标题）出图 → 叫不到', () => {
    const created = useGenerationCanvasStore.getState()
    created.restoreSnapshot({ nodes: [target({ prompt: `让这张${getGenerationNodeDefaultTitle('image')}动起来` })], edges: [], groups: [] })
    const node = useGenerationCanvasStore.getState().addNode({ kind: 'image', categoryId: 'shots' })
    const state = useGenerationCanvasStore.getState()
    const withResult = state.nodes.map((candidate) => candidate.id === node.id ? { ...candidate, status: 'success', result: { id: 'r', type: 'image', url: URL, createdAt: 1 } } as GenerationCanvasNode : candidate)
    expect(called(withResult)).toEqual([])
  })

  /** 名字互为前缀：「小张」出图、「小张三」不管出没出图，「小张三走进巷子」都不能连到「小张」。 */
  it.each([false, true])('「小张三走进巷子」不叫「小张」（「小张三」出图：%s）', (longerDone) => {
    const longer = longerDone ? named('src3', '小张三') : source({ id: 'src3', title: '小张三', result: undefined, status: 'idle' })
    expect(called([source(), longer, target({ prompt: '小张三走进巷子' })])).toEqual(longerDone ? ['src3'] : [])
  })

  it('名字不在字里 → 没有', () => { expect(called([source(), target({ prompt: '她在雨里奔跑' })])).toEqual([]) })

  it('English requires a whole word and an image already linked is not offered again', () => {
    const rain = named('rain', 'Rain')
    expect(called([rain, target({ prompt: 'Rainbow' })])).toEqual([])
    const shot = target({ prompt: 'Rain, Rain!' })
    expect(called([rain, shot])).toEqual(['rain'])
    expect(called([rain, shot], [{ id: 'e', source: rain.id, target: shot.id }])).toEqual([])
  })

  it('refuses frame conflicts and counts only the remaining real slots', () => {
    const shot = target({ meta: { archetype: { id: 'seedance-2', modeId: 'omni' } }, prompt: '小张 Rain' })
    const refs = Array.from({ length: 20 }, (_, i) => named('ref' + i, 'Plate'))
    const nodes = [source(), named('rain', 'Rain'), shot, ...refs]
    const frame = [{ id: 'frame', source: refs[0]!.id, target: shot.id, mode: 'first_frame' as const }]
    expect(resolveMentionReference(shot, nodes, frame, 'image')).toMatchObject({ reason: 'blocked_by_frame_edges' })
    expect(called(nodes, frame)).toEqual([])
    const edges = refs.map(node => ({ id: node.id, source: node.id, target: shot.id, mode: 'reference' as const }))
    const max = edges.findIndex((_, i) => !resolveMentionReference(shot, nodes, edges.slice(0, i), 'image').ok)
    expect(max).toBeGreaterThan(0)
    expect(resolveMentionReference(shot, nodes, edges.slice(0, max), 'image')).toMatchObject({ reason: 'full' })
    expect(called(nodes, edges.slice(0, max))).toEqual([])
    expect(canvasCallSheet(nodes, edges.slice(0, max), 'tgt', false)).toMatchObject({ full: max })
    expect(called(nodes, edges.slice(0, max - 1))).toEqual(['src'])
  })
})

describe('同名的两张图', () => {
  const early = named('early', '小张 · 定妆')
  const rainy = named('rainy', '小张 · 雨夜')
  const shotAt = (id: string, shotIndex: number) => target({ id, shotIndex })
  const link = (from: string, to: string): GenerationCanvasEdge => ({ id: `${from}-${to}`, source: from, target: to, mode: 'reference' })
  const images = (nodes: GenerationCanvasNode[], edges: GenerationCanvasEdge[] = []) => canvasCallSheet(nodes, edges, 'tgt', false)!.images('小张').map(image => image.key)

  it('只连一张：上一镜用的那张；两张都在名单里，好换', () => {
    const nodes = [early, rainy, shotAt('s1', 1), shotAt('s2', 2), target({ shotIndex: 3 }), shotAt('s4', 4)]
    expect(called(nodes)).toEqual(['early'])
    expect(images(nodes, [link('early', 's1'), link('rainy', 's2'), link('early', 's4')])).toEqual(['rainy', 'early'])
    expect(images(nodes, [link('rainy', 's1')])).toEqual(['rainy', 'early'])
    expect(images(nodes, [link('rainy', 's4')])).toEqual(['early', 'rainy'])
  })
  it('拖进来的文件名去掉后缀才重名：一样算同名的两张，不悄悄挑一张', () => {
    const files = [named('jpg', '小张.jpg'), named('png', '小张.PNG'), target()]
    expect(called(files)).toEqual(['jpg'])
    expect(images(files)).toEqual(['jpg', 'png'])
  })
  it('这张卡已经连着其中一张，就是它', () => { expect(images([early, rainy, target()], [link('rainy', 'tgt')])).toEqual(['rainy', 'early']) })
  it('没出图的那张不挡着出了图的那张', () => {
    expect(called([source({ id: 'draft', title: '小张', result: undefined, status: 'idle' }), rainy, target()])).toEqual(['rainy'])
  })
})

describe('他删过的', () => {
  const node = target()
  const nodes = [source(), named('lin', '林夏'), node]
  const dismissed = target({ meta: withDismissedReferences(node, nodes, [URL]) })

  it('记下来，名字还在就不再提；别的照提', () => {
    expect(dismissed.meta?.[CANVAS_AUTO_REFERENCED_META_KEY]).toEqual(['src'])
    expect(called([source(), named('lin', '林夏'), { ...dismissed, prompt: '小张看着林夏' }])).toEqual(['lin'])
  })
  it('改别的字，账还在；名字删了，账清掉，再写还提', () => {
    expect(promptPatch(dismissed, nodes, '小张停下来')).toEqual({ prompt: '小张停下来' })
    const cleared = { ...dismissed, ...promptPatch(dismissed, nodes, '在雨里奔跑') }
    expect(cleared.meta?.[CANVAS_AUTO_REFERENCED_META_KEY]).toEqual([])
    expect(called([source(), { ...cleared, prompt: '小张在雨里奔跑' }])).toEqual(['src'])
  })
  it('助手把整段换掉：账全清，名字还在也能再提', () => {
    expect(called([source(), { ...dismissed, ...promptPatch(dismissed, nodes, '小张在桥上', true) }])).toEqual(['src'])
  })
  it('老项目那份账（自动连过的）读法一样：头像被删掉的不再提', () => {
    expect(called([source(), target({ meta: { ...node.meta, autoReferenced: ['src'] } })])).toEqual([])
  })
  it('他后来自己又连回来的：线在，头像照样能补', () => {
    expect(canvasCallSheet([source(), dismissed], [{ id: 'e', source: 'src', target: 'tgt', mode: 'reference' }], 'tgt', false)!.images('小张')).toMatchObject([{ key: 'src', linked: true }])
  })
  it('没删过，meta 一个字节都不动', () => {
    expect(withDismissedReferences(node, nodes, ['nomi-local://asset/别的.png'])).toBe(node.meta)
    expect(promptPatch(node, nodes, '随便')).toEqual({ prompt: '随便' })
  })
})

describe('连上', () => {
  const store = useGenerationCanvasStore
  const images = () => { const sheet = canvasCallSheet(store.getState().nodes, store.getState().edges, 'tgt', false)!; return sheet.names.flatMap(name => sheet.images(name)[0] ?? []) }

  it('建参考边，交回第几张；字不归它写；再来一次不重复', () => {
    store.getState().restoreSnapshot({ nodes: [source(), named('rain', 'Rain'), target({ prompt: '小张 Rain' }), target({ id: 'else' })], edges: [], groups: [] })
    expect(applyCanvasAutoReference('tgt', images())).toEqual([{ url: URL, index: 1 }, { url: 'nomi-local://asset/rain.png', index: 2 }])
    expect(store.getState().edges.map(edge => [edge.source, edge.target])).toEqual([['src', 'tgt'], ['rain', 'tgt']])
    expect(store.getState().nodes.find(node => node.id === 'tgt')?.prompt).toBe('小张 Rain')
    expect(images().every(image => image.linked)).toBe(true)
    expect(applyCanvasAutoReference('tgt', images())).toHaveLength(2)
    expect(store.getState().edges).toHaveLength(2)
  })

  it('跨分区真连得上', () => {
    store.getState().restoreSnapshot({ nodes: [{ ...source(), categoryId: 'cast' } as GenerationCanvasNode, target()], edges: [], groups: [] })
    expect(applyCanvasAutoReference('tgt', images())).toHaveLength(1)
    expect(store.getState().edges).toHaveLength(1)
  })
})

describe('报的价就是发出去的那份', () => {
  const store = useGenerationCanvasStore
  const card = () => store.getState().nodes.find(node => node.id === 'tgt')!
  const graph = () => ({ nodes: store.getState().nodes, edges: store.getState().edges })
  /** 点发送真交给供应商的那一份（到交出去为止，不真发）。 */
  async function sent(): Promise<TaskRequestDto> {
    let request: TaskRequestDto | undefined
    await runCatalogGenerationTask(card(), {
      projectTarget: { projectId: 'p', immutableProjectUuid: '11111111-1111-4111-8111-111111111111', projectGeneration: 1 },
      referenceContext: graph(),
      runTask: async (_vendor, input) => { request = input; throw new Error('到这里为止') },
    }).catch(() => undefined)
    return request!
  }
  const pictures = (request: TaskRequestDto) => ['src', 'rain'].filter(id => JSON.stringify(request.extras).includes(id === 'src' ? URL : `nomi-local://asset/${id}.png`))

  it('没连、连上两张、删掉一张，三步都一样；删掉的那张不再发', async () => {
    store.getState().restoreSnapshot({ nodes: [source(), named('rain', '雨棚'), target({ prompt: '小张走到雨棚下' })], edges: [], groups: [] })
    const seen: string[][] = []
    const compare = async () => {
      const priced = priceRequest(card(), graph())!.request
      const real = await sent()
      expect({ kind: real.kind, extras: real.extras }).toEqual({ kind: priced.kind, extras: priced.extras })
      seen.push(pictures(real))
    }
    await compare()
    const sheet = canvasCallSheet(store.getState().nodes, store.getState().edges, 'tgt', false)!
    applyCanvasAutoReference('tgt', sheet.names.map(name => sheet.images(name)[0]!))
    await compare()
    disconnectByHand([store.getState().edges.find(edge => edge.source === 'src')!.id])
    await compare()
    expect(seen).toEqual([[], ['src', 'rain'], ['rain']])
  })
})

describe('反过来：线、格子没了，字里的头像也没', () => {
  const store = useGenerationCanvasStore
  const LIN = 'nomi-local://asset/lin.png'
  const now = () => store.getState().nodes.find(node => node.id === 'tgt')!
  const reoffered = () => called(store.getState().nodes, store.getState().edges)
  const open = (prompt: string, over: Partial<GenerationCanvasNode> = {}) => {
    store.getState().restoreSnapshot({ nodes: [source(), named('lin', '林夏'), target({ prompt, ...over })], edges: [], groups: [] })
    for (const id of ['src', 'lin']) store.getState().connectNodes(id, 'tgt', 'reference')
    return store.getState().edges.find(edge => edge.source === 'src')!.id
  }
  const written = `小张${encodeMention(URL)}看着林夏${encodeMention(LIN)}`

  it('他删掉一条线：那张的头像没，字还在，别的不动，也不再提；⌘Z 一次全回来', () => {
    const edge = open(written)
    const before = { ...now() }
    disconnectByHand([edge])
    expect(now().prompt).toBe(`小张看着林夏${encodeMention(LIN)}`)
    expect(store.getState().edges.map(item => item.source)).toEqual(['lin'])
    expect(reoffered()).toEqual([])
    store.getState().undo()
    expect(now()).toMatchObject({ prompt: before.prompt, meta: before.meta })
    expect(store.getState().edges.map(item => item.source)).toEqual(['src', 'lin'])
  })
  it('一次框选删两条线，也是一步', () => {
    open(written)
    disconnectByHand(store.getState().edges.map(edge => edge.id))
    expect(now().prompt).toBe('小张看着林夏')
    store.getState().undo()
    expect(now().prompt).toBe(written)
    expect(store.getState().edges).toHaveLength(2)
  })
  it('叉掉参考那一排的格子：和删线一样', () => {
    open(written)
    removeFromArray({
      node: now(), archMode: null, latestNode: () => now(), updateNode: store.getState().updateNode,
      getLatestMeta: () => now().meta ?? {}, storeDisconnectEdge: store.getState().disconnectEdge,
    }, 'referenceImageUrls', 0)
    expect(now().prompt).toBe(`小张看着林夏${encodeMention(LIN)}`)
    expect(reoffered()).toEqual([])
  })
  it.each([
    ['同一张来源卡连着「参考」和「角色参考」两条', 'src'],
    ['同一张图的复制卡也连着', 'twin'],
  ])('%s：那一排叉一次，图就没了；⌘Z 一次全回来', (_, second) => {
    const line = (id: string, from: string, mode: GenerationCanvasEdge['mode'], order: number) => ({ id, source: from, target: 'tgt', mode, order }) as GenerationCanvasEdge
    const edges = [line('e1', 'src', 'reference', 0), line('e2', 'lin', 'reference', 1), line('e3', second, 'character_ref', 2)]
    store.getState().restoreSnapshot({ nodes: [source(), source({ id: 'twin' }), named('lin', '林夏'), target({ prompt: written })], edges, groups: [] })
    removeFromArray({
      node: now(), archMode: null, latestNode: () => now(), updateNode: store.getState().updateNode,
      getLatestMeta: () => now().meta ?? {}, storeDisconnectEdge: store.getState().disconnectEdge,
    }, 'referenceImageUrls', 0)
    expect(store.getState().edges.map(item => item.id)).toEqual(['e2'])
    expect(now().prompt).toBe(`小张看着林夏${encodeMention(LIN)}`)
    store.getState().undo()
    expect(store.getState().edges.map(item => item.id)).toEqual(['e1', 'e2', 'e3'])
    expect(now().prompt).toBe(written)
  })
  it('字里没写它的名字：删了线不记账，以后写到照样提', () => {
    disconnectByHand([open('在雨里奔跑')])
    expect(now().meta?.[CANVAS_AUTO_REFERENCED_META_KEY]).toBeUndefined()
    store.getState().updateNode('tgt', promptPatch(now(), store.getState().nodes, '小张在雨里奔跑'))
    expect(reoffered()).toEqual(['src'])
  })
  it('没有头像的线（拖线、老项目）：删它，字一个不动', () => {
    disconnectByHand([open('小张  在雨里 ，奔跑')])
    expect(now().prompt).toBe('小张  在雨里 ，奔跑')
  })
  it('助手把整段换掉：线一条不断；他以前删过的，写到名字又会提', async () => {
    disconnectByHand([open(written)])
    expect(reoffered()).toEqual([])
    await applyCanvasToolCall('set_node_prompt', { nodeId: 'tgt', prompt: '小张在桥上' })
    expect(now().prompt).toBe('小张在桥上')
    expect(store.getState().edges.map(item => item.source)).toEqual(['lin'])
    expect(reoffered()).toEqual(['src'])
  })
})

it('ranks mentioned > anchor > nearest left before the menu limit, with no duplicates', () => {
  const shot = target()
  const nodes = [shot, ...Array.from({ length: 25 }, (_, i) => named(String(i), 'Far', i)),
    named('near', 'Rain', 380), named('right', 'Sky', 401), { ...named('hero', 'Hero', 510), kind: 'character' as const }, source()]
  const items = buildMentionCandidates({ target: shot, nodes, edges: [], libraryAssets: [], currentLabel: String, query: '', limit: Infinity })
  const { options } = canvasMentionOptions(shot, nodes, [], items)
  expect(options.slice(0, 3).map(item => item.sourceNodeId)).toEqual(['src', 'hero', 'near'])
  expect(options.map(item => item.role).filter(Boolean)).toEqual(['character'])
  expect(new Set(options.map(item => item.key)).size).toBe(items.length)
})

it('does not mount a background auto-reference subscription', () => {
  expect(readFileSync(new globalThis.URL('../../NomiStudioApp.tsx', import.meta.url), 'utf8')).not.toContain('initCanvasAutoReferenceBridge')
})

it('caches generationNodeDefaultTitles across calls', () => {
  expect(generationNodeDefaultTitles()).toBe(generationNodeDefaultTitles())
})
