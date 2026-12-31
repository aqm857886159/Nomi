import type { TFunction } from 'i18next'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTempDir } from '../../../../scripts/_test-temp.mjs'
import { keepTimelineVersion, listTimelineVersions, readTimelineVersion } from '../../../../electron/projects/timelineVersions'
import { makeChangeId } from '../../../../electron/shared/agentCapabilities/changeId'
import { openTimelineLane } from '../../../../tests/setup/timelineLane'
import i18n from '../../../i18n'
import { createWorkbenchAdoptionPorts } from '../../adoption/adoptionStorePorts'
import type { TimelineAgentUndoMetadata } from '../../history/historyMiddleware'
import { useWorkbenchStore } from '../../workbenchStore'
import { liveTimelineAgentStep } from '../agent/timelineAgentEdits'
import { editTimeline, itemsOf, timelineRevision, type TimelineOperation } from '../kernel/timelineKernel'
import { newerTimeline } from '../kernel/timelineNewerFile.testkit'
import { loadTimeline, saveTimeline } from '../kernel/timelineSavedForm'
import { shownItem, shownSeams } from '../kernel/timelineShown'
import { liveTimeline } from '../timelineCommit'
import type { TimelineClip, TimelineState } from '../timelineTypes'
import { goBackToCut, readCut } from './goBackToCut'
import { contentNow } from './timelineVersionContent'
import { openVersionKeeper, settleTimelineVersions, startKeepingVersions, stopKeepingVersions } from './timelineVersionKeeper'
import { versionName } from './timelineVersionName'
import { useTimelineVersionStore } from './timelineVersionStore'

vi.mock('../../../../electron/logging/logger', () => ({ logError: vi.fn() }))
/** 助手那一侧：哪一轮、他说了什么、还在不在跑。 */
const lane = vi.hoisted(() => {
  const listeners = new Set<(workspace: unknown) => void>()
  const active = { running: false, parts: [] as { kind: string; entryId: string; text: string }[] }
  return { active, listeners, set(next: Partial<typeof active>) { Object.assign(active, next); for (const listener of listeners) listener({ active }) } }
})
vi.mock('../../ai/lane/laneClient', () => ({ laneClient: {
  projection: () => lane.active,
  subscribe: (listener: (workspace: unknown) => void) => { lane.listeners.add(listener); return () => lane.listeners.delete(listener) },
} }))

const zh = i18n.getFixedT('zh-CN') as unknown as TFunction
const store = () => useWorkbenchStore.getState()
const rows = () => useTimelineVersionStore.getState().rows ?? []
/** 等到留够这么多行（留一版要真读真写盘）。一直留不够，由这条测试自己的时限说话。 */
const kept = (count: number) => new Promise<void>((resolve) => {
  const look = () => { if (rows().length >= count) { stop(); resolve() } }
  const stop = useTimelineVersionStore.subscribe(look)
  look()
})
const names = () => rows().map((row) => `${row.by === 'assistant' ? '助手' : row.by === 'you' ? '你' : '—'} ${versionName(row.done, zh)}`)
const clip = (type: TimelineClip['type'], id: string, startFrame: number, endFrame: number): TimelineClip => ({
  id, type, sourceNodeId: `node-${id}`, label: id, startFrame, endFrame, url: `nomi-local://asset/p/assets/${id}`,
  frameCount: type === 'image' ? endFrame - startFrame : 900, offsetStartFrame: 0, offsetEndFrame: type === 'image' ? 0 : 900 - endFrame + startFrame,
})
const shots = (count: number) => Array.from({ length: count }, (_, index) => ({ clip: clip('video', `s${index + 1}`, 0, 90) }))
const SAVED_AT = Date.UTC(2026, 11, 26, 10, 0, 0)

