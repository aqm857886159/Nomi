import { backfillShotIndexes } from '../model/shotNumbering'
import { isCanvasRunActiveInSession, isNodeSubmitInFlight } from '../runner/nodeSubmitInFlight'
import { hasLocalRedoFacts } from '../model/localProcessingPhase'
import { settleLocalImport } from '../model/localImportState'
import { localProcessingError } from '../../observability/localProcessingError'
import i18n from '../../../i18n'
// 画布快照归一化 + 种子节点。从 generationCanvasStore.ts 抽出。
// 过滤未知 kind、position 兜底、groups 走 zod、edges 校验端点。
import { isRetiredShotTableNode, normalizeShotTableMeta } from '../../../../electron/shared/canvas/shotTable'
import { parseRichText } from '../../common/richTextContent'
import { convergeDeconstructionNodes } from '../nodes/shotTable/deconstructionLifecycle'
import { isGenerationNodeKind } from '../model/generationNodeKinds'
import { normalizeParameterEdges } from '../model/parameterReferenceSlots'
import { nodeGroupSchema } from '../model/generationCanvasSchema'
import { isLegacyScene3DNode, migrateScene3DNode } from '../nodes/director/migration/migrateScene3dNode'
import { backfillGroupFrameBounds } from '../model/canvasFrameBounds'
import { resolveNodeVisualSize } from '../nodes/nodeSizing'
import { normalizeGroupColorToken } from '../model/groupColor'
import { isCategoryId, stripEphemeralNodeViewState, stripEphemeralTemplateViewState } from './canvasGuards'
import { createDefaultGenerationCanvasSnapshot } from './generationCanvasDefaults'
import type {
  GenerationCanvasEdge,
  GenerationCanvasNode,
  GenerationCanvasSnapshot,
  GenerationNodeProgress,
  GenerationNodeResult,
  GenerationNodeRunRecord,
  GenerationNodeRunStatus,
  GenerationNodeStatus,
  NodeGroup,
} from '../model/generationCanvasTypes'
import { isCanvasWorkflowTemplate } from '../plugins/canvasWorkflowTemplates'
import { assetUrlForProductionPreview } from '../../../../electron/shared/productionPreviewUrl'
import { isProductionRunRecord } from '../../../../electron/shared/productionShotPhase'
import { nodeRunOutcomePatch, projectNodeDisplay, retrievalReopenedPatch } from './nodeRunOutcome'

/**
 * 重启收敛：磁盘里 status 仍是 running/queued 的节点 = 上次退出时正在生成（没活着的轮询循环了）。
 * 有 taskId（已落盘）→ 收敛成 `recoverable`：上游可能仍在跑/已出片，给「重新拉取结果」入口（重启后也能拉）。
 * 无 taskId（从没真发出去）→ 收敛成 `idle`：清掉幽灵转圈。progress 一律清空（重启不再假装在转）。
 *
 * **制作投影写的那条记录不归这里管**（`isProductionRunRecord`）：它本来就没有任务号——任务住在主进程的 Run 里，
 * 只有 Run 知道它还在不在跑。收敛把它当幽灵收成空闲，重开窗口后在跑的镜就变成一张空白节点（2026-09-26 真付费 T5）。
 * 它的「生成中 / 失败 / 结束 / 出片」只由制作投影写（`applyShotGeneration`）：App 重启时主进程重新补齐一次，
 * 窗口重开期间 Run 的每次变化都由跟随者投影过来。
 */
