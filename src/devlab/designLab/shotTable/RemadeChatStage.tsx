// 照一条片子拍自己的：右边对话那一半。真面板、真花钱条、真大卡，全从画布 / 时间轴 / 那几次出价现算；手写的只有双方说的话。
import React, { type JSX } from 'react'
import type { PendingSpendConfirm, PendingSpendRead } from '../../../../electron/shared/contracts/pendingSpendConfirm'
import { AgentPanelV4Panel } from '../../../workbench/ai/v4/AgentPanelV4Panel'
import { AgentPanelV4SpendCardBody } from '../../../workbench/ai/v4/AgentPanelV4SpendCardBody'
import type { V4FlowItem } from '../../../workbench/ai/v4/agentPanelV4Types'
import { useAgentPanelSpendCard } from '../../../workbench/ai/v4/useAgentPanelSpendCard'
import { useGenerationCanvasStore } from '../../../workbench/generationCanvas/store/generationCanvasStore'
import { useProductionCanvasLandingStore } from '../../../workbench/production/productionCanvasLandingStore'
import type { FilmAspects, TimelineClip } from '../../../workbench/timeline/timelineTypes'
import { useWorkbenchStore } from '../../../workbench/workbenchStore'
import { LabLocaleGate } from '../labLocaleGate'
import { holdDesignLabReady } from '../labReadyHold'
import { useV4Fixtures, V4_LAB_SLOT_HANDLERS, V4_PANEL_WIDTH } from '../v4/agentPanelV4LabKit'
import { installRemadePrices, seedRemade, type RemadeLabScene } from './RemadeStage'

const PROJECT = 'design-lab-remade'
type Locale = 'zh-CN' | 'en'
type Words = readonly [zh: string, en: string]

export type RemadeChatScene = Readonly<{
  locale?: Locale
  width?: number
  height?: number
  canvas: Omit<RemadeLabScene, 'locale' | 'width' | 'height' | 'click' | 'far'>
  /** 从前几轮：他说一句，助手做完回一句。`people` = 那一轮出了两个人，`shot` = 那一轮单独拍了第几镜，`cut` = 那一轮剪过片子。 */
  turns: readonly Readonly<{ said: Words; people?: true; shot?: number; cut?: boolean; replied: Words }>[]
  /** 正等他点头的那一批（画布上的节点 id）。 */
  asking?: readonly string[]
  /** 时间轴上铺好了没有：重拍过的那一镜铺的是旧的那条。 */
  film?: boolean
  /** 横屏的片子（不写就是竖屏）。 */
  landscape?: boolean
  filmName?: string
}>

/** 一次出价那份 Run：开着的那一次等他点，关了的都交给画布拍好了。 */
function offerRun(operationId: string, nodeIds: readonly string[], minute: number, open: boolean) {
  const at = `2026-12-27T00:${String(minute).padStart(2, '0')}:00.000Z`
  return {
    runId: operationId, projectId: PROJECT, status: 'running', createdAt: at, jobs: [], gates: [], origin: { host: 'nomi' },
    generationPlan: {
      operationId, state: 'draft', nodeId: 'lab-plan', updatedAt: at,
      candidate: { candidateId: operationId, revision: 1, moduleId: 'm', providerId: 'apimart', modelId: 'doubao-seedance-2.0', mode: 'omni', prompt: '', parameters: {}, references: [] },
      shots: nodeIds.map((nodeId) => ({ shotId: nodeId, nodeId, ...(open ? {} : { claim: { by: 'canvas', via: 'handover', canvasRunId: `run-${nodeId}`, attempt: 1, claimedAt: at, presentationId: operationId } }) })),
      presentations: [{
        presentationId: operationId, presentationEpoch: 1, shotIds: nodeIds, openedAt: at, fromGate: 0, removed: [],
        handOvers: open ? [] : nodeIds.map((shotId) => ({ shotId, by: 'gesture', at, canvasRunId: `run-${shotId}`, settled: { at, outcome: 'accepted' } })),
        ...(open ? {} : { closed: { at, by: 'handed_to_canvas' } }),
      }],
    },
  }
}

const madeIn = ({ people, shot }: RemadeChatScene['turns'][number]): readonly string[] => (people ? ['ding', 'manny'] : shot ? [`shot-${shot}`] : [])

const pendingRead = (nodeIds: readonly string[] | undefined): PendingSpendRead => ({ surface: 'ready', rows: nodeIds ? [{
  projectId: PROJECT, runId: 'asking', operationId: 'asking', planVersion: 1, quoteId: 'lab-quote', handOverRevision: 0, presentationId: 'asking', presentationEpoch: 1, currency: 'CNY',
  shots: nodeIds.map((nodeId, index) => ({ shotId: nodeId, nodeId, index: index + 1, kind: nodeId.startsWith('shot-') ? 'video' : 'image', draftedModel: { providerId: 'apimart', modelId: nodeId.startsWith('shot-') ? 'doubao-seedance-2.0' : 'gpt-image-2' }, offer: 'undecided' })),
} satisfies PendingSpendConfirm] : [] })

