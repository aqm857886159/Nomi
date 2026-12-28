// 一个分镜镜头只有一个名字（2026-10-08 用户：「只留分镜里的号」）：项目里有两份分镜时，
// 画布、列表、Agent、时间轴都叫它「<分镜名> · 镜 03」；全局 shotIndex（「镜头 7」）哪一处都不再露给人或模型。
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { createEmptyStoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import type { StoryboardDesign } from '../../workbenchTypes'
import { useWorkbenchStore } from '../../workbenchStore'
import { projectCanvasRead } from '../../../../electron/shared/agentCapabilities/canvasRead'
import { formatCanvasForAgent } from '../../../../electron/shared/agentCapabilities/canvasReadCompact'
import { deriveGenerationList, shotLabel } from './generationListModel'
import { NodeInlineImageTitle } from '../../generationCanvas/nodes/NodeImagePreviewActions'
import { NodeShotLabel } from './CanvasListLinks'
import { selectShotIdentity } from '../../generationCanvas/hooks/useNodeRelationships'
import { selectFrameOwner } from './useDisplayShotLabel'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { ShotGrid } from '../../preview/PreviewSourcePanel'
import { resolveDisplayShotLabel, storyboardLabelSource, timelineClipName } from './storyboardLabels'
import { fullClipName } from '../../timeline/timelineClipFace'

// i18n 实例自己 import react-i18next：mock 工厂里不能再 import 它（循环等待会挂死 worker），改成调用时再取。
const holder = vi.hoisted(() => ({ t: null as null | ((key: string, options?: Record<string, unknown>) => string) }))
vi.mock('react-i18next', async (original) => ({
  ...await original<typeof import('react-i18next')>(),
  useTranslation: () => ({ t: (key: string, options?: Record<string, unknown>) => holder.t!(key, options) }),
}))
holder.t = i18n.t.bind(i18n)
beforeAll(async () => { await i18n.changeLanguage('zh-CN') })

const design = (id: string, title: string, shots: number): StoryboardDesign => ({
  id, documentId: 'doc', title, committed: true, status: 'draft', createdAt: 1, updatedAt: 1, sourceDocumentUpdatedAt: 1,
  plan: { title, anchors: [], shots: Array.from({ length: shots }, (_, index) => ({ shotId: `${id}-s${index + 1}`, index: index + 1, shotKind: 'image', durationSec: 3, anchorIds: [], prompt: `p${index + 1}` })) },
})
const designs = { doc: [design('rain', '雨夜', 3), design('sun', '晴天', 2)] }
// 全局镜号故意和分镜镜序对不上：雨夜第 3 镜在画布上是第 7 个镜头。
const shot: GenerationCanvasNode = {
  id: 'n-rain-3', kind: 'image', title: '镜头 3', prompt: 'p3', position: { x: 0, y: 0 }, status: 'success', categoryId: 'shots', shotIndex: 7,
  meta: { storyboardDesignId: 'rain', shotId: 'rain-s3' },
  result: { id: 'r', type: 'image', url: 'https://example.test/a.png', createdAt: 1 },
} as GenerationCanvasNode

describe('one storyboard shot, one label everywhere (two storyboards in the project)', () => {
  it('canvas: the node shows 「雨夜 · 镜 03」 and never the global 「镜头 7」', () => {
    const server = useWorkbenchStore.getInitialState() as unknown as Record<string, unknown>
    const saved = server.storyboardDesignsByDocumentId
    server.storyboardDesignsByDocumentId = designs
    const html = renderToStaticMarkup(React.createElement(NodeShotLabel, { node: shot, canvas: true }))
    server.storyboardDesignsByDocumentId = saved
    expect(html).toContain('雨夜 · 镜 03')
    expect(html).not.toContain('镜头 7')
  })

  it('canvas: shows the storyboard number and editable name without a role tag', () => {
    const server = useWorkbenchStore.getInitialState() as unknown as Record<string, unknown>
    const saved = server.storyboardDesignsByDocumentId
    try {
      server.storyboardDesignsByDocumentId = { doc: [design('rain', '雨夜', 3)] }
      const html = renderToStaticMarkup(React.createElement(NodeShotLabel, {
        node: { ...shot, kind: 'video', title: '有伞吗' }, canvas: true, children: '有伞吗',
      }))
      expect(html.replace(/<[^>]+>/g, '')).toBe('镜 03 · 有伞吗')
      expect(html).toContain('data-storyboard-shot-label="3"')
      const frame = { ...shot, meta: { ...shot.meta, storyboardKeyframe: true } }
      const label = (canvas: boolean) => renderToStaticMarkup(React.createElement(NodeShotLabel, { node: frame, canvas }, frame.title))
      expect(label(true).replace(/<[^>]+>/g, '')).toBe('镜 03')
      expect(label(false).replace(/<[^>]+>/g, '')).toBe('镜 03 · 首帧图')
    } finally {
      server.storyboardDesignsByDocumentId = saved
    }
  })

  it('list: the card is 「雨夜 · 镜 03」', () => {
    const model = deriveGenerationList({ nodes: [shot], edges: [], groups: [], designsByDocumentId: designs, imageModelOptions: [], videoModelOptions: [] })
    const card = model.sections[0].cards.find((candidate) => candidate.nodeId === shot.id)!
    expect(shotLabel((key, options) => (key === 'generationList.shotScoped' ? `${options?.storyboard} · 镜 ${options?.index}` : `镜 ${options?.index}`), card)).toBe('雨夜 · 镜 03')
  })

  it('Agent: canvas.read carries the storyboard label and hides shotIndex for storyboard shots', () => {
    const read = projectCanvasRead({ nodes: [shot], edges: [], selectedNodeIds: [], groups: [], storyboards: storyboardLabelSource(designs) })
    const node = read.nodes[0] as typeof read.nodes[0] & { shotLabel?: string }
    expect(node.shotLabel).toBe('雨夜 · 镜 03')
    expect(node).not.toHaveProperty('shotIndex')
    const text = formatCanvasForAgent(read)
    expect(text).toContain('雨夜 · 镜 03')
    expect(text).not.toMatch(/镜\s?7\b/)
  })

  it('timeline: the clip of that node is named 「雨夜 · 镜 03」', () => {
    const name = fullClipName(timelineClipName({ label: '镜头 3', sourceNodeId: shot.id }, shot, storyboardLabelSource(designs), (key, options) => (key === 'generationList.shotScoped' ? `${options?.storyboard} · 镜 ${options?.index}` : `镜 ${options?.index}`)))
    expect(name).toBe('雨夜 · 镜 03')
  })

  it('a project with ONE storyboard drops the storyboard name: 「镜 03」', () => {
    const one = { doc: [design('rain', '雨夜', 3)] }
    const read = projectCanvasRead({ nodes: [shot], edges: [], selectedNodeIds: [], groups: [], storyboards: storyboardLabelSource(one) })
    expect((read.nodes[0] as { shotLabel?: string }).shotLabel).toBe('镜 03')
  })
})

describe('the untouched starter of a blank project is not another storyboard', () => {
  const t = (key: string, options?: Record<string, unknown>) => (key === 'generationList.shotScoped' ? `${options?.storyboard} · 镜 ${options?.index}` : `镜 ${options?.index}`)
  const starter: StoryboardDesign = { ...design('starter', '', 0), plan: createEmptyStoryboardPlan() }
  const started = { doc: [starter, design('rain', '雨夜', 3)] }
  const source = storyboardLabelSource(started)

  it('list, Agent and timeline all say 「镜 03」, without the storyboard name', () => {
    const model = deriveGenerationList({ nodes: [shot], edges: [], groups: [], designsByDocumentId: started, imageModelOptions: [], videoModelOptions: [] })
    const card = model.sections.flatMap((section) => section.cards).find((candidate) => candidate.nodeId === shot.id)!
    const read = projectCanvasRead({ nodes: [shot], edges: [], selectedNodeIds: [], groups: [], storyboards: source })
    expect([
      shotLabel(t, card),
      (read.nodes[0] as { shotLabel?: string }).shotLabel,
      fullClipName(timelineClipName({ label: '镜头 3', sourceNodeId: shot.id }, shot, source, t)),
    ]).toEqual(['镜 03', '镜 03', '镜 03'])
  })

  it('a shot already placed from the starter keeps its own number', () => {
    const shotId = source[0]!.shots[1]!.shotId
    expect(resolveDisplayShotLabel({ ...shot, meta: { storyboardDesignId: 'starter', shotId } }, source)?.number).toBe(2)
  })
})

describe('direct display numbers never grant storyboard membership or repair a broken binding', () => {
  const t = (key: string, options?: Record<string, unknown>) => (key === 'generationList.shotScoped' ? `${options?.storyboard} · 镜 ${options?.index}` : `镜 ${options?.index}`)
  const source = storyboardLabelSource(designs)
  const base = { id: 'plain', kind: 'image', title: '雨棚草图', prompt: 'p', position: { x: 0, y: 0 }, status: 'success', categoryId: 'shots', shotIndex: 7, result: { id: 'r', type: 'image', url: 'https://example.test/a.png', createdAt: 1 } }
  const direct = { ...base } as GenerationCanvasNode
  const broken: Array<[string, GenerationCanvasNode]> = [
    ['missing shot id', { ...direct, meta: { storyboardDesignId: 'rain' } }],
    ['mismatched metadata (unknown storyboard)', { ...base, meta: { storyboardDesignId: 'gone', shotId: 'rain-s3' } } as GenerationCanvasNode],
    ['mismatched metadata (unknown shot)', { ...base, meta: { storyboardDesignId: 'rain', shotId: 'nope' } } as GenerationCanvasNode],
  ]
  const cases: Array<[string, GenerationCanvasNode]> = [['no storyboard metadata', direct], ...broken]
  const globalNumber = /镜头\s?7|镜\s?0?7\b|Shot\s?7\b/

  it.each([{}, { productionShotId: 'p9' }, { shotId: 'rain-s3' }])('uses the direct identity even with two designs and metadata %j', (meta) => {
    const node = { ...direct, kind: 'video' as const, meta, shotIndex: 9, title: '外面没下雨' }
    const html = renderToStaticMarkup(React.createElement(NodeShotLabel, { node, canvas: true }, node.title))
    expect(html.replace(/<[^>]+>/g, '')).toBe('镜 09 · 外面没下雨')
    expect(html).toContain('data-shot-number="true"')
    expect(html).not.toContain('data-storyboard-shot-label')
    expect(fullClipName(timelineClipName({ sourceNodeId: node.id }, node, source, t))).toBe('镜 09 · 外面没下雨')
    expect(resolveDisplayShotLabel(node, [])?.number).toBe(9)
  })

  it('does not infer identity from a title, reference card, invalid number or stale frame index', () => {
    for (const shotIndex of [undefined, 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      const named = { ...direct, title: 'Shot 99', shotIndex }
      expect(resolveDisplayShotLabel(named, source)).toBeNull()
    }
    for (const categoryId of ['cast', 'prop', 'scene', 'audio']) {
      expect(resolveDisplayShotLabel({ ...direct, categoryId }, source)).toBeNull()
    }
    expect(resolveDisplayShotLabel({ ...shot, meta: { ...shot.meta, referenceSheet: true } }, source)).toBeNull()
    const frame = { ...direct, meta: { storyboardKeyframe: true } }
    expect(resolveDisplayShotLabel(frame, source)).toBeNull()
    const owner = { ...direct, id: 'owner', kind: 'video' as const, shotIndex: 4 }
    const nodes = [frame, owner, { ...owner, id: 'other', shotIndex: 5 }]
    const link = { id: 'link', source: frame.id, target: owner.id, mode: 'first_frame' as const }
    const unique = selectFrameOwner({ nodes, edges: [link] }, frame)
    expect(resolveDisplayShotLabel(frame, source, unique)).toMatchObject({ firstFrame: true, number: 4 })
    const ambiguous = selectFrameOwner({ nodes, edges: [link, { ...link, id: 'link2', target: 'other' }] }, frame)
    expect(resolveDisplayShotLabel(frame, source, ambiguous)).toBeNull()
    expect(resolveDisplayShotLabel(frame, source, { ...owner, meta: shot.meta })).toMatchObject({ firstFrame: true, number: 3, designTitle: '雨夜' })
  })

  it('bin: uses the same compact and spoken number and drops a stale binding without changing the result', () => {
    const canvas = useGenerationCanvasStore.getInitialState()
    const workbench = useWorkbenchStore.getInitialState()
    const saved = { nodes: canvas.nodes, designs: workbench.storyboardDesignsByDocumentId }
    const grid = (node: GenerationCanvasNode) => {
      canvas.nodes = [node]
      return renderToStaticMarkup(React.createElement(ShotGrid))
    }
    try {
      workbench.storyboardDesignsByDocumentId = designs
      expect(grid(direct)).toContain('镜 07 · 雨棚草图')
      expect(grid(direct)).toContain('>07</b>')
      expect(grid({ ...direct, meta: shot.meta })).toContain('雨夜 · 镜 03')
      for (const [, node] of broken) expect(grid(node)).not.toMatch(/镜 0[37]|>0[37]<\/b>/)
      expect(grid({ ...direct, meta: { referenceSheet: true } })).not.toContain('>07</b>')
    } finally {
      canvas.nodes = saved.nodes
      workbench.storyboardDesignsByDocumentId = saved.designs
    }
  })

  it('keeps identity references across movement and follows only a unique first-frame link', () => {
    const frame = { ...direct, title: '雨棚', meta: { storyboardKeyframe: true } }
    const video = { ...direct, id: 'video', kind: 'video' as const, shotIndex: 3 }
    const nodes = [frame, video, { ...video, id: 'other', shotIndex: 4 }]
    const link = { id: 'pair', source: frame.id, target: video.id, mode: 'first_frame' as const }
    const edges = [link]
    const first = selectShotIdentity({ nodes, edges }, frame.id)
    expect(first).toMatchObject({ shotIndex: 3, shotRole: 'first_frame', shotOwnerNodeIds: ['video'] })
    const moved = nodes.map(node => ({ ...node, position: { x: 20, y: 30 } }))
    expect(selectShotIdentity({ nodes: moved, edges }, frame.id)).toBe(first)
    expect(selectShotIdentity({ nodes: moved, edges: [] }, frame.id)).toEqual({ shotRole: 'first_frame', shotOwnerNodeIds: [] })

    const canvas = useGenerationCanvasStore.getInitialState()
    const saved = { nodes: canvas.nodes, edges: canvas.edges }
    const render = () => renderToStaticMarkup(React.createElement(NodeShotLabel, { node: frame, canvas: true }, frame.title))
    try {
      canvas.nodes = nodes
      canvas.edges = edges
      const html = render()
      expect(html.replace(/<[^>]+>/g, '')).toBe('镜 03 · 雨棚')
      expect(html).not.toContain('data-storyboard-shot-label')
      const second = { ...link, id: 'second', target: 'other' }
      canvas.edges = [link, second]
      expect(render().replace(/<[^>]+>/g, '')).toBe('雨棚')
      canvas.edges = [second]
      expect(render().replace(/<[^>]+>/g, '')).toBe('镜 04 · 雨棚')
    } finally {
      canvas.nodes = saved.nodes
      canvas.edges = saved.edges
    }
  })

  it('borrows a bound video number for an unbound first frame without changing chat, edit or read-only behavior', () => {
    const video = { ...shot, kind: 'video' as const }
    const frame = { ...direct, shotIndex: undefined, title: '镜头 3 首帧', meta: { storyboardKeyframe: true } }
    const canvas = useGenerationCanvasStore.getInitialState()
    const workbench = useWorkbenchStore.getInitialState()
    const saved = { nodes: canvas.nodes, edges: canvas.edges, designs: workbench.storyboardDesignsByDocumentId }
    const chat = (node: GenerationCanvasNode) => renderToStaticMarkup(React.createElement(NodeShotLabel, { node }, node.title))
    const header = (readOnly: boolean) => renderToStaticMarkup(React.createElement(
      NodeShotLabel, { node: frame, canvas: true, editable: !readOnly },
      React.createElement(NodeInlineImageTitle, { nodeId: frame.id, value: frame.title, readOnly }),
    ))
    try {
      workbench.storyboardDesignsByDocumentId = designs
      canvas.nodes = [frame, video]
      canvas.edges = [{ id: 'pair', source: frame.id, target: video.id, mode: 'first_frame' }]
      const editable = header(false)
      const readOnly = header(true)
      for (const html of [editable, readOnly]) {
        expect(html.replace(/<[^>]+>/g, '')).toBe('雨夜 · 镜 03')
        expect(html).not.toContain('data-storyboard-shot-label')
      }
      const editTrigger = `title="${i18n.t('generationCommon.node.editName')}"`
      expect.soft(editable).toContain(editTrigger)
      expect(readOnly).not.toContain(editTrigger)
      expect.soft(chat(frame)).toBe(frame.title)
      expect.soft(chat({ ...frame, title: '撑伞' })).toBe('撑伞')
      const bound = { ...frame, meta: { ...frame.meta, ...shot.meta } }
      expect(chat(bound).replace(/<[^>]+>/g, '')).toBe('雨夜 · 镜 03 · 首帧图')
    } finally {
      canvas.nodes = saved.nodes
      canvas.edges = saved.edges
      workbench.storyboardDesignsByDocumentId = saved.designs
    }
  })

  it('keeps a direct default name editable without duplicating the number', async () => {
    const node = { ...direct, title: '镜头 7' }
    const html = renderToStaticMarkup(React.createElement(NodeShotLabel, { node, canvas: true, editable: true }, node.title))
    expect(html).toContain('data-node-inline-title')
    expect(html.replace(/<[^>]+>/g, '')).toBe('镜 07')
    const pointer = renderToStaticMarkup(React.createElement(NodeShotLabel, { node }, node.title))
    expect(pointer).toBe(node.title)
    expect(html).not.toContain('镜头 7')
    expect(node.title).toBe('镜头 7')
    await i18n.changeLanguage('en')
    try {
      const english = renderToStaticMarkup(React.createElement(NodeShotLabel, { node, canvas: true }, node.title))
      expect(english.replace(/<[^>]+>/g, '')).toBe('Shot 07')
      expect(english).not.toContain('data-node-inline-title')
      expect(english).not.toContain(node.title)
    } finally { await i18n.changeLanguage('zh-CN') }
  })

  it.each(broken)('canvas: %s → title row has no number', (_name, node) => {
    const server = useWorkbenchStore.getInitialState() as unknown as Record<string, unknown>
    const saved = server.storyboardDesignsByDocumentId
    server.storyboardDesignsByDocumentId = designs
    const html = renderToStaticMarkup(React.createElement(NodeShotLabel, { node, canvas: true }))
    server.storyboardDesignsByDocumentId = saved
    expect(html).not.toMatch(globalNumber)
    expect(html).not.toContain('data-shot-number')
  })

  it.each(cases)('list: %s → the card is named by the node, not a number', (_name, node) => {
    const model = deriveGenerationList({ nodes: [node], edges: [], groups: [], designsByDocumentId: designs, imageModelOptions: [], videoModelOptions: [] })
    const card = model.sections.flatMap((section) => section.cards).find((candidate) => candidate.nodeId === node.id)!
    expect(card.storyboardShotNumber).toBeNull()
    expect(shotLabel(t, card)).toBe('雨棚草图')
  })

  it.each(cases)('Agent: %s → canvas.read carries no shotIndex and the compact text has no number', (_name, node) => {
    const read = projectCanvasRead({ nodes: [node], edges: [], selectedNodeIds: [], groups: [], storyboards: source })
    expect((read.nodes[0] as { shotIndex?: number }).shotIndex).toBeUndefined()
    expect((read.nodes[0] as { shotLabel?: string }).shotLabel).toBeUndefined()
    expect(formatCanvasForAgent(read)).not.toMatch(globalNumber)
  })

  it.each(broken)('timeline: %s with a persisted old 「镜头 7」 label → only the node name', (_name, node) => {
    expect(fullClipName(timelineClipName({ label: '镜头 7', sourceNodeId: node.id }, node, source, t))).toBe('雨棚草图')
    const untitled = { ...node, title: '' } as GenerationCanvasNode
    expect(fullClipName(timelineClipName({ label: '镜头 7', sourceNodeId: node.id }, untitled, source, t))).toBe('')
  })

  it('timeline: the node is gone → the old 「镜头 7」 / 「Shot 7」 text is not shown, an ordinary name is', () => {
    expect(fullClipName(timelineClipName({ label: '镜头 7', sourceNodeId: 'deleted' }, undefined, source, t))).toBe('')
    expect(fullClipName(timelineClipName({ label: 'Shot 7', sourceNodeId: 'deleted' }, undefined, source, t))).toBe('')
    expect(fullClipName(timelineClipName({ label: '雨棚草图', sourceNodeId: 'deleted' }, undefined, source, t))).toBe('雨棚草图')
    expect(fullClipName(timelineClipName({ label: '导入的配乐' }, undefined, source, t))).toBe('导入的配乐')
  })
})

it('keeps the editable title and drops video role badges in both languages', async () => {
  const render = (title: string, shotIndex?: number) => renderToStaticMarkup(React.createElement(NodeShotLabel, {
    node: { ...shot, kind: 'video', title, meta: {}, shotIndex }, canvas: true,
    children: React.createElement('span', { 'data-edit-title': true }, title),
  })).replace(/<[^>]+>/g, '')
  expect(render('视频')).toBe('视频')
  expect(render('Video')).toBe('Video')
  expect(render('视频', 7)).toBe('镜 07')
  expect(render('Video', 7)).toBe('镜 07')
  expect(render('海边', 7)).toBe('镜 07 · 海边')
  expect(render('海边')).toBe('海边')
  await i18n.changeLanguage('en')
  try {
    expect(render('视频')).toBe('视频')
    expect(render('视频', 7)).toBe('Shot 07')
    expect(render('Video', 7)).toBe('Shot 07')
    expect(render('海边', 7)).toBe('Shot 07 · 海边')
    expect(render('海边')).toBe('海边')
  } finally { await i18n.changeLanguage('zh-CN') }
})
