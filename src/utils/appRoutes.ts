import { createPath, createSearchParams } from 'react-router-dom'

const STUDIO_PATH = '/studio'

export type StudioOwnerType = 'project' | 'chapter' | 'shot'
export type StudioPanel = 'nanoComic'

export function buildStudioUrl(input?: string | null | {
  projectId?: string | null
  ownerType?: StudioOwnerType | null
  ownerId?: string | null
  flowId?: string | null
  panel?: StudioPanel | null
  chapter?: number | null
  shotId?: string | null
}): string {
  const options = typeof input === 'string' || input == null
    ? { projectId: input }
    : input
  const normalizedProjectId = typeof options.projectId === 'string' ? options.projectId.trim() : ''
  const normalizedOwnerType = options.ownerType === 'chapter' || options.ownerType === 'shot' || options.ownerType === 'project'
    ? options.ownerType
    : null
  const normalizedOwnerId = typeof options.ownerId === 'string' ? options.ownerId.trim() : ''
  const normalizedFlowId = typeof options.flowId === 'string' ? options.flowId.trim() : ''
  const normalizedPanel = options.panel === 'nanoComic' ? options.panel : null
  const normalizedChapter =
    typeof options.chapter === 'number' && Number.isFinite(options.chapter) && options.chapter > 0
      ? Math.trunc(options.chapter)
      : null
  const normalizedShotId = typeof options.shotId === 'string' ? options.shotId.trim() : ''

  const params = createSearchParams({
    ...(normalizedProjectId && { projectId: normalizedProjectId }),
    ...(normalizedOwnerType && normalizedOwnerId && {
      ownerType: normalizedOwnerType,
      ownerId: normalizedOwnerId,
    }),
    ...(normalizedFlowId && { flowId: normalizedFlowId }),
    ...(normalizedPanel && { panel: normalizedPanel }),
    ...(normalizedChapter && { chapter: String(normalizedChapter) }),
    ...(normalizedShotId && { shotId: normalizedShotId }),
  })
  return createPath({ pathname: STUDIO_PATH, search: params.toString() })
}

