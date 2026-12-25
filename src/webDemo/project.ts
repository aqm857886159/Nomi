import { captureCanvasWorkflowTemplate } from '../workbench/generationCanvas/plugins/canvasWorkflowTemplates'
import { useGenerationCanvasStore } from '../workbench/generationCanvas/store/generationCanvasStore'
import { saveWorkflowToLibrary } from '../workbench/library/workflowLibrary'
import { createProjectCanvasReadSurfaceCoordinator, registerProjectCanvasReadSurfaceCoordinator } from '../workbench/project/projectCanvasReadSurface'
import { useWorkbenchStore } from '../workbench/workbenchStore'
import { directorNode } from './director'
import { designId, projectId, type Sample } from './sample'

// Use the renderer's project lifetime so asset pickers and the timeline see the sample.
// The local session has no transport, host handlers or persistent snapshots.
export async function openSample(sample: Sample) {
  const binding = { projectId, immutableProjectUuid: crypto.randomUUID(), projectGeneration: 1 }
  const idle = () => () => undefined
  const coordinator = createProjectCanvasReadSurfaceCoordinator({
    createSurfaceInstanceId: () => 'demo',
    getSurfaceBridge: () => ({
      suspend: async ({ surfaceInstanceId }) => ({
        suspension: { version: 1, surfaceInstanceId, portRevision: 1, suspensionId: 'demo', nonce: 'demo' },
      }),
      readProjectForOpening: async () => ({ record: null }),
      commitCanvasRead: async ({ suspension }) => ({
        binding: { ...suspension, binding, bindingId: 'demo', origin: location.origin,
          webContentsId: 1, processId: 1, frameRoutingId: 1 },
      }),
      release: async () => ({ released: true }),
      captureCanvasReadSnapshot: async () => { throw new Error('Demo cannot persist snapshots') },
      onCanvasRead: idle, onCanvasWriteCapture: idle, onCanvasWriteExecute: idle,
      onDocumentRead: idle, onDocumentWrite: idle, onAssetRead: idle,
      onTimelineRead: idle, onTimelineWrite: idle, onExportRead: idle, onExportWrite: idle,
    }),
  })
  registerProjectCanvasReadSurfaceCoordinator(coordinator)
  const epoch = coordinator.beginHydration()
  const { document, plan, nodes, edges, timeline, words } = sample
  const workbench = useWorkbenchStore.getState()
  workbench.hydrateWorkbenchDocuments([document], document.id)
  workbench.setTimeline(timeline)
  workbench.addStoryboardDesign({
    initiator: 'user', documentId: document.id, source: plan, identity: { id: designId, title: plan.title },
  })
  workbench.setActiveStoryboardId(designId, document.id)
  useWorkbenchStore.setState({
    activeCategoryId: 'shots', workspaceMode: 'creation', timelinePanelCollapsed: true,
    timelinePanelHeight: 220,
  })
  useGenerationCanvasStore.getState().restoreSnapshot({
    nodes: [...nodes, directorNode(sample)], edges, groups: [], selectedNodeIds: [],
  }, projectId)
  const template = captureCanvasWorkflowTemplate(nodes, edges, [edges[0].source, edges[0].target], words.workflow, 'dusk-workflow')
  if (template) saveWorkflowToLibrary({ template, sourceProjectId: projectId, sourceProjectName: words.title })
  await epoch.commitCanvasRead(projectId)
  return binding
}
