import { hasRealCharacterReferences, normalizeStoryboardAnchorDefaults, validateAnchorModelFit } from './storyboardAnchorPolicy'
import { getUndoJournalGeneration } from '../events/canvasPatchHistory'
import { captureCurrentProjectCanvasReadSurfaceBinding } from '../../project/projectCanvasReadSurface'
import { SurfacePortWireError } from '../../../../electron/shared/surfacePortBinding'
import { MODEL_NAME_CHECK_HINT } from '../../../../electron/shared/generationFailureCopy'
import type {
  BuiltinCanvasCategoryId,
  GenerationCanvasEdgeMode,
  GenerationNodeKind,
} from '../model/generationCanvasTypes'
import { CATEGORY_IDS } from '../model/generationCanvasTypes'
import { getDefaultCategoryForNodeKind, getGenerationNodeDefaultTitle } from '../model/generationNodeKinds'
import { ANCHOR_META_KEYS } from '../model/anchorBibleKeys'
import {
  generationCanvasTools,
  readGenerationCanvasSnapshot,
  type CreateGenerationNodeToolInput,
} from './generationCanvasTools'
import { plannedNodeIdentity } from '../../../../electron/shared/agentCapabilities/canvasWrite'
import { listAvailableModelsForAgent } from './availableModels'
import { isAgentConfigurableModel } from '../../../../electron/shared/agentCapabilities/availableModels'
import { getVendorPreference } from '../../api/vendorPreferenceApi'
import { buildModelEntryIndex, buildPlannedNodeMeta } from './plannedNodeMeta'
import { indexMaterializedNodes, materializationKey, readNodeInputStamp } from './materializationStamp'
import { withCanvasGestureContext, type CanvasGestureContext } from '../events/canvasGestureContext'
import { layoutPlannedNodes, layoutStoryboardNodes } from './trajectoryLayout'
import { resolveNodeVisualSize } from '../nodes/nodeSizing'
import { placeBlockInVisibleArea } from '../store/canvasVisibleArea'
import { arrangeStoryboardToTimeline } from './sendStoryboardToTimeline'
import { parseStoryboardPlan } from './storyboardPlanSchema'
import { withDefaultStoryboardAspect, type StoryboardPlan } from './storyboardPlan'
import { selectCompositionAspectRatio } from '../../timeline/composition'
import { storyboardPlanIssues } from '../../creation/storyboard/storyboardDesignSchema'
import type { StagingSpec, StagingCharacterSpec } from '../nodes/director/agent/stagingBuilder'
import type { CameraMoveSpec } from '../nodes/director/agent/cameraMoveBuilder'
import type { LegacySceneTemplate, ScenePropPlacement } from '../nodes/director/migration/legacySceneBuilders'
import type { CameraSpeed } from '../nodes/director/agent/cameraMoveVocab'
import { useWorkbenchStore } from '../../workbenchStore'
import { assertTurnCanWrite } from '../../ai/agentTurnLifecycle'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { isDirectorWriteOperation, type DirectorWriteInput } from '../../../../electron/shared/agentCapabilities/directorWrite'
import { registerCanvasToolClientId, resolveCanvasToolNodeId } from './clientIdRegistry'
import { previewStoryboardPatchShots, type StoryboardPatchShotsInput } from './storyboardPatchShots'
import { deliverAgentArtifactToAsset, isTextDeliverableFileType } from './deliverAgentArtifact'
import i18n from '../../../i18n'
export { resetClientIdRegistry, resolveCanvasToolNodeId } from './clientIdRegistry'

// 批量创建节点的布局由渲染层 derive，而不是信任 LLM 发来的像素坐标。
// 实现住在 trajectoryLayout（分层 + 避让 + 网格回退，步距由节点尺寸推导）。

/**
 * Single source of truth for turning an agent canvas tool call into a real
 * mutation against the renderer `generationCanvasTools` store. Returns the
 * structured result for the LLM; **throws** on failure / unknown tool (callers
 * map the throw to `{ ok: false, message }`).
 *
 * Used by BOTH the auto-execute path (`generationCanvasAgentClient`) and the
 * user-confirmed path (resident Agent approval) — there is no parallel
 * implementation anymore (P1). Tool execution does not depend on any panel
 * being mounted: the store + tools are global.
 */
/**
 * clientId(LLM 在 create_canvas_nodes 里自取的临时号,如 "n1")→ 真实节点 id 注册表。
 * 映射除了回给 LLM,渲染层必须自己留一份:后续 connect/set_prompt/delete 里 LLM
 * 仍会用 clientId 指代节点——曾因为只回不存,clientId 原样进了 store,落盘出
 * "n1→n2" 吊边(指向不存在的节点,连线静默丢失,评测 sb-001 抓出)。
 */
const EDGE_MODES: ReadonlySet<string> = new Set([
  'reference',
  'first_frame',
  'last_frame',
  'style_ref',
  'character_ref',
  'composition_ref',
])

/** LLM 给的边 mode 只认白名单内的值，非法值按通用参考处理（不抛、不静默改语义）。 */
function normalizeEdgeMode(raw: unknown): GenerationCanvasEdgeMode | undefined {
  return typeof raw === 'string' && EDGE_MODES.has(raw) ? (raw as GenerationCanvasEdgeMode) : undefined
}

/** create 携带边 / connect_canvas_edges 共用的边参数归一（clientId→真实 id + mode 白名单）。 */
function normalizePlannedEdges(
  rawEdges: unknown[],
): Array<{ source: string; target: string; mode?: GenerationCanvasEdgeMode; order?: number }> {
  return rawEdges
    .map((raw) => (raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}))
    .map((edge) => ({
      source: resolveNodeId(String(edge.sourceClientId || edge.source || '').trim()),
      target: resolveNodeId(String(edge.targetClientId || edge.target || '').trim()),
      ...(normalizeEdgeMode(edge.mode) ? { mode: normalizeEdgeMode(edge.mode) } : {}),
      ...(typeof edge.order === 'number' && Number.isFinite(edge.order) ? { order: edge.order } : {}),
    }))
    .filter((edge) => edge.source && edge.target)
}

