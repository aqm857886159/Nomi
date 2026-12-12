import { getWorkspaceRepositoryDeps } from '../runtimePaths'
import { sameProjectAgentBinding, type ProjectBinding } from '../shared/projectBinding'
import { SurfacePortWireError } from '../shared/surfacePortBinding'
import { readWorkspaceProject } from '../workspace/workspaceRepository'
import { ProjectBindingStaleError } from './projectLease'

// A path or project id can outlive the particular project generation selected by the lease.
export function readBoundProject(binding: ProjectBinding) {
  return requireBoundProject(binding, readWorkspaceProject(binding.projectId, getWorkspaceRepositoryDeps()))
}

export function requireBoundProject(binding: ProjectBinding, project: ReturnType<typeof readWorkspaceProject>) {
  if (!project || !sameProjectAgentBinding(binding, {
    projectId: project.id,
    immutableProjectUuid: project.immutableProjectUuid ?? '',
    projectGeneration: project.projectGeneration ?? 0,
  })) throw new ProjectBindingStaleError()
  if (project.payload != null && (typeof project.payload !== 'object' || Array.isArray(project.payload))) {
    throw new SurfacePortWireError('capability_execution_failed')
  }
  return project
}
