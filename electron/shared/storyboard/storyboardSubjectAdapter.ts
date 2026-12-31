import { z } from 'zod'
import type { StoryboardAuthorFields } from '../agentCapabilities/generationPlanSchemas'
import { generationShotEnvelopeOf } from '../generationShotEnvelope'
import { modelKindForTaskKind } from '../capabilityModeManifest'
import { resolveModelArchetype } from '../modelArchetypes'
import type { PlanCandidate } from '../../capabilityCore/executionContract'
import { filmAndClipSeconds, planModelChoiceOf, type PlanAnchor, type PlanModelChoice, type PlanShot, type StoryboardPlan } from './storyboardPlan'
import { planAnchorSchema, planShotSchema, savedShotSchema } from './storyboardPlanSchema'
import { applyLegacyKeyframePatch, migrateLegacyShotKeyframeInput, openingFramePlanOrDraft } from './shotFrames'
import { resolveShotModeFromInputs } from './shotFrameResolver'
import { projectPromptForDisplay } from './promptMentions'
import { effectiveShotAspect, foldRatioIntoSlot } from './storyboardShotScope'
import { mergeNamedParameters } from '../generationParameterPatch'
import { StoryboardSubjectNotFoundError, storyboardSubjectAt } from './storyboardSubjectIdentity'
import { paramSeconds } from '../videoCapabilities/paramValue'

function automaticModeId(shot: PlanShot): string | undefined {
  if (!shot.modelKey) return undefined
  const archetype = resolveModelArchetype({ modelKey: shot.modelKey, vendorKey: shot.modelVendor }, { variant: { variantId: shot.variantId, modelId: shot.modelKey } })
  return resolveShotModeFromInputs(archetype, shot).mode?.id
}

/** 编辑前后都读编辑器实际写入的行。引用只计数，原图链接和完整提示词不进回执。 */
function storyboardRow(plan: StoryboardPlan, shotId: string) {
  const found = storyboardSubjectAt(plan, shotId)
  if (found.kind === 'missing') return found
  const row = found.kind === 'anchor' ? found.anchor : found.shot
  const title = found.kind === 'anchor' ? found.anchor.name : projectPromptForDisplay(found.shot.prompt, [])
  const saved = {
    shotId, role: found.kind, title: title.replace(/\s+/g, ' ').trim().slice(0, 36),
    providerId: row.modelVendor, modelId: row.modelKey, modeId: row.modeId, variantId: row.variantId, parameters: row.params ?? {},
    references: Object.values(row.referenceBindings ?? {}).reduce((total, slot) => total + slot.length, 0),
    ...(found.kind === 'shot' ? {
      index: found.shot.index, aspect: effectiveShotAspect(plan, found.shot), anchors: found.shot.anchorIds.length,
      ...(found.shot.shotKind !== 'image' && found.shot.durationSec > 0 ? { durationSec: found.shot.durationSec } : {}),
      // 行里没记方式 = 自动。这次会按哪种方式发只说给助手听，不存。
      ...(found.shot.modeId ? {} : { autoModeId: automaticModeId(found.shot) }),
    } : {}),
  }
  return { ...found, saved }
}

export function storyboardRows(plan: StoryboardPlan, ids: readonly string[]) {
  return [...new Set(ids)].flatMap(id => {
    const entry = storyboardRow(plan, id)
    return entry.kind === 'missing' ? [] : [entry]
  })
}
// 主卡同步和文稿写入分开记。只随内部回执传递，不写进方案或 Run。
export type StoryboardProjection = {
  state: 'updated' | 'partial' | 'protected' | 'pending' | 'missing' | 'ambiguous' | 'unchanged'
  nodeId?: string
  fields: string[]
}
export type SavedStoryboardRows = (ReturnType<typeof storyboardRows>[number]['saved'] & {
  projection?: StoryboardProjection
  omissions?: readonly import('../agentCapabilities/seenWrite').PromptOmission[]
  /** `cost` = 这一行「生成」钮上印的约价，渲染层照钮上那个字填进来；不走公开价的没有这一格。 */
  cost?: string
  written?: readonly import('../agentCapabilities/seenWrite').Evidence[]
})[]

