import { inputIssuesRefusal, type ToolInputIssue } from '../../../../electron/shared/agentLane/toolInputIssues'
import { MODEL_NAME_CHECK_HINT } from '../../../../electron/shared/generationFailureCopy'
import { plannedNodeIdentity } from '../../../../electron/shared/agentCapabilities/canvasWrite'
import { canonicalArchetypeVariantId } from '../../../../electron/shared/modelArchetypes'
import { LEGACY_OMITTED_SHOT_KIND } from '../../../../electron/shared/storyboard/storyboardPlan'
import { numericRangeOf } from '../../../../electron/shared/videoCapabilities/paramConstraints'
import type { ModelParameterControl } from '../../../../electron/shared/videoCapabilities/types'
import { getVendorPreference } from '../../api/vendorPreferenceApi'
import { listAvailableModelsForAgent, resolveStoryboardImageDefault, resolveStoryboardVideoDefault, type AgentModelEntry } from './availableModels'
import { buildModelEntryIndex, entryArchetype, landedModeParams, plannedModelSurface } from '../../../../electron/shared/canvas/plannedNodeMeta'
import { resolveShotModeFromInputs, statedShotMode } from '../../../../electron/shared/storyboard/shotFrameResolver'
import { landedModelOf, stableShotId, type PlanModelChoice, type PlanShot, type StoryboardPlan } from './storyboardPlan'
import i18n from '../../../i18n'
import type { StoryboardPatchShotsInput } from './storyboardPatchShots'

/** 认名字（`plannedNodeIdentity`），认不出的按端口放行的拒绝退回：只带字段位置和目录里的名字，不回放对方写来的字。 */
function plannedNameOrRefuse(models: Parameters<typeof plannedNodeIdentity>[0], model: string, vendor: string | undefined, field: string) {
  try {
    return plannedNodeIdentity(models, model, vendor)
  } catch (error) {
    const allowed = (error as { details?: { allowedValues?: readonly string[] } }).details?.allowedValues ?? []
    // 没有相近的名字就指去哪儿查：`note` 只给软件里的助手，外部助手读的是 `expected`。
    throw inputIssuesRefusal([{ path: field, kind: 'not_allowed', ...(allowed.length ? { allowed } : { expected: 'nomi_read (target=models)', note: MODEL_NAME_CHECK_HINT.en }) }])
  }
}

const identityOf = (ref: PlanModelChoice) => JSON.stringify([ref.modelKey ?? '', ref.modelVendor ?? '', ref.variantId ?? ''])
const refs = (value?: StoryboardPlan): PlanModelChoice[] => [
  ...(value?.anchors ?? []),
  ...(value?.shots ?? []),
  ...(value?.shots.flatMap((shot) => [
    ...(shot.frames ?? []).flatMap((frame) => (frame.source.kind === 'generate' ? [frame.source] : [])),
    ...(shot.inactiveFirstFrameDraft ? [shot.inactiveFirstFrameDraft] : []),
  ]) ?? []),
].filter((ref): ref is NonNullable<typeof ref> => Boolean(ref?.modelKey || ref?.variantId))

/** 写来的档位换成这个模型自己的那个 id；没有这一档（或没点模型）就退回并列出有哪几档——落地时认不出的档位会按默认档发。 */
function plannedVariantOrRefuse(models: readonly AgentModelEntry[], choice: PlanModelChoice, field: string): string | undefined {
  if (!choice.variantId) return undefined
  const entry = models.find((model) => model.modelId === choice.modelKey && (!choice.modelVendor || model.vendor === choice.modelVendor))
  const archetype = entry && entryArchetype(entry, { variantId: choice.variantId, modelId: entry.modelId })
  const variantId = archetype ? canonicalArchetypeVariantId(archetype, choice.variantId) : ''
  if (variantId) return variantId
  throw inputIssuesRefusal([choice.modelKey ? oneOf(field, archetype?.variants?.map((variant) => variant.id) ?? [])
    : { path: field.replace(/variantId$/, 'modelKey'), kind: 'missing', note: 'name the model with variantId, the default model is still in use' }])
}

/**
 * Agent 新写进方案的模型名和档位换成目录里的标准身份；认不出的整份退回（字段位置 + 可选的几个）。
 * 原稿里已有的（用户选过、现在停用了）照旧留着。
 *
 * 查目录要等，换名字不用等：这里先把目录查回来，交出一个当场换的函数，落盘那一下拿最新那份方案去换。
 * 「查完再整份写回」会把等待期间他改的字冲掉。`plan` = 按等待前那份算出来的结果，只用来判断要不要查目录。
 */
