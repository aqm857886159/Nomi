import {
  GENERATION_NODE_KINDS,
  GENERATION_NODE_PLUGINS,
  type GenerationNodeExecutionKind,
  type GenerationNodeKind,
  type GenerationNodePluginDefinition,
} from '../nodes/registry'
import type { GenerationCanvasNode } from './generationCanvasTypes'
import i18n, { SUPPORTED_LOCALES } from '../../../i18n'

export { GENERATION_NODE_KINDS }
export type { GenerationNodeExecutionKind, GenerationNodeKind }

export type GenerationNodeDefinition = Omit<GenerationNodePluginDefinition<GenerationNodeKind>, 'component' | 'icon'>

const GENERATION_NODE_DEFINITIONS: Record<GenerationNodeKind, GenerationNodeDefinition> = Object.fromEntries(
  GENERATION_NODE_PLUGINS.map((plugin) => {
    const { component: _component, icon: _icon, ...definition } = plugin
    return [plugin.kind, definition]
  }),
) as Record<GenerationNodeKind, GenerationNodeDefinition>

const NODE_KIND_SET = new Set<GenerationNodeKind>(GENERATION_NODE_KINDS)

export const DEFAULT_NODE_SIZE: Record<GenerationNodeKind, { width: number; height: number }> = Object.fromEntries(
  GENERATION_NODE_KINDS.map((kind) => [kind, GENERATION_NODE_DEFINITIONS[kind].defaultSize]),
) as Record<GenerationNodeKind, { width: number; height: number }>

export function isGenerationNodeKind(value: unknown): value is GenerationNodeKind {
  return typeof value === 'string' && NODE_KIND_SET.has(value as GenerationNodeKind)
}

export function getGenerationNodeDefinition(kind: GenerationNodeKind): GenerationNodeDefinition {
  return GENERATION_NODE_DEFINITIONS[kind]
}

/** 这一种卡远看是否自己画（registry 的 ownsZoomTiers；唯一读者是 canvasNodeLevelOfDetail 的细节准入）。 */
export function generationNodeKindOwnsZoomTiers(kind: GenerationNodeKind): boolean {
  return getGenerationNodeDefinition(kind)?.ownsZoomTiers === true
}

export function getGenerationNodeDefaultSize(kind: GenerationNodeKind): { width: number; height: number } {
  return getGenerationNodeDefinition(kind).defaultSize
}

export function getGenerationNodeLabel(kind: GenerationNodeKind): string {
  return i18n.t(`runtime.nodeRegistry.${kind}.menu` as 'runtime.nodeRegistry.text.menu')
}

/** 新建节点的默认标题（建节点工厂注入的就是它）；不给 `lng` = 当前界面语言。 */
export function getGenerationNodeDefaultTitle(kind: GenerationNodeKind, lng?: string): string {
  return i18n.t(`runtime.nodeRegistry.${kind}.title` as 'runtime.nodeRegistry.text.title', lng ? { lng } : undefined)
}

/**
 * **系统给节点起的全部默认标题**（单一来源）：每种节点类型的默认标题（建节点工厂用的同一个 `getGenerationNodeDefaultTitle`
 * 那份 i18n 键）× 每种界面语言，加上导入 / 粘贴 / 拖入入口给的默认标题（`generationCommon.defaultTitles.*`）。
 *
 * 用途：判断一个标题是不是**用户自己起的名字**。节点上没有「改过名」的标记，标题等于其中任何一个就当没改过名。
 * 新增节点类型 / 新语言自动覆盖，不手抄列表（2026-10-06 独立验收 V-1042：画布自动引用把默认标题「图片」当名字，
 * 「让这张图片动起来」被插了 @、一张无关的图进了付费请求）。
 */
let cachedDefaultTitles: ReadonlySet<string> | undefined

export function generationNodeDefaultTitles(): ReadonlySet<string> {
  if (cachedDefaultTitles) return cachedDefaultTitles
  const titles = new Set<string>()
  for (const lng of SUPPORTED_LOCALES) {
    for (const kind of GENERATION_NODE_KINDS) {
      titles.add(getGenerationNodeDefaultTitle(kind, lng).trim())
    }
    // 读资源表本身（不经 t()）：这是一组文案的整棵子树，不是某一条要显示的文案。
    const entryDefaults = i18n.getResource(lng, 'translation', 'generationCommon.defaultTitles') as unknown
    if (entryDefaults && typeof entryDefaults === 'object') {
      for (const value of Object.values(entryDefaults as Record<string, unknown>)) if (typeof value === 'string') titles.add(value.trim())
    }
  }
  titles.delete('')
  cachedDefaultTitles = titles
  return titles
}

export function getGenerationNodePromptPlaceholder(kind: GenerationNodeKind): string {
  const key = `runtime.nodeRegistry.${kind}.placeholder` as 'runtime.nodeRegistry.text.placeholder'
  return i18n.exists(key) ? i18n.t(key) : i18n.t('runtime.nodeRegistry.fallbackPlaceholder')
}

/**
 * 这一类卡两侧的拉环存不存在（2026-10-08 拍板：只出现在用得上的一侧）。左 = 收输入、右 = 给下游用；
 * 事实只在种类定义的 `connects` 上，这里只是投影成两侧，不另存一份。
 */
export function getGenerationNodeConnectionSides(kind: GenerationNodeKind): { left: boolean; right: boolean } {
  const { input, output } = getGenerationNodeDefinition(kind).connects
  return { left: input === 'models' || (Array.isArray(input) && input.length > 0), right: output }
}

export function getGenerationNodeCatalogKind(kind: GenerationNodeKind): GenerationNodeDefinition['catalogKind'] {
  return getGenerationNodeDefinition(kind).catalogKind
}

export function getGenerationNodeExecutionKind(kind: GenerationNodeKind): GenerationNodeExecutionKind | undefined {
  return getGenerationNodeDefinition(kind).executionKind
}

export function isImageLikeGenerationNodeKind(kind: GenerationNodeKind): boolean {
  return (
    getGenerationNodeExecutionKind(kind) === 'image' ||
    getGenerationNodeDefinition(kind).providesImageReference === true
  )
}

export function isVideoLikeGenerationNodeKind(kind: GenerationNodeKind): boolean {
  return getGenerationNodeExecutionKind(kind) === 'video'
}

export function isAudioLikeGenerationNodeKind(kind: GenerationNodeKind): boolean {
  return getGenerationNodeExecutionKind(kind) === 'audio'
}

// 3D 模型节点同为可生成节点（executionKind:'model3d'，走通用 catalog 任务路径 generate3D）——
// 要渲染模型选择器 + 自动选默认，否则接了 3D 模型（meshy/混元…）也没处在节点上选它、生成路径断在选型。
export function isModel3dLikeGenerationNodeKind(kind: GenerationNodeKind): boolean {
  return getGenerationNodeExecutionKind(kind) === 'model3d'
}

// kind→分类映射的实现已下沉到 generationCanvasTypes（纯模型层，迁移与创建共用，
// 不拖 nodes/registry 的 UI 依赖链）。此处保留导出面，既有调用方 import 路径不变。
export { getDefaultCategoryForNodeKind } from './generationCanvasTypes'
