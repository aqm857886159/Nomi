// @vitest-environment jsdom
// 「指一处」按下时每张卡都得接得住：整卡、缩远后的简图、没有图的卡都一样。
// 2026-12-31 实测：那一层挂在整卡的卡面里，缩到 40% 以下的卡没有它，一拖就把卡搬走、选中、弹出生成框。
import React, { act } from 'react'
import { ReactFlowProvider } from '@xyflow/react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { NodeOutsideRowsHidden } from '../../generationCanvas/nodes/nodeOutsideRows'
import { toGenerationFlowNodes } from '../../generationCanvas/reactFlow/generationCanvasReactFlowAdapter'
import { GenerationFlowNodeView } from '../../generationCanvas/reactFlow/GenerationCanvasReactFlowNodes'
import { startPointing, stopPointing } from './pointedThings'

vi.mock('../../generationCanvas/nodes/renderRegistry', () => ({
  getGenerationNodeComponentForNode: () => function StubNode() { return <article data-full-card="" /> },
  getGenerationNodeIcon: () => () => null,
}))

const picture = { id: 'v1', type: 'image' as const, url: 'nomi-local://asset/fixture/cup.png', createdAt: 1 }
const NODES = [
  { id: 'image', kind: 'image', result: picture },
  { id: 'video', kind: 'video', result: { ...picture, type: 'video' as const, url: 'nomi-local://asset/fixture/cup.mp4', thumbnailUrl: picture.url } },
  { id: 'text', kind: 'text' },
  { id: 'empty', kind: 'image' },
].map((node) => ({ title: node.id, categoryId: 'shots', status: 'idle', position: { x: 0, y: 0 }, size: { width: 320, height: 180 }, ...node })) as unknown as GenerationCanvasNode[]

let host: HTMLDivElement
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => { stopPointing(); root.unmount() })
  host.remove()
  vi.unstubAllGlobals()
})

const render = (far: boolean, readOnly = false): Promise<void> => act(async () => root.render(
  <ReactFlowProvider>
    <NodeOutsideRowsHidden.Provider value={far}>
      {toGenerationFlowNodes(NODES, new Set(), readOnly).map((node) => (
        <GenerationFlowNodeView key={node.id} {...node} type="generation" selected={false} dragging={false} draggable selectable deletable
          isConnectable={false} zIndex={0} positionAbsoluteX={0} positionAbsoluteY={0} />
      ))}
    </NodeOutsideRowsHidden.Provider>
  </ReactFlowProvider>,
))
const layers = (): string[] => [...host.querySelectorAll<HTMLElement>('[data-pointed-layer][data-pointing]')].map((el) => el.dataset.pointedLayer!)

describe('指一处：画布上每张卡都接得住', () => {
  it.each([['整卡', false], ['缩远后的简图', true]] as const)('%s', async (_name, far) => {
    await render(far)
    expect(host.querySelectorAll('[data-full-card]').length > 0).toBe(!far)
    expect(layers()).toEqual([])
    await act(async () => startPointing())
    expect(layers()).toEqual(NODES.map((node) => node.id))
  })

  it('只读的画布不接', async () => {
    await render(true, true)
    await act(async () => startPointing())
    expect(layers()).toEqual([])
  })
})
