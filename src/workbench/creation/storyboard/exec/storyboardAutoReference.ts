import type { GenerationCanvasNode } from '../../../generationCanvas/model/generationCanvasTypes'
import type { GenerationQueueEntry } from '../../../generationCanvas/runner/generationQueueStore'
import { deriveAnchorCardRuntimes, deriveStoryboardRowRuntimes } from './storyboardRowStatus'
import { insertAutoMentions, mentionUrlsInOrder, removeMention, type AutoMentionCandidate } from '../../../assets/promptMentions'
import { resolveModelArchetype } from '../../../../../electron/shared/modelArchetypes'
import type { ArchetypeMode, ModelArchetype } from '../../../../../electron/shared/modelArchetypes/types'
import type { PlanReferenceBinding, PlanShot, StoryboardPlan } from '../../../generationCanvas/agent/storyboardPlan'
import { openingGeneratedFramePlan, patchOpeningGeneratedFrame } from '../../../../../electron/shared/storyboard/shotFrames'
import { stableShotId } from '../../../../../electron/shared/storyboard/storyboardSubjectIdentity'
import { hasUsableResult } from '../../../generationCanvas/runner/generationScopeFacts'
import { keyframeNodeModel, resolveKeyframeModel } from '../shotRow/shotRowModel'
import { slotAsArray } from '../../../generationCanvas/nodes/controls/archetypeMeta'
import { appendBinding, bindingsOf } from '../shotRow/shotReferenceSlots'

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
 * 这一镜当前模式收不了参考图时（如 Agent 默认的「文生视频」）：**同一个模型**里有能收参考图的模式就切过去
 * （设计卡 §B 方案 A，协调会话认可：只切一次、只在同一模型内、切之前「生成」上的报价照常显示）；否则这一镜不补。
 * 切过的模式写进账本同一条，用户切回去不会被再切一次。
 *
 * 判断「名字包含」时用方案里**全部**参考卡的名字（不只出了图的那几张），见 `insertAutoMentions` 的 `knownNames`。
 */

type ReferenceTarget = Pick<PlanShot, 'prompt' | 'modelKey' | 'modelVendor' | 'modeId' | 'variantId' | 'referenceBindings' | 'autoReferenced'>
export type ReadyAnchorImage = { anchorId: string; name: string; url: string }

function shotArchetype(shot: ReferenceTarget): ModelArchetype | null {
  if (!shot.modelKey) return null
  return resolveModelArchetype({ modelKey: shot.modelKey, vendorKey: shot.modelVendor ?? null }, { variant: { variantId: shot.variantId, modelId: shot.modelKey } })
}

function currentMode(archetype: ModelArchetype, shot: ReferenceTarget): ArchetypeMode | undefined {
  return archetype.modes.find((mode) => mode.id === (shot.modeId ?? archetype.defaultModeId)) ?? archetype.modes[0]
}

/** The mode selected by the same archetype resolution used during auto-reference. */
export function autoReferencedMode(shot: PlanShot): ArchetypeMode | null {
  const archetype = shotArchetype(shot)
  return archetype ? currentMode(archetype, shot) ?? null : null
}

function takesImageReference(mode: ArchetypeMode | undefined): boolean {
  return Boolean(mode?.slots.some((slot) => slot.kind === 'image_ref'))
}

/**
 * 这一镜放参考图的模式：当前模式收得了就是它；收不了 → 同模型里第一个收参考图、
 * 且除参考图之外没有别的必填槽的模式（切过去就能跑，不会把镜头切成「缺首帧」）。
 */
function referenceMode(archetype: ModelArchetype, shot: ReferenceTarget): ArchetypeMode | null {
  const mode = currentMode(archetype, shot)
  if (takesImageReference(mode)) return mode ?? null
  return imageReferenceMode(archetype)
}

/**
 * 同一个模型里「能收参考图、切过去就能跑」的模式（除参考图外没有别的必填槽）。
 * 自动引用切模式、行上那枚「+」切模式，问的都是它——同一条规则，不各写一份。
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

/** 这一镜的文字里提到、又还没补过 @ 的那几张卡。补 @ 和「先出哪几张卡」用同一把尺。 */
export function mentionedAnchorImages(shot: Pick<PlanShot, 'prompt' | 'autoReferenced'>, ready: readonly ReadyAnchorImage[], knownNames: readonly string[]) {
  const candidates: AutoMentionCandidate[] = ready.map((image) => ({ key: image.anchorId, name: image.name, url: image.url }))
  return insertAutoMentions(shot.prompt, candidates, shot.autoReferenced ?? [], knownNames)
}