function convergeStuckMidFlightNode<T extends Omit<GenerationCanvasNode, 'categoryId'>>(node: T): T {
  if (node.meta?.source === 'local-drop' && node.meta.uploadStatus === 'uploading') return settleLocalImport(node)
  if (node.status === 'recoverable') {
    const converged = convergeRecoverableDisplay(node)
    return converged.status === 'recoverable' ? converged : convergeStuckMidFlightNode(converged)
  }
  if (node.status !== 'running' && node.status !== 'queued') return node
  // 这个窗口的提交口上还挂着这个节点的一笔请求（切项目再切回来，不是重启）：它不是幽灵，照旧在生成。
  if (isNodeSubmitInFlight(node.id)) return node
  // 本机处理（剪辑……）没有远端任务可续：进程随窗口一起没了，没人会再把这张卡写完。
  // 有重来要用的事实 → 变成「被打断」的失败卡（本机处理失败类，只留重试）；没有 → 落到下面清掉幽灵转圈。
  // （不看 progress.phase：事件尾巴重放回来的 running 快照里没有进度，进度本来就是不进日志的瞬态。）
  if (hasLocalRedoFacts(node)) {
    return { ...node, status: 'error', progress: undefined, error: localProcessingError(i18n.t('generationCommon.localProcessing.interrupted')) }
  }
  const runs: GenerationNodeRunRecord[] = Array.isArray(node.runs) ? node.runs : []
  // 只收在跑的那条记录（D8）：最新那条要是已经结束（成功 / 失败），一个字不改。
  const liveIndex = runs.findIndex((run) => run.status === 'running' || run.status === 'queued')
  if (isProductionRunRecord(liveIndex >= 0 ? runs[liveIndex] : runs[0])) return node
  if (liveIndex >= 0 && isCanvasRunActiveInSession(runs[liveIndex]?.id)) return node
  if (liveIndex < 0 && runs.length) {
    // 没有在跑的记录 = 这次点下去还没拿到主进程的准入回执就关了：显示按记录重算，记录不动。
    // （主进程那边要是已经收下，开着的运行清单会让节点显示「可找回 / 结果不明」。）
    return { ...node, ...projectNodeDisplay({ ...node, progress: undefined }, runs) }
  }
  const live = runs[liveIndex]
  // 写到一半窗口没了：和停下一样收尾，收到的字照停下的规矩办。文本没有可取回的远端任务。
  if (live?.writing) return { ...node, ...nodeRunOutcomePatch(node as unknown as GenerationCanvasNode, { kind: 'status', status: 'idle', runId: live.id }) }
  const taskId = (live?.taskId || (node.progress as GenerationNodeProgress | undefined)?.taskId || '').trim()
  const nextRunStatus: GenerationNodeRunStatus = taskId ? 'recoverable' : 'cancelled'
  const nextRuns = live
    ? runs.map((run, index) => index === liveIndex ? { ...run, status: nextRunStatus, progress: undefined, ...(taskId && !run.taskId ? { taskId } : {}) } : run)
    : runs
  if (!nextRuns.length) return { ...node, status: (taskId ? 'recoverable' : 'idle') as GenerationNodeStatus, progress: undefined, runs: nextRuns }
  return { ...node, ...projectNodeDisplay({ ...node, progress: undefined }, nextRuns), runs: nextRuns }
}

/**
 * 「可找回」只从记录来（2026-12-07 付费找回 PR0）。2026-12-07 前有两处只改显示、不写记录，老存盘里留下两种形状：
 * ① 「去重新取回」：显示可找回，最新那条记录还是失败、带任务号 → 按创作者点的那一下把记录翻回可找回（和今天同一个结局），
 *    自动续查时卡片显示「正在拉取」，不翻回旧红卡；
 * ② 主进程运行清单同步：显示可找回，那一笔渲染端没有记录 → 显示照记录重算；主进程那一笔还开着的话，开项目同步时按它的号补回记录。
 * 没有运行记录的老节点不动（显示就是它唯一的账）；制作记录的显示由制作跟随者投影，这里不动。
 */
function convergeRecoverableDisplay<T extends Omit<GenerationCanvasNode, 'categoryId'>>(node: T): T {
  const runs: GenerationNodeRunRecord[] = Array.isArray(node.runs) ? node.runs : []
  const latest = runs[0]
  if (!latest || latest.status === 'recoverable') return node
  if (latest.status === 'error' && String(latest.taskId || '').trim()) return { ...node, ...retrievalReopenedPatch(node, latest.id) }
  if (isProductionRunRecord(latest)) return node
  return { ...node, ...projectNodeDisplay({ ...node, progress: undefined }, runs) }
}

/** 一整张画布的收口（载入、事件尾巴重放之后各问一次：重放会把存盘时的 running 原样写回来）。 */
export function convergeStuckMidFlightNodes<T extends Omit<GenerationCanvasNode, 'categoryId'>>(nodes: readonly T[]): T[] {
  return nodes.map((node) => convergeStuckMidFlightNode(node))
}

/**
 * 旧版制作落地写进结果的签名预览链（5 分钟过期）→ 素材库永久地址。见 electron/shared/productionPreviewUrl.ts。
 * 只改写认得出的那一种；别的地址一个字不动。
 */
function migrateProductionPreviewResult(result: GenerationNodeResult): GenerationNodeResult {
  const url = assetUrlForProductionPreview(result.url)
  const thumbnailUrl = assetUrlForProductionPreview(result.thumbnailUrl)
  if (!url && !thumbnailUrl) return result
  return { ...result, ...(url ? { url } : {}), ...(thumbnailUrl ? { thumbnailUrl } : {}) }
}

