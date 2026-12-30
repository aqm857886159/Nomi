import type { PlanAnchor, PlanShot, StoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import type { StoryboardDeletion } from './storyboardDeleteUndo'
import { stableShotId } from '../../../../electron/shared/storyboard/storyboardSubjectIdentity'

/** 一笔分镜方案改动（手工与助手共用同一条撤销/重做栈，按先后顺序退回）。 */
export type StoryboardHistoryEntry = Readonly<{
  before: StoryboardPlan
  after: StoryboardPlan
  changeId?: string
  deletion?: StoryboardDeletion
  /** 同一文字格连续打字的合并键；离开格子、换格、换镜或助手改动后清空，不再合并。 */
  textFieldKey?: string
}>

export type StoryboardHistoryStack = Readonly<{
  past: readonly StoryboardHistoryEntry[]
  future: readonly StoryboardHistoryEntry[]
}>

const MAX_STORYBOARD_HISTORY = 50

function sameJson(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b)
}

function singleFramePromptEditKey(shotId: string, before: PlanShot, after: PlanShot): string | null {
  const bFrames = before.frames ?? []
  const aFrames = after.frames ?? []
  if (bFrames.length !== aFrames.length || bFrames.length === 0) return null
  const { frames: _bf, ...restBefore } = before
  const { frames: _af, ...restAfter } = after
  if (!sameJson(restBefore, restAfter)) return null
  let hitFrameId: string | null = null
  for (let i = 0; i < bFrames.length; i += 1) {
    const bf = bFrames[i]!
    const af = aFrames[i]!
    if (bf === af) continue
    if (bf.id !== af.id || bf.role !== af.role || bf.source.kind !== 'generate' || af.source.kind !== 'generate') return null
    if (bf.source.prompt === af.source.prompt) return null
    const { prompt: _bp, ...bSrcRest } = bf.source
    const { prompt: _ap, ...aSrcRest } = af.source
    if (!sameJson(bSrcRest, aSrcRest)) return null
    if (hitFrameId !== null) return null
    hitFrameId = bf.id
  }
  return hitFrameId ? `shot:${shotId}:frame:${hitFrameId}:prompt` : null
}

function singleTransitionPromptEditKey(shotId: string, before: PlanShot, after: PlanShot): string | null {
  const { frameTransitions: bt = [], ...restBefore } = before
  const { frameTransitions: at = [], ...restAfter } = after
  if (!sameJson(restBefore, restAfter)) return null
  const mapBefore = new Map(bt.map((item) => [`${item.fromFrameId}:${item.toFrameId}`, item.prompt]))
  const mapAfter = new Map(at.map((item) => [`${item.fromFrameId}:${item.toFrameId}`, item.prompt]))
  const allKeys = new Set([...mapBefore.keys(), ...mapAfter.keys()])
  let changedKey: string | null = null
  for (const key of allKeys) {
    if ((mapBefore.get(key) ?? '') === (mapAfter.get(key) ?? '')) continue
    if (changedKey !== null) return null
    changedKey = key
  }
  return changedKey ? `shot:${shotId}:transition:${changedKey}:prompt` : null
}

function shotTextFieldKey(before: PlanShot, after: PlanShot): string | null {
  const id = stableShotId(before)
  if (id !== stableShotId(after)) return null
  if (before.prompt !== after.prompt) {
    const { prompt: _bp, promptSegments: _bs, ...restBefore } = before
    const { prompt: _ap, promptSegments: _as, ...restAfter } = after
    return sameJson(restBefore, restAfter) ? `shot:${id}:prompt` : null
  }
  return singleFramePromptEditKey(id, before, after) ?? singleTransitionPromptEditKey(id, before, after)
}

function anchorTextFieldKey(before: PlanAnchor, after: PlanAnchor): string | null {
  if (before.id !== after.id) return null
  if (before.name !== after.name) {
    const { name: _bn, ...restBefore } = before
    const { name: _an, ...restAfter } = after
    return sameJson(restBefore, restAfter) ? `anchor:${before.id}:name` : null
  }
  if (before.description !== after.description) {
    const { description: _bd, ...restBefore } = before
    const { description: _ad, ...restAfter } = after
    return sameJson(restBefore, restAfter) ? `anchor:${before.id}:description` : null
  }
  return null
}

/**
 * 识别「只改了某一个文字格」的编辑并返回格位键，供同一条撤销栈把连续打字合并成一步；
 * 改了多个格、改了结构/参数/参考图或增删镜一律返回 null（单独记一步）。
 */
