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

// 只有盘上的画面和草稿保留扩展格。方案入参、引用绑定与实际生成继续走原来的窄形状。
const [generatedSource, ...boundSources] = shotFrameSourceSchema.options
export const savedFrameFields = {
  frames: z.array(shotFrameSchema.extend({
    source: z.discriminatedUnion('kind', [generatedSource.passthrough(), ...boundSources]),
  }).passthrough()).optional(),
  inactiveFirstFrameDraft: frameImagePlanSchema.passthrough().optional(),
}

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
const savedLegacyKeyframeSchema = legacyKeyframeSchema.passthrough()
export type LegacyKeyframeInput = z.infer<typeof legacyKeyframeSchema>

/** 冻结的外部助手整稿面（`propose_storyboard_plan`）沿用的入参形状，入库即迁为 `frames`。 */
export const legacyKeyframeWholeAskSchema = z.object({
  enabled: z.boolean().optional().describe('Image+video: generate first frame.'),
  prompt: z.string().optional().describe('Still composition, light, pose, setting.'),
  modelKey: z.string().optional().describe('Image model key (omit for default).'),
  modelVendor: z.string().optional().describe('Its provider.'),
  modeId: z.string().optional().describe('Image mode (prefer reference/edit for anchors).'),
  variantId: z.string().optional().describe('Such as pro.'),
  params: z.record(generationParamValueSchema).optional().describe('Image model parameters.'),
}).strict().optional().describe('First-frame plan.')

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

// 只沿用原稿已有的未知格。旧开关和新来源判别键不能随草稿写回或覆盖生成类型。
const isFrameExtension = (key: string) => key !== 'kind' && !Object.prototype.hasOwnProperty.call(legacyKeyframeShape, key)

function frameExtensions(plan: Partial<FrameImagePlan>) {
  return Object.fromEntries(Object.entries(plan).filter(([key]) => isFrameExtension(key)))
}

function savedImagePlan(base: Partial<FrameImagePlan>, patch?: Partial<FrameImagePlan>): FrameImagePlan {
  return { ...frameExtensions(base), ...cleanImagePlan({ ...base, ...patch }) }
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
  return Object.keys(plan).some(isFrameExtension)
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
  return migrateKeyframe(raw, legacyKeyframeSchema)
}

export function migrateSavedShotKeyframeInput(raw: unknown): unknown {
  return migrateKeyframe(raw, savedLegacyKeyframeSchema)
}

