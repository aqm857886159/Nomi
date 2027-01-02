import type { LaneDraftInput } from '../shared/agentLane/laneContracts'
import type { LaneRestoredDesktopInput } from '../shared/agentLane/laneDesktopContracts'
import type { ProjectAgentAttachmentClaim, ProjectAgentAttachmentResolution } from '../shared/workbenchInput'

/** Desktop display resolution for inputs already returned by pi cancellation. */
export async function restoreLaneDraftInputs(
  entries: readonly LaneDraftInput[],
  resolve: (claims: readonly ProjectAgentAttachmentClaim[]) => readonly ProjectAgentAttachmentResolution[] | Promise<readonly ProjectAgentAttachmentResolution[]>,
): Promise<readonly LaneRestoredDesktopInput[]> {
  return Promise.all(entries.map(async (entry) => ({ ...entry,
    ...(entry.attachments?.length ? { attachments: await Promise.all(entry.attachments.map(async (claim) => {
      // Cancellation already consumed the queue entry. A missing file must remain a
      // visible, unsendable claim; it cannot turn a successful withdrawal into data loss.
      const [ref] = await resolve([claim])
      return ref && !ref.missing ? { ...ref, version: claim.version } : claim
    })) } : {}),
  })))
}
