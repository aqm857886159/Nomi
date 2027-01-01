import type { GenerationCanvasNode } from '../../../generationCanvas/model/generationCanvasTypes'
import type { useGenerationCanvasStore } from '../../../generationCanvas/store/generationCanvasStore'
import type { useWorkbenchStore } from '../../../workbenchStore'
import type { StoryboardDesign } from '../../../workbenchTypes'
import { resolveStoryboardImageDefault, resolveStoryboardVideoDefault } from '../../../generationCanvas/agent/availableModels'
import { getUndoJournalGeneration } from '../../../generationCanvas/events/canvasPatchHistory'
import { useGenerationQueueStore, type GenerationQueueEntry } from '../../../generationCanvas/runner/generationQueueStore'
import { deriveAnchorCardRuntimes, deriveStoryboardRowRuntimes } from './storyboardRowStatus'
import { encodeMention, hasMentions, insertAutoMentions, mentionUrlsInOrder, parsePromptSegments, removeMention, type AutoMentionCandidate } from '../../../assets/promptMentions'
import { resultUrl } from '../../../../../electron/shared/canvas/canvasReferenceUrl'
import { resolveModelArchetype } from '../../../../../electron/shared/modelArchetypes'
import type { ArchetypeMode, ModelArchetype } from '../../../../../electron/shared/modelArchetypes/types'
import { resolveShotModeFromInputs } from '../../../../../electron/shared/storyboard/shotFrameResolver'
import type { PlanModelChoice, PlanReferenceBinding, PlanShot, StoryboardPlan } from '../../../generationCanvas/agent/storyboardPlan'
import { LEGACY_OMITTED_SHOT_KIND } from '../../../../../electron/shared/storyboard/storyboardPlan'
import { openingGeneratedFramePlan, patchOpeningGeneratedFrame } from '../../../../../electron/shared/storyboard/shotFrames'
import { stableShotId } from '../../../../../electron/shared/storyboard/storyboardSubjectIdentity'
import { hasUsableResult } from '../../../generationCanvas/runner/generationScopeFacts'
import { resolveKeyframeModel, shotModelChoice } from '../shotRow/shotRowModel'
import { slotAsArray } from '../../../generationCanvas/nodes/controls/archetypeMeta'
import { dismissedIds } from '../../../generationCanvas/store/canvasAutoReference'
import { readReferenceList } from '../../../../../electron/shared/canvas/canvasReferenceList'
import { findAnchorNode, findShotNode } from './storyboardNodeBinding'
import { appendBinding, bindingsOf, removeReferenceWithMention } from '../shotRow/shotReferenceSlots'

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
export type ReadyAnchorImage = { anchorId: string; name: string; url: string; legacyUrl?: string; sourceId?: string; existingOnly?: boolean }

/**
 * 没选模型的镜头和首帧图真会用哪个。报价、带参考、落画布、真发都只问这里；和整方案落画布同一套解析
 * （图片偏好 GPT Image 2、视频偏好 Seedance；解析失败 = 空，不阻断）。
 */
export async function storyboardModelDefaults() {
  const [image, video] = await Promise.all([resolveStoryboardImageDefault(), resolveStoryboardVideoDefault()])
  return { image, video } satisfies StoryboardModelDefaults
}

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

export function autoReferenceShot(
  shot: PlanShot, ready: readonly ReadyAnchorImage[], knownNames: readonly string[] = [],
  defaults: StoryboardModelDefaults = {}, node?: GenerationCanvasNode,
): PlanShot {
  const choice = shotModelChoice(shot, node)
  const dismissed = node && dismissedIds(node)
  const offered = dismissed?.length ? ready.filter(image => !image.sourceId || !dismissed.includes(image.sourceId)) : ready
  return autoReferenceTarget(shot, offered, knownNames, choice.modelKey ? choice : modelInUse(shot, defaults))
}

