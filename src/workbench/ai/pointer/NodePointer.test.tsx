// 指向元素的组件级测试（NodePointer 板；第②步验收清单 S1 / S2 / S3 / S5 / S6 / S8 / S10，外加独立验收 V-d2-pointer 建议 A B D E F 的回归）。
// 测试宿主没有 DOM：读标记用 renderToStaticMarkup，交互用仓库已有的 react-reconciler 测试渲染器直接调 props 上的回调。
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const seen = vi.hoisted(() => ({ reveal: vi.fn(), modelLabelCalls: 0, catalogReady: true, productionState: null as { phase: 'awaiting_confirmation' } | null }))
vi.mock('./revealNodeFromChat', () => ({ revealNodeFromChat: seen.reveal, returnToChat: vi.fn() }))
vi.mock('../../generationCanvas/nodes/productionShotCorner', async (original) => ({
  ...await original<typeof import('../../generationCanvas/nodes/productionShotCorner')>(),
  useProductionShotState: () => ({ runId: seen.productionState ? 'run-1' : null, projectId: seen.productionState ? 'project-1' : null, state: seen.productionState }),
}))
// 模型显示名读目录（异步）；这里换成同步桩（`catalogReady` 模拟「目录晚到」），顺便数一个指向元素渲染了几次（每渲染一次读一次）。
vi.mock('../../generation/list/generationListModelLabels', () => ({
  useModelLabels: () => {
    seen.modelLabelCalls += 1
    return (node: { meta?: Record<string, unknown> } | undefined) => (seen.catalogReady && node?.meta?.modelKey ? 'Seedance 2' : '')
  },
}))

import i18n from '../../../i18n'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { useNodeExternalHighlightStore } from '../../generationCanvas/store/nodeExternalHighlightStore'
import { createReactTestRenderer } from '../v4/testReactRenderer'
import { enNodePointer } from '../../../i18n/locales/nodePointer'
import { NodePointer } from './NodePointer'
import { NodePointerGroup, NodePointerReturnToChat } from './NodePointerGroup'
import type { NodePointerSubject } from './nodePointerModel'
import { useNodePointerStore, type NodePointerReturn } from './nodePointerStore'

const video = (id: string, patch: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode => ({
  id, kind: 'video', title: `shot-${id}`, prompt: '', categoryId: 'shots', position: { x: 0, y: 0 }, status: 'idle',
  meta: { modelKey: 'seedance-2', modelVendor: 'apimart', aspect_ratio: '16:9', duration: 4 }, ...patch,
} as GenerationCanvasNode)

/** 不许蓝色描边：边线 / 环 / 描边 / 阴影上不许出现强调色或 info 色（转圈的文字色不算描边）。 */
const ACCENT_OUTLINE = /(?:border|ring|outline|shadow)-[^"\s]*(?:accent|info)/

// renderToStaticMarkup 读 store 走「服务端快照」（zustand 的 getInitialState），同仓 storyboardShotLabel.surfaces.test 的做法：
// 把要读的那几格同时写进活 store 与快照，测完放回去。
const SERVER = useGenerationCanvasStore.getInitialState() as unknown as { nodes: GenerationCanvasNode[]; isReady: boolean }
const SERVER_ORIGINAL = { nodes: SERVER.nodes, isReady: SERVER.isReady }

function seed(nodes: GenerationCanvasNode[], ready = true): void {
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes, edges: [], groups: [] }, 'project-pointer')
  if (!ready) useGenerationCanvasStore.setState({ isReady: false })
  SERVER.nodes = nodes
  SERVER.isReady = ready
}

type Host = { type: string; props: Record<string, unknown>; clientWidth?: number }

function mount(element: React.ReactElement) {
  const hosts: Host[] = []
  const renderer = createReactTestRenderer<Host>({
    createInstance: (type, props) => {
      const host: Host = { type, props }
      hosts.push(host)
      return host
    },
  })
  renderer.render(element)
  renderer.flushPassiveEffects()
  const buttons = () => hosts.filter((host) => host.type === 'button' && typeof host.props['data-node-pointer'] === 'string')
  /** 组下方那一行（`<p>`）此刻的字：最近挂上的那一个（有内容 / 空行是两个组件，切换时会重新挂一个）。 */
  const summaryLine = () => String(hosts.filter((host) => host.type === 'p').at(-1)?.props.children ?? '')
  return { renderer, hosts, buttons, summaryLine }
}

beforeEach(async () => {
  await i18n.changeLanguage('zh-CN')
  seen.reveal.mockReset()
  seen.modelLabelCalls = 0
  seen.catalogReady = true
  seen.productionState = null
  seed([video('n1'), video('n2'), video('tall', { meta: { modelKey: 'seedance-2', aspect_ratio: '9:16', duration: 5, resolution: '480p' } })])
  useNodeExternalHighlightStore.setState({ hoverNodeId: null, claims: [] })
})

afterEach(() => {
  useNodeExternalHighlightStore.setState({ hoverNodeId: null, claims: [] })
  SERVER.nodes = SERVER_ORIGINAL.nodes
  SERVER.isReady = SERVER_ORIGINAL.isReady
})

