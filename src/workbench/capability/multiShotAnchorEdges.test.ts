import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../project/projectSessionTestHarness'
import { materializeShots, type MaterializeShotInput } from './multiShotCanvasLanding'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { resetClientIdRegistry } from '../generationCanvas/agent/applyCanvasToolCall'
import { isVisualAnchorNode } from '../generationCanvas/model/anchorBibleKeys'
import { encodeMention } from '../assets/promptMentions'
import { applyCanvasAutoReference, canvasCallSheet, CANVAS_AUTO_REFERENCED_META_KEY } from '../generationCanvas/store/canvasAutoReference'
import { CANDIDATE_META_KEYS } from '../generationCanvas/agent/candidateNodeMeta'

// PR-0「锚 → 视频」落地的免费测试：角色 / 场景 / 道具三种锚能落、能回绑、能跟随（验收 #10），
// 落地后画布上有边（#5 的前半、#8），改稿按指纹加 / 拆 / 不动（#9、#28），文本锚 / 未知 id 不连（#6），老节点不被补边（#11）。
const OP = 'canvas-landing:anchor-edges'
const state = () => useGenerationCanvasStore.getState()
const anchor = (shotId: string, anchorKind: 'character' | 'scene' | 'prop', prompt: string): MaterializeShotInput => ({
  shotId, role: 'anchor', kind: 'image', anchorKind, prompt, candidate: { candidateId: `c-${shotId}`, revision: 1 },
})
const video = (shotId: string, anchorIds: string[] | undefined, revision = 1): MaterializeShotInput => ({
  shotId, role: 'shot', kind: 'video', prompt: '缓推', ...(anchorIds ? { anchorIds } : {}), candidate: { candidateId: `c-${shotId}`, revision },
})
const THREE = [anchor('a-char', 'character', '老渔夫'), anchor('a-scene', 'scene', '雾港'), anchor('a-prop', 'prop', '旧渔灯')]
const nodeOf = (landed: Awaited<ReturnType<typeof materializeShots>>, shotId: string) => state().nodes.find((n) => n.id === landed.bindings.find((b) => b.shotId === shotId)!.nodeId)!

let harness: ProjectSessionTestHarness
beforeEach(async () => {
  harness = createProjectSessionTestHarness()
  await harness.open('project-a')
  resetClientIdRegistry()
  state().restoreSnapshot({ nodes: [], edges: [], groups: [] })
})
afterEach(() => harness.dispose())

describe('#10 三种锚落成视觉锚节点、能回绑、能跟随', () => {
  it('角色 / 场景落成各自的节点种类，道具落成带 anchorKind:prop 的图片节点；三种都过冻结门的视觉锚判定', async () => {
    const landed = await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots: [...THREE, video('s-1', ['a-char', 'a-scene', 'a-prop'])] })
    expect(nodeOf(landed, 'a-char').kind).toBe('character')
    expect(nodeOf(landed, 'a-scene').kind).toBe('scene')
    const prop = nodeOf(landed, 'a-prop')
    expect(prop.kind).toBe('image')
    expect((prop.meta as Record<string, unknown>).anchorKind).toBe('prop')
    for (const shotId of ['a-char', 'a-scene', 'a-prop']) expect(isVisualAnchorNode(nodeOf(landed, shotId)), shotId).toBe(true)
  })

  it('结果回绑、改稿后再跟随一遍：三个锚拿到各自的图，边一条不丢也不重', async () => {
    const shots = [...THREE, video('s-1', ['a-char', 'a-scene', 'a-prop'])]
    const landed = await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots })
    const edgesBefore = state().edges.length
    const withResults = shots.map((s) => s.role === 'anchor' ? { ...s, results: [{ id: `r-${s.shotId}`, type: 'image' as const, url: `nomi-local://t/${s.shotId}.png`, createdAt: 1 }] } : s)
    await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots: withResults })
    const revised = withResults.map((s) => ({ ...s, prompt: `${s.prompt}·改`, candidate: { ...s.candidate!, revision: 2 } }))
    await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots: revised })
    for (const shotId of ['a-char', 'a-scene', 'a-prop']) expect(nodeOf(landed, shotId).result?.url, shotId).toContain(shotId)
    expect(state().edges.length).toBe(edgesBefore)
  })
})

