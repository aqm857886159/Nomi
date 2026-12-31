// @vitest-environment jsdom
// 助手的回话里一样东西一枚标签；复制出去、铅笔改要点这些只有字的地方，只看得到它的名字，看不到地址。
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { openModalInputLayer } from '../../../design/modalInputLayer'
import i18n from '../../../i18n'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { loadTimeline } from '../../timeline/kernel/timelineSavedForm'
import type { TimelineClip } from '../../timeline/timelineTypes'
import { useWorkbenchStore } from '../../workbenchStore'
import { laneViewModel } from '../lane/laneViewModel'
import { PointButton } from './PointButton'
import { startPointing, usePointing } from './pointedThings'
import { pointedReferenceContext } from '../resident/pointedReferenceContext'
import { V4Queue } from '../v4/AgentPanelV4Cards'
import { V4AssistantMessage, V4UserBubble } from '../v4/AgentPanelV4Message'
import { queuedRow } from '../v4/useAgentPanelV4Data'
import { V4Tidied } from '../v4/AgentPanelV4Context'
import { AGENT_CONTEXT_SNAPSHOT_VERSION } from '../../../../electron/shared/agentContextSnapshot'
import { laneInputMessage } from '../../../../electron/shared/agentLane/laneInputMessage'
import { projectLaneSnapshot } from '../../../../electron/shared/agentLane/laneProjection'
import { encodeMention } from '../../../../electron/shared/storyboard/promptMentions'
import { thingUrl } from '../../../../electron/shared/thingLink'
import { laneViewTestLabels } from '../../../../tests/fixtures/laneViewTestLabels'

const SAID = '[镜 03](nomi:canvas/gen-3) 的杯子和 [镜 05](nomi:clip/clip-5) 接不上，在 [0:09](nomi:time/9) 看得出来。'
const PLAIN = '镜 03 的杯子和 镜 05 接不上，在 0:09 看得出来。'
const labels = { copy: '复制', retry: '重来', continue: '继续', stopped: '已停止' }

let host: HTMLElement
let root: Root
beforeAll(async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  await i18n.changeLanguage('zh-CN')
})
beforeEach(() => {
  useGenerationCanvasStore.setState({ nodes: [], isReady: true })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
})
const show = (node: React.ReactNode) => act(async () => { root.render(node) })
const click = (selector: string) => act(async () => { host.querySelector<HTMLElement>(selector)!.click() })

describe('画不出标签的地方只留名字', () => {
  it('复制出去的是「镜 03」，不带地址', async () => {
    const onCopy = vi.fn()
    await show(<V4AssistantMessage text={SAID} status="complete" labels={labels} onCopy={onCopy} />)
    expect(host.querySelectorAll('[data-thing-tag]')).toHaveLength(3)
    expect(host.textContent).not.toContain('nomi:')
    await click(`[aria-label="${labels.copy}"]`)
    expect(onCopy).toHaveBeenCalledWith(PLAIN)
  })

  it('整理出的要点点开铅笔，框里是「镜 03」', async () => {
    await show(<V4Tidied text={SAID} source={SAID} onSave={async () => true} />)
    await click('[data-v4-control="notes-edit"]')
    expect(host.querySelector<HTMLTextAreaElement>('[data-v4-control="notes-input"]')!.value).toBe(PLAIN)
  })
})

it('还在写、链接只写出一半，停在哪个字都看不到地址', async () => {
  const half = '看 [镜 03](nomi:canvas/gen-3)'
  for (const status of ['streaming', 'interrupted'] as const) {
    for (let end = half.indexOf('['); end < half.length; end += 1) {
      await show(<V4AssistantMessage key={`${status}-${end}`} text={half.slice(0, end)} status={status} labels={labels} />)
      expect(host.textContent, half.slice(0, end)).not.toMatch(/nomi|canvas|\]\(/)
    }
  }
})

it('助手说到、画布上没有的：只说不在画布上，不断言被删了', async () => {
  await show(<V4AssistantMessage text="[镜 03](nomi:canvas/shot-3)" status="complete" labels={labels} />)
  const tag = () => host.querySelector<HTMLElement>('[data-thing-tag]')!
  expect(tag().textContent).toBe('镜 03不在画布上')
  expect(tag().querySelector('.line-through')).toBeNull()
  expect(tag().querySelector('button')!.disabled).toBe(true)
})