describe('NodePointer · one face read from the node', () => {
  it('card: label row, frame and a read-only summary read from the node; aria = name + action', () => {
    const markup = renderToStaticMarkup(<NodePointer subject={{ nodeId: 'n1' }} />)
    expect(markup).toContain('data-node-pointer-face="empty"')
    expect(markup).toContain('Seedance 2 · 16:9 · 4s')
    expect(markup).toContain(`aria-label="${i18n.t('nodePointer.ariaPlain', { name: 'shot-n1' })}"`)
    expect(markup).not.toMatch(ACCENT_OUTLINE)
  })

  it('row drops the ratio for landscape, keeps it for portrait; a single portrait card puts the summary beside the frame', () => {
    expect(renderToStaticMarkup(<NodePointer subject={{ nodeId: 'n1' }} density="row" />)).toContain('Seedance 2 · 4s')
    expect(renderToStaticMarkup(<NodePointer subject={{ nodeId: 'tall' }} density="row" />)).toContain('Seedance 2 · 9:16 · 5s')
    const side = renderToStaticMarkup(<NodePointer subject={{ nodeId: 'tall' }} />)
    expect(side).toContain('9:16 · 5s · 480p')
    expect(side).toContain('aspect-ratio:0.5625')
  })

  it('failed shows the node’s own reason in the status bar and the host outcome on the summary line', () => {
    seed([video('n1', { status: 'error', error: 'socket hang up' })])
    const markup = renderToStaticMarkup(<NodePointer subject={{ nodeId: 'n1', outcome: 'host-outcome' }} />)
    expect(markup).toContain('data-node-pointer-face="failed"')
    expect(markup).toContain('data-generation-status')
    expect(markup).toContain('host-outcome')
    expect(markup).toContain('text-nomi-danger-ink')
    expect(markup).not.toMatch(ACCENT_OUTLINE)
  })

  it('single-card waiting state does not repeat the card-level awaiting-confirmation label', () => {
    seen.productionState = { phase: 'awaiting_confirmation' }
    const markup = renderToStaticMarkup(<NodePointer subject={{ nodeId: 'n1' }} suppressAwaitingConfirmation />)
    expect(markup).not.toContain('data-node-pointer-status')
  })
})

