import type { TFunction } from 'i18next'
import { sameProjectAgentBinding } from '../../../../electron/shared/projectBinding'
import { getDesktopBridge } from '../../../desktop/bridge'
import type { AssetRef } from '../../assets/assetTypes'
import type { ProjectExecutionContext } from '../../project/projectCanvasReadSurface'
import { DIRECTOR_PROJECT_META_KEY } from '../nodes/director/model/directorNodeMeta'
import { dataUrlToFile } from '../adapters/persistNodeImage'
import { appendClipNodeSource, clipNodeSourceFromAsset, emptyClipNodeMeta } from '../nodes/clipNodeModel'
import { importClipNodeAsset } from '../nodes/clipNodeUpload'
import type { CANVAS_EXAMPLE_MEDIA, CanvasExample } from './canvasExamplesModel'

// 发行版从 file: 启动。点选后才加载这一项的字节，不能把打包地址或临时 URL 写成项目素材。
const samples = {
  timer: () => import('../../creation/assets/timer.jpg?inline'),
  egg: () => import('../../creation/assets/egg.jpg?inline'),
  foam: () => import('../../ai/v4/assets/first-ad.webp?inline'),
  person: () => import('../assets/person.jpg?inline'),
  film: () => import('../assets/sample-cuts.mp4?inline'),
} satisfies Record<typeof CANVAS_EXAMPLE_MEDIA[number], () => Promise<{ default: string }>>

export type PreparedCanvasExample =
  | { id: 'move' | 'same'; source: AssetRef; prompts: string[] }
  | { id: 'fix' | 'cuts'; source: AssetRef }
  | { id: 'stage3d' | 'join'; meta: Record<string, unknown> }
  | { id: 'sample'; source: AssetRef; film: AssetRef }

/** Successfully imported sample references live only for this guide and the issuing project lifetime. */
export type CanvasExampleImportProgress = {
  owner: ProjectExecutionContext | null
  assets: Map<keyof typeof samples, AssetRef>
}

/** 全部素材进当前项目后才改画布。每次异步返回都检查项目、空态和本次挂载是否仍有效。 */
export async function prepareCanvasExample(
  id: CanvasExample,
  project: ProjectExecutionContext,
  active: () => boolean,
  t: TFunction,
  progress?: CanvasExampleImportProgress,
): Promise<PreparedCanvasExample | null> {
  project.assertCurrent()
  if (progress && (!progress.owner || progress.owner.signal.aborted
    || !sameProjectAgentBinding(progress.owner.binding, project.binding))) {
    progress.assets.clear()
    progress.owner = project
  }
  const imported = progress?.assets ?? new Map<keyof typeof samples, AssetRef>()
  const load = async (key: keyof typeof samples) => {
    if (!active()) return null
    project.assertCurrent()
    const saved = imported.get(key)
    if (saved) {
      // The asset drawer can delete a successful sibling while the empty guide is still mounted.
      const invalid = await getDesktopBridge()?.assets?.missingFiles?.({
        urls: [saved.renderUrl],
        verifyUploadContent: { projectId: project.binding.projectId },
      })
      project.assertCurrent()
      if (!active()) return null
      if (!invalid) throw new Error('Could not verify the existing sample')
      if (!invalid.includes(saved.renderUrl)) return saved
      imported.delete(key)
    }
    const data = await samples[key]()
    project.assertCurrent()
    if (!active()) return null
    const ext = key === 'film' ? 'mp4' : key === 'foam' ? 'webp' : 'jpg'
    const file = dataUrlToFile(data.default, `${t(`generationCommon.canvas.examples.media.${key}`)}.${ext}`)
    if (!file) throw new Error('Invalid bundled canvas sample')
    const { asset, cancelled, error } = await importClipNodeAsset(file, project)
    if (cancelled || !active()) return null
    if (!asset) throw error ?? new Error('Sample did not enter the project')
    project.assertCurrent()
    imported.set(key, asset)
    return asset
  }
  if (id === 'stage3d') {
    const { buildCameraMoveProject } = await import('../nodes/director/agent/cameraMoveBuilder')
    if (!active()) return null
    const scene = buildCameraMoveProject(
      { move: 'push_in', shot: 'wide', subjectPose: 'walk', sceneTemplate: 'street' },
      t('generationCommon.canvas.examples.stage3d.title'),
    )
    return { id, meta: { [DIRECTOR_PROJECT_META_KEY]: scene } }
  }
  if (id === 'join') {
    let clip = emptyClipNodeMeta()
    for (const key of ['timer', 'egg', 'foam', 'person'] as const) {
      const asset = await load(key)
      if (!asset) return null
      const source = clipNodeSourceFromAsset(asset)
      if (!source) throw new Error('Invalid sample clip source')
      clip = appendClipNodeSource(clip, source)
    }
    return { id, meta: { clip } }
  }
  const source = await load(id === 'cuts' ? 'film' : id === 'same' || id === 'fix' ? 'person' : 'foam')
  if (!source) return null
  switch (id) {
    case 'move': return { id, source, prompts: [t('generationCommon.canvas.examples.move.prompt')] }
    case 'same': return { id, source, prompts: [
      t('generationCommon.canvas.examples.same.first'), t('generationCommon.canvas.examples.same.second'),
      t('generationCommon.canvas.examples.same.third'),
    ] }
    case 'sample': {
      const film = await load('film')
      return film ? { id, source, film } : null
    }
    default: return { id, source }
  }
}