function migrateProductionPreviewResults(node: Omit<GenerationCanvasNode, 'categoryId'>): Omit<GenerationCanvasNode, 'categoryId'> {
  const result = node.result && typeof node.result === 'object' ? migrateProductionPreviewResult(node.result) : node.result
  const history = Array.isArray(node.history) ? node.history.map((entry) => entry && typeof entry === 'object' ? migrateProductionPreviewResult(entry) : entry) : node.history
  if (result === node.result && (history === node.history || history?.every((entry, index) => entry === node.history?.[index]))) return node
  return { ...node, ...(result ? { result } : {}), ...(history ? { history } : {}) }
}

/**
 * v0.25.1 及以前，从素材盒拖进来的提示词写了两遍：正文一份，「要怎么改」那一栏又一份。那一栏现在是「叫没叫它写」的依据，
 * 留着会把创作者自己的提示词当成要求整篇换掉。两份还一字不差的清掉那一栏；差一个字、一个空格、一个空行都算改过，分不出哪句是他写的，不动。
 */
export function withoutDroppedPromptCopy<T extends Omit<GenerationCanvasNode, 'categoryId'>>(node: T): T {
  if (node.kind !== 'text' || node.meta?.source !== 'browser-asset' || !node.prompt) return node
  const body = parseRichText(node.contentJson)
  return body?.textBetween(0, body.content.size, '\n', '\n') === node.prompt.replace(/\r\n/g, '\n') ? { ...node, prompt: '' } : node
}

function colorTokenField(value: unknown): { colorToken?: string } {
  const token = normalizeGroupColorToken(value)
  return token ? { colorToken: token } : {}
}

