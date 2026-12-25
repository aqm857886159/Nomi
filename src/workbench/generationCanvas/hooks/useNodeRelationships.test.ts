import { describe, expect, it } from 'vitest'
import { countShotUsage, listMountedCards, waitingForFrameSource } from './useNodeRelationships'
import type { GenerationCanvasNode, GenerationCanvasEdge } from '../model/generationCanvasTypes'

function node(id: string, categoryId: string, title = ''): GenerationCanvasNode {
  return { id, kind: 'image', title, position: { x: 0, y: 0 }, categoryId } as GenerationCanvasNode
}
function kindNode(id: string, kind: string, title = ''): GenerationCanvasNode {
  return { id, kind, title, position: { x: 0, y: 0 } } as GenerationCanvasNode
}
function edge(source: string, target: string): GenerationCanvasEdge {
  return { id: `${source}->${target}`, source, target }
}

describe('countShotUsage — 结构化引用计数（替代 prompt.includes(title) 子串匹配）', () => {
  it('统计「以本节点为 source、指向 shots 节点」的边数', () => {
    const nodes = [
      node('char', 'character', '人物'),
      node('s1', 'shots'),
      node('s2', 'shots'),
      node('s3', 'shots'),
    ]
    const edges = [edge('char', 's1'), edge('char', 's2')]
    expect(countShotUsage('char', nodes, edges)).toBe(2)
  })

  it('子串重名不再假阳性：title「人物」⊂「人物特写」prompt 也只按边计', () => {
    // 旧实现：s1.prompt 含 "人物" 字样会被两张卡(人物/人物特写)同时记 → 误计。
    // 现按边：只有真正连了边的才计数，与文本无关。
    const nodes = [
      node('a', 'character', '人物'),
      node('b', 'character', '人物特写'),
      node('s1', 'shots'),
    ]
    // s1 只引用了 b（人物特写），没引用 a（人物）
    const edges = [edge('b', 's1')]
    expect(countShotUsage('a', nodes, edges)).toBe(0)
    expect(countShotUsage('b', nodes, edges)).toBe(1)
  })

  it('只数分镜页目标（shots 及自定义页如 cat-6），排除 cast/scene/prop/audio', () => {
    const nodes = [
      node('char', 'cast'),
      node('s1', 'shots'),
      node('ep2', 'cat-6'),
      node('otherCast', 'cast'),
      node('otherScene', 'scene'),
      node('otherProp', 'prop'),
      node('otherAudio', 'audio'),
    ]
    const edges = [
      edge('char', 's1'),
      edge('char', 'ep2'),
      edge('char', 'otherCast'),
      edge('char', 'otherScene'),
      edge('char', 'otherProp'),
      edge('char', 'otherAudio'),
    ]
    expect(countShotUsage('char', nodes, edges)).toBe(2)
  })

  it('同一对 source→shot 多条边只算一次（去重，防 36/26 类虚高）', () => {
    const nodes = [node('char', 'character'), node('s1', 'shots')]
    const edges = [edge('char', 's1'), edge('char', 's1')]
    expect(countShotUsage('char', nodes, edges)).toBe(1)
  })

  it('无 categoryId 的目标按默认 shots 处理（legacy 节点回退）', () => {
    const legacyShot = { id: 's1', kind: 'image', title: '', position: { x: 0, y: 0 } } as GenerationCanvasNode
    const nodes = [node('char', 'character'), legacyShot]
    const edges = [edge('char', 's1')]
    expect(countShotUsage('char', nodes, edges)).toBe(1)
  })

  it('反向边不计：本节点作为 target（被别人引用）不算它「引用了分镜」', () => {
    const nodes = [node('char', 'character'), node('s1', 'shots')]
    const edges = [edge('s1', 'char')] // s1 -> char（方向反了）
    expect(countShotUsage('char', nodes, edges)).toBe(0)
  })
})

describe('listMountedCards — 镜头挂了哪些设定卡（切片2）', () => {
  it('收集指向本镜头、source 是角色/场景卡的边', () => {
    const nodes = [
      kindNode('林夏', 'character', '林夏'),
      kindNode('咖啡馆', 'scene', '咖啡馆'),
      kindNode('s1', 'video', '镜头 1'),
    ]
    const edges = [edge('林夏', 's1'), edge('咖啡馆', 's1')]
    const mounted = listMountedCards('s1', nodes, edges)
    expect(mounted.map((m) => m.title)).toEqual(['林夏', '咖啡馆'])
    expect(mounted.map((m) => m.kind)).toEqual(['character', 'scene'])
  })

  it('非卡 source（图片/视频）不算挂载', () => {
    const nodes = [kindNode('img', 'image', '参考图'), kindNode('s1', 'video', '镜头 1')]
    expect(listMountedCards('s1', nodes, [edge('img', 's1')])).toEqual([])
  })

  it('同一张卡多条边只算一次', () => {
    const nodes = [kindNode('林夏', 'character', '林夏'), kindNode('s1', 'video')]
    const edges = [edge('林夏', 's1'), edge('林夏', 's1')]
    expect(listMountedCards('s1', nodes, edges)).toHaveLength(1)
  })

  it('无标题的卡按 kind 兜底名', () => {
    const nodes = [kindNode('c1', 'character', ''), kindNode('s1', 'video')]
    expect(listMountedCards('s1', nodes, [edge('c1', 's1')])[0].title).toBe('角色')
  })
})

it('waits only for an existing frame source without usable media', () => {
  const source = node('source', 'shots')
  const edges = [{ ...edge(source.id, 'video'), mode: 'first_frame' as const }]
  const target = { ...kindNode('video', 'video'), meta: { archetype: { id: 'runway-gen4.5', modeId: 'i2v' } } }
  expect(waitingForFrameSource('video', [target], edges)).toBe(false)
  expect(waitingForFrameSource('video', [target, source], edges)).toBe(true)
  const ready = { ...source, result: { id: 'r', type: 'image' as const, url: 'nomi-local://still.png', createdAt: 1 } }
  expect(waitingForFrameSource('video', [target, ready], edges)).toBe(false)
})

it('uses history URLs and ignores the pending edge beyond the single active slot', () => {
  const target = { ...kindNode('video', 'video'), meta: { archetype: { id: 'runway-gen4.5', modeId: 'i2v' } } }
  const history = [{ id: 'old', type: 'image' as const, url: 'https://example.com/frame.png', createdAt: 1 }]
  const nodes = [target, { ...node('first', 'shots'), history }, node('second', 'shots')]
  const edges = ['first', 'second'].map((id, order) => ({ ...edge(id, 'video'), mode: 'first_frame' as const, order }))
  expect(waitingForFrameSource('video', nodes, edges.slice(0, 1))).toBe(false)
  expect(waitingForFrameSource('video', nodes, edges)).toBe(false)
})
