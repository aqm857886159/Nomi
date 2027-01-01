import type { GenerationCanvasNode } from '../../../generationCanvas/model/generationCanvasTypes'
import { overriddenShotFields } from '../../../generationCanvas/model/storyboardOverrides'
import { listPlacementInputs, placeUploadedImages, readParkedReferences } from '../../../../../electron/shared/canvas/canvasReferenceList'
import { dismissedIds } from '../../../generationCanvas/store/canvasAutoReference'
import { insertAutoMentions, mentionUrlsInOrder, removeMention, type AutoMentionCandidate } from '../../../assets/promptMentions'
import { awaitedMediaToken } from '../../../../../electron/shared/canvas/approvedRequest'
import { anchorCarriesOwnMaterial } from '../../../../../electron/shared/storyboard/storyboardPromptCompiler'
import { placeShotInputs } from '../../../../../electron/shared/storyboard/shotInputPlacement'
import type { AnchorCardRuntime } from './storyboardRowStatus'
import { resolveModelArchetype } from '../../../../../electron/shared/modelArchetypes'
import type { ArchetypeMode, ModelArchetype } from '../../../../../electron/shared/modelArchetypes/types'
import { resolveShotModeFromInputs } from '../../../../../electron/shared/storyboard/shotFrameResolver'
import type { PlanModelChoice, PlanReferenceBinding, PlanShot, StoryboardPlan } from '../../../generationCanvas/agent/storyboardPlan'
import { LEGACY_OMITTED_SHOT_KIND } from '../../../../../electron/shared/storyboard/storyboardPlan'
import { openingGeneratedFramePlan, patchOpeningGeneratedFrame } from '../../../../../electron/shared/storyboard/shotFrames'
import { stableShotId } from '../../../../../electron/shared/storyboard/storyboardSubjectIdentity'
import { effectiveShotValue, missingRequiredSlots, resolveKeyframeModel, shotModelChoice } from '../shotRow/shotRowModel'
import { effectiveArchetypeMode, slotAsArray } from '../../../generationCanvas/nodes/controls/archetypeMeta'
import { appendBinding, bindingsOf, boundUrls } from '../shotRow/shotReferenceSlots'

/**
 * 分镜这一侧的**自动引用调用方**（owner 是 `insertAutoMentions`；画布 2026-12-26 起改成写到名字按 Tab 连，不再自动补）。
 *
 * 参考卡出图 → 引用它的每一镜：在提示词里它名字后面补一枚 @，同一张图绑进这一镜的参考框。
 * 两件事一起成、一起不成——只有 @ 没有参考（发不出去）或只有参考没有 @（用户看不见）都不许出现。
 *
 * 「引用它的镜」的判据：提示词的文字里出现了它的名字（与画布同一把尺）。方案里的 `anchorIds`
 * 不单独触发插入——名字不在提示词里就没有「紧跟在名字后面」这个位置，而往末尾塞是用户明确否掉的。
 *
 * 只改**还没出结果、也不在跑**的镜（与画布侧只改未出图节点同一条线，2026-10-06 独立验收 V-1042）：
 * 已经有结果的镜改了提示词，图和词就对不上了。
 *
 * 没选过模式的镜：补上这张参考以后按哪种模式发，由行的主人现算，放着的画面照样算在里面；那种模式没有参考格就不补，有格但放满了行上照样写「这次不发」。
 * 选着的模式收不了参考图时：**同一个模型**里有能收的就放开这个选择、回到自动（设计卡 §B 方案 A，协调会话认可：
 * 只放开一次、只在同一模型内、之前「生成」上的报价照常显示）；否则这一镜不补。算出来的模式不写进行里。
 * 补过的记在账本里，用户选回去不会被再改一次。
 *
 * 自己没选模型的镜，照它真会用的那个默认模型判收不收得了；行上仍然是「没选」。调用方没给默认模型 = 此刻不知道，不补。
 *
 * 判断「名字包含」时用方案里**全部**参考卡的名字（不只出了图的那几张），见 `insertAutoMentions` 的 `knownNames`。
 */

type ReferenceTarget = Pick<PlanShot, 'prompt' | 'modelKey' | 'modelVendor' | 'modeId' | 'variantId' | 'referenceBindings' | 'autoReferenced'>
  & Partial<Pick<PlanShot, 'shotKind' | 'frames' | 'endpointChoice'>>
