import type { TimelineVersion, TimelineVersionRow } from '../../../../electron/shared/contracts/timelineVersions'
import { unwrapIpcResult } from '../../../../electron/shared/contracts/ipcResult'
import { logRendererError } from '../../../desktop/rendererLog'
import i18n from '../../../i18n'
import { addressesIn } from '../../assets/assetResultDeletion'
import { laneClient } from '../../ai/lane/laneClient'
import { storyboardLabelSource, timelineClipName } from '../../generation/list/storyboardLabels'
import { selectCanvasNodeById } from '../../generationCanvas/store/canvasNodeGenerationIndex'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../../workbenchStore'
import { itemsOf, timelineContentText, timelineRevision, withTimelineProfile } from '../kernel/timelineKernel'
import { saveTimeline, type KernelTimeline, type UnreadTimelineContent } from '../kernel/timelineSavedForm'
import { looksSame } from '../kernel/timelineShown'
import { liveTimeline } from '../timelineCommit'
import { resolveTimelinePlaybackUrls, useSavedLinks } from '../timelinePlaybackUrl'
import { computeTimelineDuration, DEFAULT_TIMELINE_PROFILE } from '../timelineMath'
import type { TimelineClip } from '../timelineTypes'
import { listOpenVersions, timelineVersionBridge, useTimelineVersionStore } from './timelineVersionStore'
import { openedFacts, versionFacts } from './versionFacts'

/**
 * 什么时候留一版：助手做完一轮留一版；你自己动手的，停下来（或者连着动了一刻钟）留一版。
 * 换了人就先把前一个人剪成的样子留下，所以一行永远只说一个人做的事。
 * 撤回到留过的样子不算新的一版；空片子不留。每一版都是整份，丢哪一份都不连累别的。
 */
const QUIET_MS = 5 * 60_000
const LONGEST_MS = 15 * 60_000
const SAID_LENGTH = 200

/** content = 剪得一不一样，看这个号。 */
type Cut = { timeline: KernelTimeline; unread: UnreadTimelineContent | null; content: Promise<string> }
type Who = { by: 'assistant' | 'you'; turnId?: string; said?: string }
/** 同一个人接连动的这一段。base = 他动手之前。 */
type Stretch = Who & { base: Cut; startedAt: number; lastAt: number }

const contents = new WeakMap<object, Promise<string>>()
/** 剪得一样就是同一个号。清晰度和质量是怎么导出，不是怎么剪，不算。 */
export function contentIdOf(timeline: KernelTimeline): Promise<string> {
  const known = contents.get(timeline)
  if (known) return known
  const { resolution, quality } = DEFAULT_TIMELINE_PROFILE
  const id = crypto.subtle.digest('SHA-256', new TextEncoder().encode(timelineContentText(withTimelineProfile(timeline, { resolution, quality }))))
    .then((digest) => Array.from(new Uint8Array(digest, 0, 8), (byte) => byte.toString(16).padStart(2, '0')).join(''))
  contents.set(timeline, id)
  return id
}

function cutNow(): Cut {
  const state = useWorkbenchStore.getState()
  return { timeline: liveTimeline(state), unread: state.unreadTimelineContent, content: contentIdOf(state.timeline) }
}
const isEmpty = ({ timeline }: Cut) => itemsOf(timeline).length === 0

/** 刚才这一下是谁动的：撤销历史的栈顶是助手写的、之后没人再动过，就是他。 */
function whoMadeIt(): Who {
  const { timeline, timelineHistory } = useWorkbenchStore.getState()
  const step = timelineHistory.entries.pastStates.at(-1)?.metadata
  if (!step || step.afterRevision !== timelineRevision(timeline)) return { by: 'you' }
  const { turnId } = step
  if (!turnId) return { by: 'assistant' }
  const asked = laneClient.projection().parts.find((part) => part.kind === 'user' && part.entryId === turnId)
  const said = asked?.kind === 'user' ? asked.text.trim().replace(/\s+/g, ' ').slice(0, SAID_LENGTH) : ''
  return { by: 'assistant', turnId, ...(said ? { said } : {}) }
}
const turnRunning = () => laneClient.projection().running

/** 这一镜叫什么：和时间轴上写的同一个名字。 */
export function called(clip: TimelineClip) {
  const node = selectCanvasNodeById(useGenerationCanvasStore.getState(), clip.sourceNodeId)
  const { number, title } = timelineClipName(clip, node, storyboardLabelSource(useWorkbenchStore.getState().storyboardDesignsByDocumentId), i18n.t)
  return number ? { number } : title ? { title } : {}
}