/** S6-4 锁求值要把 LLM 口中的 clientId 翻译成真实节点 id 再查锁面(gate 调用方用)。 */
function resolveNodeId(id: string): string {
  return resolveCanvasToolNodeId(id)
}

/**
 * 词表外逃生口的共同降级动作：把一条自由文本「电影术语指令」追加进目标节点 prompt。
 * 不渲染 3D 参考——意图→3D 几何无解，故老实把它写进模型的文字通道由模型解释。
 * 用 meta 标志(metaFlagKey)幂等去重：同一节点重复降级不重复追加同一指令。
 * 返回 { applied, alreadyApplied, found } 供执行器写诚实回执。
 */
function appendDirectiveToNodePrompt(
  nodeId: string,
  label: string,
  directive: string,
  metaFlagKey: string,
  inCtx: <T>(fn: () => T) => T,
): { found: boolean; applied: boolean; alreadyApplied: boolean } {
  const existing = readGenerationCanvasSnapshot().nodes.find((node) => node.id === nodeId)
  if (!existing) return { found: false, applied: false, alreadyApplied: false }
  const meta = (existing.meta ?? {}) as Record<string, unknown>
  if (meta[metaFlagKey] === directive) {
    return { found: true, applied: false, alreadyApplied: true } // 同指令已写过 → 幂等不重复追加
  }
  const base = typeof existing.prompt === 'string' ? existing.prompt : ''
  const line = `${label}：${directive}`
  const nextPrompt = base.trim() ? `${base}\n${line}` : line
  inCtx(() => {
    generationCanvasTools.update_node_prompt(nodeId, nextPrompt)
    useGenerationCanvasStore.getState().updateNode(nodeId, { meta: { ...meta, [metaFlagKey]: directive } })
  })
  return { found: true, applied: true, alreadyApplied: false }
}

const strValue = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined

/** 灰模布景字段（sceneTemplate + props）容错提取——站位/运镜两工具共用（P4）。 */
function parseSceneBackdrop(record: Record<string, unknown>): {
  sceneTemplate?: LegacySceneTemplate
  props?: ScenePropPlacement[]
} {
  const rawProps = Array.isArray(record.props) ? record.props : []
  const props: ScenePropPlacement[] = rawProps
    .map((raw) => (raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}))
    .flatMap((p) => {
      const kind = strValue(p.kind)
      if (!kind) return []
      const pos =
        Array.isArray(p.position) &&
        p.position.length >= 2 &&
        typeof p.position[0] === 'number' &&
        typeof p.position[1] === 'number'
          ? ([p.position[0], p.position[1]] as [number, number])
          : undefined
      return [
        {
          kind: kind as ScenePropPlacement['kind'],
          position: pos,
          rotationY: typeof p.rotationY === 'number' ? p.rotationY : undefined,
          scale: typeof p.scale === 'number' ? p.scale : undefined,
        },
      ]
    })
  return {
    sceneTemplate: strValue(record.sceneTemplate) as LegacySceneTemplate | undefined,
    props: props.length > 0 ? props : undefined,
  }
}

/** create_staging_reference 的参数 → StagingSpec（容错提取；非法枚举值由 builder 兜默认）。导出供单测。 */
export function parseStagingSpec(record: Record<string, unknown>): StagingSpec {
  const str = strValue
  const rawChars = Array.isArray(record.characters) ? record.characters : []
  const characters: StagingCharacterSpec[] = rawChars
    .map((raw) => (raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}))
    .map((c) => ({
      name: str(c.name),
      pose: str(c.pose),
      facing: str(c.facing) as StagingCharacterSpec['facing'],
    }))
  if (characters.length === 0) characters.push({})
  const cameraRaw =
    record.camera && typeof record.camera === 'object' ? (record.camera as Record<string, unknown>) : null
  const crowdRaw = record.crowd && typeof record.crowd === 'object' ? (record.crowd as Record<string, unknown>) : null
  const backdrop = parseSceneBackdrop(record)
  return {
    characters,
    layout: str(record.layout) as StagingSpec['layout'],
    camera: cameraRaw
      ? {
          angle: str(cameraRaw.angle) as NonNullable<StagingSpec['camera']>['angle'],
          height: str(cameraRaw.height) as NonNullable<StagingSpec['camera']>['height'],
          shot: str(cameraRaw.shot) as NonNullable<StagingSpec['camera']>['shot'],
        }
      : undefined,
    environment: str(record.environment) as StagingSpec['environment'],
    crowd:
      crowdRaw && typeof crowdRaw.rows === 'number' && typeof crowdRaw.columns === 'number'
        ? { rows: crowdRaw.rows, columns: crowdRaw.columns }
        : undefined,
    sceneTemplate: backdrop.sceneTemplate,
    props: backdrop.props,
  }
}

/** create_camera_move 的参数 → 容错提取（词表外逃生口：move 现为可选，新增 customMove）。
 *  move 在则走精确 3D 渲染路；只有 customMove 则降级成视频 prompt 指令（不渲）。
 *  导出供单测；进程隔离故不复用后端 Zod（与 parseStagingSpec 同例）。 */
export function parseCameraMoveSpec(record: Record<string, unknown>): {
  move?: CameraMoveSpec['move']
  speed?: CameraMoveSpec['speed']
  shot?: CameraMoveSpec['shot']
  subjectPose?: string
  customMove?: string
  sceneTemplate?: LegacySceneTemplate
  props?: ScenePropPlacement[]
} {
  const str = strValue
  const backdrop = parseSceneBackdrop(record)
  const customMove = str(record.customMove)
  return {
    // customMove is the explicit escape hatch for an out-of-vocab intent. Some models retain
    // a stale enum from the previous turn; never let that stale value override the new intent.
    move: customMove ? undefined : (str(record.move) as CameraMoveSpec['move'] | undefined),
    speed: str(record.speed) as CameraMoveSpec['speed'],
    shot: str(record.shot) as CameraMoveSpec['shot'],
    subjectPose: str(record.subjectPose),
    customMove,
    sceneTemplate: backdrop.sceneTemplate,
    props: backdrop.props,
  }
}