function seedChat({ canvas, turns, asking, film, landscape, locale = 'zh-CN' }: RemadeChatScene): void {
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [] }, PROJECT)
  seedRemade({ ...canvas, locale })
  const past = turns.flatMap((turn, index) => (madeIn(turn).length ? [offerRun(`turn-${index}`, madeIn(turn), index, false)] : []))
  const runs = [...past, ...(asking ? [offerRun('asking', asking, 50, true)] : [])]
  useProductionCanvasLandingStore.getState().setRuns(PROJECT, Object.fromEntries(runs.map((run) => [run.runId, run])) as never)
  const aspects: FilmAspects = [landscape ? '16:9' : '9:16']
  // 每一镜在片子里只用剧本写的那几秒，一段挨一段。
  let at = 0
  const clips = film ? useGenerationCanvasStore.getState().nodes.filter((node) => node.id.startsWith('shot-') && node.result).map((node): TimelineClip => {
    const frames = Math.round((node.meta?.learnedFrom as { seconds: number }).seconds * 30)
    const used = node.history?.at(-1) ?? node.result!
    const clip = { id: `clip-${node.id}`, type: 'video', label: node.title, sourceNodeId: node.id, url: used.url, startFrame: at, endFrame: at + frames, offsetStartFrame: 0, offsetEndFrame: 0, frameCount: 120 } as TimelineClip
    at += frames
    return clip
  }) : []
  useWorkbenchStore.setState((state) => ({ activeCategoryId: 'shots', timeline: { ...state.timeline, aspects, tracks: state.timeline.tracks.map((track, index) => ({ ...track, clips: index ? [] : clips })) } as typeof state.timeline }))
}

const flowOf = (scene: RemadeChatScene): V4FlowItem[] => {
  const say = (words: Words): string => words[scene.locale === 'en' ? 1 : 0]
  return scene.turns.flatMap((turn, index): V4FlowItem[] => {
    const { said, cut, replied } = turn
    const receipts: V4FlowItem[] = [
      ...(madeIn(turn).length ? [{ kind: 'tool', receipt: { label: say(['生成', 'Generate']), action: 'video', status: 'output-available', generation: { operationId: `turn-${index}` } } } as V4FlowItem] : []),
      ...(cut ? [{ kind: 'tool', receipt: { label: say(['改时间轴', 'Edit the timeline']), action: 'edit', status: 'output-available' } } as V4FlowItem] : []),
    ]
    return [
      { kind: 'user', text: say(said) },
      ...(receipts.length ? [{ kind: 'process', label: say(['已完成', 'Done']), segments: [], toolCount: receipts.length, details: receipts.map((item, detail) => ({ item, index: detail })) } as V4FlowItem] : []),
      { kind: 'assistant', text: say(replied), status: 'complete' },
    ]
  })
}

/** 价钱是异步问回来的：花钱条、大卡上的数出来了再拍；最多等约十秒。 */
function useWaitForPrices(root: React.RefObject<HTMLDivElement | null>, ready: boolean, asking: boolean): void {
  React.useEffect(() => {
    if (!ready) return undefined
    const release = holdDesignLabReady('remade-chat:settled')
    let frames = 0
    let live = true
    const tick = (): void => {
      if (!live) return
      frames += 1
      const settled = !asking || /\d/.test(root.current?.querySelector('[data-v4-block="intervention"]')?.textContent ?? '')
      if ((settled && frames > 60) || frames > 600) release()
      else requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
    return () => { live = false; release() }
  }, [root, ready, asking])
}

function Chat({ scene, width, height }: { scene: RemadeChatScene; width: number; height: number }): JSX.Element {
  const fx = useV4Fixtures()
  const spend = useAgentPanelSpendCard(React.useMemo(() => pendingRead(scene.asking), [scene]))
  const flow = React.useMemo(() => flowOf(scene), [scene])
  return <AgentPanelV4Panel
    flow={flow}
    slotHandlers={{ ...V4_LAB_SLOT_HANDLERS, onConfirm: spend.primary, onReject: spend.discard }}
    {...(spend.slot ? { slot: spend.slot } : {})}
    {...(spend.slot && spend.body ? { slotBody: <AgentPanelV4SpendCardBody {...spend.body} narrow={width <= 320} /> } : {})}
    context={{ ...fx.context, used: 36000 }}
    width={width}
    height={height}
    {...(scene.filmName ? { filmName: scene.filmName } : {})}
  />
}

export function RemadeChatStage({ scene }: { scene: RemadeChatScene }): JSX.Element {
  const [ready, setReady] = React.useState(false)
  const root = React.useRef<HTMLDivElement>(null)
  const { width = V4_PANEL_WIDTH, height = 700 } = scene
  React.useMemo(() => installRemadePrices(), [])
  React.useLayoutEffect(() => { seedChat(scene); setReady(true) }, [scene])
  useWaitForPrices(root, ready, Boolean(scene.asking))
  return <LabLocaleGate locale={scene.locale ?? 'zh-CN'}>
    <div ref={root} className="bg-nomi-bg p-4 text-nomi-ink" style={{ width: width + 32, height: height + 32 }}>{ready ? <Chat scene={scene} width={width} height={height} /> : null}</div>
  </LabLocaleGate>
}