describe('NodePointer · deleted only on an explicit fact (board D4)', () => {
  const gone: NodePointerSubject = { nodeId: 'missing', fallbackLabel: { shot: 'S05', title: 'sunrise' } }

  it('host says removed: struck-through snapshot label, 已删除, not clickable, read out as deleted', () => {
    const markup = renderToStaticMarkup(<NodePointer subject={{ ...gone, removed: true }} />)
    expect(markup).toContain('data-node-pointer-face="removed"')
    expect(markup).toContain('aria-disabled="true"')
    expect(markup).toContain(i18n.t('nodePointer.deleted'))
    expect(markup).toContain(i18n.t('nodePointer.deletedHint'))
    expect(markup).toContain('line-through')
    expect(markup).toContain(`aria-label="${i18n.t('nodePointer.ariaDeleted', { name: 'S05 sunrise' })}"`)
  })

  it('row density: the shot pill is the board’s tight one (SpendAskSplit `.chip`: no vertical padding, 6px sides), the deleted snapshot pill too; tiles keep the shared pill', () => {
    const tight = ['[&amp;_[data-shot-number]]:px-1.5', '[&amp;_[data-shot-number]]:py-0', '[&amp;_[data-shot-snapshot]]:px-1.5', '[&amp;_[data-shot-snapshot]]:py-0']
    const row = renderToStaticMarkup(<NodePointer subject={{ ...gone, removed: true }} density="row" />)
    for (const token of tight) expect(row).toContain(token)
    expect(row, 'the deleted row still draws its snapshot pill, marked so the row can tighten it').toContain('data-shot-snapshot="true"')
    const live = renderToStaticMarkup(<NodePointer subject={{ nodeId: 'n1' }} density="row" />)
    for (const token of tight) expect(live).toContain(token)
    const card = renderToStaticMarkup(<NodePointer subject={{ nodeId: 'n1' }} />)
    for (const token of tight) expect(card, 'only the chat row tightens the pill').not.toContain(token)
  })

  it.each(['zh-CN', 'en'] as const)('host says removed without fallbackLabel: shows only 已删除 / Deleted once (never 未命名, no duplicate detail or aria) (%s)', async locale => {
    await i18n.changeLanguage(locale)
    const deleted = i18n.t('nodePointer.deleted')
    const row = renderToStaticMarkup(<NodePointer subject={{ nodeId: 'missing', removed: true }} density="row" />)
    expect(row).toContain('data-node-pointer-face="removed"')
    expect(row).toContain(`aria-label="${deleted}"`)
    expect(row).not.toContain(i18n.t('nodePointer.untitled'))
    expect(row).not.toContain('data-node-pointer-detail=""')
    // Visible label text contains deleted exactly once (title attr holds it for tooltip and aria-label for screen readers).
    expect(row.match(new RegExp(`>${deleted}<`, 'g')) ?? []).toHaveLength(1)
  })

  it.each(['zh-CN', 'en'] as const)('receipt row shows 还没生成 / Not generated yet only for truly idle empty nodes, keeping model & spec for completed rows (%s)', async locale => {
    await i18n.changeLanguage(locale)
    const notGenerated = i18n.t('agentPanelV4.spendCard.receiptNotGenerated')
    seed([
      { ...video('idle-shot'), status: 'idle' },
      { ...video('done-shot'), status: 'success', result: { id: 'r1', type: 'image', url: 'data:image/png;base64,AA==', createdAt: 1 } },
      { ...video('done-no-preview'), status: 'success' },
      { ...video('done-audio'), kind: 'audio', status: 'success', result: { id: 'a1', type: 'audio', url: 'data:audio/mpeg;base64,AA==', createdAt: 1 } },
    ])
    const idleRow = renderToStaticMarkup(<NodePointer subject={{ nodeId: 'idle-shot' }} density="row" rowDetail="receipt" />)
    expect(idleRow).toContain(notGenerated)
    expect(idleRow).not.toContain('Seedance 2 · 4s')
    const doneRow = renderToStaticMarkup(<NodePointer subject={{ nodeId: 'done-shot' }} density="row" rowDetail="receipt" />)
    expect(doneRow).not.toContain(notGenerated)
    expect(doneRow).toContain('Seedance 2 · 4s')
    const noPreviewRow = renderToStaticMarkup(<NodePointer subject={{ nodeId: 'done-no-preview' }} density="row" rowDetail="receipt" />)
    expect(noPreviewRow).not.toContain(notGenerated)
    expect(noPreviewRow).toContain('Seedance 2 · 4s')
    const audioRow = renderToStaticMarkup(<NodePointer subject={{ nodeId: 'done-audio' }} density="row" rowDetail="receipt" />)
    expect(audioRow).not.toContain(notGenerated)
    expect(audioRow).toContain('Seedance 2')
  })

  it.each([
    ['zh-CN', 'queued', 'generationCommon.production.canvasLanding.queued'],
    ['en', 'queued', 'generationCommon.production.canvasLanding.queued'],
    ['zh-CN', 'not_generated', 'agentPanelV4.spendCard.receiptNotGenerated'],
    ['en', 'not_generated', 'agentPanelV4.spendCard.receiptNotGenerated'],
    ['zh-CN', 'awaiting_confirmation', 'generationCommon.production.canvasLanding.awaitingConfirmation'],
    ['en', 'awaiting_confirmation', 'generationCommon.production.canvasLanding.awaitingConfirmation'],
    ['zh-CN', 'removed', 'generationCommon.production.canvasLanding.removedNotGenerated'],
    ['en', 'removed', 'generationCommon.production.canvasLanding.removedNotGenerated'],
  ] as const)('receipt row keeps exact production phase copy (%s · %s)', async (locale, phase, expectedKey) => {
    await i18n.changeLanguage(locale)
    seen.productionState = { phase }
    seed([{ ...video('prod-shot'), status: 'idle' }])
    const row = renderToStaticMarkup(<NodePointer subject={{ nodeId: 'prod-shot' }} density="row" rowDetail="receipt" />)
    expect(row).toContain(`data-node-pointer-detail="">${i18n.t(expectedKey)}<`)
    if (phase !== 'not_generated') {
      expect(row).not.toContain(i18n.t('agentPanelV4.spendCard.receiptNotGenerated'))
    }
  })

  it('node merely missing, or the canvas not loaded yet: a neutral placeholder that never says deleted', () => {
    const missing = renderToStaticMarkup(<NodePointer subject={gone} />)
    expect(missing).toContain('data-node-pointer-face="unavailable"')
    expect(missing).not.toContain(i18n.t('nodePointer.deleted'))
    seed([video('n1')], false)
    const loading = renderToStaticMarkup(<NodePointer subject={{ nodeId: 'n1' }} />)
    expect(loading).toContain('data-node-pointer-face="unavailable"')
    expect(loading).not.toContain(i18n.t('nodePointer.deleted'))
    expect(loading).toContain('aria-disabled="true"')
  })

  it('clicking a deleted or unavailable pointer goes nowhere; a live one goes to its node', () => {
    const { renderer, buttons } = mount(<><NodePointer subject={{ ...gone, removed: true }} /><NodePointer subject={{ nodeId: 'n1' }} /></>)
    try {
      ;(buttons()[0]!.props.onClick as () => void)()
      expect(seen.reveal).not.toHaveBeenCalled()
      ;(buttons()[1]!.props.onClick as () => void)()
      expect(seen.reveal).toHaveBeenCalledWith({ nodeId: 'n1', label: 'shot-n1' })
    } finally {
      renderer.close()
    }
  })
})