let dir = ''
let failing = false
const ipc = async <T>(run: () => Promise<T>) => { try { return { ok: true as const, value: structuredClone(await run()) } } catch (error) { return { ok: false as const, error: String(error) } } }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: Date.UTC(2026, 11, 27, 4, 0, 0) })
  dir = makeTempDir('nomi-go-back-')
  failing = false
  vi.stubGlobal('window', { nomiDesktop: { projects: { timelineVersions: {
    keep: (_id: string, version: unknown) => ipc(async () => { if (failing) throw new Error('ENOSPC'); return keepTimelineVersion(dir, structuredClone(version)) }),
    list: () => ipc(() => listTimelineVersions(dir)),
    read: (_id: string, id: string) => ipc(() => readTimelineVersion(dir, id)),
  } } } })
  open()
})
afterEach(() => {
  stopKeepingVersions()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  useWorkbenchStore.setState(useWorkbenchStore.getInitialState(), true)
  fs.rmSync(dir, { recursive: true, force: true })
})

/** 打开项目：时间轴从存盘那份来，撤销历史是空的。 */
function open(saved?: unknown): void {
  stopKeepingVersions()
  useTimelineVersionStore.setState({ rows: null })
  store().timelineHistory.release()
  store().setTimeline(saved)
  startKeepingVersions('project-a', SAVED_AT)
}
const saved = () => saveTimeline(liveTimeline(store()), store().unreadTimelineContent, store().persistedTimelineScale)
/** 时钟是假的，算内容号是真的：先等手头这一下记上，再往后拨。不等的话，机器一忙，五分钟就从还没记上的时候开始数。 */
const minutes = async (count: number) => {
  await contentNow(store())
  await new Promise((resolve) => setImmediate(resolve))
  await vi.advanceTimersByTimeAsync(count * 60_000)
}

let step = 0
/** 助手改一次：和真的一样，落盘口带着这一步的记录写进撤销历史。 */
function assistantEdits(turnId: string, ...operations: TimelineOperation[]): void {
  const base = store().timeline
  const result = editTimeline(base, operations)
  expect(result.ok, JSON.stringify(result.diagnostics)).toBe(true)
  step += 1
  createWorkbenchAdoptionPorts().commitTimeline(result.timeline, base, {
    projectId: 'project-a', planId: `plan-${step}`, planSignature: '', beforeRevision: timelineRevision(base), afterRevision: timelineRevision(result.timeline),
    changeId: makeChangeId('timeline', `${step}`), receipt: {}, receiptProposalId: `${step}`, approvalId: '', actionHash: '', turnId,
  } as unknown as TimelineAgentUndoMetadata)
}
/** 助手跑一轮：他说一句，助手改几次，做完。 */
async function assistantTurn(turnId: string, said: string, ...edits: TimelineOperation[][]): Promise<void> {
  lane.set({ running: true, parts: [...lane.active.parts, { kind: 'user', entryId: turnId, text: said }] })
  for (const operations of edits) { assistantEdits(turnId, ...operations); await minutes(1) }
  lane.set({ running: false })
  await settleTimelineVersions()
}
const heard = (timeline: TimelineState) => ({ items: itemsOf(timeline).map(shownItem), seams: shownSeams(timeline), aspects: timeline.aspects })

async function afternoon() {
  await assistantTurn('t1', '照着分镜剪一遍', [{ kind: 'place', sequence: shots(5) }], [{ kind: 'place', clips: [{ clip: clip('audio', 'music', 0, 450), startFrame: 0 }] }, { kind: 'transition', action: 'set', fromClipId: 's1', toClipId: 's2', type: 'dissolve', durationFrames: 15 }])
  const first = { heard: heard(store().timeline), content: await contentNow(store()), id: rows()[0].id }
  await minutes(10)
  store().nudgeTimelineClip('music', 30)
  await minutes(6)
  await assistantTurn('t2', '每句话都配上字幕', [1, 2, 3].map((n) => ({ kind: 'text', action: 'add', id: `c${n}`, text: `第${n}句`, style: 'caption', startFrame: n * 90 + 5, endFrame: n * 90 + 60 }) as const))
  store().removeTimelineClips(['s4'], true)
  await minutes(6)
  await assistantTurn('t3', '雨声太大', [{ kind: 'clip-audio', clipId: 's1', audio: { gainDb: -12 } }])
  return first
}

