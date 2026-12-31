// `production.hand-over-shots` 的渲染层那一半（D2 第③步：一台发动机）。主进程那一半在 `electron/capabilityCore/canvasHandOver.ts`。
//
// 主进程已经在出价上记下了「这几镜交给画布」（卡上点了「生成」= 手势；「直接生成」档 = 策略），也把还没落的镜落好了。
// 这里只做画布批量那一条路本来就做的事，一镜一镜照节点当前的样子发：
//
//   ① 本机预检（`handOverPrecheck`，和卡上出卡前那一份同一个判据）：判得出发不出去的不开同意，回给主进程原因；
//   ③ 开同意（先把每一镜要发的那一份请求造好，`consentCanvasShots` 带着它和 production 链接 → 主进程封住这一份、
//      把画布单镜 Run 绑到那一次交接上），开不成整批不交；
//   ④ 回话（哪几镜没开出同意、为什么）——主进程只等这一步，不等生成；
//   ⑤ 派发：画布批量的依赖波次 + 单节点提交（`runGenerationNodesByPlan`），每一镜走画布单节点那一条提交、带同一个手势收据。
//      不用 `runPlanWithToasts`：成败由卡 / 回执 / 节点自己说，不再弹一遍批量提示。没轮到就停了的那几镜，同意当场收回。
//
// 「这一镜归不归画布」不在这里判（`claimAdmittedByHost`）：渲染层的 Run 投影比账本晚一拍，主进程派发时按绑着的画布 Run 认。
import { logRendererWarn } from '../../desktop/rendererLog'
import type { GenerationHandOverFailure } from '../../desktop/productionRunBridgeTypes'
import { consentCanvasShots, withdrawCanvasShots } from '../api/taskApi'
import type { GenerationScopePlan } from '../../../electron/shared/agentCapabilities/generationShotScope'
import { planCanvasGenerationScope } from '../generationCanvas/runner/generationScopeFacts'
import { approveCanvasRequests, consentRecordIds, consentsOf, type CanvasConsents } from '../generationCanvas/runner/approvedCanvasRequest'
import { captureApprovedGenerationInputs } from '../generationCanvas/runner/runProjectDelivery'
import { runGenerationNodesByPlan } from '../generationCanvas/runner/generationRunWaves'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { isProjectExecutionContextCurrent, withProjectAction, type ProjectExecutionContext } from '../project/projectCanvasReadSurface'
import { handOverPrecheck } from '../production/handOverPrecheck'
import { SurfacePortWireError } from '../../../electron/shared/surfacePortBinding'
import { requiresGenerationRequote } from '../../../electron/shared/generationFailureDetect'
import type { HandOverShotsReply, HandOverShotsRequest } from '../../../electron/shared/contracts/canvasHandOver'
import { stamp } from '../../../electron/shared/agentCapabilities/seenWrite'
import { canvasOfferTarget } from './landedShotIntent'

type HandOverShotsAnswer = Readonly<{ skipped: NonNullable<HandOverShotsReply['skipped']> }>

type HandOverTarget = HandOverShotsRequest['shots'][number]

type HandOverShotsInput = Readonly<{ projectId: string; runId: string; shots: readonly HandOverTarget[] }>

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

function parseInput(data: Record<string, unknown>): HandOverShotsInput {
  const shots = Array.isArray(data.shots) ? data.shots.flatMap((entry): HandOverTarget[] => {
    const record = entry && typeof entry === 'object' ? entry as Record<string, unknown> : {}
    const shotId = text(record.shotId)
    const nodeId = text(record.nodeId)
    if (record.canvasStamp !== undefined && !text(record.canvasStamp)) throw new SurfacePortWireError('capability_input_invalid')
    if (record.inputStamp !== undefined && !text(record.inputStamp)) throw new SurfacePortWireError('capability_input_invalid')
    if (record.quoteId !== undefined && !text(record.quoteId)) throw new SurfacePortWireError('capability_input_invalid')
    return shotId && nodeId ? [{ shotId, nodeId, ...(record.canvasStamp ? { canvasStamp: text(record.canvasStamp) } : {}),
      ...(record.inputStamp ? { inputStamp: text(record.inputStamp) } : {}),
      ...(record.quoteId ? { quoteId: text(record.quoteId) } : {}) }] : []
  }) : []
  const projectId = text(data.projectId)
  const runId = text(data.runId)
  if (!projectId || !runId || shots.length === 0) throw new SurfacePortWireError('capability_input_invalid')
  return { projectId, runId, shots }
}

const notSent = (code: string): GenerationHandOverFailure => ({ kind: 'not_sent', code })