describe('他说出去的那句照发的那一刻写', () => {
  const take = (shot: number, version = 1) => ({ id: `v${version}`, type: 'image' as const, url: `nomi-local://asset/p/${shot}-v${version}.png`, createdAt: version })
  const card = (title: string, shot = 3): GenerationCanvasNode => ({ id: `gen-${shot}`, kind: 'image', title, categoryId: 'shots', shotIndex: shot, prompt: '', position: { x: 0, y: 0 }, status: 'success', result: take(shot) })
  const placed = (id: string, shot: number, startFrame: number): TimelineClip => ({ id, type: 'image', sourceNodeId: `gen-${shot}`, label: '', startFrame, endFrame: startFrame + 90, frameCount: 90, offsetStartFrame: 0, offsetEndFrame: 0, url: take(shot).url })
  const clip = placed('cut-5', 3, 0)
  const cup = encodeMention(thingUrl({ thing: { kind: 'area', nodeId: 'gen-3', take: 'v1', box: { x: 0.5, y: 0.1, width: 0.2, height: 0.2 } }, n: 1 }))
  const cut = encodeMention(thingUrl({ thing: { kind: 'clip', clipId: 'cut-5' }, n: 2 }))
  const put = (nodes: GenerationCanvasNode[], clips: TimelineClip[]) => act(async () => {
    useGenerationCanvasStore.setState({ nodes, isReady: true })
    useWorkbenchStore.setState({ timeline: loadTimeline({ version: 1, fps: 30, textClips: [], tracks: [{ id: 'main', type: 'visual', label: '', clips }] }).timeline })
  })
  const read = () => [...host.querySelectorAll('[data-thing-tag] button:first-child')].map((button) => button.getAttribute('aria-label'))
  /** 发出去、存进对话、再读回来画出来的那一句：走的就是软件里那一整条。助手还在忙时，它先排在输入框上面。 */
  function said(text: string, waiting = false): React.ReactNode {
    const { nodes, edges, persistRevision } = useGenerationCanvasStore.getState()
    const handles = pointedReferenceContext(text, { canvas: { nodes, edges, persistRevision }, designs: {}, timeline: useWorkbenchStore.getState().timeline, timelineRevision: () => 'r1' })
    const message = laneInputMessage(text, { approvalPolicy: { mode: 'request' }, contextSnapshot: { version: AGENT_CONTEXT_SNAPSHOT_VERSION, handles } })
    const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }
    const projection = projectLaneSnapshot({
      lane: 'main', tipId: 'said', operation: null, queues: waiting ? [{ entryId: 'said', kind: 'steer', message }] : [], faulted: false, stats: { messageCount: 1, usage },
      configuration: { model: { provider: 'fixture', modelId: 'fixture' }, thinkingLevel: 'off', activeToolNames: [] },
      transcript: waiting ? [] : JSON.parse(JSON.stringify([{ id: 'said', parentId: null, seq: 1, timestamp: 1, type: 'message', message }])),
    }, { contextWindow: 200_000, supportedThinkingLevels: ['off'], canTurnOff: true } as never)
    const { items, queues } = laneViewModel(projection, laneViewTestLabels)
    if (waiting) return <V4Queue rows={queues.map((entry) => queuedRow(entry, i18n.t))} labels={{ draft: '', queued: '', running: '', complete: '' }} />
    const item = items.find((entry) => entry.kind === 'user')!
    return <V4UserBubble {...item as Extract<typeof item, { kind: 'user' }>} />
  }

  const pictures = () => [...host.querySelectorAll('[data-thing-tag]')].map((tag) => tag.querySelector('img')?.getAttribute('src') ?? null)

  it('两段对调以后：他那句一个字不变，换了画面的只留名字；助手的回话写现在的', async () => {
    const cards = [card('晨光手冲', 1), card('第一口', 4)]
    const clipTag = (id: string, n: number) => encodeMention(thingUrl({ thing: { kind: 'clip', clipId: id }, n }))
    const talk = async (sent: React.ReactNode) => show(<>{sent}<V4AssistantMessage text="[第一段](nomi:clip/cut-1)" status="complete" labels={labels} /></>)
    await put(cards, [placed('cut-1', 1, 0), placed('cut-4', 4, 270)])
    const sent = said(`${clipTag('cut-1', 1)} 和 ${clipTag('cut-4', 2)} 这两个对调`)
    await talk(sent)
    const asSent = ['1 镜 01 0:00', '2 镜 04 0:09']
    expect(read()).toEqual([...asSent, '第一段 0:00'])
    expect(pictures()).toEqual([take(1).url, take(4).url, take(1).url])
    // 换里面的画面：两段还在原处，装的换了。
    await put(cards, [placed('cut-1', 4, 0), placed('cut-4', 1, 270)])
    expect(read()).toEqual([...asSent, '第一段 0:00'])
    expect(pictures()).toEqual([null, null, take(4).url])
    // 挪位置：画面还是那两张。
    await put(cards, [placed('cut-4', 4, 0), placed('cut-1', 1, 270)])
    expect(read()).toEqual([...asSent, '第一段 0:09'])
    expect(pictures()).toEqual([take(1).url, take(4).url, take(1).url])
  })

  it('指着的那张卡后来改了名、重出了：还写当时的名字、画当时那一版；那一版删了就不画', async () => {
    const asked = { ...card('参考杯子', 7), categoryId: 'assets', shotIndex: undefined }
    await put([asked], [])
    await show(said(encodeMention(thingUrl({ thing: { kind: 'node', nodeId: 'gen-7' }, n: 1 }))))
    expect([read(), pictures()]).toEqual([['1 参考杯子'], [take(7).url]])
    await put([{ ...asked, title: '白杯子', result: take(7, 2), history: [take(7, 2), take(7)] }], [])
    expect([read(), pictures()]).toEqual([['1 参考杯子'], [take(7).url]])
    await put([{ ...asked, title: '白杯子', result: take(7, 2), history: [take(7, 2)] }], [])
    expect([read(), pictures()]).toEqual([['1 参考杯子'], [null]])
  })

  it('那句话里照当时的叫法写「镜 03（已删）」，点不动；时间轴上那一段没了只说那一段', async () => {
    await put([card('桌上那一杯 · 近景')], [clip])
    const bubble = said(`${cup} 调亮，再看 ${cut}`)
    await show(bubble)
    expect(read()).toEqual(['1 镜 03', '2 镜 03 0:00'])
    await put([], [])
    expect(read()).toEqual(['1 镜 03 （已删）', '2 镜 03 这段不在时间轴上'])
    expect([...host.querySelectorAll<HTMLButtonElement>('[data-thing-tag] button')].every((button) => button.disabled)).toBe(true)
    // 重开软件：没有「刚才还在」可记，名字从存下来的那句里来。
    act(() => root.unmount())
    root = createRoot(host)
    await show(bubble)
    expect(read()).toEqual(['1 镜 03 （已删）', '2 镜 03 这段不在时间轴上'])
  })

  it('助手还在忙时说的那句，排着队也是同一枚标签，看不到地址', async () => {
    await put([card('桌上那一杯')], [clip])
    await show(said(`${cup} 调亮，再看 ${cut}`, true))
    expect(read()).toEqual(['1 镜 03', '2 镜 03 0:00'])
    expect(host.querySelector('[data-v4-block="queue"]')!.textContent).not.toMatch(/nomi|asset|@\[/)
    // 排着队的时候片子动了：这句话已经说出去了，不跟着变。
    await put([card('换过的名字')], [placed('cut-1', 3, 0), { ...clip, startFrame: 90, endFrame: 180 }])
    expect(read()).toEqual(['1 镜 03', '2 镜 03 0:00'])
  })

  it('没镜号的写它的标题；连名字都没留下的旧对话还是「已删除」', async () => {
    await put([{ ...card('杯子 · 参考'), categoryId: 'assets', shotIndex: undefined }], [])
    const bubble = said(cup)
    await put([], [])
    await show(bubble)
    expect(read()).toEqual(['1 杯子 · 参考 （已删）'])
    await show(<V4UserBubble text={cup} />)
    expect(read()).toEqual(['1 已删除'])
  })

  it('还没发的那句：指着的时候删掉，也认得出是哪一镜', async () => {
    await put([card('桌上那一杯')], [])
    await show(<V4UserBubble text={cup} />)
    await put([], [])
    expect(read()).toEqual(['1 镜 03 （已删）'])
  })
})

