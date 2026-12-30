// 能力核 · 工程网关：外部 agent 读写一个项目的画布、写它的剧本，都走这一个口子。
//
// 上层不各自读写项目文件，而是经一个 ProjectGateway 读 / 写、问方案门。网关只有一种：
// 走窗口还是走盘，由 projectOutsideAccess 在**每一次读、每一次写的那一刻**问登记决定，不在请求开头定死。
// 窗口开着这个项目 → 应用进运行中的 store，所见即所得；没开 → 锁内从盘上现值推。没有窗口的独立进程里登记永远是空的，一律走盘。
//
// 网关**没有付费口**：外部 agent 的付费生成只走语义生成 → ProductionRun 的收据门
// （productionRun/productionRunApprovalReceipt.ts 的 createGateApprovalOwner）。这里不许长第二条发放路径
// （`confirmSpend` 与 env 逃生口分别在 2026-10-05、2026-09-11 删掉）。
import { readProjectAsync, type ProjectRecord } from '../projects/repository'
import { withCanvasOnDisk } from '../projects/projectCanvasWrite'
import { normalizeSnapshot, type CanvasSnapshot } from './canvasGraph'
import { prepareAspectModels, seedAdmittedVideoTargets } from './canvasVideoAspect'
import { isAspectInputEdgeMode } from '../shared/canvas/videoAspectSeed'
import { mergeExternalCanvasWrite } from '../shared/canvas/externalCanvasWrite'
import { bindDocumentWrite, documentWriteResultSchema, documentWriteSemanticInputSchema, type DocumentWriteResult } from '../shared/agentCapabilities/documentWrite'
import { withDocumentWritten } from './documentSurface'
import { readProjectFromOutside, writeProjectFromOutside } from './projectOutsideAccess'
import { isRendererAvailable, requestRenderer, requestRendererDecision } from './rendererBridge'

/** 方案门（Phase B）：外部 agent 要往画布落一套节点方案时，弹应用内卡让用户一眼看懂 AI 要建什么。 */
export type PlanConfirmInfo = {
  projectId: string
  /** 本批要创建的节点数（≥2 才算「方案」，单节点不弹门）。 */
  nodeCount: number
  /** 前几个节点标题，给用户扫一眼这是什么方案。 */
  titles: string[]
}

export interface ProjectGateway {
  /** 读当前画布文档快照（开着读运行中 store，没开读盘）。 */
  readDoc(): Promise<CanvasSnapshot>
  /**
   * 写回画布（开着应用进 store→实时刷新，没开落盘）。`base` = 算出 snapshot 时读到的那份：
   * 写回只把 base → snapshot 里外部自己改了的东西合到**此刻的**画布上（shared/canvas/externalCanvasWrite），
   * 读图之后落地的生成结局、用户新建的节点不会被整张覆盖抹掉。
   */
  apply(snapshot: CanvasSnapshot, base: CanvasSnapshot, options?: { restoredEdgeIds?: readonly string[] }): Promise<void>
  /** 往剧本里写（`request` = 协议收到的参数，这里只认 operation / content / documentId）。回来就是已经落盘：窗口那条存完才回，没开那条就是在盘上改的。 */
  writeDocument(request: Readonly<Record<string, unknown>>): Promise<DocumentWriteResult>
  /**
   * 方案门（免费、可撤）：确认后返回 true 落画布，否则 false 不落。
   * 有窗口 → 弹应用内方案卡（项目没在前台也弹，全局确认、不打断）；没有窗口（headless）→ true 放行（自由可撤操作，无人值守不阻断，
   * 与付费门不同：付费门无 UI 时拒发，方案门无 UI 时放行——按「可逆性/是否花钱」分级，见 core.addProjectNodes）。
   */
  confirmPlan(info: PlanConfirmInfo): Promise<boolean>
}

/**
 * 方案已在别处确认（协议层 elicitation-first 拿到真人 accept）→ 包一层让 confirmPlan 直接放行，
 * 读写原样透传。用于 App 开着时：真人已在聊天里批准这批节点，就不该再弹渲染层方案卡
 * （免双问）。**只作用于方案门**：加节点免费、可撤，客户端「预批」拿不到它本来拿不到的权限。
 * 付费门没有对应物——钱路只认主进程收据门（productionRunApprovalReceipt.createGateApprovalOwner），
 * 客户端自报永远换不到 spend grant（2026-09-11 删第二扇门）。
 * 「为什么信客户端传的 planConfirmed、且禁止把本模式复制到 spend/export 硬边界」的完整信任边界论据见
 * rpcServer.ts 读 body.planConfirmed 处（该 flag 的 RPC 入口）。
 */