/**
 * Agent 新写进方案的模型名换成目录里的标准身份；认不出的整份退回（字段位置 + 可选的几个）。
 * 原稿里已有的（用户选过、现在停用了）照旧留着。
 */
async function resolvePlanModelNames(plan: StoryboardPlan, previous?: StoryboardPlan): Promise<StoryboardPlan> {
  type Ref = { modelKey?: string; modelVendor?: string; modeId?: string }
  const identityOf = (ref: Ref) => JSON.stringify([ref.modelKey ?? '', ref.modelVendor ?? ''])
  const refs = (value?: StoryboardPlan): Ref[] => [...(value?.anchors ?? []), ...(value?.shots ?? []), ...(value?.shots.map((shot) => shot.keyframe) ?? [])]
    .filter((ref): ref is NonNullable<typeof ref> => Boolean(ref?.modelKey))
  const kept = new Set(refs(previous).map(identityOf))
  if (refs(plan).every((ref) => kept.has(identityOf(ref)))) return plan
  const models = await listAvailableModelsForAgent()
  const resolved = <T extends Ref>(ref: T, path: string): T => {
    if (!ref.modelKey || kept.has(identityOf(ref))) return ref
    // 只写了模型 id、没说哪家，id 本身一字不差：留着「没点名哪家」，发送时按用户的供应商顺序挑。
    if (!ref.modelVendor && models.some((model) => model.modelId === ref.modelKey)) return ref
    try {
      const identity = plannedNodeIdentity(models, ref.modelKey, ref.modelVendor)
      return { ...ref, modelKey: identity.modelKey, modelVendor: identity.vendor, ...(identity.modeId && !ref.modeId ? { modeId: identity.modeId } : {}) }
    } catch (error) {
      const allowed = (error as { details?: { allowedValues?: readonly string[] } }).details?.allowedValues ?? []
      // 只带字段位置和目录里的名字，不回放对方写来的字。
      throw new SurfacePortWireError('capability_input_invalid', undefined, `${path}.modelKey: unknown model name. ${allowed.length
        ? `Use one of: ${allowed.join(', ')}.` : `${MODEL_NAME_CHECK_HINT.en}.`}`)
    }
  }
  return {
    ...plan,
    anchors: plan.anchors.map((anchor, index) => resolved(anchor, `anchors.${index}`)),
    shots: plan.shots.map((shot, index) => {
      const next = resolved(shot, `shots.${index}`)
      return shot.keyframe ? { ...next, keyframe: resolved(shot.keyframe, `shots.${index}.keyframe`) } : next
    }),
  }
}

/**
 * store 的写入口拒收一份存不下的方案时，Agent 要的是「哪个字段、要什么」（不是「目标已不存在」）。
 * 判官只有 store 写入口；这里只在它拒收后把同一份校验的字段路径随 `capability_input_invalid` 送给模型。
 */
function throwIfPlanNotWritable(plan: StoryboardPlan): void {
  const issues = storyboardPlanIssues(plan)
  if (issues.length) throw new SurfacePortWireError('capability_input_invalid', undefined, issues.map((issue) => `${issue.path} ${issue.problem}`).join('; '))
}

