import { ReactFlowProvider } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createReactTestRenderer } from '../../ai/v4/testReactRenderer'
import { getCanvasGroupBoxes } from '../components/generationCanvasGeometry'
import { projectCollapsedGroups } from '../model/canvasCardStackModel'
import type { GenerationCanvasNode, NodeGroup } from '../model/generationCanvasTypes'
import { readGroupPort } from '../model/groupPort'
import { resolveSelectedGroupId } from '../model/selectedGroup'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { toGenerationFlowNodes, type GenerationFlowNode } from './generationCanvasReactFlowAdapter'
import { GenerationFlowNodeView } from './GenerationCanvasReactFlowNodes'
import { resolveGenerationFlowConnectionAffordance } from './generationCanvasReactFlowVisualContract'
import { projectGroupConnectionPorts } from './groupConnectionPorts'

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock('../nodes/renderRegistry', () => ({
  getGenerationNodeComponentForNode: () => function StubNode() { return null },
}))

function member(id: string, kind: GenerationCanvasNode['kind'], x = 100): GenerationCanvasNode {
  return { id, kind, groupId: 'g', categoryId: 'shots', title: id, position: { x, y: 120 }, size: { width: 240, height: 135 } }
}

function projectSelection(members: GenerationCanvasNode[], options: { collapsed?: boolean; missingId?: string } = {}) {
  const ids = members.map((node) => node.id)
  const group: NodeGroup = {
    id: 'g', name: 'Group', categoryId: 'shots', createdAt: 0, updatedAt: 0,
    nodeIds: options.missingId ? [...ids, options.missingId] : ids,
    collapsed: Boolean(options.collapsed),
  }
  const selectedNodeIds = group.collapsed ? [] : ids
  const selectedGroupId = resolveSelectedGroupId({
    selectedFrameId: group.collapsed ? group.id : null, selectedNodeIds, groups: [group], existingNodeIds: new Set(ids),
  })
  expect(selectedGroupId).toBe(group.id)
  const projection = projectCollapsedGroups(members, [], [group])
  const boxes = getCanvasGroupBoxes(group.collapsed ? [] : [group], projection.visibleNodes)
  if (!group.collapsed) expect(boxes[0].memberCount).toBe(members.length)
  const nodes = projectGroupConnectionPorts({ ...projection, boxes, selectedGroupId })
  useGenerationCanvasStore.setState({ selectedNodeIds, pendingConnectionSourceId: '' })
  return toGenerationFlowNodes(nodes, new Set(selectedNodeIds), false)
}

function magneticOwners(flowNodes: GenerationFlowNode[]) {
  const sides = ['left', 'right'] as const
  return flowNodes.filter(({ data }) => sides.some((side) =>
    resolveGenerationFlowConnectionAffordance(data.generationNode, side, data.primarySelection, '', Boolean(data.ownedByGroupPort)) === 'magnetic',
  )).map(({ id }) => id)
}

function renderHandles(flowNodes: GenerationFlowNode[]) {
  const captured: Array<{ props: Record<string, unknown> }> = []
  const renderer = createReactTestRenderer({
    createInstance: (_type, props) => {
      const instance = { props }
      if (props['data-affordance']) captured.push(instance)
      return instance
    },
  })
  try {
    renderer.render(
      <ReactFlowProvider initialNodes={flowNodes} initialEdges={[]}>
        {flowNodes.map((node) => (
          <GenerationFlowNodeView
            key={node.id}
            {...node}
            type="generation"
            selected={Boolean(node.selected)}
            dragging={false}
            draggable={node.draggable ?? true}
            selectable={Boolean(node.selectable)}
            deletable={node.deletable ?? true}
            isConnectable={Boolean(node.connectable)}
            zIndex={node.zIndex ?? 0}
            positionAbsoluteX={node.position.x}
            positionAbsoluteY={node.position.y}
          />
        ))}
      </ReactFlowProvider>,
    )
    renderer.flushPassiveEffects()
    const sidesFor = (affordance: string) => captured
      .filter(({ props }) => props['data-affordance'] === affordance)
      .map(({ props }) => props['data-side']).sort()
    return { magnetic: sidesFor('magnetic'), hover: sidesFor('hover'), hidden: sidesFor('hidden') }
  } finally {
    renderer.close()
  }
}

describe('group connection handles across the entire React Flow projection', () => {
  const { selectedNodeIds, pendingConnectionSourceId } = useGenerationCanvasStore.getState()

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', false)
  })

  afterEach(() => {
    useGenerationCanvasStore.setState({ selectedNodeIds, pendingConnectionSourceId })
    vi.unstubAllGlobals()
  })

  it.each([
    { kind: 'image', missingId: undefined, sides: ['left', 'right'] },
    { kind: 'image', missingId: 'deleted', sides: ['left', 'right'] },
    { kind: 'asset', missingId: undefined, sides: ['right'] },
    { kind: 'clip', missingId: undefined, sides: ['left'] },
  ] as const)('only the $kind member owns the expanded selection (missing id = $missingId)', ({ kind, missingId, sides }) => {
    const flowNodes = projectSelection([member('a', kind)], { missingId })
    // Count every projected node, including non-selectable ports that never get primarySelection.
    const handles = renderHandles(flowNodes)
    expect.soft(flowNodes.filter(({ data }) => readGroupPort(data.generationNode))).toEqual([])
    expect.soft(magneticOwners(flowNodes)).toEqual(['a'])
    expect(handles.magnetic).toEqual(sides)
    expect(handles.hover).toEqual([])
  })

  it('keeps both rings on the selected expanded group and hides member handles so the group port owns + exclusively', () => {
    const flowNodes = projectSelection([member('a', 'image'), member('b', 'image', 500)])
    const ports = flowNodes.map(({ data }) => readGroupPort(data.generationNode)).filter(Boolean)
    expect(ports).toEqual([{ groupId: 'g', selected: true }])
    expect(magneticOwners(flowNodes)).toEqual(['g'])
    expect(renderHandles(flowNodes)).toEqual({ magnetic: ['left', 'right'], hover: [], hidden: ['left', 'left', 'right', 'right'] })
  })

  it('keeps the selected collapsed proxy as the only port when its sole member is hidden', () => {
    const flowNodes = projectSelection([member('a', 'image')], { collapsed: true })
    expect(flowNodes.map(({ data }) => readGroupPort(data.generationNode))).toEqual([{ groupId: 'g', selected: true }])
    expect(magneticOwners(flowNodes)).toEqual(['g'])
    expect(renderHandles(flowNodes)).toEqual({ magnetic: ['left', 'right'], hover: [], hidden: [] })
  })
})
