// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import type { GenerationCanvasNode, GenerationNodeResult } from '../model/generationCanvasTypes'
import { resolveNodeVisualSize } from '../nodes/nodeSizing'
import { computeNodeMediaMeasurementPatch } from '../nodes/useNodeMediaMeasurement'
import { NodeVersionCardsHost } from '../nodes/versionCards/NodeVersionCardsHost'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { CANVAS_RESULT_DRAG_MIME, createNodeFromDraggedResult, parseCanvasResultDrag } from './canvasResultDrag'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
// jsdom 不解码图片。只替换延后加载的 img，起拖仍经 React 版本卡和真实的拖放数据入口。
vi.mock('../nodes/DeferredNodeMedia', () => ({
  DeferredNodeImage: ({ src }: { src: string }) => <img src={src} alt="" />,
}))

const cursor = { x: -520.3, y: 330.2 }
const old = { id: 'old', type: 'image', url: 'old.png', createdAt: 1 } as const

async function dragVersion(version: GenerationNodeResult, width: number, height: number) {
  const main = { ...old, id: 'main', url: 'main.png', createdAt: 2 }
  const node: GenerationCanvasNode = {
    id: 'stack', kind: 'image', title: 'Stack', position: { x: 0, y: 0 },
    result: main, history: [main, version], resultStackOpen: true, resultStackSide: 'right',
    meta: { imageWidth: 800, imageHeight: 600 },
  }
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [node], edges: [], groups: [], selectedNodeIds: [] })
  const host = document.createElement('div')
  const root = createRoot(host)
  const data = new Map<string, string>()
  try {
    // 第一个 img 属于别的卡。原生事件的 currentTarget 是委托根，只有 React 事件指向拖起的版本。
    await act(async () => root.render(<>
      <img src={main.url} alt="" />
      <NodeVersionCardsHost node={node} nodeSize={resolveNodeVisualSize(node)} readOnly={false} onFeedback={vi.fn()} />
    </>))
    const card = host.querySelector<HTMLElement>('[data-version-identity="old"]')!
    Object.defineProperties(card.querySelector('img')!, { naturalWidth: { value: width }, naturalHeight: { value: height } })
    card.dispatchEvent(Object.assign(new MouseEvent('dragstart', { bubbles: true, altKey: true }), {
      dataTransfer: { setData: data.set.bind(data), setDragImage: vi.fn() },
    }))
  } finally {
    await act(async () => root.unmount())
  }
  const payload = parseCanvasResultDrag(data.get(CANVAS_RESULT_DRAG_MIME)!)!
  const id = createNodeFromDraggedResult(payload, cursor)
  const copy = useGenerationCanvasStore.getState().nodes.find(candidate => candidate.id === id)!
  expect(copy.result?.url).toBe(version.url)
  return copy
}

describe.each([
  ['landscape', 1920, 1080], ['portrait', 1080, 1920], ['square', 1080, 1080],
] as const)('Alt-drag an old %s version', (_, width, height) => {
  it.each(['original', 'preview'])('stays within 3px after decoding when dragging the %s', async mode => {
    const preview = mode === 'preview'
    const copy = preview
      ? await dragVersion({ ...old, thumbnailUrl: 'thumb.png' }, width / 6, height / 6)
      : await dragVersion(old, width, height)
    const patch = computeNodeMediaMeasurementPatch(copy, copy.result, { kind: 'image', sourceUrl: old.url, width, height })
    for (const node of [{ ...copy, ...patch }, copy]) {
      const size = resolveNodeVisualSize(node)
      const dx = node.position.x + size.width / 2 - cursor.x
      const dy = node.position.y + size.height / 2 - cursor.y
      expect(Math.hypot(dx, dy)).toBeLessThanOrEqual(3)
      expect(size.width / size.height).toBeCloseTo(width / height)
    }
    expect(copy.meta?.imageWidth).toBe(preview ? undefined : width)
    expect(copy.meta?.imageHeight).toBe(preview ? undefined : height)
  })
})

it('keeps the old version’s recorded pixels when its preview is rounded', async () => {
  const copy = await dragVersion({ ...old, thumbnailUrl: 'thumb.png', raw: { width: 4001, height: 3001 } }, 320, 240)
  expect(copy.meta).toMatchObject({ imageWidth: 4001, imageHeight: 3001 })
})

it('uses a recorded portrait ratio before the preview loads, even below the default minimum width', async () => {
  const copy = await dragVersion({ ...old, thumbnailUrl: 'thumb.png', raw: { aspectRatio: 1 / 3 } }, 0, 0)
  const size = resolveNodeVisualSize(copy)
  expect(size.width / size.height).toBeCloseTo(1 / 3)
  expect(copy.meta?.imageWidth).toBeUndefined()
  expect(Math.hypot(copy.position.x + size.width / 2 - cursor.x, copy.position.y + size.height / 2 - cursor.y)).toBeLessThanOrEqual(3)
})