export function withPreApprovedPlan(gateway: ProjectGateway): ProjectGateway {
  return { ...gateway, confirmPlan: async () => true }
}

const canvasOf = (record: ProjectRecord): CanvasSnapshot =>
  normalizeSnapshot((record.payload as { generationCanvas?: unknown } | null | undefined)?.generationCanvas)

// 画布读写转发超时：界面 store 操作是本地同步的，15s 足够兜「渲染层卡住」。
const RENDERER_APPLY_TIMEOUT_MS = 15_000
// 剧本那条要等窗口把整份项目存完。
const RENDERER_DOCUMENT_TIMEOUT_MS = 30_000

/** `signal` = 请求方还在不在（断开后绝不再写）。 */
export function createProjectGateway(projectId: string, signal?: AbortSignal): ProjectGateway {
  const access = { projectId, ...(signal ? { signal } : {}) }
  return {
    readDoc: () => readProjectFromOutside(
      access,
      async () => normalizeSnapshot(await requestRenderer('canvas.read-doc', { projectId }, RENDERER_APPLY_TIMEOUT_MS)),
      async () => {
        const record = await readProjectAsync(projectId)
        if (!record) throw new Error(`项目不存在: ${projectId}`)
        return canvasOf(record)
      },
    ),
    async apply(snapshot, base, options) {
      const restored = options?.restoredEdgeIds ? { restoredEdgeIds: options.restoredEdgeIds } : {}
      await writeProjectFromOutside(
        access,
        () => requestRenderer('canvas.apply', { projectId, snapshot, base, ...restored }, RENDERER_APPLY_TIMEOUT_MS),
        {
          prepare() {
            const models = prepareAspectModels(base, snapshot, options?.restoredEdgeIds)
            // 盘上此刻的画布可能已经被别的写者改过（后台项目的生成结局投递写的就是这一份）：合并，不整张覆盖。
            return (current) => withCanvasOnDisk(current, (canvas) => {
              const targets = new Set<string>()
              const graph = mergeExternalCanvasWrite({
                base, next: snapshot, current: canvasOf(current), ...restored,
                onAdmittedEdges: edges => {
                  for (const edge of edges) if (isAspectInputEdgeMode(edge.mode)) targets.add(edge.target)
                },
              })
              return { ...canvas, ...seedAdmittedVideoTargets(graph, targets, models) }
            })
          },
        },
      )
    },
    async writeDocument(request) {
      const input = documentWriteSemanticInputSchema.parse({ operation: request.operation, content: request.content })
      const documentId = typeof request.documentId === 'string' && request.documentId ? request.documentId : undefined
      // 只在收到写请求时加载编辑器规则，取写锁后仍同步检查锁内现值。
      const { assertWritableScript } = await import('../shared/document/richTextSchema')
      let onDisk: DocumentWriteResult | undefined
      const written = await writeProjectFromOutside(
        access,
        () => requestRenderer('document.write', { projectId, ...input, ...(documentId ? { documentId } : {}) }, RENDERER_DOCUMENT_TIMEOUT_MS),
        (current) => {
          // 盘上没有光标和选区：要写在光标处、要改选区的在这里就停，什么都不写。
          const { record, receipt } = withDocumentWritten(current, documentId, bindDocumentWrite(input, null).input, assertWritableScript)
          onDisk = receipt
          return record
        },
      )
      return documentWriteResultSchema.parse(written.where === 'window' ? written.result : onDisk)
    },
    async confirmPlan(info) {
      if (!isRendererAvailable()) return true
      try {
        const reply = (await requestRendererDecision('plan.confirm', info)) as { confirmed?: boolean } | null
        return Boolean(reply?.confirmed)
      } catch {
        // 弹卡失败/窗口没了 → 当未确认（不静默落一堆节点；用户可让 agent 再试）。没有空闲超时这一档。
        return false
      }
    },
  }
}
