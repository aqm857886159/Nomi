import type { TFunction } from 'i18next'
import { FIRST_FILM_MEDIA, FIRST_FILM_STILLS, firstFilmRuntimeUrl } from '../../../electron/shared/firstFilm'
import { getAppLocale } from '../../i18n'
import { parseNomiLocalAssetUrl } from '../../media/nomiLocalAssetUrl'
import { generationCanvasEdgeSchema, generationCanvasNodeSchema, nodeGroupSchema } from '../generationCanvas/model/generationCanvasSchema'
import foamThumb from '../ai/v4/assets/first-ad.webp'
import eggThumb from '../creation/assets/egg.jpg'
import timerThumb from '../creation/assets/timer.jpg'
import countThumb from '../generationCanvas/assets/count.jpg'
import personThumb from '../generationCanvas/assets/person.jpg'
import waitThumb from '../generationCanvas/assets/wait.jpg'
import type { AssetRef } from '../assets/assetTypes'
import {
  appendClipNodeSource, clipNodeSourceFromAsset, clipNodeTimeline, emptyClipNodeMeta, readClipNodeMeta,
} from '../generationCanvas/nodes/clipNodeModel'
import { isCanvasWorkflowTemplate, type CanvasWorkflowTemplate } from '../generationCanvas/plugins/canvasWorkflowTemplates'
import type { ProjectExecutionContext } from '../project/projectCanvasReadSurface'

export type WorkflowPreviewThumb = Readonly<{
  src: string
  playBadge?: boolean
}>

export type WorkflowPreviewStrip = Readonly<{
  inputs: readonly WorkflowPreviewThumb[]
  outputs: readonly WorkflowPreviewThumb[]
}>

export type StarterWorkflowSpec = Readonly<{
  id: string
  titleKey: string
  subtitleKey: string
  strip: WorkflowPreviewStrip
}>

const verticalFilmInputs = [
  { key: 'foam', src: foamThumb }, { key: 'timer', src: timerThumb }, { key: 'egg', src: eggThumb },
] as const

export const STARTER_WORKFLOW_FLOWS: readonly StarterWorkflowSpec[] = [
  {
    id: 'starter-product-three-scenes',
    titleKey: 'libraries.workflow.starters.productScenes.title',
    subtitleKey: 'libraries.workflow.starters.productScenes.subtitle',
    strip: {
      inputs: [{ src: firstFilmRuntimeUrl(FIRST_FILM_MEDIA.product.file) }],
      outputs: FIRST_FILM_STILLS.shots.map((file) => ({ src: firstFilmRuntimeUrl(file) })),
    },
  },
  {
    id: 'starter-person-every-shot',
    titleKey: 'libraries.workflow.starters.personShots.title',
    subtitleKey: 'libraries.workflow.starters.personShots.subtitle',
    strip: {
      inputs: [{ src: personThumb }],
      outputs: [{ src: waitThumb }, { src: countThumb }, { src: eggThumb }],
    },
  },
  {
    id: 'starter-three-pics-vertical-film',
    titleKey: 'libraries.workflow.starters.verticalFilm.title',
    subtitleKey: 'libraries.workflow.starters.verticalFilm.subtitle',
    strip: {
      inputs: verticalFilmInputs,
      outputs: [{ src: verticalFilmInputs[0].src, playBadge: true }],
    },
  },
]

const INLINE_SAMPLES = {
  product: () => import('../../../resources/first-film/product.jpg?inline'),
  timer: () => import('../creation/assets/timer.jpg?inline'),
  egg: () => import('../creation/assets/egg.jpg?inline'),
  foam: () => import('../ai/v4/assets/first-ad.webp?inline'),
  person: () => import('../generationCanvas/assets/person.jpg?inline'),
} as const

type InlineSampleKey = keyof typeof INLINE_SAMPLES

