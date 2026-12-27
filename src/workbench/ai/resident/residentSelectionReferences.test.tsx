// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import type { V4ComposerReference } from '../v4/agentPanelV4Types'
import { captureResidentSendContext } from './ResidentComposerContext'
import { useResidentSelectionReferences } from './residentSelectionReferences'

const shot = (id: string, title: string): GenerationCanvasNode => ({
  id, kind: 'image', title, position: { x: 0, y: 0 }, prompt: '',
  result: { id: `${id}-r`, type: 'image', url: `nomi-local://${id}.png`, createdAt: 0 },
})
const NODES = [shot('n1', '开场'), shot('n2', '进门'), shot('n3', '回头'), shot('n4', '合影')]

let root: Root
let shown: readonly V4ComposerReference[]
let renders: number
function Probe() {
  shown = useResidentSelectionReferences('generation', () => true)
  renders += 1
  return null
}
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  renders = 0
  useGenerationCanvasStore.setState({ nodes: NODES, selectedNodeIds: [] })
  root = createRoot(document.createElement('div'))
  act(() => root.render(<Probe />))
})
afterEach(() => act(() => root.unmount()))
const select = (...ids: string[]) => act(() => useGenerationCanvasStore.getState().selectNodes(ids))
const sent = () => captureResidentSendContext('generation', '改一下', []).context.contextSnapshot.handles
  .filter((handle) => handle.kind === 'canvasNode').map((handle) => handle.display.title)

it('画布上选中什么，输入框就摆什么，带着那张画面；和发出去的是同一批；点掉一颗 = 在画布上取消选中', () => {
  expect(shown).toEqual([])
  select('n2', 'n1')
  expect(shown.map(({ label, pictures }) => [label, pictures?.[0]?.renderUrl])).toEqual([['进门', 'nomi-local://n2.png'], ['开场', 'nomi-local://n1.png']])
  expect(sent()).toEqual(shown.map(({ label }) => label))
  act(() => shown[0].onRemove())
  expect(useGenerationCanvasStore.getState().selectedNodeIds).toEqual(['n1'])
  expect(shown.map(({ label }) => label)).toEqual(['开场'])
})

it('选中四样以上并成一颗，不把输入框顶高；点掉它 = 全部取消选中', () => {
  select('n1', 'n2', 'n3', 'n4')
  expect(shown).toHaveLength(1)
  expect(shown[0].pictures).toHaveLength(3)
  expect(sent()).toHaveLength(4)
  act(() => shown[0].onRemove())
  expect(useGenerationCanvasStore.getState().selectedNodeIds).toEqual([])
})

it('拖着选中的卡走时，面板不跟着重画', () => {
  select('n1')
  const before = renders
  act(() => useGenerationCanvasStore.setState((state) => ({ nodes: state.nodes.map((node) => ({ ...node, position: { x: node.position.x + 9, y: 4 } })) })))
  expect(renders).toBe(before)
})
