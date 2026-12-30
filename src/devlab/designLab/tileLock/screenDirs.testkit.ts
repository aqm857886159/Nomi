import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { LAB_SCREENS } from '../labScreens'
import type { LabScreen } from '../labScreen'

const DESIGN_LAB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/**
 * 每个样张屏在 `src/devlab/designLab/` 下的目录名映射（与 `tests/ux/design-lab/labStates.mjs` 对应），
 * 用来把一格一份的 `.snap` 文本快照和样张源码放一起。
 */
export const SCREEN_DIRS: Record<string, string> = {
  'retired-models': 'retiredModels',
  'creation-ai-rewrite': 'creationAiRewrite',
  'no-accent-outline': 'noAccentOutline',
  'empty-node-ratios': 'emptyNodeRatios',
  'node-pointer': 'nodePointer',
  'pointed-things': 'pointedThings',
  'spend-card': 'spendCard',
  'find-reference': 'findReference',
  'creation-columns': 'creationColumns',
  'shot-table': 'shotTable',
  'canvas-group-header': 'canvasGroupHeader',
  'generation-list': 'generationList',
  'process-feedback': 'processFeedback',
  'settings-sound': 'settingsSound',
  'catalog-liveness': 'catalogLiveness',
  'agent-panel-v4': 'v4',
  editing: 'editing',
  storyboard: 'storyboard',
  'storyboard-reuse': 'storyboardReuse',
  'storyboard-frames': 'storyboardFrames',
  'storyboard-batch': 'storyboardBatch',
  'host-config': 'hostConfig',
  'canvas-add-menu': 'canvasAddMenu',
  'canvas-frame': 'canvasFrame',
  'canvas-handles': 'canvasHandles',
  'canvas-grouping': 'canvasGrouping',
  'node-composer-bar': 'nodeComposerBar',
  'version-cards': 'versionCards',
  'node-quick-actions': 'nodeQuickActions',
  settings: 'settings',
  'primitives-actions': 'primitivesActions',
  'primitives-forms': 'primitivesForms',
  'primitives-menu': 'primitivesMenu',
  'primitives-surfaces': 'primitivesSurfaces',
  'depth-action': 'videoDepth',
  'vendor-order': 'vendorOrder',
  'director-3dbox': 'director3dbox',
  'director-refine': 'directorRefine',
  'director-crowd': 'directorCrowd',
  'video-node-next': 'videoNodeNext',
  'update-reminder': 'updateReminder',
}

/**
 * 整屏在 jsdom 里画不出来的屏（写明原因）：
 * 3D 导演台三屏（共 61 格）依赖 Three.js / WebGL 上下文 + GLB 人偶异步加载与 labReadyHold，jsdom 无 WebGL。
 */
export const UNRENDERABLE_SCREENS: Record<string, string> = {
  'pointed-things': '整页挂载 WorkbenchShell + 完整 React Flow <GenerationCanvas />，依赖真实浏览器非零容器几何尺寸（jsdom 视口为 0×0）',
  'director-3dbox': '依赖 Three.js / @react-three/fiber WebGL 上下文与 GLB 3D 场景异步加载（jsdom 无 WebGL）',
  'director-refine': '依赖 Three.js / @react-three/fiber WebGL 上下文与 GLB 3D 场景异步加载（jsdom 无 WebGL）',
  'director-crowd': '依赖 Three.js / @react-three/fiber WebGL 上下文与 GLB 3D 场景异步加载（jsdom 无 WebGL）',
}

/**
 * 单格在 jsdom 里画不出来的格（写明原因）：
 * 空画布两格挂载完整 `<GenerationCanvas />`（React Flow 真实画布依赖非零浏览器布局几何）。
 */
export const UNRENDERABLE_TILES: Record<string, string> = {
  'canvas-handles/ch-09-empty-canvas-zh': '挂载完整 React Flow <GenerationCanvas />，依赖真实浏览器非零容器几何尺寸（jsdom 视口为 0×0）',
  'canvas-handles/ch-09-empty-canvas-en': '挂载完整 React Flow <GenerationCanvas />，依赖真实浏览器非零容器几何尺寸（jsdom 视口为 0×0）',
  'primitives-surfaces/ps-33-action-dialog': '弹窗内嵌 Three.js / @react-three/fiber 3D 动作预览画布，依赖 WebGL 上下文（jsdom 无 WebGL）',
}

export function unrenderableReason(screenId: string, stateId: string): string | null {
  return UNRENDERABLE_SCREENS[screenId] ?? UNRENDERABLE_TILES[`${screenId}/${stateId}`] ?? null
}

/**
 * 8 个并行测试分组，确保全量样张格并行跑完远低于 60 秒预算。
 */
export const TILE_LOCK_GROUPS: Record<string, readonly string[]> = {
  '01-agent-v4': ['agent-panel-v4'],
  '02-node-composer': ['node-composer-bar'],
  '03-storyboard-reuse': ['storyboard-reuse', 'storyboard-frames'],
  '04-storyboard-core': ['storyboard', 'storyboard-batch'],
  '05-canvas': [
    'canvas-handles',
    'canvas-group-header',
    'canvas-frame',
    'canvas-add-menu',
    'canvas-grouping',
    'node-quick-actions',
    'version-cards',
    'depth-action',
    'video-node-next',
  ],
  '06-spend-and-creation': [
    'spend-card',
    'creation-ai-rewrite',
    'creation-columns',
    'no-accent-outline',
    'empty-node-ratios',
    'node-pointer',
    'pointed-things',
    'find-reference',
    'shot-table',
  ],
  '07-editing-and-system': [
    'editing',
    'retired-models',
    'generation-list',
    'process-feedback',
    'settings',
    'settings-sound',
    'catalog-liveness',
    'vendor-order',
    'host-config',
    'update-reminder',
  ],
  '08-primitives': [
    'primitives-actions',
    'primitives-forms',
    'primitives-menu',
    'primitives-surfaces',
  ],
}

export function screensForGroup(groupKey: keyof typeof TILE_LOCK_GROUPS): LabScreen[] {
  const ids = TILE_LOCK_GROUPS[groupKey]
  return ids.map((id) => {
    const found = LAB_SCREENS.find((screen) => screen.id === id)
    if (!found) throw new Error(`未知样张屏：${id}`)
    return found
  })
}

export function tileSnapshotPath(screenId: string, stateId: string): string {
  const dir = SCREEN_DIRS[screenId]
  if (!dir) throw new Error(`屏 ${screenId} 未登记在 SCREEN_DIRS`)
  return path.join(DESIGN_LAB_ROOT, dir, '__snapshots__', `${stateId}.snap`)
}