describe('#5/#8 落地后画布上有「锚 → 视频」的边', () => {
  it('每个被引用的视觉锚到视频各一条边；回报的 anchorEdges 与画布一致', async () => {
    const landed = await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots: [...THREE, video('s-1', ['a-char', 'a-scene', 'a-prop'])] })
    const target = nodeOf(landed, 's-1').id
    const sources = state().edges.filter((e) => e.target === target).map((e) => e.source).sort()
    expect(sources).toEqual(['a-char', 'a-scene', 'a-prop'].map((s) => nodeOf(landed, s).id).sort())
    expect(landed.anchorEdges.map((e) => e.source).sort()).toEqual(sources)
  })

  it('没有锚依赖的视频一条边也不连（无锚不变）', async () => {
    const landed = await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots: [...THREE, video('s-1', undefined)] })
    expect(state().edges).toEqual([])
    expect(landed.anchorEdges).toEqual([])
  })

  it('幂等重放（revision 没变）不增不减，也不把创作者删掉的边补回来', async () => {
    const shots = [...THREE, video('s-1', ['a-char'])]
    const landed = await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots })
    const edge = state().edges[0]!
    state().disconnectEdge(edge.id)
    await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots })
    expect(state().edges).toEqual([])
    expect(landed.anchorEdges).toHaveLength(1)
  })
})

describe('每镜的静帧（起草时写了首帧提示词）', () => {
  it('落成一张图，跟着那一镜叫名字：人物 → 静帧 → 视频连上，不当定妆卡、不占镜号', async () => {
    const still: MaterializeShotInput = { shotId: 's-1-frame', role: 'anchor', kind: 'image', anchorKind: 'frame', anchorIds: ['a-char'], prompt: '竖幅特写', candidate: { candidateId: 'c-still', revision: 1 } }
    const landed = await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots: [anchor('a-char', 'character', '老叮'), { ...video('s-1', ['s-1-frame', 'a-char']), title: '老叮登场' }, still] })
    const [person, frame, shot] = ['a-char', 's-1-frame', 's-1'].map((id) => nodeOf(landed, id)) as [ReturnType<typeof nodeOf>, ReturnType<typeof nodeOf>, ReturnType<typeof nodeOf>]
    expect(frame.kind).toBe('image')
    expect(frame.title).toContain('老叮登场')
    expect(isVisualAnchorNode(frame)).toBe(false)
    const pairs = state().edges.map((edge) => [edge.source, edge.target])
    expect(pairs).toHaveLength(3)
    expect(pairs).toEqual(expect.arrayContaining([[person.id, frame.id], [frame.id, shot.id], [person.id, shot.id]]))
    expect(frame.meta?.referenceSheet).toBe(true)
  })
})

describe('#6 文本锚、没落成节点的锚、未知锚 id 不连', () => {
  it('锚 id 指向不存在的镜头 / 不是视觉锚的镜头：不连、不抛', async () => {
    const textAnchor: MaterializeShotInput = { shotId: 'a-style', role: 'anchor', kind: 'image', prompt: '胶片质感', candidate: { candidateId: 'c-style', revision: 1 } }
    const landed = await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots: [anchor('a-char', 'character', '老渔夫'), textAnchor, video('s-1', ['a-char', 'a-style', 'ghost'])] })
    const target = nodeOf(landed, 's-1').id
    expect(state().edges.filter((e) => e.target === target).map((e) => e.source)).toEqual([nodeOf(landed, 'a-char').id])
  })
})

