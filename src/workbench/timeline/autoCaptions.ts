import pLimit from 'p-limit'
import { create } from 'zustand'
import type { HeardSegment, ListenResult } from '../../../electron/shared/localSpeech/listenResult'
import { getDesktopBridge, type DesktopBridge } from '../../desktop/bridge'
import { withProjectAction, type ProjectExecutionContext } from '../project/projectCanvasReadSurface'
import { useWorkbenchStore } from '../workbenchStore'
import { speakingClips, spokenLines } from './spokenCaptions'
import { refusedWhileLookingBack } from './timelineCommit'

// 点一下「自动字幕」：把时间轴上会出声的素材都听完，再一次把字幕上齐（一步撤销）。听写在本机，不花钱。

export type AutoCaptions =
  | { kind: 'idle' }
  /** 第一次用：识别文件还没下载，先问。 */
  | { kind: 'ask'; megabytes: number; minutes: number }
  | { kind: 'listening'; at: number; of: number; /** 照这台机器刚才的速度还要多久；还量不出速度就是 0，不报。 */ secondsLeft: number; /** 正在下载识别文件：下到哪了。 */ download: string | null }
  | { kind: 'done'; added: number; /** 一句没加：是有人说话的地方本来就有字幕，还是没人说话。 */ spoke: boolean; /** 几段没听成，再试可能就成了。 */ failed: number; /** 原文件已经不在的那几段：再试多少次都一样，要带他去换素材。 */ lost: readonly string[] }

const IDLE: AutoCaptions = { kind: 'idle' }
const DONE_STAYS_MS = 5_000
/** 手上总有两份：引擎听着这份，下一份的声音先取好，引擎也不用关了再开。它一次只听一份，再多不会更快。 */
const TOGETHER = 2
/** 不到一秒就回来的是以前听过的，不能拿来算速度。 */
const REAL_LISTENING_MS = 1_000
/** 一份要多少工夫：认一次语言算一格，听写每 30 秒一格。只按长短算，两秒的短镜头会估少，长的会估多。 */
const workOf = (seconds: number) => 1 + seconds / 30

export const useAutoCaptions = create<AutoCaptions>(() => IDLE)
const show = (next: AutoCaptions) => useAutoCaptions.setState(next, true)

/** 正在跑的那一次：手上的每一份、它在下载什么。停了、换了项目就换掉它，旧的那次后面回来什么都不算。 */
type Run = Map<string, string | null>
let running: Run | null = null

export function startAutoCaptions(allowDownload = false): void {
  if (refusedWhileLookingBack(useWorkbenchStore.getState())) return
  const video = getDesktopBridge()?.video
  if (running || !video) return
  withProjectAction((project) => {
    project.signal.addEventListener('abort', stopAutoCaptions, { once: true })
    void listenThrough(project, video, allowDownload)
  })
}

/** 停、先不下、关掉、换了项目：都回到没点过的样子。听完的那几份留在缓存里，下次不用重听。 */
export function stopAutoCaptions(): void {
  drop()
  show(IDLE)
}

function drop(): void {
  for (const requestId of running?.keys() ?? []) void getDesktopBridge()?.video?.cancelDeconstruct({ requestId })
  running = null
}

async function listenThrough(project: ProjectExecutionContext, video: NonNullable<DesktopBridge['video']>, allowDownload: boolean): Promise<void> {
  const run: Run = running = new Map()
  const heard = new Map<string, readonly HeardSegment[]>(), missed = new Set<string>()
  // 每次都看现在的时间轴：听的时候创作者还在剪。
  const clips = () => speakingClips(useWorkbenchStore.getState().timeline)
  const waiting = () => clips().filter(({ url }) => !heard.has(url) && !missed.has(url))
  /** 一份素材剪成几段也只听一遍。 */
  const films = () => [...new Map(waiting().map((clip) => [clip.url, clip])).values()]
  const work = (film: { frameCount: number }) => workOf(film.frameCount / useWorkbenchStore.getState().timeline.fps)
  let warmAt = 0, lastAt = 0, done = 0
  const tick = () => {
    const ms = done > 0 ? films().reduce((sum, film) => sum + work(film), 0) * (lastAt - warmAt) / done - (Date.now() - lastAt) : 0
    const of = clips().length
    show({ kind: 'listening', at: Math.min(of, of - waiting().length + 1), of, secondsLeft: Math.max(0, Math.round(ms / 1000)), download: [...run.values()].find(Boolean) ?? null })
  }
  const listen = async ({ url }: { url: string }) => {
    const film = films().find((each) => each.url === url)
    if (running !== run || !film) return
    const requestId = crypto.randomUUID(), startedAt = Date.now()
    run.set(requestId, null)
    const result: ListenResult | null = await video.listen({ requestId, projectId: project.binding.projectId, projectBinding: project.binding, clipUrl: url, allowDownload })
      .catch((error: unknown) => ({ state: 'failed' as const, reason: String(error) }))
    run.delete(requestId)
    if (running !== run) return
    if (!result) return stopAutoCaptions()
    if (result.state === 'needs_download') { drop(); return show({ kind: 'ask', megabytes: result.megabytes, minutes: result.minutes }) }
    if (result.state !== 'heard') { missed.add(url); return tick() }
    heard.set(url, result.segments)
    const now = Date.now()
    if (now - startedAt >= REAL_LISTENING_MS) {
      // 头一份带着把引擎搬进内存的工夫，比后面慢得多，拿它估会吓人一跳：不算，从它听完起才计时。
      if (!warmAt) warmAt = now
      else { lastAt = now; done += work(film) }
    }
    tick()
  }
  const release = video.onListenProgress(({ requestId, download }) => {
    if (running !== run || !run.has(requestId)) return
    run.set(requestId, download)
    tick()
  })
  try {
    const together = pLimit(TOGETHER)
    while (running === run && waiting().length > 0) {
      tick()
      await Promise.all(films().map((film) => together(() => listen(film))))
    }
  } finally {
    release()
  }
  if (running !== run) return
  const lost = missed.size > 0 ? await getDesktopBridge()?.assets?.missingFiles?.({ urls: [...missed] }).catch(() => []) ?? [] : []
  if (running !== run) return
  running = null
  const store = useWorkbenchStore.getState()
  if (refusedWhileLookingBack(store)) {
    show(IDLE)
    return
  }
  const { timeline, addSpokenCaptions } = store
  const spoke = spokenLines({ ...timeline, textClips: [] }, heard).length > 0
  const failed = clips().filter(({ url }) => missed.has(url) && !lost.includes(url)).length
  const end: AutoCaptions = { kind: 'done', added: addSpokenCaptions(heard), spoke, failed, lost }
  show(end)
  if (missed.size === 0) hideSoon(end)
}

/** 都听成了就不用他来关：接着做下一件事，或者过几秒，自己收起来。 */
function hideSoon(end: AutoCaptions): void {
  const moved = new AbortController()
  const hide = () => { moved.abort(); clearTimeout(timer); if (useAutoCaptions.getState() === end) show(IDLE) }
  const timer = setTimeout(hide, DONE_STAYS_MS)
  for (const event of ['click', 'keydown']) window.addEventListener(event, hide, { capture: true, signal: moved.signal })
}

/** 原文件不在的那几段，现在还在时间轴上的。 */
export const lostClips = (lost: readonly string[]) => speakingClips(useWorkbenchStore.getState().timeline).filter(({ url }) => lost.includes(url))