/** 没选模型的镜头 / 首帧图真会用的那一份，两种各一（异步的主人是 `storyboardModelDefaults`）。 */
export type StoryboardModelDefaults = Readonly<Partial<Record<'image' | 'video', PlanModelChoice>>>
type ReadyAnchorImage = { anchorId: string; name: string; url: string; legacyUrl?: string; sourceId?: string; existingOnly?: boolean }

function shotArchetype({ modelKey, modelVendor, variantId }: PlanModelChoice): ModelArchetype | null {
  if (!modelKey) return null
  return resolveModelArchetype({ modelKey, vendorKey: modelVendor ?? null }, { variant: { variantId, modelId: modelKey } })
}

/** 这一镜真会用的那个模型：自己选过就是它，没选就是这一种镜头的默认。 */
const modelInUse = (shot: PlanShot, defaults: StoryboardModelDefaults): PlanModelChoice =>
  shot.modelKey ? shot : defaults[(shot.shotKind ?? LEGACY_OMITTED_SHOT_KIND) === 'image' ? 'image' : 'video'] ?? {}

/** 补过参考以后这一镜按哪种模式发。 */
export function autoReferencedMode(shot: PlanShot, defaults: StoryboardModelDefaults = {}): ArchetypeMode | null {
  return resolveShotModeFromInputs(shotArchetype(modelInUse(shot, defaults)), shot).mode
}

function takesImageReference(mode: ArchetypeMode | null | undefined): boolean {
  return Boolean(mode?.slots.some((slot) => slot.kind === 'image_ref'))
}

/** 补上这张参考以后这一镜按哪种模式发：选着的收得了就是它，否则照「多了这张」现算；算出来的那种没有参考格就没有。 */
function referenceMode(archetype: ModelArchetype, shot: ReferenceTarget, image: ReadyAnchorImage): ArchetypeMode | null {
  const chosen = archetype.modes.find((mode) => mode.id === shot.modeId)
  if (takesImageReference(chosen)) return chosen!
  const { mode } = resolveShotModeFromInputs(archetype, {
    ...shot, modeId: undefined, referenceBindings: { ...shot.referenceBindings, image_ref: [...bindingsOf(shot.referenceBindings, 'image_ref'), { url: image.url }] },
  })
  return takesImageReference(mode) ? mode : null
}

/**
 * 同一个模型里「能收参考图、切过去就能跑」的模式（除参考图外没有别的必填槽）。
 * 行上那枚「+」切模式问的是它。
 */
export function imageReferenceMode(archetype: ModelArchetype | null | undefined): ArchetypeMode | null {
  return archetype?.modes.find((candidate) => takesImageReference(candidate)
    && candidate.slots.every((slot) => slot.kind === 'image_ref' || slot.min === 0)) ?? null
}

// 长名优先只管识别名字。报价一次补齐、实跑逐张回来，发给模型的 @imageN 都按方案的参考卡顺序。
// 只在 appendBinding 新建的桶内移动刚加的那张，遇到手工绑定或旧版图片就停，绝不重排已有项。
function positionNewReference(refs: PlanReferenceBinding[], ready: readonly ReadyAnchorImage[], automatic: ReadonlySet<string>): void {
  const rank = (ref: PlanReferenceBinding) => ready.findIndex(card => card.anchorId === ref.anchorId && card.url === ref.url)
  const last = refs.length - 1
  if (last < 1) return
  const target = rank(refs[last]!)
  if (target < 0) return
  let index = last
  while (index > 0) {
    const prior = refs[index - 1]!
    if (!prior.anchorId || !automatic.has(prior.anchorId) || rank(prior) <= target) break
    index--
  }
  if (index < last) refs.splice(index, 0, refs.pop()!)
}

/**
 * 这一镜（或首帧计划，各按自己的正文和绑定判）里已经用着这张卡的小图地址，
 * 这一镜就继续用小图地址当它的身份；正文里已经用着原图、或没用过的，用原图。
 * 这样老方案行为与主线一致，生成时再由 `upgradeShotReferenceUrls` 把正文和绑定一起换成原图。
 */
