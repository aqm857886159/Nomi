import { create } from 'zustand'
import type { HeardSegment, ListenResult } from '../../../electron/shared/localSpeech/listenResult'
import { getDesktopBridge, type DesktopBridge } from '../../desktop/bridge'
import { withProjectAction, type ProjectExecutionContext } from '../project/projectCanvasReadSurface'
import { useWorkbenchStore } from '../workbenchStore'
import { speakingClips, spokenLines } from './spokenCaptions'

// 点一下「自动字幕」：把时间轴上会出声的素材一份一份听完，再一次把字幕上齐（一步撤销）。听写在本机，不花钱。

export type AutoCaptions =
  | { kind: 'idle' }
  /** 第一次用：识别文件还没下载，先问。 */
  | { kind: 'ask'; megabytes: number; minutes: number }
  | { kind: 'listening'; at: number; of: number; /** 照这台机器刚才的速度还要多久；还量不出速度就是 0，不报。 */ secondsLeft: number; /** 正在下载识别文件：下到哪了。 */ download: string | null }
  | { kind: 'done'; added: number; /** 一句没加：是有人说话的地方本来就有字幕，还是没人说话。 */ spoke: boolean; missed: readonly string[] }

const IDLE: AutoCaptions = { kind: 'idle' }
const DONE_STAYS_MS = 8_000
/** 不到一秒就回来的是以前听过的，不能拿来算速度。 */
const REAL_LISTENING_MS = 1_000
/** 一份要多少工夫：引擎每 30 秒听一格，开一次引擎也差不多是一格。只按长短算，两秒的短镜头会估少，长的会估多。 */
const workOf = (seconds: number) => 1 + Math.ceil(seconds / 30)

export const useAutoCaptions = create<AutoCaptions>(() => IDLE)
const show = (next: AutoCaptions) => useAutoCaptions.setState(next, true)

/** 正在跑的那一次。停了、换了项目就换掉它，旧的那次后面回来什么都不算。 */
let running: { requestId: string } | null = null

export function startAutoCaptions(allowDownload = false): void {
  const video = getDesktopBridge()?.video
  if (running || !video) return
  withProjectAction((project) => {
    project.signal.addEventListener('abort', stopAutoCaptions, { once: true })
    void listenThrough(project, video, allowDownload)
  })
}

/** 停、先不下、关掉、换了项目：都回到没点过的样子。听完的那几份留在缓存里，下次不用重听。 */
export function stopAutoCaptions(): void {
  if (running) void getDesktopBridge()?.video?.cancelDeconstruct({ requestId: running.requestId })
  running = null
  show(IDLE)
}

async function listenThrough(project: ProjectExecutionContext, video: NonNullable<DesktopBridge['video']>, allowDownload: boolean): Promise<void> {
  const run = running = { requestId: '' }
  const heard = new Map<string, readonly HeardSegment[]>(), missed = new Map<string, string>()
  let warm = false, spentMs = 0, spentOn = 0
  for (;;) {
    // 每次都看现在的时间轴：听的时候创作者还在剪。
    const { timeline } = useWorkbenchStore.getState(), work = (clip: { frameCount: number }) => workOf(clip.frameCount / timeline.fps)
    const films = new Map(speakingClips(timeline).map((clip) => [clip.url, clip]))
    const left = [...films.values()].filter(({ url }) => !heard.has(url) && !missed.has(url)), [clip] = left
    if (!clip) break
    let startedAt = Date.now(), download: string | null = null
    const tick = () => {
      const [now, ...later] = left.map((each) => spentOn > 0 ? work(each) * spentMs / spentOn : 0)
      const ms = Math.max(0, now - (Date.now() - startedAt)) + later.reduce((sum, each) => sum + each, 0)
      show({ kind: 'listening', at: films.size - left.length + 1, of: films.size, secondsLeft: Math.round(ms / 1000), download })
    }
    tick()
    const requestId = run.requestId = crypto.randomUUID()
    const release = video.onListenProgress((event) => {
      if (event.requestId !== requestId || running !== run) return
      download = event.download
      if (download) startedAt = Date.now()
      tick()
    })
    const result: ListenResult | null = await video.listen({ requestId, projectId: project.binding.projectId, projectBinding: project.binding, clipUrl: clip.url, allowDownload })
      .catch((error: unknown) => ({ state: 'failed' as const, reason: String(error) })).finally(release)
    if (running !== run) return
    if (!result) return stopAutoCaptions()
    if (result.state === 'needs_download') { running = null; return show({ kind: 'ask', megabytes: result.megabytes, minutes: result.minutes }) }
    if (result.state !== 'heard') { missed.set(clip.url, clip.label); continue }
    heard.set(clip.url, result.segments)
    const took = Date.now() - startedAt
    if (took < REAL_LISTENING_MS) continue
    // 头一份带着把引擎搬进内存的工夫，比后面慢三四倍，拿它估会吓人一跳：不算。
    if (warm) { spentMs += took; spentOn += work(clip) }
    warm = true
  }
  running = null
  const spoke = spokenLines({ ...useWorkbenchStore.getState().timeline, textClips: [] }, heard).length > 0
  const done: AutoCaptions = { kind: 'done', added: useWorkbenchStore.getState().addSpokenCaptions(heard), spoke, missed: [...missed.values()] }
  show(done)
  if (missed.size === 0) setTimeout(() => { if (useAutoCaptions.getState() === done) show(IDLE) }, DONE_STAYS_MS)
}
