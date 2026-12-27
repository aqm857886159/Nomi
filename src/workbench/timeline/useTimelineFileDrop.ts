// 从桌面、微信直接拖文件进来：预览画面和时间轴都收，放下去走同一条路。
import React from 'react'
import i18n from '../../i18n'
import { photosWanted, swapPhotos } from '../onboarding/firstFilmPhotoSwap'
import { isProjectExecutionContextCurrent, withProjectAction } from '../project/projectCanvasReadSurface'
import { placeSourceClips } from './addAssetToTimeline'
import { importFilesAsClips } from './filesToTimeline'
import type { TimelineClip } from './timelineTypes'

type StartFrameAt = (event: { clientX: number }, first: TimelineClip) => number

async function dropFiles(files: readonly File[], startFrameOf: (first: TimelineClip) => number, tell: (message: string) => void): Promise<void> {
  // 随包片子等着换画面时，拖照片进来就是换画面，不是在后面再接几段。
  if (photosWanted(files.map((file) => file.type))) return swapPhotos(files, tell)
  tell('')
  await withProjectAction(async (project) => {
    try {
      const { clips, problems } = await importFilesAsClips(files, project)
      if (!isProjectExecutionContextCurrent(project)) return
      if (clips.length) placeSourceClips(clips, startFrameOf(clips[0]), clips.map(() => 'import'))
      if (problems.length) tell(problems.join(i18n.t('assetLibrary.listSeparator')))
    } catch (error) {
      if (isProjectExecutionContextCurrent(project)) tell(error instanceof Error ? error.message : i18n.t('assetLibrary.localImportFailed', { count: files.length }))
    }
  })
}

/** `over`：正拎着文件停在这上面。`tell`：没放成的点名说一句，重新来过先清空。 */
export function useTimelineFileDrop(startFrameAt: StartFrameAt, tell: (message: string) => void): {
  over: boolean
  handlers: Required<Pick<React.DOMAttributes<HTMLElement>, 'onDragOver' | 'onDragLeave' | 'onDrop'>>
} {
  const [over, setOver] = React.useState(false)
  return {
    over,
    handlers: {
      onDragOver: (event) => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
        setOver(true)
      },
      onDragLeave: (event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false)
      },
      onDrop: (event) => {
        setOver(false)
        const files = Array.from(event.dataTransfer.files)
        if (!files.length || event.defaultPrevented) return
        event.preventDefault()
        const { clientX } = event
        void dropFiles(files, (first) => startFrameAt({ clientX }, first), tell)
      },
    },
  }
}