function readyForTarget(ready: readonly ReadyAnchorImage[], shot: ReferenceTarget): readonly ReadyAnchorImage[] {
  if (!ready.some((image) => image.legacyUrl)) return ready
  const promptUrls = new Set(mentionUrlsInOrder(shot.prompt))
  const boundUrls = new Set(
    Object.values(shot.referenceBindings ?? {}).flatMap((bucket) =>
      (Array.isArray(bucket) ? bucket : []).map((binding) => binding?.url).filter((url): url is string => Boolean(url)),
    ),
  )
  let changed = false
  const next = ready.map((image) => {
    if (image.legacyUrl && !promptUrls.has(image.url) && (promptUrls.has(image.legacyUrl) || boundUrls.has(image.legacyUrl))) {
      changed = true
      return { ...image, url: image.legacyUrl }
    }
    return image
  })
  return changed ? next : ready
}

/**
 * 一镜（调用方保证它还没出结果）：补 @ + 绑参考（+ 必要时切模式）。没有变化就原样返回同一个对象。
 * `knownNames` = 方案里全部参考卡的名字。
 */
function autoReferenceTarget<T extends ReferenceTarget>(shot: T, rawReady: readonly ReadyAnchorImage[], knownNames: readonly string[], model: PlanModelChoice): T {
  const ready = readyForTarget(rawReady, shot)
  const incoming = ready.filter(image => !image.existingOnly)
  if (!incoming.length) return shot
  const archetype = shotArchetype(model)
  if (!archetype) return shot
  const mode = referenceMode(archetype, shot, incoming[0]!)
  if (!mode) return shot
  const slot = mode.slots.find((candidate) => candidate.kind === 'image_ref')!
  const candidates: AutoMentionCandidate[] = incoming.map((image) => ({ key: image.anchorId, name: image.name, url: image.url }))
  const result = insertAutoMentions(shot.prompt, candidates, shot.autoReferenced ?? [], knownNames)
  let prompt = result.prompt
  let bindings = shot.referenceBindings
  const applied = new Set(result.applied)
  const automatic = new Set(shot.autoReferenced)
  // Legacy opening prompts may already contain a mention inherited from the
  // video prompt, before the opening image had a binding record of its own.
  const inherited = shot.referenceBindings === undefined
    ? mentionUrlsInOrder(shot.prompt).flatMap(url => candidates.filter(candidate =>
      candidate.url === url && !shot.autoReferenced?.includes(candidate.key)))
    : []
  for (const image of [...inherited, ...result.inserted]) {
    const current = bindingsOf(bindings, slot.kind)
    if (!slotAsArray(slot) && current.length && !current.some(binding => binding.url === image.url)) {
      prompt = removeMention(prompt, image.url)
      applied.delete(image.key)
      continue
    }
    const appended = appendBinding(bindings, slot, { url: image.url, name: image.name, anchorId: image.key }, 'image')
    if (appended.status === 'added') {
      bindings = appended.next
      positionNewReference(bindings[slot.kind]!, ready, automatic)
      automatic.add(image.key)
      continue
    }
    if (appended.status === 'duplicate') continue
    // 参考框满了：@ 也不留（一起成、一起不成），账本也不记，下次有空位还能补。
    prompt = removeMention(prompt, image.url)
    applied.delete(image.key)
  }
  const nextApplied = [...applied]
  const changedApplied = nextApplied.length !== (shot.autoReferenced ?? []).length
  if (prompt === shot.prompt && bindings === shot.referenceBindings && !changedApplied) return shot
  const released = shot.modeId !== undefined && bindings !== shot.referenceBindings && mode.id !== shot.modeId
  return {
    ...shot,
    prompt,
    ...(bindings ? { referenceBindings: bindings } : {}),
    autoReferenced: nextApplied,
    ...(released ? { modeId: undefined } : {}),
  }
}

type CanvasPromptEdit = { before: string; after: string }