it.each([['竖的', 900, 1600], ['很宽的', 2100, 900]])('停上去的大图是整张、一点不裁，框才落在他圈的地方：%s', async (_name, naturalWidth, naturalHeight) => {
  vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(naturalWidth)
  vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(naturalHeight)
  vi.useFakeTimers()
  try {
    useGenerationCanvasStore.setState({
      nodes: [{ id: 'gen-3', kind: 'image', title: '镜 03', prompt: '', position: { x: 0, y: 0 }, status: 'success', result: { id: 'v1', type: 'image', url: 'nomi-local://asset/p/v1.png', createdAt: 1 } }] as never,
    })
    await show(<V4AssistantMessage text="看 [镜 03](nomi:canvas/gen-3?v=v1&box=0.5,0.1,0.2,0.2)" status="complete" labels={labels} />)
    await act(async () => { host.querySelector('[data-thing-tag]')!.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })) })
    await act(async () => { vi.advanceTimersByTime(400) })
    const picture = document.querySelector<HTMLImageElement>('[data-thing-big] img')!
    const frame = picture.parentElement!
    expect([picture.style.left, picture.style.top].map(parseFloat)).toEqual([0, 0])
    expect(parseFloat(picture.style.width)).toBeCloseTo(parseFloat(frame.style.width))
    expect(parseFloat(picture.style.height)).toBeCloseTo(parseFloat(frame.style.height))
  } finally {
    vi.useRealTimers()
    vi.restoreAllMocks()
  }
})

it('正在「指一处」时按 Esc：上面开着弹层就先关弹层，再按一次才停下', async () => {
  await show(<PointButton onClick={() => undefined} />)
  act(startPointing)
  const press = () => act(() => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) })
  const closed = vi.fn()
  const layer = openModalInputLayer(null, { onEscape: () => { closed(); layer.close() } })
  press()
  expect([closed.mock.calls.length, usePointing.getState().pointing]).toEqual([1, true])
  press()
  expect([closed.mock.calls.length, usePointing.getState().pointing]).toEqual([1, false])
})
