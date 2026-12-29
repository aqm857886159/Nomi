import { z } from 'zod'

/**
 * 一镜多画面的**唯一主人**（#99a）：类型、Zod 校验、不变量检查、旧 `keyframe` 读时迁移、
 * 以及界面 / 生成 / 助手边界读写画面数据的全部纯函数都在这里，不留第二套路径。
 *
 * 刻意只依赖 `zod`（零本仓 import），作为 `shotFields` / `storyboardPlanSchema` / `workspaceStoryboardFrames`
 * 的无环叶子模块。
 */

/** 旧 `keyframe.enabled === true` 迁入 `frames[0]` 时使用的稳定编号；重跑迁移身份一致。 */
export const LEGACY_KEYFRAME_FRAME_ID = 'frame-1'

/**
 * 生成参数的值。键名由所选模型档案决定，执行侧只认标量（`shotFields.ts` 复用同一条）。
 */
export const generationParamValueSchema = z.union([z.string(), z.number(), z.boolean()])

/** 单条参考绑定（与 `PlanReferenceBinding` 同构）。 */
export const planReferenceBindingSchema = z.object({
  url: z.string().min(1),
  name: z.string().optional(),
  sourceNodeId: z.string().min(1).optional(),
  anchorId: z.string().min(1).optional(),
  ignore: z.string().optional(),
})
export type ShotFrameReferenceBinding = z.infer<typeof planReferenceBindingSchema>

/** 按槽的参考绑定表（镜头、参考卡、生成画面共用这一份形状）。 */
export const referenceBindingsSchema = z.record(z.array(planReferenceBindingSchema))

/** 镜头 / 参考卡 / 生成画面共用的模型四件套形状。 */
export const planModelChoiceShape = {
  modelKey: z.string().optional(),
  modelVendor: z.string().optional(),
  modeId: z.string().optional(),
  variantId: z.string().optional(),
}

/** 一张「需要生成的画面」自己的草稿计划（包含 #2300 的角色参考图与自动引用账本，不占画面名额）。 */
export const frameImagePlanShape = {
  prompt: z.string(),
  ...planModelChoiceShape,
  params: z.record(z.unknown()).optional(),
  referenceBindings: referenceBindingsSchema.optional(),
  autoReferenced: z.array(z.string()).optional(),
}
export const frameImagePlanSchema = z.object(frameImagePlanShape)
export type FrameImagePlan = z.infer<typeof frameImagePlanSchema>

const frameIdSchema = z.string().trim().min(1)
export const shotFrameRoleSchema = z.enum(['auto', 'first', 'last'])
export type ShotFrameRole = z.infer<typeof shotFrameRoleSchema>

export const shotFrameSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('generate'), ...frameImagePlanShape }),
  z.object({ kind: z.literal('asset'), binding: planReferenceBindingSchema }),
  z.object({
    kind: z.literal('previous-tail'),
    sourceShotId: z.string().min(1),
    sourceNodeId: z.string().min(1),
    sourceResultId: z.string().min(1),
    binding: planReferenceBindingSchema,
  }),
])
export type ShotFrameSource = z.infer<typeof shotFrameSourceSchema>

export const shotFrameSchema = z.object({
  id: frameIdSchema,
  role: shotFrameRoleSchema.optional(),
  source: shotFrameSourceSchema,
})
export type ShotFrame = z.infer<typeof shotFrameSchema>
export type GeneratedShotFrame = ShotFrame & { source: Extract<ShotFrameSource, { kind: 'generate' }> }

export const frameTransitionSchema = z.object({
  fromFrameId: frameIdSchema,
  toFrameId: frameIdSchema,
  prompt: z.string(),
})
export type FrameTransition = z.infer<typeof frameTransitionSchema>

export const shotEndpointChoiceSchema = z.object({
  modelKey: z.string().min(1),
  modeId: z.string().min(1),
  frameIds: z.tuple([frameIdSchema, frameIdSchema]),
})
export type ShotEndpointChoice = z.infer<typeof shotEndpointChoiceSchema>