const IMAGE_EXT_RE = /\.(?:avif|gif|jpe?g|png|webp)(?:$|[?#])/i

function isImageUrl(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && (value.startsWith('data:image/') || IMAGE_EXT_RE.test(value))
}

/** 从连线判断方向。素材清单用于复制，不能把第二张输入当成结果。 */
export function deriveUserWorkflowPreviewStrip(template: CanvasWorkflowTemplate): WorkflowPreviewStrip {
  const nodes = template.nodes ?? []
  const edges = template.edges ?? []
  const incoming = new Set(edges.filter(Boolean).map((edge) => edge.target))
  const rootImages: WorkflowPreviewThumb[] = []
  const outputImages: WorkflowPreviewThumb[] = []

  const takeNodeUrl = (node: CanvasWorkflowTemplate['nodes'][number]['node'], output: boolean): WorkflowPreviewThumb | null => {
    const result = node.result
    if (result?.thumbnailUrl && typeof result.thumbnailUrl === 'string') {
      return { src: result.thumbnailUrl, playBadge: result.type === 'video' }
    }
    if (result?.type === 'image' && typeof result.url === 'string' && result.url) {
      return { src: result.url }
    }
    if (node.kind === 'clip') {
      // 剪辑卡不必先导出，按实际片段顺序取首帧封面。视频没有海报时不拿原片当图。
      const first = clipNodeTimeline(readClipNodeMeta(node.meta)).tracks[0].clips[0]
      const src = first?.thumbnailUrl || (first?.type === 'image' ? first.url : undefined)
      return isImageUrl(src) ? { src, playBadge: true } : null
    }
    if (output) return null
    const meta = (node.meta ?? {}) as Record<string, unknown>
    if (isImageUrl(meta.assetUrl)) return { src: meta.assetUrl }
    if (Array.isArray(meta.referenceImageUrls)) {
      const firstRef = meta.referenceImageUrls.find(isImageUrl)
      if (firstRef) return { src: firstRef }
    }
    return null
  }

  for (const item of nodes) {
    const output = incoming.has(item.sourceId)
    const column = output ? outputImages : rootImages
    if (column.length >= 3) continue
    const thumb = takeNodeUrl(item.node, output)
    if (!thumb || column.some(({ src }) => src === thumb.src)) continue
    if (!thumb.src.startsWith('data:image/') && !parseNomiLocalAssetUrl(thumb.src)) continue
    column.push(thumb)
  }

  // 老模板只有素材清单时仍展示缩略图，不凭排列顺序画箭头。
  if (!rootImages.length && !outputImages.length) {
    for (const asset of template.assets ?? []) {
      if (!IMAGE_EXT_RE.test(asset.name) && !isImageUrl(asset.sourceUrl)) continue
      if (!parseNomiLocalAssetUrl(asset.sourceUrl) || rootImages.some(({ src }) => src === asset.sourceUrl)) continue
      rootImages.push({ src: asset.sourceUrl })
      if (rootImages.length === 3) break
    }
  }
  return { inputs: rootImages, outputs: outputImages }
}

// 外部文件不享有本机旧快照的宽容读入。模板外壳、画布结构和素材归属各用原来的判据。
function isImportableGraph(template: CanvasWorkflowTemplate): boolean {
  const ids = new Set(template.nodes.map(item => item.sourceId))
  if (!ids.size || ids.size !== template.nodes.length) return false
  if (template.nodes.some(({ sourceId, node, relativePosition }) =>
    sourceId !== node.id || !generationCanvasNodeSchema.safeParse(node).success ||
    !Number.isFinite(relativePosition.x) || !Number.isFinite(relativePosition.y))) return false
  if (template.edges.some(edge => !generationCanvasEdgeSchema.safeParse(edge).success ||
    !ids.has(edge.source) || !ids.has(edge.target))) return false
  if (template.groups?.some(({ sourceId, group }) => sourceId !== group.id ||
    !nodeGroupSchema.safeParse(group).success || group.nodeIds.some(id => !ids.has(id)))) return false
  return (template.assets ?? []).every(asset => {
    const owner = parseNomiLocalAssetUrl(asset.sourceUrl)
    return owner !== null && owner.projectId === asset.sourceProjectId && owner.relativePath === asset.relativePath
  })
}

/** 外部模板以独立副本导入，文件内的 id 不能决定替换库里的哪一条。 */
export function parseImportedWorkflowJson(rawText: string):
  | { ok: true; template: CanvasWorkflowTemplate; name: string; description: string; tags: string[] }
  | { ok: false } {
  try {
    const parsed = JSON.parse(rawText) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false }
    const obj = parsed as Record<string, unknown>
    const candidate = obj.template !== undefined ? obj.template : obj
    if (!isCanvasWorkflowTemplate(candidate) || !isImportableGraph(candidate)) return { ok: false }
    const rawName = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : candidate.name.trim()
    if (!rawName) return { ok: false }
    const description = typeof obj.description === 'string' ? obj.description.trim() : (candidate.description ?? '').trim()
    const rawTags = Array.isArray(obj.tags) ? obj.tags : candidate.tags ?? []
    const tags = rawTags.filter((tag): tag is string => typeof tag === 'string' && tag.trim().length > 0).map((tag) => tag.trim())
    const id = `imported-flow-${crypto.randomUUID()}`
    return {
      ok: true,
      template: { ...candidate, id, name: rawName },
      name: rawName,
      description,
      tags,
    }
  } catch {
    return { ok: false }
  }
}

async function importBundledSample(
  key: InlineSampleKey,
  project: ProjectExecutionContext,
  t: TFunction,
) {
  const [{ dataUrlToFile }, { importClipNodeAsset }, data] = await Promise.all([
    import('../generationCanvas/adapters/persistNodeImage'),
    import('../generationCanvas/nodes/clipNodeUpload'),
    INLINE_SAMPLES[key](),
  ])
  project.assertCurrent()
  const ext = key === 'foam' ? 'webp' : 'jpg'
  const name = key === 'product'
    ? FIRST_FILM_MEDIA.product.name[getAppLocale()]
    : `${t(`generationCommon.canvas.examples.media.${key}`)}.${ext}`
  const file = dataUrlToFile(data.default, name)
  if (!file) throw new Error('Invalid bundled starter sample')
  const { asset, cancelled, error } = await importClipNodeAsset(file, project)
  if (cancelled) return null
  if (!asset) throw error ?? new Error('Starter sample did not enter the project')
  project.assertCurrent()
  return asset
}

/** 零花钱把三条现成流程之一放上当前画布（单步可撤销，不调用任何远程模型），切到生成画布便于立即可见。 */
export async function applyStarterFlowToCanvas(
  starterId: string,
  project: ProjectExecutionContext,
  position: { x: number; y: number },
  t: TFunction,
): Promise<boolean> {
  const [
    { addAssetLibraryNode, readDroppedMediaSize },
    { occupiedSize },
    { NODE_RENDER_SAFETY },
    { completeNodeConnection },
    { resolveRingMenuPlacement },
    { runAsSingleUndoStep },
    { useGenerationCanvasStore },
    { useWorkbenchStore },
  ] = await Promise.all([
    import('../generationCanvas/components/canvasStageDrop'),
    import('../generationCanvas/store/resolveInsertionPosition'),
    import('../../../electron/shared/canvas/canvasNodeLayout'),
    import('../generationCanvas/nodes/completeNodeConnection'),
    import('../generationCanvas/quickActions/connectionMenuModel'),
    import('../generationCanvas/quickActions/nodeInputActions'),
    import('../generationCanvas/store/generationCanvasStore'),
    import('../workbenchStore'),
  ])
  const canvas = () => useGenerationCanvasStore.getState()
  // 模板往画布上放卡只走这里：位置是模板自己排好的（起点在已有内容右边），照用。
  // 不这么放的话，画布在屏上时新卡会被挪进看得见的那一块，排好的一列就散了。
  const asArranged = {
    asset: (asset: AssetRef, at: { x: number; y: number }) => addAssetLibraryNode(asset, at, 'shots', true),
    cards: (inputs: Parameters<ReturnType<typeof canvas>['addNodes']>[0]) =>
      canvas().addNodes(inputs.map((input) => ({ ...input, categoryId: 'shots', exactPosition: true }))),
  }
  const focusGeneration = () => {
    const workbench = useWorkbenchStore.getState()
    if (workbench.workspaceMode !== 'generation') workbench.setWorkspaceMode('generation')
  }

  if (starterId === 'starter-product-three-scenes' || starterId === 'starter-person-every-shot') {
    const sampleKey: InlineSampleKey = starterId === 'starter-person-every-shot' ? 'person' : 'product'
    const sourceAsset = await importBundledSample(sampleKey, project, t)
    if (!sourceAsset) return false
    const prompts = starterId === 'starter-person-every-shot'
      ? [
        t('libraries.workflow.starters.personShots.prompt1'),
        t('libraries.workflow.starters.personShots.prompt2'),
        t('libraries.workflow.starters.personShots.prompt3'),
        t('libraries.workflow.starters.personShots.prompt4'),
      ]
      : [
        t('libraries.workflow.starters.productScenes.prompt1'),
        t('libraries.workflow.starters.productScenes.prompt2'),
        t('libraries.workflow.starters.productScenes.prompt3'),
      ]
    runAsSingleUndoStep(`starter-flow-${starterId}-${Date.now()}`, () => {
      const sourceId = asArranged.asset(sourceAsset, position)
      const source = canvas().nodes.find((node) => node.id === sourceId)
      if (!source) return
      const origin = resolveRingMenuPlacement(source, 'right', 'image')
      const pitch = occupiedSize({ kind: 'image' }).height + NODE_RENDER_SAFETY
      const targets = asArranged.cards(prompts.map((prompt, index) => ({
        kind: 'image' as const,
        prompt,
        select: false,
        position: { x: origin.x, y: origin.y + (index - (prompts.length - 1) / 2) * pitch },
      })))
      for (const target of targets) {
        canvas().startConnection(sourceId, 'right')
        completeNodeConnection(target.id)
      }
      canvas().selectNode(sourceId)
    })
    focusGeneration()
    return true
  }

  if (starterId === 'starter-three-pics-vertical-film') {
    const imported: AssetRef[] = []
    for (const { key } of verticalFilmInputs) {
      const asset = await importBundledSample(key, project, t)
      if (!asset) return false
      // 先量出图多大再落：卡片按图的比例长高，竖图按默认素材卡排会一张压一张。
      imported.push({ ...asset, dimensions: await readDroppedMediaSize('image', asset.renderUrl) })
    }
    project.assertCurrent()
    runAsSingleUndoStep(`starter-flow-${starterId}-${Date.now()}`, () => {
      const rows: number[] = []
      let nextY = position.y
      const sourceIds = imported.map((asset) => {
        rows.push(nextY)
        const id = asArranged.asset(asset, { x: position.x, y: nextY })
        nextY += occupiedSize(canvas().nodes.find((node) => node.id === id)!).height + NODE_RENDER_SAFETY
        return id
      })
      let clip = emptyClipNodeMeta()
      clip.aspectRatio = '9:16'
      for (const [index, asset] of imported.entries()) {
        const source = clipNodeSourceFromAsset(asset)
        if (source) clip = appendClipNodeSource(clip, {
          ...source,
          sourceNodeId: sourceIds[index],
          durationSeconds: 5,
          trimEnd: 5,
        })
      }
      const firstSource = canvas().nodes.find((node) => node.id === sourceIds[0])
      const clipOrigin = firstSource
        ? resolveRingMenuPlacement(firstSource, 'right', 'clip')
        : { x: position.x + 360, y: position.y }
      const [clipNode] = asArranged.cards([{
        kind: 'clip',
        title: t('libraries.workflow.starters.verticalFilm.clipTitle'),
        position: { x: clipOrigin.x, y: rows[1]! },
        meta: { clip },
        select: true,
      }])
      for (const sourceId of sourceIds) {
        canvas().startConnection(sourceId, 'right')
        completeNodeConnection(clipNode!.id)
      }
    })
    focusGeneration()
    return true
  }

  return false
}
