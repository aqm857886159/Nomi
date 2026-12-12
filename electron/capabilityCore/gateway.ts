// 能力核 · 工程网关（A/B 模式的统一抽象，单一逻辑 P1）。
//
// core.ts 的画布函数不再各自 readProject/saveProject，而是经一个 ProjectGateway 读/写画布、
// 问方案门。两种实现：
// - 磁盘网关（B 模式，app 关着）：直读写 project.json（headless host 是唯一写者，安全）。
// - 渲染层网关（A 模式，app 开着且该项目正打开）：把读/写转发给运行中的渲染层 store，所见即所得；
//   方案门弹实时卡。
//
// 网关**没有付费口**：外部 agent 的付费生成只走语义生成 → ProductionRun 的收据门。这里曾有
// `confirmSpend`（问人 + 铸令牌），唯一调用方 core.generateOnProject 没有生产调用者，2026-10-05 一起删掉。
//
// 这样外部 agent 读写画布无论 app 开没开都走同一套 core 逻辑，只换网关——不存在并行版。
import type { ProjectBinding } from '../shared/projectBinding'
import { readBoundProject } from './projectSnapshot'
import { readProject, saveProject } from '../projects/repository'
import { normalizeSnapshot, type CanvasSnapshot } from './canvasGraph'
import { mergeExternalCanvasWrite } from '../shared/canvas/externalCanvasWrite'
import { requestRenderer, requestRendererDecision } from './rendererBridge'
import { serializeProjectCanvasWrite } from '../projects/projectCanvasWrite'

/** 方案门（Phase B）：外部 agent 要往画布落一套节点方案时，弹应用内卡让用户一眼看懂 AI 要建什么。 */
export type PlanConfirmInfo = {
  projectId: string
  /** 本批要创建的节点数（≥2 才算「方案」，单节点不弹门）。 */
  nodeCount: number
  /** 前几个节点标题，给用户扫一眼这是什么方案。 */
  titles: string[]
}

export interface ProjectGateway {
  /** 读当前画布文档快照（A 模式读运行中 store，B 模式读盘）。 */
  readDoc(): Promise<CanvasSnapshot>
  /**
   * 写回画布（A 模式应用进 store→实时刷新，B 模式落盘）。`base` = 算出 snapshot 时读到的那份：
   * 写回只把 base → snapshot 里外部自己改了的东西合到**此刻的**画布上（shared/canvas/externalCanvasWrite），
   * 读图之后落地的生成结局、用户新建的节点不会被整张覆盖抹掉。
   */
  apply(snapshot: CanvasSnapshot, base: CanvasSnapshot, options?: { restoredEdgeIds?: readonly string[] }): Promise<void>
  /**
   * 方案门（免费、可撤）：确认后返回 true 落画布，否则 false 不落。
   * app 开着 → 弹应用内方案卡；app 关着（headless）→ true 放行（自由可撤操作，无人值守不阻断，
   * 与付费门不同：付费门无 UI 时拒发，方案门无 UI 时放行——按「可逆性/是否花钱」分级，见 core.addProjectNodes）。
   */
  confirmPlan(info: PlanConfirmInfo): Promise<boolean>
}

/**
 * 方案已在别处确认（协议层 elicitation-first 拿到真人 accept）→ 包一层让 confirmPlan 直接放行，
 * 读写原样透传。用于 A 模式（App 开着）：真人已在聊天里批准这批节点，就不该再弹渲染层方案卡
 * （免双问）。**只作用于方案门**：加节点免费、可撤，客户端「预批」拿不到它本来拿不到的权限。
 * 付费门没有对应物——钱路只认主进程收据门（productionRunApprovalReceipt.createGateApprovalOwner），
 * 客户端自报永远换不到 spend grant（2026-09-11 删第二扇门）。
 * 「为什么信客户端传的 planConfirmed、且禁止把本模式复制到 spend/export 硬边界」的完整信任边界论据见
 * rpcServer.ts 读 body.planConfirmed 处（该 flag 的 RPC 入口）。
 */
export function withPreApprovedPlan(gateway: ProjectGateway): ProjectGateway {
  return {
    readDoc: gateway.readDoc,
    apply: gateway.apply,
    confirmPlan: async () => true,
  }
}

function readDiskSnapshot(projectId: string, binding?: ProjectBinding): CanvasSnapshot {
  const record = binding ? readBoundProject(binding) : readProject(projectId)
  if (!record) throw new Error(`项目不存在: ${projectId}`)
  const payload = record.payload && typeof record.payload === 'object' ? (record.payload as Record<string, unknown>) : {}
  return normalizeSnapshot(payload.generationCanvas)
}

