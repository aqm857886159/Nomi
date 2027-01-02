import { resolveProjectAgentAttachmentClaims, resolveProjectAgentAttachmentDisplay } from '../assets/projectAssetStore'
import type { LaneAttachmentResolver, LaneUserAttachment } from '../shared/agentLane/laneContracts'
import type { ProjectAgentAttachmentClaim, ProjectAgentAttachmentRef, ProjectAgentAttachmentResolution } from '../shared/workbenchInput'

/**
 * 历史里那条用户消息上的附件 → 面板要画的那颗签（文件名 / 类型 / 大小）。
 *
 * 唯一的事实来源仍是转录里那条 `nomi.input` 的 claim；这里只是按 assetId 去项目素材索引现查展示信息，
 * 和「发给模型」用的是同一个解析函数（`resolveProjectAgentAttachmentClaims`），所以用户看到的签和模型收到的内容是同一份素材。
 *
 * 一个 claim 解不出来（文件被删了、换了项目）就**只回 claim、不回展示信息**：渲染层画「附件不可用」，
 * 而不是让那颗签从历史里消失——消失等于改写用户做过的事。成功的展示快照按 assetId 缓存
 * （同一个 assetId 的文件名不会变；每次投影每条消息都重扫 500 项素材索引不值得）。
 */
export function createDesktopLaneAttachments(projectId: string): LaneAttachmentResolver {
  const shown = new Map<string, NonNullable<LaneUserAttachment['display']>>()
  return (claims) => claims.map((claim): LaneUserAttachment => {
    const cached = shown.get(claim.assetId)
    if (cached) return { assetId: claim.assetId, version: claim.version, display: cached }
    const [ref] = resolveProjectAgentAttachmentDisplay(projectId, [claim])
    const display = ref?.missing ? undefined : ref?.display
    if (display) shown.set(claim.assetId, display)
    return { assetId: claim.assetId, version: claim.version, ...(display ? { display } : {}) }
  })
}

type AttachmentMissing = NonNullable<ProjectAgentAttachmentResolution['missing']>

/** 这次要发的附件用不了。只带 id：文件名是输入框里那颗小块的事，界面自己对得上。 */
export class LaneAttachmentError extends Error {
  readonly code: string
  constructor(why: AttachmentMissing, readonly assetIds: readonly string[]) {
    super(`agent_lane_attachment_${why}`)
    this.code = this.message
  }
}

/** **这次要发的**附件必须全在，缺一个就在请求之前停下。以前发过的消息不走这里：那条已经收下了，缺了照实说。 */
export async function requireLaneAttachments(projectId: string, claims: readonly ProjectAgentAttachmentClaim[]): Promise<readonly ProjectAgentAttachmentRef[]> {
  const refs = await resolveProjectAgentAttachmentClaims(projectId, claims)
  // 先说没了的：那几个非换不可；没读到的再发一次可能就好了。
  for (const why of ['gone', 'unread'] as const satisfies readonly AttachmentMissing[]) {
    const assetIds = refs.flatMap((ref) => (ref.missing === why ? [ref.assetId] : []))
    if (assetIds.length) throw new LaneAttachmentError(why, assetIds)
  }
  return refs.flatMap((ref) => (ref.missing ? [] : [ref]))
}
