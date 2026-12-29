// 示例项目落画布后，列表视图必须像用户自己的分镜一样认出它：「分镜 · 修好一个小机器人 · 8 镜」+ 三个参考胶囊，
// 没有「未分组」、没有「未被引用的素材」。走真 store + 真 applyCanvasToolCall + 真列表投影，不手搭节点 meta。
// 反例（2026-12-20 之前的新手引导）：落画布不带 storyboardDesignId → 8 镜全进未分组、3 张参考卡进未被引用的素材。
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../workbench/generationCanvas/agent/availableModels', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../workbench/generationCanvas/agent/availableModels')>()),
  listAvailableModelsForAgent: vi.fn(async () => []),
}))

import { useWorkbenchStore } from '../../workbench/workbenchStore'
import { useGenerationCanvasStore } from '../../workbench/generationCanvas/store/generationCanvasStore'
import { resetClientIdRegistry } from '../../workbench/generationCanvas/agent/clientIdRegistry'
import { arrangeStoryboardToTimeline } from '../../workbench/generationCanvas/agent/sendStoryboardToTimeline'
import { deriveGenerationList } from '../../workbench/generation/list/generationListModel'
import { arrangeScope, countArrangeableShots } from '../../workbench/timeline/arrangeableShots'
import { attachDemoImages, landDemoStoryboard, registerDemoStoryboard } from './robotLanding'

function listNow() {
  const canvas = useGenerationCanvasStore.getState()
  return deriveGenerationList({
    nodes: canvas.nodes,
    edges: canvas.edges,
    groups: canvas.groups,
    designsByDocumentId: useWorkbenchStore.getState().storyboardDesignsByDocumentId,
    imageModelOptions: [],
    videoModelOptions: [],
  })
}

describe('demo project lands on the canvas bound to its storyboard', () => {
  beforeEach(() => {
    resetClientIdRegistry()
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
    useWorkbenchStore.getState().hydrateWorkbenchDocuments(
      [{ id: 'doc', version: 1, title: 'doc', contentJson: { type: 'doc', content: [] }, updatedAt: 1 }],
      'doc',
    )
    useWorkbenchStore.getState().hydrateStoryboardDesigns({})
  })

  it('the list view groups all 8 shots under the storyboard with the 3 anchors as chips, nothing ungrouped', async () => {
    const design = registerDemoStoryboard()
    expect(design).not.toBeNull()
    const map = await landDemoStoryboard(design!)
    attachDemoImages(map, { kid: 'nomi-local://demo/kid.jpg' })

    const sections = listNow().sections
    expect(sections.map((section) => section.kind)).toEqual(['storyboard'])
    const [storyboard] = sections
    expect(storyboard.storyboard).toEqual({ documentId: 'doc', designId: design!.id })
    expect(storyboard.cards.map((card) => card.storyboardShotNumber)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect(storyboard.anchors.map((anchor) => anchor.nodeId)).toEqual([map.kid, map.robot, map.rooftop])
    expect(storyboard.anchors.find((anchor) => anchor.nodeId === map.kid)?.ready).toBe(true)
    // 方案转「已落画布」，提交的是这一份。
    expect(useWorkbenchStore.getState().storyboardDesignsByDocumentId.doc.find((item) => item.id === design!.id)?.committed).toBe(true)
  })

  it('8 镜按顺序排进时间轴，三张定妆图不进去', async () => {
    const map = await landDemoStoryboard(registerDemoStoryboard()!)
    attachDemoImages(map, Object.fromEntries(Object.keys(map).map((clientId) => [clientId, `nomi-local://demo/${clientId}.jpg`])))
    expect(countArrangeableShots(useGenerationCanvasStore.getState(), arrangeScope(useWorkbenchStore.getState()))).toEqual({ count: 8 })

    await arrangeStoryboardToTimeline()

    const clips = () => useWorkbenchStore.getState().timeline.tracks.flatMap((track) => track.clips).sort((left, right) => left.startFrame - right.startFrame)
    const arranged = clips()
    expect(arranged.map((clip) => clip.url)).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map((number) => `nomi-local://demo/shot-${number}.jpg`))

    // 第 1 镜真出了视频，时间轴上那张图还是好的，不会被换进一个视频文件。
    useWorkbenchStore.getState().reconcileTimelineForUpdatedNodes(map['shot-1'], { id: 'made', type: 'video', url: 'nomi-local://made.mp4', durationSeconds: 8, createdAt: 2 })
    expect(clips()).toEqual(arranged)
  })
})
