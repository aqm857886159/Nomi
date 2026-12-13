import type { ComponentType } from 'react'
import type { BillingModelKind } from '../../../api/desktopClient'
import type { CanvasPluginHost } from '../plugins/canvasPluginTypes'

export type GenerationNodeRenderProps<TNode = unknown> = {
  node: TNode
  selected: boolean
  isMultiSelectActive?: boolean
  readOnly?: boolean
  focusFlash?: boolean
  /** 新落点（add/paste/Agent）一次性弹入动画；开项目已有节点不传（不齐闪）。 */
  appear?: boolean
  /** Present only for host-registered plugin nodes; core nodes ignore it. */
  host?: CanvasPluginHost
}

export type GenerationNodeComponent = ComponentType<GenerationNodeRenderProps<unknown>>
// 生成种类词表的 owner 在中立层（主进程的 Agent 工具面也要判它）；这里只是再导出，对账测试保证插件表与它一致。
import { NODE_KIND_CONNECTS } from '../../../../electron/shared/canvas/edgeAdmission'
import type { GenerationNodeExecutionKind } from '../../../../electron/shared/canvas/nodeExecutionKinds'
import type { ReferenceAssetKind } from '../../../../electron/shared/modelArchetypes/anchorPolicy'

export type { GenerationNodeExecutionKind }
export type GenerationNodeIconKey =
  | 'text'
  | 'character'
  | 'scene'
  | 'image'
  | 'keyframe'
  | 'video'
  | 'shot'
  | 'output'
  | 'panorama'
  | 'director'
  | 'model3d'
  | 'whiteboard'
  | 'audio'
  | 'clip'

export type GenerationNodePluginDefinition<TKind extends string = string> = {
  kind: TKind
  label: string
  menuLabel: string
  component: () => Promise<{ default: GenerationNodeComponent }>
  icon: GenerationNodeIconKey
  defaultTitle?: string
  defaultSize: { width: number; height: number }
  catalogKind: BillingModelKind
  executionKind?: GenerationNodeExecutionKind
  quickAdd?: boolean
  agentCreatable?: boolean
  providesImageReference?: boolean
  promptPlaceholder?: string
  /**
   * 连线的两端——这一类节点**收不收输入**、**有没有能被下游引用的产出**的唯一 owner（2026-10-08 用户拍板：
   * 拉环只出现在用得上的一侧）。读它的：拉环（generationCanvasReactFlowVisualContract）、左「+」判据
   * （connectionCreateVerdictsForTarget）、连线总闸（validateReferenceEdge）、空节点「试试」配方。类型必填：
   * 新加一种节点不写清这两件事就编译不过，免得又在某个入口里就地推断一遍。
   * - `input: 'models'`：收什么由这一类的模型档案的参考槽决定（生成类节点；吃提示词的还收文本上下文）；
   * - `input: [...]`：节点自己读上游边，只收这几种素材（剪辑、导演台）；
   * - `input: false`：不收任何输入（上传素材……）。已存在的旧边照常加载显示，只是不再能新建。
   * - `output`：有没有能给下游用的产出（图 / 视频 / 声音素材，或文本给下游当提示词上下文）。
   */
  connects: { input: 'models' | readonly ReferenceAssetKind[] | false; output: boolean }
  /**
   * 这一种卡自己管远看：缩到细节线（40%）以下也不换成通用轻量卡
   * （2026-10-31 设计卡 docs/plan/2026-10-31-canvas-detail-admission.md ★2；读它的只有节点外壳的细节准入）。
   * 只有自己读画布缩放的卡才声明，目前两种：分镜表按缩放换画法（拍板稿图 4 的远 / 中 / 近三档，`shotTableDensityForZoom`）；
   * 剪辑卡的时间轴就是给缩小的画布用的（窄片段保点击下限，没选中也能在 35% 下接素材、拖片段，`clip-drop-zoom` 走查）。
   * 不声明的卡远看一律画通用轻量卡（标题 + 预览图），点中才换整卡。
   */
  ownsZoomTiers?: true
}

function defineGenerationNodePlugins<
  const TPlugins extends readonly [GenerationNodePluginDefinition, ...GenerationNodePluginDefinition[]],
