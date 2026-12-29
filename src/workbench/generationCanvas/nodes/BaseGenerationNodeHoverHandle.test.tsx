import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (k: string) => k }),
}))
vi.mock('../store/generationCanvasStore', () => ({
  useGenerationCanvasStore: Object.assign(
    (select: (s: unknown) => unknown) => select({
      nodes: [{
        id: 'vid-1',
        kind: 'video',
        title: '镜头一',
        prompt: '',
        categoryId: 'shots',
        position: { x: 0, y: 0 },
        status: 'success',
        result: { id: 'r1', type: 'video', url: 'file:///vid.mp4', createdAt: 1 },
      }],
      edges: [],
      selectedNodeIds: [],
      selectNode: vi.fn(),
      captureHistory: vi.fn(),
      commitPersistedChange: vi.fn(),
      moveNode: vi.fn(),
      moveSelectedNodes: vi.fn(),
      updateNode: vi.fn(),
    }),
    { getState: () => ({ nodes: [], edges: [], selectedNodeIds: [] }) },
  ),
}))
vi.mock('@xyflow/react', () => ({
  useViewportStore: (selector?: (state: { transform: [number, number, number] }) => unknown) =>
    selector ? selector({ transform: [0, 0, 1] }) : { transform: [0, 0, 1] },
  useNodesStore: () => false,
  useConnectionStore: () => false,
  useOptionsStore: () => false,
  useViewport: () => ({ x: 0, y: 0, zoom: 1 }),
  Handle: () => null,
  Position: { Left: 'left', Right: 'right' },
}))

import BaseGenerationNode from './BaseGenerationNode'
import { NodeLabelRow } from './NodeLabelRow'

describe('BaseGenerationNode hover timeline handle (R256-04)', () => {
  it('does not mount an unhovered add-to-timeline button under NodeLabelRow on an unselected video node', () => {
    const html = renderToStaticMarkup(React.createElement(BaseGenerationNode, {
      node: {
        id: 'vid-1',
        kind: 'video',
        title: '镜头一',
        prompt: '',
        categoryId: 'shots',
        position: { x: 0, y: 0 },
        status: 'success',
        result: { id: 'r1', type: 'video', url: 'file:///vid.mp4', createdAt: 1 },
      },
      selected: false,
    }))
    expect(html).toContain('data-node-label-row="true"')
    expect(html).not.toContain('data-node-timeline-hover-handle')
    expect(html).not.toContain('data-toolbar-action="add-to-timeline"')
  })

  it('reserves right-side space on NodeLabelRow when timeline hover handle is active', () => {
    const html = renderToStaticMarkup(<NodeLabelRow reserveTimelineHandle>Title</NodeLabelRow>)
    expect(html).toContain('right-11')
  })
})