describe('自动留版', () => {
  it('助手剪三轮、人改两轮，正好五行，谁动的、动了什么、他当时说的都在', async () => {
    await afternoon()
    expect(names()).toEqual(['助手 调声音：「s1」', '你 删「s4」，去掉 1 句字幕', '助手 加 3 句字幕', '你 调配乐', '助手 剪出第一遍，5 镜'])
    expect(rows().map(({ said }) => said)).toEqual(['雨声太大', undefined, '每句话都配上字幕', undefined, '照着分镜剪一遍'])
    expect(rows().at(-1)!.seconds).toBe(15)
  })

  it('老项目打开什么都不写；第一次动它之前，先把原来那份留下，写它上次存盘的时间', async () => {
    await assistantTurn('t1', '剪', [{ kind: 'place', sequence: shots(3) }])
    const old = saved()
    fs.rmSync(path.join(dir, '.nomi'), { recursive: true })
    open(old)
    await settleTimelineVersions()
    await minutes(30)
    expect(fs.existsSync(path.join(dir, '.nomi'))).toBe(false)
    store().removeTimelineClips(['s3'], true)
    await settleTimelineVersions()
    expect(names()).toEqual(['你 删「s3」', '— 之前剪好的，3 镜'])
    expect(rows()[1].at).toBe(new Date(SAVED_AT).toISOString())
  })

  it('自己接连动的算一版：停下五分钟留，一直不停的一刻钟留一次', async () => {
    await assistantTurn('t1', '剪', [{ kind: 'place', sequence: shots(5) }])
    store().nudgeTimelineClip('s5', 30)
    await minutes(4)
    store().nudgeTimelineClip('s5', 30)
    await minutes(4)
    expect(rows()).toHaveLength(1)
    await minutes(2)
    await kept(2)
    expect(names()).toEqual(['你 挪「s5」', '助手 剪出第一遍，5 镜'])
    for (let minute = 0; minute < 18; minute += 2) { store().nudgeTimelineClip('s5', 30); await minutes(2) }
    await kept(3)
    expect(rows()).toHaveLength(3)
  })

  it('撤回到留过的样子、换清晰度、挪播放头和缩放，都不多出一行', async () => {
    await assistantTurn('t1', '剪', [{ kind: 'place', sequence: shots(5) }])
    store().removeTimelineClips(['s5'], true)
    store().undoTimeline()
    store().setTimelinePlayhead(40)
    store().setTimelineZoom(2)
    store().setCompositionResolution('720p')
    await minutes(20)
    await settleTimelineVersions()
    expect(rows()).toHaveLength(1)
  })

  it('清空之前的样子留得住，空片子自己不占一行', async () => {
    await assistantTurn('t1', '剪', [{ kind: 'place', sequence: shots(2) }])
    store().addTimelineTextClip('caption', 0)
    store().removeTimelineClips(itemsOf(store().timeline).map(({ id }) => id), false)
    await minutes(6)
    await settleTimelineVersions()
    expect(names()).toEqual(['你 加 1 句字幕', '助手 剪出第一遍，2 镜'])
    expect(itemsOf((await readCut(rows()[0].id)).timeline)).toHaveLength(3)
  })
})