/** 旧版盘上或助手入参里的 `keyframe` 形状（仅用于读时迁移与冻结的助手线缆适配，不再落 `PlanShot`）。 */
export const legacyKeyframeShape = {
  enabled: z.boolean().optional(),
  prompt: z.string().optional(),
  ...planModelChoiceShape,
  params: z.record(z.unknown()).optional(),
  referenceBindings: referenceBindingsSchema.optional(),
  autoReferenced: z.array(z.string()).optional(),
}
export const legacyKeyframeSchema = z.object(legacyKeyframeShape)
export type LegacyKeyframeInput = z.infer<typeof legacyKeyframeSchema>

/** 冻结的外部助手整稿面（`propose_storyboard_plan`）沿用的入参形状，入库即迁为 `frames`。 */
export const legacyKeyframeWholeAskSchema = z.object({
  enabled: z.boolean().optional().describe('Only for image-plus-video. Generate first frame first.'),
  prompt: z.string().optional().describe('Still composition, light, pose and setting.'),
  modelKey: z.string().optional().describe('Image model key. Omit for saved default.'),
  modelVendor: z.string().optional().describe('Its provider.'),
  modeId: z.string().optional().describe('Image mode. Prefer reference/edit for visual anchors.'),
  variantId: z.string().optional().describe('Such as pro.'),
  params: z.record(generationParamValueSchema).optional().describe('Declared image model parameters.'),
}).strict().optional().describe("This shot's first-frame plan.")

export type ShotFrameFields = {
  shotKind?: 'image' | 'video'
  frames?: ShotFrame[]
  frameTransitions?: FrameTransition[]
  endpointChoice?: ShotEndpointChoice
  inactiveFirstFrameDraft?: FrameImagePlan
}

type ShotFramePatch = Pick<ShotFrameFields, 'frames' | 'frameTransitions' | 'endpointChoice' | 'inactiveFirstFrameDraft'>

const FRAME_NUMBERED = /^frame-(\d+)$/

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function cleanImagePlan(input: Partial<FrameImagePlan>): FrameImagePlan {
  return {
    prompt: typeof input.prompt === 'string' ? input.prompt : '',
    ...(input.modelKey ? { modelKey: input.modelKey } : {}),
    ...(input.modelVendor ? { modelVendor: input.modelVendor } : {}),
    ...(input.modeId ? { modeId: input.modeId } : {}),
    ...(input.variantId ? { variantId: input.variantId } : {}),
    ...(input.params !== undefined ? { params: input.params } : {}),
    ...(input.referenceBindings !== undefined ? { referenceBindings: input.referenceBindings } : {}),
    ...(input.autoReferenced !== undefined ? { autoReferenced: input.autoReferenced } : {}),
  }
}

export function frameImagePlanFromSource(source: GeneratedShotFrame['source']): FrameImagePlan {
  const { kind: _kind, ...plan } = source
  return cleanImagePlan(plan)
}

export function hasAuthoredFramePlan(plan: Partial<FrameImagePlan> | null | undefined): boolean {
  if (!plan) return false
  if (typeof plan.prompt === 'string' && plan.prompt.trim().length > 0) return true
  if (plan.modelKey || plan.modelVendor || plan.modeId || plan.variantId) return true
  if (plan.params && Object.keys(plan.params).length > 0) return true
  if (plan.referenceBindings && Object.values(plan.referenceBindings).some((items) => items.length > 0)) return true
  if (plan.autoReferenced && plan.autoReferenced.length > 0) return true
  return false
}

/** 镜头画面不变量校验：帧 ID 镜内唯一、首尾选择互异且存在、过渡两端互异且存在。 */
export function checkShotFrameInvariants(
  shot: Pick<ShotFrameFields, 'frames' | 'frameTransitions' | 'endpointChoice'>,
  ctx: z.RefinementCtx,
): void {
  const ids = new Set<string>()
  const frames = shot.frames ?? []
  frames.forEach((frame, index) => {
    if (ids.has(frame.id)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['frames', index, 'id'],
        message: `Duplicate frame id: ${frame.id}`,
      })
    } else {
      ids.add(frame.id)
    }
  })

  if (shot.endpointChoice) {
    const [firstId, lastId] = shot.endpointChoice.frameIds
    if (firstId === lastId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endpointChoice', 'frameIds'],
        message: 'Endpoint choice must name two distinct frames',
      })
    }
    if (!ids.has(firstId)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endpointChoice', 'frameIds', 0],
        message: `Unknown endpoint frame id: ${firstId}`,
      })
    }
    if (!ids.has(lastId)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endpointChoice', 'frameIds', 1],
        message: `Unknown endpoint frame id: ${lastId}`,
      })
    }
  }

  shot.frameTransitions?.forEach((transition, index) => {
    if (transition.fromFrameId === transition.toFrameId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['frameTransitions', index],
        message: 'Frame transition endpoints must be distinct',
      })
    }
    if (!ids.has(transition.fromFrameId)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['frameTransitions', index, 'fromFrameId'],
        message: `Unknown transition source frame id: ${transition.fromFrameId}`,
      })
    }
    if (!ids.has(transition.toFrameId)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['frameTransitions', index, 'toFrameId'],
        message: `Unknown transition target frame id: ${transition.toFrameId}`,
      })
    }
  })
}