describe('NodePointer · hover lights the node and only clears its own claim (S5)', () => {
  it('enter / leave publish and clear the canvas hover', () => {
    const { renderer, buttons } = mount(<NodePointer subject={{ nodeId: 'n1' }} />)
    try {
      ;(buttons()[0]!.props.onPointerEnter as () => void)()
      expect(useNodeExternalHighlightStore.getState().hoverNodeId).toBe('n1')
      ;(buttons()[0]!.props.onPointerLeave as () => void)()
      expect(useNodeExternalHighlightStore.getState().hoverNodeId).toBeNull()
    } finally {
      renderer.close()
    }
  })

  it('two pointers on the same node: one leaving does not clear the other; unmount releases', () => {
    const { renderer, buttons } = mount(<><NodePointer subject={{ nodeId: 'n1' }} /><NodePointer subject={{ nodeId: 'n1' }} density="row" /></>)
    try {
      const [a, b] = buttons()
      ;(a!.props.onPointerEnter as () => void)()
      ;(b!.props.onFocus as () => void)()
      ;(a!.props.onPointerLeave as () => void)()
      expect(useNodeExternalHighlightStore.getState().hoverNodeId).toBe('n1')
    } finally {
      renderer.close()
    }
    expect(useNodeExternalHighlightStore.getState().hoverNodeId).toBeNull()
  })

  it.each([
    ['first in, first out', [0, 1]],
    ['last in, first out', [1, 0]],
  ] as const)('two pointers on the same node, %s: the node stays lit until the last one leaves (V-d2-pointer E3)', (_order, leaving) => {
    const { renderer, buttons } = mount(<><NodePointer subject={{ nodeId: 'n1' }} /><NodePointer subject={{ nodeId: 'n1' }} density="row" /></>)
    try {
      const pointers = buttons()
      ;(pointers[0]!.props.onPointerEnter as () => void)()
      ;(pointers[1]!.props.onPointerEnter as () => void)()
      expect(useNodeExternalHighlightStore.getState().hoverNodeId).toBe('n1')
      ;(pointers[leaving[0]]!.props.onPointerLeave as () => void)()
      // 先走的是谁都一样：另一个还在指着，画布上的亮不能被清掉（原来只有一个槽，后到者一走就清掉先到者的）。
      expect(useNodeExternalHighlightStore.getState().hoverNodeId).toBe('n1')
      ;(pointers[leaving[1]]!.props.onPointerLeave as () => void)()
      expect(useNodeExternalHighlightStore.getState().hoverNodeId).toBeNull()
    } finally {
      renderer.close()
    }
  })

  it('pointers on different nodes: the latest lights its node, and the earlier one lights again when the latest leaves', () => {
    const { renderer, buttons } = mount(<><NodePointer subject={{ nodeId: 'n1' }} /><NodePointer subject={{ nodeId: 'n2' }} density="row" /></>)
    try {
      const [first, second] = buttons()
      ;(first!.props.onFocus as () => void)()
      ;(second!.props.onPointerEnter as () => void)()
      expect(useNodeExternalHighlightStore.getState().hoverNodeId).toBe('n2')
      ;(second!.props.onPointerLeave as () => void)()
      expect(useNodeExternalHighlightStore.getState().hoverNodeId).toBe('n1')
      ;(first!.props.onBlur as () => void)()
      expect(useNodeExternalHighlightStore.getState().hoverNodeId).toBeNull()
    } finally {
      renderer.close()
    }
  })

  it('a deleted pointer never lights anything on the canvas', () => {
    const { renderer, buttons } = mount(<NodePointer subject={{ nodeId: 'missing', removed: true }} />)
    try {
      ;(buttons()[0]!.props.onPointerEnter as () => void)()
      expect(useNodeExternalHighlightStore.getState().hoverNodeId).toBeNull()
    } finally {
      renderer.close()
    }
  })
})

describe('NodePointer · subscriptions (S10)', () => {
  it('editing another node does not re-render the pointer; editing its own node does', async () => {
    const { renderer } = mount(<NodePointer subject={{ nodeId: 'n1' }} />)
    try {
      seen.modelLabelCalls = 0
      useGenerationCanvasStore.getState().updateNode('n2', { title: 'renamed elsewhere' })
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      renderer.flushPassiveEffects()
      expect(seen.modelLabelCalls).toBe(0)
      useGenerationCanvasStore.getState().updateNode('n1', { title: 'renamed here' })
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      renderer.flushPassiveEffects()
      expect(seen.modelLabelCalls).toBeGreaterThan(0)
    } finally {
      renderer.close()
    }
  })
})

describe('NodePointerGroup · folding (board pointer.group.more, D-b)', () => {
  const subjects = (count: number): NodePointerSubject[] => Array.from({ length: count }, (_, index) => ({ nodeId: `g${index}` }))

  it('five: three tiles, the third carries 还有 2 个; four folds too', () => {
    seed(Array.from({ length: 5 }, (_, index) => video(`g${index}`)))
    const five = renderToStaticMarkup(<NodePointerGroup subjects={subjects(5)} />)
    expect(five.match(/data-node-pointer="card"/g)).toHaveLength(3)
    expect(five).toContain('data-node-pointer-more="2"')
    expect(five).toContain(i18n.t('nodePointer.more', { count: 2 }))
    const four = renderToStaticMarkup(<NodePointerGroup subjects={subjects(4)} />)
    expect(four).toContain('data-node-pointer-more="1"')
    const three = renderToStaticMarkup(<NodePointerGroup subjects={subjects(3)} />)
    expect(three).not.toContain('data-node-pointer-more')
    const chips = renderToStaticMarkup(<NodePointerGroup subjects={subjects(5)} density="chip" />)
    expect(chips).toContain(i18n.t('nodePointer.moreCompact', { count: 2 }))
    for (const markup of [five, four, three, chips]) expect(markup).not.toMatch(ACCENT_OUTLINE)
  })
})

