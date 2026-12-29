import type { TFunction } from 'i18next'
import { parseNomiLocalAssetUrl } from '../../media/nomiLocalAssetUrl'
import { generationCanvasEdgeSchema, generationCanvasNodeSchema, nodeGroupSchema } from '../generationCanvas/model/generationCanvasSchema'
import foamThumb from '../ai/v4/assets/first-ad.webp'
import eggThumb from '../creation/assets/egg.jpg'
import timerThumb from '../creation/assets/timer.jpg'
import callThumb from '../generationCanvas/assets/call.jpg'
import countThumb from '../generationCanvas/assets/count.jpg'
import personThumb from '../generationCanvas/assets/person.jpg'
import readingThumb from '../generationCanvas/assets/timer-reading.jpg'
import waitThumb from '../generationCanvas/assets/wait.jpg'
import type { AssetRef } from '../assets/assetTypes'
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

export const STARTER_WORKFLOW_FLOWS: readonly StarterWorkflowSpec[] = [
  {
    id: 'starter-product-three-scenes',
    titleKey: 'libraries.workflow.starters.productScenes.title',
    subtitleKey: 'libraries.workflow.starters.productScenes.subtitle',
    strip: {
      inputs: [{ src: timerThumb }],
      outputs: [{ src: foamThumb }, { src: readingThumb }, { src: eggThumb }],
    },
  },
  {
    id: 'starter-person-every-shot',
    titleKey: 'libraries.workflow.starters.personShots.title',
    subtitleKey: 'libraries.workflow.starters.personShots.subtitle',
    strip: {
      inputs: [{ src: personThumb }],
      outputs: [{ src: waitThumb }, { src: countThumb }, { src: callThumb }],
    },
  },
  {
    id: 'starter-three-pics-vertical-film',
    titleKey: 'libraries.workflow.starters.verticalFilm.title',
    subtitleKey: 'libraries.workflow.starters.verticalFilm.subtitle',
    strip: {
      inputs: [{ src: foamThumb }, { src: timerThumb }, { src: eggThumb }],
      outputs: [{ src: readingThumb, playBadge: true }],
    },
  },
]