describe('回到那一版', () => {
  it('镜头、字幕、声音、转场和当时逐项一样；后悔了还能回到退之前', async () => {
    const first = await afternoon()
    store().nudgeTimelineClip('music', 15)
    const left = { heard: heard(store().timeline), content: await contentNow(store()) }
    expect(left.heard).not.toEqual(first.heard)
    await goBackToCut(first.id)
    expect(heard(store().timeline)).toEqual(first.heard)
    expect(await contentNow(store())).toBe(first.content)
    expect(rows()[0].content).toBe(left.content)
    await settleTimelineVersions()
    expect(rows()).toHaveLength(6)
    await goBackToCut(rows()[0].id)
    expect(heard(store().timeline)).toEqual(left.heard)
    expect(rows()).toHaveLength(6)
    store().undoTimeline()
    expect(await contentNow(store())).toBe(first.content)
  })

  it('存盘、关掉、重开：还是回去以后的那一版，每一行都在', async () => {
    const first = await afternoon()
    await goBackToCut(first.id)
    await settleTimelineVersions()
    const [listed, file] = [rows(), JSON.parse(JSON.stringify(saved()))]
    open(file)
    expect(await contentNow(store())).toBe(first.content)
    await settleTimelineVersions()
    expect(rows()).toEqual(listed)
    await goBackToCut(rows()[0].id)
    expect(heard(store().timeline)).not.toEqual(first.heard)
  })

  it('只换怎么剪：清晰度、缩放留在原处，播放头不动，那一版短就停在片尾', async () => {
    const first = await afternoon()
    store().setCompositionResolution('720p')
    store().setTimelineZoom(2)
    store().setTimelinePlayhead(100)
    await goBackToCut(first.id)
    expect([store().timeline.resolution, store().timeline.scale, store().timelinePlayheadFrame]).toEqual(['720p', 2, 100])
    await assistantTurn('t4', '接着往后加', [{ kind: 'place', clips: [{ clip: clip('video', 'tail', 0, 600), startFrame: 480 }] }])
    store().setTimelinePlayhead(1000)
    await goBackToCut(first.id)
    expect(store().timelinePlayheadFrame).toBe(loadTimeline(saved()).timeline.playheadFrame)
    expect(store().timelinePlayheadFrame).toBeLessThanOrEqual(450)
  })

  it('点了就一定换过去：途中算号、读盘、留版，停在哪一步时片子又动了一下，都不会当成「一样」，动过的那份也留住了', async () => {
    const { timelineVersions } = window.nomiDesktop!.projects as unknown as { timelineVersions: Record<string, (...args: unknown[]) => Promise<unknown>> }
    const digest = crypto.subtle.digest.bind(crypto.subtle)
    let steps = 0
    let onStep = (_step: number) => {}
    const stop = async <T>(run: () => Promise<T>) => { const step = (steps += 1); onStep(step); const value = await run(); onStep(step + 0.5); return value }
    const slowed = vi.spyOn(crypto.subtle, 'digest').mockImplementation((...args) => stop(() => digest(...args)))
    for (const name of ['keep', 'read']) { const real = timelineVersions[name]; timelineVersions[name] = (...args) => stop(() => real(...args)) }

    const ids = () => itemsOf(store().timeline).map(({ id }) => id).join()
    const wrong: string[] = []
    let tried = 0
    /** 途中动的那一下：剪成又一个样子，或者正好撤成要回去的那个样子。 */
    const moves = { 又剪一刀: () => store().removeTimelineClips(['s2'], true), 撤成那一版: () => store().undoTimeline() }
    for (const [name, move] of Object.entries(moves)) {
      for (let at = 1, reached = true; reached; at += 0.5) {
        fs.rmSync(path.join(dir, '.nomi'), { recursive: true, force: true })
        onStep = () => {}
        open()
        for (const [index, { clip: shot }] of shots(3).entries()) store().addTimelineClipAtFrame(shot, index * 90)
        await settleTimelineVersions()
        const [target, wanted] = [rows()[0], await contentNow(store())]
        store().removeTimelineClips(['s3'], true)
        steps = 0
        reached = false
        let moved = ''
        onStep = (step) => { if (step !== at || ids() === 's1,s2,s3') return; reached = true; onStep = () => {}; move(); moved = ids() }
        const left = await goBackToCut(target.id)
        onStep = () => {}
        if (!reached) break // 已经换上了，之后再动就是另一步
        tried += 1
        const back = left ? itemsOf((await readCut(left)).timeline).map(({ id }) => id).join() : ''
        if (await contentNow(store()) !== wanted || back !== moved) wrong.push(`${name}，第 ${at} 步：现在 ${ids()}，换掉的是 ${moved}，给回的是 ${back}`)
      }
    }
    slowed.mockRestore()
    expect(wrong).toEqual([])
    expect(tried, '换上之前真的停过好几处').toBeGreaterThan(6)
  })

  it('现在这版留不下来就停住，片子一处不动', async () => {
    const first = await afternoon()
    store().nudgeTimelineClip('music', 15)
    const before = store().timeline
    failing = true
    await expect(goBackToCut(first.id)).rejects.toThrow('ENOSPC')
    expect(store().timeline).toBe(before)
    failing = false
    await goBackToCut(first.id)
    expect(names()[0]).toBe('你 调配乐')
  })

  it('回去以后，助手早先那一步不再说自己撤得掉', async () => {
    const first = await afternoon()
    expect(liveTimelineAgentStep()?.metadata.turnId).toBe('t3')
    await goBackToCut(first.id)
    expect(liveTimelineAgentStep()).toBeUndefined()
  })

  it('文件里这一版 Nomi 认不出的内容跟着各自那一版走，来回都不丢，且保留完整撤销栈', async () => {
    open(newerTimeline())
    const asWritten = JSON.parse(JSON.stringify(saved()))
    store().removeTimelineClips(['shot-4'], false)
    const changed = JSON.parse(JSON.stringify(saved()))
    await settleTimelineVersions()
    expect(rows()).toHaveLength(2)
    expect(store().timelineHistory.entries.pastStates).toHaveLength(1)

    await goBackToCut(rows()[1].id)
    expect(JSON.parse(JSON.stringify(saved()))).toEqual(asWritten)
    expect(store().timelineHistory.entries.pastStates).toHaveLength(2)

    // ⌘Z 回到退之前（含未识别内容），再 ⌘Z 仍能撤到更早的编辑，⌘⇧Z 重做也完整保留未识别内容。
    store().undoTimeline()
    expect(JSON.parse(JSON.stringify(saved()))).toEqual(changed)
    store().undoTimeline()
    expect(JSON.parse(JSON.stringify(saved()))).toEqual(asWritten)
    store().redoTimeline()
    expect(JSON.parse(JSON.stringify(saved()))).toEqual(changed)
    store().redoTimeline()
    expect(JSON.parse(JSON.stringify(saved()))).toEqual(asWritten)

    await goBackToCut(rows()[0].id)
    expect(JSON.parse(JSON.stringify(saved()))).toEqual(changed)
  })

  it('预览旧版拖过播放头后点回到这版，撤销时回到预览前的原播放头而非预览位置', async () => {
    const first = await afternoon()
    store().setTimelinePlayhead(45)
    store().openTimelineVersions()
    store().viewTimelineVersion(first.id, (await readCut(first.id)).timeline)
    store().setTimelinePlayhead(260)

    await goBackToCut(first.id)
    expect(store().timelinePlayheadFrame).toBe(260)

    store().undoTimeline()
    expect(store().timelinePlayheadFrame).toBe(45)
    store().redoTimeline()
    expect(store().timelinePlayheadFrame).toBe(260)
  })

  it('画面等价但内容号不同的改动被自动留版跳过后，回到旧版前仍强制落盘并保留元数据', async () => {
    const first = await afternoon()
    const captionId = store().timeline.textClips[0]!.id
    store().updateTimelineTextClipFont(captionId, 'songti')
    store().updateTimelineTextClipFont(captionId, 'default')
    const beforeContent = await contentNow(store())
    const countBeforeSettle = rows().length

    // 自动留版因 looksSame=true 跳过写入，不污染列表；但内容号已不同。
    await settleTimelineVersions()
    expect(rows()).toHaveLength(countBeforeSettle)
    expect(rows().some((row) => row.content === beforeContent)).toBe(false)

    // 回到旧版前 keepNow 必须强制落盘，确保可无损退回且保留元数据。
    const previousId = await goBackToCut(first.id)
    expect(previousId).toBeDefined()
    const keptRow = rows().find((row) => row.id === previousId)
    expect(keptRow?.content).toBe(beforeContent)
    expect(keptRow?.by).toBe('you')
    const restored = await readCut(previousId!)
    expect(restored.timeline.textClips[0]?.fontFamily).toBe('default')
  })

  it('回到与当前等价的版本不清空重做栈、不自增 persistRevision、也不打断播放', async () => {
    const first = await afternoon()
    await minutes(1)
    store().nudgeTimelineClip('music', 15)
    await settleTimelineVersions()
    const currentContent = await contentNow(store())
    const currentId = rows()[0].id
    expect(rows()[0].content).toBe(currentContent)
    store().nudgeTimelineClip('music', 15)
    store().undoTimeline()
    expect(store().timelineHistory.entries.futureStates).toHaveLength(1)

    store().setTimelinePlaying(true)
    const revisionBefore = store().persistRevision
    const pastBefore = store().timelineHistory.entries.pastStates.length

    await goBackToCut(currentId)
    expect(store().timelineHistory.entries.futureStates).toHaveLength(1)
    expect(store().timelineHistory.entries.pastStates).toHaveLength(pastBefore)
    expect(store().persistRevision).toBe(revisionBefore)
    expect(store().timelinePlaying).toBe(true)

    // 正在预览等价版本时：只退出预览，同样不破坏重做栈和 persistRevision。
    store().openTimelineVersions()
    store().viewTimelineVersion(currentId, (await readCut(currentId)).timeline)
    await goBackToCut(currentId)
    expect(store().timelineVersionsOpen).toEqual({ viewed: null })
    expect(store().timelineHistory.entries.futureStates).toHaveLength(1)
    expect(store().persistRevision).toBe(revisionBefore)

    // 确认真正回到不同版本时照常停止播放并清理剪刀/吸附/裁边编辑态。
    useWorkbenchStore.setState({
      timelinePlaying: true,
      timelineSplitMode: true,
      timelineSnapGuide: { frame: 90, label: 's1' },
      timelineTrimFrame: 90,
      timelineCaptionRowsHeld: 2,
    })
    await goBackToCut(first.id)
    expect(store().timelinePlaying).toBe(false)
    expect(store().timelineSplitMode).toBe(false)
    expect(store().timelineSnapGuide).toBeNull()
    expect(store().timelineTrimFrame).toBeNull()
    expect(store().timelineCaptionRowsHeld).toBe(0)
  })
})

