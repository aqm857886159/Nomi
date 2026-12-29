import { describe, expect, it } from 'vitest'
import { buildWorkspaceFileUrl } from '../explorer/workspaceFileDrag'
import { editingProjectView, successfulEditingBatch } from './assetEditingImport'
import type { AssetRef } from './assetTypes'

const project = 'film'
const path = (frame: number) => 'assets/imported/片 段/' + frame + '.mp4'
function clip(frame: number, projectId = project): AssetRef {
  const relativePath = path(frame)
  return {
    id: projectId + ':' + frame, name: 'clip.mp4', kind: 'video', source: 'project',
    renderUrl: buildWorkspaceFileUrl(projectId, relativePath),
    origin: { source: 'project', projectId, relativePath },
  }
}

describe('editing import in project assets', () => {
  it('reveals on first success, keeping the same key across incremental results', () => {
    const editing = { batchId: 'first', busy: true, pick: () => {}, order: new Map<string, number>() }
    expect(successfulEditingBatch(null)).toBeUndefined()
    expect(successfulEditingBatch(editing)).toBeUndefined()
    const first = { ...editing, order: new Map([[path(10), 2]]) }
    expect(successfulEditingBatch(first)).toBe('first')
    const rest = { ...first, busy: false, order: new Map<string, number>([...first.order, [path(2), 1]]) }
    expect(successfulEditingBatch(rest)).toBe('first')
    expect(successfulEditingBatch({ ...rest, batchId: 'second' })).toBe('second')
  })

  it('shows 1, 2, 10 regardless of completion order, while retaining previous usage order and folder contents', () => {
    const one = clip(1), two = clip(2), ten = clip(10), old = clip(20), older = clip(3)
    const canvas: AssetRef = { ...two, source: 'canvas', origin: { source: 'canvas', nodeId: 'existing' } }
    const duplicateName = clip(1, 'other')
    const root = [old, ten, duplicateName, older, canvas]
    const order = new Map([[path(10), 2], [path(1), 0], [path(2), 1]])
    const visible = [...root, one]
    const result = editingProjectView(visible, root, project, order)
    expect(result.scopedAssets).toEqual([one, canvas, ten, old, duplicateName, older])
    expect(result.importedCount).toBe(3)
    expect(root).toEqual([old, ten, duplicateName, older, canvas])
    // A later user filter may exclude the first clip. Do not resurrect it from the order map.
    expect(editingProjectView(root, root, project, order).scopedAssets).toEqual([canvas, ten, old, duplicateName, older])
    expect(editingProjectView(visible, root, project).scopedAssets).toBe(root)
    expect(editingProjectView(visible, root, null, order).scopedAssets).toBe(root)
  })
})