/**
 * 读旧盘或旧助手载荷时的一次性迁移（纯函数、幂等、确定性编号）：
 * - 已有规范字段（`frames` / `inactiveFirstFrameDraft`）→ 丢掉多余的 `keyframe`，不留双轨；
 * - 只有旧 `keyframe`：`enabled === true` → `frames: [{ id: 'frame-1', source: { kind: 'generate', ... } }]`；
 *   `enabled !== true` 且有手写内容 → `inactiveFirstFrameDraft`（不出图、不计费）；空草稿直接收掉；
 * - 损坏的 `keyframe`（如非对象）转成非法 `frames` 让既有隔离区接管，不静默吞掉。
 */
export function migrateLegacyShotKeyframeInput(raw: unknown): unknown {
  if (!isRecord(raw) || !('keyframe' in raw)) return raw
  const { keyframe, ...rest } = raw
  if (keyframe === undefined) return rest
  if (rest.frames !== undefined || rest.inactiveFirstFrameDraft !== undefined) return rest
  const parsed = legacyKeyframeSchema.passthrough().safeParse(keyframe)
  if (!parsed.success) return { ...rest, frames: keyframe }
  const plan = cleanImagePlan(parsed.data)
  if (parsed.data.enabled === true) {
    return {
      ...rest,
      frames: [{ id: LEGACY_KEYFRAME_FRAME_ID, source: { kind: 'generate' as const, ...plan } }],
    }
  }
  if (hasAuthoredFramePlan(plan)) {
    return { ...rest, inactiveFirstFrameDraft: plan }
  }
  return rest
}

/** 该镜已记录的全部画面（保持原始顺序；无则空数组）。 */
export function shotFramesOf(shot: Pick<ShotFrameFields, 'frames'>): readonly ShotFrame[] {
  return shot.frames ?? []
}

/** 该镜当前处于活动状态的画面序列（图片镜暂存视频序列，不生效）。 */
export function activeShotFrames(shot: Pick<ShotFrameFields, 'shotKind' | 'frames'>): readonly ShotFrame[] {
  return shot.shotKind === 'image' ? [] : (shot.frames ?? [])
}

/** 按稳定帧 ID 查找画面。 */
export function shotFrameById(shot: Pick<ShotFrameFields, 'frames'>, frameId: string): ShotFrame | null {
  return shot.frames?.find((frame) => frame.id === frameId) ?? null
}

/** 现行单首帧入口与出站编译用的活动「生成型首帧」；图片镜或无生成首帧时为 null。 */
export function openingGeneratedFrame(shot: Pick<ShotFrameFields, 'shotKind' | 'frames'>): GeneratedShotFrame | null {
  if (shot.shotKind === 'image') return null
  const first = shot.frames?.[0]
  return first?.source.kind === 'generate' ? (first as GeneratedShotFrame) : null
}

export function hasOpeningGeneratedFrame(shot: Pick<ShotFrameFields, 'shotKind' | 'frames'>): boolean {
  return openingGeneratedFrame(shot) !== null
}

export function openingGeneratedFramePlan(shot: Pick<ShotFrameFields, 'shotKind' | 'frames'>): FrameImagePlan | null {
  const frame = openingGeneratedFrame(shot)
  return frame ? frameImagePlanFromSource(frame.source) : null
}

/** 供编辑器显示/保留草稿：优先活动生成首帧，其次未启用的可恢复草稿。 */
export function openingFramePlanOrDraft(shot: Pick<ShotFrameFields, 'shotKind' | 'frames' | 'inactiveFirstFrameDraft'>): FrameImagePlan | null {
  return openingGeneratedFramePlan(shot) ?? shot.inactiveFirstFrameDraft ?? null
}