const newestFirst = (left: TimelineVersionRow, right: TimelineVersionRow) => right.at.localeCompare(left.at) || right.id.localeCompare(left.id)
const logNotKept = (error: unknown) => logRendererError('timeline-version-not-kept', error)

/** 这一版用着的文件：存下来的那份里写着的，加上此刻真正在放的那份（片段上写的可能还是网页链接，或者那一版搬过家）。 */
function filesOf(timeline: KernelTimeline, saved: unknown): string[] {
  const playing = resolveTimelinePlaybackUrls(timeline, useGenerationCanvasStore.getState().nodes, useSavedLinks.getState().local)
  return addressesIn([saved, playing])
}

function createKeeper(projectId: string, savedAt: number, token: symbol) {
  let seen = cutNow()
  let stretch: Stretch | undefined
  let quiet: ReturnType<typeof setTimeout> | undefined
  /** 确认已经落盘的内容号（盘上读回 + 本次 write 成功）。 */
  let persisted: Set<string> | undefined
  /** 自动留版时因画面/声音一致跳过的内容号，保留原元数据以便回到旧版前兜底落盘。 */
  const ignoredSame = new Map<string, { row: Pick<TimelineVersion, 'by' | 'said' | 'done'>; at: number }>()
  const isKnown = (content: string) => Boolean(persisted?.has(content) || ignoredSame.has(content))
  let stopped = false
  const isActive = () => !stopped && activeKeeperToken === token
  const assertActive = () => {
    if (!isActive()) throw new Error('project closed while keeping timeline versions')
  }
  // 一件一件来：谁先动的谁先留，不会两笔同时写。头一件是读盘：删素材前要先知道历史版本用着哪些。不挡打开。
  let queue: Promise<unknown> = loadKnown().catch(logNotKept)
  const next = <T>(step: () => Promise<T>): Promise<T> => {
    const done = queue.then(step)
    queue = done.catch(() => undefined)
    return done
  }
  const later = (step: () => Promise<unknown>) => {
    if (!isActive()) return
    void next(async () => {
      if (!isActive()) return
      await step()
    }).catch(logNotKept)
  }

  async function loadKnown(): Promise<Set<string>> {
    if (persisted) return persisted
    const { rows } = await listOpenVersions(projectId, isActive)
    persisted = new Set(rows.map(({ content }) => content))
    return persisted
  }

  async function write(cut: Cut, row: Pick<TimelineVersion, 'by' | 'said' | 'done'>, at: number): Promise<void> {
    if (!isActive()) return
    const bridge = timelineVersionBridge()
    if (!bridge) return
    const { timeline, unread } = cut
    const [content, saved] = [await cut.content, saveTimeline(timeline, unread)]
    if (!isActive()) return
    const files = filesOf(timeline, saved)
    // 先算进「在用」再写：写的这一小会儿里，它用着的画面也删不掉。
    if (isActive()) useTimelineVersionStore.setState((state) => ({ files: state.files && [...new Set([...state.files, ...files])] }))
    const kept = unwrapIpcResult(await bridge.keep(projectId, {
      ...row, content, files, at: new Date(at).toISOString(), seconds: computeTimelineDuration(timeline) / timeline.fps, timeline: saved,
    }), 'nomi:projects:timeline-version-keep')
    persisted?.add(content)
    ignoredSame.delete(content)
    if (!isActive()) return
    useTimelineVersionStore.setState(({ rows }) => ({ rows: rows && [kept.row, ...rows.filter(({ id }) => id !== kept.row.id)].sort(newestFirst) }))
  }

  /** 这一段到此为止，留下来。撤回去了的、看不出变化的不留（force=true 时强制确认已落盘）。没留成就还是这一段，下回接着留。 */
  async function close(force = false): Promise<void> {
    clearTimeout(quiet)
    if (!isActive()) return
    if (stretch && !isEmpty(seen)) {
      const content = await seen.content
      if (!isActive()) return
      if (!(force ? persisted?.has(content) : isKnown(content))) {
        const { base, by, said, lastAt } = stretch
        const meta = { by, ...(said ? { said } : {}), done: versionFacts(base.timeline, seen.timeline, called) }
        if (!force && looksSame(base.timeline, seen.timeline)) ignoredSame.set(content, { row: meta, at: lastAt })
        else await write(seen, meta, lastAt)
      }
    }
    stretch = undefined
  }

  async function take(now: Cut, who: Who, at: number): Promise<void> {
    if (!isActive()) return
    const [content, before] = [await now.content, seen]
    if (!isActive()) return
    if (content === await before.content) { seen = now; return }
    const already = await loadKnown().catch((error: unknown) => { logNotKept(error); return new Set<string>() })
    if (!isActive()) return
    try {
      // 开始留之前就有的那一份（老项目、上次没来得及留的），第一次动它之前先留下。
      const beforeContent = await before.content
      if (!isActive()) return
      if (!stretch && !isEmpty(before) && !already.has(beforeContent) && !ignoredSame.has(beforeContent)) {
        await write(before, { done: openedFacts(before.timeline) }, savedAt)
      }
      if (!isActive()) return
      if (stretch && !already.has(content) && !ignoredSame.has(content) && (stretch.by !== who.by || stretch.turnId !== who.turnId || (isEmpty(now) && !isEmpty(stretch.base)))) await close()
    } catch (error) {
      // 前一段没留成（盘满了）：记下来，手头这一段照常往后记，不把它算到别人头上。
      logNotKept(error)
      stretch = undefined
    }
    if (!isActive()) return
    seen = now
    if (already.has(content) || ignoredSame.has(content) || (stretch && content === await stretch.base.content)) { clearTimeout(quiet); stretch = undefined; return }
    stretch = { base: before, startedAt: at, ...stretch, ...who, lastAt: at }
    waitForQuiet(at)
  }

  function waitForQuiet(at: number): void {
    clearTimeout(quiet)
    if (!stretch || !isActive()) return
    quiet = setTimeout(() => later(async () => {
      if (stretch?.turnId && turnRunning()) waitForQuiet(Date.now())
      else await close()
    }), Math.max(0, Math.min(QUIET_MS, stretch.startedAt + LONGEST_MS - at)))
  }

  let shown = useWorkbenchStore.getState().timeline
  const stopWatching = useWorkbenchStore.subscribe((state) => state.persistRevision, () => {
    if (!isActive()) return
    const { timeline } = useWorkbenchStore.getState()
    if (timeline === shown) return
    shown = timeline
    const [now, who, at] = [cutNow(), whoMadeIt(), Date.now()]
    later(() => take(now, who, at))
  })
  let running = turnRunning()
  const stopListening = laneClient.subscribe(({ active }) => {
    if (running && !active.running) later(async () => { if (stretch?.turnId) await close() })
    running = active.running
  })

  const instance = {
    projectId,
    /** 收住手头这一段。助手正在做的那一轮等它做完。 */
    settle: () => {
      if (!isActive()) return Promise.resolve()
      return next(async () => {
        if (!isActive()) return
        await loadKnown()
        if (!isActive()) return
        if (!(stretch?.turnId && turnRunning())) await close()
      })
    },
    /** 现在这版一定留好，留不成就抛。给回留好的是哪一份：这期间又动过，它就不是现在那一份了。 */
    keepNow: () => {
      if (!isActive()) return Promise.reject(new Error('project closed while keeping timeline versions'))
      return next(async () => {
        assertActive()
        const { timeline } = useWorkbenchStore.getState()
        const [now, who, at] = [cutNow(), whoMadeIt(), Date.now()]
        const already = await loadKnown()
        assertActive()
        await take(now, who, at)
        assertActive()
        await close(true)
        assertActive()
        const content = await seen.content
        assertActive()
        if (!isEmpty(seen) && !already.has(content) && !persisted?.has(content)) {
          const skipped = ignoredSame.get(content)
          await write(seen, skipped ? skipped.row : { done: [] }, skipped ? skipped.at : Date.now())
          assertActive()
        }
        return timeline
      })
    },
    stop() {
      stopped = true
      clearTimeout(quiet)
      stopWatching()
      stopListening()
    },
  }
  return instance
}

let activeKeeperToken: symbol | undefined
let keeper: ReturnType<typeof createKeeper> | undefined

/** 项目打开之后开始留。savedAt = 这个项目上次存盘的时刻。 */
export function startKeepingVersions(projectId: string, savedAt: number): void {
  stopKeepingVersions()
  const token = Symbol(projectId)
  activeKeeperToken = token
  keeper = createKeeper(projectId, savedAt, token)
}
export function stopKeepingVersions(): void {
  activeKeeperToken = undefined
  keeper?.stop()
  keeper = undefined
}
/** 离开项目、关窗、打开列表之前：把手头这一段留下。留不成不拦人，记日志。 */
export async function settleTimelineVersions(): Promise<void> {
  await keeper?.settle().catch(logNotKept)
}
export const openVersionKeeper = () => keeper