export async function planModelNameResolver(plan: StoryboardPlan, previous?: StoryboardPlan): Promise<<P extends StoryboardPlan>(next: P, latest?: StoryboardPlan) => P> {
  const before = refs(previous).map(identityOf)
  const models = refs(plan).every((ref) => before.includes(identityOf(ref))) ? [] : await listAvailableModelsForAgent()
  return (next, latest) => withCatalogNames(next, new Set([...before, ...refs(latest).map(identityOf)]), models)
}

export async function resolvePlanModelNames(plan: StoryboardPlan, previous?: StoryboardPlan): Promise<StoryboardPlan> {
  return (await planModelNameResolver(plan, previous))(plan)
}

function withCatalogNames<P extends StoryboardPlan>(plan: P, kept: ReadonlySet<string>, models: readonly AgentModelEntry[]): P {
  if (refs(plan).every((ref) => kept.has(identityOf(ref)))) return plan
  const named = <T extends PlanModelChoice>(ref: T, path: string): T => {
    // 只写了模型 id、没说哪家，id 本身一字不差：留着「没点名哪家」，发送时按用户的供应商顺序挑。
    if (!ref.modelKey || (!ref.modelVendor && models.some((model) => model.modelId === ref.modelKey))) return ref
    const identity = plannedNameOrRefuse(models, ref.modelKey, ref.modelVendor, `${path}.modelKey`)
    return { ...ref, modelKey: identity.modelKey, modelVendor: identity.vendor, ...(identity.modeId && !ref.modeId ? { modeId: identity.modeId } : {}) }
  }
  const resolved = <T extends PlanModelChoice>(ref: T, path: string): T => {
    if (!(ref.modelKey || ref.variantId) || kept.has(identityOf(ref))) return ref
    const next = named(ref, path)
    return next.variantId ? { ...next, variantId: plannedVariantOrRefuse(models, next, `${path}.variantId`) } : next
  }
  return {
    ...plan,
    anchors: plan.anchors.map((anchor, index) => resolved(anchor, `anchors.${index}`)),
    shots: plan.shots.map((shot, index) => {
      const next = resolved(shot, `shots.${index}`)
      const frames = next.frames?.map((frame, frameIndex) => (
        frame.source.kind === 'generate'
          ? { ...frame, source: resolved(frame.source, `shots.${index}.frames.${frameIndex}.source`) }
          : frame
      ))
      const inactiveFirstFrameDraft = next.inactiveFirstFrameDraft
        ? resolved(next.inactiveFirstFrameDraft, `shots.${index}.inactiveFirstFrameDraft`)
        : undefined
      return {
        ...next,
        ...(frames ? { frames } : {}),
        ...(inactiveFirstFrameDraft ? { inactiveFirstFrameDraft } : {}),
      }
    }),
  }
}

/** 能选的几个；一个都没有就是这个模型没有这一格。 */
function oneOf(path: string, values: readonly unknown[]): ToolInputIssue {
  return values.length ? { path, kind: 'not_allowed', allowed: values.map(String) } : { path, kind: 'unknown_field' }
}
function valuesOf(path: string, control: ModelParameterControl): ToolInputIssue {
  if (control.options.length) return oneOf(path, control.options.map((option) => option.value))
  const range = numericRangeOf(control)
  return range ? { path, kind: 'out_of_range', min: range.min, max: range.max } : { path, kind: 'wrong_type', expected: control.type }
}

/** 这一镜落到清单里的哪个模型：点了用点的，没点用默认的。要等的先等完，交出来的函数当场就能问。 */
async function landedSurfaceReader() {
  const [models, preference, imageDefault, videoDefault] = await Promise.all([
    listAvailableModelsForAgent().catch(() => []), getVendorPreference(), resolveStoryboardImageDefault(), resolveStoryboardVideoDefault(),
  ])
  const entries = buildModelEntryIndex(models, preference.orderedVendorKeys)
  return (shot: PlanShot, modeId?: string) => {
    const { modelKey, ...choice } = landedModelOf(shot, (shot.shotKind ?? LEGACY_OMITTED_SHOT_KIND) === 'image' ? imageDefault : videoDefault)
    return modelKey ? plannedModelSurface({ ...choice, modelKey, ...(modeId ? { modeId } : {}) }, entries) : undefined
  }
}