export async function applyCanvasToolCall(
  toolName: string,
  args: unknown,
  gesture?: CanvasGestureContext,
  canWrite?: () => boolean,
  documentId?: string,
  storyboardId?: string,
  assertTargetCurrent?: () => Promise<void>,
): Promise<unknown> {
  const assertWritable = () => {
    if (canWrite) assertTurnCanWrite(canWrite)
  }
  assertWritable()
  // Capture before any model lookup/dynamic import awaits. IO never retargets
  // itself to whatever project happens to be active when the await completes.
  const artifactBinding = captureCurrentProjectCanvasReadSurfaceBinding()?.binding
  const record = args && typeof args === 'object' ? (args as Record<string, unknown>) : {}
  // MCP's public entry is canonical; the semantic operation lives in args.
  // Do not add the retired bare `patch_shots` name back to the public alias
  // surface just to make this renderer branch reachable.
  const operation = toolName === 'nomi_canvas_plan' || toolName === 'nomi_canvas_edit'
    ? typeof record.operation === 'string' ? record.operation : toolName
    : toolName
  // S6-2:提议事务把手势上下文传进来,store 变更段(纯同步)包在上下文里——途经 action
  // 发出的画布事件统一携带 source:'agent'+txnId/proposalId。只包同步段,await 间隙不持有
  // (异步持有会让并行的用户手势串台,见 canvasGestureContext 纪律)。
  const inCtx = <T>(fn: () => T): T => {
    assertWritable()
    return gesture ? withCanvasGestureContext(gesture, fn) : fn()
  }

  // 3D-BOX（director.write）：领域执行体住导演台目录，这里只认路。
  // 入参在进来之前已经按**同一个 schema** 校验过（`canvasWriteTarget.ts` 交给 `applyProposalBatch` 的就是
  // `parsed.data`），这里不再校验第二次（2026-11-07）。原来那一道失败只抛一句「参数无效」，把 Zod 说的字段全吞了；
  // 而它对自己的输出恒等，本来就失败不了。等价证明：`applyCanvasToolCall.singleParse.test.ts`。
  if (isDirectorWriteOperation(operation)) {
    const { applyDirectorWrite } = await import('../nodes/director/agent/applyDirectorWrite')
    assertWritable()
    return applyDirectorWrite(record as DirectorWriteInput, { inCtx, resolveNodeId, ...(gesture?.proposalId ? { proposalId: gesture.proposalId } : {}) })
  }

  if (toolName === 'nomi_canvas_plan' && operation === 'patch_shots') {
    const store = useWorkbenchStore.getState()
    const targetDocumentId = documentId ?? store.activeDocumentId
    const targetDesign = store.storyboardDesignsByDocumentId[targetDocumentId]?.find((item) => item.id === (storyboardId ?? store.activeStoryboardId))
      ?? store.storyboardDesignsByDocumentId[targetDocumentId]?.[0]
    if (!targetDesign?.plan) {
      throw Object.assign(new Error('Generate a storyboard plan for this document before editing shots.'), {
        code: 'capability_target_stale',
      })
    }
    // 同上：已按同一个 schema 校验过，`operation === 'patch_shots'` 由上面的分支条件保证。
    const preview = previewStoryboardPatchShots(targetDesign.plan, record as StoryboardPatchShotsInput)
    const nextPlan = await resolvePlanModelNames(preview.nextPlan, targetDesign.plan)
    const targetStoryboardId = storyboardId
      ?? store.activeStoryboardId
      ?? store.storyboardDesignsByDocumentId[targetDocumentId]?.[0]?.id
    const updatedDesign = inCtx(() => store.setStoryboardPlan(
      nextPlan,
      targetDocumentId,
      targetStoryboardId,
      true,
      false,
    ))
    if (!updatedDesign) {
      throwIfPlanNotWritable(nextPlan)
      throw Object.assign(new Error('The target storyboard plan no longer exists. No edits were applied.'), { code: 'capability_target_stale' })
    }
    return {
      status: 'applied',
      documentId: targetDocumentId,
      storyboardDesignId: updatedDesign.id,
      changedShotIndexes: preview.changedShotIndexes,
      changedFields: preview.changedFields,
      anchorIssues: preview.anchorIssues,
      message: `已修改第 ${preview.changedShotIndexes.join('、')} 镜：${preview.changedFields.join('、')}。${preview.anchorIssues.map(issue => issue.correction).join('\n')}`,
    } as StoryboardPlanApplicationResult & { changedShotIndexes: number[]; changedFields: string[] }
  }

  if (operation === 'propose_storyboard_plan') {
    // 规划写入唯一 owner 并同步表节点投影；不生成媒体。间接画布写也继承本提议的上下文。
    // 校验失败 throw → 调用方映射成 tool error,回喂 LLM 自我修正(与 gate deny 同语义)。
    const before = useWorkbenchStore.getState()
    const targetDocumentId = documentId ?? before.activeDocumentId
    const sourceDocument = before.workbenchDocuments.find(document => document.id === targetDocumentId)
    const sourceDesign = storyboardId ? before.storyboardDesignsByDocumentId[targetDocumentId]?.find(design => design.id === storyboardId) : undefined
    const canvasGeneration = getUndoJournalGeneration()
    // The command discriminator belongs to this boundary, not author content.
    const { operation: _operation, ...authorPlan } = record
    const parsedPlan = await resolvePlanModelNames(parseStoryboardPlan(authorPlan), sourceDesign?.plan)
    const plan = hasRealCharacterReferences(parsedPlan)
      ? normalizeStoryboardAnchorDefaults(parsedPlan, (await listAvailableModelsForAgent()).filter(isAgentConfigurableModel), (await getVendorPreference()).orderedVendorKeys)
      : parsedPlan
    const store = useWorkbenchStore.getState()
    const currentDocument = store.workbenchDocuments.find(document => document.id === targetDocumentId)
    const currentDesign = storyboardId ? store.storyboardDesignsByDocumentId[targetDocumentId]?.find(design => design.id === storyboardId) : undefined
    if (getUndoJournalGeneration() !== canvasGeneration
      || (currentDocument && currentDocument !== sourceDocument)
      || (currentDesign && currentDesign !== sourceDesign)) {
      throw new SurfacePortWireError('capability_target_stale')
    }
    if (!store.workbenchDocuments.some((document) => document.id === targetDocumentId)) {
      return {
        status: 'obsolete',
        documentId: targetDocumentId,
        ...(storyboardId ? { storyboardDesignId: storyboardId } : {}),
        message: '目标原稿已不存在，未应用迟到的规划结果。',
      } satisfies StoryboardPlanApplicationResult
    }
    const planToStore = storyboardId ? plan : withDefaultStoryboardAspect(plan, selectCompositionAspectRatio(store))
    const design = inCtx(() => store.setStoryboardPlan(planToStore, targetDocumentId, storyboardId, true, storyboardId ? false : 'agent'))
    if (!design) {
      throwIfPlanNotWritable(plan)
      return {
        status: 'obsolete',
        documentId: targetDocumentId,
        ...(storyboardId ? { storyboardDesignId: storyboardId } : {}),
        message: '目标分镜已不存在，未应用迟到的规划结果。',
      } satisfies StoryboardPlanApplicationResult
    }
    return {
      status: 'applied',
      documentId: targetDocumentId,
      storyboardDesignId: design.id,
      anchorIssues: validateAnchorModelFit(plan),
      message: `已生成分镜方案「${plan.title || '未命名'}」：${plan.anchors.length} 个锚 · ${plan.shots.length} 个镜头，已存进创作页左栏原稿下的方案列表，**没有替用户打开**——请在回话里告诉用户到那里点开审阅/修改，之后在行内或底部批量生成。${validateAnchorModelFit(plan).map(issue => issue.correction).join('\n')}`,
    } satisfies StoryboardPlanApplicationResult
  }

  if (operation === 'create_canvas_nodes') {
    const nodes = Array.isArray(record.nodes) ? record.nodes : []
    // Resolve every public model name before the first mutation. Internal storyboard
    // materialization already carries catalog keys and uses the same metadata builder.
    const needsModels = nodes.some(node => typeof node?.model === 'string' || typeof node?.modelKey === 'string')
    const models = needsModels ? await listAvailableModelsForAgent() : []
    const requested = nodes.map(node => typeof node?.model === 'string'
      ? { ...node, ...plannedNodeIdentity(models.filter(isAgentConfigurableModel), node.model), ...(node.modeId && { modeId: node.modeId }) } : node)
    const entryByKey = buildModelEntryIndex(models, needsModels ? (await getVendorPreference()).orderedVendorKeys : [])
    if (assertTargetCurrent) await assertTargetCurrent()
    assertWritable()
    // 幂等（判据的唯一 owner 在这条写边界，不在调用方）：带物化章的节点，章已经在画布上就**不再建
    // 第二个**，直接把已有节点 id 回给调用方并登记进 clientId 注册表（后续连边/set_prompt 照样指得到）。
    // 此前 capabilityApplyHandler 与 multiShotCanvasLanding 各自手写了一份同样的去重（P1 违规）：
    // 多一个落地入口就多一份实现，而任何一份漏了，用户看到的就是 agent 重试堆出的重复节点。
    const stampIndex = indexMaterializedNodes(readGenerationCanvasSnapshot().nodes)
    const reusedByClientId: Record<string, string> = {}
    const requestedAnchorCount = typeof record.anchorCount === 'number' ? record.anchorCount : null
    let retainedAnchorCount = 0
    const incoming = requested.filter((raw, index) => {
      const stamp = readNodeInputStamp(raw)
      const existingNodeId = stamp ? stampIndex.get(materializationKey(stamp)) : undefined
      if (stamp && existingNodeId) {
        reusedByClientId[stamp.clientId] = existingNodeId
        registerCanvasToolClientId(stamp.clientId, existingNodeId)
        const clientId = typeof (raw as Record<string, unknown>)?.clientId === 'string'
          ? ((raw as Record<string, unknown>).clientId as string)
          : ''
        if (clientId && clientId !== stamp.clientId) {
          reusedByClientId[clientId] = existingNodeId
          registerCanvasToolClientId(clientId, existingNodeId)
        }
        return false
      }
      // anchorCount 说的是「入参前 N 个是锚」。丢掉已存在的节点后，锚数必须跟着重算，
      // 否则布局会把镜头当成锚排在参考行里。
      if (requestedAnchorCount !== null && index < requestedAnchorCount) retainedAnchorCount += 1
      return true
    })
    const total = incoming.length
    // T4 轨迹分层布局：层由 kind 推导（参考/关键帧/视频三列），原点避让画布已有节点
    // 包围盒（修审计 bug D）；单层/不可推导退网格（同样避让）。忽略 LLM 像素坐标。
    const plannedKinds = incoming.map((raw) => {
      const node = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
      return (typeof node.kind === 'string' ? node.kind : 'image') as GenerationNodeKind
    })
    // 分镜方案落画布（storyboardPlanToCreateNodesArgs 给 anchorCount）→ 参考行在上 + 镜头折行网格；
    // 其余（agent 直接建卡）→ 原轨迹分层布局。两者都从已有节点包围盒下方起、不压旧内容。
    // 整批强制分类（分镜方案落画布用，用户拍板 A）：角色/场景/镜头落进同一分类，参考边
    // 同屏可见可连。仅程序化调用方（storyboardPlanToCreateNodesArgs）会设；agent 直接建卡
    // 不带 → 走 kind 默认。只认白名单分类，挡住脏值把节点丢进不存在的分类而消失。
    const groupCategoryId =
      typeof record.groupCategoryId === 'string' && (CATEGORY_IDS as readonly string[]).includes(record.groupCategoryId)
        ? (record.groupCategoryId as BuiltinCanvasCategoryId)
        : null
    const existingCanvasNodes = readGenerationCanvasSnapshot().nodes
    const storyboardAnchorCount = requestedAnchorCount === null ? null : retainedAnchorCount
    const plannedLayout =
      storyboardAnchorCount !== null
        ? layoutStoryboardNodes(plannedKinds, storyboardAnchorCount, existingCanvasNodes)
        : layoutPlannedNodes(plannedKinds, existingCanvasNodes)
    // 整批尽量搬进用户此刻看得见的地方（块内相对位置不动）：以前整批落在「全部已有内容下方」、再请求
    // 适应全图把画布挪过去——那一挪就是「闪一下、找不到」（2026-09-25）。装不下或会压到已有节点就留在
    // 原处，由画布边缘提示指路。只在整批落同一个分类时搬（跨分类的批次各分类视口不同，没有同一个「可见区」）。
    const plannedCategories = new Set(plannedKinds.map((kind) => groupCategoryId ?? getDefaultCategoryForNodeKind(kind)))
    const layout = plannedCategories.size === 1
      ? (() => {
          const categoryId = [...plannedCategories][0]
          const sizes = plannedKinds.map((kind) => resolveNodeVisualSize({ kind } as Parameters<typeof resolveNodeVisualSize>[0]))
          const occupied = existingCanvasNodes
            .filter((node) => (node.categoryId || 'shots') === categoryId && node.position)
            .map((node) => ({ ...node.position!, ...resolveNodeVisualSize(node) }))
          return placeBlockInVisibleArea(categoryId, plannedLayout.map((point, index) => ({ ...point, ...sizes[index], kind: plannedKinds[index] })), occupied)
        })()
      : plannedLayout
    // agent-artifact 交付：Agent 手写的内容必须先落盘为项目资产（nomi-local://）才能建节点——
    // 节点不塞内联源码（meta.artifact.url 引用资产文件）。落盘是纯 IO，先全部完成再进 store 事务，
    // 任一失败即整批中止（一个计划一次意志；不建「指向不存在文件」的半截节点）。
    const artifactUrlByInputIndex = new Map<number, { fileType: string; url: string }>()
    for (const [index, raw] of incoming.entries()) {
      const node = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
      if (node.kind !== 'agent-artifact') continue
      const artifact = node.artifact && typeof node.artifact === 'object' ? (node.artifact as Record<string, unknown>) : {}
      const fileType = typeof artifact.fileType === 'string' ? artifact.fileType : ''
      const content = typeof artifact.content === 'string' ? artifact.content : ''
      const clientId = typeof node.clientId === 'string' ? node.clientId : ''
      const title = typeof node.title === 'string' ? node.title : ''
      const name = title || clientId || i18n.t('runtime.nodeRegistry.agent-artifact.untitled')
      if (!isTextDeliverableFileType(fileType) || !content.trim()) {
        throw new Error(i18n.t('runtime.nodeRegistry.agent-artifact.missingContent', { name, fileType: fileType || '—' }))
      }
      assertWritable()
      if (!artifactBinding) throw Object.assign(new Error('project_identity_unavailable'), { code: 'project_identity_unavailable' })
      const delivered = await deliverAgentArtifactToAsset({ fileType, content, title }, {
        binding: artifactBinding,
        assertCurrent: assertWritable,
      })
      assertWritable()
      if (!delivered.ok) {
        throw new SurfacePortWireError(delivered.failure.code, delivered.failure.reason)
      }
      artifactUrlByInputIndex.set(index, { fileType, url: delivered.url })
    }
    const inputs: CreateGenerationNodeToolInput[] = incoming.map((raw, index) => {
      const node = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
      const kind = plannedKinds[index]
      const positionRecord =
        node.position && typeof node.position === 'object' ? (node.position as Record<string, unknown>) : null
      const plannedMeta = buildPlannedNodeMeta(node, entryByKey)
      // 参考卡身份透传（分镜方案的角色/场景/道具锚）→ node.meta.referenceSheet，编号分配处据此跳过。
      // 首帧图身份同机制 → node.meta.storyboardKeyframe：创建时不领号，随后共用所属视频的镜号（见下）。
      // W2 圣经：static/dynamic 特征也透传进 meta（键名走 anchorBibleKeys 单一常量，防 GUI/headless 漂移）——
      // 身份轴对照读 meta.staticFeatures、冻结门/交付可显示；passthrough schema 自动持久化，零 schema 改动。
      const staticFeatures =
        typeof node.staticFeatures === 'string' && node.staticFeatures.trim() ? node.staticFeatures.trim() : ''
      const dynamicFeatures =
        typeof node.dynamicFeatures === 'string' && node.dynamicFeatures.trim() ? node.dynamicFeatures.trim() : ''
      const identityMarks = {
        ...(node.referenceSheet === true ? { referenceSheet: true } : {}),
        ...(node.storyboardKeyframe === true ? { storyboardKeyframe: true } : {}),
        ...(staticFeatures ? { [ANCHOR_META_KEYS.staticFeatures]: staticFeatures } : {}),
        ...(dynamicFeatures ? { [ANCHOR_META_KEYS.dynamicFeatures]: dynamicFeatures } : {}),
      }
      // StoryboardPlan supplies structured provenance/shot-language under `metadata`.
      // Keep this as a single generic passthrough so plan fields survive in the real
      // canvas node (not only in the prompt); identity marks remain the authoritative
      // values for their reserved keys.
      const structuredMetadata =
        node.metadata && typeof node.metadata === 'object' && !Array.isArray(node.metadata)
          ? (node.metadata as Record<string, unknown>)
          : undefined
      const meta =
        structuredMetadata || Object.keys(identityMarks).length
          ? { ...(plannedMeta ?? {}), ...(structuredMetadata ?? {}), ...identityMarks }
          : plannedMeta
      // 单节点：尊重 agent 指定位置（增量添加可能要贴近某节点），否则同走避让布局。
      const position =
        total > 1
          ? layout[index]
          : {
              x: typeof positionRecord?.x === 'number' ? positionRecord.x : layout[index].x,
              y: typeof positionRecord?.y === 'number' ? positionRecord.y : layout[index].y,
            }
      // agent-artifact：不走模型/生成 meta，meta.artifact = 落盘资产引用（内容已在上面 deliver 阶段落盘）。
      // 标题由 agent 给（手艺产物的名字就是用户在画布上看到的）；无 prompt（不调模型）。
      if (kind === 'agent-artifact') {
        const clientId = typeof node.clientId === 'string' ? node.clientId : ''
        const artifact = artifactUrlByInputIndex.get(index)
        if (!artifact) {
          throw new Error(i18n.t('runtime.nodeRegistry.agent-artifact.deliverFailed', {
            name: clientId || i18n.t('runtime.nodeRegistry.agent-artifact.untitled'),
            reason: 'no-delivered-asset',
          }))
        }
        return {
          kind,
          categoryId: groupCategoryId ?? getDefaultCategoryForNodeKind(kind),
          title: typeof node.title === 'string' && node.title.trim()
            ? node.title.trim()
            : i18n.t('runtime.nodeRegistry.agent-artifact.indexedTitle', { index: index + 1 }),
          position,
          ...(total > 1 ? { exactPosition: true } : {}),
          meta: { artifact: { fileType: artifact.fileType, url: artifact.url } },
        }
      }
      return {
        kind,
        // groupCategoryId 在则整批落同一分类（分镜方案：角色/场景/镜头落在一起）；否则按 kind
        // 归类（镜头→分镜、角色→cast、场景→scene）。character/scene kind 不参与 shotIndex，
        // 故落进 shots 也不抢「镜头 N」编号（见 model/shotNumbering.ts）。
        categoryId: groupCategoryId ?? getDefaultCategoryForNodeKind(kind),
        title:
          typeof node.title === 'string' && node.title.trim()
            ? node.title.trim()
            : `${getGenerationNodeDefaultTitle(kind)} ${index + 1}`,
        prompt: typeof node.prompt === 'string' ? node.prompt : '',
        position,
        ...(total > 1 ? { exactPosition: true } : {}),
        ...(meta ? { meta } : {}),
      }
    })
    assertWritable()
    const created = inputs.length > 0 ? inCtx(() => generationCanvasTools.create_nodes(inputs)) : []
    // 复用的（本次没建、章已在画布上的）先进映射，再让本次真建的覆盖同名键。
    const clientIdToNodeId: Record<string, string> = { ...reusedByClientId }
    incoming.forEach((raw, index) => {
      const node = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
      const clientId = typeof node.clientId === 'string' ? node.clientId : ''
      if (clientId && created[index]) {
        clientIdToNodeId[clientId] = created[index].id
        registerCanvasToolClientId(clientId, created[index].id)
      }
    })
    // 节点和边是一个计划、一次批准、一次落地（不许把连边拆成第二次审批——用户拍板）。
    // 边在节点注册进 registry 之后解析，clientId / 真实 id 混用都能落对。
    const rawPlanEdges = Array.isArray(record.edges) ? record.edges : []
    let connectedCount = 0
    let skippedEdges: unknown[] = []
    if (rawPlanEdges.length) {
      const outcome = inCtx(() => generationCanvasTools.connect_nodes(normalizePlannedEdges(rawPlanEdges)))
      connectedCount = outcome.connected
      skippedEdges = outcome.skipped
    }
    // 首帧号由共享身份投影沿 first_frame 边读取视频 owner，不复制第二份编号。
    // 建完**不挪画布、不切分类**（2026-09-25 用户拍板「程序不再主动平移 / 缩放画布」）：以前这里批量请求
    // 适应全图、单节点派发聚焦事件（放大到 ≥100% 再居中），和付费卡落地那次适应全图叠在一起就是「闪一下」。
    // 落在屏外 / 别的分类的新节点由画布边缘提示（CanvasArrivalHint）指路，点它才过去。
    return {
      createdNodeIds: created.map((node) => node.id),
      clientIdToNodeId,
      ...(rawPlanEdges.length ? { connectedCount } : {}),
      ...(skippedEdges.length > 0 ? { skippedEdges } : {}),
    }
  }

  if (operation === 'create_staging_reference') {
    const rawShot = typeof record.shotClientId === 'string' ? record.shotClientId.trim() : ''
    const targetNodeId = rawShot ? resolveNodeId(rawShot) : undefined
    const rawChars = Array.isArray(record.characters) ? record.characters : []
    const customBlocking = typeof record.customBlocking === 'string' ? record.customBlocking.trim() : ''

    // 词表外逃生口：没有词表角色、只给了 customBlocking → 不渲站位图，把构图意图
    // 当指令追加进目标「关键帧图片节点」prompt（composition 文字通道，模型自己解；精度略低但不硬塞错词）。
    if (rawChars.length === 0 && customBlocking) {
      if (!targetNodeId) {
        throw new Error('customBlocking requires shotClientId to identify the shot’s keyframe image node.')
      }
      const outcome = appendDirectiveToNodePrompt(targetNodeId, '构图', customBlocking, 'stagingPromptApplied', inCtx)
      if (!outcome.found) throw new Error('node_not_found:customBlocking target node does not exist')
      return {
        stagingNodeId: null,
        targetNodeId,
        degraded: true,
        message: outcome.alreadyApplied
          ? `该构图指令已写入镜头关键帧 prompt（词表外，prompt 引导，未渲精确站位图）。`
          : `站位意图不在词表内，已用 prompt 引导：把构图指令写进镜头关键帧 prompt（未渲精确站位图，保真度低于 3D 站位参考）。`,
      }
    }

    // 站位参考：词汇 spec → 导演台工程 → 建 director 节点(带 stagingAutoCapture)。
    // 常驻 StagingCaptureHost 扫到标志就离屏出图，再经 attachStagingReference 接目标镜头（director/agent）。
    // 接不接得上由同一个判据预判（stagingAttachForTarget），回执照它说：目标只吃文字时不许再说「连到镜头」。
    const spec = parseStagingSpec(record)
    const { createStagingReferenceNode, stagingAttachReceipt } = await import('../nodes/director/agent/createStagingReferenceNode')
    const { stagingNodeId, issues: stagingIssues, attach } = createStagingReferenceNode({ spec, targetNodeId, inCtx })
    const receipt = stagingAttachReceipt(attach)
    const cam = spec.camera ?? {}
    return {
      stagingNodeId,
      targetNodeId: targetNodeId ?? null,
      degraded: receipt.degraded,
      message: `已创建站位参考（${spec.characters.length} 角色 · ${spec.layout ?? '自动'} 站位 · ${cam.angle ?? 'three-quarter'}/${cam.height ?? 'eye'}/${cam.shot ?? 'medium'}）。正在离屏渲染出图${receipt.clause}。${stagingIssues.length ? ' ⚠️ ' + stagingIssues.join('；') : ''}`,
    }
  }

  if (operation === 'create_camera_move') {
    const parsed = parseCameraMoveSpec(record)
    const rawShot = typeof record.shotClientId === 'string' ? record.shotClientId.trim() : ''
    const targetNodeId = rawShot ? resolveNodeId(rawShot) : undefined

    // move 与 customMove 都没有 → 明确报错让 LLM 二选一（不静默兜 push_in 硬塞一个运镜）。
    if (!parsed.move && !parsed.customMove) {
      throw new Error('create_camera_move requires either a supported move or a free-text customMove.')
    }
    // 词表外逃生口：只有 customMove → 不渲运镜小片，把运镜意图当电影术语指令追加进
    // 目标「视频节点」prompt（i2v 文字通道，模型自己解；精度略低但不硬塞错的 enum）。
    if (!parsed.move && parsed.customMove) {
      if (!targetNodeId) {
        throw new Error('customMove requires shotClientId to identify the shot’s video node.')
      }
      const outcome = appendDirectiveToNodePrompt(
        targetNodeId,
        '镜头运动',
        parsed.customMove,
        'cameraMovePromptApplied',
        inCtx,
      )
      if (!outcome.found) throw new Error('node_not_found:customMove target node does not exist')
      return {
        cameraMoveNodeId: null,
        targetNodeId,
        degraded: true,
        message: outcome.alreadyApplied
          ? `该运镜指令已写入镜头视频 prompt（词表外，prompt 引导，未渲精确运镜参考）。`
          : `运镜意图不在词表内，已用 prompt 引导：把运镜指令写进镜头视频 prompt（未渲精确运镜参考，保真度低于 3D 运镜小片）。`,
      }
    }

    // 运镜参考:词汇 spec → 含相机轨迹的 3D 场景 → 迁成导演台工程 → 建 director 节点(带 cameraMoveAutoCapture)。
    // 节点挂载时常驻 Host(CameraMoveCaptureHost)离屏沿轨迹采帧拼 mp4 + 喂目标镜头视频参考(S3)。
    // 这里只建节点 + 打标志,不渲(S2 Host 异步出片),与 staging 执行结构对称。
    // 建节点 + 标志的实现住 createCameraMoveReferenceNode(单一真相源),fps/frameCount/move 不变量只在那里算
    // (视频节点上的手动运镜控件 2026-09-12 已删,现在只有这一个调用方)。
    const spec: CameraMoveSpec = {
      move: parsed.move ?? 'push_in',
      speed: parsed.speed,
      shot: parsed.shot,
      subjectPose: parsed.subjectPose,
      sceneTemplate: parsed.sceneTemplate,
      props: parsed.props,
    }
    const [{ createCameraMoveReferenceNode }, { CAMERA_SPEED_DURATION, CAMERA_MOVE_LABEL }] = await Promise.all([
      import('../nodes/director/agent/createCameraMoveReferenceNode'),
      import('../nodes/director/agent/cameraMoveVocab'),
    ])
    const speed: CameraSpeed = spec.speed ?? 'medium'
    const { cameraMoveNodeId } = createCameraMoveReferenceNode({ spec, targetNodeId, inCtx })
    return {
      cameraMoveNodeId,
      targetNodeId: targetNodeId ?? null,
      message: `已创建运镜参考（${CAMERA_MOVE_LABEL[spec.move]} · ${spec.shot ?? 'medium'} · ${speed} ≈${CAMERA_SPEED_DURATION[speed]}s）。正在离屏渲染运镜小片${targetNodeId ? '并喂给镜头作运镜参考视频' : ''}。`,
    }
  }

  if (operation === 'connect_canvas_edges') {
    const rawEdges = Array.isArray(record.edges) ? record.edges : []
    const edges = normalizePlannedEdges(rawEdges)
    const { connected, skipped } = inCtx(() => generationCanvasTools.connect_nodes(edges))
    // 诚实回报:被跳过的吊边如实告诉 LLM(它可以纠正),不静默吞。
    return { connectedCount: connected, ...(skipped.length > 0 ? { skippedEdges: skipped } : {}) }
  }

  if (operation === 'set_node_prompt') {
    const nodeId = resolveNodeId(String(record.nodeId || '').trim())
    const prompt = typeof record.prompt === 'string' ? record.prompt : ''
    const node = inCtx(() => generationCanvasTools.update_node_prompt(nodeId, prompt))
    if (!node) throw new Error('node_not_found')
    return { nodeId: node.id }
  }

  if (operation === 'set_node_text') {
    const nodeId = resolveNodeId(String(record.nodeId || '').trim())
    const target = useGenerationCanvasStore.getState().nodes.find((node) => node.id === nodeId)
    if (!target) throw new Error('node_not_found')
    // 只写文本节点的正文：别的节点没有正文，写进去等于凭空造了一份没人读的字段。
    if (target.kind !== 'text') throw new Error('not_a_text_node')
    const mode = record.mode === 'append' ? 'append' : 'replace'
    inCtx(() => useGenerationCanvasStore.getState().setNodeText(nodeId, String(record.text ?? ''), mode))
    return { nodeId }
  }

  if (operation === 'delete_canvas_nodes') {
    const nodeIds = Array.isArray(record.nodeIds)
      ? record.nodeIds.map((id) => resolveNodeId(String(id || '').trim())).filter(Boolean)
      : []
    const deleted = inCtx(() => generationCanvasTools.delete_nodes(nodeIds))
    return { deletedNodeIds: deleted }
  }

  if (operation === 'arrange_storyboard_to_timeline') {
    // 排序/选片全在纯函数(planStoryboardTimeline)里——LLM 只触发,顺序按 shotIndex 镜序确定。
    // 不走 inCtx 手势上下文(那是画布事件域);时间轴变更是 workbenchStore 的事。
    const rawIds = Array.isArray(record.nodeIds)
      ? record.nodeIds.map((id) => resolveNodeId(String(id || '').trim())).filter(Boolean)
      : undefined
    const result = await arrangeStoryboardToTimeline({
      ...(rawIds && rawIds.length ? { nodeIds: rawIds } : {}),
      assertCanApply: assertWritable,
    })
    if (result.scopeError) throw new Error(result.scopeError)
    if (!result.ok && result.total === 0) {
      throw new Error('No shots to arrange. Provide a generated video or a placeholder keyframe.')
    }
    return {
      arranged: result.sent.length,
      total: result.total,
      // 回报每镜落点(role: video/placeholder/still),供 LLM 向用户复述"镜N用视频/用关键帧占位"。
      placed: result.sent.map((item) => ({ nodeId: item.nodeId, role: item.role, startFrame: item.startFrame })),
      ...(result.skipped.length ? { skipped: result.skipped } : {}),
    }
  }

  if (operation === 'tidy_canvas') {
    // 助手「整理画布」：复用 store 的 tidyCategory（与右下角整理按钮同一实现，P1 无并行版）。
    // categoryId 缺省 = 用户当前正看的子画布（activeCategoryId 在 workbenchStore）；aspect 用视口比例兜底。
    const categoryId =
      (typeof record.categoryId === 'string' && record.categoryId.trim()) ||
      useWorkbenchStore.getState().activeCategoryId ||
      'shots'
    const aspect =
      typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerWidth / window.innerHeight : 16 / 9
    const count = useGenerationCanvasStore
      .getState()
      .nodes.filter((node) => (node.categoryId || 'shots') === categoryId).length
    inCtx(() => useGenerationCanvasStore.getState().tidyCategory(categoryId, aspect))
    return { tidied: categoryId, nodeCount: count }
  }

  throw new Error(`unknown tool ${toolName}`)
}
export const STORYBOARD_PLAN_APPLICATION_STATUSES = ['applied', 'obsolete'] as const
export type StoryboardPlanApplicationStatus = typeof STORYBOARD_PLAN_APPLICATION_STATUSES[number]

export type StoryboardPlanApplicationResult = {
  anchorIssues?: ReturnType<typeof validateAnchorModelFit>
  status: StoryboardPlanApplicationStatus
  documentId: string
  storyboardDesignId?: string
  message: string
}
