import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import NodeInputReferenceEntry from './NodeInputReferenceEntry'
import { AssetAddTile } from '../../assets/AssetTile'
import type { GenerationCanvasNode, GenerationCanvasEdge } from '../model/generationCanvasTypes'

const fixture = vi.hoisted(() => ({ nodes: [] as GenerationCanvasNode[], edges: [] as GenerationCanvasEdge[] }))
vi.mock('react-i18next', () => ({ initReactI18next: { type: '3rdParty', init: () => {} }, useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('../../project/useOpenProjectId', () => ({ useOpenProjectId: () => null }))
vi.mock('../store/generationCanvasStore', () => ({ useGenerationCanvasStore: (select: (state: typeof fixture) => unknown) => select(fixture) }))
vi.mock('../quickActions/nodeInputActions', () => ({ addAssetInput: vi.fn(), addUploadedInput: vi.fn()}))

describe('参考那一排的加号', () => {
  it.each(['empty', 'image', 'video', 'audio'] as const)('reuses the exact original add box with %s references', kind => {
    fixture.nodes = kind === 'empty' ? [] : [{
      id: 'source', kind, title: 'Source', position: { x: 0, y: 0 },
      result: { id: 'result', type: kind, url: `nomi-local://asset/${kind}` },
    } as GenerationCanvasNode]
    fixture.edges = kind === 'empty' ? [] : [{ id: 'edge', source: 'source', target: 'target' } as GenerationCanvasEdge]
    const html = renderToStaticMarkup(<NodeInputReferenceEntry nodeId="target" />)
    const original = renderToStaticMarkup(<AssetAddTile data-reference-entry="true" data-board="tab.plus" onClick={() => {}} />)
    expect(html).toContain(original)
    expect(html.match(/data-asset-add-tile="true"/g)).toHaveLength(1)
    expect(html.match(/data-reference-entry="true"/g)).toHaveLength(1)
    expect(html).not.toContain('data-reference-add=')
    if (kind !== 'empty') expect(html).toContain(`data-asset-tile="${kind}"`)
  })

  it.each([
    { name: '没有提示词框：开挑图窗', onOpenMentions: undefined },
    { name: '有提示词框：开打 @ 那张列表', onOpenMentions: vi.fn() },
  ])('+ 排在最左，只有这一个入口（$name）', ({ onOpenMentions }) => {
    fixture.nodes = [{ id: 'source', kind: 'image', title: 'Source', position: { x: 0, y: 0 }, result: { id: 'r', type: 'image', url: 'nomi-local://asset/a', createdAt: 1 } } as GenerationCanvasNode]
    fixture.edges = [{ id: 'edge', source: 'source', target: 'target' } as GenerationCanvasEdge]
    const html = renderToStaticMarkup(<NodeInputReferenceEntry nodeId="target" onOpenMentions={onOpenMentions} />)
    expect(html).not.toContain('tabler-icon-pointer')
    expect(html.indexOf('data-reference-entry')).toBeLessThan(html.indexOf('data-asset-tile='))
  })
})