function migrateKeyframe(raw: unknown, schema: typeof legacyKeyframeSchema | typeof savedLegacyKeyframeSchema): unknown {
  if (!isRecord(raw) || !('keyframe' in raw)) return raw
  const { keyframe, ...rest } = raw
  if (keyframe === undefined) return rest
  if (rest.frames !== undefined || rest.inactiveFirstFrameDraft !== undefined) return rest
  const parsed = schema.safeParse(keyframe)
  if (!parsed.success) return { ...rest, frames: keyframe }
  const plan = savedImagePlan(parsed.data)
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

/**
 * 同一镜同时存在新版外层归档（`storyboardFramesV1`）与旧版写回的 `keyframe`（用户回到 0.25.1
 * 新开或改了首帧）时，仅启用的首帧排到归档画面之前。关闭的改动和单独读旧盘一样只作草稿。
 */
export function mergeLegacyKeyframeWithArchivedFrames(
  legacyKeyframe: unknown,
  archived: {
    frames?: readonly ShotFrame[]
    frameTransitions?: readonly FrameTransition[]
    endpointChoice?: ShotEndpointChoice
    inactiveFirstFrameDraft?: FrameImagePlan
  },
): {
  frames?: ShotFrame[]
  frameTransitions?: FrameTransition[]
  endpointChoice?: ShotEndpointChoice
  inactiveFirstFrameDraft?: FrameImagePlan
} | null {
  const parsed = savedLegacyKeyframeSchema.safeParse(legacyKeyframe)
  if (!parsed.success) return null
  const plan = savedImagePlan(parsed.data)
  const existingFrames = archived.frames ? (structuredClone(archived.frames) as ShotFrame[]) : []
  const transitions = archived.frameTransitions ? (structuredClone(archived.frameTransitions) as FrameTransition[]) : undefined
  const endpointChoice = archived.endpointChoice ? (structuredClone(archived.endpointChoice) as ShotEndpointChoice) : undefined
  const inactiveDraft = archived.inactiveFirstFrameDraft ? (structuredClone(archived.inactiveFirstFrameDraft) as FrameImagePlan) : undefined

  if (parsed.data.enabled === true) {
    const id = existingFrames.some((frame) => frame.id === LEGACY_KEYFRAME_FRAME_ID)
      ? nextShotFrameId(existingFrames)
      : LEGACY_KEYFRAME_FRAME_ID
    const legacyFrame: ShotFrame = {
      id,
      source: { kind: 'generate', ...plan },
    }
    return {
      frames: [legacyFrame, ...existingFrames],
      ...(transitions ? { frameTransitions: transitions } : {}),
      ...(endpointChoice ? { endpointChoice } : {}),
      ...(inactiveDraft ? { inactiveFirstFrameDraft: inactiveDraft } : {}),
    }
  }
  // 旧版只写回扩展格时，不让空正文盖掉已经保存的未启用草稿。
  const draft = inactiveDraft && !hasAuthoredFramePlan(cleanImagePlan(plan))
    ? { ...plan, ...inactiveDraft }
    : hasAuthoredFramePlan(plan) ? { ...frameExtensions(inactiveDraft ?? {}), ...plan } : undefined
  return {
    ...(existingFrames.length > 0 ? { frames: existingFrames } : {}),
    ...(transitions ? { frameTransitions: transitions } : {}),
    ...(endpointChoice ? { endpointChoice } : {}),
    ...(draft ? { inactiveFirstFrameDraft: draft } : {}),
  }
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
  return openingGeneratedFramePlan(shot) ?? (shot.inactiveFirstFrameDraft ? cleanImagePlan(shot.inactiveFirstFrameDraft) : null)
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
export function setOpeningGeneratedFrameEnabled(shot: ShotFrameFields, enabled: boolean, reserved?: ReadonlySet<string>): ShotFramePatch {
  const existing = shot.frames ?? []
  const currentFirst = existing[0]?.source.kind === 'generate' ? (existing[0] as GeneratedShotFrame) : null
  if (enabled) {
    if (currentFirst) return {}
    const restored = savedImagePlan(shot.inactiveFirstFrameDraft ?? {})
    const id = reserved?.has(LEGACY_KEYFRAME_FRAME_ID) || existing.some((frame) => frame.id === LEGACY_KEYFRAME_FRAME_ID)
      ? nextShotFrameId(existing, reserved)
      : LEGACY_KEYFRAME_FRAME_ID
    const created: GeneratedShotFrame = { id, source: { kind: 'generate', ...restored } }
    return {
      frames: [created, ...existing],
      inactiveFirstFrameDraft: undefined,
    }
  }
  if (!currentFirst) return {}
  const stashed = savedImagePlan(currentFirst.source)
  const rest = existing.slice(1)
  const remainingIds = new Set(rest.map((frame) => frame.id))
  return {
    frames: rest.length > 0 ? rest : undefined,
    inactiveFirstFrameDraft: hasAuthoredFramePlan(stashed) ? stashed : undefined,
    ...pruneDependentFrameRefs(shot, remainingIds),
  }
}

/** 显式恢复已保存的未启用首帧草稿（供后续界面「+ 画面 → 恢复画面草稿」使用）。 */
export function restoreInactiveFirstFrameDraft(shot: ShotFrameFields, reserved?: ReadonlySet<string>): ShotFramePatch {
  if (!shot.inactiveFirstFrameDraft) return {}
  if (!openingGeneratedFrame(shot)) return setOpeningGeneratedFrameEnabled(shot, true, reserved)
  // 用户在关掉首帧后又手动加了画面，显式恢复要另给草稿一格。
  const existing = shot.frames ?? []
  const restored: GeneratedShotFrame = {
    id: nextShotFrameId(existing, reserved),
    source: { kind: 'generate', ...savedImagePlan(shot.inactiveFirstFrameDraft) },
  }
  return { frames: [restored, ...existing], inactiveFirstFrameDraft: undefined }
}

/** 更新当前活动生成首帧（若尚未开启则以草稿为基础开启并写入补丁），其余帧原样不动。 */
export function patchOpeningGeneratedFrame(shot: ShotFrameFields, patch: Partial<FrameImagePlan>): ShotFramePatch {
  const existing = shot.frames ?? []
  const currentFirst = existing[0]?.source.kind === 'generate' ? (existing[0] as GeneratedShotFrame) : null
  const nextPlan = savedImagePlan(currentFirst?.source ?? shot.inactiveFirstFrameDraft ?? {}, patch)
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

/** 在指定生成帧上合并更新图片草稿字段（提示词、模型、参数、#2300 角色图与 autoReferenced）。 */
export function patchGeneratedFramePlanById(
  shot: ShotFrameFields,
  frameId: string,
  patch: Partial<FrameImagePlan>,
): Pick<ShotFrameFields, 'frames'> {
  return patchShotFrameById(shot, frameId, (frame) => {
    if (frame.source.kind !== 'generate') return frame
    const nextPlan = savedImagePlan(frame.source, patch)
    return { ...frame, source: { kind: 'generate', ...nextPlan } }
  })
}

/** 在末尾追加一张空白生成画面，不自动触发生成；返回补丁与新帧 ID。 */
export function appendEmptyGeneratedFrame(
  shot: ShotFrameFields,
  reserved?: ReadonlySet<string>,
): { patch: Pick<ShotFrameFields, 'frames'>; frameId: string } {
  const existing = shot.frames ?? []
  const frameId = nextShotFrameId(existing, reserved)
  const created: GeneratedShotFrame = { id: frameId, source: { kind: 'generate', prompt: '' } }
  return {
    frameId,
    patch: { frames: [...existing, created] },
  }
}

/** 删除指定画面并清理指向它的首尾选择与过渡词；返回下一焦点帧（优先后一帧，再前一帧，空则回视频）。 */
export function removeShotFrameById(
  shot: ShotFrameFields,
  frameId: string,
): { patch: ShotFramePatch; nextFocusFrameId: string | null } {
  const existing = shot.frames ?? []
  const index = existing.findIndex((frame) => frame.id === frameId)
  if (index < 0) return { patch: {}, nextFocusFrameId: null }
  const nextFrames = existing.filter((frame) => frame.id !== frameId)
  const remainingIds = new Set(nextFrames.map((frame) => frame.id))
  const nextFocusFrameId = nextFrames[index]?.id ?? nextFrames[index - 1]?.id ?? null
  return {
    nextFocusFrameId,
    patch: {
      frames: nextFrames.length > 0 ? nextFrames : undefined,
      ...pruneDependentFrameRefs(shot, remainingIds),
    },
  }
}

/** 按稳定帧 ID 重排画面顺序；保留已有 `endpointChoice` 的帧身份（按新序推导首尾）。 */
export function moveShotFrameById(
  shot: ShotFrameFields,
  frameId: string,
  toIndex: number,
): ShotFramePatch {
  const existing = shot.frames ?? []
  const fromIndex = existing.findIndex((frame) => frame.id === frameId)
  if (fromIndex < 0) return {}
  const clamped = Math.max(0, Math.min(existing.length - 1, toIndex))
  if (clamped === fromIndex) return {}
  const next = [...existing]
  const [moved] = next.splice(fromIndex, 1)
  next.splice(clamped, 0, moved!)
  // 如果存在手动首尾选择，把两枚帧 ID 归一到新序下的 [前, 后]，确保展示与存储一致。
  let nextEndpoint = shot.endpointChoice
  if (nextEndpoint) {
    const a = next.findIndex((frame) => frame.id === nextEndpoint!.frameIds[0])
    const b = next.findIndex((frame) => frame.id === nextEndpoint!.frameIds[1])
    if (a >= 0 && b >= 0 && a > b) {
      nextEndpoint = { ...nextEndpoint, frameIds: [nextEndpoint.frameIds[1], nextEndpoint.frameIds[0]] }
    }
  }
  return {
    frames: next,
    ...(nextEndpoint !== shot.endpointChoice ? { endpointChoice: nextEndpoint } : {}),
  }
}

/** 切换某张画面的来源（保留稳定帧 ID 与角色）。 */
export function setShotFrameSourceById(
  shot: ShotFrameFields,
  frameId: string,
  source: ShotFrame['source'],
): Pick<ShotFrameFields, 'frames'> {
  return patchShotFrameById(shot, frameId, (frame) => ({ ...frame, source }))
}

/** 写入手动首尾选择，按镜内顺序把两枚不同帧 ID 排成 [先, 后]。 */
export function setShotEndpointChoice(
  shot: ShotFrameFields,
  choice: ShotEndpointChoice | undefined,
): Pick<ShotFrameFields, 'endpointChoice'> {
  if (!choice) return { endpointChoice: undefined }
  const frames = shot.frames ?? []
  const [firstRaw, secondRaw] = choice.frameIds
  if (!firstRaw || !secondRaw || firstRaw === secondRaw) return {}
  const idxA = frames.findIndex((frame) => frame.id === firstRaw)
  const idxB = frames.findIndex((frame) => frame.id === secondRaw)
  if (idxA < 0 || idxB < 0) return {}
  const ordered: [string, string] = idxA < idxB ? [firstRaw, secondRaw] : [secondRaw, firstRaw]
  return {
    endpointChoice: {
      modelKey: choice.modelKey,
      modeId: choice.modeId,
      frameIds: ordered,
    },
  }
}

/** 读取相邻两张画面之间的过渡提示词。 */
export function shotFrameTransitionPrompt(
  shot: Pick<ShotFrameFields, 'frameTransitions'>,
  fromFrameId: string,
  toFrameId: string,
): string {
  return shot.frameTransitions?.find(
    (item) => item.fromFrameId === fromFrameId && item.toFrameId === toFrameId,
  )?.prompt ?? ''
}

/** 写入相邻两张画面之间的过渡提示词（仅写存在的不同帧 ID 对）。 */
export function setShotFrameTransitionPrompt(
  shot: ShotFrameFields,
  fromFrameId: string,
  toFrameId: string,
  prompt: string,
): Pick<ShotFrameFields, 'frameTransitions'> {
  if (!fromFrameId || !toFrameId || fromFrameId === toFrameId) return {}
  const frames = shot.frames ?? []
  if (!frames.some((frame) => frame.id === fromFrameId) || !frames.some((frame) => frame.id === toFrameId)) return {}
  const existing = shot.frameTransitions ?? []
  const rest = existing.filter((item) => !(item.fromFrameId === fromFrameId && item.toFrameId === toFrameId))
  const next = prompt.length > 0 ? [...rest, { fromFrameId, toFrameId, prompt }] : rest
  return { frameTransitions: next.length > 0 ? next : undefined }
}

/** 把助手旧格式 `keyframe` 补丁翻译为规范的 `frames` / `inactiveFirstFrameDraft` 补丁。 */
export function applyLegacyKeyframePatch(shot: ShotFrameFields, patch: LegacyKeyframeInput): ShotFramePatch {
  const { enabled, ...fields } = patch
  const current = openingGeneratedFrame(shot)?.source ?? shot.inactiveFirstFrameDraft ?? {}
  const merged = savedImagePlan(current, fields)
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
