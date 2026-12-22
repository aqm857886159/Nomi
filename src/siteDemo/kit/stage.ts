// 演示的「舞台」：所有演示共用的那一份真实工作区 + 示例项目。
// 单一真源：界面是生产组件本身（GenerationWorkspace 包着 GenerationCanvas，列表 / 时间轴窄条都是它自己挂的）；
// 数据是应用引导用的同一份 demoProject 与 resources/onboarding-demo；模型目录用设计实验室的同一个只读桥。
// 不接主进程、不发网络、不调模型。新演示只写一份脚本（demos/*.ts），不再造舞台。
import i18n from '../../i18n'
import { attachDemoImages, landDemoStoryboard, registerDemoStoryboard } from '../../workbench/onboarding/demoCanvasLanding'
import { useWorkbenchStore } from '../../workbench/workbenchStore'
import { DEMO_ASSET_FILES } from '../../../electron/shared/onboardingDemoAssets'
import { useGenerationCanvasStore } from '../../workbench/generationCanvas/store/generationCanvasStore'
import { useGenerationViewStore } from '../../workbench/generation/list/generationViewStore'
import { installCatalogBridge } from '../../config/offlineCatalogBridge'

// import.meta.glob 的类型见 ./viteGlob.d.ts（Vite 只认这个字面写法，不能改成别的调用形状）。
const images = import.meta.glob('../../../resources/onboarding-demo/*.jpg', { eager: true, query: '?url', import: 'default' }) as Record<string, string>
const imageFor = (file: string): string | undefined => Object.entries(images).find(([key]) => key.endsWith(`/${file}`))?.[1]

export const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms))

let nodeIdByClient: Record<string, string> = {}
type CanvasState = ReturnType<typeof useGenerationCanvasStore.getState>
/** 示例项目刚落好时的内容原样（resetStage 换回它）：只存内容，不存一次性信号的计数（适应视图、播放头跳转之类）。 */
let seeded: { canvas: Pick<CanvasState, 'nodes' | 'edges' | 'groups' | 'workflowTemplates'>; timeline: ReturnType<typeof useWorkbenchStore.getState>['timeline'] } | null = null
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

/** 把示例项目放上画布：和新手引导同一个入口（demoCanvasLanding：登记分镜方案 → 绑定这份方案落画布 → 挂成图）。 */
export async function seedDemoProject(): Promise<void> {
  installCatalogBridge()
  await preloadImages()
  const design = registerDemoStoryboard()
  if (!design) throw new Error('site demo: storyboard plan was not registered (no active document)')
  nodeIdByClient = await landDemoStoryboard(design)
  const imageUrlByClientId: Record<string, string> = {}
  for (const clientId of Object.keys(nodeIdByClient)) {
    const url = imageFor(DEMO_ASSET_FILES[clientId] ?? '')
    if (url) imageUrlByClientId[clientId] = url
  }
  attachDemoImages(nodeIdByClient, imageUrlByClientId)
  // 成图尺寸写进节点（节点里的 <img> 加载完也写这两个键）：画布在屏幕外不渲染节点，不先写就按占位尺寸排版。
  useGenerationCanvasStore.setState((state) => ({
    selectedNodeIds: [],
    nodes: state.nodes.map((item) => {
      const size = item.result?.url ? imageSize.get(item.result.url) : undefined
      return size ? { ...item, meta: { ...item.meta, imageWidth: size.width, imageHeight: size.height } } : item
    }),
  }))
  const { nodes, edges, groups, workflowTemplates } = useGenerationCanvasStore.getState()
  seeded = { canvas: { nodes, edges, groups, workflowTemplates }, timeline: useWorkbenchStore.getState().timeline }
}

/**
 * 回到开场画面：回到画布视图、收起时间轴与小地图、清掉选中、用画布自己的「整理画布」按钮排一次、再适应视图
 * （访客也能点的同一套按钮）。每次开播都先过这一步——轨迹要从同一个画面起步，否则小地图按钮已经换成
 * 「隐藏」、或访客拖远了镜头、或停在列表里，第二遍就会找不到目标。
 */
export async function resetStage(): Promise<void> {
  // 先把示例项目的内容换回刚落好时的样子（zustand 的状态不可变，存下来的那份就是开场原样）：
  // 演示或访客建过的分组、送进时间轴的片段、加的节点、改过的提示词都撤掉，第二遍和第一遍一样。
  // 走画布自己「打开项目」那条路（restoreSnapshot）：撤销记录和剪贴板跟着清掉，重播后按撤销不会撤回访客的旧操作。
  // 不整份替换 store：里面的一次性信号是递增计数（适应视图的 nonce 等），退回旧值会让下一次请求被当成「已处理」。
  if (seeded) {
    useGenerationCanvasStore.getState().restoreSnapshot(seeded.canvas)
    useWorkbenchStore.getState().setTimeline(seeded.timeline)
  }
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