/** 画布上叉掉的自动参考，后来投影其他改动或从分镜发，也不把它放回去。老卡仍在用的图继续保留。 */
export function respectCanvasDismissals(
  plan: StoryboardPlan, shot: PlanShot, node: GenerationCanvasNode, nodes: readonly GenerationCanvasNode[],
): PlanShot {
  const designId = node.meta?.storyboardDesignId
  if (typeof designId !== 'string' || !shot.autoReferenced?.length) return shot
  const dismissed = dismissedIds(node)
  if (!dismissed.length) return shot
  const kept = readReferenceList(node.meta)
  let next = shot
  for (const ref of bindingsOf(shot.referenceBindings, 'image_ref')) {
    if (!ref.anchorId || !shot.autoReferenced.includes(ref.anchorId) || kept.includes(ref.url)) continue
    const anchor = plan.anchors.find(card => card.id === ref.anchorId)
    const source = anchor && findAnchorNode(nodes, designId, anchor)
    if (!source || !dismissed.includes(source.id)) continue
    const removed = removeReferenceWithMention(next.prompt, next.referenceBindings, 'image_ref', ref.url)
    if (removed) next = { ...next, prompt: removed.prompt, referenceBindings: removed.bindings }
  }
  return next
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
): P {
  if (!ready.length) return plan
  const knownNames = plan.anchors.map((anchor) => anchor.name)
  let changed = false
  const shots = plan.shots.map((shot) => {
    if (settledShotIds.has(stableShotId(shot))) return shot
    let next = autoReferenceShot(shot, ready, knownNames, defaults, landed?.get(shot))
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

type ReferenceScope = { sourceIds?: ReadonlySet<string>; shotIds?: ReadonlySet<string> }

/** 新出图、撤销和预估未出图的参考卡共用同一个判据。已在用的图参与排序，不因另一张出图而补进旧镜头。 */
export function autoReferenceFromCanvas<P extends StoryboardPlan>(
  plan: P,
  designId: string,
  nodes: GenerationCanvasNode[],
  entries: readonly GenerationQueueEntry[],
  defaults?: StoryboardModelDefaults,
  scope: ReferenceScope = {},
): P {
  const ready = deriveAnchorCardRuntimes({ plan, designId, nodes })
    .filter(card => card.node && card.visual && card.referenceUrl && !card.generating)
    .map(card => ({
      sourceId: card.node!.id,
      existingOnly: scope.sourceIds && !scope.sourceIds.has(card.node!.id),
      anchorId: card.anchor.id,
      name: card.anchor.name,
      url: card.referenceUrl!,
      ...(card.displayUrl && card.displayUrl !== card.referenceUrl ? { legacyUrl: card.displayUrl } : {}),
    }))
  if (!ready.some(image => !image.existingOnly)) return plan
  const active = new Set(entries.filter(entry => entry.state === 'queued' || entry.state === 'running').map(entry => entry.nodeId))
  const rows = deriveStoryboardRowRuntimes({ plan, designId, nodes, imageModelOptions: [], videoModelOptions: [] })
  const settled = new Set(rows.filter(row => (scope.shotIds && !scope.shotIds.has(stableShotId(row.shot)))
    || hasUsableResult(row.exec.node) || hasUsableResult(row.exec.keyframeNode) || row.exec.displayUrl || row.exec.status === 'generating' || row.exec.status === 'recoverable'
    || (row.exec.node && active.has(row.exec.node.id)) || (row.exec.keyframeNode && active.has(row.exec.keyframeNode.id))).map(row => stableShotId(row.shot)))
  const landed = new Map(rows.flatMap(row => row.exec.node ? [[row.shot, row.exec.node] as const] : []))
  return autoReferencePlan(plan, ready, settled, defaults, landed)
}

type Workbench = typeof useWorkbenchStore.getState
type Canvas = typeof useGenerationCanvasStore.getState
const pending = new Map<string, Set<Promise<void>>>()

/** 参考波结束只等已经触发的默认模型查询，不在生成入口再选一遍参考。 */
export async function waitForStoryboardReferences(designId: string): Promise<void> {
  const writes = pending.get(designId)
  if (writes) await Promise.all(writes)
}

function attachReadyImages(
  design: StoryboardDesign, scope: ReferenceScope, workbench: Workbench, canvas: Canvas,
): void {
  const { documentId, id: designId, plan } = design
  const generation = getUndoJournalGeneration()
  const apply = (defaults?: StoryboardModelDefaults) => {
    if (generation !== getUndoJournalGeneration()) return
    workbench().editStoryboardPlan({ documentId, designId, recordHistory: false }, latest =>
      autoReferenceFromCanvas(latest, designId, canvas().nodes, useGenerationQueueStore.getState().entries, defaults, scope))
  }
  const needsDefaults = plan.shots.some(shot => {
    const frame = openingGeneratedFramePlan(shot)
    return (frame && !frame.modelKey) || (!shot.modelKey && !shotModelChoice(shot, findShotNode(canvas().nodes, designId, shot)).modelKey)
  })
  // 已选好模型的镜先接上，不能让其他镜的默认模型查询拖住画布上的单张生成。
  apply()
  if (!needsDefaults) return
  const writes = pending.get(designId) ?? new Set<Promise<void>>()
  pending.set(designId, writes)
  const write = storyboardModelDefaults().then(apply).finally(() => {
    writes.delete(write)
    if (!writes.size) pending.delete(designId)
  })
  writes.add(write)
}

/** 只处理这一笔新就绪的参考卡。读盘、重放、撤销由画布提交口排除。 */
export function attachNewStoryboardImages(before: readonly GenerationCanvasNode[], workbench: Workbench, canvas: Canvas): void {
  const { nodes } = canvas()
  if (nodes === before) return
  const changed = new Map<string, Set<string>>()
  for (const [index, node] of nodes.entries()) {
    if (node === before[index] || !node.result || node.status === 'running' || node.status === 'queued') continue
    const designId = node.meta?.storyboardDesignId
    if (typeof designId !== 'string' || (!node.meta?.anchorId && !node.meta?.referenceSheet)) continue
    const prior = before[index]?.id === node.id ? before[index] : before.find(value => value.id === node.id)
    // 复制进来的成品卡不算刚出图。只认已在画布上的卡拿到结果或结束生成。
    if (!prior || (prior.status !== 'running' && prior.status !== 'queued' && resultUrl(prior.result) === resultUrl(node.result))) continue
    const ids = changed.get(designId) ?? new Set<string>()
    ids.add(node.id)
    changed.set(designId, ids)
  }
  if (!changed.size) return
  for (const designs of Object.values(workbench().storyboardDesignsByDocumentId)) {
    for (const design of designs) {
      const sourceIds = changed.get(design.id)
      if (sourceIds) attachReadyImages(design, { sourceIds }, workbench, canvas)
    }
  }
}

/** 首帧在定妆图之后启用时，只补新启用的行。普通打字不触发。 */
export function attachOpeningFrameImages(design: StoryboardDesign, before: StoryboardPlan, workbench: Workbench, canvas: Canvas): void {
  if (!design.plan.anchors.length || before.shots === design.plan.shots) return
  const enabled = new Set(before.shots.filter(openingGeneratedFramePlan).map(stableShotId))
  const shotIds = new Set(design.plan.shots.filter(shot => openingGeneratedFramePlan(shot) && !enabled.has(stableShotId(shot))).map(stableShotId))
  if (shotIds.size) attachReadyImages(design, { shotIds }, workbench, canvas)
}

const fullUrlMaps = new WeakMap<readonly GenerationCanvasNode[], ReadonlyMap<string, string>>()
/** 画布上每张图的小图地址 → 原图地址。一份画布只算一次：改一处方案要把每一镜都投影一遍。 */
function thumbnailToFullUrlMap(nodes: readonly GenerationCanvasNode[]): ReadonlyMap<string, string> {
  const known = fullUrlMaps.get(nodes)
  if (known) return known
  const map = new Map<string, string>()
  fullUrlMaps.set(nodes, map)
  for (const node of nodes) {
    for (const entry of [...(node.history ?? []), node.result]) {
      if (!entry) continue
      const thumb = typeof entry.thumbnailUrl === 'string' ? entry.thumbnailUrl.trim() : ''
      const full = resultUrl(entry)
      if (thumb && full && thumb !== full) map.set(thumb, full)
    }
  }
  return map
}

/** 一段词里的 @ 若还指着小图，换成原图。画布上自己改过的词和方案里的词用同一条。 */
export const upgradePromptReferenceUrls = (prompt: string, nodes: readonly GenerationCanvasNode[]): string =>
  upgradeMentionUrls(prompt, thumbnailToFullUrlMap(nodes))

function upgradeMentionUrls(prompt: string, map: ReadonlyMap<string, string>): string {
  if (!prompt || !hasMentions(prompt)) return prompt
  let changed = false
  const next = parsePromptSegments(prompt).map((segment) => {
    if (segment.type !== 'mention') return segment.value
    const upgraded = map.get(segment.url)
    if (upgraded && upgraded !== segment.url) {
      changed = true
      return encodeMention(upgraded)
    }
    return encodeMention(segment.url)
  }).join('')
  return changed ? next : prompt
}

function upgradeReferenceBindings(
  bindings: PlanShot['referenceBindings'],
  map: ReadonlyMap<string, string>,
): PlanShot['referenceBindings'] {
  if (!bindings) return bindings
  let changed = false
  const next: Record<string, PlanReferenceBinding[]> = {}
  for (const [slotKey, bucket] of Object.entries(bindings)) {
    if (!Array.isArray(bucket)) { next[slotKey] = bucket; continue }
    const seen = new Set<string>()
    const upgradedBucket: PlanReferenceBinding[] = []
    for (const binding of bucket) {
      const upgraded = binding?.url ? map.get(binding.url) : undefined
      const url = upgraded ?? binding?.url
      if (upgraded && upgraded !== binding.url) changed = true
      if (url && seen.has(url)) { changed = true; continue }
      if (url) seen.add(url)
      upgradedBucket.push(upgraded && upgraded !== binding.url ? { ...binding, url } : binding)
    }
    next[slotKey] = upgradedBucket
  }
  return changed ? next : bindings
}

/**
 * 老项目兼容（只在生成/草稿阶段运行，不在打开项目时改盘）：
 * 方案里绑定的参考图、提示词里的 @、画面计划里的绑定若仍存着画布节点的小图地址（result.thumbnailUrl），
 * 按画布节点认回对应的原图地址（result.url），两处一起换以保持 @imageN 编号一致；
 * 节点已删、认不回来的照旧用小图发，不报错拦住。
 */
export function upgradeShotReferenceUrls(shot: PlanShot, nodes: readonly GenerationCanvasNode[]): PlanShot {
  const map = thumbnailToFullUrlMap(nodes)
  if (map.size === 0) return shot
  const prompt = upgradeMentionUrls(shot.prompt, map)
  const referenceBindings = upgradeReferenceBindings(shot.referenceBindings, map)
  let framesChanged = false
  const frames = shot.frames?.map((frame) => {
    if (frame.source.kind === 'generate') {
      const framePrompt = upgradeMentionUrls(frame.source.prompt, map)
      const frameBindings = upgradeReferenceBindings(frame.source.referenceBindings, map)
      if (framePrompt === frame.source.prompt && frameBindings === frame.source.referenceBindings) return frame
      framesChanged = true
      return {
        ...frame,
        source: {
          ...frame.source,
          prompt: framePrompt,
          ...(frameBindings !== undefined ? { referenceBindings: frameBindings } : {}),
        },
      }
    }
    const bindingUrl = frame.source.binding.url
    const upgraded = bindingUrl ? map.get(bindingUrl) : undefined
    if (!upgraded || upgraded === bindingUrl) return frame
    framesChanged = true
    return { ...frame, source: { ...frame.source, binding: { ...frame.source.binding, url: upgraded } } }
  })
  let transitionsChanged = false
  const frameTransitions = shot.frameTransitions?.map((transition) => {
    const nextPrompt = upgradeMentionUrls(transition.prompt, map)
    if (nextPrompt === transition.prompt) return transition
    transitionsChanged = true
    return { ...transition, prompt: nextPrompt }
  })
  if (prompt === shot.prompt && referenceBindings === shot.referenceBindings && !framesChanged && !transitionsChanged) return shot
  return {
    ...shot,
    prompt,
    ...(referenceBindings !== undefined ? { referenceBindings } : {}),
    ...(framesChanged ? { frames } : {}),
    ...(transitionsChanged ? { frameTransitions } : {}),
  }
}
