// 演示的「舞台」：所有演示共用的那一份真实工作区 + 示例项目。
// 单一真源：界面是生产组件本身（GenerationWorkspace 包着 GenerationCanvas，列表 / 时间轴窄条都是它自己挂的）；
// 数据是应用引导用的同一份 demoProject 与 resources/onboarding-demo；模型目录用设计实验室的同一个只读桥。
// 不接主进程、不发网络、不调模型。新演示只写一份脚本（demos/*.ts），不再造舞台。
import React, { type JSX } from 'react'
import i18n from '../../i18n'
import GenerationWorkspace from '../../workbench/generation/GenerationWorkspace'
import GenerationCanvas from '../../workbench/generationCanvas/components/GenerationCanvas'
import { applyCanvasToolCall } from '../../workbench/generationCanvas/agent/applyCanvasToolCall'
import { storyboardPlanToCreateNodesArgs } from '../../workbench/generationCanvas/agent/storyboardPlan'
import { buildDemoStoryboardPlan } from '../../workbench/onboarding/demoProject'
import { DEMO_ASSET_FILES } from '../../../electron/shared/onboardingDemoAssets'
import { useGenerationCanvasStore } from '../../workbench/generationCanvas/store/generationCanvasStore'
import { useGenerationViewStore } from '../../workbench/generation/list/generationViewStore'
import { useWorkbenchStore } from '../../workbench/workbenchStore'
import { installCatalogBridge } from '../../devlab/designLab/nodeComposerBar/nodeComposerBarLabKit'

// import.meta.glob 的类型见 ./importMetaGlob.d.ts（Vite 只认这个字面写法，不能改成别的调用形状）。
const images = import.meta.glob('../../../resources/onboarding-demo/*.jpg', { eager: true, query: '?url', import: 'default' }) as Record<string, string>
const imageFor = (file: string): string | undefined => Object.entries(images).find(([key]) => key.endsWith(`/${file}`))?.[1]

export const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms))

let nodeIdByClient: Record<string, string> = {}
/** 示例项目里的节点：按计划里的 clientId（shot-1…shot-8、kid、robot、rooftop）换成画布上的真实 id。 */
export const nodeIdOf = (clientId: string): string | undefined => nodeIdByClient[clientId]

/** 控件按它在界面上的名字找——名字来自同一份 i18n 词典，界面改名，轨迹跟着改。 */
export const byLabel = (key: string): (() => Element | null) => () => document.querySelector(`[aria-label="${i18n.t(key)}"]`)
export const canvasNode = (clientId: string): (() => Element | null) => () => document.querySelector(`.react-flow [data-node-id="${nodeIdByClient[clientId]}"]`)

/** 核对：画布当前选中的正是这一镜。 */
export const selectedIs = (clientId: string) => (): string | null => {
  const ids = useGenerationCanvasStore.getState().selectedNodeIds
  return ids.length === 1 && ids[0] === nodeIdByClient[clientId] ? null : `selected ${JSON.stringify(ids)}, wanted ${clientId}`
}

/** 成图先全部下载好再挂画布：节点高度按成图比例长，图没到就排版会叠在一起。 */
const imageSize = new Map<string, { width: number; height: number }>()
async function preloadImages(): Promise<void> {
  await Promise.all(Object.values(images).map((url) => new Promise<void>((resolve) => {
    const img = new Image()
    img.onload = () => { imageSize.set(url, { width: img.naturalWidth, height: img.naturalHeight }); resolve() }
    img.onerror = () => resolve()
    img.src = url
  })))
}

/**
 * 把示例项目放上画布：和用户自己的分镜同一条路——先登记分镜方案，再 create_canvas_nodes 落画布（节点绑到这份分镜），
 * 再把方案标成已落画布，成图挂到各节点上。
 */
export async function seedDemoProject(): Promise<void> {
  installCatalogBridge()
  await preloadImages()
  const plan = buildDemoStoryboardPlan()
  const design = useWorkbenchStore.getState().setStoryboardPlan(plan)
  if (!design) throw new Error('site demo: storyboard plan was not registered (no active document)')
  // 镜头节点绑到这份分镜（storyboardDesignId），和用户自己的分镜落画布一样——列表才会按「分镜 · 标题」分组、
  // 认出三张定妆在被引用。应用的新手引导目前没传这个 id（同一份示例项目在应用列表里会显示成「未分组」），另开线修。
  const result = (await applyCanvasToolCall('create_canvas_nodes', storyboardPlanToCreateNodesArgs(plan, { storyboardDesignId: design.id }))) as { clientIdToNodeId?: Record<string, string> }
  useWorkbenchStore.getState().commitStoryboardPlan(undefined, design.id)
  nodeIdByClient = result?.clientIdToNodeId ?? {}
  const canvas = useGenerationCanvasStore.getState()
  for (const [clientId, nodeId] of Object.entries(nodeIdByClient)) {
    const url = imageFor(DEMO_ASSET_FILES[clientId] ?? '')
    if (url) canvas.addNodeResult(nodeId, { id: `demo-${clientId}`, type: 'image', url, createdAt: Date.now() })
  }
  // 成图尺寸写进节点（节点里的 <img> 加载完也写这两个键）：画布在屏幕外不渲染节点，不先写就按占位尺寸排版。
  useGenerationCanvasStore.setState((state) => ({
    selectedNodeIds: [],
    nodes: state.nodes.map((item) => {
      const size = item.result?.url ? imageSize.get(item.result.url) : undefined
      return size ? { ...item, meta: { ...item.meta, imageWidth: size.width, imageHeight: size.height } } : item
    }),
  }))
}

/**
 * 回到开场画面：回到画布视图、收起时间轴与小地图、清掉选中、用画布自己的「整理画布」按钮排一次、再适应视图
 * （访客也能点的同一套按钮）。每次开播都先过这一步——轨迹要从同一个画面起步，否则小地图按钮已经换成
 * 「隐藏」、或访客拖远了镜头、或停在列表里，第二遍就会找不到目标。
 */
export async function resetStage(): Promise<void> {
  useGenerationViewStore.setState({ view: 'canvas', inspectorKey: null })
  useWorkbenchStore.getState().setTimelinePanelCollapsed(true)
  await wait(100)
  ;(byLabel('generationCommon.navigation.hideMinimap')() as HTMLElement | null)?.click()
  useGenerationCanvasStore.setState({ selectedNodeIds: [] })
  await wait(150)
  ;(byLabel('generationCommon.navigation.tidy')() as HTMLElement | null)?.click()
  await wait(250)
  const first = Object.values(nodeIdByClient)[0]
  useWorkbenchStore.getState().requestCanvasFit(useGenerationCanvasStore.getState().nodes.find((item) => item.id === first)?.categoryId)
  await wait(400)
}

/** 画布控件和成图都出现了，舞台才算搭好。 */
export function stageReady(): boolean {
  return Boolean(byLabel('generationCommon.navigation.tidy')() && document.querySelector('[data-node-id] img'))
}

/** 舞台本体：应用生成页的工作区（画布 / 列表 / 时间轴窄条都是它自己的），不拼装、不复刻。 */
export function DemoStage(): JSX.Element {
  React.useLayoutEffect(() => {
    useWorkbenchStore.getState().setTimelinePanelCollapsed(true)
  }, [])
  return <GenerationWorkspace canvas={<GenerationCanvas />} active />
}
