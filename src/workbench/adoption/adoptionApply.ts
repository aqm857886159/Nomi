import type { TimelineTextClip, TimelineTransition } from '../timeline/timelineTypes'
import i18n from '../../i18n'
import type { TimelineDiagnostic } from '../timeline/kernel/timelineInspect'
import { editTimeline } from '../timeline/kernel/timelineKernel'
import type { KernelTimeline } from '../timeline/kernel/timelineSavedForm'
import { sameTimelineContent } from '../timeline/timelineCommit'
import type { AdoptionApplyPorts, AdoptionPlacement } from './adoptionTypes'

/**
 * 原子 apply + 全量 compensation（合同 §5）。
 *
 * **为什么必须先全算完再一次写**：旧路径是「算一个写一个」——第 7 个算失败时，
 * 前 6 个已经在轴上了。用户看到的是一条**半落的时间轴**：既不是采纳前的样子，
 * 也不是他要的样子，而且没有任何东西告诉他这是残缺的。
 * 这里把它拆成两段：`buildAdoptedTimeline` 纯计算（不碰 store，失败不留痕），
 * `applyAdoption` 只在**全部算成**之后写一次。
 */

type AdoptionApplyResult =
  | { ok: true; timeline: KernelTimeline; clipIds: string[] }
  | { ok: false; recovered: true; error: string }
  | { ok: false; recovered: false; error: string }

type AdoptionExtras = {
  textClips?: readonly TimelineTextClip[]
  transitions?: readonly TimelineTransition[]
}

/** 每个落点是一步操作，字幕和转场合成最后一步：对得上号的落点才说是它，对不上就照内核的原话说。 */
function refusalText({ code, message, operationIndex }: TimelineDiagnostic, placements: ReadonlyArray<AdoptionPlacement>): string {
  const clip = operationIndex === undefined ? undefined : placements[operationIndex]?.clip
  if (!clip) return message
  if (code === 'track_not_found') return i18n.t('generationCommon.adoption.missingTrack', { track: clip.type })
  if (code === 'clip_id_duplicate') return i18n.t('generationCommon.adoption.duplicateClipId', { id: clip.id })
  if (code === 'place_occupied') return i18n.t('generationCommon.adoption.overlap', { track: clip.type })
  if (code === 'end_frame_invalid') return i18n.t('generationCommon.adoption.invalidDuration', { id: clip.id, start: clip.startFrame, end: clip.endFrame })
  return message
}

/**
 * 把整批落点算成**一个**新的时间轴。任何一处放不下（被占 / 没有收它的轨 / clip id 撞车）
 * 内核就整批拒绝，这里 throw —— 调用方据此走 compensation，绝不部分落地。
 */
export function buildAdoptedTimeline(
  base: KernelTimeline,
  placements: ReadonlyArray<AdoptionPlacement>,
  { textClips = [], transitions = [] }: AdoptionExtras = {},
): KernelTimeline {
  // 字幕按来源节点去重：同一个镜头只留一条故事板字幕（沿用既有 sourceNodeId 语义）。
  const present = new Set(base.textClips.map((clip) => clip.sourceNodeId).filter(Boolean))
  const result = editTimeline(base, [
    ...placements.map((placement) => ({ kind: 'place' as const, clips: [placement], whenOccupied: 'refuse' as const })),
    { kind: 'place', clips: [], textClips: textClips.filter((clip) => !clip.sourceNodeId || !present.has(clip.sourceNodeId)), transitions },
  ])
  if (!result.ok) throw new Error(refusalText(result.diagnostics[0], placements))
  return result.timeline
}

/**
 * 原子 apply。三种结局：
 *  · ok           —— 整批落定，撤销栈**只压一层**（一步 Undo 的依据）。
 *  · recovered    —— 落定失败，但补偿把轴放回了 base：用户看到的还是采纳前的样子。
 *  · !recovered   —— 补也补不回去（needs_recovery）：**保留旧态**，不装作成功。
 */
export function applyAdoption(
  ports: AdoptionApplyPorts,
  placements: ReadonlyArray<AdoptionPlacement>,
  extras: AdoptionExtras = {},
): AdoptionApplyResult {
  const base = ports.readTimeline()
  let next: KernelTimeline
  try {
    next = buildAdoptedTimeline(base, placements, extras)
  } catch (error) {
    // 构建期失败最干净：一个字节都没写过，轴天然还是 base，无需补偿。
    return { ok: false, recovered: true, error: error instanceof Error ? error.message : String(error) }
  }

  try {
    ports.commitTimeline(next, base)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const restored = (() => {
      try { return ports.restoreTimeline(base) } catch { return false }
    })()
    return restored
      ? { ok: false, recovered: true, error: message }
      : { ok: false, recovered: false, error: message }
  }

  // 写完必须**验证**真的写进去了：commitTimeline 不抛不等于生效，
  // 不验证就报成功，就是把「静默丢片」当成功交付。
  const after = ports.readTimeline()
  const landed = new Set(after.tracks.flatMap((track) => track.clips.map((clip) => clip.id)))
  const missing = placements.filter((placement) => !landed.has(placement.clip.id))
  // 验证整棵时间轴，不只验证 clip id：字幕、转场、URL、裁剪参数任何一个不是
  // 刚算好的那份，都属于 apply 不完整，必须走同一条 compensation。
  if (missing.length > 0 || !sameTimelineContent(after, next)) {
    const restored = (() => {
      try { return ports.restoreTimeline(base) } catch { return false }
    })()
    const message = missing.length > 0
      ? i18n.t('generationCommon.adoption.verifyMissing', { count: missing.length })
      : i18n.t('generationCommon.adoption.verifyIncomplete')
    return restored
      ? { ok: false, recovered: true, error: message }
      : { ok: false, recovered: false, error: message }
  }

  return { ok: true, timeline: after, clipIds: placements.map((placement) => placement.clip.id) }
}
