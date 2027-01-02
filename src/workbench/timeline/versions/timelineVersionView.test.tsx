// @vitest-environment jsdom
import { createHash } from 'node:crypto'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { SWRConfig } from 'swr'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TimelineVersion } from '../../../../electron/shared/contracts/timelineVersions'
import { TooltipProvider } from '../../../design/tooltip'
import i18n from '../../../i18n'
import unbalancedText from '../../../design/unbalancedText.json'
import { AutoCaptionsButton, useAutoCaptionsAction } from '../../preview/AutoCaptions'
import { createWorkbenchAdoptionPorts } from '../../adoption/adoptionStorePorts'
import { useEditingSide } from '../../ai/resident/timelineAgentSurface'
import { useWorkbenchStore } from '../../workbenchStore'
import { editTimeline, itemsOf } from '../kernel/timelineKernel'
import { saveTimeline } from '../kernel/timelineSavedForm'
import { refusedWhileLookingBack, shownTimeline, liveTimeline } from '../timelineCommit'
import { useWatchTimelineFiles } from '../timelineFiles'
import { TimelineToolbar } from '../TimelineToolbar'
import type { TimelineClip } from '../timelineTypes'
import { goBackToCut, readCut } from './goBackToCut'
import { useVersionsStayWithCard } from './timelineVersionCard'
import { settleTimelineVersions, startKeepingVersions, stopKeepingVersions } from './timelineVersionKeeper'
import TimelineVersionList from './timelineVersionList'
import { useTimelineVersionStore } from './timelineVersionStore'

// 看旧版：眼前换了，片子没换。他亲手动的一样都不收，别处来的改到现在这条片子上、眼前不跳。

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
vi.mock('../../ai/lane/laneClient', () => ({ laneClient: { projection: () => ({ running: false, parts: [] }), subscribe: () => () => {} } }))

const store = () => useWorkbenchStore.getState()
const rows = () => useTimelineVersionStore.getState().rows ?? []
const file = (id: string) => `nomi-local://asset/p/assets/${id}.mp4`
const clip = (id: string, startFrame: number, type: TimelineClip['type'] = 'video'): TimelineClip => ({
  id, type, sourceNodeId: `node-${id}`, label: id, startFrame, endFrame: startFrame + 90, url: file(id), frameCount: 900, offsetStartFrame: 0, offsetEndFrame: 810,
})
const ids = () => itemsOf(store().timeline).map((item) => item.id)
const shownIds = () => itemsOf(shownTimeline(store())).map((item) => item.id)
const saved = () => JSON.stringify(saveTimeline(liveTimeline(store()), store().unreadTimelineContent, store().persistedTimelineScale))

const disk = new Map<string, TimelineVersion>()
let gone: string[] = []
const rowOf = ({ timeline: _timeline, files: _files, content: _content, ...row }: TimelineVersion, id: string) => ({ ...row, id })
const ok = async <T,>(value: T) => ({ ok: true as const, value })

/** 第一版三镜；之后删了第三镜、加一句字幕。正看着第一版。 */
async function lookAtFirst(): Promise<string> {
  store().addTimelineClipAtFrame(clip('s1', 0), 0)
  store().addTimelineClipAtFrame(clip('s2', 90), 90)
  store().addTimelineClipAtFrame(clip('s3', 180), 180)
  await settleTimelineVersions()
  store().removeTimelineClips(['s3'], true)
  store().updateTimelineTextClip(store().addTimelineTextClip('caption', 10), '有人吗')
  await settleTimelineVersions()
  const { id } = rows().at(-1)!
  store().openTimelineVersions()
  store().viewTimelineVersion(id, (await readCut(id)).timeline)
  return id
}

beforeEach(async () => {
  await i18n.changeLanguage('zh-CN')
  disk.clear()
  gone = []
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }))
  Element.prototype.scrollIntoView = () => {}
  Object.assign(window, { nomiDesktop: {
    assets: { missingFiles: async ({ urls }: { urls: string[] }) => urls.filter((url) => gone.includes(url)) },
    projects: { timelineVersions: {
      keep: (_project: string, version: TimelineVersion) => {
        const id = String(disk.size + 1).padStart(3, '0')
        disk.set(id, structuredClone(version))
        return ok(rowOf(version, id))
      },
      list: () => ok({ rows: [...disk].map(([id, version]) => rowOf(version, id)).reverse(), files: [] }),
      read: (_project: string, id: string) => ok(structuredClone(disk.get(id)!)),
    } },
  } })
  // 真的算内容号走系统线程，机器一忙会晚到几百毫秒。这里看的是点了以后界面怎么变，不看它多快：当场算完，不用猜等多久。
  vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (_name, data) => Uint8Array.from(createHash('sha256').update(data as Uint8Array).digest()).buffer)
  startKeepingVersions('project-1', Date.now())
})
afterEach(() => {
  stopKeepingVersions()
  useWorkbenchStore.setState(useWorkbenchStore.getInitialState(), true)
  useTimelineVersionStore.setState({ rows: null, files: null, refused: null })
  vi.unstubAllGlobals()
  Reflect.deleteProperty(window, 'nomiDesktop')
})

