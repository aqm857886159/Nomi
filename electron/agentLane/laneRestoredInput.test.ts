import { describe, expect, it } from 'vitest'
import { draftInputFromMessage, laneInputMessage } from '../shared/agentLane/laneInputMessage'
import { restoreLaneDraftInputs } from './laneRestoredInput'
import type { ProjectAgentAttachmentClaim, ProjectAgentAttachmentResolution } from '../shared/workbenchInput'

const missing = { assetId: 'missing', version: 1 }
const ready = { assetId: 'ready', version: 1 }
const display = { url: 'nomi-local://asset/project/ready.png', fileName: 'ready.png', contentType: 'image/png', sizeBytes: 42, kind: 'image' as const }
function resolve(claims: readonly ProjectAgentAttachmentClaim[]): readonly ProjectAgentAttachmentResolution[] {
  return claims.map(claim => claim.assetId === missing.assetId ? { ...claim, missing: 'gone' } : { ...claim, contentHash: 'a'.repeat(64), display })
}

describe('cancelled input desktop restoration', () => {
  it('keeps the original target and template without restoring old authorization', () => {
    const intent = { documentId: 'old-document', target: { kind: 'document' as const, documentId: 'old-document', anchor: { kind: 'whole-document' as const } }, systemPrompt: 'original template' }
    const restored = draftInputFromMessage(laneInputMessage('Original input', { ...intent, approvalPolicy: { mode: 'request' } }))
    expect(restored).toMatchObject({ text: 'Original input', intent })
    expect(restored).not.toHaveProperty('approvalPolicy')
    expect(restored).not.toHaveProperty('intent.approvalPolicy')
  })
  it('retains text and the missing claim alongside a valid attachment after cancellation', async () => {
    const input = { text: 'Keep both references.', skillKey: 'brand', skillSnapshot: { name: 'Brand', contentHash: 'skill-hash' }, attachments: [missing, ready] }
    expect(await restoreLaneDraftInputs([input], resolve)).toEqual([{ ...input,
      attachments: [missing, { ...ready, contentHash: 'a'.repeat(64), display }],
    }])
  })

  it('keeps separate queued inputs and their distinct skill identities when all media is unavailable', async () => {
    const inputs = [
      { text: 'First input.', skillKey: 'first', attachments: [missing] },
      { text: 'Second input.', skillKey: 'second', attachments: [ready] },
    ]
    expect(await restoreLaneDraftInputs(inputs, claims => claims.map(claim => ({ ...claim, missing: 'unread' })))).toEqual(inputs)
  })
})
