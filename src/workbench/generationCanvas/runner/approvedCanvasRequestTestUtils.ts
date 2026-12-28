import type { ApprovedRequest } from '../../../../electron/shared/canvas/approvedRequest'
import type { CanvasConsentShot, TaskRequestDto } from '../../api/taskApi'
import { generationNodeLedger } from '../spend/spendConfirm'
import { createRunId } from '../store/canvasIds'
import type { approveCanvasRequests, CanvasConsents, unsendableNow } from './approvedCanvasRequest'

/** 只测「谁发、发几次、归谁」时用的那一份点头的请求：内容固定，不读目录。请求造得对不对归 `approvedCanvasRequest.test.ts`。 */
const approvedForTest: ApprovedRequest<TaskRequestDto> = { requests: [{ kind: 'text_to_image', prompt: 'approved', extras: {} }], awaits: [] }

/** 节点 → 运行记录号，写成每一镜手里的同意。 */
export const consentsForTest = (records: Readonly<Record<string, string>>): CanvasConsents =>
  new Map(Object.entries(records).map(([nodeId, runRecordId]) => [nodeId, { runRecordId, approved: approvedForTest }]))

/** 这一批里要花钱的每一镜都同意。 */
const approveAll: typeof approveCanvasRequests = async ({ plan, graph, production }) => ({
  shots: plan.waves.flat().flatMap((nodeId): CanvasConsentShot[] => {
    const node = graph.nodes.find((candidate) => candidate.id === nodeId)
    if (!node || generationNodeLedger(node) !== 'run') return []
    const link = production?.(nodeId)
    return [{ nodeId, runRecordId: createRunId(nodeId), vendor: 'fixture', approved: approvedForTest, ...(link ? { production: link } : {}) }]
  }),
  unsendable: new Map(),
})

/** 替掉「出卡前看一眼」和「点头时造请求」两处，两处说的一样：每一镜都发得出。只测谁发、发几次、归谁时用。 */
export const approvalsForTest: { approveCanvasRequests: typeof approveCanvasRequests; unsendableNow: typeof unsendableNow } = { approveCanvasRequests: approveAll, unsendableNow: async () => new Map() }
