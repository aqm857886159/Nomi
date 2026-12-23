import { mintDocumentId, normalizeWorkbenchContentJson } from '../../electron/shared/document/documentContent'

export type WorkbenchDocument = {
  /** 文档稳定 id（crypto.randomUUID）。多文档侧栏据此切换/定位。 */
  id: string
  version: 1
  title: string
  contentJson: unknown
  updatedAt: number
}

/** A storyboard design belongs to one draft, while a draft may keep many designs. */
export const STORYBOARD_DESIGN_STATUSES = ['draft', 'committed', 'stale'] as const
type StoryboardDesignStatus = typeof STORYBOARD_DESIGN_STATUSES[number]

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export function normalizeWorkbenchDocument(input: unknown): WorkbenchDocument {
  if (!isRecord(input)) return createDefaultWorkbenchDocument()
  return {
    id: typeof input.id === 'string' && input.id.trim() ? input.id.trim() : mintDocumentId(),
    version: 1,
    title: typeof input.title === 'string' ? input.title : '',
    contentJson: normalizeWorkbenchContentJson(input.contentJson),
    updatedAt: typeof input.updatedAt === 'number' && Number.isFinite(input.updatedAt) ? input.updatedAt : Date.now(),
  }
}

export function mintStoryboardDesignId(): string {
  if (typeof globalThis.crypto !== 'undefined' && 'randomUUID' in globalThis.crypto) {
    return `storyboard-${globalThis.crypto.randomUUID()}`
  }
  return `storyboard-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export type PreviewAspectRatio = '16:9' | '9:16' | '1:1' | '4:5' | '3:4' | '4:3' | '21:9'

export function createDefaultWorkbenchDocument(): WorkbenchDocument {
  return {
    id: mintDocumentId(),
    version: 1,
    title: '',
    contentJson: { type: 'doc', content: [] },
    updatedAt: Date.now(),
  }
}
