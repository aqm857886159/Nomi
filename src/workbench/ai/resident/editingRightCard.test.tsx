// @vitest-environment jsdom
import { MantineProvider } from '@mantine/core'
import React, { act, type JSX } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LanePart } from '../../../../electron/shared/agentLane/laneContracts'
import { LANE_RECEIPT_AUTHORITY_NOTE } from '../../../../electron/shared/agentLane/laneReceiptAuthority'
import { timelineEditOf } from '../../../../electron/shared/timeline/timelineTools'
import { laneViewTestLabels } from '../../../../tests/fixtures/laneViewTestLabels'
import { zhTimelineEditor } from '../../../i18n/locales/timelineEditor'
import { liveTimelineAgentStep } from '../../timeline/agent/timelineAgentEdits'
import { executeTimelineWriteTarget } from '../../timeline/agent/timelineCapabilityTarget'
import { timelineRevision } from '../../timeline/kernel/timelineKernel'
import { EMPTY_LANE_PROJECTION } from '../lane/laneClient'
import { laneReceiptProposalIds } from '../lane/laneReceiptUndo'
import { laneToolFailureDetail, laneToolFailureSummary } from '../lane/laneToolFailureText'
import { laneViewModel } from '../lane/laneViewModel'
import { collapseV4Flow } from '../v4/agentPanelV4Collapse'
import { readableToolName, readableToolSummary } from './residentToolDisplay'
import { timelineReceiptFacts, undoTimelineReceipt } from './timelineReceipt'
import i18n from '../../../i18n'
import unbalancedText from '../../../design/unbalancedText.json'
import { zhAgentPanelV4 } from '../../../i18n/locales/agentPanelV4'
import { zhAgentResident } from '../../../i18n/locales/agentResident'
import { createTimelineHistory } from '../../history/historyMiddleware'
import { loadTimeline } from '../../timeline/kernel/timelineSavedForm'
import { useWorkbenchStore } from '../../workbenchStore'
import { AgentPanelV4Panel, type V4FlowItem } from '../v4/AgentPanelV4Panel'
import type { QueueRowData } from '../v4/agentPanelV4Types'
import { useEditingCard } from './timelineAgentSurface'

vi.mock('../../assets/PromptEditor', () => ({ default: () => null }))

// 剪辑页右边只有一张卡：什么都没选是和 Nomi 的对话，选中一段换成它的属性，「×」回来话还在原处。

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const FLOW: V4FlowItem[] = [
  { kind: 'user', text: '第一句' }, { kind: 'assistant', text: '好的', status: 'complete' },
  { kind: 'user', text: '短一秒，声音小一半', aboutClipId: 'b' },
  { kind: 'process', label: '用了 2 个工具', segments: [] },
  { kind: 'tool', receipt: { action: 'timeline', label: '改时间轴', status: 'output-available', toolCallId: 'call-1', summary: '收紧 1.00 秒 · 音量 -6 dB', undoable: true, changes: 2, ownRow: true } },
  { kind: 'assistant', text: '剪短了，声音也小了一半', status: 'complete' },
] as V4FlowItem[]

// 和 useAgentPanelV4Data 一样，从传输层的工具名和宿主凭据拿到实改清单，不预填图标或改动数。
const at = (n: number) => ({ sequence: n + 1, entrySeq: n + 1, contentIndex: 0 })
function projected(parts: LanePart[]): V4FlowItem[] {
  const t = (key: string, options?: Record<string, unknown>) => String(i18n.t(key as never, options as never))
  const view = laneViewModel({ ...EMPTY_LANE_PROJECTION, parts: [
    { ...at(-1), kind: 'user', text: '改片' }, ...parts,
    { ...at(parts.length), kind: 'assistant-text', text: '回复', streaming: false },
  ] }, {
    ...laneViewTestLabels,
    toolLabel: (name, args) => readableToolName(t, name, args),
    toolSummary: (name, args) => readableToolSummary(t, name, args),
    toolFailure: (_, failure) => failure && laneToolFailureSummary(t, failure),
    toolFailureDetail: failure => laneToolFailureDetail(t, failure),
  }, undefined, timelineReceiptFacts(laneReceiptProposalIds(parts), liveTimelineAgentStep()?.metadata.receiptProposalId, t))
  return [...collapseV4Flow(view.items, t, undefined, false)]
}

