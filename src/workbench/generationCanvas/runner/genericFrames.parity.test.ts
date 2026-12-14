// 通用臂（没档案、不是 ComfyUI：没选模型 / 自定义中转）首尾帧「显示的 = 发的」12 格对拍（协调 12-15 定）。
//
// 首尾帧格里是谁、发出去的首尾帧是谁，都问同一个纯函数 pickGenericFrames（发送 resolveGenerationReferences、
// 显示 resolveNodeAssetSlotValues 的首尾帧兜底格、× / 对调 referenceWrites）。改前 12 格里 8 格两边对不上：
// 设好首帧再 @ 一个节点 / 连一条参考边，发出去的首帧就被那张参考悄悄换掉；两条普通参考边时第二张显示在尾帧格却不当尾帧发。
//
// 改坏法（每条都会红）：
// - pickGenericFrames 把 firstReference 排回 storedFirst 前面（今天的老坑）→「F，ref」「F，refref」两行发送首帧变 s0；
// - 显示侧首尾帧格不问 resolveGenericFrames、回到 parameterAssignments → 「-，refref」尾帧格又出现 s1、多行对不上；
// - covered 不进 unused → 「F，ff」「F，refff」的 F 凭空消失；
// - 兜底把尾帧边那张也算「普通参考」→「-，lf」发送首帧变 s0。
import { describe, expect, it } from 'vitest'
import type { GenerationCanvasEdge, GenerationCanvasEdgeMode, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { resolveNodeAssetSlotValues } from '../nodes/controls/nodeAssetSlotValues'
import type { ImageUrlSlot } from '../nodes/controls/parameterControlModel'
import { addAssetUrlToNode } from '../nodes/nodeAssetWrite'
import type { NodeWriteAccess } from '../nodes/nodeWriteAccess'
import { buildCatalogTaskRequest } from './catalogTaskActions'
import { pickGenericFrames, resolveGenerationReferences } from './generationReferenceResolver'

const url = (name: string) => `nomi-local://asset/p/${name}.png`
const F = url('F')
const short = (value: unknown) => typeof value === 'string' && value ? value.replace('nomi-local://asset/p/', '').replace('.png', '') : '∅'
const imageNode = (id: string): GenerationCanvasNode => ({ id, kind: 'image', title: id, position: { x: 0, y: 0 }, meta: {}, result: { type: 'image', url: url(id) } as never })
const FRAME_SLOTS: ImageUrlSlot[] = [
  { key: 'firstFrameUrl', label: 'first', group: 'first_frame' },
  { key: 'lastFrameUrl', label: 'last', group: 'last_frame' },
]
const RELAY = { modelKey: 'my-relay', modelVendor: 'custom-openai-relay', vendor: 'custom-openai-relay' }

function relayGraph(meta: Record<string, unknown>, modes: readonly GenerationCanvasEdgeMode[]) {
  const sources = modes.map((_, index) => imageNode(`s${index}`))
  const node: GenerationCanvasNode = { id: 'n', kind: 'video', title: 'n', prompt: 'p', position: { x: 0, y: 0 }, meta: { ...RELAY, ...meta } }
  const edges: GenerationCanvasEdge[] = modes.map((mode, index) => ({ id: `e${index}`, source: `s${index}`, target: 'n', mode, order: index }))
  return { node, nodes: [...sources, node], edges }
}

function shownOf({ node, nodes, edges }: ReturnType<typeof relayGraph>) {
  const shown = resolveNodeAssetSlotValues({
    node, nodes, edges, meta: node.meta as Record<string, unknown>, archMode: null, slotReachByKey: {},
    imageUrlSlots: FRAME_SLOTS, arraySlots: [], sourceVideoSlot: null, frameFallback: true,
  })
  const list = shown.referencePlacement.slots.find((slot) => slot.slotKind === 'image_ref')?.fills.map((fill) => fill.url) ?? []
  return {
    first: short(shown.assetValuesByKey.firstFrameUrl),
    last: short(shown.assetValuesByKey.lastFrameUrl),
    list: list.map(short).join(','),
    unused: shown.referencePlacement.unused.map(short).join(','),
  }
}

function sentOf({ node, nodes, edges }: ReturnType<typeof relayGraph>) {
  const references = resolveGenerationReferences(node, { nodes, edges })
  const extras = buildCatalogTaskRequest(node, { references }).request.extras as Record<string, unknown>
  return {
    first: short(extras.firstFrameUrl),
    last: short(extras.lastFrameUrl),
    refs: (extras.referenceImages as string[] | undefined ?? []).map(short).join(','),
  }
}

type Row = {
  name: string
  withF: boolean
  modes: GenerationCanvasEdgeMode[]
  /** 改前实测（12-15 探针）：显示首 / 尾、发送首 / 尾。 */
  before: { shown: string; sent: string }
  /** 这一格为什么是这个结果（PR 对拍表「依据」列）。 */
  basis: string
  shown: { first: string; last: string; list: string; unused: string }
  sent: { first: string; last: string; refs: string }
}

// 显示：首帧格 / 尾帧格 / 参考列表格 / 未用到（淡显）。发送：请求里的 firstFrameUrl / lastFrameUrl / referenceImages。
const ROWS: Row[] = [
  { name: '无 F，无边', withF: false, modes: [], before: { shown: '∅/∅', sent: '∅/∅' }, basis: '老行为不变', shown: { first: '∅', last: '∅', list: '', unused: '' }, sent: { first: '∅', last: '∅', refs: '' } },
  { name: '无 F，ref', withF: false, modes: ['reference'], before: { shown: 's0/∅', sent: 's0/∅' }, basis: '老行为不变', shown: { first: 's0', last: '∅', list: '', unused: '' }, sent: { first: 's0', last: '∅', refs: 's0' } },
  { name: '无 F，ff', withF: false, modes: ['first_frame'], before: { shown: 's0/∅', sent: 's0/∅' }, basis: '老行为不变', shown: { first: 's0', last: '∅', list: '', unused: '' }, sent: { first: 's0', last: '∅', refs: 's0' } },
  { name: '无 F，lf', withF: false, modes: ['last_frame'], before: { shown: '∅/s0', sent: 's0/s0' }, basis: '本线（尾帧边那张不算「普通参考」，不再兜底成同一张首帧）', shown: { first: '∅', last: 's0', list: '', unused: '' }, sent: { first: '∅', last: 's0', refs: 's0' } },
  { name: '无 F，refref', withF: false, modes: ['reference', 'reference'], before: { shown: 's0/s1', sent: 's0/∅' }, basis: '协调 12-15 补充（通用臂没有方式声明，第二条普通参考边不猜成尾帧，进参考列表；档案臂首尾帧方式照 ⑪ 落尾帧，见下方对照）', shown: { first: 's0', last: '∅', list: 's1', unused: '' }, sent: { first: 's0', last: '∅', refs: 's0,s1' } },
  { name: '无 F，refff', withF: false, modes: ['reference', 'first_frame'], before: { shown: 's0/∅', sent: 's1/∅' }, basis: '老行为不变（显示侧改成与发送一致）', shown: { first: 's1', last: '∅', list: 's0', unused: '' }, sent: { first: 's1', last: '∅', refs: 's0,s1' } },
  { name: 'F，无边', withF: true, modes: [], before: { shown: 'F/∅', sent: 'F/∅' }, basis: '老行为不变', shown: { first: 'F', last: '∅', list: '', unused: '' }, sent: { first: 'F', last: '∅', refs: '' } },
  { name: 'F，ref', withF: true, modes: ['reference'], before: { shown: 'F/s0', sent: 's0/∅' }, basis: '协调 12-15 ④（首帧：明确首帧边 → meta 首帧 → 普通参考第一张）', shown: { first: 'F', last: '∅', list: 's0', unused: '' }, sent: { first: 'F', last: '∅', refs: 's0' } },
  { name: 'F，ff', withF: true, modes: ['first_frame'], before: { shown: 'F/∅', sent: 's0/∅' }, basis: '老行为不变；协调 12-15 ⑤（被首帧边盖住的 meta 首帧淡显「未用到」）', shown: { first: 's0', last: '∅', list: '', unused: 'F' }, sent: { first: 's0', last: '∅', refs: 's0' } },
  { name: 'F，lf', withF: true, modes: ['last_frame'], before: { shown: 'F/s0', sent: 's0/s0' }, basis: '协调 12-15 ④（首帧：明确首帧边 → meta 首帧 → 普通参考第一张）；本线（尾帧边那张不算「普通参考」）', shown: { first: 'F', last: 's0', list: '', unused: '' }, sent: { first: 'F', last: 's0', refs: 's0' } },
  { name: 'F，refref', withF: true, modes: ['reference', 'reference'], before: { shown: 'F/s0', sent: 's0/∅' }, basis: '协调 12-15 ④（首帧：明确首帧边 → meta 首帧 → 普通参考第一张）；协调 12-15 补充（通用臂没有方式声明，第二条普通参考边不猜成尾帧，进参考列表；档案臂首尾帧方式照 ⑪ 落尾帧，见下方对照）', shown: { first: 'F', last: '∅', list: 's0,s1', unused: '' }, sent: { first: 'F', last: '∅', refs: 's0,s1' } },
  { name: 'F，refff', withF: true, modes: ['reference', 'first_frame'], before: { shown: 'F/s0', sent: 's1/∅' }, basis: '老行为不变；协调 12-15 ⑤（被首帧边盖住的 meta 首帧淡显「未用到」）', shown: { first: 's1', last: '∅', list: 's0', unused: 'F' }, sent: { first: 's1', last: '∅', refs: 's0,s1' } },
]

describe('通用臂首尾帧 12 格对拍：显示的 = 发的', () => {
  it.each(ROWS)('$name', (row) => {
    const graph = relayGraph(row.withF ? { firstFrameUrl: F } : {}, row.modes)
    const shown = shownOf(graph)
    const sent = sentOf(graph)
    expect(shown).toEqual(row.shown)
    expect(sent).toEqual(row.sent)
    // 合同本身：首帧格里是谁，发出去的首帧就是谁；尾帧同。
    expect(`${shown.first}/${shown.last}`).toBe(`${sent.first}/${sent.last}`)
  })

  it('改前 12 格有 8 格对不上，改后 0 格（表本身的自检）', () => {
    expect(ROWS.filter((row) => row.before.shown !== row.before.sent)).toHaveLength(8)
    expect(ROWS.filter((row) => `${row.shown.first}/${row.shown.last}` !== `${row.sent.first}/${row.sent.last}`)).toHaveLength(0)
  })

  it('被首帧边盖住的 F 淡显「未用到」；断开那条边，F 回到首帧格、发出去的首帧也是 F', () => {
    const covered = relayGraph({ firstFrameUrl: F }, ['first_frame'])
    expect(shownOf(covered)).toMatchObject({ first: 's0', unused: 'F' })
    const disconnected = { ...covered, edges: [] }
    expect(shownOf(disconnected)).toEqual({ first: 'F', last: '∅', list: '', unused: '' })
    expect(sentOf(disconnected)).toMatchObject({ first: 'F' })
  })
})

describe('协调 12-15 的四条反例 / 正例', () => {
  it('① 中转视频先设首帧，再画布 @ 一个节点（建参考边）：first_frame_url 逐字不变，@ 的图只进 referenceImages', () => {
    const before = sentOf(relayGraph({ firstFrameUrl: F }, []))
    const after = relayGraph({ firstFrameUrl: F }, ['reference'])
    const extras = buildCatalogTaskRequest(after.node, { references: resolveGenerationReferences(after.node, after) }).request.extras as Record<string, unknown>
    expect(extras.firstFrameUrl).toBe(F)
    expect(short(extras.firstFrameUrl)).toBe(before.first)
    expect(extras.referenceImages).toEqual([url('s0')])
    // 显示：首帧格还是 F，@ 的那张在参考列表格里，只出现一次。
    expect(shownOf(after)).toEqual({ first: 'F', last: '∅', list: 's0', unused: '' })
  })

  it('① 续：中转视频先设首帧，再「+」/ @ 素材加一张（经唯一写口进列表）：first_frame_url 逐字不变，首帧格和列表格不重复显示', () => {
    const graph = relayGraph({ firstFrameUrl: F }, [])
    let node = graph.node
    const access: NodeWriteAccess = {
      latestNode: (id) => (id === node.id ? node : undefined),
      updateNode: (id, patch) => { if (id === node.id) node = { ...node, ...patch } as GenerationCanvasNode },
    }
    expect(addAssetUrlToNode('n', 'image', url('U'), access, { nodes: graph.nodes, edges: graph.edges }).status).toBe('added')
    const after = { ...graph, node, nodes: [node] }
    expect(node.meta?.firstFrameUrl).toBe(F)
    expect(node.meta?.referenceImageUrls).toEqual([url('U')])
    const extras = buildCatalogTaskRequest(node, { references: resolveGenerationReferences(node, after) }).request.extras as Record<string, unknown>
    expect(extras.firstFrameUrl).toBe(F)
    expect(extras.referenceImageUrls).toEqual([url('U')])
    expect(shownOf(after)).toEqual({ first: 'F', last: '∅', list: 'U', unused: '' })
  })

  it('② 只有一条普通参考边、没设首帧：仍拿这张当首帧（老行为不变）', () => {
    expect(sentOf(relayGraph({}, ['reference']))).toMatchObject({ first: 's0' })
  })

  it('③ 有明确的首帧边、也有 meta 首帧：首帧边胜（老行为不变）', () => {
    expect(sentOf(relayGraph({ firstFrameUrl: F }, ['first_frame']))).toMatchObject({ first: 's0' })
  })
})

describe('pickGenericFrames（纯函数）', () => {
  const src = (name: string, edgeId?: string) => ({ url: url(name), ...(edgeId ? { edgeId, sourceNodeId: name } : {}) })
  const none = { explicitFirst: null, explicitLast: null, storedFirst: null, storedLast: null, relay: null, firstReference: null }

  it('首帧顺序：明确首帧边 → meta → 待抽帧 → 普通参考第一张', () => {
    const all = { ...none, explicitFirst: src('a', 'ea'), storedFirst: src('F'), relay: { url: '', edgeId: 'ev', sourceNodeId: 'v' }, firstReference: src('r', 'er') }
    expect(pickGenericFrames(all).first?.url).toBe(url('a'))
    expect(pickGenericFrames({ ...all, explicitFirst: null }).first?.url).toBe(F)
    expect(pickGenericFrames({ ...all, explicitFirst: null, storedFirst: null }).first).toEqual({ url: '', edgeId: 'ev', sourceNodeId: 'v' })
    expect(pickGenericFrames({ ...all, explicitFirst: null, storedFirst: null, relay: null }).first?.url).toBe(url('r'))
  })

  it('被明确的边盖住的 meta 图进 covered（同一张不算盖住）；尾帧同理', () => {
    expect(pickGenericFrames({ ...none, explicitFirst: src('a', 'ea'), storedFirst: src('F') }).covered).toEqual([F])
    expect(pickGenericFrames({ ...none, explicitFirst: src('F', 'ea'), storedFirst: src('F') }).covered).toEqual([])
    expect(pickGenericFrames({ ...none, explicitLast: src('b', 'eb'), storedLast: src('L') }).covered).toEqual([url('L')])
  })
})

describe('ComfyUI（没声明参数槽）保持原顺序：边优先、再 meta（不进通用臂）', () => {
  it('F + 一条参考边：发出去的首帧仍是参考边那张（钉住，不随通用臂改）', () => {
    const node: GenerationCanvasNode = { id: 'n', kind: 'video', title: 'n', prompt: 'p', position: { x: 0, y: 0 }, meta: { modelKey: 'my-comfy', modelVendor: 'comfyui-local', vendor: 'comfyui-local', firstFrameUrl: F } }
    const nodes = [imageNode('s0'), node]
    const edges: GenerationCanvasEdge[] = [{ id: 'e0', source: 's0', target: 'n', mode: 'reference', order: 0 }]
    expect(resolveGenerationReferences(node, { nodes, edges }).firstFrameUrl).toBe(url('s0'))
  })
})

// 对照（依据列「⑪」）：档案臂首尾帧方式里，第二条普通参考连线落尾帧并发出（用户 10-22 拍板 ⑪，docs/plan/2026-10-19-composer-b3.md）。
// 档案臂这一行为本 PR 一字不改；通用臂没有方式声明、不知道中转吃不吃尾帧，所以「F，refref」「无 F，refref」第二张进参考列表。
describe('档案臂对照：首尾帧方式两条参考边 → 首帧 + 尾帧都发（⑪，不变）', () => {
  it('Seedance 2（APIMart）首尾帧方式：refref → s0 / s1', () => {
    const graph = relayGraph({}, ['reference', 'reference'])
    const node: GenerationCanvasNode = { ...graph.node, meta: { modelKey: 'seedance-2', modelVendor: 'apimart', vendor: 'apimart', archetype: { id: 'seedance-2', modeId: 'firstlast' } } }
    const references = resolveGenerationReferences(node, { nodes: [...graph.nodes.filter((n) => n.id !== 'n'), node], edges: graph.edges })
    expect({ first: short(references.firstFrameUrl), last: short(references.lastFrameUrl) }).toEqual({ first: 's0', last: 's1' })
  })
})