describe('看着旧版时', () => {
  const byHand: Record<string, () => unknown> = {
    放一段: () => store().addTimelineClipAtFrame(clip('s9', 0), 300),
    拖一段: () => store().dragTimelineClipTo('s1', 60),
    几段一起拖: () => store().shiftTimelineClips(['s1', 's2'], 30),
    拉长短: () => store().resizeTimelineClip('s1', 'right', -20),
    合上空隙: () => store().closeTimelineGap(0),
    删: () => store().removeTimelineClips(['s1'], true),
    剪切: () => store().cutTimelineClips(['s1']),
    切开: () => store().splitTimelineClip('s1', 30),
    复制一份: () => store().duplicateTimelineClips(['s1']),
    挪一格: () => store().nudgeTimelineClip('s1', 1),
    加转场: () => store().setTimelineTransition({ fromClipId: 's1', toClipId: 's2', type: 'dissolve', durationFrames: 10 }),
    去转场: () => store().removeTimelineTransition('s1', 's2'),
    静音一轨: () => store().setTimelineTrackMuted('videoTrack', true),
    取景: () => store().setTimelineClipFraming(['s1'], { scale: 2 }),
    音量: () => store().setTimelineClipAudio(['s1'], { gainDb: -6 }),
    几段音量: () => store().shiftTimelineClipAudioGain(['s1'], -6),
    换一版画面: () => store().setTimelineClipTake('s1', { id: 'r2', type: 'video', url: file('other'), createdAt: 1 }),
    加字幕: () => store().addTimelineTextClip('caption', 0),
    改字幕: () => store().updateTimelineTextClip(store().timeline.textClips[0].id, '没有'),
    挪字幕: () => store().retimeTimelineTextClip(store().timeline.textClips[0].id, 40, 80),
    摆字幕: () => store().updateTimelineTextClipTransform(store().timeline.textClips[0].id, { scale: 2 }),
    字幕字体: () => store().updateTimelineTextClipFont(store().timeline.textClips[0].id, 'songti'),
    加一种画幅: () => store().setCompositionAspect('1:1'),
    去一种画幅: () => store().dropCompositionAspect(store().timeline.aspects![0]),
  }
  it.each(Object.entries(byHand))('他%s：片子一处不动，顶上说先回到这一版', async (_name, act_) => {
    await lookAtFirst()
    const before = store().timeline
    const revision = store().persistRevision
    act_()
    expect(store().timeline).toBe(before)
    expect(store().persistRevision).toBe(revision)
    expect(useTimelineVersionStore.getState().refused).toBe('edit')
  })

  it.each<[string, () => unknown, () => unknown]>([
    ['助手改了片子', () => {
      const base = store().timeline
      createWorkbenchAdoptionPorts().commitTimeline(editTimeline(base, [{ kind: 'remove', clipIds: ['s2'], ripple: true }]).timeline, base)
    }, () => ids().includes('s2')],
    ['画布上删了那一镜', () => store().reconcileTimelineForDeletedNodes(['node-s2']), () => ids().includes('s2')],
    ['那一镜重出了一版', () => store().reconcileTimelineForUpdatedNodes('node-s2', { id: 'r2', type: 'video', url: file('new'), createdAt: 2 }), () => JSON.stringify(store().timeline.tracks).includes(file('s2'))],
    ['在回执上撤了一步', () => store().undoTimeline(), () => JSON.stringify(store().timeline.textClips).includes('有人吗')],
  ])('%s：改的是现在这条，眼前和播放头都不跳', async (_name, change, still) => {
    await lookAtFirst()
    store().setTimelinePlayhead(200)
    const { timelinePlayheadFrame, timelinePlayheadSeekEpoch } = store()
    const eyes = shownTimeline(store())
    expect(still()).toBe(true)
    change()
    expect(still()).toBe(false)
    expect(shownTimeline(store())).toBe(eyes)
    expect([store().timelinePlayheadFrame, store().timelinePlayheadSeekEpoch]).toEqual([timelinePlayheadFrame, timelinePlayheadSeekEpoch])
    expect(useTimelineVersionStore.getState().refused).toBeNull()
  })

  it('看完不看了：存盘那份一个字没变，没多一版，撤销还是原来那几步，播放头回到看之前', async () => {
    store().addTimelineClipAtFrame(clip('s1', 0), 0)
    store().addTimelineClipAtFrame(clip('s2', 90), 90)
    await settleTimelineVersions()
    store().removeTimelineClips(['s2'], true)
    await settleTimelineVersions()
    store().setTimelinePlayhead(33)
    const before = [saved(), store().persistRevision, store().timelineHistory.entries.pastStates.length, rows().length]
    store().openTimelineVersions()
    store().viewTimelineVersion(rows()[1].id, (await readCut(rows()[1].id)).timeline)
    expect(shownIds()).toEqual(['s1', 's2'])
    store().setTimelinePlayhead(150)
    expect(saved()).toContain('"playheadFrame":')
    store().leaveTimelineVersion()
    expect([saved(), store().persistRevision, store().timelineHistory.entries.pastStates.length, rows().length]).toEqual(before)
    expect(shownIds()).toEqual(['s1'])
  })

  it('导出、送剪映不收，说先回到这一版再导出', async () => {
    await lookAtFirst()
    expect(refusedWhileLookingBack(store(), 'export')).toBe(true)
    expect(useTimelineVersionStore.getState().refused).toBe('export')
  })

  it('回到这一版：播放头留在原处；那一版短就停在片尾；助手替他回到别的一版，眼前不动', async () => {
    const first = await lookAtFirst()
    store().setTimelinePlayhead(260)
    await goBackToCut(first)
    expect([shownIds(), store().timelinePlayheadFrame, store().timelineVersionsOpen]).toEqual([['s1', 's2', 's3'], 260, { viewed: null }])
    const shorter = rows().find((row) => row.seconds < 9)!
    store().viewTimelineVersion(first, (await readCut(first)).timeline)
    await goBackToCut(shorter.id)
    expect(shownIds()).toEqual(['s1', 's2', 's3'])
    expect(ids()).not.toContain('s3')
    store().leaveTimelineVersion()
    await goBackToCut(shorter.id)
    expect(store().timelinePlayheadFrame).toBeLessThanOrEqual(180)
  })
})

