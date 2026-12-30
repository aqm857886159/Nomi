import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../../../project/projectSessionTestHarness'
import {
  appendEmptyGeneratedFrame,
  moveShotFrameById,
  patchGeneratedFramePlanById,
  removeShotFrameById,
  setShotEndpointChoice,
  type ShotFrame,
} from '../../../../../electron/shared/storyboard/shotFrames'
import { editShot } from '../../../generationCanvas/agent/storyboardPlanEdits'
import type { PlanShot, StoryboardPlan } from '../../../generationCanvas/agent/storyboardPlan'
import { useGenerationCanvasStore } from '../../../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../../../workbenchStore'
import { arrangeAgentStoryboardDesign } from '../agentStoryboardDesign'

function fiveFrames(): ShotFrame[] {
  return Array.from({ length: 5 }, (_, idx) => ({
    id: `frame-${idx + 1}`,
    source: { kind: 'generate', prompt: `第 ${idx + 1} 张画面提示词` },
  }))
}

function seedPlan(shots: PlanShot[]): void {
  const plan: StoryboardPlan = { title: '末班车', anchors: [], shots }
  useGenerationCanvasStore.setState({ projectId: 'proj-1' })
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
  useWorkbenchStore.getState().hydrateWorkbenchDocuments(
    [{ id: 'doc-1', version: 1, title: '末班车', contentJson: { type: 'doc', content: [] }, updatedAt: 1 }],
    'doc-1',
  )
  useWorkbenchStore.getState().hydrateStoryboardDesigns({
    'doc-1': [{
      id: 'design-1',
      documentId: 'doc-1',
      title: '末班车',
      plan,
      committed: false,
      status: 'draft',
      sourceDocumentUpdatedAt: 1,
      createdAt: 1,
      updatedAt: 1,
    }],
  })
}

const currentPlan = () => useWorkbenchStore.getState().storyboardDesignsByDocumentId['doc-1']![0]!.plan

let session: ProjectSessionTestHarness

beforeEach(async () => {
  session = createProjectSessionTestHarness()
  await session.open('proj-1')
  seedPlan([{
    index: 1,
    shotId: 'shot-1',
    shotKind: 'video',
    durationSec: 5,
    anchorIds: [],
    modelKey: 'flux-3-video',
    modelVendor: 'apimart',
    modeId: 'i2v',
    prompt: '雨夜站台长镜头',
    frames: fiveFrames(),
  }])
})

afterEach(() => {
  session.dispose()
})

describe('多画面与 PR #2625 撤销栈及助手结构操作兼容', () => {
  it('画面增删、换序、换首尾各退一步；连续在某张画面提示词框打字合并成一步', () => {
    const store = useWorkbenchStore.getState()
    const target = { documentId: 'doc-1', designId: 'design-1' }

    // 1. 连续打字改 frame-3 提示词（3 次写入）→ 合并成 1 步撤销
    for (const prompt of ['雨', '雨夜', '雨夜站台霓虹']) {
      store.editStoryboardPlan(target, (latest) =>
        editShot(latest, 'shot-1', (shot) => patchGeneratedFramePlanById(shot, 'frame-3', { prompt })),
      )
    }
    expect(useWorkbenchStore.getState().storyboardHistoryByDesignId['design-1']?.past).toHaveLength(1)
    store.sealStoryboardHistory('design-1')

    // 2. 依次做 4 个结构动作：加第 6 张 → 把第 6 张移到第 1 → 换首尾 → 删第 6 张
    store.editStoryboardPlan(target, (latest) =>
      editShot(latest, 'shot-1', (shot) => appendEmptyGeneratedFrame(shot).patch),
    )
    store.editStoryboardPlan(target, (latest) =>
      editShot(latest, 'shot-1', (shot) => moveShotFrameById(shot, 'frame-6', 0)),
    )
    store.editStoryboardPlan(target, (latest) =>
      editShot(latest, 'shot-1', (shot) => setShotEndpointChoice(shot, { modelKey: 'kling-v4', modeId: 'i2v', frameIds: ['frame-2', 'frame-4'] })),
    )
    store.editStoryboardPlan(target, (latest) =>
      editShot(latest, 'shot-1', (shot) => removeShotFrameById(shot, 'frame-6').patch),
    )
    expect(useWorkbenchStore.getState().storyboardHistoryByDesignId['design-1']?.past).toHaveLength(5)

    // 逐步撤销：删 → 换首尾 → 移序 → 加帧 → 改字（一次撤一整句）
    store.undoStoryboardPlan('doc-1', 'design-1')
    expect(currentPlan().shots[0]!.frames?.map((f) => f.id)[0]).toBe('frame-6')

    store.undoStoryboardPlan('doc-1', 'design-1')
    expect(currentPlan().shots[0]!.endpointChoice).toBeUndefined()

    store.undoStoryboardPlan('doc-1', 'design-1')
    expect(currentPlan().shots[0]!.frames?.map((f) => f.id).at(-1)).toBe('frame-6')

    store.undoStoryboardPlan('doc-1', 'design-1')
    expect(currentPlan().shots[0]!.frames).toHaveLength(5)

    store.undoStoryboardPlan('doc-1', 'design-1')
    const restoredFrame3 = currentPlan().shots[0]!.frames?.find((f) => f.id === 'frame-3')
    expect(restoredFrame3?.source.kind === 'generate' ? restoredFrame3.source.prompt : '').toBe('第 3 张画面提示词')
  })

  it('助手 arrange_shots 复制五张画面的镜头后五张与提示词都在；删掉再撤销五张都回来', () => {
    // 1. 复制带 5 张画面的镜头
    const dupReply = arrangeAgentStoryboardDesign({
      projectId: 'proj-1',
      documentId: 'doc-1',
      designId: 'design-1',
      arrange: { duplicate: 'shot-1' },
    })
    expect(dupReply.status).toBe('saved')
    const afterDup = currentPlan()
    expect(afterDup.shots).toHaveLength(2)
    const copy = afterDup.shots[1]!
    expect(copy.frames).toHaveLength(5)
    expect(copy.frames?.map((f) => (f.source.kind === 'generate' ? f.source.prompt : ''))).toEqual([
      '第 1 张画面提示词',
      '第 2 张画面提示词',
      '第 3 张画面提示词',
      '第 4 张画面提示词',
      '第 5 张画面提示词',
    ])

    // 2. 删掉原镜头再撤销 → 5 张画面与提示词全部回来
    const delReply = arrangeAgentStoryboardDesign({
      projectId: 'proj-1',
      documentId: 'doc-1',
      designId: 'design-1',
      arrange: { remove: ['shot-1'] },
    })
    expect(delReply.status).toBe('saved')
    expect(currentPlan().shots).toHaveLength(1)

    useWorkbenchStore.getState().undoStoryboardPlan('doc-1', 'design-1')
    const restored = currentPlan()
    expect(restored.shots).toHaveLength(2)
    expect(restored.shots[0]!.shotId).toBe('shot-1')
    expect(restored.shots[0]!.frames).toHaveLength(5)
    expect(restored.shots[0]!.frames?.map((f) => (f.source.kind === 'generate' ? f.source.prompt : ''))).toEqual([
      '第 1 张画面提示词',
      '第 2 张画面提示词',
      '第 3 张画面提示词',
      '第 4 张画面提示词',
      '第 5 张画面提示词',
    ])
  })
})
