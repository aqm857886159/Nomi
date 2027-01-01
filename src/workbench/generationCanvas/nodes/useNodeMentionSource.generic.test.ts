// 没档案的节点（没选模型 / 自定义中转）上的 @（设计卡 ★9 反例 11、13；协调 12-15 反例 ①）。
//
// 以前：没档案的节点参考读口返回空，@ 建好的边 / 写进的图在 finalIndexOrUndo 里找不到编号 → 被撤回、报「已满」；
// 中转节点 @ 画布卡建的参考边又被发送侧当首帧兜底，悄悄盖掉创作者放好的首帧。
// 现在：@ 和「+」、拖进来同一个写口（addAssetUrlToNode）/ 同一把连线闸，落进通用列表格，编号照常；首帧不动。
// 改坏法：useNodeMentionSource 的 attach 回到「没档案就自己写列表」的旁路 / 通用臂投影返回空 → 编号为 null、红；
// 发送侧首帧顺序退回「参考图兜底排在 meta 前」→ ① 的 firstFrameUrl 变成 @ 的那张，红。
import { beforeEach, describe, expect, it } from 'vitest'
import i18n from '../../../i18n'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { buildCatalogTaskRequest } from '../runner/catalogTaskActions'
import { resolveGenerationReferences } from '../runner/generationReferenceResolver'
import { currentReferenceMedia } from './mentionCandidates'
import { createMentionSearch, createMentionSelect } from './useNodeMentionSource'

const store = () => useGenerationCanvasStore.getState()
const F = 'nomi-local://asset/p/F.png'
const A = 'nomi-local://asset/p/a.png'
const LIB = 'nomi-local://asset/p/lib.png'
const target = () => store().nodes.find((node) => node.id === 'shot')!
const source: GenerationCanvasNode = { id: 'a', kind: 'image', title: 'a', prompt: '', position: { x: 0, y: 0 }, result: { id: 'a', type: 'image', url: A, createdAt: 1 } }

function open(meta: Record<string, unknown>) {
  const shot: GenerationCanvasNode = { id: 'shot', kind: 'video', title: 'Shot', prompt: '一个镜头', position: { x: 0, y: 0 }, meta }
  store().restoreSnapshot({ nodes: [shot, source], edges: [], groups: [] })
}

function mention(key: string, libraryAssets: { id: string; name: string; url: string; kind: 'image' }[] = []) {
  const feedback: string[] = []
  const access = { latestNode: () => target(), updateNode: store().updateNode, connectNodes: store().connectNodes }
  const t = i18n.t.bind(i18n)
  const item = createMentionSearch({ node: target(), access, libraryAssets, t })('').find((candidate) => candidate.key === key)!
  expect(item, key).toBeTruthy()
  const select = createMentionSelect({ nodeId: 'shot', access, t, libraryAssets, reportFeedback: (message) => { if (message) feedback.push(message) }, issueProject: () => undefined })
  return { index: select(item), feedback }
}

const sent = () => buildCatalogTaskRequest(target(), { references: resolveGenerationReferences(target(), store()) }).request.extras as Record<string, unknown>

describe('@ 落进没档案的节点', () => {
  beforeEach(() => store().restoreSnapshot({ nodes: [], edges: [], groups: [] }))

  it('没选模型：@ 画布卡 → 建参考边、编号 1，不撤回、不报「已满」', () => {
    open({})
    const { index, feedback } = mention('canvas:a')
    expect(index).toBe(1)
    expect(feedback).toEqual([])
    expect(store().edges.map((edge) => [edge.source, edge.target, edge.mode])).toEqual([['a', 'shot', 'character_ref']])
    expect(currentReferenceMedia(target(), store().nodes, store().edges).map((item) => item.url)).toEqual([A])
  })

  it('没选模型：@ 素材库的图 → 进参考列表、编号 1', () => {
    open({})
    const { index, feedback } = mention('library:lib1', [{ id: 'lib1', name: 'lib', url: LIB, kind: 'image' }])
    expect(index).toBe(1)
    expect(feedback).toEqual([])
    expect(target().meta?.referenceImageUrls).toEqual([LIB])
  })

  it('① 中转视频先设首帧，再 @ 画布卡：编号照常；发出去的 firstFrameUrl 逐字不变，@ 的图只进 referenceImages', () => {
    open({ modelKey: 'my-relay', modelVendor: 'custom-openai-relay', vendor: 'custom-openai-relay', firstFrameUrl: F })
    const before = sent().firstFrameUrl
    expect(before).toBe(F)
    const { index } = mention('canvas:a')
    expect(index).toBe(1)
    expect(sent().firstFrameUrl).toBe(before)
    expect(sent().referenceImages).toEqual([A])
  })

  it('中转：@ 素材库的图 → 进参考列表（有模型没档案的那一臂仍能落，反例 13）；首帧不动', () => {
    open({ modelKey: 'my-relay', modelVendor: 'custom-openai-relay', vendor: 'custom-openai-relay', firstFrameUrl: F })
    const { index } = mention('library:lib1', [{ id: 'lib1', name: 'lib', url: LIB, kind: 'image' }])
    expect(index).toBe(1)
    expect(target().meta?.referenceImageUrls).toEqual([LIB])
    expect(target().meta?.firstFrameUrl).toBe(F)
    expect(sent().firstFrameUrl).toBe(F)
    expect(sent().referenceImageUrls).toEqual([LIB])
  })

  it('ComfyUI 工作流：@ 不落（只认声明槽），明说', () => {
    open({ modelKey: 'my-flow', modelVendor: 'comfyui-local', vendor: 'comfyui-local' })
    const { index, feedback } = mention('library:lib1', [{ id: 'lib1', name: 'lib', url: LIB, kind: 'image' }])
    expect(index).toBeNull()
    expect(feedback).toHaveLength(1)
    expect(target().meta?.referenceImageUrls).toBeUndefined()
  })
})
