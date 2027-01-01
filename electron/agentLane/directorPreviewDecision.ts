// 3D-BOX 预演挡着花钱时怎么回：每种原因一个码（人看到的那句话跟着码走），给模型的下一步写清它自己能做什么。
import { getDesktopLocale } from '../desktopLocale'
import { uiActionLabel } from '../shared/contracts/uiActionLabels'
import { findInternalId } from '../shared/redaction/internalId'
import type { LaneFailureCode } from '../shared/agentLane/laneToolContract'
import type { DirectorPreviewSpendBlockReason } from '../shared/director/directorPreviewStatus'
import type { RuntimeToolDecision } from '../shared/agentCapabilities/transportContracts'

export type DirectorPreviewBlock = Readonly<{
  nodeId: string
  shotId?: string
  reason: DirectorPreviewSpendBlockReason | 'unrecognized' | 'not_referenced' | 'duration_mismatch'
  failure?: string
  previewAssetId?: string
  /** duration_mismatch：挂上去的预演有多长、这一镜的候选要生成多长（秒）。 */
  previewSeconds?: number
  shotSeconds?: number
}>

/** 新增一种挡住原因而不配码和句子，这张表编不过。认不得的按失败说（fail-closed）。 */
const REASON_CODE: Record<DirectorPreviewBlock['reason'], LaneFailureCode> = {
  rendering: 'director_preview_rendering',
  failed: 'director_preview_failed',
  unrecognized: 'director_preview_failed',
  stale: 'director_preview_stale',
  duration_mismatch: 'director_preview_duration_mismatch',
  not_attached: 'director_preview_not_attached',
  not_referenced: 'director_preview_not_attached',
}