export function singleTextFieldEditKey(before: StoryboardPlan, after: StoryboardPlan): string | null {
  const { title: bt, scenes: bScenes, anchors: bAnchors, shots: bShots, ...bHeader } = before
  const { title: at, scenes: aScenes, anchors: aAnchors, shots: aShots, ...aHeader } = after
  if (!sameJson(bHeader, aHeader)) return null

  const keys: string[] = []
  if (bt !== at) keys.push('plan:title')

  const beforeScenes = bScenes ?? []
  const afterScenes = aScenes ?? []
  if (beforeScenes.length !== afterScenes.length) return null
  for (let i = 0; i < beforeScenes.length; i += 1) {
    const bs = beforeScenes[i]!
    const as = afterScenes[i]!
    if (bs === as) continue
    if (bs.id !== as.id || bs.title === as.title) return null
    const { title: _bt, ...bRest } = bs
    const { title: _at, ...aRest } = as
    if (!sameJson(bRest, aRest)) return null
    keys.push(`scene:${bs.id}:title`)
  }

  if (bAnchors.length !== aAnchors.length) return null
  for (let i = 0; i < bAnchors.length; i += 1) {
    const ba = bAnchors[i]!
    const aa = aAnchors[i]!
    if (ba === aa) continue
    const key = anchorTextFieldKey(ba, aa)
    if (!key) return null
    keys.push(key)
  }

  if (bShots.length !== aShots.length) return null
  for (let i = 0; i < bShots.length; i += 1) {
    const bs = bShots[i]!
    const as = aShots[i]!
    if (bs === as) continue
    const key = shotTextFieldKey(bs, as)
    if (!key) return null
    keys.push(key)
  }

  return keys.length === 1 ? keys[0]! : null
}

function shotBoundAnchorIds(shot: PlanShot): Set<string> {
  const ids = new Set<string>()
  for (const bindings of Object.values(shot.referenceBindings ?? {})) {
    for (const binding of bindings ?? []) {
      if (binding?.anchorId) ids.add(binding.anchorId)
    }
  }
  return ids
}

/** 创作者手工删掉带有 anchorId 的参考图时，把该锚记进 autoReferenced，撤回/重做重跑自动引用时不会再冒出来。 */
export function rememberDeletedAnchorRefs(before: StoryboardPlan, after: StoryboardPlan): StoryboardPlan {
  const beforeById = new Map(before.shots.map((shot) => [stableShotId(shot), shot]))
  let changed = false
  const shots = after.shots.map((shot) => {
    const prior = beforeById.get(stableShotId(shot))
    if (!prior || prior.referenceBindings === shot.referenceBindings) return shot
    const priorAnchors = shotBoundAnchorIds(prior)
    if (!priorAnchors.size) return shot
    const nextAnchors = shotBoundAnchorIds(shot)
    const dropped = [...priorAnchors].filter((id) => !nextAnchors.has(id))
    if (!dropped.length) return shot
    const recorded = new Set(shot.autoReferenced ?? [])
    const missing = dropped.filter((id) => !recorded.has(id))
    if (!missing.length) return shot
    changed = true
    return { ...shot, autoReferenced: [...recorded, ...missing] }
  })
  return changed ? { ...after, shots } : after
}

export function pushStoryboardHistory(
  map: Record<string, StoryboardHistoryStack>,
  designId: string,
  entry: StoryboardHistoryEntry,
): Record<string, StoryboardHistoryStack> {
  const prev = map[designId]?.past ?? []
  const textFieldKey = !entry.changeId && !entry.deletion ? singleTextFieldEditKey(entry.before, entry.after) ?? undefined : undefined
  const top = prev.at(-1)
  if (textFieldKey && top && !top.changeId && !top.deletion && top.textFieldKey === textFieldKey) {
    const coalesced: StoryboardHistoryEntry = { ...top, after: entry.after }
    return { ...map, [designId]: { past: [...prev.slice(0, -1), coalesced], future: [] } }
  }
  const nextEntry: StoryboardHistoryEntry = textFieldKey ? { ...entry, textFieldKey } : entry
  const past = prev.length >= MAX_STORYBOARD_HISTORY
    ? [...prev.slice(prev.length - MAX_STORYBOARD_HISTORY + 1), nextEntry]
    : [...prev, nextEntry]
  return { ...map, [designId]: { past, future: [] } }
}

/** 离开正在打字的格子时封口：下次再点回同一格会另起一步。 */
export function sealStoryboardHistoryEntry(
  map: Record<string, StoryboardHistoryStack>,
  designId: string,
): Record<string, StoryboardHistoryStack> {
  const stack = map[designId]
  const top = stack?.past.at(-1)
  if (!stack || !top?.textFieldKey) return map
  const { textFieldKey: _sealed, ...sealedTop } = top
  return { ...map, [designId]: { ...stack, past: [...stack.past.slice(0, -1), sealedTop] } }
}

export function unsealStripped(entry: StoryboardHistoryEntry): StoryboardHistoryEntry {
  if (!entry.textFieldKey) return entry
  const { textFieldKey: _sealed, ...rest } = entry
  return rest
}

export function dropStoryboardHistory(
  map: Record<string, StoryboardHistoryStack>,
  designIds: readonly string[],
): Record<string, StoryboardHistoryStack> {
  if (!designIds.length) return map
  let changed = false
  const next = { ...map }
  for (const id of designIds) {
    if (id in next) {
      delete next[id]
      changed = true
    }
  }
  return changed ? next : map
}
