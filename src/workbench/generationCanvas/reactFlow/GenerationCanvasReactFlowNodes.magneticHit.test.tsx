import React from 'react'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { ReactFlowProvider, useReactFlowStoreApi, type NodeProps } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createReactTestRenderer } from '../../ai/v4/testReactRenderer'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { toGenerationFlowNode, type GenerationFlowNode } from './generationCanvasReactFlowAdapter'
import { GenerationFlowHandleMenuScope, type GenerationFlowHandleMenuRequest } from './generationFlowNodeContext'
import { GenerationFlowNodeView } from './GenerationCanvasReactFlowNodes'

const capturedStubProps: Array<{ isMultiSelectActive?: boolean; selected?: boolean }> = []

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock('../nodes/renderRegistry', () => ({
  getGenerationNodeComponentForNode: () => function StubNode(props: { isMultiSelectActive?: boolean; selected?: boolean }) {
    capturedStubProps.push({ isMultiSelectActive: props.isMultiSelectActive, selected: props.selected })
    return <div data-stub-node="true" />
  },
}))

function imageNode(id: string, x: number, y = 120): GenerationCanvasNode {
  return {
    id,
    kind: 'image',
    title: id,
    position: { x, y },
    size: { width: 240, height: 135 },
    meta: { previewHeight: 135, userResized: true },
  }
}

type CapturedInstance = { type: string; props: Record<string, unknown> }

function makeNodeProps(flowNode: GenerationFlowNode, selected: boolean): NodeProps<GenerationFlowNode> {
  return {
    id: flowNode.id,
    data: flowNode.data,
    selected,
    type: 'generation',
    dragging: false,
    draggable: true,
    selectable: true,
    deletable: true,
    isConnectable: true,
    zIndex: selected ? 5 : 0,
    positionAbsoluteX: flowNode.position.x,
    positionAbsoluteY: flowNode.position.y,
    width: flowNode.width,
    height: flowNode.height,
  } as unknown as NodeProps<GenerationFlowNode>
}

function renderSelectedNodeHandles(
  nodes: GenerationCanvasNode[],
  selectedId: string,
): Record<'left' | 'right', { width?: string; placement?: string; homeX?: string; inset?: string; pointerEvents?: string }> {
  const flowNodes = nodes.map((n) => toGenerationFlowNode(n, n.id === selectedId, false, n.id === selectedId))
  const selected = flowNodes.find((n) => n.id === selectedId)!
  const nodeProps = makeNodeProps(selected, true)

  const captured: CapturedInstance[] = []
  const renderer = createReactTestRenderer({
    createInstance: (type, props) => {
      const instance = { type, props }
      captured.push(instance)
      return instance
    },
    commitUpdate: (instance, props) => {
      instance.props = props
    },
  })
  try {
    renderer.render(
      <ReactFlowProvider initialNodes={flowNodes} initialEdges={[]}>
        <GenerationFlowNodeView {...nodeProps} />
      </ReactFlowProvider>,
    )
    renderer.flushPassiveEffects()
    const result = {} as Record<'left' | 'right', { width?: string; placement?: string; homeX?: string; inset?: string; pointerEvents?: string }>
    for (const el of captured) {
      if (el.type !== 'span') continue
      if (typeof el.props.className !== 'string' || !el.props.className.includes('generation-canvas-react-flow__handle-hit')) continue
      const side = el.props['data-side'] as 'left' | 'right' | undefined
      const style = el.props.style as { width?: string; left?: string; right?: string; pointerEvents?: string } | undefined
      if (side) {
        result[side] = {
          width: style?.width,
          placement: el.props['data-placement'] as string | undefined,
          homeX: el.props['data-home-x'] as string | undefined,
          inset: side === 'left' ? style?.right : style?.left,
          pointerEvents: style?.pointerEvents,
        }
      }
    }
    return result
  } finally {
    renderer.close()
  }
}