/** 画布那张卡已经存在时，待补参考必须以实际使用的正文和格子为输入。先保留已上传图的顺序及原绑定记录。 */
function referenceTargetOnCanvas(shot: PlanShot, node: GenerationCanvasNode, model: PlanModelChoice, ready: readonly ReadyAnchorImage[]): PlanShot {
  const archetype = shotArchetype(model)
  const mode = archetype && effectiveArchetypeMode(archetype, node, { nodes: [node], edges: [] }).mode
  const uploads = listPlacementInputs(node.meta, mode)
  const prior = bindingsOf(shot.referenceBindings, 'image_ref')
  const elsewhere = new Set(Object.keys(shot.referenceBindings ?? {}).filter(key => key !== 'image_ref').flatMap(key => bindingsOf(shot.referenceBindings, key).map(ref => ref.url)))
  for (const frame of shot.frames ?? []) if (frame.source.kind !== 'generate') elsewhere.add(frame.source.binding.url)
  if (mode) {
    const placed = placeUploadedImages(mode, uploads.list, undefined, uploads)
    mode.slots.forEach((slot, index) => {
      if (slot.kind === 'first_frame' || slot.kind === 'last_frame') for (const url of placed.bySlot[index] ?? []) elsewhere.add(url)
    })
  }
  const sameImage = (left: string, right: string) => left === right || ready.some(image =>
    (image.url === left && image.legacyUrl === right) || (image.legacyUrl === left && image.url === right))
  const refs = uploads.list.filter(url => !elsewhere.has(url) && !uploads.parked.has(url)).map(url => ({
    ...prior.find(ref => sameImage(ref.url, url)), url,
  }))
  let prompt = String(effectiveShotValue(shot, node, 'prompt') ?? '')
  const kept = [...uploads.list.filter(url => !uploads.parked.has(url)), ...elsewhere]
  for (const ref of prior) if (!kept.some(url => sameImage(ref.url, url))) prompt = removeMention(prompt, ref.url)
  const referenceBindings = shot.referenceBindings || refs.length ? { ...shot.referenceBindings, image_ref: refs } : undefined
  return { ...shot, prompt, referenceBindings }
}

/** 单镜计算只由整份方案调用，按实际画布输入保护用户编辑。 */
function autoReferenceShot(
  shot: PlanShot, ready: readonly ReadyAnchorImage[], knownNames: readonly string[] = [],
  defaults: StoryboardModelDefaults = {}, node?: GenerationCanvasNode,
  canvasPrompts?: Map<string, CanvasPromptEdit>,
): PlanShot {
  const choice = shotModelChoice(shot, node)
  const model = choice.modelKey ? choice : modelInUse(shot, defaults)
  const dismissed = node && dismissedIds(node)
  const parked = new Set(readParkedReferences(node?.meta))
  const offered = ready.filter(image => (!image.sourceId || !dismissed?.includes(image.sourceId))
    && !parked.has(image.url) && !(image.legacyUrl && parked.has(image.legacyUrl)))
  const target = node ? referenceTargetOnCanvas(shot, node, model, ready) : shot
  const next = autoReferenceTarget(target, offered, knownNames, model)
  // 只是画布已有用户编辑、没有新增自动参考时，绝不因读它而写计划。
  if (next === target) return shot
  if (!node || !overriddenShotFields(node).includes('prompt')) return next
  const before = node.prompt ?? ''
  if (next.prompt !== before) canvasPrompts?.set(node.id, { before, after: next.prompt })
  // 画布正文有显式覆盖；保持方案正文自己的身份，只增删这次确认的参考标记。
  const kept = new Set(bindingsOf(next.referenceBindings, 'image_ref').map(ref => ref.url))
  const prior = bindingsOf(shot.referenceBindings, 'image_ref')
  let prompt = shot.prompt
  for (const ref of prior) if (!kept.has(ref.url)) prompt = removeMention(prompt, ref.url)
  const existing = new Set(bindingsOf(target.referenceBindings, 'image_ref').map(ref => ref.url))
  const added = offered.filter(image => kept.has(image.url) && !existing.has(image.url)).map(image => ({ key: image.anchorId, name: image.name, url: image.url }))
  prompt = insertAutoMentions(prompt, added, shot.autoReferenced ?? [], knownNames).prompt
  return { ...next, prompt }
}

/**
 * 整份方案：参考卡出图时跑一次。`settledShotIds` = 已经出过结果、在跑或可找回的镜（`stableShotId`）——
 * 这些镜**整镜不动**（提示词、参考、模式都不改）。没有变化就原样返回同一个方案对象（调用方据此不写盘）。
 */
