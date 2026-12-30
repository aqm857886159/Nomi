import type { TimelineShortcutRow } from '../timeline/timelineShortcuts'

type TimelineToolbarExtra = 'versions' | 'regenerate' | 'add-music' | 'arrange'
type PreviewControlAction =
  | 'aspect-switch' | 'aspect-add' | 'add-caption' | 'add-title'
  | 'music-volume' | 'monitor-volume' | 'export-mp4' | 'export-jianying' | 'layout-presets'
type InspectorAction =
  | 'clip-bars' | 'clip-scale' | 'clip-volume' | 'clip-fade' | 'clip-transition' | 'clip-takes'
  | 'caption-words' | 'caption-font' | 'caption-size' | 'caption-preset' | 'caption-color' | 'caption-position' | 'caption-all'
  | 'auto-captions'

export type EditingAction = TimelineShortcutRow | TimelineToolbarExtra | PreviewControlAction | InspectorAction
type ExampleId = 'cut' | 'captions' | 'aspects'

// 剪辑页每一样功能都有归属。新增剪辑动作时，必须明确它归哪张引导卡，或说明为什么不单列。
const playback = { omit: '常规播放与逐帧定位，时间轴有素材后直接在预览栏使用' }
const timelineEdit = { omit: '常规时间轴选择、复制与缩放操作，放入片段后直接可用' }
const manage = { omit: '面向已有片段、版本历史或重生成，需要先有自己的素材' }
const deliver = { omit: '导出成片与布局切换留在顶栏，随时可用' }

const guide = {
  // 播放与定位
  play: playback, step: playback, stepTen: playback, cut: playback, ends: playback,
  fullscreen: playback, 'monitor-volume': playback,
  // 剪辑、裁剪、转场与音频
  splitAtPlayhead: 'cut', split: 'cut', selectMode: timelineEdit, splitMode: 'cut',
  trimLeft: 'cut', trimRight: 'cut', 'clip-transition': 'cut',
  'clip-volume': 'cut', 'clip-fade': 'cut', 'add-music': 'cut', 'music-volume': 'cut',
  arrange: { omit: '画布已有出片镜头时直接在时间轴半透明排开，点「按顺序排上」即成片' },
  // 选择、剪贴板、历史与缩放
  selectAll: timelineEdit, selectSide: timelineEdit, copy: timelineEdit, cutClips: timelineEdit,
  paste: timelineEdit, duplicate: timelineEdit, delete: timelineEdit, deleteKeepGap: timelineEdit,
  nudge: timelineEdit, rowUp: timelineEdit, rowDown: timelineEdit, snap: timelineEdit, zoom: timelineEdit, fit: timelineEdit,
  undo: manage, redo: manage, versions: manage, regenerate: manage, 'clip-takes': manage,
  assistant: { omit: '右侧助手随时开合，不占用空页功能卡' },
  help: { omit: '快捷键入口固定在顶栏右上问号菜单与键盘 ? 中' },
  // 字幕与文字
  'add-caption': 'captions', 'add-title': 'captions', 'auto-captions': 'captions',
  'caption-words': 'captions', 'caption-font': 'captions', 'caption-size': 'captions',
  'caption-preset': 'captions', 'caption-color': 'captions', 'caption-position': 'captions',
  'caption-all': 'captions',
  // 多画幅与取景黑边
  'aspect-switch': 'aspects', 'aspect-add': 'aspects', 'clip-bars': 'aspects', 'clip-scale': 'aspects',
  // 导出与布局
  export: deliver, 'export-mp4': deliver, 'export-jianying': deliver, 'layout-presets': deliver,
} as const satisfies Record<EditingAction, ExampleId | { omit: string }>

export const EDITING_EXAMPLE_MEDIA = ['timer', 'egg', 'foam', 'film'] as const
export const EDITING_EXAMPLES = [guide.split, guide['add-caption'], guide['aspect-add']] as const
export type EditingExample = typeof EDITING_EXAMPLES[number] | 'sample'

export function showEditingExamples(params: {
  hasTimelineContent: boolean
  canvasShotCount: number
  lookingBack: boolean
}): boolean {
  return !params.hasTimelineContent && params.canvasShotCount === 0 && !params.lookingBack
}