/** 预演挡着的那几镜 → 一句模型读得懂、能照做的话（不出卡、没花钱、下一步是什么）。 */
export function directorPreviewBlockedDecision(blocks: readonly DirectorPreviewBlock[]): Extract<RuntimeToolDecision, { ok: false }> {
  const rendering = blocks.filter((block) => block.reason === 'rendering')
  // 认不得的挡住原因按失败说（fail-closed：照样不出卡，让用户在节点上重渲）
  const failed = blocks.filter((block) => block.reason === 'failed' || block.reason === 'unrecognized')
  const stale = blocks.filter((block) => block.reason === 'stale')
  const unreferenced = blocks.filter((block) => block.reason === 'not_referenced')
  const mismatched = blocks.filter((block) => block.reason === 'duration_mismatch')
  const locale = getDesktopLocale()
  const rerenderLabel = uiActionLabel('directorPreviewRerender', locale)
  const produceLabel = uiActionLabel('directorProduce', locale)
  const retryLabel = uiActionLabel('directorPreviewRetry', locale)
  const readableShotId = (block: DirectorPreviewBlock) => (block.shotId && findInternalId(block.shotId) === null ? block.shotId : null)
  const blockParamId = (block: DirectorPreviewBlock) => (block.shotId ? `shotId=${block.shotId}` : `nodeId=${block.nodeId}`)
  const humanTarget = (list: readonly DirectorPreviewBlock[]) => {
    const ids = list.map(readableShotId)
    return ids.every((id): id is string => id !== null)
      ? ids.join(', ')
      : (list.length === 1 ? 'that video shot' : `${list.length} video shots`)
  }
  if (!rendering.length && !failed.length && stale.length) {
    return { ok: false, code: REASON_CODE.stale,
      message: `No spend card was shown and nothing was spent: the 3D-BOX preview attached to ${humanTarget(stale)} is out of date — the user changed the 3D-BOX scene after it was rendered, so generating now would follow the old preview. `
        + `Tell the user to click "${rerenderLabel}" on that video shot (or "${produceLabel}" in the 3D-BOX director view); call generate again once look_at_canvas shows preview=ready.` }
  }
  const unattached = blocks.filter((block) => block.reason === 'not_attached')
  if (!rendering.length && !failed.length && unattached.length) {
    return { ok: false, code: REASON_CODE.not_attached,
      message: `No spend card was shown and nothing was spent: the 3D-BOX preview for ${humanTarget(unattached)} is not attached yet. `
        + `Tell the user to click "${produceLabel}" in the 3D-BOX director view; call generate again once look_at_canvas shows preview=ready.` }
  }
  if (!rendering.length && !failed.length && mismatched.length) {
    const seconds = (value: number | undefined) => `${Number((value ?? 0).toFixed(2))}s`
    const hasInternalOrUnlabeled = mismatched.some((block) => readableShotId(block) === null)
    const detail = mismatched.map((block) => {
      const label = readableShotId(block)
      return `${label ? `shot ${label}` : (mismatched.length === 1 ? 'that video shot' : 'one of the video shots')} is ${seconds(block.previewSeconds)} but ${label ? 'that shot ' : ''}would be generated as ${seconds(block.shotSeconds)}`
    }).join('; ')
    const toolRefs = hasInternalOrUnlabeled
      ? ` Tool arguments (internal, not shown in UI): ${mismatched.map(blockParamId).join(', ')}.`
      : ''
    return { ok: false, code: REASON_CODE.duration_mismatch,
      message: `No spend card was shown and nothing was spent: the 3D-BOX preview for ${detail}. Fix the length yourself with update_shots (same operationId; include shotId if set) or stage_camera/stage_cast, then call generate again. Ask the user first only if that changes a length he set himself.${toolRefs}` }
  }
  if (!rendering.length && !failed.length && unreferenced.length) {
    const ids = unreferenced.map(readableShotId)
    const summary = ids.every((id): id is string => id !== null)
      ? unreferenced.map((block) => `shot ${block.shotId} needs preview video in references`).join('; ')
      : `${unreferenced.length === 1 ? 'that video shot needs' : `${unreferenced.length} video shots need`} preview video in references`
    const toolRefs = ` Tool arguments (internal, not shown in UI): ${unreferenced.map((block) => `${blockParamId(block)}, previewAssetId=${block.previewAssetId}`).join('; ')}.`
    return { ok: false, code: REASON_CODE.not_referenced,
      message: `No spend card was shown and nothing was spent: 3D-BOX preview is ready but unused (${summary}). Do this yourself without asking: add previewAssetId to references with update_shots (video-ref mode, list_models), then call generate.${toolRefs}` }
  }
  const tooLong = failed.filter((block) => block.failure === 'too_long')
  const retryableFailed = failed.filter((block) => block.failure !== 'too_long')
  const parts = [
    rendering.length ? `the 3D-BOX preview for ${humanTarget(rendering)} is still rendering` : '',
    tooLong.length ? `the 3D-BOX preview for ${humanTarget(tooLong)} failed (longer than the 10-second preview limit)` : '',
    retryableFailed.length ? `the 3D-BOX preview for ${humanTarget(retryableFailed)} failed` : '',
  ].filter(Boolean)
  const failedGuidance = tooLong.length && retryableFailed.length
    ? `Shorten ${humanTarget(tooLong)} to <=10s with stage_camera/stage_cast (no retry button); for ${humanTarget(retryableFailed)}, ask the user to click "${retryLabel}" on the 3D-BOX node, then call generate again.`
    : retryableFailed.length
      ? `Tell the user; shorten with stage_camera/stage_cast or ask him to click "${retryLabel}" on the 3D-BOX node, then call generate again.`
      : 'Tell the user; shorten the plan to 10 seconds or less with stage_camera/stage_cast so the preview re-renders automatically, then call generate again.'
  const code = !failed.length ? REASON_CODE.rendering
    : retryableFailed.length ? REASON_CODE.failed
      : 'director_preview_too_long'
  return { ok: false, code,
    message: `No spend card was shown and nothing was spent: ${parts.join('; ')}. `
      + (failed.length ? failedGuidance : 'Do not ask the user to repeat himself: call look_at_canvas, and once it shows preview=ready call generate again. If it is still rendering after two looks, tell him.') }
}
