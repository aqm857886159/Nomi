import { inputIssuesRefusal, type ToolInputIssue } from '../../../../electron/shared/agentLane/toolInputIssues'
import { MODEL_NAME_CHECK_HINT } from '../../../../electron/shared/generationFailureCopy'
import { plannedNodeIdentity } from '../../../../electron/shared/agentCapabilities/canvasWrite'
import { canonicalArchetypeVariantId, EVERY_VARIANT, resolveArchetypeVariant } from '../../../../electron/shared/modelArchetypes'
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
const anchorRef = (id: string) => JSON.stringify(['anchor', id])
const shotRef = (shot: PlanShot) => JSON.stringify(['shot', stableShotId(shot)])
const frameRef = (shot: PlanShot, frameId: string) => JSON.stringify(['frame', stableShotId(shot), frameId])
const inactiveFrameRef = (shot: PlanShot) => JSON.stringify(['inactive-frame', stableShotId(shot)])

/** The previous address belongs to this subject alone. Another new row cannot inherit its validation. */
function refs(plan?: StoryboardPlan): Map<string, string> {
  const result = new Map<string, string>()
  const remember = (ref: PlanModelChoice, subject: string) => {
    if (ref.modelKey || ref.variantId) result.set(subject, identityOf(ref))
  }
  for (const anchor of plan?.anchors ?? []) remember(anchor, anchorRef(anchor.id))
  for (const shot of plan?.shots ?? []) {
    remember(shot, shotRef(shot))
    for (const frame of shot.frames ?? []) {
      if (frame.source.kind === 'generate') remember(frame.source, frameRef(shot, frame.id))
    }
    if (shot.inactiveFirstFrameDraft) remember(shot.inactiveFirstFrameDraft, inactiveFrameRef(shot))
  }
  return result
}

/** 新写的档位（含省略档位时的实际默认档）只问已选渠道的那个档案。 */
function plannedVariantOrRefuse(entries: ReadonlyMap<string, AgentModelEntry>, choice: PlanModelChoice, field: string): string | undefined {
  const entry = choice.modelKey && choice.modelVendor ? entries.get(`${choice.modelVendor}::${choice.modelKey}`) : undefined
  const archetype = entry && entryArchetype(entry, EVERY_VARIANT)
  if (!choice.variantId) return archetype ? resolveArchetypeVariant(archetype, { modelId: choice.modelKey })?.id : undefined
  const variantId = archetype ? canonicalArchetypeVariantId(archetype, choice.variantId) : ''
  if (variantId) return variantId
  throw inputIssuesRefusal([choice.modelKey ? oneOf(field, archetype?.variants?.map((variant) => variant.id) ?? [])
    : { path: field.replace(/variantId$/, 'modelKey'), kind: 'missing', note: 'name the model with variantId, the default model is still in use' }])
}

/**
 * Agent 新写进方案的模型、渠道和档位固定为目录里的标准身份。认不出的整份退回。
 * 原稿里同一主体已有的选择照旧留着（包括旧盘缺渠道、用户选过但现在已停用的地址）。
 * 查目录要等，定下来的函数在落盘时核对最新主体，避免覆盖等待期间的用户编辑。
 */
export async function planModelNameResolver(plan: StoryboardPlan, previous?: StoryboardPlan): Promise<<P extends StoryboardPlan>(next: P, latest?: StoryboardPlan) => P> {
  const before = refs(previous)
  const needsCatalog = [...refs(plan)].some(([subject, identity]) => before.get(subject) !== identity)
  const [models, preference] = needsCatalog ? await Promise.all([listAvailableModelsForAgent(), getVendorPreference()]) : [[], { orderedVendorKeys: [] }] as const
  const entries = buildModelEntryIndex(models, preference.orderedVendorKeys)
  return (next, latest) => withCatalogNames(next, before, refs(latest), models, entries)
}

export async function resolvePlanModelNames(plan: StoryboardPlan, previous?: StoryboardPlan): Promise<StoryboardPlan> {
  return (await planModelNameResolver(plan, previous))(plan)
}

function withCatalogNames<P extends StoryboardPlan>(plan: P, before: ReadonlyMap<string, string>, latest: ReadonlyMap<string, string>, models: readonly AgentModelEntry[], entries: ReadonlyMap<string, AgentModelEntry>): P {
  const kept = (subject: string, identity: string) => before.get(subject) === identity || latest.get(subject) === identity
  if ([...refs(plan)].every(([subject, identity]) => kept(subject, identity))) return plan
  const named = <T extends PlanModelChoice>(ref: T, path: string): T => {
    if (!ref.modelKey) return ref
    // 精确裸 ID 按同一目录索引的用户渠道顺序定地址；明确点名的渠道仍走身份校验，不可换成同名另一家。
    const exact = ref.modelVendor ? undefined : entries.get(ref.modelKey)
    if (exact?.vendor) return { ...ref, modelKey: exact.modelId, modelVendor: exact.vendor }
    const identity = plannedNameOrRefuse(models, ref.modelKey, ref.modelVendor, `${path}.modelKey`)
    if (!identity.vendor) throw inputIssuesRefusal([{ path: `${path}.modelVendor`, kind: 'missing', expected: 'nomi_read (target=models)' }])
    return { ...ref, modelKey: identity.modelKey, modelVendor: identity.vendor, ...(identity.modeId && !ref.modeId ? { modeId: identity.modeId } : {}) }
  }
  const resolved = <T extends PlanModelChoice>(ref: T, subject: string, path: string): T => {
    if (!(ref.modelKey || ref.variantId) || kept(subject, identityOf(ref))) return ref
    const next = named(ref, path)
    const variantId = plannedVariantOrRefuse(entries, next, `${path}.variantId`)
    return variantId ? { ...next, variantId } : next
  }
  return {
    ...plan,
    anchors: plan.anchors.map((anchor, index) => resolved(anchor, anchorRef(anchor.id), `anchors.${index}`)),
    shots: plan.shots.map((shot, index) => {
      const next = resolved(shot, shotRef(shot), `shots.${index}`)
      const frames = next.frames?.map((frame, frameIndex) => (
        frame.source.kind === 'generate'
          ? { ...frame, source: resolved(frame.source, frameRef(shot, frame.id), `shots.${index}.frames.${frameIndex}.source`) }
          : frame
      ))
      const inactiveFirstFrameDraft = next.inactiveFirstFrameDraft
        ? resolved(next.inactiveFirstFrameDraft, inactiveFrameRef(shot), `shots.${index}.inactiveFirstFrameDraft`)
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