async function writeDiskSnapshot(projectId: string, snapshot: CanvasSnapshot, base: CanvasSnapshot, restoredEdgeIds?: readonly string[], binding?: ProjectBinding): Promise<void> {
  await serializeProjectCanvasWrite(projectId, async () => {
  const record = binding ? readBoundProject(binding) : readProject(projectId)
  if (!record) throw new Error(`项目不存在: ${projectId}`)
  const payload = record.payload && typeof record.payload === 'object' ? { ...(record.payload as Record<string, unknown>) } : {}
  // 盘上此刻的画布可能已经被别的写者改过（后台项目的生成结局投递写的就是这一份）：合并，不整张覆盖。
  const raw = payload.generationCanvas && typeof payload.generationCanvas === 'object' ? payload.generationCanvas as Record<string, unknown> : {}
  payload.generationCanvas = { ...raw, ...mergeExternalCanvasWrite({ base, next: snapshot, current: normalizeSnapshot(raw), ...(restoredEdgeIds ? { restoredEdgeIds } : {}) }) }
  await saveProject(projectId, { ...record, expectedBinding: binding, expectedRevision: record.revision, payload })
  })
}

/**
 * 磁盘网关（B 模式：app 关着，headless host 内）。本进程无窗口可弹应用内确认卡，
 * 也**没有任何替代凭证**：付费放行的唯一 owner 是主进程收据门
 * （`productionRun/productionRunApprovalReceipt.ts` 的 `createGateApprovalOwner`——收据权威验过的
 * HMAC 收据，或受信 IPC 边界自己盖的真人手势章）。网关本身没有付费口。
 *
 * 2026-09-11 删掉了这里的 env 逃生口（设一个环境变量即铸令牌）：它把「谁授权了这笔钱」
 * 的判据交给**调用方进程自己**，而调用方的资格只是「能读 ~/.nomi/capability-core/token」。
 * 不变量归收据门那层管——这里不许长第二条发放路径。
 */
export function createDiskGateway(projectId: string, binding?: ProjectBinding): ProjectGateway {
  return {
    async readDoc() {
      return readDiskSnapshot(projectId, binding)
    },
    async apply(snapshot, base, options) {
      await writeDiskSnapshot(projectId, snapshot, base, options?.restoredEdgeIds, binding)
    },
    async confirmPlan() {
      // 无窗口可弹方案卡（headless）。方案是免费可撤操作 → 放行（不像付费门要拒发）。
      return true
    },
  }
}

// 画布读写转发超时：界面 store 操作是本地同步的，15s 足够兜「渲染层卡住」。
const RENDERER_APPLY_TIMEOUT_MS = 15_000

/**
 * 混合网关：窗口活着、但目标项目**没在前台**时用。
 * 读写走盘（绝不动非活动项目的运行中 store，免串台），但**方案门走渲染层弹全局卡**
 * （用户拍板 A：全局确认、不打断）。
 */
export function createHybridGateway(projectId: string, binding?: ProjectBinding): ProjectGateway {
  const disk = createDiskGateway(projectId, binding)
  const renderer = createRendererGateway(projectId)
  return {
    readDoc: disk.readDoc,
    apply: disk.apply,
    confirmPlan: renderer.confirmPlan,
  }
}

/** 渲染层网关（A 模式）。读/写转发进运行中 store；方案门弹实时卡。 */
export function createRendererGateway(projectId: string, projectBinding?: ProjectBinding): ProjectGateway {
  const target = projectBinding ? { projectId, projectBinding } : { projectId }
  return {
    async readDoc() {
      return normalizeSnapshot(await requestRenderer('canvas.read-doc', target, RENDERER_APPLY_TIMEOUT_MS))
    },
    async apply(snapshot, base, options) {
      await requestRenderer('canvas.apply', { ...target, snapshot, base, ...(options?.restoredEdgeIds ? { restoredEdgeIds: options.restoredEdgeIds } : {}) }, RENDERER_APPLY_TIMEOUT_MS)
    },
    async confirmPlan(info) {
      try {
        const reply = (await requestRendererDecision('plan.confirm', info)) as { confirmed?: boolean } | null
        return Boolean(reply?.confirmed)
      } catch {
        // 弹卡失败/窗口没了 → 当未确认（不静默落一堆节点；用户可让 agent 再试）。同样没有空闲超时这一档。
        return false
      }
    },
  }
}