export function storyboardPatchBasis(plan: StoryboardPlan, shotId: string) {
  const row = storyboardRow(plan, shotId)
  if (row.kind === 'missing') return row
  if (row.kind === 'anchor') return { ...row.saved, kind: row.kind, prompt: row.anchor.description }
  const { prompt, shotKind, frames, inactiveFirstFrameDraft, endpointChoice, referenceBindings } = row.shot
  // `inputs` = 这一行放着的东西：改稿要照它现算方式。只走进程内部，不进回执。
  return { ...row.saved, kind: row.kind, prompt, inputs: { shotKind, frames, inactiveFirstFrameDraft, endpointChoice, referenceBindings } }
}
export type StoryboardPatchBasis = ReturnType<typeof storyboardPatchBasis>
export type StoryboardPatchRead = { status: 'inspected'; updatedAt: number; rows: StoryboardPatchBasis[] }

/**
 * 一个 Agent 草稿镜头 ↔ 原编辑器契约（`StoryboardPlan`）之间的**纯适配层**。
 *
 * 这里没有存储：一份文稿来源的分镜方案只有一个家——项目记录里的 `storyboardDesign`，
 * 和用户手建的那种完全同一份。本文件只负责把一个已准入的候选翻成编辑器认的主体形状。
 */

function shotKindOf(candidate: PlanCandidate): Pick<PlanShot, 'shotKind'> {
  const kind = modelKindForTaskKind(candidate.mode)
  return kind === 'image' || kind === 'video' ? { shotKind: kind } : {}
}

/** 比例收进分镜的比例槽（宿主起草时已翻成这个模型的真实键，分镜方案里比例只住 `aspect_ratio` 一个家）。真实键照这一行现算的方式认。 */
function rowParams(candidate: PlanCandidate, row: Parameters<typeof foldRatioIntoSlot>[1]) {
  return Object.keys(candidate.parameters).length ? { params: foldRatioIntoSlot(structuredClone(candidate.parameters), row) } : {}
}

/**
 * Adapt an admitted Agent subject into the existing editor contract exactly once, at author creation.
 * 镜号不在这里定：`index` 先写 0，接进方案时由分镜主体身份的唯一 owner（`appendStoryboardSubjects`）按
 * 「它在镜头里的位置」发——这里曾经收调用方给的位置，而那个位置是锚和镜头混排的下标（行号从 03 起）。
 */
export function storyboardSubjectFromCandidate(input: {shotId: string; role?: 'anchor' | 'shot'; title?: string; candidate: PlanCandidate},
  authored?: StoryboardAuthorFields, referenceUrls: Readonly<Record<string, string>> = {}): PlanAnchor | PlanShot {
  const candidate = input.candidate
  // Editor rows own their own numbering, card links and editorial fields.
  const { shotId, title } = generationShotEnvelopeOf(input)
  const model = planModelChoiceOf({ modelKey: candidate.modelId, modelVendor: candidate.providerId, modeId: candidate.modeId, variantId: candidate.variantId })
  const referenceBindings: Record<string, Array<{url:string}>> = {}
  for (const reference of candidate.references) {
    const url = referenceUrls[reference.assetId]
    if (!url) throw new Error('storyboard_reference_preview_unavailable')
    ;(referenceBindings[storyboardReferenceSlot(reference)] ??= []).push({url})
  }
  if (authored?.referenceBindings && candidate.references.length) throw new Error('storyboard_author_reference_fields_conflict')
  const common = {...model,...(candidate.references.length ? {referenceBindings} : {})}
  if (input.role === 'anchor') {
    if (!authored?.kind) throw new Error('storyboard_anchor_editorial_required: provide storyboard.kind')
    return planAnchorSchema.parse({...authored,...common,...rowParams(candidate, common),id:shotId,kind:authored.kind,name:title ?? projectPromptForDisplay(candidate.prompt, []),description:candidate.prompt})
  }
  if (authored?.kind) throw new Error('storyboard_subject_role_mismatch')
  // 时长经值门读（`paramSeconds`）：字符串时长档案上的 "12" 以前在这里落成 0。
  const shot = migrateLegacyShotKeyframeInput({durationSec:paramSeconds(candidate.parameters) ?? 0,anchorIds:[],prompt:candidate.prompt,...shotKindOf(candidate),...authored,...common,shotId,index:0}) as PlanShot
  return planShotSchema.parse({...shot,...rowParams(candidate, shot)})
}