describe('GenerationFlowNodeView · 把手命中带、紧邻骑边、悬停零重渲与多选点击守卫', () => {
  const initialSelected = useGenerationCanvasStore.getState().selectedNodeIds
  const initialPending = useGenerationCanvasStore.getState().pendingConnectionSourceId

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', false)
    useGenerationCanvasStore.setState({ selectedNodeIds: [], pendingConnectionSourceId: '' })
  })

  afterEach(() => {
    vi.useRealTimers()
    useGenerationCanvasStore.setState({ selectedNodeIds: initialSelected, pendingConnectionSourceId: initialPending })
    vi.unstubAllGlobals()
  })

  it('选中卡两侧存在 80px 左邻卡与 64px 右邻卡时，左右 .handle-hit 实际渲染为 78px 与 62px；开阔侧保持 112px', () => {
    const crowded = renderSelectedNodeHandles(
      [imageNode('ref-left', 100), imageNode('main-center', 420), imageNode('derived-right', 724)],
      'main-center',
    )
    expect(crowded.left).toEqual({ width: '78px', placement: 'outside', homeX: '50px', inset: '0px', pointerEvents: undefined })
    expect(crowded.right).toEqual({ width: '62px', placement: 'outside', homeX: '28px', inset: '0px', pointerEvents: undefined })

    const open = renderSelectedNodeHandles([imageNode('main-center', 420)], 'main-center')
    expect(open.left).toEqual({ width: '112px', placement: 'outside', homeX: '84px', inset: '0px', pointerEvents: undefined })
    expect(open.right).toEqual({ width: '112px', placement: 'outside', homeX: '28px', inset: '0px', pointerEvents: undefined })
  })

  it('两卡只隔 20px 或紧贴重叠时，该侧切换为骑边 straddle（宽 36px、不退成 0px、不盖邻卡）', () => {
    const gap20 = renderSelectedNodeHandles(
      [imageNode('close-left', 160), imageNode('main-center', 420)], // 160 + 240 = 400 → gap = 20
      'main-center',
    )
    expect(gap20.left).toEqual({ width: '36px', placement: 'straddle', homeX: '18px', inset: '-18px', pointerEvents: undefined })
    expect(gap20.right).toEqual({ width: '112px', placement: 'outside', homeX: '28px', inset: '0px', pointerEvents: undefined })

    const touching = renderSelectedNodeHandles(
      [imageNode('touch-left', 180), imageNode('main-center', 420)], // 180 + 240 = 420 → gap = 0
      'main-center',
    )
    expect(touching.left).toEqual({ width: '36px', placement: 'straddle', homeX: '17px', inset: '-36px', pointerEvents: undefined })
  })

  it('未选中卡平时不挂 .handle-hit、不挂 nodesStore 订阅；悬停只重画把手，整张卡零重渲染，移到空白缓冲后收起', () => {
    vi.useFakeTimers()
    const target = imageNode('idle-card', 420)
    const flowNodes = [toGenerationFlowNode(target, false, false, false)]
    const nodeProps = makeNodeProps(flowNodes[0], false)

    let activeNodesSubscriptions = 0
    let spyInstalled = false
    function NodesStoreSubscriptionSpy(): null {
      const store = useReactFlowStoreApi()
      if (!spyInstalled) {
        spyInstalled = true
        const origSubscribe = store.nodesStore.subscribe.bind(store.nodesStore)
        store.nodesStore.subscribe = ((listener: Parameters<typeof origSubscribe>[0]) => {
          activeNodesSubscriptions += 1
          const unsubscribe = origSubscribe(listener)
          return () => {
            activeNodesSubscriptions -= 1
            unsubscribe()
          }
        }) as typeof origSubscribe
      }
      return null
    }

    const captured: CapturedInstance[] = []
    capturedStubProps.length = 0
    const renderer = createReactTestRenderer({
      createInstance: (type, props) => {
        const instance = { type, props }
        captured.push(instance)
        return instance
      },
      commitUpdate: (instance, props) => {
        instance.props = props
      },
    })
    const createdHits = () => captured.filter(
      (el) => el.type === 'span' && typeof el.props.className === 'string' && el.props.className.includes('generation-canvas-react-flow__handle-hit'),
    )
    const pointerEvent = (nodeId: string | null) => ({
      target: {
        closest: (selector: string) => (selector === '[data-hover-node-id]' && nodeId ? { getAttribute: () => nodeId } : null),
      },
    }) as unknown as React.PointerEvent<HTMLDivElement>

    try {
      renderer.render(
        <ReactFlowProvider initialNodes={flowNodes} initialEdges={[]}>
          <NodesStoreSubscriptionSpy />
          <GenerationFlowHandleMenuScope open={() => {}}>
            <GenerationFlowNodeView {...nodeProps} />
          </GenerationFlowHandleMenuScope>
        </ReactFlowProvider>,
      )
      renderer.flushPassiveEffects()

      // 平时：没有 .handle-hit，也没有多出 nodesStore 订阅；卡片外壳本身不挂各自进出监听
      expect(createdHits()).toHaveLength(0)
      expect(activeNodesSubscriptions).toBe(0)
      expect(capturedStubProps).toHaveLength(1)

      const shell = captured.find(
        (el) => el.type === 'div' && typeof el.props.className === 'string' && el.props.className.includes('generation-canvas-react-flow__node-shell'),
      )!
      expect(shell.props['data-hover-node-id']).toBe('idle-card')
      expect(shell.props.onPointerEnter).toBeUndefined()
      expect(shell.props.onPointerLeave).toBeUndefined()

      const hoverScope = captured.find((el) => el.type === 'div' && el.props['data-canvas-hover-scope'] === 'true')!
      const onPointerOver = hoverScope.props.onPointerOver as (e: React.PointerEvent<HTMLDivElement>) => void
      const onPointerLeave = hoverScope.props.onPointerLeave as () => void

      // 指针移上卡面：左右两个悬停把手出现，宽 48px、静止位同距卡边 28px，整张卡零重渲染！
      onPointerOver(pointerEvent('idle-card'))
      renderer.flushPassiveEffects()
      expect(capturedStubProps).toHaveLength(1)
      expect(createdHits()).toHaveLength(2)
      expect(activeNodesSubscriptions).toBe(2)
      const rightHit = createdHits().find((el) => el.props['data-side'] === 'right')!
      expect((rightHit.props.style as { width?: string }).width).toBe('48px')
      expect(rightHit.props['data-home-x']).toBe('28px')
      expect(rightHit.props['data-placement']).toBe('outside')
      expect(rightHit.props.onPointerEnter).toBeUndefined()

      // 从卡面经空白斜移到圈上（缓冲期内）：圈不能卸载也不能消失
      onPointerOver(pointerEvent(null))
      vi.advanceTimersByTime(80)
      onPointerOver(pointerEvent('idle-card'))
      vi.advanceTimersByTime(200)
      renderer.flushPassiveEffects()
      expect(createdHits()).toHaveLength(2)
      expect(activeNodesSubscriptions).toBe(2)
      expect(capturedStubProps).toHaveLength(1)

      // 真正移到空白：160ms 后卸载命中带并释放全部 nodesStore 订阅，整张卡依然零重渲染
      onPointerOver(pointerEvent(null))
      vi.advanceTimersByTime(200)
      renderer.flushPassiveEffects()
      expect(activeNodesSubscriptions).toBe(0)
      expect(capturedStubProps).toHaveLength(1)

      // 再次移入后直接离开画布：立即清掉，不等 160ms
      onPointerOver(pointerEvent('idle-card'))
      renderer.flushPassiveEffects()
      expect(createdHits()).toHaveLength(4)
      expect(activeNodesSubscriptions).toBe(2)
      onPointerLeave()
      renderer.flushPassiveEffects()
      expect(activeNodesSubscriptions).toBe(0)
      expect(capturedStubProps).toHaveLength(1)
    } finally {
      renderer.close()
    }
  })

  it('进 A 没有收到 A 的离开、直接进 B：A 立刻没有圈，只有 B 有圈，且两张卡面零重渲染', () => {
    const a = imageNode('card-a', 100)
    const b = imageNode('card-b', 460)
    const flowNodes = [toGenerationFlowNode(a, false, false, false), toGenerationFlowNode(b, false, false, false)]

    let activeNodesSubscriptions = 0
    let spyInstalled = false
    function NodesStoreSubscriptionSpy(): null {
      const store = useReactFlowStoreApi()
      if (!spyInstalled) {
        spyInstalled = true
        const origSubscribe = store.nodesStore.subscribe.bind(store.nodesStore)
        store.nodesStore.subscribe = ((listener: Parameters<typeof origSubscribe>[0]) => {
          activeNodesSubscriptions += 1
          const unsubscribe = origSubscribe(listener)
          return () => {
            activeNodesSubscriptions -= 1
            unsubscribe()
          }
        }) as typeof origSubscribe
      }
      return null
    }

    const captured: CapturedInstance[] = []
    capturedStubProps.length = 0
    const renderer = createReactTestRenderer({
      createInstance: (type, props) => {
        const instance = { type, props }
        captured.push(instance)
        return instance
      },
      commitUpdate: (instance, props) => {
        instance.props = props
      },
    })
    const pointerEvent = (nodeId: string | null) => ({
      target: {
        closest: (selector: string) => (selector === '[data-hover-node-id]' && nodeId ? { getAttribute: () => nodeId } : null),
      },
    }) as unknown as React.PointerEvent<HTMLDivElement>
    const createdHits = () => captured.filter(
      (el) => el.type === 'span' && typeof el.props.className === 'string' && el.props.className.includes('generation-canvas-react-flow__handle-hit'),
    )

    try {
      renderer.render(
        <ReactFlowProvider initialNodes={flowNodes} initialEdges={[]}>
          <NodesStoreSubscriptionSpy />
          <GenerationFlowHandleMenuScope open={() => {}}>
            <GenerationFlowNodeView {...makeNodeProps(flowNodes[0], false)} />
            <GenerationFlowNodeView {...makeNodeProps(flowNodes[1], false)} />
          </GenerationFlowHandleMenuScope>
        </ReactFlowProvider>,
      )
      renderer.flushPassiveEffects()
      expect(capturedStubProps).toHaveLength(2)
      expect(activeNodesSubscriptions).toBe(0)

      const hoverScope = captured.find((el) => el.type === 'div' && el.props['data-canvas-hover-scope'] === 'true')!
      const onPointerOver = hoverScope.props.onPointerOver as (e: React.PointerEvent<HTMLDivElement>) => void

      // 进 A：只有 A 挂上 2 个订阅
      onPointerOver(pointerEvent('card-a'))
      renderer.flushPassiveEffects()
      expect(createdHits()).toHaveLength(2)
      expect(activeNodesSubscriptions).toBe(2)

      // 不触发任何 A 的离开，直接进 B：A 的 2 个订阅当场卸载，只剩 B 的 2 个订阅
      onPointerOver(pointerEvent('card-b'))
      renderer.flushPassiveEffects()
      expect(createdHits()).toHaveLength(4)
      expect(activeNodesSubscriptions).toBe(2)
      // 整段切换里 A 和 B 的卡面都零重渲染
      expect(capturedStubProps).toHaveLength(2)
    } finally {
      renderer.close()
    }
  })

  it('进 A 的圈、起线把圈卸掉后又取消、指针已在空白处没收到离开：A 没有圈', () => {
    const a = imageNode('card-a', 100)
    const flowNodes = [toGenerationFlowNode(a, false, false, false)]

    let activeNodesSubscriptions = 0
    let spyInstalled = false
    function NodesStoreSubscriptionSpy(): null {
      const store = useReactFlowStoreApi()
      if (!spyInstalled) {
        spyInstalled = true
        const origSubscribe = store.nodesStore.subscribe.bind(store.nodesStore)
        store.nodesStore.subscribe = ((listener: Parameters<typeof origSubscribe>[0]) => {
          activeNodesSubscriptions += 1
          const unsubscribe = origSubscribe(listener)
          return () => {
            activeNodesSubscriptions -= 1
            unsubscribe()
          }
        }) as typeof origSubscribe
      }
      return null
    }

    const captured: CapturedInstance[] = []
    const renderer = createReactTestRenderer({
      createInstance: (type, props) => {
        const instance = { type, props }
        captured.push(instance)
        return instance
      },
      commitUpdate: (instance, props) => {
        instance.props = props
      },
    })
    const pointerEvent = (nodeId: string | null) => ({
      target: {
        closest: (selector: string) => (selector === '[data-hover-node-id]' && nodeId ? { getAttribute: () => nodeId } : null),
      },
    }) as unknown as React.PointerEvent<HTMLDivElement>

    try {
      renderer.render(
        <ReactFlowProvider initialNodes={flowNodes} initialEdges={[]}>
          <NodesStoreSubscriptionSpy />
          <GenerationFlowHandleMenuScope open={() => {}}>
            <GenerationFlowNodeView {...makeNodeProps(flowNodes[0], false)} />
          </GenerationFlowHandleMenuScope>
        </ReactFlowProvider>,
      )
      renderer.flushPassiveEffects()
      const hoverScope = captured.find((el) => el.type === 'div' && el.props['data-canvas-hover-scope'] === 'true')!
      const onPointerOver = hoverScope.props.onPointerOver as (e: React.PointerEvent<HTMLDivElement>) => void

      // 指针进到 A 的圈上 → 圈挂起
      onPointerOver(pointerEvent('card-a'))
      renderer.flushPassiveEffects()
      expect(activeNodesSubscriptions).toBe(2)

      // 起线 → A 切到 hidden 卸掉圈，且悬停事实当场清空
      useGenerationCanvasStore.setState({ pendingConnectionSourceId: 'card-a' })
      renderer.flushPassiveEffects()
      expect(activeNodesSubscriptions).toBe(0)

      // 取消连线（指针已落空白处、没补发任何离开事件）→ A 不得再冒出残留的圈
      useGenerationCanvasStore.setState({ pendingConnectionSourceId: '' })
      renderer.flushPassiveEffects()
      expect(activeNodesSubscriptions).toBe(0)
    } finally {
      renderer.close()
    }
  })

  it('点一下悬停「+」圈：单选/未选中时开菜单且阻止冒泡；多选两张以上时不开菜单、仍阻止冒泡不把多选变单选', () => {
    const a = imageNode('a', 100)
    const b = imageNode('b', 420)
    const flowNodes = [toGenerationFlowNode(a, false, false, false), toGenerationFlowNode(b, false, false, false)]
    const nodeProps = makeNodeProps(flowNodes[0], false)
    const opened: GenerationFlowHandleMenuRequest[] = []

    const captured: CapturedInstance[] = []
    const renderer = createReactTestRenderer({
      createInstance: (type, props) => {
        const instance = { type, props }
        captured.push(instance)
        return instance
      },
      commitUpdate: (instance, props) => {
        instance.props = props
      },
    })
    try {
      renderer.render(
        <ReactFlowProvider initialNodes={flowNodes} initialEdges={[]}>
          <GenerationFlowHandleMenuScope open={(req) => opened.push(req)}>
            <GenerationFlowNodeView {...nodeProps} />
          </GenerationFlowHandleMenuScope>
        </ReactFlowProvider>,
      )
      renderer.flushPassiveEffects()
      const hoverScope = captured.find((el) => el.type === 'div' && el.props['data-canvas-hover-scope'] === 'true')!
      ;(hoverScope.props.onPointerOver as (e: React.PointerEvent<HTMLDivElement>) => void)({
        target: {
          closest: (selector: string) => (selector === '[data-hover-node-id]' ? { getAttribute: () => 'a' } : null),
        },
      } as unknown as React.PointerEvent<HTMLDivElement>)
      renderer.flushPassiveEffects()
      const rightHit = captured.find(
        (el) => el.type === 'span' && el.props['data-side'] === 'right' && typeof el.props.className === 'string' && el.props.className.includes('generation-canvas-react-flow__handle-hit'),
      )!

      const makeClick = () => {
        const stopPropagation = vi.fn()
        return {
          stopPropagation,
          clientX: 368,
          clientY: 187,
          currentTarget: { querySelector: () => null },
        } as unknown as React.MouseEvent<HTMLSpanElement> & { stopPropagation: ReturnType<typeof vi.fn> }
      }

      // 未选中时点一下圈 → 开菜单 + stopPropagation
      useGenerationCanvasStore.setState({ selectedNodeIds: [] })
      const singleClick = makeClick()
      ;(rightHit.props.onClick as (e: React.MouseEvent<HTMLSpanElement>) => void)(singleClick)
      expect(singleClick.stopPropagation).toHaveBeenCalledTimes(1)
      expect(opened).toHaveLength(1)
      expect(opened[0]).toMatchObject({ nodeId: 'a', side: 'right' })

      // 多选两张以上时点一下圈 → 不开菜单，且 stopPropagation 保住多选不退回单选
      useGenerationCanvasStore.setState({ selectedNodeIds: ['a', 'b'] })
      const multiClick = makeClick()
      ;(rightHit.props.onClick as (e: React.MouseEvent<HTMLSpanElement>) => void)(multiClick)
      expect(multiClick.stopPropagation).toHaveBeenCalledTimes(1)
      expect(opened).toHaveLength(1)
    } finally {
      renderer.close()
    }
  })

  it('全局 CSS 不再把磁吸 .handle-hit 写死成 112px（由组件按实测邻距注入内联宽度）', () => {
    const css = readFileSync(fileURLToPath(new URL('./generationCanvasReactFlow.css', import.meta.url)), 'utf8')
    const rule = css.match(/\.generation-canvas-react-flow__handle--magnetic\s+\.generation-canvas-react-flow__handle-hit\s*\{([^}]*)\}/)?.[1] ?? ''
    expect(rule).not.toMatch(/\bwidth\s*:\s*112px\b/)
  })

  it('刚切换到未选中卡时（selected=true 但 data.primarySelection 尚未回填），单选下同步传给节点 isMultiSelectActive=false，多选传 true', () => {
    const target = imageNode('target-b', 420)
    const flowNodes = [toGenerationFlowNode(target, false, false, false)]
    const nodeProps = makeNodeProps(flowNodes[0], true)

    const mountWithSelectedIds = (selectedNodeIds: string[]) => {
      capturedStubProps.length = 0
      useGenerationCanvasStore.setState({ selectedNodeIds })
      const renderer = createReactTestRenderer({
        createInstance: (type, props) => ({ type, props }),
        commitUpdate: () => {},
      })
      try {
        renderer.render(
          <ReactFlowProvider initialNodes={flowNodes} initialEdges={[]}>
            <GenerationFlowNodeView {...nodeProps} />
          </ReactFlowProvider>,
        )
        renderer.flushPassiveEffects()
        return capturedStubProps.at(-1)
      } finally {
        renderer.close()
      }
    }

    expect(mountWithSelectedIds(['target-b'])).toEqual({ selected: true, isMultiSelectActive: false })
    expect(mountWithSelectedIds(['other-a', 'target-b'])).toEqual({ selected: true, isMultiSelectActive: true })
  })

  it('单选卡片按住 Shift（optionsStore.multiSelectionActive=true，例如在提示词里 Shift+方向键）时仍保持 isMultiSelectActive=false 且渲染完整卡面', () => {
    const target = imageNode('target-b', 420)
    const flowNodes = [toGenerationFlowNode(target, true, false, true)]
    const nodeProps = makeNodeProps(flowNodes[0], true)

    function MultiSelectionShiftActivator(): null {
      const store = useReactFlowStoreApi()
      React.useLayoutEffect(() => {
        store.optionsStore.setState({ multiSelectionActive: true })
      }, [store])
      return null
    }

    capturedStubProps.length = 0
    useGenerationCanvasStore.setState({ selectedNodeIds: ['target-b'] })
    const renderer = createReactTestRenderer({
      createInstance: (type, props) => ({ type, props }),
      commitUpdate: () => {},
    })
    try {
      renderer.render(
        <ReactFlowProvider initialNodes={flowNodes} initialEdges={[]}>
          <MultiSelectionShiftActivator />
          <GenerationFlowNodeView {...nodeProps} />
        </ReactFlowProvider>,
      )
      renderer.flushPassiveEffects()
      expect(capturedStubProps.at(-1)).toEqual({ selected: true, isMultiSelectActive: false })
    } finally {
      renderer.close()
    }
  })
})
