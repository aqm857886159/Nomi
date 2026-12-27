// 「选三张照片」：选的、拖进来的都走这里。照片先存进这个项目，再一步换上去；打不开的那几张点名，别的照样换。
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
