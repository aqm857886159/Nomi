import type { CategoryId } from '../model/generationCanvasTypes'

export const CLIPBOARD_OFFSET = 36

export function createNodeId(): string {
  return crypto.randomUUID()
}

export function createGroupId(categoryId: CategoryId): string {
  return `group-${categoryId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

export function createRunId(nodeId: string): string {
  return `run-${nodeId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}