export function autoReferencePlan<P extends StoryboardPlan>(
  plan: P,
  ready: readonly ReadyAnchorImage[],
  settledShotIds: ReadonlySet<string> = new Set(),
  defaults: StoryboardModelDefaults = {},
  landed?: ReadonlyMap<PlanShot, GenerationCanvasNode>,
  canvasPrompts?: Map<string, CanvasPromptEdit>,
): P {
  if (!ready.length) return plan
  const knownNames = plan.anchors.map((anchor) => anchor.name)
  let changed = false
  const shots = plan.shots.map((shot) => {
    if (settledShotIds.has(stableShotId(shot))) return shot
    let next = autoReferenceShot(shot, ready, knownNames, defaults, landed?.get(shot), canvasPrompts)
    const framePlan = openingGeneratedFramePlan(shot)
    if (framePlan) {
      const resolved = resolveKeyframeModel(shot, defaults.image)
      const target = {
        ...framePlan,
        modelKey: resolved.modelKey,
        modelVendor: resolved.modelVendor,
        modeId: framePlan.modeId,
        shotKind: 'image' as const,
        ...(resolved.variantId ? { variantId: resolved.variantId } : {}),
        prompt: framePlan.prompt?.trim() ? framePlan.prompt : shot.prompt,
      }
      const keyframe = autoReferenceTarget(target, ready, knownNames, target)
      if (keyframe !== target) next = { ...next, ...patchOpeningGeneratedFrame(next, keyframe) }
      else if (!framePlan.prompt?.trim() && next.prompt !== shot.prompt) {
        // An inherited opening prompt must not pick up the video's new mentions.
        next = { ...next, ...patchOpeningGeneratedFrame(next, { prompt: target.prompt }) }
      }
    }
    if (next !== shot) changed = true
    return next
  })
  return changed ? { ...plan, shots } : plan
}

/** 只在报价和行状态里预演。真实写回只用已出图的卡，永远不把占位地址写进方案。 */
export function referenceImages(cards: readonly AnchorCardRuntime[], includePending = false, sourceIds?: ReadonlySet<string>) {
  const images: ReadyAnchorImage[] = []
  const pending = new Map<string, string>()
  for (const { anchor, node, visual, generating, referenceUrl, displayUrl } of cards) {
    if (!visual) continue
    const identity = { anchorId: anchor.id, name: anchor.name }
    if (node && referenceUrl && !generating) {
      images.push({ ...identity, sourceId: node.id, existingOnly: includePending || (sourceIds !== undefined && !sourceIds.has(node.id)), url: referenceUrl, ...(displayUrl && displayUrl !== referenceUrl ? { legacyUrl: displayUrl } : {}) })
    } else if (includePending && !referenceUrl && !anchorCarriesOwnMaterial(anchor)) {
      const url = awaitedMediaToken(node?.id ?? anchor.id, 'image')
      images.push({ ...identity, sourceId: node?.id, url })
      pending.set(anchor.id, url)
    }
  }
  return { images, pending }
}

/** 确认卡和分镜共用：沿用真出图后的自动引用、落槽和上限。单有 anchorIds 并不代表会用这张图。 */
export function projectReferenceWave(
  current: StoryboardPlan, cards: readonly AnchorCardRuntime[], settled: ReadonlySet<string>, defaults: StoryboardModelDefaults,
  landed?: ReadonlyMap<PlanShot, GenerationCanvasNode>,
) {
  const { images, pending } = referenceImages(cards, true)
  const plan = autoReferencePlan(current, images, settled, defaults, landed)
  const needs = new Map(plan.shots.map(shot => {
    const refs = placeShotInputs(shot, autoReferencedMode(shot, defaults)).references
    const urls = new Set([...boundUrls(refs), ...boundUrls(openingGeneratedFramePlan(shot)?.referenceBindings)])
    const cards = plan.anchors.filter(anchor => pending.has(anchor.id) && urls.has(pending.get(anchor.id)!))
    return [stableShotId(shot), { shot, cards }] as const
  }))
  return {
    plan,
    // 只在整镜所缺的输入都能由卡补齐时才提示先出卡，不能用参考图顶替首帧或视频。
    firstRequiredCard(shot: PlanShot, mode: ArchetypeMode) {
      const projected = needs.get(stableShotId(shot))
      if (!projected?.cards.length || missingRequiredSlots(mode, projected.shot).length) return undefined
      return projected.cards[0]
    },
    shotsNeeding: (unavailable: ReadonlySet<string>) => [...needs].filter(([, { cards }]) => cards.some(card => unavailable.has(card.id))).map(([id]) => id),
    cardsFor: (shots: readonly PlanShot[]) => {
      const wanted = new Set(shots.flatMap(shot => needs.get(stableShotId(shot))?.cards ?? []))
      return plan.anchors.filter(anchor => wanted.has(anchor))
    },
  }
}