describe('对助手说一句就到', () => {
  /** 助手读一次时间轴，看到的那几行。 */
  async function linesSeenBy(assistant: Awaited<ReturnType<typeof openTimelineLane>>): Promise<string[] | undefined> {
    const read = await assistant.call('read_timeline')
    if (!read.ok) throw new Error(read.failure.message)
    return (JSON.parse(read.text) as { versions?: { recent: string[] } }).versions?.recent
  }
  const idIn = (line: string) => line.match(/version:v1:\S+/)![0]

  it('一版都没留过，读回来的一个字都不多', async () => {
    const read = await (await openTimelineLane()).call('read_timeline')
    expect(read.ok && read.text).not.toContain('version')
  })

  it('回到加字幕之前：用的是界面上那同一版；说「算了」就回到退之前，再说一次又过去', async () => {
    const assistant = await openTimelineLane()
    await afternoon()
    store().nudgeTimelineClip('music', 15)
    const [left, listed] = [heard(store().timeline), await linesSeenBy(assistant)]
    // 六版只给最近五版，一行一版，和「历史版本」里写的一样；现在这版标着「现在」。
    expect(listed!.map((line) => line.replace(/ · version:v1:\S+/, ''))).toEqual([
      '今天 12:28 · 你 · 调配乐 · 现在', '今天 12:27 · 助手 · 调声音：「s1」', '今天 12:20 · 你 · 删「s4」，去掉 1 句字幕', '今天 12:20 · 助手 · 加 3 句字幕', '今天 12:12 · 你 · 调配乐',
    ].map((line) => expect.stringMatching(new RegExp(line.replace(/\d\d:\d\d/, '\\d\\d:\\d\\d')))))
    const before = idIn(listed![listed!.findIndex((line) => line.includes('加 3 句字幕')) + 1])

    const went = await assistant.call('undo', { changeId: before })
    expect(went.ok && went.nextAction?.userSees).toContain('undo without a changeId puts it back')
    expect(store().timeline.textClips).toEqual([])
    const there = heard(store().timeline)
    expect(there).toEqual(heard((await readCut(before.slice('version:v1:'.length))).timeline))
    expect(rows()).toHaveLength(6)
    expect((await linesSeenBy(assistant))!.find((line) => line.endsWith(' · 现在'))).toContain(before)

    expect(await assistant.call('undo')).toMatchObject({ ok: true })
    expect(heard(store().timeline)).toEqual(left)
    expect(await assistant.call('undo')).toMatchObject({ ok: true })
    expect(heard(store().timeline)).toEqual(there)
    expect(rows()).toHaveLength(6)
  })

  it('切走后要明确说回哪版，不用上次的反撤替换当前剪辑', async () => {
    const assistant = await openTimelineLane()
    const first = await afternoon()
    const enter = (name: string) => assistant.toolLifecycle.modelInput(name + '-session', [], false, name)
    await enter('A')
    const before = timelineRevision(store().timeline)
    const explicit = await assistant.call('undo', { changeId: makeChangeId('version', first.id) })
    expect(explicit.ok).toBe(true)
    const prior = timelineRevision(store().timeline)
    expect(prior).not.toBe(before)
    await enter('B')
    store().nudgeTimelineClip('music', 15)
    await settleTimelineVersions()
    const changed = timelineRevision(store().timeline)
    expect(changed).not.toBe(prior)
    expect(changed).not.toBe(before)
    await enter('A')
    expect(await assistant.call('undo')).toMatchObject({ ok: false, failure: {
      code: 'undo_token_invalid', nextAction: expect.stringContaining('which saved version'),
    } })
    expect(timelineRevision(store().timeline)).toBe(changed)
    expect(await assistant.call('undo', { changeId: makeChangeId('version', first.id) })).toMatchObject({ ok: true })
    expect(timelineRevision(store().timeline)).toBe(prior)
  })

  it('对不上的编号、别的项目的历史：说没找到，片子一处不动', async () => {
    const assistant = await openTimelineLane()
    const { id } = await afternoon()
    const before = store().timeline
    expect(await assistant.call('undo', { changeId: 'version:v1:20200101T000000Z-0000000000000000' })).toMatchObject({ ok: false, failure: { code: 'undo_token_invalid' } })
    startKeepingVersions('project-b', SAVED_AT)
    expect(await linesSeenBy(assistant)).toBeUndefined()
    expect(await assistant.call('undo', { changeId: makeChangeId('version', id) })).toMatchObject({ ok: false, failure: { code: 'undo_token_invalid' } })
    expect(store().timeline).toBe(before)
  })
})