const undone = vi.fn()
let mode: 'idle' | 'running' = 'running'
let surface: 'preview' | 'generation' | 'creation' = 'preview'
const initialOwner = { workspace: 'open-a', lane: 'main', thread: 'thread-a' }
let owner = initialOwner
let queue: readonly QueueRowData[] = []
function Card({ flow }: { flow: V4FlowItem[] }): JSX.Element {
  const card = useEditingCard(surface, mode === 'running')
  const { workspace, lane, thread } = owner
  return <AgentPanelV4Panel flow={flow} card={card}
    conversationKey={JSON.stringify([workspace, surface, thread])}
    receiptOwner={JSON.stringify([workspace, lane, thread])} queue={queue} composer={{ mode } as never} slotHandlers={{ onPlanToggle: () => {}, onCollapsePlan: () => {} }} flowHandlers={{ onUndoTool: undone }} onHistory={() => {}} />
}

let root: Root
const draw = async (flow = FLOW) => {
  await act(async () => root.render(<MantineProvider><Card flow={flow} /></MantineProvider>))
  await act(async () => { await vi.dynamicImportSettled() })
}
const select = async (...ids: string[]) => {
  await act(async () => useWorkbenchStore.getState().setTimelineSelection(ids))
  await act(async () => { await vi.dynamicImportSettled() })
}
const one = (selector: string) => document.querySelector<HTMLElement>(selector)
const said = () => one('[data-v4-last-exchange]')?.textContent ?? ''
/** 对话里那一句现在在哪个节点上，看不看得见。 */
const firstLine = () => [...document.querySelectorAll<HTMLElement>('[data-v4-block]')].find((row) => row.textContent?.includes('第一句'))!
const covered = (node: HTMLElement) => Boolean(node.closest('.hidden'))

beforeAll(() => { Element.prototype.scrollTo ??= () => {} })
beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} })
  mode = 'running'
  owner = initialOwner
  surface = 'preview'
  queue = []
  undone.mockClear()
  const shot = (id: string, startFrame: number) => ({ id, type: 'video', sourceNodeId: `node-${id}`, label: id, startFrame, endFrame: startFrame + 135, frameCount: 150, offsetStartFrame: 0, offsetEndFrame: 15 })
  const { timeline } = loadTimeline({ fps: 30, tracks: [{ id: 'videoTrack', type: 'video', clips: [shot('a', 0), shot('b', 135)] }], textClips: [{ id: 'line', text: '走吧', style: 'caption', startFrame: 0, endFrame: 60 }] })
  useWorkbenchStore.setState({ workspaceMode: 'preview', timeline, timelineHistory: createTimelineHistory(), selectedTimelineClipIds: [] })
  root = createRoot(document.body.appendChild(document.createElement('div')))
})
afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

