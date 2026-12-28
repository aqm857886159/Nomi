import type { VideoToolId } from '../nodes/videoToolbarModel'
import type { QuickActionId } from '../quickActions/quickActionCatalog'
import type { CANVAS_ADD_SECTIONS } from './canvasToolbarModel'

type AddId = typeof CANVAS_ADD_SECTIONS[number]['intents'][number]['id']
type ExampleId = 'move' | 'same' | 'fix' | 'stage3d' | 'cuts' | 'join'

// 增加功能时要明确它归哪一张，或说明为什么不单列。工具和示例共用上面的动作类型。
const bottom = { omit: '直接从下方工具条添加，名称已说明用途' }
const view = { omit: '播放和检查素材的常规操作，在视频上直接用' }
const manage = { omit: '管理已有的镜头、版本和文件，需要先有自己的素材' }
const guide = {
  image: 'same', video: 'move', audio: bottom, text: bottom, clip: 'join',
  'import-file': { omit: '「导入文件」和下方导入都能打开文件选择器' },
  director: 'stage3d', model3d: bottom, panorama: bottom, whiteboard: bottom,
  'multi-angle-grid': 'fix', 'next-moment': 'fix', 'prev-moment': 'fix', 'three-view': 'fix',
  'story-four-panel': 'fix', 'layer-split': 'fix', upscale: 'fix', outpaint: 'fix',
  'capture-frame': 'cuts', 'capture-first': 'cuts', 'capture-last': 'cuts', 'capture-current': 'cuts',
  'break-down': 'cuts', 'shot-cuts': 'cuts',
  'shot-table': { omit: '模型拆解要先选模型和确认报价，试样只做本机的镜头检测' },
  trim: 'join',
  depth: { omit: '深度图用于进阶处理，留在原视频工具栏' },
  duplicate: manage, 'toggle-frozen': manage, download: manage, provenance: manage,
  fullscreen: view, playback: view, seek: view, volume: view,
} as const satisfies Record<AddId | QuickActionId | VideoToolId, ExampleId | { omit: string }>

export const CANVAS_EXAMPLE_MEDIA = ['timer', 'egg', 'foam', 'person', 'film'] as const

export const CANVAS_EXAMPLES = [
  guide.video, guide.image, guide.outpaint, guide.director, guide['shot-cuts'], guide.clip,
] as const
export type CanvasExample = typeof CANVAS_EXAMPLES[number] | 'sample'

export function showCanvasExamples(categoryId: string, totalNodes: number, readOnly: boolean): boolean {
  return categoryId === 'shots' && totalNodes === 0 && !readOnly
}