>(plugins: TPlugins): TPlugins {
  return plugins
}

const loadBaseGenerationNode = () =>
  import('./BaseGenerationNode') as Promise<{
    default: GenerationNodeComponent
  }>

export const GENERATION_NODE_PLUGINS = defineGenerationNodePlugins([
  {
    kind: 'shot_table',
    label: 'Shot Table',
    menuLabel: 'Shot Table',
    component: () => import('./shotTable/ShotTableNode') as Promise<{ default: GenerationNodeComponent }>,
    icon: 'shot',
    defaultTitle: 'Shot Table',
    defaultSize: { width: 960, height: 420 },
    catalogKind: 'text',
    quickAdd: false,
    agentCreatable: false,
    connects: NODE_KIND_CONNECTS['shot_table'],
    ownsZoomTiers: true,
  },
  {
    kind: 'text',
    label: 'Text',
    menuLabel: 'Text',
    component: loadBaseGenerationNode,
    icon: 'text',
    defaultTitle: 'Text',
    defaultSize: { width: 280, height: 200 },
    catalogKind: 'text',
    executionKind: 'text',
    quickAdd: true,
    agentCreatable: true,
    promptPlaceholder: 'Enter text...',
    connects: NODE_KIND_CONNECTS['text'],
  },
  {
    kind: 'character',
    label: 'Character',
    menuLabel: 'Character',
    component: loadBaseGenerationNode,
    icon: 'character',
    defaultTitle: 'Character',
    defaultSize: { width: 300, height: 190 },
    catalogKind: 'image',
    executionKind: 'image',
    quickAdd: true,
    agentCreatable: true,
    providesImageReference: true,
    promptPlaceholder: 'Describe the character...',
    connects: NODE_KIND_CONNECTS['character'],
  },
  {
    kind: 'scene',
    label: 'Scene',
    menuLabel: 'Scene',
    component: loadBaseGenerationNode,
    icon: 'scene',
    defaultTitle: 'Scene',
    defaultSize: { width: 300, height: 190 },
    catalogKind: 'image',
    executionKind: 'image',
    quickAdd: true,
    agentCreatable: true,
    providesImageReference: true,
    promptPlaceholder: 'Describe the scene...',
    connects: NODE_KIND_CONNECTS['scene'],
  },
  {
    kind: 'image',
    label: 'Image',
    menuLabel: 'Image',
    component: loadBaseGenerationNode,
    icon: 'image',
    defaultTitle: 'Image',
    defaultSize: { width: 340, height: 340 },
    catalogKind: 'image',
    executionKind: 'image',
    quickAdd: true,
    agentCreatable: true,
    providesImageReference: true,
    promptPlaceholder: 'Describe this frame...',
    connects: NODE_KIND_CONNECTS['image'],
  },
  {
    kind: 'keyframe',
    label: 'Keyframe',
    menuLabel: 'Keyframe',
    component: loadBaseGenerationNode,
    icon: 'keyframe',
    defaultTitle: 'Keyframe',
    defaultSize: { width: 320, height: 220 },
    catalogKind: 'image',
    executionKind: 'image',
    quickAdd: true,
    providesImageReference: true,
    promptPlaceholder: 'Describe the keyframe...',
    connects: NODE_KIND_CONNECTS['keyframe'],
  },
  {
    kind: 'video',
    label: 'Video',
    menuLabel: 'Video',
    component: loadBaseGenerationNode,
    icon: 'video',
    defaultTitle: 'Video',
    defaultSize: { width: 420, height: 236 },
    catalogKind: 'video',
    executionKind: 'video',
    quickAdd: true,
    agentCreatable: true,
    promptPlaceholder: 'Describe the video...',
    connects: NODE_KIND_CONNECTS['video'],
  },
  {
    // 声音：配音生成（TTS，文→音）/ 转写（Whisper，音→文）/ 上传音频。渲染走 audio-strip（按 kind 强制，
    // 见 BaseGenerationNode renderKind 分发），生成类挂 composer（模式切换在 NodeGenerationComposer）。
    kind: 'audio',
    label: 'Audio',
    menuLabel: 'Audio',
    component: loadBaseGenerationNode,
    icon: 'audio',
    defaultTitle: 'Audio',
    defaultSize: { width: 420, height: 80 },
    catalogKind: 'audio',
    executionKind: 'audio',
    quickAdd: true,
    agentCreatable: true,
    promptPlaceholder: 'Enter dialogue or narration...',
    connects: NODE_KIND_CONNECTS['audio'],
  },
  {
    kind: 'clip',
    label: 'Clip',
    menuLabel: 'Clip',
    component: () => import('./ClipNode'),
    icon: 'clip',
    defaultTitle: '剪辑',
    defaultSize: { width: 760, height: 132 },
    catalogKind: 'video',
    quickAdd: true,
    agentCreatable: false,
    promptPlaceholder: 'Add media to edit...',
    // 剪辑卡不走模型档案，自己读上游边（ClipNode：上游产物是图 / 视频才进时间轴）；导出的成片落成新的视频卡，它本身不给下游引用。
    connects: NODE_KIND_CONNECTS['clip'],
    ownsZoomTiers: true,
  },
  {
    kind: 'shot',
    label: 'Shot',
    menuLabel: 'Shot',
    component: loadBaseGenerationNode,
    icon: 'shot',
    defaultTitle: 'Shot',
    defaultSize: { width: 340, height: 230 },
    catalogKind: 'text',
    quickAdd: true,
    promptPlaceholder: 'Describe the shot...',
    connects: NODE_KIND_CONNECTS['shot'],
  },
  {
    kind: 'output',
    label: 'Output',
    menuLabel: 'Output',
    component: loadBaseGenerationNode,
    icon: 'output',
    defaultTitle: 'Output',
    defaultSize: { width: 280, height: 170 },
    catalogKind: 'text',
    quickAdd: true,
    promptPlaceholder: 'Add output notes...',
    connects: NODE_KIND_CONNECTS['output'],
  },
  {
    kind: 'panorama',
    label: 'Panorama',
    menuLabel: 'Panorama',
    component: loadBaseGenerationNode,
    icon: 'panorama',
    defaultTitle: 'Panorama',
    defaultSize: { width: 480, height: 270 },
    catalogKind: 'image',
    quickAdd: true,
    providesImageReference: true,
    promptPlaceholder: 'Add a panorama reference...',
    connects: NODE_KIND_CONNECTS['panorama'],
  },
  {
    // 导演台（docs/plan/2026-09-02-director-console-v2.md）：Nomi 唯一的 3D 节点；老 scene3d 节点在快照加载时迁成它（director/migration）。
    // AI 来导（站位 / 运镜参考）走 director/agent 的建节点入口，不经 agentCreatable 泛用建节点。
    kind: 'director',
    label: 'Director',
    menuLabel: 'Director',
    component: () => import('./director/DirectorNode'),
    icon: 'director',
    defaultTitle: 'Director',
    defaultSize: { width: 480, height: 320 },
    catalogKind: 'text',
    quickAdd: true,
    agentCreatable: false,
    providesImageReference: true,
    promptPlaceholder: 'Block, move the camera and render in the 3D director...',
    // 导演台自己读上游边：图片 / 全景 / 素材（splat、模型文件也挂在素材卡上），都按图参考算。
    connects: NODE_KIND_CONNECTS['director'],
  },
  {
    kind: 'whiteboard',
    label: 'Whiteboard',
    menuLabel: 'Whiteboard',
    // 画板复用共享外壳 BaseGenerationNode(renderKind=whiteboard-card)，和其他节点同一套外壳；
    // body 在 whiteboard/WhiteboardCardBody（懒加载）。删了旧 WhiteboardCardNode 平行外壳。
    component: loadBaseGenerationNode,
    icon: 'whiteboard',
    defaultTitle: 'Whiteboard',
    defaultSize: { width: 320, height: 240 },
    catalogKind: 'image',
    quickAdd: true,
    providesImageReference: true,
    promptPlaceholder: 'Draw a reference...',
    connects: NODE_KIND_CONNECTS['whiteboard'],
  },
  {
    // 3D 模型：文生 / 图生 3D 生成节点（RunningHub 混元/HiTem/Meshy，输出 .glb）。是**生成节点**
    // （拿 composer），区别于 scene3d 编辑器节点。body 走 model3d-card（懒加载 Model3DViewer，
    // 复用 scene3d 的 R3F useGLTF 栈）。composer 挂载放行（不在 BaseGenerationNode 的 scene3d 排除名单）。
    kind: 'model3d',
    label: '3D Model',
    menuLabel: '3D Model',
    component: loadBaseGenerationNode,
    icon: 'model3d',
    defaultTitle: '3D Model',
    defaultSize: { width: 320, height: 300 },
    catalogKind: 'model3d',
    executionKind: 'model3d',
    quickAdd: true,
    agentCreatable: true,
    promptPlaceholder: 'Describe the 3D model...',
    connects: NODE_KIND_CONNECTS['model3d'],
  },
  {
    // 素材：导入图 / 文件树拖入 / 本地切图裁剪旋转衍生物。它就是一张图，不是生成节点：
    // 无 executionKind（不会生成）、无 composer（壳按 isAssetKind 关闭）、不可手动新建（quickAdd:false）、
    // 不进 agent 工具（agentCreatable 缺省 false）。仍可作参考被连线（providesImageReference）。
    kind: 'asset',
    label: 'Asset',
    menuLabel: 'Asset',
    component: loadBaseGenerationNode,
    icon: 'image',
    defaultTitle: 'Asset',
    defaultSize: { width: 340, height: 280 },
    catalogKind: 'image',
    quickAdd: false,
    providesImageReference: true,
    connects: NODE_KIND_CONNECTS['asset'],
  },
  {
    // AI 手艺产物：Agent 不调模型、用代码/标记语言直接做出的表达物（SVG / 动态 HTML / Markdown /
    // 表格 / 3D 摆位…）的画布家。区别于生成节点（media 照旧走 image/video/audio/model3d）。
    // - 无 executionKind → 不生成、无 composer（壳按 asset 同款逻辑关闭生成 UI）。
    // - agentCreatable:true → 只能 Agent 经 create_nodes 创建（用户不手动加空节点，quickAdd:false）。
    // - 产物元数据不塞 result（GenerationResultType 是 zod 5 值闭集），挂在 node.meta.artifact：
    //   { fileType: 'svg'|'html'|'markdown'|'table'|'glb'|'text', url: nomi-local://… }，
    //   url 带真实扩展名（下载/主进程按扩展名补全，无需动 useResultDownload 闭集）。
    // - 渲染：BaseGenerationNode 的 kind 专属分支（scene3d/panorama 同级）→ ArtifactBody 按 fileType 分发子视图。
    // - 不作参考槽源（providesImageReference 缺省 false）：要当参考图 → 浮条"固化为参考图"
    //   栅格化 PNG 走 assetImportAdapter 另存为 asset 节点（参考语义归 asset，不双源）。
    //   数据模型收敛见 docs/plan/2026-09-06-agent-artifact-node.md §4.1。
    kind: 'agent-artifact',
    label: 'Agent Artifact',
    menuLabel: 'Artifact',
    component: loadBaseGenerationNode,
    icon: 'image',
    defaultTitle: 'Agent Artifact',
    defaultSize: { width: 360, height: 260 },
    catalogKind: 'text',
    quickAdd: false,
    agentCreatable: true,
    connects: NODE_KIND_CONNECTS['agent-artifact'],
  },
])

export type GenerationNodePlugin = (typeof GENERATION_NODE_PLUGINS)[number]
export type GenerationNodeKind = GenerationNodePlugin['kind']

export const GENERATION_NODE_KINDS = GENERATION_NODE_PLUGINS.map((plugin) => plugin.kind) as [
  GenerationNodeKind,
  ...GenerationNodeKind[],
]

export const GENERATION_NODE_PLUGIN_BY_KIND: Record<GenerationNodeKind, GenerationNodePlugin> = Object.fromEntries(
  GENERATION_NODE_PLUGINS.map((plugin) => [plugin.kind, plugin]),
) as Record<GenerationNodeKind, GenerationNodePlugin>