describe('NodePointer · the read-out name carries what the host said (V-d2-pointer E)', () => {
  const reasonIn = (markup: string): string => /data-generation-message[^>]*>([^<]+)</.exec(markup)?.[1] ?? ''

  it.each(['card', 'row', 'chip'] as const)('failed %s: the node reason and the host outcome are both read out; with no outcome the name is as before', (density) => {
    seed([video('n1', { status: 'error', error: 'socket hang up' })])
    const reason = reasonIn(renderToStaticMarkup(<NodePointer subject={{ nodeId: 'n1' }} />))
    expect(reason).not.toBe('')
    const withOutcome = renderToStaticMarkup(<NodePointer subject={{ nodeId: 'n1', outcome: 'host-outcome' }} density={density} />)
    expect(withOutcome).toContain(`aria-label="${i18n.t('nodePointer.ariaOutcome', { name: 'shot-n1', status: reason, outcome: 'host-outcome' })}"`)
    const plain = renderToStaticMarkup(<NodePointer subject={{ nodeId: 'n1' }} density={density} />)
    expect(plain).toContain(`aria-label="${i18n.t('nodePointer.aria', { name: 'shot-n1', status: reason })}"`)
    expect(plain).not.toContain('host-outcome')
  })

  it('receipt row: a failed redo keeps the frame the node still holds; with nothing kept it shows the failure icon', () => {
    seed([
      video('redone', { status: 'error', error: 'socket hang up', result: { id: 'r1', type: 'image', url: 'data:image/png;base64,AA==', createdAt: 1 } }),
      video('never', { status: 'error', error: 'socket hang up' }),
    ])
    const redone = renderToStaticMarkup(<NodePointer subject={{ nodeId: 'redone' }} density="row" rowDetail="receipt" />)
    expect(redone).toContain('data-node-pointer-face="failed"')
    expect(redone).toContain('<img src="data:image/png;base64,AA=="')
    // 红色原因那行最多三行（窄面板里「可能已经扣费」不能被截掉）；别的行照旧一行。
    expect(redone).toMatch(/class="[^"]*line-clamp-3[^"]*"[^>]*data-node-pointer-detail/)
    const never = renderToStaticMarkup(<NodePointer subject={{ nodeId: 'never' }} density="row" rowDetail="receipt" />)
    expect(never).not.toContain('<img')
    expect(never).toContain('tabler-icon-alert-circle')
  })

  it('an outcome only means something on a failed pointer; a finished one ignores it', () => {
    const markup = renderToStaticMarkup(<NodePointer subject={{ nodeId: 'n1', outcome: 'host-outcome' }} />)
    expect(markup).not.toContain('host-outcome')
  })
})

describe('NodePointer · the failed outcome line stays red (V-d2-pointer F)', () => {
  /** 带这段文字的那个元素上的 class。 */
  const classOfText = (markup: string, text: string): string => new RegExp(`<[a-z]+ class="([^"]*)"[^>]*>${text}</`).exec(markup)?.[1] ?? ''

  it.each(['card', 'row'] as const)('%s: the host outcome is danger ink, not the muted gray the board render fell into by CSS-specificity accident', (density) => {
    seed([video('n1', { status: 'error', error: 'socket hang up' })])
    const markup = renderToStaticMarkup(<NodePointer subject={{ nodeId: 'n1', outcome: 'host-outcome' }} density={density} />)
    expect(classOfText(markup, 'host-outcome')).toContain('text-nomi-danger-ink')
  })
})

