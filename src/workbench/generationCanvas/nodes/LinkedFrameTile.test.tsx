// @vitest-environment jsdom
// 首帧接上一镜（#575）：格子不能是空的「+」，画的那条视频和发送时抽尾帧的那条是同一个地址，重出一版跟着换。
import React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { MODEL_ARCHETYPES } from '../../../../electron/shared/modelArchetypes/builtInCatalog'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { createGenerationNode } from '../model/graphOps'
import { resolveGenerationReferences } from '../runner/generationReferenceResolver'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { resolveReferenceRowSlots } from './controls/referenceRowSlots'
import { resolveNodeAssetSlotValues } from './controls/nodeAssetSlotValues'
import { linkedFrameCells } from './linkedFrameCells'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const video = (url?: string): GenerationCanvasNode => ({
  ...createGenerationNode({ id: 'prev', kind: 'video', prompt: '上一镜' }),
  ...(url ? { result: { id: url, type: 'video' as const, url, createdAt: 1 } } : {}),
})
const v1 = 'nomi-local://asset/p/v1.mp4'
const v2 = 'nomi-local://asset/p/v2.mp4'

function shotAfter(previous: GenerationCanvasNode, archetypeId: string, modeId: string) {
  const node = { ...createGenerationNode({ id: 'n', kind: 'video', prompt: '下一镜' }), meta: { archetype: { id: archetypeId, modeId } } }
  const edges = [{ id: 'relay', source: 'prev', target: 'n', mode: 'first_frame' as const }] as GenerationCanvasEdge[]
  return { node, nodes: [previous, node], edges }
}

function cells({ node, nodes, edges }: ReturnType<typeof shotAfter>) {
  const row = resolveReferenceRowSlots({ node, graph: { nodes, edges }, isVideoLike: true, model: null, imageCatalogConfig: null, frameLabels: { first: '首帧', last: '尾帧' } })
  return { row, values: resolveNodeAssetSlotValues({ node, nodes, edges, meta: node.meta || {}, archMode: row.mode, slotReachByKey: {}, imageUrlSlots: row.imageUrlSlots, arraySlots: row.arraySlots, sourceVideoSlot: row.sourceVideoSlot, frameFallback: row.frameFallback }) }
}

let root: Root | null = null
afterEach(() => { act(() => root?.unmount()); root = null })

describe('首帧接上一镜的那一格', () => {
  it('每个有首帧格的档案方式：接上一镜（出好 / 没出好）都不是空格', () => {
    const empty: string[] = []
    let seen = 0
    for (const archetype of MODEL_ARCHETYPES) {
      for (const mode of archetype.modes) {
        if (!mode.slots.some((slot) => slot.kind === 'first_frame') || mode.slots.some((slot) => slot.kind === 'video_ref' || slot.kind === 'source_video')) continue
        for (const previous of [video(v1), video()]) {
          const graph = shotAfter(previous, archetype.id, mode.id)
          const { row, values } = cells(graph)
          if (row.mode?.id !== mode.id) continue
          seen += 1
          const first = row.imageUrlSlots.find((slot) => slot.group === 'first_frame')
          if (!first || !(values.frameLinksByKey[first.key] || values.assetValuesByKey[first.key])) empty.push(`${archetype.id}/${mode.id}`)
        }
      }
    }
    expect(seen).toBeGreaterThan(50)
    expect(empty).toEqual([])
  })

  it('上一镜重出一版：格子换成新那版，和发送抽尾帧的是同一条视频', async () => {
    const graph = shotAfter(video(v1), 'seedance-2', 'first')
    useGenerationCanvasStore.setState({ nodes: graph.nodes, edges: graph.edges })
    const { row, values } = cells(graph)
    const key = row.imageUrlSlots.find((slot) => slot.group === 'first_frame')!.key
    const host = document.createElement('div')
    root = createRoot(host)
    await act(async () => root!.render(<>{linkedFrameCells(values.frameLinksByKey, undefined, false)[key]}</>))
    const shown = () => host.querySelector('video')?.getAttribute('src')
    const sent = () => resolveGenerationReferences(graph.node, useGenerationCanvasStore.getState()).relayFromVideoUrl
    expect(shown()).toBe(v1)
    expect(sent()).toBe(v1)
    await act(async () => useGenerationCanvasStore.setState({ nodes: [video(v2), graph.node] }))
    expect(shown()).toBe(v2)
    expect(sent()).toBe(v2)
  })
})
