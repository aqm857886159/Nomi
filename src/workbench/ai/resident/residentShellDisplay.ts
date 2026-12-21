import type { WorkspaceMode } from '../../workbenchStore'

export type ResidentSurface = Extract<WorkspaceMode, 'creation' | 'storyboard' | 'generation' | 'preview'>