describe('NodePointerGroup · the line under the tiles (V-d2-pointer A)', () => {
  const tiles = (count: number): NodePointerSubject[] => Array.from({ length: count }, (_, index) => ({ nodeId: `g${index}` }))
  const seedGroup = (): void => seed(Array.from({ length: 3 }, (_, index) => video(`g${index}`)))
  /** 空行里放的那个不换行空格（撑着行高）。 */
  const BLANK = String.fromCharCode(0xa0)

  it('one line of height is always there, empty while nothing is hovered, so hovering never pushes what is below down', () => {
    seedGroup()
    const markup = renderToStaticMarkup(<NodePointerGroup subjects={tiles(3)} />)
    expect(markup).toMatch(new RegExp(`<p class="[^"]*"[^>]*aria-hidden="true"[^>]*>${BLANK}</p>`))
    expect(markup).not.toContain('data-node-pointer-hover-summary')
  })

  it('shows the hovered tile’s summary, worked out from the node each time: it follows a late catalog and a rename', async () => {
    seedGroup()
    seen.catalogReady = false
    const { renderer, buttons, summaryLine } = mount(<NodePointerGroup subjects={tiles(3)} />)
    try {
      ;(buttons()[1]!.props.onPointerEnter as () => void)()
      renderer.flushPassiveEffects()
      // 模型目录还没到：摘要里先没有模型名。
      expect(summaryLine()).toBe('shot-g1 · 16:9 · 4s')
      // 目录到了（组被重渲）：不用再悬停一次，摘要自己补上模型名（原来摘要被拍成字符串存进 state，之后不刷新）。
      seen.catalogReady = true
      renderer.render(<NodePointerGroup subjects={tiles(3)} />)
      renderer.flushPassiveEffects()
      expect(summaryLine()).toBe('shot-g1 · Seedance 2 · 16:9 · 4s')
      // 节点改名：摘要跟着变。
      useGenerationCanvasStore.getState().updateNode('g1', { title: 'renamed' })
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      renderer.flushPassiveEffects()
      expect(summaryLine()).toBe('renamed · Seedance 2 · 16:9 · 4s')
      // 离开：回到空行。
      ;(buttons()[1]!.props.onPointerLeave as () => void)()
      renderer.flushPassiveEffects()
      expect(summaryLine()).toBe(BLANK)
    } finally {
      renderer.close()
    }
  })

  it('two tiles in a row: leaving the earlier one does not blank the line of the one still hovered', () => {
    seedGroup()
    const { renderer, buttons, summaryLine } = mount(<NodePointerGroup subjects={tiles(3)} />)
    try {
      ;(buttons()[0]!.props.onFocus as () => void)()
      ;(buttons()[2]!.props.onPointerEnter as () => void)()
      renderer.flushPassiveEffects()
      expect(summaryLine()).toContain('shot-g2')
      ;(buttons()[0]!.props.onBlur as () => void)()
      renderer.flushPassiveEffects()
      expect(summaryLine()).toContain('shot-g2')
    } finally {
      renderer.close()
    }
  })
})

describe('NodePointerReturnToChat · the visible words obey §1.8 rule 3, the accessible name says it all (V-d2-pointer D)', () => {
  // renderToStaticMarkup 读 store 走「服务端快照」：把要读的那一格同时写进快照，测完放回去（同上面画布 store 的做法）。
  const POINTER_SERVER = useNodePointerStore.getInitialState() as unknown as { returnTo: NodePointerReturn | null }
  const visibleText = (markup: string): string => markup.replace(/<[^>]+>/g, '').trim()
  const words = (text: string): number => text.split(/\s+/).filter(Boolean).length

  afterEach(() => {
    POINTER_SERVER.returnTo = null
  })

  it('English: the visible text is at most two words, the read-out and hover name keep “Back to chat”', async () => {
    await i18n.changeLanguage('en')
    POINTER_SERVER.returnTo = { surface: 'generation', nodeId: 'n1', label: 'Shot 02' }
    const plain = renderToStaticMarkup(<NodePointerReturnToChat />)
    expect(words(visibleText(plain))).toBeLessThanOrEqual(2)
    expect(plain).toContain('aria-label="Back to chat"')
    expect(plain).toContain('title="Back to chat"')
    const labelled = renderToStaticMarkup(<NodePointerReturnToChat withLabel />)
    // 带那一枚标签的形态：标签之外的动作词同样 ≤2 词；读屏名带标签写全。
    expect(words(visibleText(labelled).replace('Shot 02 ·', ''))).toBeLessThanOrEqual(2)
    expect(labelled).toContain('aria-label="Shot 02 · Back to chat"')
    // 词条本身也钉一遍（组件不渲染时也不会漂回 3 词）。
    expect(words(enNodePointer.backToChat)).toBeLessThanOrEqual(2)
    expect(words(enNodePointer.backToChatWithLabel.replace('{{label}} ·', ''))).toBeLessThanOrEqual(2)
  })

  it('Chinese: at most four characters (verb first), the same words as the accessible name', () => {
    POINTER_SERVER.returnTo = { surface: 'generation', nodeId: 'n1', label: '镜 02' }
    const plain = renderToStaticMarkup(<NodePointerReturnToChat />)
    expect(visibleText(plain)).toBe(i18n.t('nodePointer.backToChat'))
    expect([...visibleText(plain)].length).toBeLessThanOrEqual(4)
    expect(plain).toContain(`aria-label="${i18n.t('nodePointer.backToChatName')}"`)
  })

  it('draws nothing when there is no chat to go back to', () => {
    expect(renderToStaticMarkup(<NodePointerReturnToChat />)).toBe('')
  })
})

