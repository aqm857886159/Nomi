// 照一条片子拍新的：新片切得比原片稀太多，起草的回执当场说出两边的数和要补到几镜；够密就一个字不多说。
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../project/projectSessionTestHarness'
import { createDeconstructionShotTable } from '../generationCanvas/nodes/shotTable/shotTableFacts'
import { setShotDropped } from '../generationCanvas/nodes/shotTable/shotTableActions'
import { resetClientIdRegistry } from '../generationCanvas/agent/clientIdRegistry'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { describeDraftCanvasLanding, draftCanvasLandingOf } from '../../../electron/shared/agentLane/draftCanvasLanding'
import { materializeShots, type MaterializeShotInput } from './multiShotCanvasLanding'

const film = createDeconstructionShotTable('film', '原片')
// 原片 20 秒 20 镜：每秒切一次。
const rows = Array.from({ length: 20 }, (_, index) => ({
  rowId: `fact-${index + 1}`, order: index + 1, startSeconds: index, endSeconds: index + 1, durationSeconds: 1, carriedOver: false, cells: { visual: `原片 ${index + 1}` },
}))
const table = { id: 'table', kind: 'shot_table' as const, title: '拆解表', prompt: '', position: { x: 0, y: 0 }, status: 'idle' as const,
  meta: { shotTable: { ...film, source: { ...film.source, status: 'ready' }, rows } } }

let harness: ProjectSessionTestHarness
beforeEach(async () => {
  harness = createProjectSessionTestHarness()
  await harness.open('project-a')
  resetClientIdRegistry()
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [structuredClone(table)], edges: [], groups: [] })
})
afterEach(() => harness.dispose())

/** 新片：几镜、每镜占几秒。回执里关于密度的那一句。 */
async function write(shots: number, seconds: number, revision = 1) {
  const landed = await materializeShots({ materializationOperationId: 'canvas-landing:pace', runId: 'run-1', shots: Array.from({ length: shots }, (_, index): MaterializeShotInput => ({
    shotId: `shot-${index + 1}`, role: 'shot', kind: 'video', prompt: `新 ${index + 1}`, candidate: { candidateId: `c-${index + 1}`, revision },
    learnedFrom: { tableNodeId: 'table', rowIds: [`fact-${index + 1}`], seconds },
  })) })
  const receipt = describeDraftCanvasLanding(draftCanvasLandingOf({ canvasLanding: { state: 'placed', nodes: landed.bindings, shotCount: shots, sparse: landed.sparse } }))!
  return { landed, says: receipt.includes('Too few cuts') ? receipt.slice(receipt.indexOf('Too few cuts')) : '' }
}

describe('新片切得有没有原片密', () => {
  it('10 秒只写了 3 镜，原片头 10 秒切了 10 次：说出两边的数，至少补到 7', async () => {
    const { says } = await write(3, 10 / 3)
    expect(says).toMatch(/cuts 10 times in its first 10s, this one has 3 shots in 10s.*at least 7 cuts/)
  })

  it('10 秒 7 镜：够了，不说', async () => {
    expect((await write(7, 10 / 7)).says).toBe('')
  })

  it('几镜落下来，他原来选中的还是那张拆解表：不冒出最后一镜的输入框盖住表', async () => {
    useGenerationCanvasStore.getState().selectNode('table')
    await write(3, 3)
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(4)
    expect(useGenerationCanvasStore.getState().selectedNodeIds).toEqual(['table'])
  })

  it('他自己划掉的那几镜不算在内：7 镜划掉 3 镜，下次改稿按剩下的 4 镜说', async () => {
    const { landed } = await write(7, 10 / 7)
    for (const { nodeId } of landed.bindings.slice(0, 3)) setShotDropped(nodeId, true)
    expect((await write(7, 10 / 7, 2)).says).toMatch(/cuts 6 times in its first 5.7s, this one has 4 shots/)
  })
})