describe('列表和顶上那一行', () => {
  let root: Root
  let host: HTMLElement
  let cardShown = true
  function Page() {
    useWatchTimelineFiles()
    useVersionsStayWithCard(cardShown)
    const side = useEditingSide()
    return <>
      <TimelineToolbar run={() => {}} viewportWidth={1200} onRegenerate={() => {}} onAddMusic={() => {}} onArrange={() => {}} onOpenShortcuts={() => {}} />
      <aside>{side === 'versions' ? <TimelineVersionList /> : null}</aside>
    </>
  }
  const show = () => act(async () => root.render(<MantineProvider><TooltipProvider><SWRConfig value={{ provider: () => new Map() }}><Page /></SWRConfig></TooltipProvider></MantineProvider>))
  const press = async (target: Element | null | undefined) => { await act(async () => (target as HTMLElement).click()) }
  const esc = async () => { await act(async () => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) }) }
  const lines = () => [...host.querySelectorAll('[data-version-row]')]
  const versionsButton = () => host.querySelector('[data-toolbar-item="versions"]')
  const bar = () => host.querySelector('[data-version-bar]')
  const text = (key: Parameters<typeof i18n.t>[0], values = {}) => String(i18n.t(key, values))

  beforeEach(async () => {
    cardShown = true
    await lookAtFirst()
    store().closeTimelineVersions()
    host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    await show()
    await press(versionsButton())
  })
  afterEach(() => { act(() => root.unmount()); host.remove() })

  it('点开就看得见几行，最上面是现在；点一行先看，再点「回到这版」才换；退之前那版还在', async () => {
    expect(lines()).toHaveLength(2)
    expect(lines()[0].textContent).toContain(text('timelineVersions.now'))
    expect(lines()[0].textContent).toContain(text('timelineVersions.you'))
    const [before, left] = [store().timeline, rows()[0].content]
    await press(lines()[1].querySelector('button'))
    expect(bar()?.textContent).toContain(text('timelineVersions.done.captionsRemoved', { count: 1 }))
    expect(store().timeline).toBe(before)
    expect(shownIds()).toContain('s3')
    await press(host.querySelector('[data-version-go-back]'))
    expect(ids()).toEqual(['s1', 's2', 's3'])
    expect(bar()).toBeNull()
    expect(lines()[1].querySelector('[data-version-current]')).not.toBeNull()
    expect(rows()[0].content).toBe(left)
  })

  it('「不看了」、Esc、关掉那张卡、去了别的页，都回到现在这版', async () => {
    const look = async () => { if (!lines().length) await press(versionsButton()); await press(lines()[1].querySelector('button')); expect(shownIds()).toContain('s3') }
    const before = store().timeline
    for (const leave of [
      () => press(host.querySelector('[data-version-leave]')),
      esc,
      () => press(host.querySelector('aside header button')),
      async () => { cardShown = false; await show(); cardShown = true; await show() },
      () => press(lines()[0].querySelector('button')),
    ]) {
      await look()
      await leave()
      expect(shownTimeline(store())).toBe(before)
      expect(bar()).toBeNull()
    }
    await esc()
    expect(store().timelineVersionsOpen).toBeNull()
  })

  it('动手改了没收，那句话当场说出来；列表打开着，片子变了就多一行', async () => {
    await press(lines()[1].querySelector('button'))
    act(() => store().removeTimelineClips(['s1'], true))
    expect(bar()?.querySelector('[role="status"]')?.textContent).toBe(text('timelineVersions.editFirst'))
    act(() => store().reconcileTimelineForDeletedNodes(['node-s2']))
    await act(async () => { await settleTimelineVersions() })
    expect(lines()).toHaveLength(3)
    expect(shownIds()).toEqual(['s1', 's2', 's3'])
  })

  it('那一版的素材没了：说清是哪一镜，回去以后那里空着，后面的不往前挤', async () => {
    gone = [file('s2')]
    await press(lines()[1].querySelector('button'))
    expect(bar()?.textContent).toContain(text('timelineVersions.lostAfter', { lost: text('timelineEditor.clip.lost', { clip: text('timelineVersions.titled', { title: 's2' }) }) }))
    await press(host.querySelector('[data-version-go-back]'))
    expect(store().timeline.tracks.flatMap((track) => track.clips).map(({ id, startFrame }) => [id, startFrame])).toEqual([['s1', 0], ['s2', 90], ['s3', 180]])
  })

  it('回看旧版时自动字幕两个共用入口同时禁用并说明先回到这一版，退出后恢复可用', async () => {
    let menuAction!: ReturnType<typeof useAutoCaptionsAction>
    function Probe() {
      menuAction = useAutoCaptionsAction()
      return <AutoCaptionsButton data-test-auto-captions />
    }
    const probeHost = document.body.appendChild(document.createElement('div'))
    const probeRoot = createRoot(probeHost)
    try {
      await act(async () => probeRoot.render(<MantineProvider><Probe /></MantineProvider>))
      const button = () => probeHost.querySelector('[data-test-auto-captions]') as HTMLButtonElement
      expect(menuAction.disabled).toBe(false)
      expect(button().disabled).toBe(false)

      await press(lines()[1].querySelector('button'))
      expect(menuAction.disabled).toBe(true)
      expect(menuAction.disabledReason).toBe(text('timelineVersions.editFirst'))
      expect(button().disabled).toBe(true)
      expect(button().title).toBe(text('timelineVersions.editFirst'))

      await press(host.querySelector('[data-version-leave]'))
      expect(menuAction.disabled).toBe(false)
      expect(menuAction.disabledReason).toBeUndefined()
      expect(button().disabled).toBe(false)
    } finally {
      act(() => probeRoot.unmount())
      probeHost.remove()
    }
  })

  it('版本行不带 text-pretty，且在助手面板内不被不平衡名单覆盖，吃到全局 text-wrap: balance', () => {
    const panel = document.createElement('section')
    panel.setAttribute('data-v4-panel', 'true')
    const row = lines()[0]
    const summary = row.querySelector<HTMLElement>('[data-version-summary="true"]')!
    expect(summary.className).not.toContain('text-pretty')
    const clone = row.cloneNode(true) as HTMLElement
    panel.appendChild(clone)
    expect(clone.matches(unbalancedText.selector)).toBe(false)
    expect(clone.querySelector('[data-version-summary="true"]')!.matches(unbalancedText.selector)).toBe(false)
  })
})
