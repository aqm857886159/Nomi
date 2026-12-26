import type { TimelineClip } from '../timeline/timelineTypes'
import i18n from '../../i18n'
import { editTimeline } from '../timeline/kernel/timelineKernel'
import type { KernelTimeline } from '../timeline/kernel/timelineSavedForm'
import { sameTimelineContent, withFilmShape } from '../timeline/timelineCommit'
import type { PreviewAspectRatio } from '../workbenchTypes'
import type { AdoptionApplyPorts, AdoptionPlace } from './adoptionTypes'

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

const clipsOf = (place: AdoptionPlace): readonly TimelineClip[] => ('sequence' in place ? place.sequence : place.clips).map(({ clip }) => clip)

/** 把要落的算成**一个**新的时间轴。放不下内核就整批拒绝，这里 throw，绝不部分落地。aspect：这一批来自分镜，它要的画幅同一步换上。 */
export function buildAdoptedTimeline(base: KernelTimeline, place: AdoptionPlace, aspect?: PreviewAspectRatio): KernelTimeline {
  const result = editTimeline(base, [place, ...(aspect ? [{ kind: 'aspect' as const, aspectRatio: aspect, authority: 'storyboard' as const }] : [])])
  if (result.ok) return withFilmShape(base, result.timeline)
  const [{ code, message }] = result.diagnostics
  throw new Error(code === 'place_occupied' ? i18n.t('generationCommon.adoption.overlap', { track: clipsOf(place)[0].type }) : message)
}

/**
 * 原子 apply。三种结局：
 *  · ok           —— 整批落定，撤销栈**只压一层**（一步 Undo 的依据）。
 *  · recovered    —— 落定失败，但补偿把轴放回了 base：用户看到的还是采纳前的样子。
 *  · !recovered   —— 补也补不回去（needs_recovery）：**保留旧态**，不装作成功。
 */
export function applyAdoption(
  ports: AdoptionApplyPorts,
  place: AdoptionPlace,
  aspect?: PreviewAspectRatio,
): AdoptionApplyResult {
  const base = ports.readTimeline()
  const clipIds = clipsOf(place).map((clip) => clip.id)
  let next: KernelTimeline
  try {
    next = buildAdoptedTimeline(base, place, aspect)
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
  const missing = clipIds.filter((id) => !landed.has(id))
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

  return { ok: true, timeline: after, clipIds }
}