/** 助手写来的这一镜，行里记哪个方式；它点的那个收不了放着的画面就不记，并留一句话给它。`before` = 改之前的同一镜。 */
function withStatedMode(shot: PlanShot, before: PlanShot | undefined, surface: ReturnType<Awaited<ReturnType<typeof landedSurfaceReader>>>, notes: string[]): PlanShot {
  if (!shot.modeId || !surface?.archetype) return shot
  const sameModel = before?.modelKey === shot.modelKey && before?.modelVendor === shot.modelVendor
  const { kept, refused } = statedShotMode(surface.archetype, { named: shot.modeId, saved: sameModel ? before?.modeId : undefined, hadPictures: Boolean(before?.frames?.length) }, shot)
  if (!refused) return shot
  const next = { ...shot, modeId: kept?.id }
  notes.push(i18n.t('storyboardEditor.anchorPolicy.modeTakesNoPicture', { index: shot.index, mode: refused.as, applied: resolveShotModeFromInputs(surface.archetype, next).mode?.id }))
  return next
}

/** 整份方案：点名的方式收不了那一镜放着的画面，就不记进行里（和起草、改镜头同一条规矩）。 */
export async function settlePlanModes(plan: StoryboardPlan, previous?: StoryboardPlan): Promise<{ plan: StoryboardPlan; notes: string[] }> {
  const notes: string[] = []
  if (!plan.shots.some((shot) => shot.modeId && shot.frames?.length)) return { plan, notes }
  const surfaceOf = await landedSurfaceReader()
  const before = new Map(previous?.shots.map((shot) => [stableShotId(shot), shot]))
  const shots = plan.shots.map((shot) => withStatedMode(shot, before.get(stableShotId(shot)), surfaceOf(shot), notes))
  return { plan: notes.length ? { ...plan, shots } : plan, notes }
}

/**
 * 改几镜时写来的方式、参数、画幅：对着这一镜改完后真会落到的那个模型查，它没有这一样就整次退回，说清能选哪几个。
 * 落卡时认不出的方式会换成默认、参数会丢掉；不在这里说，就成了「说改了、画布上没变」。
 *
 * 只查这次写来的（`patch`）：老稿里早就不对的不拦，也不改。模型清单读不出来、清单里没有这个模型就不查，照收。
 * 要等的（目录、默认模型）先等完，交出一个当场查的函数，和换名字一样在落盘那一下对着最新那份跑。
 */
export async function shotSettingsCheck(patch: StoryboardPatchShotsInput['patch']): Promise<<P extends StoryboardPlan>(plan: P, shotIndexes: readonly number[], latest: StoryboardPlan) => { plan: P; notes: string[] }> {
  const { modeId, aspectRatio } = patch
  const params = Object.fromEntries(Object.entries(patch.params ?? {}).filter(([, value]) => value !== null))
  if (modeId === undefined && aspectRatio === undefined && !Object.keys(params).length) return (plan) => ({ plan, notes: [] })
  const surfaceOf = await landedSurfaceReader()
  return (plan, shotIndexes, latest) => {
    const notes: string[] = []
    const shots = [...plan.shots]
    const issues = shotIndexes.flatMap((shotIndex): ToolInputIssue[] => {
      const at = `shots.${shotIndex - 1}`
      const surface = surfaceOf(shots[shotIndex - 1]!)
      if (!surface) return []
      if (modeId !== undefined && !surface.modeIds.includes(modeId)) return [oneOf(`${at}.modeId`, surface.modeIds)]
      const shot = withStatedMode(shots[shotIndex - 1]!, latest.shots[shotIndex - 1], surface, notes)
      shots[shotIndex - 1] = shot
      // 参数照这一镜真会用的方式核：没记方式的是按放着的画面和参考现算的那个，不是模型的默认方式。
      const sent = surface.archetype ? resolveShotModeFromInputs(surface.archetype, shot).mode?.id : undefined
      const controls = (sent ? surfaceOf(shot, sent) : surface)?.mode?.params ?? []
      const { changes, written, ratioKey, ratioFits } = landedModeParams(controls, { ...params, ...(aspectRatio === undefined ? {} : { aspectRatio }) })
      const ratio = controls.find((control) => control.key === ratioKey)
      const ratioPath = `${at}.${aspectRatio === undefined ? 'params.aspect_ratio' : 'aspectRatio'}`
      return [
        ...(ratioFits ? [] : [ratio ? valuesOf(ratioPath, ratio) : oneOf(ratioPath, [])]),
        ...Object.keys(written).filter((key) => !controls.some((control) => control.key === key))
          .map((key): ToolInputIssue => ({ path: `${at}.params.${key}`, kind: 'unknown_field', allowed: controls.map((control) => control.key) })),
        ...changes.map(({ key }) => valuesOf(`${at}.params.${key}`, controls.find((control) => control.key === key)!)),
      ]
    })
    if (issues.length) throw inputIssuesRefusal(issues)
    return { plan: notes.length ? { ...plan, shots } : plan, notes }
  }
}