describe('#9/#28 改稿按落地指纹加 / 拆 / 不动', () => {
  const setup = async () => {
    const shots = [...THREE, video('s-1', ['a-char', 'a-scene'])]
    const landed = await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots })
    return { landed, target: nodeOf(landed, 's-1').id }
  }
  const sourcesOf = (target: string) => state().edges.filter((e) => e.target === target).map((e) => e.source)

  it('Agent 给已有镜头加了一个已有锚：只连这一个；去掉一个：只拆这一个；没变的不碰', async () => {
    const { landed, target } = await setup()
    const id = (s: string) => nodeOf(landed, s).id
    await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots: [...THREE, video('s-1', ['a-char', 'a-scene', 'a-prop'], 2)] })
    expect(sourcesOf(target).sort()).toEqual([id('a-char'), id('a-scene'), id('a-prop')].sort())
    await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots: [...THREE, video('s-1', ['a-char', 'a-prop'], 3)] })
    expect(sourcesOf(target).sort()).toEqual([id('a-char'), id('a-prop')].sort())
  })

  it('创作者手动删掉的边：Agent 改稿没动这个锚，就不补回来', async () => {
    const { landed, target } = await setup()
    const id = (s: string) => nodeOf(landed, s).id
    const sceneEdge = state().edges.find((e) => e.source === id('a-scene') && e.target === target)!
    state().disconnectEdge(sceneEdge.id)
    await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots: [...THREE, video('s-1', ['a-char', 'a-scene', 'a-prop'], 2)] })
    expect(sourcesOf(target).sort()).toEqual([id('a-char'), id('a-prop')].sort())
  })

  it('创作者自己连的、不是 Agent 记过的边，改稿不拆', async () => {
    const { landed, target } = await setup()
    const id = (s: string) => nodeOf(landed, s).id
    state().connectNodes(id('a-prop'), target, 'reference')
    await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots: [...THREE, video('s-1', ['a-char'], 2)] })
    expect(sourcesOf(target).sort()).toEqual([id('a-char'), id('a-prop')].sort())
  })
})

describe('#9 视频节点已选了模型 / 档案之后改稿加锚', () => {
  // 参考槽数是模型自己的限制：多参考模型三张都连；只有首帧槽的模型装不下的锚不连边（连边口径与手动拖线同一个判据），
  // 不报错、不乱挤掉已连的那张；回执读画布上真实的边，所以「没连上」会如实说出来，不是假装接上了。
  it.each([
    ['i2v（单首帧槽）', { archetype: { id: 'hailuo-2.3', modeId: 'i2v' } }, ['a-char']],
    ['t2v 档案（单首帧槽）', { archetype: { id: 'hailuo-2.3', modeId: 't2v' } }, ['a-char']],
    ['多参考', { archetype: { id: 'dreamina-seedance-2', modeId: 'multimodal' } }, ['a-char', 'a-scene', 'a-prop']],
  ] as const)('%s', async (_label, meta, expectedConnected) => {
    const landed = await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots: [...THREE, video('s-1', ['a-char'])] })
    const target = nodeOf(landed, 's-1')
    state().updateNode(target.id, { meta: { ...(target.meta as Record<string, unknown>), modelKey: 'vid-model', modelVendor: 'acme', vendor: 'acme', ...meta } } as never)
    const revised = await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots: [...THREE, video('s-1', ['a-char', 'a-scene', 'a-prop'], 2)] })
    const connected = expectedConnected.map((s) => nodeOf(landed, s).id).sort()
    expect(state().edges.filter((e) => e.target === target.id).map((e) => e.source).sort()).toEqual(connected)
    expect(revised.anchorEdges.map((e) => e.source).sort()).toEqual(connected)
  })
})

const withModel = (id: string) => state().updateNode(id, { meta: { ...(state().nodes.find((n) => n.id === id)!.meta as Record<string, unknown>), modelKey: 'seedance-2-5', modelVendor: 'kie', archetype: { id: 'seedance-2.5', modeId: 'omni' } } } as never)

