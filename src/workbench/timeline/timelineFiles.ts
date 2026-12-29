import React from 'react'
import useSWR, { mutate } from 'swr'
import { create } from 'zustand'
import { getDesktopBridge } from '../../desktop/bridge'
import { forgetFailedFilmstrips } from '../../media/useFilmstrip'
import { selectCanvasNodeById } from '../generationCanvas/store/canvasNodeGenerationIndex'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { declareStoreLifetime } from '../project/storeLifetime'
import { useWorkbenchStore } from '../workbenchStore'
import { shownTimeline } from './timelineCommit'
import { playableClipWithNode, useSavedLinks, type SavedLinks } from './timelinePlaybackUrl'
import type { TimelineClip } from './timelineTypes'

const KEY = 'timeline-files'

/** 这一段放的那份文件在哪：听 `playableClip` 的，和预览、导出是同一份。 */
export const clipFile = (clip: TimelineClip | null | undefined, node: GenerationCanvasNode | undefined, saved: SavedLinks): string => (clip && playableClipWithNode(clip, node, saved).url) ?? ''

/** 时间轴用到的素材里，文件已经不在了的那几个地址。 */
const useMissing = create<{ urls: ReadonlySet<string> }>(() => ({ urls: new Set() }))
declareStoreLifetime({ store: 'useMissing', fields: { urls: 'project' }, releaseProject: () => useMissing.setState({ urls: new Set() }) })

export const useMissingFiles = (): ReadonlySet<string> => useMissing((state) => state.urls)

/** 点开文件选择器时取这段的缺件状态。切回窗口、入库以后文件可能已经找回。 */
export function isTimelineFileMissing(clip: TimelineClip): boolean {
  const node = selectCanvasNodeById(useGenerationCanvasStore.getState(), clip.sourceNodeId)
  return useMissing.getState().urls.has(clipFile(clip, node, useSavedLinks.getState().local))
}

/**
 * 整条时间轴一次问完：哪几个素材的文件确实不在了（和导出前是同一个判断）。
 * 只在三种时候问：打开项目、用到的素材变了、切回 Nomi 窗口。拖动、缩放、播放都不改用到的素材，不会问。
 */
export function useWatchTimelineFiles(): void {
  const tracks = useWorkbenchStore((state) => shownTimeline(state).tracks)
  const saved = useSavedLinks((state) => state.local)
  // 拼成一个字符串：画布上拖节点、进度跳一格，用到的还是这几个地址，面板就不跟着重画。
  const used = useGenerationCanvasStore((state) => {
    const urls = tracks.flatMap((track) => track.clips).map((clip) => clipFile(clip, selectCanvasNodeById(state, clip.sourceNodeId), saved))
    return [...new Set(urls)].filter((url) => url.startsWith('nomi-local://')).sort().join('\n')
  })
  const { data } = useSWR(
    used ? ([KEY, used] as const) : null,
    async ([, urls]) => (await getDesktopBridge()?.assets?.missingFiles?.({ urls: urls.split('\n') })) ?? [],
    // 文件在本机，断网时切回来照样要问；刚放回去就切回来，也别等上几秒。
    { focusThrottleInterval: 1_000, dedupingInterval: 1_000, isOnline: () => true, keepPreviousData: true },
  )
  React.useEffect(() => {
    if (!data) return
    const back = [...useMissing.getState().urls].filter((url) => !data.includes(url))
    if (back.length > 0) {
      // 放回来了：文件不在时记下的「读不出来」作废，波形和画面重新读一遍。
      forgetFailedFilmstrips(back)
      void mutate((key) => Array.isArray(key) && key[0] !== KEY && back.some((url) => key.includes(url)), undefined)
    }
    useMissing.setState({ urls: new Set(data) })
  }, [data])
}