describe('NodePointerGroup · tiles stay tellable apart in a narrow panel (narrow walk 2026-10-25, user-circled)', () => {
  const tiles: NodePointerSubject[] = [{ nodeId: 'a' }, { nodeId: 'b' }, { nodeId: 'c' }]
  beforeEach(() => seed(['a', 'b', 'c'].map((id, index) => video(id, { title: `S_NARROW_1 纸船 ${index + 1}` }))))

  it('titles sharing a long opening: the opening may be cut, the differing tail stays whole; the full name stays on hover and in the read-out name', () => {
    const { renderer, hosts } = mount(<NodePointerGroup subjects={tiles} narrow />)
    try {
      const tailsShown = hosts.filter((host) => host.props['data-node-pointer-title-tail'] !== undefined).map((host) => host.props.children)
      expect(tailsShown).toEqual(['纸船 1', '纸船 2', '纸船 3'])
      const heads = hosts.filter((host) => host.type === 'span' && host.props.children === 'S_NARROW_1 ')
      expect(heads).toHaveLength(3)
      for (const head of heads) expect(String(head.props.className)).toContain('text-ellipsis')
      const markup = renderToStaticMarkup(<NodePointerGroup subjects={tiles} narrow />)
      for (const index of [1, 2, 3]) {
        expect(markup).toContain(`title="S_NARROW_1 纸船 ${index}"`)
        expect(markup).toContain(i18n.t('nodePointer.ariaPlain', { name: `S_NARROW_1 纸船 ${index}` }))
      }
    } finally {
      renderer.close()
    }
  })

  it('tiles that already differ up front are cut from the end as before', () => {
    seed([video('a', { title: '纸船出发' }), video('b', { title: '越过落叶' }), video('c', { title: '漂向远处' })])
    const { renderer, hosts } = mount(<NodePointerGroup subjects={tiles} />)
    try {
      expect(hosts.some((host) => host.props['data-node-pointer-title-tail'] !== undefined)).toBe(false)
    } finally {
      renderer.close()
    }
  })

  it('a host action never sits inside a tile any more: the tile group takes no accessory (the spend rows moved to the row list)', () => {
    const markup = renderToStaticMarkup(<NodePointerGroup subjects={tiles} />)
    expect(markup).not.toContain('data-node-pointer-row-accessory')
    expect(markup).not.toContain('data-node-pointer-cell')
  })
})

// 列表行那一组（板 2026-11-15 chat.rows / chat.rows.more / chat.rows.exclude）：超过 4 行折起、行尾挂宿主小动作、第二行只写有话要说的。
describe('NodePointerGroup · row list (spend ask split 2026-11-15)', () => {
  const rows = (count: number): NodePointerSubject[] => Array.from({ length: count }, (_, index) => ({ nodeId: `r${index}` }))
  const seedRows = (count: number): void => seed(Array.from({ length: count }, (_, index) => video(`r${index}`)))

  it('twelve rows show the first four and one text button 「还有 8 个镜头」; four or fewer never fold', () => {
    seedRows(12)
    const twelve = renderToStaticMarkup(<NodePointerGroup subjects={rows(12)} density="row" />)
    expect(twelve.match(/data-node-pointer="row"/g)).toHaveLength(4)
    expect(twelve).toContain('data-node-pointer-more="8"')
    expect(twelve).toContain(i18n.t('nodePointer.moreShots', { count: 8 }))
    const four = renderToStaticMarkup(<NodePointerGroup subjects={rows(4)} density="row" />)
    expect(four.match(/data-node-pointer="row"/g)).toHaveLength(4)
    expect(four).not.toContain('data-node-pointer-more')
    const five = renderToStaticMarkup(<NodePointerGroup subjects={rows(5)} density="row" />)
    expect(five).toContain(i18n.t('nodePointer.moreShots', { count: 1 }))
  })

  it('pressing 「还有 N 个镜头」 shows every row, and they stay shown', () => {
    seedRows(12)
    const { renderer, hosts, buttons } = mount(<NodePointerGroup subjects={rows(12)} density="row" />)
    try {
      const more = hosts.find((host) => host.type === 'button' && host.props['data-node-pointer-more'] !== undefined)!
      ;(more.props.onClick as () => void)()
      renderer.flushPassiveEffects()
      expect(new Set(buttons().map((button) => button.props['data-node-pointer-id'])).size).toBe(12)
    } finally {
      renderer.close()
    }
  })

  it('a row action is a sibling of the row button (never a button inside a button): hidden until hover / focus unless pinned; a pinned one dims the row', () => {
    seedRows(3)
    const accessory = (subject: NodePointerSubject) => subject.nodeId === 'r1'
      ? { action: <button type="button" data-test-action="restore">restore</button>, pinned: true, dimmed: true }
      : { action: <button type="button" data-test-action="exclude">x</button>, pinned: false, dimmed: false }
    const markup = renderToStaticMarkup(<NodePointerGroup subjects={rows(3)} density="row" rowAccessory={accessory} />)
    expect(markup.match(/data-node-pointer-row=""/g)).toHaveLength(3)
    expect(markup.match(/data-accessory-pinned="true"/g)).toHaveLength(1)
    expect(markup.match(/data-node-pointer-row-dimmed="true"/g)).toHaveLength(1)
    const slots = [...markup.matchAll(/<span class="([^"]*)" data-node-pointer-row-accessory="">/g)].map((match) => match[1]!)
    expect(slots).toHaveLength(3)
    expect(slots.filter((slot) => slot.includes('opacity-0') && slot.includes('pointer-events-none'))).toHaveLength(2)
    expect(slots.filter((slot) => slot.includes('group-focus-within/pointer-row:opacity-100') && slot.includes('group-hover/pointer-row:opacity-100'))).toHaveLength(2)
    // 行本身是按钮：小动作不在它里面。
    for (const row of markup.split('data-node-pointer="row"').slice(1)) expect(row.split('</button>')[0]).not.toContain('data-test-action')
    // 每一行行尾都让出那一截（有一行挂就都让：几行文字的右缘对齐）。
    expect([...markup.matchAll(/<button[^>]*data-node-pointer="row"[^>]*>/g)].filter((match) => match[0].includes('pr-9'))).toHaveLength(3)
  })

  it('rows whose host gives no action are not wrapped and make no room at the end', () => {
    seedRows(2)
    const markup = renderToStaticMarkup(<NodePointerGroup subjects={rows(2)} density="row" rowAccessory={() => null} />)
    expect(markup).not.toContain('data-node-pointer-row=""')
    expect([...markup.matchAll(/<button[^>]*data-node-pointer="row"[^>]*>/g)].some((match) => match[0].includes('pr-9'))).toBe(false)
  })

  it('rowDetail="status": a row says a second line only when it has something to say (the host note); otherwise just the title', () => {
    seedRows(2)
    const markup = renderToStaticMarkup(<NodePointerGroup subjects={[{ nodeId: 'r0' }, { nodeId: 'r1', note: '9:16 · 5s' }]} density="row" rowDetail="status" />)
    const [first, second] = markup.split('data-node-pointer="row"').slice(1)
    expect(second).toContain('9:16 · 5s')
    // 第一行只有标题：没有模型摘要那第二行（每行都一样的事在确认条上说一次）。
    expect(first!.split('</button>')[0]).not.toContain('Seedance 2')
    const summaryMode = renderToStaticMarkup(<NodePointerGroup subjects={[{ nodeId: 'r0' }]} density="row" />)
    expect(summaryMode).toContain('Seedance 2')
  })
})

