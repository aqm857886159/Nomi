// 电脑里的文件：先存进这个项目的「素材」，再备成能放上时间轴的片段。时间轴、预览、随包片子换照片都走这一份。
import i18n from '../../i18n'
import { getDesktopBridge } from '../../desktop/bridge'
import { filePathsFromDrop, importLocalPathsToLibrary } from '../assets/assetLibraryLocalImport'
import { mediaImportRejectionMessages } from '../assets/mediaImportMessage'
import { assetRefFromDesktopAsset } from '../assets/useAllProjectAssets'
import type { ProjectExecutionContext } from '../project/projectCanvasReadSurface'
import { useWorkbenchStore } from '../workbenchStore'
import { buildAssetTimelineClip } from './addAssetToTimeline'
import type { TimelineClip } from './timelineTypes'

/** 打不开的那几个点名，别的照样进来。片段和选的先后一致。 */
export async function importFilesAsClips(files: ArrayLike<File>, project: ProjectExecutionContext): Promise<{ clips: TimelineClip[]; problems: string[] }> {
  const paths = filePathsFromDrop(files, getDesktopBridge()?.clipboard?.getPathForFile)
  const { created, rejected, failedCount } = await importLocalPathsToLibrary(project.binding.projectId, paths)
  const unread = files.length - paths.length + failedCount
  const { fps } = useWorkbenchStore.getState().timeline
  const built = await Promise.all(created.map(async (item) => {
    const asset = assetRefFromDesktopAsset(item)
    const clip = asset && await buildAssetTimelineClip(asset, { fps, startFrame: 0 }).catch(() => null)
    // 量不出大小的图就是打不开：放上去是一段灰的。
    return { name: item.name, clip: clip?.type === 'image' && !clip.sourceAspectRatio ? null : clip }
  }))
  return {
    clips: built.flatMap(({ clip }) => clip ? [clip] : []),
    problems: [
      ...mediaImportRejectionMessages(rejected),
      ...built.flatMap(({ name, clip }) => clip ? [] : [i18n.t('timelineEditor.filesNotPlaced', { name })]),
      ...(unread > 0 ? [i18n.t('assetLibrary.localImportFailed', { count: unread })] : []),
    ],
  }
}