describe('#8/#21 已有显式锚边不重连，历史自动引用随改稿保留', () => {
  const named = (shotId: string, title: string): MaterializeShotInput => ({ ...anchor(shotId, 'character', '定妆'), title })
  const mentioningVideo = (anchorIds: string[], revision = 1): MaterializeShotInput => ({ ...video('s-1', anchorIds, revision), prompt: '老渔夫在雾港收网' })

  it('显式锚边已有：名单里就是已连着的，连一次也不重复补边、改词或改账本', async () => {
    const landed = await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots: [named('a-char', '老渔夫'), mentioningVideo(['a-char'])] })
    const anchorId = nodeOf(landed, 'a-char').id
    const target = nodeOf(landed, 's-1').id
    withModel(target)
    expect(state().edges.filter((e) => e.source === anchorId && e.target === target)).toHaveLength(1)
    state().updateNode(anchorId, { result: { id: 'r', type: 'image', url: 'nomi-local://asset/p/char.png', createdAt: 1 }, status: 'success' } as never)
    const { nodes, edges } = state()
    const [image] = canvasCallSheet(nodes, edges, target, false)!.images('老渔夫')
    expect(image).toMatchObject({ key: anchorId, linked: true })
    applyCanvasAutoReference(target, [image!])
    expect(state().edges.filter((e) => e.source === anchorId && e.target === target)).toHaveLength(1)
    const after = state().nodes.find((n) => n.id === target)!
    expect(after.prompt).toBe('老渔夫在雾港收网')
    expect((after.meta as Record<string, unknown>)[CANVAS_AUTO_REFERENCED_META_KEY]).toBeUndefined()
  })

  it('旧项目补了 @ 之后 Agent 只改锚依赖（没改提示词）：@ 与账本原样留着', async () => {
    const landed = await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots: [named('a-char', '老渔夫'), named('a-scene', '雾港'), mentioningVideo(['a-char'])] })
    const anchorId = nodeOf(landed, 'a-char').id
    const target = nodeOf(landed, 's-1').id
    withModel(target)
    state().updateNode(anchorId, { result: { id: 'r', type: 'image', url: 'nomi-local://asset/p/char.png', createdAt: 1 }, status: 'success' } as never)
    state().updateNode(target, {
      prompt: `老渔夫${encodeMention('nomi-local://asset/p/char.png')}在雾港收网`,
      meta: { ...state().nodes.find(node => node.id === target)?.meta, [CANVAS_AUTO_REFERENCED_META_KEY]: [anchorId] },
    })
    const before = state().nodes.find((n) => n.id === target)!
    await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots: [named('a-char', '老渔夫'), named('a-scene', '雾港'), mentioningVideo(['a-char', 'a-scene'], 2)] })
    const after = state().nodes.find((n) => n.id === target)!
    expect(after.prompt).toBe(before.prompt)
    expect((after.meta as Record<string, unknown>)[CANVAS_AUTO_REFERENCED_META_KEY]).toEqual([anchorId])
    expect(state().edges.filter((e) => e.target === target)).toHaveLength(2)
  })
})

describe('#7 认领来的文稿分镜节点归分镜行管：不连锚边', () => {
  it('已有的文稿镜头节点被认领：这一镜不连；同批新落的镜头照连', async () => {
    const docShot = state().addNode({ kind: 'video', prompt: '文稿镜头' })
    state().updateNode(docShot.id, { meta: { storyboardDesignId: 'run-doc', shotId: 's-doc' } } as never)
    const landed = await materializeShots({ materializationOperationId: OP, runId: 'run-doc',
      shots: [...THREE, video('s-doc', ['a-char', 'a-scene']), video('s-new', ['a-char'])] })
    expect(nodeOf(landed, 's-doc').id).toBe(docShot.id)
    expect(state().edges.filter((e) => e.target === docShot.id)).toEqual([])
    expect(state().edges.filter((e) => e.target === nodeOf(landed, 's-new').id)).toHaveLength(1)
  })
})

describe('#11/#31 老项目逐字节不变', () => {
  it('这一版之前落的视频节点（指纹里没有锚这一项）：改稿带了锚 id 也不补边', async () => {
    const landed = await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots: [...THREE, video('s-1', undefined)] })
    const target = nodeOf(landed, 's-1')
    // 把指纹还原成老版本的样子：只有 fields / references，没有 anchors。
    const raw = JSON.parse(String((target.meta as Record<string, unknown>)[CANDIDATE_META_KEYS.candidateIntent])) as Record<string, unknown>
    delete raw.anchors
    state().updateNode(target.id, { meta: { ...(target.meta as Record<string, unknown>), [CANDIDATE_META_KEYS.candidateIntent]: JSON.stringify(raw) } } as never)
    await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots: [...THREE, video('s-1', ['a-char', 'a-scene'], 2)] })
    expect(state().edges).toEqual([])
  })

  it('老的图片锚（线上没有 anchorKind）落成原来的图片节点，不是视觉锚；文本分镜落的道具图同样不被误认', async () => {
    const oldAnchor: MaterializeShotInput = { shotId: 'a-old', role: 'anchor', kind: 'image', prompt: '旧道具', candidate: { candidateId: 'c-old', revision: 1 } }
    const landed = await materializeShots({ materializationOperationId: OP, runId: 'run-1', shots: [oldAnchor] })
    const node = nodeOf(landed, 'a-old')
    expect(node.kind).toBe('image')
    expect((node.meta as Record<string, unknown>).anchorKind).toBeUndefined()
    expect(isVisualAnchorNode(node)).toBe(false)
  })
})