// 缩略图正中只放一样东西（SpendCardQ1 板 card.pointer.status / card.pointer.exclude）：恢复 > 已定位 > 状态胶囊 > 种类图标，判据在 pointerCenterTier。
describe('NodePointer · one thing in the middle of the thumbnail', () => {
  const CENTER = /data-node-pointer-center="([a-z]+)"/g
  const centersOf = (markup: string): string[] => [...markup.matchAll(CENTER)].map((match) => match[1]!)
  const POINTER_SERVER = useNodePointerStore.getInitialState() as unknown as { locatedNodeId: string | null }
  afterEach(() => { POINTER_SERVER.locatedNodeId = null })

  it('a tile with nothing to say shows its kind icon, and only that', () => {
    expect(centersOf(renderToStaticMarkup(<NodePointer subject={{ nodeId: 'n1' }} frame="cell" />))).toEqual(['icon'])
  })

  it('a failed tile shows the one failure capsule in the middle, no icon circle behind it', () => {
    seed([video('n1', { status: 'error', error: 'socket hang up' })])
    const markup = renderToStaticMarkup(<NodePointer subject={{ nodeId: 'n1' }} frame="cell" />)
    expect(markup).toContain('data-node-pointer-face="failed"')
    expect(centersOf(markup)).toEqual(['status'])
  })

  it('a host status word (not sent yet) is a capsule that replaces the icon, not a second thing on top of it', () => {
    seen.productionState = { phase: 'awaiting_confirmation' }
    const markup = renderToStaticMarkup(<NodePointer subject={{ nodeId: 'n1', hostStatus: 'not-sent-yet' }} frame="cell" suppressAwaitingConfirmation />)
    expect(markup).toContain('not-sent-yet')
    expect(centersOf(markup)).toEqual(['status'])
  })

  it('a located tile shows “已定位” alone: it beats the icon circle and a status capsule', () => {
    POINTER_SERVER.locatedNodeId = 'n1'
    const plain = renderToStaticMarkup(<NodePointer subject={{ nodeId: 'n1' }} frame="cell" />)
    expect(centersOf(plain)).toEqual(['located'])
    expect(plain).toContain(i18n.t('nodePointer.located'))
    seed([video('n1', { status: 'error', error: 'socket hang up' })])
    expect(centersOf(renderToStaticMarkup(<NodePointer subject={{ nodeId: 'n1' }} frame="cell" />))).toEqual(['located'])
  })

  it('when the group says the middle is taken (a pinned 「恢复」), the tile draws no middle piece of its own — even a located or failed one', () => {
    expect(centersOf(renderToStaticMarkup(<NodePointer subject={{ nodeId: 'n1' }} frame="cell" centerTaken />))).toEqual([])
    POINTER_SERVER.locatedNodeId = 'n1'
    expect(centersOf(renderToStaticMarkup(<NodePointer subject={{ nodeId: 'n1' }} frame="cell" centerTaken />))).toEqual([])
    seed([video('n1', { status: 'error', error: 'socket hang up' })])
    expect(centersOf(renderToStaticMarkup(<NodePointer subject={{ nodeId: 'n1' }} frame="cell" centerTaken />))).toEqual([])
  })
})