export function normalizeStoreSnapshot(input: unknown): GenerationCanvasSnapshot {
  if (!input || typeof input !== 'object') {
    // 默认画布单一真相源：此前这里自持一份不带 categoryId 的 seedNodes 拷贝，
    // 是「新建项目触发 legacy 迁移」的又一入口（审计 A4）。
    return createDefaultGenerationCanvasSnapshot()
  }
  const raw = input as Record<string, unknown>
  const retiredNodeIds = new Set<string>()
  const unknownNodeIds = new Set<string>()
  const nodes = Array.isArray(raw.nodes)
    ? raw.nodes.flatMap((item): GenerationCanvasNode[] => {
        if (!item || typeof item !== 'object') return []
        const rawNode = item as Record<string, unknown>
        const rawId = typeof rawNode.id === 'string' ? rawNode.id.trim() : ''
        // 0.23.1 写过的分镜表 / Agent 分镜表节点：现行 schema 不认，读取时丢掉（镜头节点、方案不动，镜头在生成页列表里）。
        if (isRetiredShotTableNode(rawNode)) {
          if (rawId) retiredNodeIds.add(rawId)
          return []
        }
        // 切换门（2026-09-03）：老 scene3d 节点在加载时迁成 director（kind + meta.directorProject），之后与普通 director 节点无异
        const node = (() => {
          if (!isLegacyScene3DNode(rawNode)) return rawNode
          const migrated = migrateScene3DNode(rawNode, typeof rawNode.title === 'string' && rawNode.title ? rawNode.title : 'Scene 1')
          return { ...rawNode, kind: migrated.kind, meta: migrated.meta }
        })()
        const id = typeof node.id === 'string' ? node.id.trim() : ''
        const kind = isGenerationNodeKind(node.kind) ? node.kind : null
        const positionRaw = node.position && typeof node.position === 'object' ? node.position as Record<string, unknown> : {}
        const x = typeof positionRaw.x === 'number' && Number.isFinite(positionRaw.x) ? positionRaw.x : 0
        const y = typeof positionRaw.y === 'number' && Number.isFinite(positionRaw.y) ? positionRaw.y : 0
        if (!id || !kind) {
          if (id && !kind) unknownNodeIds.add(id)
          return []
        }
        const rawCategoryId = typeof node.categoryId === 'string' ? node.categoryId.trim() : undefined
        const categoryId = isCategoryId(rawCategoryId) ? rawCategoryId : undefined
        // `locked`：已撤掉的节点锁留在旧项目里的字段，读盘丢掉（旧锁住的节点就是普通节点）；
        // `resultStackOpen` / `resultStackSide` 是纯会话态，旧快照或历史文件带进来也一律摘除，重开默认收起。
        const { categoryId: _discardedCategoryId, locked: _discardedLegacyNodeLock, ...nodeWithoutCategoryId } = stripEphemeralNodeViewState(node)
        const normalizedNode: Omit<GenerationCanvasNode, 'categoryId'> = {
          ...(nodeWithoutCategoryId as Omit<GenerationCanvasNode, 'categoryId'>),
          id,
          kind,
          title: typeof node.title === 'string' ? node.title : id,
          position: { x, y },
          ...(kind === 'shot_table' ? { meta: normalizeShotTableMeta(node.meta) } : {}),
        }
        // 拆解的终态判定不在这里自己算一遍：`deconstructionLifecycle` 是唯一 owner，
        // 这里只是它的三条读路径之一（另两条是事件尾巴重放与外部图应用），
        // 且必须在**重放之后**再收敛一次——2026-09-10 那句只在这里收敛的 `running → idle`
        // 会被事件尾巴原样盖回去，等于没收敛（T-ED-06）。
        const convergedNode = convergeStuckMidFlightNode(migrateProductionPreviewResults(withoutDroppedPromptCopy(normalizedNode)))
        return [categoryId ? { ...convergedNode, categoryId } : convergedNode]
      })
    : []
  const nodeIds = new Set(nodes.map((node) => node.id))
  const usedEdgeIds = new Set<string>()
  const edges = Array.isArray(raw.edges)
    ? raw.edges.flatMap((item): GenerationCanvasEdge[] => {
        if (!item || typeof item !== 'object') return []
        const edge = item as Record<string, unknown>
        const id = typeof edge.id === 'string' ? edge.id.trim() : ''
        const source = typeof edge.source === 'string' ? edge.source.trim() : ''
        const target = typeof edge.target === 'string' ? edge.target.trim() : ''
        // 悬空边（端点不在 nodes 里、且不属于已退役分镜表或新版未知节点）原样保留在文档状态里，
        // 避免编辑其他健康卡保存时静默丢失原始连线；渲染投影层在内存里跳过并记去重告警。
        if (
          !id ||
          !source ||
          !target ||
          retiredNodeIds.has(source) ||
          retiredNodeIds.has(target) ||
          unknownNodeIds.has(source) ||
          unknownNodeIds.has(target)
        ) {
          return []
        }
        let uniqueId = id
        // 2026-08-07 之前 createEdgeId 只含 source+target，同两点多标签边会撞 id，
        // React key / 命中 / 改标签 / 断开都变得歧义。恢复时仅修复重复项，首条保持旧 id；
        // suffix 由快照顺序确定，同一快照多次恢复结果一致。
        if (usedEdgeIds.has(uniqueId)) {
          let suffix = typeof edge.order === 'number' && Number.isFinite(edge.order) ? edge.order : usedEdgeIds.size
          uniqueId = `${id}::${suffix}`
          while (usedEdgeIds.has(uniqueId)) {
            suffix += 1
            uniqueId = `${id}::${suffix}`
          }
        }
        usedEdgeIds.add(uniqueId)
        return [{ ...(edge as GenerationCanvasEdge), id: uniqueId, source, target }]
      })
    : []
  const selectedNodeIds = Array.isArray(raw.selectedNodeIds)
    ? raw.selectedNodeIds.filter((id): id is string => typeof id === 'string' && nodeIds.has(id))
    : []
  const parsedGroups = Array.isArray(raw.groups)
    ? raw.groups.flatMap((group): NodeGroup[] => {
        const parsed = nodeGroupSchema.safeParse(group)
        if (!parsed.success) return []
        const { colorToken, ...groupFields } = parsed.data
        return [{
          ...groupFields,
          // 旧 color（#3b82f6 之类）原样留在存档里但永不渲染；colorToken 只认合法 token 名，其余回到灰。
          ...colorTokenField(colorToken),
          nodeIds: Array.from(new Set(parsed.data.nodeIds.filter((id) => nodeIds.has(id)))),
        }]
      })
    : []
  // 旧组原地升级（2026-09-06 框工具第一档）：2026-09-06 之前建的组没有 `frameBounds`——
  // 那时框是成员包围盒算出来的一层皮，字段没人写也没人读。现在框的边界是真相之一，
  // 缺这个字段的组要按它**当时画布上本来就长的那个样子**补一次（同一份算式，见
  // model/canvasFrameBounds），否则升级当天所有旧组会集体跳一下。
  // 幂等：已有 bounds 的原样返回；成员一个都取不到的空组不硬造。补出的值随下次持久化落盘。
  const nodeRectById = new Map(nodes.map((node) => {
    const size = resolveNodeVisualSize(node)
    return [node.id, { x: node.position.x, y: node.position.y, width: size.width, height: size.height }] as const
  }))
  const groups = backfillGroupFrameBounds(parsedGroups, (nodeId) => nodeRectById.get(nodeId) ?? null)
  const workflowTemplates = Array.isArray(raw.workflowTemplates)
    ? raw.workflowTemplates.filter(isCanvasWorkflowTemplate).map(stripEphemeralTemplateViewState)
    : []
  return {
    nodes: convergeDeconstructionNodes(backfillShotIndexes(nodes).nodes),
    edges: normalizeParameterEdges(nodes, edges),
    groups,
    selectedNodeIds,
    workflowTemplates,
  }
}
