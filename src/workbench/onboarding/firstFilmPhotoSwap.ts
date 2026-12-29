// 「选三张照片」：选的、拖进来的都走这里。照片先存进这个项目，再一步换上去；打不开的那几张点名，别的照样换。
import React from 'react'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { logRendererError } from '../../desktop/rendererLog'
import { isProjectExecutionContextCurrent, withProjectAction } from '../project/projectCanvasReadSurface'
import { importFilesAsClips } from '../timeline/filesToTimeline'
import { useWorkbenchStore } from '../workbenchStore'
import i18n from '../../i18n'
import { planPhotoSwap, shippedShots } from './firstFilmPhotos'
import { markSwapped, useFirstFilmProgress } from './firstFilmProgress'

/** 浏览器报不出种类的（HEIC 常常这样）也算照片：打不打得开，存进来时才知道。 */
const maybePhoto = (type: string) => !/^(video|audio)\//.test(type)
const waitingShots = () => {
  const { timeline } = useWorkbenchStore.getState()
  return useFirstFilmProgress.getState().projectId ? shippedShots(timeline, useGenerationCanvasStore.getState().nodes) : []
}

/** 开着的是随包片子、还有护手霜的画面、拿来的又有照片：这时照片是来换画面的。 */
export const photosWanted = (types: readonly string[]): boolean => types.some(maybePhoto) && waitingShots().length > 0

export function swapPhotos(files: readonly File[], tell: (message: string) => void): void {
  const photos = files.filter((file) => maybePhoto(file.type))
  tell('')
  if (!photos.length) {
    if (files.length) useFirstFilmProgress.setState({ trouble: 'videos-only' })
    return
  }
  useFirstFilmProgress.setState({ importing: true, trouble: null })
  void withProjectAction(async (project) => {
    const here = () => isProjectExecutionContextCurrent(project)
    try {
      const { clips, problems } = await importFilesAsClips(photos, project)
      if (!here()) return
      const pictures = clips.filter((clip) => clip.type === 'image')
      const store = useWorkbenchStore.getState()
      const { operations, firstBlank, captionsGone } = planPhotoSwap(store.timeline, waitingShots(), pictures)
      if (!pictures.length) useFirstFilmProgress.setState({ trouble: 'unreadable' })
      else if (store.commitTimelineBatch(operations, firstBlank)) markSwapped(useWorkbenchStore.getState().timeline, captionsGone)
      if (problems.length) tell(problems.join(i18n.t('assetLibrary.listSeparator')))
    } catch (error) {
      logRendererError('first-film-photos-failed', error)
      if (here()) useFirstFilmProgress.setState({ trouble: 'unreadable' })
    } finally {
      if (here()) useFirstFilmProgress.setState({ importing: false })
    }
  })
}

/** 随包片子等着换画面时，把照片直接拖到预览画面上就能换；别的时候不拦，交给编辑页的文件拖放。 */
export function useFirstFilmPhotoDrop(tell: (message: string) => void): {
  over: boolean
  handlers: Required<Pick<React.DOMAttributes<HTMLElement>, 'onDragOver' | 'onDragLeave' | 'onDrop'>>
} {
  const [over, setOver] = React.useState(false)
  return {
    over,
    handlers: {
      onDragOver: (event) => {
        if (!event.dataTransfer.types.includes('Files')) return
        const types = Array.from(event.dataTransfer.items ?? [], (item) => item.type)
        if (!photosWanted(types)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
        setOver(true)
      },
      onDragLeave: (event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false)
      },
      onDrop: (event) => {
        setOver(false)
        const files = Array.from(event.dataTransfer.files ?? [])
        if (!files.length || event.defaultPrevented || !photosWanted(files.map((file) => file.type))) return
        event.preventDefault()
        swapPhotos(files, tell)
      },
    },
  }
}