describe('剪辑页右边那张卡', () => {
  it('不选是对话，选中就是那一段的属性，「×」回来还是原来那些话', async () => {
    await draw()
    const heading = () => [...document.querySelectorAll('h3')].find((title) => title.textContent === i18n.t('timelinePreview.rightCard.wholeFilm'))!
    expect(covered(heading())).toBe(false)
    expect(heading().parentElement?.textContent).toContain('9.00 秒')
    expect(one('[data-testid="preview-inspector-object"]')).toBeNull()
    const line = firstLine()
    expect(covered(line)).toBe(false)

    await select('a')
    expect(one('[data-testid="preview-inspector-object"]')?.dataset.objectType).toBe('video')
    expect(one('[data-inspector-fields]')?.textContent).toContain('音量')
    expect(covered(heading())).toBe(true)
    // 对话藏在后面，没有拆掉：还是同一个节点。
    expect(firstLine()).toBe(line)
    expect(covered(line)).toBe(true)

    await select('line')
    expect(one('[data-testid="preview-inspector-object"]')?.dataset.objectType).toBe('text')

    await select('a', 'b')
    expect(one('[data-testid="preview-inspector-object"]')).toBeNull()
    expect(document.body.textContent).toContain('选中 2 段')
    expect(covered(line)).toBe(false)

    await select('a')
    await act(async () => one('[data-inspector-close]')!.click())
    expect(useWorkbenchStore.getState().selectedTimelineClipIds).toEqual([])
    expect(firstLine()).toBe(line)
    expect(covered(line)).toBe(false)

    await act(async () => useWorkbenchStore.getState().selectTimelineSeam({ fromClipId: 'a', toClipId: 'b' }))
    await act(async () => { await vi.dynamicImportSettled() })
    expect(one('[data-testid="preview-inspector-object"]')?.dataset.objectType).toBe('seam')
    expect(covered(line)).toBe(true)
    await act(async () => one('[data-inspector-close]')!.click())
    expect(useWorkbenchStore.getState().selectedTimelineSeam).toBeNull()
    expect(firstLine()).toBe(line)
    expect(covered(line)).toBe(false)
  })

  it('选着一镜说话：属性下面露着这一问一答，最后一行一下撤掉刚改的几处', async () => {
    await select('a')
    await draw()
    expect(said()).toContain('「b」短一秒')
    expect(said()).toContain('剪短了')
    expect(said()).not.toContain('第一句')
    // 做完的过程、改了哪几处的那一行都不在这里重说。
    expect(said()).not.toContain('用了 2 个工具')
    expect(said()).not.toContain('收紧 1.00 秒')
    expect(one('[data-v4-changes-undo]')?.textContent).toBe(i18n.t('agentPanelV4.undoChanges', { count: 2 }))
    expect(one('[data-v4-changes-details-toggle]')?.textContent).toBe(zhAgentPanelV4.viewChanges)
    await act(async () => one('[data-v4-changes-undo]')!.click())
    expect(undone).toHaveBeenCalledWith('call-1')
  })

  it.each(['creation', 'generation'] as const)('在 %s 点撤销转到剪辑属性，手改提示跟着同一张回执，能撤以后收起', async from => {
    const hint = '先退掉你那一步'
    const stale = FLOW.map(item => item.kind === 'tool' ? { ...item, receipt: { ...item.receipt, undoHint: hint } } : item)
    await draw(stale)
    mode = 'idle'
    surface = from
    await draw(stale)
    expect(one('[data-v4-receipt-undo-hint]')).toBeNull()
    const undo = [...document.querySelectorAll<HTMLButtonElement>('[data-v4-block="tool"] button')].find(button => button.textContent?.trim() === '撤销')!
    await act(async () => undo.click())
    expect(undone).toHaveBeenCalledExactlyOnceWith('call-1')

    surface = 'preview'
    await select('b')
    await draw(stale)
    expect(covered(firstLine())).toBe(true)
    expect(said()).toContain(hint)
    await draw(FLOW)
    expect(one('[data-v4-receipt-undo-hint]')).toBeNull()
    await draw(stale)
    expect(said()).not.toContain(hint)

    await act(async () => one('[data-v4-changes-undo]')!.click())
    expect(said()).toContain(hint)
    await select()
    const chatHint = () => one('[data-v4-receipt-undo-hint]')!
    expect(chatHint().textContent).toBe(hint)
    expect(covered(chatHint())).toBe(false)
    // 真回执还带可展开的明细，换了展示方式也只出现同一句。
    await draw(stale.map(item => item.kind === 'tool' ? { ...item, receipt: { ...item.receipt, output: '- 收紧 1 秒', expanded: true } } : item))
    expect(chatHint().textContent).toBe(hint)
    expect(covered(chatHint())).toBe(false)
    expect(undone).toHaveBeenCalledTimes(2)
  })

  it('换工作区、线程或历史回执时，同号操作不能继承原来点出的提示', async () => {
    const stale = FLOW.map(item => item.kind === 'tool' ? { ...item, receipt: { ...item.receipt, undoHint: '先退自己的修改' } } : item)
    await select('b')
    await draw(stale)
    mode = 'idle'
    const hint = () => one('[data-v4-receipt-undo-hint]')
    for (const next of [{ workspace: 'reopened-a' }, { workspace: 'open-b' }, { thread: 'thread-b' }, { lane: 'other' }]) {
      await act(async () => one('[data-v4-changes-undo]')!.click())
      expect(said()).toContain('先退自己的修改')
      owner = { ...initialOwner, ...next }
      await draw(stale)
      expect(hint()).toBeNull()
      owner = initialOwner
      await draw(stale)
      expect(hint()).toBeNull()
    }
    await act(async () => one('[data-v4-changes-undo]')!.click())
    expect(said()).toContain('先退自己的修改')
    await draw(stale.map(item => item.kind === 'tool' ? { ...item, receipt: { ...item.receipt, toolCallId: 'call-2' } } : item))
    expect(hint()).toBeNull()
    await draw(stale)
    expect(hint()).toBeNull()
    expect(undone.mock.calls).toEqual(Array(5).fill(['call-1']))
  })

  it('光标在输入块里去点它上面的按钮：按下时不抢光标，第二行不收，按钮不会从手底下挪走', async () => {
    queue = [{ title: '片尾慢一点', status: 'queued', actions: [i18n.t('agentPanelV4.queueDelete')] }]
    await select('a')
    await draw()
    // 光标离不离开输入块，浏览器只看按下这一下有没有被拦住。
    const kept = (target: Element | null) => !target!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    const undo = () => one('[data-v4-changes-undo] svg')
    const cancel = () => one('[data-v4-block="queue"] button')
    // 光标不在输入块里，照平常。
    expect(kept(undo())).toBe(false)
    const ask = one('[data-v4-block="composer"]')!
    await act(async () => { ask.querySelector<HTMLElement>('button:not(:disabled)')!.focus() })
    expect(ask.contains(document.activeElement)).toBe(true)
    expect(kept(undo())).toBe(true)
    expect(kept(cancel())).toBe(true)
    // 按在回话的字上照旧，还能选中复制；输入块自己的按钮也照旧。
    expect(kept(one('[data-v4-last-exchange]')!.querySelector('p'))).toBe(false)
    expect(kept(ask.querySelector('button:not(:disabled)'))).toBe(false)
  })

  it('说完去画布看一眼再回来：刚改的那几处还能撤', async () => {
    await select('a')
    await draw()
    mode = 'idle'
    surface = 'generation'
    await draw()
    expect(one('[data-v4-last-exchange]')).toBeNull()
    surface = 'preview'
    await draw()
    expect(one('[data-v4-changes-undo]')?.textContent).toBe(i18n.t('agentPanelV4.undoChanges', { count: 2 }))
  })

  it('打开历史版本：打开前说的不露，开着时说的照样露；回到那一段，刚改的几处还能撤', async () => {
    await draw()
    mode = 'idle'
    await draw()
    const versions = async (open: boolean) => act(async () => useWorkbenchStore.getState()[open ? 'openTimelineVersions' : 'closeTimelineVersions']())
    await versions(true)
    expect(one('[data-v4-last-exchange]')).toBeNull()
    mode = 'running'
    await draw()
    expect(said()).toContain('短一秒')
    mode = 'idle'
    await draw()
    expect(said()).toContain('剪短了')
    await versions(false)
    await versions(true)
    expect(one('[data-v4-last-exchange]')).toBeNull()
    await select('a')
    expect(one('[data-v4-changes-undo]')?.textContent).toBe(i18n.t('agentPanelV4.undoChanges', { count: 2 }))
  })

  it('打开项目还没说过话：属性下面不翻出旧话', async () => {
    mode = 'idle'
    await select('a')
    await draw()
    expect(one('[data-v4-last-exchange]')).toBeNull()
  })

  it('没全照要求做的、没做成的照原样说出来，不收成一行撤销', async () => {
    await select('a')
    const receipt = (FLOW[4] as Extract<V4FlowItem, { kind: 'tool' }>).receipt
    await draw([FLOW[2]!, { kind: 'tool', receipt: { ...receipt, changes: undefined, summary: '只拉了 0.50 秒：碰到「回望」了' } } as V4FlowItem])
    expect(said()).toContain('碰到「回望」了')
    expect(one('[data-v4-changes-undo]')).toBeNull()
  })

  it('剪辑页完整对话（图 07）：人话下面只出撤销和看改了哪，点开才见正常换行清单，不出现工具过程与调整时间线', async () => {
    const receiptFlow: V4FlowItem[] = [
      { kind: 'user', text: '短一秒，声音小一半' },
      { kind: 'process', label: i18n.t('agentPanelV4.processSummary', { count: 3 }), segments: [] },
      {
        kind: 'tool',
        receipt: {
          action: 'timeline',
          label: zhAgentResident.toolTimelineWrite,
          status: 'output-available',
          toolCallId: 'call-chat',
          ownRow: true,
          changes: 2,
          undoable: true,
          jumpable: true,
          expanded: true,
          output: '- 「镜 09」结尾收紧 1.00 秒\n- 「镜 09」音量 -6 dB',
        },
      },
      { kind: 'assistant', text: '结尾剪掉 1 秒，雨声压低了些。', status: 'complete' },
    ]
    await draw(receiptFlow)
    const chat = one('[data-v4-flow]')!
    expect(chat.textContent).toContain('结尾剪掉 1 秒，雨声压低了些。')
    expect(chat.textContent).not.toContain(i18n.t('agentPanelV4.processSummary', { count: 3 }))
    expect(chat.textContent).not.toContain(zhAgentResident.toolTimelineWrite)
    expect(chat.textContent).not.toContain('收紧 1.00 秒')
    const undoBtn = chat.querySelector<HTMLButtonElement>('[data-v4-changes-undo]')!
    const toggle = chat.querySelector<HTMLButtonElement>('[data-v4-changes-details-toggle]')!
    expect(undoBtn.textContent).toBe(i18n.t('agentPanelV4.undoChanges', { count: 2 }))
    expect(toggle.textContent).toBe(zhAgentPanelV4.viewChanges)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(chat.querySelector('[data-v4-changes-list]')).toBeNull()
    // 撤销排在助手人话后面。
    const reply = chat.querySelector('[data-v4-block="assistant"]')!
    expect(reply.compareDocumentPosition(undoBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    await act(async () => toggle.click())
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    const list = chat.querySelector('[data-v4-changes-list]')!
    expect(list.textContent).toContain('收紧 1.00 秒')
    expect(list.textContent).toContain('音量 -6 dB')
    // 清单命中不平衡文字真源，按正常宽度换行，不被 text-wrap: balance 半行折断。
    expect(unbalancedText.selector).toContain('[data-v4-panel="true"] li')
    expect(unbalancedText.selector).toContain('[data-v4-changes-list="true"]')

    await act(async () => undoBtn.click())
    expect(undone).toHaveBeenCalledWith('call-chat')

    // 撤回以后这一行换成已撤销，不再有撤销按钮。
    const undoneFlow = receiptFlow.map((item) => item.kind === 'tool'
      ? { ...item, receipt: { ...item.receipt, undoable: false, undone: true, trailing: zhAgentPanelV4.receiptUndone } }
      : item)
    await draw(undoneFlow)
    expect(chat.querySelector('[data-v4-changes-undo]')).toBeNull()
    expect(chat.querySelector('[data-v4-changes-undone]')?.textContent).toBe(zhAgentPanelV4.receiptUndone)

    // 写作页与画布页照旧保留原有收据行。
    surface = 'generation'
    await draw(receiptFlow)
    const canvasChat = one('[data-v4-flow]')!
    expect(canvasChat.querySelector('[data-v4-block="tool"]')?.textContent).toContain(zhAgentResident.toolTimelineWrite)
    expect(canvasChat.querySelector('[data-v4-changes-undo]')).toBeNull()
  })

  it.each([
    ['片尾收紧一秒', [['set_clip_properties', { clipId: 'b', durationFrames: 105 }]], 1],
    ['同轮三处', [
      ['set_transitions', { fromClipId: 'a', toClipId: 'b', type: 'dissolve', durationFrames: 15 }],
      ['update_texts', { clipId: 'line', text: '往前走' }],
      ['set_clip_properties', { clipId: 'b', gainDb: -6, fadeOutFrames: 15 }],
    ], 3],
    ['部分成功', [['set_clip_properties', { clipId: 'b', durationFrames: 180 }]], zhTimelineEditor.agentPlan.why_source_end],
    ['没有变化', [['set_clip_properties', { clipId: 'b', durationFrames: 135 }]], zhTimelineEditor.agentPlan.unchanged],
  ] as const)('工具回执到剪辑页：%s', async (turnId, edits, expected) => {
    const before = timelineRevision(useWorkbenchStore.getState().timeline)
    const parts: LanePart[] = []
    for (const [name, item] of edits) {
      const rawInput = { items: [item] }
      const baseRevision = timelineRevision(useWorkbenchStore.getState().timeline)
      const toolCallId = `call-${parts.length}`
      const planId = crypto.randomUUID()
      const authority = { receiptProposalId: planId, approvalId: planId, actionHash: 'a'.repeat(64) }
      const result = await executeTimelineWriteTarget({
        projectId: 'project-a', ...authority, turnId, signal: new AbortController().signal, assertCurrent: () => {},
        input: { operation: 'apply_edit_plan', planId, summary: turnId, baseRevision, ...timelineEditOf(name, rawInput)! },
        target: { kind: 'timeline', clipIds: [] }, preconditions: { timeline: { revision: baseRevision } },
      })
      expect(result).toMatchObject({ ok: true, applied: expected !== zhTimelineEditor.agentPlan.unchanged })
      parts.push({ ...at(parts.length), kind: 'tool', toolCall: { name, title: name, toolCallId, rawInput, status: 'completed' } })
      parts.push({ ...at(parts.length), kind: 'host-note', noteType: LANE_RECEIPT_AUTHORITY_NOTE, data: { ...authority, toolCallId } })
    }
    await select('b')
    await draw(projected(parts))
    const exchange = one('[data-v4-last-exchange]')!
    expect(exchange.textContent).not.toContain(zhAgentResident.toolTimelineWrite)
    const undo = exchange.querySelector<HTMLButtonElement>('[data-v4-changes-undo]')
    if (typeof expected === 'number') {
      expect(undo?.textContent).toBe(i18n.t('agentPanelV4.undoChanges', { count: expected }))
      expect(exchange.querySelectorAll('[data-v4-changes-row]')).toHaveLength(1)
      expect(exchange.querySelector('[data-v4-changes-details-toggle]')?.textContent).toBe(zhAgentPanelV4.viewChanges)
    } else {
      expect(undo).toBeNull()
      expect(exchange.textContent).toContain(expected)
      if (expected === zhTimelineEditor.agentPlan.unchanged) {
        expect(exchange.querySelector('button')).toBeNull()
        return
      }
    }
    undone.mockImplementationOnce(id => undoTimelineReceipt(laneReceiptProposalIds(parts).get(id)!))
    await act(async () => (undo ?? exchange.querySelector<HTMLButtonElement>('[data-v4-editing-timeline-notice] button')!).click())
    expect(timelineRevision(useWorkbenchStore.getState().timeline)).toBe(before)
    await select('b')
    await draw(projected(parts))
    expect(one('[data-v4-last-exchange] [data-v4-changes-undone]')?.textContent).toBe(zhAgentPanelV4.receiptUndone)
  })

  it('剪辑页的完整对话和选段下方都保留宿主已确认的停止', async () => {
    const flow = projected([{ ...at(0), kind: 'tool', toolCall: {
      toolCallId: 'read', name: 'preview_timeline', title: 'preview_timeline', rawInput: {}, status: 'failed',
      _meta: { nomi: { stopOutcome: 'stopped', failure: { code: 'capability_cancelled' } } },
    } }])
    await draw(flow)
    mode = 'idle'
    await draw(flow)
    const chat = one('[data-v4-flow]')!
    expect(chat.textContent).toContain(zhAgentPanelV4.stoppedNotice)
    expect(chat.querySelector('[data-v4-tool-failed]')).toBeNull()
    await select('a')
    expect(said()).toContain(zhAgentPanelV4.stoppedNotice)
    expect(said()).not.toContain(zhAgentPanelV4.toolStatus.outputDenied)
    expect(one('[data-v4-last-exchange] [data-v4-changes-undo]')).toBeNull()
  })

  it.each([
    ['move_clips', undefined], ['edit_timeline', undefined], ['apply_edit_plan', undefined],
    ['read_timeline', zhAgentResident.toolTimelineRead], ['undo', zhAgentResident.toolUndo],
  ] as const)('工具回执到剪辑页：%s 失败只收起剪辑动作名，保留原因', async (name, keepLabel) => {
    const failure = { code: 'move_overlap', recoveryAction: 'refresh-state', targetSurface: 'preview' }
    await draw(projected([{ ...at(0), kind: 'tool', toolCall: {
      toolCallId: 'failed', name, title: name, rawInput: {}, status: 'failed', _meta: { nomi: { failure } },
    } }]))
    const chat = one('[data-v4-flow]')!
    expect(chat.querySelector('[data-v4-block="process"]')).toBeNull()
    expect(chat.textContent).not.toContain(zhAgentResident.toolTimelineWrite)
    const row = chat.querySelector('[data-v4-tool-failed="true"]')!
    expect(row.textContent).toContain(zhAgentPanelV4.capErrMoveOverlapSummary)
    if (keepLabel) expect(row.textContent).toContain(keepLabel)
  })
})