const INLINE_SAMPLES = {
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

/** 纯函数：从用户保存的画布流程模板抽出「输入 → 输出」小图条，看不出分层时顺次拆成首图 → 后三张。 */
export function deriveUserWorkflowPreviewStrip(template: CanvasWorkflowTemplate): WorkflowPreviewStrip {
  const nodes = template.nodes ?? []
  const edges = template.edges ?? []
  const incoming = new Set(edges.filter(Boolean).map((edge) => edge.target))
  const seen = new Set<string>()
  const rootImages: WorkflowPreviewThumb[] = []
  const outputImages: WorkflowPreviewThumb[] = []

  const takeNodeUrl = (node: CanvasWorkflowTemplate['nodes'][number]['node']): WorkflowPreviewThumb | null => {
    const result = node.result
    if (result?.thumbnailUrl && typeof result.thumbnailUrl === 'string') {
      return { src: result.thumbnailUrl, playBadge: result.type === 'video' }
    }
    if (result?.type === 'image' && typeof result.url === 'string' && result.url) {
      return { src: result.url }
    }
    const meta = (node.meta ?? {}) as Record<string, unknown>
    if (isImageUrl(meta.assetUrl)) return { src: meta.assetUrl }
    if (Array.isArray(meta.referenceImageUrls)) {
      const firstRef = meta.referenceImageUrls.find(isImageUrl)
      if (firstRef) return { src: firstRef }
    }
    return null
  }

  for (const item of nodes) {
    const thumb = takeNodeUrl(item.node)
    if (!thumb || seen.has(thumb.src)) continue
    if (!thumb.src.startsWith('data:image/') && !parseNomiLocalAssetUrl(thumb.src)) continue
    seen.add(thumb.src)
    if (!incoming.has(item.sourceId)) rootImages.push(thumb)
    else outputImages.push(thumb)
  }

  for (const asset of template.assets ?? []) {
    if (!IMAGE_EXT_RE.test(asset.name) && !isImageUrl(asset.sourceUrl)) continue
    if (!parseNomiLocalAssetUrl(asset.sourceUrl) || seen.has(asset.sourceUrl)) continue
    seen.add(asset.sourceUrl)
    if (rootImages.length === 0) rootImages.push({ src: asset.sourceUrl })
    else outputImages.push({ src: asset.sourceUrl })
  }

  if (rootImages.length > 0 && outputImages.length > 0) {
    return { inputs: rootImages.slice(0, 3), outputs: outputImages.slice(0, 3) }
  }
  const combined = [...rootImages, ...outputImages]
  if (combined.length >= 2) {
    return { inputs: [combined[0]], outputs: combined.slice(1, 4) }
  }
  if (combined.length === 1) {
    return { inputs: [combined[0]], outputs: [] }
  }
  return { inputs: [], outputs: [] }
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
  const file = dataUrlToFile(data.default, `${t(`generationCommon.canvas.examples.media.${key}`)}.${ext}`)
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
    { addAssetLibraryNode },
    { getGenerationNodeFootprintSize },
    { appendClipNodeSource, clipNodeSourceFromAsset, emptyClipNodeMeta },
    { completeNodeConnection },
    { resolveRingMenuPlacement },
    { runAsSingleUndoStep },
    { useGenerationCanvasStore },
    { useWorkbenchStore },
  ] = await Promise.all([
    import('../generationCanvas/components/canvasStageDrop'),
    import('../generationCanvas/model/generationNodeKinds'),
    import('../generationCanvas/nodes/clipNodeModel'),
    import('../generationCanvas/nodes/completeNodeConnection'),
    import('../generationCanvas/quickActions/connectionMenuModel'),
    import('../generationCanvas/quickActions/nodeInputActions'),
    import('../generationCanvas/store/generationCanvasStore'),
    import('../workbenchStore'),
  ])
  const canvas = () => useGenerationCanvasStore.getState()
  const focusGeneration = () => {
    const workbench = useWorkbenchStore.getState()
    if (workbench.workspaceMode !== 'generation') workbench.setWorkspaceMode('generation')
  }

  if (starterId === 'starter-product-three-scenes' || starterId === 'starter-person-every-shot') {
    const sampleKey: InlineSampleKey = starterId === 'starter-person-every-shot' ? 'person' : 'timer'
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
      const sourceId = addAssetLibraryNode(sourceAsset, position, 'shots')
      const source = canvas().nodes.find((node) => node.id === sourceId)
      if (!source) return
      const origin = resolveRingMenuPlacement(source, 'right', 'image')
      const pitch = getGenerationNodeFootprintSize('image').height
      const targets = canvas().addNodes(prompts.map((prompt, index) => ({
        kind: 'image' as const,
        categoryId: 'shots',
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
    for (const key of ['foam', 'timer', 'egg'] as const) {
      const asset = await importBundledSample(key, project, t)
      if (!asset) return false
      imported.push(asset)
    }
    runAsSingleUndoStep(`starter-flow-${starterId}-${Date.now()}`, () => {
      const assetHeight = getGenerationNodeFootprintSize('asset').height
      const sourceIds = imported.map((asset, index) => addAssetLibraryNode(
        asset,
        { x: position.x, y: position.y + index * assetHeight },
        'shots',
      ))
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
      const clipNode = canvas().addNode({
        kind: 'clip',
        categoryId: 'shots',
        title: t('libraries.workflow.starters.verticalFilm.clipTitle'),
        position: { x: clipOrigin.x, y: position.y + assetHeight },
        meta: { clip },
        select: true,
      })
      for (const sourceId of sourceIds) {
        canvas().startConnection(sourceId, 'right')
        completeNodeConnection(clipNode.id)
      }
    })
    focusGeneration()
    return true
  }

  return false
}