/**
 * 一镜（调用方保证它还没出结果）：补 @ + 绑参考（+ 必要时切模式）。没有变化就原样返回同一个对象。
 * `knownNames` = 方案里全部参考卡的名字。
 */
function autoReferenceTarget<T extends ReferenceTarget>(shot: T, ready: readonly ReadyAnchorImage[], knownNames: readonly string[]): T {
  if (!ready.length) return shot
  const archetype = shotArchetype(shot)
  if (!archetype) return shot
  const mode = referenceMode(archetype, shot)
  if (!mode) return shot
  const slot = mode.slots.find((candidate) => candidate.kind === 'image_ref')!
  const candidates: AutoMentionCandidate[] = ready.map((image) => ({ key: image.anchorId, name: image.name, url: image.url }))
  const result = mentionedAnchorImages(shot, ready, knownNames)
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
  const switched = bindings !== shot.referenceBindings && mode.id !== currentMode(archetype, shot)?.id
  return {
    ...shot,
    prompt,
    ...(bindings ? { referenceBindings: bindings } : {}),
    autoReferenced: nextApplied,
    ...(switched ? { modeId: mode.id } : {}),
  }
}

export function autoReferenceShot(shot: PlanShot, ready: readonly ReadyAnchorImage[], knownNames: readonly string[] = []): PlanShot {
  return autoReferenceTarget(shot, ready, knownNames)
}

/**
 * 整份方案：参考卡出图（或方案打开）时跑一次。`settledShotIds` = 已经出过结果、在跑或可找回的镜（`stableShotId`）——
 * 这些镜**整镜不动**（提示词、参考、模式都不改）。没有变化就原样返回同一个方案对象（调用方据此不写盘）。
 */
export function autoReferencePlan<P extends StoryboardPlan>(
  plan: P,
  ready: readonly ReadyAnchorImage[],
  settledShotIds: ReadonlySet<string> = new Set(),
  keyframeDefaults: Parameters<typeof resolveKeyframeModel>[1] = {},
  keyframeModels: ReadonlyMap<string, ReturnType<typeof keyframeNodeModel>> = new Map(),
): P {
  if (!ready.length) return plan
  const knownNames = plan.anchors.map((anchor) => anchor.name)
  let changed = false
  const shots = plan.shots.map((shot) => {
    if (settledShotIds.has(stableShotId(shot))) return shot
    let next = autoReferenceShot(shot, ready, knownNames)
    const framePlan = openingGeneratedFramePlan(shot)
    if (framePlan) {
      const resolved = resolveKeyframeModel(shot, keyframeModels.get(stableShotId(shot)) ?? keyframeDefaults)
      const target = {
        ...framePlan,
        modelKey: resolved.modelKey,
        modelVendor: resolved.modelVendor,
        modeId: resolved.modeId,
        ...(resolved.variantId ? { variantId: resolved.variantId } : {}),
        prompt: framePlan.prompt?.trim() ? framePlan.prompt : shot.prompt,
      }
      const keyframe = autoReferenceTarget(target, ready, knownNames)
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

/** Editor effects and the reference-to-shot phase boundary share the same ready/settled census. */
export function autoReferenceFromCanvas<P extends StoryboardPlan>(
  plan: P,
  designId: string,
  nodes: GenerationCanvasNode[],
  entries: readonly GenerationQueueEntry[],
  keyframeDefaults?: Parameters<typeof resolveKeyframeModel>[1],
): P {
  const ready = deriveAnchorCardRuntimes({ plan, designId, nodes })
    .filter(card => card.node && card.visual && card.resultUrl && !card.generating)
    .map(card => ({ anchorId: card.anchor.id, name: card.anchor.name, url: card.resultUrl! }))
  const active = new Set(entries.filter(entry => entry.state === 'queued' || entry.state === 'running').map(entry => entry.nodeId))
  const rows = deriveStoryboardRowRuntimes({ plan, designId, nodes, imageModelOptions: [], videoModelOptions: [] })
  const settled = new Set(rows.filter(row => hasUsableResult(row.exec.keyframeNode) || row.exec.resultUrl || row.exec.status === 'generating' || row.exec.status === 'recoverable'
    || (row.exec.node && active.has(row.exec.node.id)) || (row.exec.keyframeNode && active.has(row.exec.keyframeNode.id))).map(row => stableShotId(row.shot)))
  const models = new Map(rows.filter(row => row.exec.keyframeNode?.meta?.modelKey).map(row => [stableShotId(row.shot), keyframeNodeModel(row.exec.keyframeNode)]))
  return autoReferencePlan(plan, ready, settled, keyframeDefaults, models)
}