/** 交接的派发（第⑤步）。不 await：主进程只等同意开好。没轮到就停了 / 本镜跑挂在提交之前的，同意当场收回（主进程按没发出去落定）。 */
function dispatchHandedOverShots(project: ProjectExecutionContext, plan: GenerationScopePlan, { consents, unsendable }: { consents: CanvasConsents; unsendable: ReadonlyMap<string, Error> }, assertApprovedInputs: ReturnType<typeof captureApprovedGenerationInputs>): void {
  const projectId = project.binding.projectId
  void runGenerationNodesByPlan(plan, {
    assertApprovedInputs,
    target: project.binding,
    canvasConsents: consents,
    unsendable,
    claimAdmittedByHost: true,
    keepsCut: true,
    // 交过去的派发（供应商受理 / 拒）主进程已经落定；这一下收回只对还没派发的那一份同意生效（例如提交前发现节点变了）。
    onNodeResult: (event) => {
      if (event.ok) return
      const consent = consents.get(event.nodeId)
      if (consent) withdrawCanvasShots({ projectId, runRecordIds: [consent.runRecordId], by: 'stopped' })
    },
  }).catch((error: unknown) => logRendererWarn('production-hand-over-dispatch-failed', { projectId }, error))
}

/**
 * 主进程问「这几镜交给画布」时的那一下。回 `skipped`：没开出同意的镜和原因（Nomi 自己的语义码）。
 * 预期之中的失败都写进回话（码能一路送到卡上）；只有入参坏了才抛。
 */
export async function handOverShotsOp(data: Record<string, unknown>): Promise<HandOverShotsAnswer> {
  const input = parseInput(data)
  const skipped: Array<{ shotId: string; failure: GenerationHandOverFailure }> = []
  const skip = (targets: readonly HandOverTarget[], failure: GenerationHandOverFailure): HandOverShotsAnswer => {
    skipped.push(...targets.map((target) => ({ shotId: target.shotId, failure })))
    return { skipped }
  }
  const project = withProjectAction((issued) => issued)
  if (!project || project.binding.projectId !== input.projectId) return skip(input.shots, notSent('project_not_open'))

  // ① 本机预检：和卡上出卡前那一份同一个判据。
  const graph = useGenerationCanvasStore.getState()
  const failures = handOverPrecheck(input.shots.map((target) => target.nodeId), graph)
  const ready = input.shots.filter((target) => {
    if (target.canvasStamp) {
      const live = canvasOfferTarget(graph.nodes, input.runId, target.shotId)
      if (live?.nodeId !== target.nodeId || stamp(live) !== target.canvasStamp) {
        // 出卡时的内容已失效。和下方仅点击后输入变动不同，重按这张卡不会获得新出价。
        skipped.push({ shotId: target.shotId, failure: notSent('generation_requote_required') })
        return false
      }
    }
    const failure = failures.get(target.nodeId)
    if (failure) skipped.push({ shotId: target.shotId, failure })
    return !failure
  })
  if (ready.length === 0) return { skipped }

  // ③ 开同意（带 production 链接：主进程绑到那一次交接上）。每一镜要发的那一份请求这一刻造好、封住，派发时发的就是它。
  const shotOf = new Map(ready.map((target) => [target.nodeId, target]))
  // 这几镜此刻归这一次交接，「生成中」只读节点自己的状态，不把自己剔掉。
  const plan = planCanvasGenerationScope('hand-over', [...shotOf.keys()], graph, { busy: 'status' })
  const assertApprovedInputs = captureApprovedGenerationInputs([...shotOf.keys()])
  if (ready.some(shot => shot.inputStamp && shot.inputStamp !== assertApprovedInputs.inputStamp(shot.nodeId))) {
    return skip(ready, notSent('generation_quote_changed'))
  }
  const { shots, unsendable } = await approveCanvasRequests({
    plan, graph: { nodes: graph.nodes, edges: graph.edges }, projectTarget: project.binding,
    production: (nodeId) => { const target = shotOf.get(nodeId); return target && { runId: input.runId, shotId: target.shotId } },
  })
  for (const [nodeId, error] of unsendable) {
    logRendererWarn('production-hand-over-request-failed', { projectId: input.projectId, nodeId }, error)
    skipped.push({ shotId: shotOf.get(nodeId)!.shotId, failure: notSent('canvas_consent_failed') })
  }
  for (const shot of shots) {
    const quoteId = shotOf.get(shot.nodeId)?.quoteId
    if (quoteId) shot.quoteId = quoteId
  }
  const consents = consentsOf(shots)
  try {
    if (shots.length) await consentCanvasShots({ projectId: input.projectId, shots })
  } catch (error) {
    // 主进程那头一镜没开成就整批收回（出价在两步之间关了 / 交接绑不上）：一镜都没交。
    logRendererWarn('production-hand-over-consent-failed', { projectId: input.projectId }, error)
    const code = requiresGenerationRequote(error instanceof Error ? error.message : String(error))
      ? 'generation_requote_required' : 'canvas_consent_failed'
    return skip(ready.filter((target) => consents.has(target.nodeId)), notSent(code))
  }
  if (!isProjectExecutionContextCurrent(project)) {
    // 开同意那一下里换了项目：还没交任何东西，收回刚开的同意（主进程按没发出去落定）。
    withdrawCanvasShots({ projectId: input.projectId, runRecordIds: [...consentRecordIds(consents).values()], by: 'stopped' })
    return { skipped }
  }
  // ④ 先回话（同步返回之前派发不会跑到 await 之后），⑤ 派发在后台跑。
  dispatchHandedOverShots(project, plan, { consents, unsendable }, assertApprovedInputs)
  return { skipped }
}