describe('切项目归属隔离', () => {
  const applyTimeline = (projectId: string, operations: TimelineOperation[]) => {
    const base = store().timeline
    const result = editTimeline(base, operations)
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('timeline edit failed')
    step += 1
    createWorkbenchAdoptionPorts().commitTimeline(result.timeline, base, {
      projectId, planId: `plan-${step}`, planSignature: '', beforeRevision: timelineRevision(base), afterRevision: timelineRevision(result.timeline),
      changeId: makeChangeId('timeline', `${step}`), receipt: {}, receiptProposalId: `${step}`, approvalId: '', actionHash: '',
    } as unknown as TimelineAgentUndoMetadata)
  }

  it('A 读旧版延迟回包期间切到 B：不把 B 的镜头写进 A 的磁盘历史，两边磁盘各保原貌', async () => {
    const dirB = makeTempDir('nomi-go-back-b-')
    try {
      let releaseRead: (() => void) | undefined
      const holdRead = new Promise<void>((resolve) => { releaseRead = resolve })
      let holdNextRead = false
      const dirOf = (projectId: string) => projectId === 'project-b' ? dirB : dir
      vi.stubGlobal('window', { nomiDesktop: { projects: { timelineVersions: {
        keep: (projectId: string, version: unknown) => ipc(() => keepTimelineVersion(dirOf(projectId), structuredClone(version))),
        list: (projectId: string) => ipc(() => listTimelineVersions(dirOf(projectId))),
        read: (projectId: string, id: string) => ipc(async () => {
          const result = await readTimelineVersion(dirOf(projectId), id)
          if (holdNextRead && projectId === 'project-a') {
            holdNextRead = false
            await holdRead
          }
          return result
        }),
      } } } })

      open()
      await assistantTurn('a1', '第一遍', [{ kind: 'place', sequence: [{ clip: clip('video', 'alpha-1', 0, 90) }] }])
      await assistantTurn('a2', '加第二镜', [{ kind: 'place', clips: [{ clip: clip('video', 'alpha-2', 0, 90), startFrame: 90 }] }])
      expect(rows()).toHaveLength(2)
      const firstId = rows().at(-1)!.id
      // 模拟 A 在预览旧版后点恢复，读取 A 的旧版文件但延迟回包。
      holdNextRead = true
      const going = goBackToCut(firstId)
      await Promise.resolve()

      // 按正式切项目生命周期：settle -> stop -> 清状态 -> open B。
      await settleTimelineVersions()
      const beforeSwitchA = await listTimelineVersions(dir)
      stopKeepingVersions()
      useTimelineVersionStore.setState({ rows: null, files: null, refused: null })
      store().timelineHistory.release()
      store().setTimeline(undefined)
      startKeepingVersions('project-b', SAVED_AT)
      applyTimeline('project-b', [{ kind: 'place', sequence: [{ clip: clip('video', 'bravo-only', 0, 90) }] }])

      // 此时交回 A 的延迟读取结果。
      releaseRead?.()
      await expect(going).rejects.toThrow('project closed while going back')

      // B 当前时间轴不受污染。
      expect(itemsOf(store().timeline).map((item) => item.id)).toEqual(['bravo-only'])

      // 磁盘断言 A：版本数与编号完全不变，解开每一份历史都不含 bravo-only。
      const afterA = await listTimelineVersions(dir)
      expect(afterA.rows.map((row) => row.id)).toEqual(beforeSwitchA.rows.map((row) => row.id))
      for (const row of afterA.rows) {
        const stored = loadTimeline((await readTimelineVersion(dir, row.id)).timeline).timeline
        expect(itemsOf(stored).map((item) => item.id)).not.toContain('bravo-only')
      }

      // 磁盘断言 B：B 落盘的历史只有 bravo-only，不含 A 的镜头。
      await settleTimelineVersions()
      const afterB = await listTimelineVersions(dirB)
      expect(afterB.rows).toHaveLength(1)
      const storedB = loadTimeline((await readTimelineVersion(dirB, afterB.rows[0].id)).timeline).timeline
      expect(itemsOf(storedB).map((item) => item.id)).toEqual(['bravo-only'])
    } finally {
      fs.rmSync(dirB, { recursive: true, force: true })
    }
  })

  it('旧 keeper 停用后：进队与出队均拒绝，已排队任务不再把 B 的时间轴写入 A 的磁盘', async () => {
    const dirB = makeTempDir('nomi-go-back-b2-')
    try {
      let releaseKeep: (() => void) | undefined
      const holdKeep = new Promise<void>((resolve) => { releaseKeep = resolve })
      let holdNextKeep = false
      const dirOf = (projectId: string) => projectId === 'project-b' ? dirB : dir
      vi.stubGlobal('window', { nomiDesktop: { projects: { timelineVersions: {
        keep: (projectId: string, version: unknown) => ipc(async () => {
          if (holdNextKeep && projectId === 'project-a') {
            holdNextKeep = false
            await holdKeep
          }
          return keepTimelineVersion(dirOf(projectId), structuredClone(version))
        }),
        list: (projectId: string) => ipc(() => listTimelineVersions(dirOf(projectId))),
        read: (projectId: string, id: string) => ipc(() => readTimelineVersion(dirOf(projectId), id)),
      } } } })

      open()
      await assistantTurn('a1', '第一遍', [{ kind: 'place', sequence: [{ clip: clip('video', 'alpha-1', 0, 90) }] }])
      const staleA = openVersionKeeper()!
      holdNextKeep = true
      applyTimeline('project-a', [{ kind: 'place', clips: [{ clip: clip('video', 'alpha-2', 0, 90), startFrame: 90 }] }])
      const queuedKeepNow = staleA.keepNow()

      // 队列任务尚未出队前停用 A 并切到 B。
      stopKeepingVersions()
      useTimelineVersionStore.setState({ rows: null, files: null, refused: null })
      store().timelineHistory.release()
      store().setTimeline(undefined)
      startKeepingVersions('project-b', SAVED_AT)
      applyTimeline('project-b', [{ kind: 'place', sequence: [{ clip: clip('video', 'bravo-only', 0, 90) }] }])

      releaseKeep?.()
      await expect(queuedKeepNow).rejects.toThrow(/project closed/)
      await expect(staleA.keepNow()).rejects.toThrow(/project closed/)

      const afterA = await listTimelineVersions(dir)
      for (const row of afterA.rows) {
        const stored = loadTimeline((await readTimelineVersion(dir, row.id)).timeline).timeline
        expect(itemsOf(stored).map((item) => item.id)).not.toContain('bravo-only')
      }
    } finally {
      fs.rmSync(dirB, { recursive: true, force: true })
    }
  })
})
