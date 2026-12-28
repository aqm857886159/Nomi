// Nomi 形态里「此刻怎么显示」那一份：只活在内存里、**不挂 persist**，按页各一份。
// 方向检查 docs/engineering/direction-checks/2026-11-14-agent-form-shown-vs-stored.md 第 6 节「换一种做法」。
//
// 三种东西分开放：
//   · 人选的、要存的（每页的摆法 + 收没收起）→ agentFormStore（persist）；
//   · 此刻怎么显示、不该存的（窄窗档、机器让位、画布跟着上一页开着）→ 这里；
//   · 算出来的「此刻显示的形态」→ agentFormStore 的 shownForm，全仓唯一一处算。
// 这里的东西写不进磁盘（结构测试钉住：这个 store 被 persist 包住就红）；只有 agentFormStore 读写它，别的文件不直接 import。
import { create } from 'zustand'
import { ASSISTANT_CONTENT_FLOOR, ASSISTANT_WIDTH_MIN } from '../../../workbench/assistantWidthBounds'
import { declareStoreLifetime } from '../../../workbench/project/storeLifetime'
import type { AgentFormSurface } from './agentFormStore'

/**
 * 外壳**唯一**的窄窗判断（WindowNarrow 板 D3、约束 narrow.one-threshold）：窗口宽 < 主内容底线 760 + 停靠栏下限 300。
 * 两个数都是现成的，阈值跟着它们走；各界面内部只按「放不下才收」处理，不再另写窗口宽断点。
 * 剪辑页不看这个数：右边那张卡放不放得下由它自己那一排量出来（panelLayout 的 rightCardFits），也写进这里的 narrow.preview。
 */
export const NARROW_TIER_WIDTH = ASSISTANT_CONTENT_FLOOR + ASSISTANT_WIDTH_MIN
export const NARROW_TIER_QUERY = `(width < ${NARROW_TIER_WIDTH}px)`

/** 跨阈值那一下要播的过渡（停靠收起 / 收起展回停靠）；拖窗过程中只在跨过阈值时置一次。 */
export type NarrowMotion = 'collapse' | 'restore' | null

/** 窄窗档里人点开 / 收起之后这一页此刻怎么摆；null = 按存的样子（停靠放不下 = 收起）。 */
export type NarrowShown = 'collapsed' | 'open' | null
/** 机器的临时让位：'collapsed' = 让开（指向节点时对话挡住画布）；'open' = 摆出来（去画布挑参考图）；null = 没有。 */
export type MachineHold = 'collapsed' | 'open' | null

function initialWindowNarrow(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(NARROW_TIER_QUERY).matches
}

const SURFACES: readonly AgentFormSurface[] = ['creation', 'storyboard', 'generation', 'preview']
/** 看窗口宽度的那三页。剪辑页自己量。 */
export const WINDOW_SIZED_SURFACES: readonly AgentFormSurface[] = ['creation', 'storyboard', 'generation']
function perSurface<T>(value: T): Record<AgentFormSurface, T> {
  return Object.fromEntries(SURFACES.map((surface) => [surface, value])) as Record<AgentFormSurface, T>
}
const set = <T>(current: Record<AgentFormSurface, T>, surfaces: readonly AgentFormSurface[], value: T): Record<AgentFormSurface, T> =>
  ({ ...current, ...Object.fromEntries(surfaces.map((surface) => [surface, value])) })

export type AgentFormViewState = {
  /** 这一页此刻停靠放不放不下。三页由 ShellAgentHost 的 matchMedia 写，剪辑页由 PreviewWorkspace 写。 */
  narrow: Record<AgentFormSurface, boolean>
  narrowMotion: Record<AgentFormSurface, NarrowMotion>
  /** 窄窗档里每页此刻的摆法覆盖（人点开 / 收起）。跨阈值全部复位。 */
  narrowBySurface: Record<AgentFormSurface, NarrowShown>
  /** 每页的机器让位。人在这一页做任何动作、跨阈值、离开项目都清掉。 */
  machineBySurface: Record<AgentFormSurface, MachineHold>
  /** 画布默认收着；从开着、聊过的那一页切过来时，这一次当「开着」算。 */
  canvasFollows: boolean
  /** 他在画布上亲手收过：这次打开软件里不再跟着开。 */
  canvasFollowDeclined: boolean
}

export const useAgentFormViewStore = create<AgentFormViewState>()(() => ({
  narrow: set(perSurface(false), WINDOW_SIZED_SURFACES, initialWindowNarrow()),
  narrowMotion: perSurface<NarrowMotion>(null),
  narrowBySurface: perSurface<NarrowShown>(null),
  machineBySurface: perSurface<MachineHold>(null),
  canvasFollows: false,
  canvasFollowDeclined: false,
}))

/** 跨阈值（或启动对齐）：宽窄变了，这几页此刻的覆盖全部作废——宽回来各页是自己存的样子。 */
export function writeNarrow(surfaces: readonly AgentFormSurface[], narrow: boolean, animate: boolean): void {
  useAgentFormViewStore.setState((state) => (surfaces.every((surface) => state.narrow[surface] === narrow) ? state : {
    narrow: set(state.narrow, surfaces, narrow),
    narrowMotion: set<NarrowMotion>(state.narrowMotion, surfaces, animate ? (narrow ? 'collapse' : 'restore') : null),
    narrowBySurface: set<NarrowShown>(state.narrowBySurface, surfaces, null),
    machineBySurface: set<MachineHold>(state.machineBySurface, surfaces, null),
  }))
}

export function writeNarrowShown(surface: AgentFormSurface, shown: NarrowShown): void {
  useAgentFormViewStore.setState((state) => (state.narrowBySurface[surface] === shown ? state : {
    narrowBySurface: { ...state.narrowBySurface, [surface]: shown },
  }))
}

export function writeMachineHold(surface: AgentFormSurface, hold: MachineHold): void {
  useAgentFormViewStore.setState((state) => (state.machineBySurface[surface] === hold ? state : {
    machineBySurface: { ...state.machineBySurface, [surface]: hold },
  }))
}

export function writeCanvasFollows(canvasFollows: boolean): void {
  useAgentFormViewStore.setState((state) => (state.canvasFollows === canvasFollows ? state : { canvasFollows }))
}

export function declineCanvasFollow(): void {
  useAgentFormViewStore.setState((state) => (state.canvasFollowDeclined && !state.canvasFollows ? state : { canvasFollows: false, canvasFollowDeclined: true }))
}

export function clearNarrowMotionView(surface: AgentFormSurface): void {
  useAgentFormViewStore.setState((state) => (state.narrowMotion[surface] === null ? state : { narrowMotion: set<NarrowMotion>(state.narrowMotion, [surface], null) }))
}

/** @internal 只给测试用 */
export const agentFormViewStoreLifetime = declareStoreLifetime({
  store: 'useAgentFormViewStore',
  // 窗宽和窄窗档里的点开 / 收起跟着这个窗口；机器让位只在这个项目里有意义（「回到对话」指着这个项目的节点），
  // 跟着开的是这个项目的那段对话；他亲手收过是对这块画布说的，换项目也算数，关掉软件才忘。
  fields: { narrow: 'window', narrowMotion: 'window', narrowBySurface: 'window', machineBySurface: 'project', canvasFollows: 'project', canvasFollowDeclined: 'window' },
  releaseProject: () => useAgentFormViewStore.setState({ machineBySurface: perSurface<MachineHold>(null), canvasFollows: false }),
})
