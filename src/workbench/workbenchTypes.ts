export * from '../../electron/shared/workbenchDocument'

/** A storyboard design belongs to one draft, while a draft may keep many designs. */
export const STORYBOARD_DESIGN_STATUSES = ['draft', 'committed', 'stale'] as const
export type StoryboardDesignStatus = typeof STORYBOARD_DESIGN_STATUSES[number]

export type StoryboardDesign = {
  id: string
  documentId: string
  title: string
  plan: import('./generationCanvas/agent/storyboardPlan').StoryboardPlan
  committed: boolean
  status: StoryboardDesignStatus
  sourceDocumentUpdatedAt: number
  createdAt: number
  updatedAt: number
}

export function mintStoryboardDesignId(): string {
  if (typeof globalThis.crypto !== 'undefined' && 'randomUUID' in globalThis.crypto) {
    return `storyboard-${globalThis.crypto.randomUUID()}`
  }
  return `storyboard-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export type PreviewAspectRatio = '16:9' | '9:16' | '1:1' | '4:5' | '3:4' | '4:3' | '21:9'
