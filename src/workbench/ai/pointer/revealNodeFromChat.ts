// 点聊天里的指向元素 = 去画布上那个节点（2026-10-23 D2，NodePointer 板 A3 / A4）。
//
// 不另写对焦：切到生成页、切到画布视图、等节点到了再派 FOCUS_GENERATION_NODE_EVENT，全是现役那一条
// （`viewNodeInCanvas`，列表视图的「去画布」也走它）；对焦本身是 #1277 的唯一算式（缩放封顶 100%，节点 + 生成框都在可见区），
// 闪一下也是那条路自己管的。这里只多做聊天这一侧的两件事：
//   ① 记下「已定位」；
//   ② 窄窗口里对话浮在画布上、把目标盖住时，**先**让对话临时让开（机器让位，只改此刻显示、不改人存的）、记下回到哪一项，**再**派对焦——
//      对焦按派事件之后那一帧的可见区算，浮窗已经收掉，目标不会被摆到旧浮窗让出的那一小角。
// 「回到对话」是人点的 = 打开这一页的 Nomi（和点顶栏 Nomi 入口同一个动作 openAgent），不靠让位此刻还在不在；那一枚在不在只从让位算（NodePointerReturnDock）。
import { useWorkbenchStore } from '../../workbenchStore'
import { viewNodeInCanvas } from '../../generation/list/generationListSource'
import { useGenerationViewStore } from '../../generation/list/generationViewStore'
import { AGENT_FLOAT_SELECTOR } from '../../generation/workspaceBottomDocks'
import { resolveFreeViewRect } from '../../generationCanvas/reactFlow/focusViewportRecovery'
import { machineHold, openAgent, shownForm } from '../../../ui/app-shell/shell/agentFormStore'
import { useNodePointerStore, type NodePointerReturn } from './nodePointerStore'

type Rect = Readonly<{ left: number; top: number; width: number; height: number }>

/** 画布舞台（画布宿主的 DOM 约定，CSS 与浮条定位都认这一个类名）。 */
const CANVAS_STAGE_SELECTOR = '.generation-canvas-v2__stage'

/** 画布上至少要剩这么大一块空地，才算「对话没挡住目标」（一张默认节点 + 它下面的生成框的最小样子）。 */
const POINTER_REVEAL_MIN_FREE = { width: 280, height: 220 } as const

/**
 * 浮着的对话窗是不是把画布挡得没地方摆目标了（纯函数）。
 * 判据和对焦同一个：扣掉浮层后最大的那块空地（`resolveFreeViewRect`）。那个函数遇到「整块都被盖住」会当障碍不存在，
 * 所以这里先单独认一次「盖住了大半」。宽窗口里浮窗只占一角，对焦本来就会把节点摆进空地，不用收。
 */
export function agentCoversCanvas(stage: Rect, agent: Rect | null): boolean {
  if (!agent || stage.width <= 0 || stage.height <= 0) return false
  const left = Math.max(stage.left, agent.left)
  const top = Math.max(stage.top, agent.top)
  const right = Math.min(stage.left + stage.width, agent.left + agent.width)
  const bottom = Math.min(stage.top + stage.height, agent.top + agent.height)
  const overlap = Math.max(0, right - left) * Math.max(0, bottom - top)
  if (overlap / (stage.width * stage.height) >= 0.5) return true
  const free = resolveFreeViewRect(
    { width: stage.width, height: stage.height },
    [{ left: agent.left - stage.left, top: agent.top - stage.top, right: agent.left + agent.width - stage.left, bottom: agent.top + agent.height - stage.top }],
  )
  return free.width < POINTER_REVEAL_MIN_FREE.width || free.height < POINTER_REVEAL_MIN_FREE.height
}

const nextFrame = (): Promise<void> => new Promise((resolve) => window.requestAnimationFrame(() => resolve()))

/** 对话是不是挡住了画布（量此刻的舞台与浮窗）；挡住了就让开并记下「回到对话」。 */
function collapseChatIfCovering(nodeId: string, label: string): void {
  const surface = 'generation' as const
  // 看**此刻显示的**形态（窄窗档里存着「停靠」的页此刻是收起 / 浮窗）。让开是机器的临时动作：只写此刻那份。
  const form = shownForm(surface)
  if (form === 'collapsed') return
  const stage = document.querySelector(CANVAS_STAGE_SELECTOR)?.getBoundingClientRect()
  if (!stage) return
  // 浮窗：看它把画布盖掉多少；停靠：它不压画布，但窗口太窄时画布本身就摆不下目标，同样先让开。
  const covered = form === 'float'
    ? agentCoversCanvas(stage, document.querySelector(AGENT_FLOAT_SELECTOR)?.getBoundingClientRect() ?? null)
    : stage.width < POINTER_REVEAL_MIN_FREE.width || stage.height < POINTER_REVEAL_MIN_FREE.height
  if (!covered) return
  yieldChatToCanvas({ surface, nodeId, label })
}

/**
 * 对话为指向让开：记下回到哪一项，机器让位收起（只写此刻那份，入口在顶栏）。全仓唯一一处让成收起的机器让位（结构测试钉住），
 * 所以「让开收起」和「回到哪」总是一起出现；结束只看让位。
 */
export function yieldChatToCanvas(target: NodePointerReturn): void {
  useNodePointerStore.getState().setReturnTo(target)
  machineHold(target.surface, 'collapsed')
}

/**
 * 去画布上的这个节点。`label` 是这个指向元素的镜号 / 名字，窄窗口「回到对话」上带着它。
 * `select` 由叫它的那一处说清：去动手的（「去改镜 3」）选中，生成框当场打开；只是去看一眼的不选中。
 */
export async function revealNodeFromChat(input: Readonly<{ nodeId: string; label: string; select: boolean }>): Promise<void> {
  const workbench = useWorkbenchStore.getState()
  const views = useGenerationViewStore.getState()
  const switching = workbench.workspaceMode !== 'generation' || views.view !== 'canvas'
  if (workbench.workspaceMode !== 'generation') workbench.setWorkspaceMode('generation')
  if (views.view !== 'canvas') views.setView('canvas')
  useNodePointerStore.getState().setLocated(input.nodeId)
  // 换页 / 换视图之后画布与浮窗要排一帧才量得到。
  if (switching) await nextFrame()
  collapseChatIfCovering(input.nodeId, input.label)
  viewNodeInCanvas(input.nodeId, { select: input.select })
}

/**
 * 「回到对话」：人点的，等于打开这一页的 Nomi（openAgent：宽窗回到上次选的摆法并记下「开着」，窄窗只改此刻、是浮窗），
 * 焦点落回那一项（它照旧标着「已定位」）。打开会结束让位，那一枚跟着消失。
 */
export function returnToChat(): void {
  const target = useNodePointerStore.getState().returnTo
  if (!target) return
  useNodePointerStore.getState().setReturnTo(null)
  openAgent(target.surface)
  window.requestAnimationFrame(() => {
    document.querySelector<HTMLElement>(`[data-node-pointer-id="${CSS.escape(target.nodeId)}"]`)?.focus()
  })
}
