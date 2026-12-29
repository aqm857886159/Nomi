// 开着的是随包那条片子时，记三件事：存成过视频没有、从头看完的是哪一版、片子叫什么跟着结尾那句走。
import React from 'react'
import { FIRST_FILM_SEED_KEY } from '../../../electron/shared/firstFilm'
import { getDesktopBridge } from '../../desktop/bridge'
import { logRendererWarn } from '../../desktop/rendererLog'
import type { LocalProjectSummary } from '../library/localProjectStore'
import { machineHold } from '../../ui/app-shell/shell/agentFormStore'
import { timelineEnd } from '../timeline/timelineMath'
import { useWorkbenchStore } from '../workbenchStore'
import { markWatched, useFirstFilmProgress } from './firstFilmProgress'
import { endingLine, filmNameFrom } from './firstFilmWords'

/** `rename`：给开着的这个项目改名。 */
export function useFirstFilmSession(project: Pick<LocalProjectSummary, 'id' | 'name' | 'seedKey'> | null, rename: (name: string) => void): void {
  const projectId = project?.seedKey === FIRST_FILM_SEED_KEY ? project.id : null
  const nameRef = React.useRef('')
  const renameRef = React.useRef(rename)
  React.useLayoutEffect(() => {
    nameRef.current = project?.name ?? ''
    renameRef.current = rename
  })

  React.useEffect(() => {
    if (!projectId) return undefined
    useFirstFilmProgress.setState({ projectId })
    const exports = getDesktopBridge()?.exports
    const saved = () => {
      if (useFirstFilmProgress.getState().projectId === projectId) useFirstFilmProgress.setState({ exported: true })
    }
    const stopExports = exports?.onEvent(({ snapshot }) => {
      if (snapshot.projectId !== projectId || snapshot.status !== 'succeeded') return
      saved()
      // 右边那张卡让出来，给他看「手上没有的画面」那一句；窗口窄、卡没开着就摆出来。
      useWorkbenchStore.getState().setTimelineSelection([])
      machineHold('preview', 'open')
    })
    void exports?.list().then((jobs) => {
      if (jobs.some((job) => job.projectId === projectId && job.status === 'succeeded')) saved()
    }).catch((error: unknown) => logRendererWarn('first-film-exports-unread', { projectId }, error))
    const stopWatching = useWorkbenchStore.subscribe((state) => state.timelinePlaying, (playing) => {
      const { timeline, timelinePlayheadFrame } = useWorkbenchStore.getState()
      if (!playing && timelinePlayheadFrame >= timelineEnd(timeline) - 1) markWatched(timeline)
    })
    const stopNaming = useWorkbenchStore.subscribe((state) => endingLine(state.timeline)?.text ?? '', (text, before) => {
      const next = filmNameFrom(text)
      // 名字还是跟着上一句来的才换；他自己起的不动，结尾那句删了也不动。
      if (!next || nameRef.current !== filmNameFrom(before)) return
      nameRef.current = next
      renameRef.current(next)
    })
    return () => {
      stopExports?.()
      stopWatching()
      stopNaming()
      useFirstFilmProgress.setState({ projectId: null, exported: false, swapped: null, importing: false, trouble: null })
    }
  }, [projectId])
}