/** 分镜表的一行没有自己的标题，显示的就是提示词。起草、补镜头、改稿三处回执说同一句。 */
export const SHOT_TITLE_NOT_SAVED = 'A storyboard row shows its prompt and has no title, so shot titles were not saved.'
export const unsavedTitleNote = (subjects: readonly { role?: string; title?: string }[]): string | undefined =>
  subjects.some(subject => subject.role !== 'anchor' && subject.title?.trim()) ? SHOT_TITLE_NOT_SAVED : undefined

const text = z.string().trim().min(1)
/**
 * 改一行能收的字段，**一个不少地列在这里**：每个字段下面都有它落在行上的那一处；不在表里的、或落不到这一行上的，
 * 当场拒绝并说是哪个字段。以前这里收的是一个随便什么键都行的对象，没有家的字段（档位、镜名）就静默没了，
 * 回执照样说存好了（2026-12-26）。
 */
const storyboardRowPatchSchema = z.strictObject({
  /** 参考卡 → 名字；镜头没有标题。 */
  title: z.string().optional(),
  prompt: z.string().optional(),
  modelId: text.optional(), providerId: text.optional(), variantId: text.optional(),
  /** null = 不留方式，回到自动。 */
  modeId: text.nullable().optional(),
  /** 图还是视频。 */
  taskKind: text.optional(),
  parameters: z.record(z.string(), z.unknown()).optional(),
  /** 行上的其余字段（时长、首帧图、运镜…）。类型由方案自己的 schema 判，这里只判它在不在这一行上。 */
  storyboard: z.record(z.string(), z.unknown()).optional(),
})

/** 这一行没有这个字段的家：和字段写错同一种拒绝（调用方已经会把 ZodError 说成「哪个字段、要什么」）。 */
function refuseRowField(path: string[], message: string): never {
  throw new z.ZodError([{ code: 'custom', path, message }])
}

/** 换了模型：旧模型的方式和档位对新模型没有意义，没另点一个就清掉（回到新模型的默认）。首帧图那一份选择同一条规则。 */
function patchedModelChoice(row: PlanModelChoice, named: Omit<PlanModelChoice, 'modeId'> & { modeId?: string | null }, at: string[] = []): PlanModelChoice {
  const modelKey = named.modelKey ?? row.modelKey
  const modelVendor = named.modelVendor ?? row.modelVendor
  if (!modelKey && (named.modelVendor || named.variantId)) {
    refuseRowField([...at, named.variantId ? 'variantId' : 'providerId'], 'needs the model named with it, because this row still uses the default model')
  }
  const sameModel = modelKey === row.modelKey && modelVendor === row.modelVendor
  const kept = sameModel ? row : {}
  return { modelKey, modelVendor, modeId: named.modeId === null ? undefined : named.modeId ?? kept.modeId, variantId: named.variantId ?? kept.variantId }
}