/** 发下一个不与既有帧冲突的稳定帧 ID（`frame-N`）。 */
export function nextShotFrameId(frames: readonly Pick<ShotFrame, 'id'>[], reserved: ReadonlySet<string> = new Set()): string {
  const taken = new Set(reserved)
  let maxNumber = 0
  for (const frame of frames) {
    taken.add(frame.id)
    const match = FRAME_NUMBERED.exec(frame.id)
    if (match) maxNumber = Math.max(maxNumber, Number(match[1]))
  }
  for (const id of reserved) {
    const match = FRAME_NUMBERED.exec(id)
    if (match) maxNumber = Math.max(maxNumber, Number(match[1]))
  }
  let candidate = `frame-${maxNumber + 1}`
  while (taken.has(candidate)) {
    maxNumber += 1
    candidate = `frame-${maxNumber + 1}`
  }
  return candidate
}

function pruneDependentFrameRefs(
  shot: Pick<ShotFrameFields, 'frameTransitions' | 'endpointChoice'>,
  remainingIds: ReadonlySet<string>,
): Pick<ShotFrameFields, 'frameTransitions' | 'endpointChoice'> {
  const nextTransitions = shot.frameTransitions?.filter(
    (item) => remainingIds.has(item.fromFrameId) && remainingIds.has(item.toFrameId),
  )
  const nextEndpoint = shot.endpointChoice
    && remainingIds.has(shot.endpointChoice.frameIds[0])
    && remainingIds.has(shot.endpointChoice.frameIds[1])
    ? shot.endpointChoice
    : undefined
  return {
    ...(shot.frameTransitions !== undefined ? { frameTransitions: nextTransitions?.length ? nextTransitions : undefined } : {}),
    ...(shot.endpointChoice !== undefined ? { endpointChoice: nextEndpoint } : {}),
  }
}

/** 显式开关活动生成首帧：打开时恢复可恢复草稿或建空帧，关闭时把手写内容留到 `inactiveFirstFrameDraft`。 */
export function setOpeningGeneratedFrameEnabled(shot: ShotFrameFields, enabled: boolean): ShotFramePatch {
  const existing = shot.frames ?? []
  const currentFirst = existing[0]?.source.kind === 'generate' ? (existing[0] as GeneratedShotFrame) : null
  if (enabled) {
    if (currentFirst) return {}
    const restored = shot.inactiveFirstFrameDraft ? cleanImagePlan(shot.inactiveFirstFrameDraft) : { prompt: '' }
    const id = existing.some((frame) => frame.id === LEGACY_KEYFRAME_FRAME_ID)
      ? nextShotFrameId(existing)
      : LEGACY_KEYFRAME_FRAME_ID
    const created: GeneratedShotFrame = { id, source: { kind: 'generate', ...restored } }
    return {
      frames: [created, ...existing],
      inactiveFirstFrameDraft: undefined,
    }
  }
  if (!currentFirst) return {}
  const stashed = frameImagePlanFromSource(currentFirst.source)
  const rest = existing.slice(1)
  const remainingIds = new Set(rest.map((frame) => frame.id))
  return {
    frames: rest.length > 0 ? rest : undefined,
    inactiveFirstFrameDraft: hasAuthoredFramePlan(stashed) ? stashed : undefined,
    ...pruneDependentFrameRefs(shot, remainingIds),
  }
}

/** 显式恢复已保存的未启用首帧草稿（供后续界面「+ 画面 → 恢复画面草稿」使用）。 */
export function restoreInactiveFirstFrameDraft(shot: ShotFrameFields): ShotFramePatch {
  if (!shot.inactiveFirstFrameDraft) return {}
  return setOpeningGeneratedFrameEnabled(shot, true)
}

