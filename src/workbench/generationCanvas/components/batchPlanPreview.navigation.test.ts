import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { revealNotificationTarget } from '../../../ui/notificationPolicy'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../../project/projectSessionTestHarness'
import { useGenerationViewStore } from '../../generation/list/generationViewStore'
import { useWorkbenchStore } from '../../workbenchStore'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { batchPlacement } from './batchPlacement'

vi.mock('../../../ui/notificationPolicy', async original => ({
  ...await original<typeof import('../../../ui/notificationPolicy')>(),
  revealNotificationTarget: vi.fn(),
}))

let session: ProjectSessionTestHarness
beforeEach(async () => {
  session = createProjectSessionTestHarness()
  await session.open('original')
  vi.mocked(revealNotificationTarget).mockResolvedValue(true)
})
afterEach(() => {
  session.dispose()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

it('reopens the original list section after hydration and exits detail', async () => {
  const origin = batchPlacement({ kind: 'list', key: 'group:original' })
  await session.open('other')
  useGenerationViewStore.setState({ view: 'canvas', inspectorKey: 'card', reveal: null })
  vi.mocked(revealNotificationTarget).mockImplementationOnce(async target => {
    await session.open(target.projectId)
    return true
  })
  await origin.viewResults()
  expect(revealNotificationTarget).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'original' }))
  expect(useGenerationViewStore.getState()).toMatchObject({
    view: 'list', inspectorKey: null, reveal: { view: 'list', key: 'group:original' },
  })
})

it('does not apply a stale reveal to the next project, even if the target id matches', async () => {
  const origin = batchPlacement({ kind: 'storyboard', designId: 'plan', documentId: 'doc' })
  const select = vi.spyOn(useWorkbenchStore.getState(), 'setActiveStoryboardId').mockImplementation(vi.fn())
  const mode = vi.spyOn(useWorkbenchStore.getState(), 'setWorkspaceMode').mockImplementation(vi.fn())
  await origin.viewResults()
  expect(select).toHaveBeenCalledWith('plan', 'doc')
  expect(mode).toHaveBeenCalledWith('storyboard')
  await session.open('other')
  await origin.viewResults()
  expect(select).toHaveBeenCalledOnce()
  expect(mode).toHaveBeenCalledOnce()
})

it('reveals the frame itself, including collapsed groups, in the originating category', async () => {
  const origin = batchPlacement({ kind: 'frame', groupId: 'frame' })
  useGenerationCanvasStore.setState({ groups: [{ id: 'frame', categoryId: 'shots', name: 'G', nodeIds: [], collapsed: true, createdAt: 1, updatedAt: 1 }] })
  const expand = vi.spyOn(useGenerationCanvasStore.getState(), 'setGroupCollapsed').mockImplementation(vi.fn())
  const category = vi.spyOn(useWorkbenchStore.getState(), 'setActiveCategoryId').mockImplementation(vi.fn())
  await origin.viewResults()
  expect(expand).toHaveBeenCalledWith('frame', false)
  expect(category).toHaveBeenCalledWith('shots')
  expect(useGenerationViewStore.getState()).toMatchObject({ view: 'canvas', reveal: { view: 'canvas', key: 'frame' } })
})