export function patchStoryboardSubject(plan: StoryboardPlan, shotId: string, rawPatch: Record<string, unknown>, references?: Record<string, Array<{url: string}>>): PlanAnchor | PlanShot {
  // 寻址只认分镜主体身份的唯一 owner：`shot-N` 只在镜头里找，永远不会落到参考卡上。
  const found = storyboardSubjectAt(plan, shotId)
  if (found.kind === 'missing') throw new StoryboardSubjectNotFoundError(shotId, found.shots, found.anchorHoldsShotNumber)
  const patch = storyboardRowPatchSchema.parse(rawPatch)
  const authored = patch.storyboard as StoryboardAuthorFields | undefined
  const subject: PlanAnchor | PlanShot = found.kind === 'anchor' ? found.anchor : found.shot
  const model = patchedModelChoice(subject, { modelKey: patch.modelId, modelVendor: patch.providerId, modeId: patch.modeId, variantId: patch.variantId })
  const rowSchema = found.kind === 'anchor' ? planAnchorSchema : planShotSchema
  for (const key of Object.keys(authored ?? {})) {
    // 自己有入口的格子（模型那几样、镜名）不从这里收：从这里混进来，就绕过了那个入口的规矩。
    const allowedLegacyKeyframe = found.kind === 'shot' && key === 'keyframe'
    if ((!allowedLegacyKeyframe && !(key in rowSchema.shape)) || key in model || key in storyboardRowPatchSchema.shape) refuseRowField(['storyboard', key], `is not a field of a ${found.kind === 'anchor' ? 'reference card' : 'storyboard shot'}`)
  }
  const kind = patch.taskKind === undefined ? undefined : patch.taskKind.includes('video') ? 'video' as const : 'image' as const
  // 改一镜 = 只改点名的参数（null 删键），与宿主改草稿同一个函数；比例两边都先收进比例槽再并：
  // 点名的才盖得住原来那份，对模型自己的尺寸键写 null 也才收得回画幅。
  const params = patch.parameters === undefined ? {} : { params: mergeNamedParameters(foldRatioIntoSlot(subject.params ?? {}, subject), foldRatioIntoSlot(patch.parameters, model)) }
  const { keyframe: authoredKeyframe, ...authoredRest } = authored ?? {}
  const common = { ...authoredRest, ...model, ...params, ...(references ? { referenceBindings: references } : {}) }
  if (found.kind === 'anchor') {
    if (kind === 'video') refuseRowField(['taskKind'], 'must be an image kind, because a reference card is always a picture')
    if (paramSeconds(patch.parameters) !== undefined) refuseRowField(['parameters', 'duration'], 'is not a setting of a reference card, because a picture has no length')
    // 换参考卡种类时与编辑器 `changeAnchorKind` 一致：旧风格卡/文字卡转成这三种之一即成为会出图的视觉卡。
    const carrier = authored?.kind !== undefined ? { carrier: 'visual' as const } : {}
    return planAnchorSchema.parse({ ...found.anchor, ...common, ...carrier,
      ...(patch.title !== undefined ? { name: patch.title } : {}), ...(patch.prompt !== undefined ? { description: patch.prompt } : {}) })
  }
  if (patch.title !== undefined) refuseRowField(['title'], SHOT_TITLE_NOT_SAVED)
  const shot = found.shot
  const duration = paramSeconds(patch.parameters)
  const existingFramePlan = openingFramePlanOrDraft(shot)
  const framePatch = authoredKeyframe
    ? applyLegacyKeyframePatch(shot, {
        ...authoredKeyframe,
        ...patchedModelChoice(existingFramePlan ?? {}, authoredKeyframe, ['storyboard', 'keyframe']),
        ...(authoredKeyframe.params ? { params: { ...foldRatioIntoSlot(existingFramePlan?.params ?? {}, existingFramePlan ?? {}), ...authoredKeyframe.params } } : {}),
      })
    : {}
  return savedShotSchema.parse({ ...shot, ...common,
    ...(patch.prompt !== undefined ? { prompt: patch.prompt } : {}),
    ...(patch.prompt !== undefined && patch.prompt !== shot.prompt && authored?.promptSegments === undefined ? { promptSegments: undefined } : {}),
    // Match creation: an explicit author duration overrides the candidate parameter.
    ...(authored?.durationSec === undefined && duration !== undefined ? { durationSec: duration } : {}),
    ...(shot.learnedFrom && authored?.learnedFrom === undefined ? { learnedFrom: filmAndClipSeconds(shot.learnedFrom, duration).learnedFrom } : {}),
    ...framePatch,
    ...(kind ? { shotKind: kind } : {}),
  })
}

/** Map pinned execution reference roles to the original storyboard slot vocabulary. */
export function storyboardReferenceSlot(reference: PlanCandidate['references'][number]): string {
  switch (reference.role) {
    case 'first_frame': case 'last_frame': return reference.role
    case 'character': return 'image_ref'
    case 'audio': return 'audio_ref'
    case 'reference': case undefined:
      return reference.kind === 'video' ? 'video_ref' : reference.kind === 'audio' ? 'audio_ref' : 'image_ref'
    default: throw new Error('storyboard_reference_role_invalid')
  }
}