/** 更新当前活动生成首帧（若尚未开启则以草稿为基础开启并写入补丁），其余帧原样不动。 */
export function patchOpeningGeneratedFrame(shot: ShotFrameFields, patch: Partial<FrameImagePlan>): ShotFramePatch {
  const existing = shot.frames ?? []
  const currentFirst = existing[0]?.source.kind === 'generate' ? (existing[0] as GeneratedShotFrame) : null
  const base = currentFirst
    ? frameImagePlanFromSource(currentFirst.source)
    : shot.inactiveFirstFrameDraft
      ? cleanImagePlan(shot.inactiveFirstFrameDraft)
      : { prompt: '' }
  const nextPlan = cleanImagePlan({ ...base, ...patch })
  if (currentFirst) {
    const updated: GeneratedShotFrame = { ...currentFirst, source: { kind: 'generate', ...nextPlan } }
    return { frames: [updated, ...existing.slice(1)] }
  }
  const id = existing.some((frame) => frame.id === LEGACY_KEYFRAME_FRAME_ID)
    ? nextShotFrameId(existing)
    : LEGACY_KEYFRAME_FRAME_ID
  return {
    frames: [{ id, source: { kind: 'generate', ...nextPlan } }, ...existing],
    inactiveFirstFrameDraft: undefined,
  }
}

/** 在指定帧 ID 上更新生成型画面内容（供后续多帧界面直接按帧 ID 写入）。 */
export function patchShotFrameById(
  shot: ShotFrameFields,
  frameId: string,
  edit: (frame: ShotFrame) => ShotFrame,
): Pick<ShotFrameFields, 'frames'> {
  const existing = shot.frames ?? []
  const index = existing.findIndex((frame) => frame.id === frameId)
  if (index < 0) return {}
  const updated = edit(existing[index]!)
  if (updated === existing[index]) return {}
  return { frames: existing.map((frame, i) => (i === index ? updated : frame)) }
}

/** 把助手旧格式 `keyframe` 补丁翻译为规范的 `frames` / `inactiveFirstFrameDraft` 补丁。 */
export function applyLegacyKeyframePatch(shot: ShotFrameFields, patch: LegacyKeyframeInput): ShotFramePatch {
  const { enabled, ...fields } = patch
  const current = openingGeneratedFramePlan(shot) ?? shot.inactiveFirstFrameDraft ?? { prompt: '' }
  const merged = cleanImagePlan({ ...current, ...fields })
  if (enabled === false) {
    const existing = shot.frames ?? []
    const hadFirst = existing[0]?.source.kind === 'generate'
    const rest = hadFirst ? existing.slice(1) : existing
    const remainingIds = new Set(rest.map((frame) => frame.id))
    return {
      frames: rest.length > 0 ? rest : undefined,
      inactiveFirstFrameDraft: hasAuthoredFramePlan(merged) ? merged : undefined,
      ...pruneDependentFrameRefs(shot, remainingIds),
    }
  }
  if (enabled === true || openingGeneratedFrame(shot)) {
    return patchOpeningGeneratedFrame(shot, merged)
  }
  // 未显式开启且当前无活动生成首帧：保留为未启用草稿，不静默激活
  return {
    inactiveFirstFrameDraft: hasAuthoredFramePlan(merged) ? merged : undefined,
  }
}

/** 复制镜头时克隆画面并重新发放稳定帧 ID，同时重映射 `frameTransitions` 与 `endpointChoice`。 */
export function duplicateShotFrameData(shot: ShotFrameFields): ShotFramePatch {
  const out: ShotFramePatch = {}
  const idMap = new Map<string, string>()
  if (shot.frames?.length) {
    const reserved = new Set(shot.frames.map((frame) => frame.id))
    const clonedFrames: ShotFrame[] = shot.frames.map((frame) => {
      const nextId = nextShotFrameId(shot.frames!, reserved)
      reserved.add(nextId)
      idMap.set(frame.id, nextId)
      return {
        ...structuredClone(frame),
        id: nextId,
      }
    })
    out.frames = clonedFrames
  }
  if (shot.frameTransitions?.length) {
    out.frameTransitions = shot.frameTransitions.map((item) => ({
      fromFrameId: idMap.get(item.fromFrameId) ?? item.fromFrameId,
      toFrameId: idMap.get(item.toFrameId) ?? item.toFrameId,
      prompt: item.prompt,
    }))
  }
  if (shot.endpointChoice) {
    out.endpointChoice = {
      ...shot.endpointChoice,
      frameIds: [
        idMap.get(shot.endpointChoice.frameIds[0]) ?? shot.endpointChoice.frameIds[0],
        idMap.get(shot.endpointChoice.frameIds[1]) ?? shot.endpointChoice.frameIds[1],
      ],
    }
  }
  if (shot.inactiveFirstFrameDraft) {
    out.inactiveFirstFrameDraft = structuredClone(shot.inactiveFirstFrameDraft)
  }
  return out
}

function stripAnchorFromBindings(
  bindings: Record<string, ShotFrameReferenceBinding[]> | undefined,
  anchorId: string,
): Record<string, ShotFrameReferenceBinding[]> | undefined {
  if (!bindings) return bindings
  let changed = false
  const nextEntries = Object.entries(bindings).map(([slot, items]) => {
    const nextItems = items.map((binding) => {
      if (binding.anchorId !== anchorId) return binding
      changed = true
      const { anchorId: _removed, ...asset } = binding
      return asset
    })
    return [slot, nextItems] as const
  })
  return changed ? Object.fromEntries(nextEntries) : bindings
}

/** 删除参考卡时断开各画面里指向该锚的 `anchorId`，素材本身保留。 */
export function stripAnchorFromShotFrames<T extends ShotFrameFields>(shot: T, anchorId: string): T {
  let changed = false
  const frames = shot.frames?.map((frame) => {
    if (frame.source.kind === 'generate') {
      const nextBindings = stripAnchorFromBindings(frame.source.referenceBindings, anchorId)
      if (nextBindings === frame.source.referenceBindings) return frame
      changed = true
      return { ...frame, source: { ...frame.source, referenceBindings: nextBindings } }
    }
    if (frame.source.binding.anchorId !== anchorId) return frame
    changed = true
    const { anchorId: _removed, ...binding } = frame.source.binding
    return { ...frame, source: { ...frame.source, binding } }
  })
  let inactiveFirstFrameDraft = shot.inactiveFirstFrameDraft
  if (inactiveFirstFrameDraft) {
    const nextBindings = stripAnchorFromBindings(inactiveFirstFrameDraft.referenceBindings, anchorId)
    if (nextBindings !== inactiveFirstFrameDraft.referenceBindings) {
      changed = true
      inactiveFirstFrameDraft = { ...inactiveFirstFrameDraft, referenceBindings: nextBindings }
    }
  }
  if (!changed) return shot
  return {
    ...shot,
    ...(frames ? { frames } : {}),
    ...(inactiveFirstFrameDraft ? { inactiveFirstFrameDraft } : {}),
  }
}

/** 收集一镜所有活动画面里的参考绑定（供锚引用计数与编号查重共用）。 */
export function collectShotFrameBindings(shot: Pick<ShotFrameFields, 'shotKind' | 'frames'>): ShotFrameReferenceBinding[] {
  const out: ShotFrameReferenceBinding[] = []
  for (const frame of activeShotFrames(shot)) {
    if (frame.source.kind === 'generate') {
      for (const items of Object.values(frame.source.referenceBindings ?? {})) out.push(...items)
    } else {
      out.push(frame.source.binding)
    }
  }
  return out
}

/** 收集一镜所有画面及未启用草稿里的 `autoReferenced` 锚 ID（供 `takenIds` 防止重用已删锚编号）。 */
export function collectShotFrameAutoReferenced(shot: Pick<ShotFrameFields, 'frames' | 'inactiveFirstFrameDraft'>): string[] {
  const out: string[] = []
  for (const frame of shot.frames ?? []) {
    if (frame.source.kind === 'generate' && frame.source.autoReferenced) {
      out.push(...frame.source.autoReferenced)
    }
  }
  if (shot.inactiveFirstFrameDraft?.autoReferenced) {
    out.push(...shot.inactiveFirstFrameDraft.autoReferenced)
  }
  return out
}

/** 在这一镜后面加新镜时，若前一镜是带活动生成首帧的视频镜，新镜沿用「先出首帧图」空草稿。 */
export function inheritShotFrames(
  frames: readonly ShotFrame[],
  from: Readonly<{ shotKind?: 'image' | 'video' }>,
): ShotFrame[] | undefined {
  if (from.shotKind === 'video' && frames[0]?.source.kind === 'generate') {
    return [{ id: LEGACY_KEYFRAME_FRAME_ID, source: { kind: 'generate', prompt: '' } }]
  }
  return undefined
}
