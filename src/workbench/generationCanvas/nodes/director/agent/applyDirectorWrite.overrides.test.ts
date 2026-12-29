/**
 * 3c：按指令最小改动 + 手改覆盖层，走真实边界——画布 store、提议事务（applyProposalBatch）、补偿撤销（applyCompensationOps）、
 * 编辑器 store（createDirectorStore + 会话登记处）。手改的写法和真编辑器一样：关着时写节点 meta，开着时调 store 动作。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { directorWriteSemanticInputSchema, type DirectorWriteInput } from '../../../../../../electron/shared/agentCapabilities/directorWrite'
import { directorVerbs } from '../../../../../../electron/shared/agentCapabilities/verbs/directorVerbs'
import { directorPlanSchema } from '../../../../../../electron/shared/director/directorPlanSchema'
import { compileDirectorPlan } from '../model/compiler/directorPlanCompiler'
import { createLight } from '../model/lights'
import { applyDirectorWrite, type DirectorWriteDomainResult } from './applyDirectorWrite'
import { applyProposalBatch } from '../../../agent/proposalTxn'
import { applyCompensationOps } from '../../../agent/proposalUndo'
import { generationCanvasTools, readCanvasReadSource } from '../../../agent/generationCanvasTools'
import { useGenerationCanvasStore } from '../../../store/generationCanvasStore'
import { createDirectorEditorPersistence } from '../directorEditorPersistence'
import { registerDirectorSession } from '../directorSessionRegistry'
import { DIRECTOR_PLAN_META_KEY, DIRECTOR_PROJECT_META_KEY } from '../model/directorNodeMeta'
import { findDirectorPatchNote } from '../model/directorPatchNotes'
import { normalizeDirectorProject } from '../model/directorProject'
import { summarizeDirectorShots } from '../model/directorShotSummaries'
import { createDirectorStore } from '../model/directorStore'
import { fingerprintDirectorProject } from '../model/planOverrides'
import type { DirectorCamera, DirectorProject } from '../model/directorTypes'

const compileCalls = vi.hoisted(() => ({ count: 0 }))
vi.mock('../model/compiler/directorPlanCompiler', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../model/compiler/directorPlanCompiler')>()
  return { ...actual, compileDirectorPlan: (input: unknown) => { compileCalls.count += 1; return actual.compileDirectorPlan(input) } }
})

/** 题库外的两镜书房戏（与 applyDirectorWrite.test.ts 同一份形状）。 */
function plan(lastEnd = 6) {
  return {
    scene: { environment: 'day', template: 'room', tags: ['书房'] },
    actors: [
      { id: 'reader', kind: 'person', desc: '读者', placement: { relation: 'at', ref: 's1-room-floor' } },
      { id: 'friend', kind: 'person', desc: '朋友', placement: { relation: 'in_front_of', ref: 'reader' } },
    ],
    shots: [
      { id: 'wide', window: [0, 3], transitionIn: 'cut', subject: 'reader', subjects: ['reader', 'friend'], size: '全景', angle: 'front', height: 'eye', move: { kind: 'static' } },
      { id: 'close', window: [3, lastEnd], transitionIn: 'cut', subject: 'friend', size: '中景', angle: 'three_quarter', height: 'eye', move: { kind: 'push_in', speed: 'slow' } },
    ],
  }
}

async function run(input: DirectorWriteInput) {
  const outcome = await applyProposalBatch([{ toolCallId: `call-${Math.random()}`, toolName: input.operation, effectiveArgs: directorWriteSemanticInputSchema.parse(input) as unknown as Record<string, unknown> }])
  if (outcome.status !== 'committed') throw new Error(`aborted: ${outcome.reason}`)
  return { result: outcome.results[0] as DirectorWriteDomainResult, compensation: outcome.compensation, proposalId: outcome.proposalId }
}

const nodeById = (id: string) => useGenerationCanvasStore.getState().nodes.find((node) => node.id === id)
const projectOf = (id: string) => normalizeDirectorProject(nodeById(id)?.meta?.[DIRECTOR_PROJECT_META_KEY])
const cameraOf = (project: DirectorProject, id: string) => project.scenes[0].cameras.find((camera) => camera.id === id)!
const actorOf = (project: DirectorProject, id: string) => project.scenes[0].objects.find((object) => object.id === id)!

/** 精修里把机位拉窄（每个路标的 fov 换成 18）——和拖检查器 fov 一样，改的是整条轨迹。 */
function narrowed(camera: DirectorCamera): Pick<DirectorCamera, 'fov' | 'motionTrajectory'> {
  return { fov: 18, motionTrajectory: (camera.motionTrajectory ?? []).map((point) => ({ ...point, fov: 18 })) }
}

/** 编辑器关着时的手改：和编辑器退出 / 自动保存一样，整份工程写回节点 meta。 */
function handEditClosed(nodeId: string, edit: (project: DirectorProject) => void) {
  const project = projectOf(nodeId)
  edit(project)
  useGenerationCanvasStore.getState().updateNode(nodeId, { meta: { ...nodeById(nodeId)?.meta, [DIRECTOR_PROJECT_META_KEY]: project } })
}

async function created(lastEnd = 6) {
  const { result } = await run({ operation: 'create_director_plan', plan: plan(lastEnd) } as DirectorWriteInput)
  if (!result.applied) throw new Error('create failed')
  return result
}

/**
 * 模拟旧版编译器（origin/main 5bd973cb39）建出的节点：plan 里 close 是 slow+linear，
 * 但旧编译器忽略 move.speed/easing，烘焙出 91 个线性路标并把它的指纹存成 compiledBase。
 */
async function createdLegacyLinear(lastEnd = 6) {
  const director = await created(lastEnd)
  const id = director.directorNodeId
  const legacyInput = {
    ...director.plan,
    shots: director.plan.shots.map((shot) => ({ ...shot, move: { ...shot.move, speed: 'medium' as const, easing: 'linear' as const } })),
  }
  const legacyCompiled = compileDirectorPlan(legacyInput)
  if (!legacyCompiled.ok) throw new Error(legacyCompiled.errors.join('; '))
  const legacyProject = normalizeDirectorProject(legacyCompiled.project)
  const node = nodeById(id)!
  const oldPlanMeta = node.meta?.[DIRECTOR_PLAN_META_KEY] as Record<string, unknown>
  useGenerationCanvasStore.getState().updateNode(id, {
    meta: {
      ...node.meta,
      [DIRECTOR_PROJECT_META_KEY]: legacyProject,
      [DIRECTOR_PLAN_META_KEY]: { ...oldPlanMeta, compiledBase: fingerprintDirectorProject(legacyProject) },
    },
  })
  return director
}

function resetCanvas() {
  const state = useGenerationCanvasStore.getState()
  for (const node of [...state.nodes]) state.deleteNode(node.id)
}

describe('3c 按指令最小改动 + 手改覆盖层', () => {
  beforeEach(() => { resetCanvas(); compileCalls.count = 0 })
  afterEach(resetCanvas)

  it.each(['shots', 'actors', 'setPieces'] as const)(
    'rejects duplicate %s before any canvas write',
    (collection) => {
      const input = plan()
      const candidate = {
        ...input,
        scene: {
          ...input.scene,
          setPieces: collection === 'setPieces'
            ? [{ id: 'desk', kind: 'table' }, { id: 'desk', kind: 'seat' }]
            : [],
        },
        actors: collection === 'actors' ? [...input.actors, { ...input.actors[0] }] : input.actors,
        shots: collection === 'shots' ? [input.shots[0], { ...input.shots[1], id: 'wide' }] : input.shots,
      }
      const verb = directorVerbs().find((v) => v.name === 'stage_scene')!
      const write = { operation: 'create_director_plan', plan: candidate }
      expect(verb.schema.safeParse(candidate).success).toBe(false)
      expect(directorPlanSchema.safeParse(candidate).success).toBe(false)
      expect(directorWriteSemanticInputSchema.safeParse(write).success).toBe(false)
      expect(compileDirectorPlan(candidate).ok).toBe(false)
      const before = useGenerationCanvasStore.getState().nodes.length
      const result = applyDirectorWrite(write as unknown as DirectorWriteInput, { inCtx: (fn) => fn(), resolveNodeId: (id) => id })
      expect(result).toMatchObject({ applied: false, rejected: 'compile_failed' })
      expect(useGenerationCanvasStore.getState().nodes).toHaveLength(before)
    },
  )

  it.each([true, false])(
    'preserves both legacy cameras after unrelated cast edit; duplicate plan=%s',
    async (duplicatePlan) => {
      const director = await created()
      const id = director.directorNodeId
      const node = nodeById(id)!
      const project = projectOf(id)
      const scene = project.scenes[0]
      scene.cameras[1].id = scene.cameras[0].id
      const editor = createDirectorStore({ rawProject: project, defaultSceneName: 'S' })
      editor.getState().updateCamera('shot:wide/camera', { fov: 18 })
      const edited = editor.getState().project
      expect(edited.scenes[0].cameras.map((c) => c.fov)).toEqual([18, 45])
      const legacyPlan = structuredClone(director.plan)
      if (duplicatePlan) legacyPlan.shots[1].id = 'wide'
      const oldMeta = node.meta?.[DIRECTOR_PLAN_META_KEY] as Record<string, unknown>
      useGenerationCanvasStore.getState().updateNode(id, {
        meta: {
          ...node.meta,
          [DIRECTOR_PROJECT_META_KEY]: edited,
          [DIRECTOR_PLAN_META_KEY]: { ...oldMeta, plan: legacyPlan },
        },
      })
      const other = await created()
      useGenerationCanvasStore.setState({ selectedNodeIds: [other.directorNodeId] })
      const before = JSON.stringify(nodeById(id)?.meta)
      compileCalls.count = 0
      const { result, compensation } = await run({
        operation: 'upsert_director_cast',
        directorNodeId: id,
        baseRevision: director.revision,
        actors: [{ id: 'friend', desc: '新描述' }],
      })
      expect(result).toMatchObject({ applied: false, rejected: 'invalid_patch' })
      expect(compensation).toEqual([])
      expect(compileCalls.count).toBe(0)
      expect(JSON.stringify(nodeById(id)?.meta)).toBe(before)
      expect(projectOf(id).scenes[0].cameras.map((c) => c.fov)).toEqual([18, 45])
      expect(readCanvasReadSource().directorHandAdjustedIds).toContain(id)
    },
  )

  it.each(['object', 'light'] as const)('refuses ambiguous %s identities even when selected', async (kind) => {
    const director = await created()
    const id = director.directorNodeId
    handEditClosed(id, (project) => {
      const scene = project.scenes[0]
      if (kind === 'object') {
        const actor = actorOf(project, 'actor:reader')
        scene.objects.push(structuredClone(actor))
        actor.name = '手调名字'
      } else {
        scene.lights.push(
          createLight('point', 'lamp', 'A', { intensity: 2 }),
          createLight('point', 'lamp', 'B', { intensity: 5 }),
        )
      }
    })
    useGenerationCanvasStore.setState({ selectedNodeIds: [id] })
    const before = JSON.stringify(nodeById(id)?.meta)
    const { result, compensation } = await run({
      operation: 'upsert_director_cast',
      directorNodeId: id,
      baseRevision: director.revision,
      actors: [{ id: 'friend', desc: '新描述' }],
    })
    expect(result).toMatchObject({ applied: false, rejected: 'invalid_patch' })
    expect(compensation).toEqual([])
    expect(JSON.stringify(nodeById(id)?.meta)).toBe(before)
  })

  it('speed-only edit changes baked travel, preserves endpoints and adjacent shot, and undoes exactly', async () => {
    const director = await created()
    const id = director.directorNodeId
    const beforeMeta = JSON.stringify(nodeById(id)?.meta)
    const before = projectOf(id)
    const wide = cameraOf(before, 'shot:wide/camera')
    const slow = cameraOf(before, 'shot:close/camera')
    const a = slow.motionTrajectory!
    expect(a).toHaveLength(91)
    const { result, compensation } = await run({
      operation: 'upsert_director_camera',
      directorNodeId: id,
      baseRevision: director.revision,
      shots: [{ id: 'close', move: { speed: 'fast' } }],
    })
    if (!result.applied) throw new Error(JSON.stringify(result))
    expect(result.unchanged).toBe(false)
    expect(result.touched).toEqual(['shot:close'])
    expect(result.revision).not.toBe(director.revision)
    expect(result.plan.shots[1].move).toMatchObject({ kind: 'push_in', speed: 'fast', easing: 'linear' })
    const after = projectOf(id)
    const fast = cameraOf(after, 'shot:close/camera')
    const b = fast.motionTrajectory!
    expect(b).toHaveLength(91)
    expect(b.map((p) => [p.time, p.frameIndex])).toEqual(a.map((p) => [p.time, p.frameIndex]))
    expect(fast.trajectoryClips).toEqual(slow.trajectoryClips)
    expect(b[0]).toEqual(a[0])
    expect(b.at(-1)).toEqual(a.at(-1))
    expect(cameraOf(after, 'shot:wide/camera')).toEqual(wide)
    const travel = (p: (typeof a)[number]) => Math.hypot(p.x - a[0].x, p.y - a[0].y, p.z - a[0].z)
    expect(travel(b[45])).toBeGreaterThan(travel(a[45]) + 1e-4)
    expect(b.slice(1, -1).some((p, i) => Math.hypot(p.x - a[i + 1].x, p.y - a[i + 1].y, p.z - a[i + 1].z) > 1e-4)).toBe(true)
    applyCompensationOps(compensation)
    expect(JSON.stringify(nodeById(id)?.meta)).toBe(beforeMeta)
  })

  it('orders physical travel by speed without moving a continuous successor', () => {
    const compile = (speed: 'slow' | 'medium' | 'fast') => {
      const base = plan()
      const close = { ...base.shots[1], move: { ...base.shots[1].move, speed } }
      const next = {
        ...base.shots[1],
        id: 'next',
        window: [6, 9],
        transitionIn: 'continuous',
        move: { kind: 'pull_out', speed: 'medium' },
      }
      const result = compileDirectorPlan({ ...base, shots: [base.shots[0], close, next] })
      if (!result.ok) throw new Error(result.errors.join('\n'))
      return result.project
    }
    const projects = [compile('slow'), compile('medium'), compile('fast')]
    const paths = projects.map((project) => cameraOf(project, 'shot:close/camera').motionTrajectory!)
    const travel = paths.map((points) => Math.hypot(points[45].x - points[0].x, points[45].y - points[0].y, points[45].z - points[0].z))
    expect(travel[0]).toBeLessThan(travel[1])
    expect(travel[1]).toBeLessThan(travel[2])
    for (const project of projects.slice(1)) {
      expect(cameraOf(project, 'shot:wide/camera')).toEqual(cameraOf(projects[0], 'shot:wide/camera'))
      expect(cameraOf(project, 'shot:next/camera')).toEqual(cameraOf(projects[0], 'shot:next/camera'))
    }
    for (const points of paths.slice(1)) {
      expect(points[0]).toEqual(paths[0][0])
      expect(points.at(-1)).toEqual(paths[0].at(-1))
    }
  })

  it('cross-version Case 2: unrelated cast edit preserves untouched legacy-compiled shot without phantom hand edits and undoes exactly', async () => {
    const director = await createdLegacyLinear()
    const id = director.directorNodeId
    expect(readCanvasReadSource().directorHandAdjustedIds).not.toContain(id)
    const beforeMeta = JSON.stringify(nodeById(id)?.meta)
    const beforeClose = cameraOf(projectOf(id), 'shot:close/camera').motionTrajectory!
    expect(beforeClose).toHaveLength(91)

    useGenerationCanvasStore.setState({ selectedNodeIds: [] })
    const { result, compensation } = await run({
      operation: 'upsert_director_cast',
      directorNodeId: id,
      baseRevision: director.revision,
      actors: [{ id: 'friend', desc: '新描述' }],
    })
    if (!result.applied) throw new Error(JSON.stringify(result))
    expect(result.unchanged).toBe(false)
    expect(result.touched).toEqual(['actor:friend'])
    expect(result.changedEntities).toEqual([])
    expect(result.reorderedOverrides).toEqual([])
    const after = projectOf(id)
    expect(actorOf(after, 'actor:friend').name).toBe('新描述')
    expect(cameraOf(after, 'shot:close/camera').motionTrajectory).toEqual(beforeClose)
    expect(readCanvasReadSource().directorHandAdjustedIds).not.toContain(id)

    // Follow-up explicit speed edit on the still-unselected node is not blocked by phantom hand edits and moves 89 interior points.
    const followUp = await run({
      operation: 'upsert_director_camera',
      directorNodeId: id,
      baseRevision: result.revision,
      shots: [{ id: 'close', move: { speed: 'fast' } }],
    })
    if (!followUp.result.applied) throw new Error(JSON.stringify(followUp.result))
    expect(followUp.result.reorderedOverrides).toEqual([])
    const afterFast = cameraOf(projectOf(id), 'shot:close/camera').motionTrajectory!
    const travel = (p: (typeof beforeClose)[number]) => Math.hypot(p.x - beforeClose[0].x, p.y - beforeClose[0].y, p.z - beforeClose[0].z)
    expect(travel(afterFast[45])).toBeGreaterThan(travel(beforeClose[45]) + 1e-4)
    expect(afterFast[0]).toEqual(beforeClose[0])
    expect(afterFast.at(-1)).toEqual(beforeClose.at(-1))

    applyCompensationOps(followUp.compensation)
    applyCompensationOps(compensation)
    expect(JSON.stringify(nodeById(id)?.meta)).toBe(beforeMeta)
  })

  it('cross-version Case 1: explicit speed edits on legacy-compiled slow shot reconcile medium, move on non-colliding speed, and guard/supersede hand edits', async () => {
    const legacy = await createdLegacyLinear()
    const id = legacy.directorNodeId
    const beforeMeta = JSON.stringify(nodeById(id)?.meta)
    const beforeClose = cameraOf(projectOf(id), 'shot:close/camera').motionTrajectory!
    const toMedium = await run({
      operation: 'upsert_director_camera',
      directorNodeId: id,
      baseRevision: legacy.revision,
      shots: [{ id: 'close', move: { speed: 'medium' } }],
    })
    if (!toMedium.result.applied) throw new Error(JSON.stringify(toMedium.result))
    expect(toMedium.result.unchanged).toBe(false)
    expect(toMedium.result.plan.shots[1].move).toMatchObject({ kind: 'push_in', speed: 'medium', easing: 'linear' })
    expect(toMedium.result.changedEntities).toEqual([])
    expect(toMedium.result.reorderedOverrides).toEqual([])
    expect(readCanvasReadSource().directorHandAdjustedIds).not.toContain(id)
    expect(cameraOf(projectOf(id), 'shot:close/camera').motionTrajectory).toEqual(beforeClose)

    const backToSlow = await run({
      operation: 'upsert_director_camera',
      directorNodeId: id,
      baseRevision: toMedium.result.revision,
      shots: [{ id: 'close', move: { speed: 'slow' } }],
    })
    if (!backToSlow.result.applied) throw new Error(JSON.stringify(backToSlow.result))
    const afterSlow = cameraOf(projectOf(id), 'shot:close/camera').motionTrajectory!
    const travel = (p: (typeof beforeClose)[number]) => Math.hypot(p.x - beforeClose[0].x, p.y - beforeClose[0].y, p.z - beforeClose[0].z)
    expect(travel(afterSlow[45])).toBeLessThan(travel(beforeClose[45]) - 1e-4)
    expect(afterSlow[0]).toEqual(beforeClose[0])
    expect(afterSlow.at(-1)).toEqual(beforeClose.at(-1))
    applyCompensationOps(backToSlow.compensation)
    applyCompensationOps(toMedium.compensation)
    expect(JSON.stringify(nodeById(id)?.meta)).toBe(beforeMeta)

    // Hand-edited legacy slow shot -> medium: 3-way deltaBase detects real change, guards unselected, supersedes when selected.
    const tuned = await createdLegacyLinear()
    const tunedId = tuned.directorNodeId
    handEditClosed(tunedId, (project) => Object.assign(cameraOf(project, 'shot:close/camera'), narrowed(cameraOf(project, 'shot:close/camera'))))
    const handMeta = JSON.stringify(nodeById(tunedId)?.meta)
    useGenerationCanvasStore.setState({ selectedNodeIds: [] })
    const blocked = await run({
      operation: 'upsert_director_camera',
      directorNodeId: tunedId,
      baseRevision: tuned.revision,
      shots: [{ id: 'close', move: { speed: 'medium' } }],
    })
    expect(blocked.result).toMatchObject({ applied: false, rejected: 'invalid_patch' })
    expect(JSON.stringify(nodeById(tunedId)?.meta)).toBe(handMeta)

    useGenerationCanvasStore.setState({ selectedNodeIds: [tunedId] })
    const superseded = await run({
      operation: 'upsert_director_camera',
      directorNodeId: tunedId,
      baseRevision: tuned.revision,
      shots: [{ id: 'close', move: { speed: 'medium' } }],
    })
    if (!superseded.result.applied) throw new Error(JSON.stringify(superseded.result))
    expect(superseded.result.reorderedOverrides).toContain('shot:close/camera.motionTrajectory')
    expect(cameraOf(projectOf(tunedId), 'shot:close/camera').motionTrajectory?.every((point) => point.fov === 45)).toBe(true)
    applyCompensationOps(superseded.compensation)
    expect(JSON.stringify(nodeById(tunedId)?.meta)).toBe(handMeta)
  })

  it('补丁后规范化计划不变 → unchanged，不重编译、不写画布', async () => {
    const director = await created()
    handEditClosed(director.directorNodeId, (project) => Object.assign(cameraOf(project, 'shot:wide/camera'), narrowed(cameraOf(project, 'shot:wide/camera'))))
    const before = JSON.stringify(nodeById(director.directorNodeId)?.meta)
    compileCalls.count = 0
    const { result, compensation } = await run({ operation: 'upsert_director_camera', directorNodeId: director.directorNodeId, baseRevision: director.revision, shots: [{ id: 'close', size: '中景' }] })
    expect(result).toMatchObject({ applied: true, unchanged: true, reorderedOverrides: [], changedEntities: [] })
    expect(compileCalls.count).toBe(0)
    expect(JSON.stringify(nodeById(director.directorNodeId)?.meta)).toBe(before)
    expect(compensation).toEqual([])
  })

  it('直接改到的属性丢弃手改并列出，别处手改原样保留；撤销把丢掉的手改恢复', async () => {
    const director = await created()
    handEditClosed(director.directorNodeId, (project) => {
      Object.assign(cameraOf(project, 'shot:wide/camera'), narrowed(cameraOf(project, 'shot:wide/camera')))
      Object.assign(cameraOf(project, 'shot:close/camera'), narrowed(cameraOf(project, 'shot:close/camera')))
      actorOf(project, 'actor:reader').name = '老读者'
    })
    const handEdited = JSON.stringify(nodeById(director.directorNodeId)?.meta)
    const wideBefore = cameraOf(projectOf(director.directorNodeId), 'shot:wide/camera')

    const { result, compensation, proposalId } = await run({ operation: 'upsert_director_camera', directorNodeId: director.directorNodeId, baseRevision: director.revision, shots: [{ id: 'close', size: '特写' }] })
    expect(result.applied && result.unchanged).toBe(false)
    if (!result.applied) return
    expect(result.reorderedOverrides).toEqual(expect.arrayContaining(['shot:close/camera.motionTrajectory', 'shot:close/camera.fov']))
    expect(result.reorderedOverrides.some((item) => item.startsWith('shot:wide/') || item.startsWith('actor:'))).toBe(false)
    const after = projectOf(director.directorNodeId)
    expect(cameraOf(after, 'shot:wide/camera').motionTrajectory).toEqual(wideBefore.motionTrajectory)
    expect(actorOf(after, 'actor:reader').name).toBe('老读者')
    expect(cameraOf(after, 'shot:close/camera').motionTrajectory?.every((point) => point.fov === 18)).toBe(false)
    // 面板上那句「这次改动覆盖了你在镜头 2 的手调」的数据：按这笔提议 id 记在计划 meta 上（不靠模型复述）
    expect(findDirectorPatchNote(useGenerationCanvasStore.getState().nodes, proposalId)).toEqual([{ kind: 'shot', index: 2 }])

    applyCompensationOps(compensation)
    expect(JSON.stringify(nodeById(director.directorNodeId)?.meta)).toBe(handEdited)
    expect(findDirectorPatchNote(useGenerationCanvasStore.getState().nodes, proposalId), '撤销后那句话随之消失').toBeNull()
  })

  it('连带变化的实体照常重放手改，并列进 changedEntities', async () => {
    const director = await created()
    handEditClosed(director.directorNodeId, (project) => Object.assign(cameraOf(project, 'shot:close/camera'), narrowed(cameraOf(project, 'shot:close/camera'))))
    const closeHand = cameraOf(projectOf(director.directorNodeId), 'shot:close/camera').motionTrajectory
    // 只改朋友的站位：close 机位拍的是朋友，会被连带重算，但补丁没有直接点名它
    const { result } = await run({ operation: 'upsert_director_cast', directorNodeId: director.directorNodeId, baseRevision: director.revision, actors: [{ id: 'friend', placement: { relation: 'left_of', ref: 'reader' } }] })
    if (!result.applied) throw new Error(JSON.stringify(result))
    expect(result.touched).toEqual(['actor:friend'])
    expect(result.changedEntities).toContain('shot:close/camera')
    expect(result.reorderedOverrides).toEqual([])
    expect(cameraOf(projectOf(director.directorNodeId), 'shot:close/camera').motionTrajectory).toEqual(closeHand)
  })

  it('测量对「编译 + 覆盖」后的工程测：手改过的镜头回读手改后的实测', async () => {
    const director = await created()
    handEditClosed(director.directorNodeId, (project) => Object.assign(cameraOf(project, 'shot:wide/camera'), narrowed(cameraOf(project, 'shot:wide/camera'))))
    const handMeasured = summarizeDirectorShots(projectOf(director.directorNodeId)).find((cut) => cut.cameraId === 'shot:wide/camera')
    const compiledWide = director.cuts.find((cut) => cut.shot === 'wide')
    expect(handMeasured?.shotSize).not.toBe(compiledWide?.shotSize)
    const { result } = await run({ operation: 'upsert_director_camera', directorNodeId: director.directorNodeId, baseRevision: director.revision, shots: [{ id: 'close', size: '特写' }] })
    if (!result.applied) throw new Error('patch failed')
    expect(result.cuts.find((cut) => cut.shot === 'wide')?.shotSize).toBe(handMeasured?.shotSize)
  })

  it('编辑器开着：从 store 读还没落盘的手改，写回 store；撤销后编辑器当场换回撤销前（含被丢的手改）', async () => {
    const director = await created()
    const raw = nodeById(director.directorNodeId)?.meta?.[DIRECTOR_PROJECT_META_KEY]
    const store = createDirectorStore({ rawProject: raw, defaultSceneName: 'S' })
    // 和 DirectorEditor 同一套接线：同步账 + 外部写口回写 + 事务前落盘
    const sync = createDirectorEditorPersistence({
      store, defaultSceneName: 'S', initialRaw: raw,
      write: (project) => useGenerationCanvasStore.getState().updateNode(director.directorNodeId, { meta: { ...nodeById(director.directorNodeId)?.meta, [DIRECTOR_PROJECT_META_KEY]: project } }),
    })
    const unregister = registerDirectorSession(director.directorNodeId, { store, defaultSceneName: 'S', onExternalProjectChange: sync.persist })
    const unflush = sync.start()
    const adopt = () => sync.adoptNodeProject(nodeById(director.directorNodeId)?.meta?.[DIRECTOR_PROJECT_META_KEY])
    try {
      const wide = store.getState().findCamera('shot:wide/camera')!
      store.getState().updateCamera(wide.id, narrowed(wide))
      const close = store.getState().findCamera('shot:close/camera')!
      store.getState().updateCamera(close.id, narrowed(close))
      expect(sync.isDirty()).toBe(true) // 2 秒自动保存还没到
      useGenerationCanvasStore.setState({ selectedNodeIds: [] }) // 即使画布选区清空，导演台开着仍允许主动覆盖
      const { result, compensation } = await run({ operation: 'upsert_director_camera', directorNodeId: director.directorNodeId, baseRevision: director.revision, shots: [{ id: 'close', size: '特写' }] })
      if (!result.applied) throw new Error('patch failed')
      expect(result.reorderedOverrides).toContain('shot:close/camera.motionTrajectory')
      expect(adopt()).toBe(false) // 节点上的是编辑器自己刚写出去的那份
      expect(store.getState().findCamera('shot:wide/camera')?.motionTrajectory?.every((point) => point.fov === 18)).toBe(true)
      expect(store.getState().findCamera('shot:close/camera')?.motionTrajectory?.every((point) => point.fov === 18)).toBe(false)

      applyCompensationOps(compensation)
      expect(adopt()).toBe(true)
      expect(store.getState().findCamera('shot:close/camera')?.motionTrajectory?.every((point) => point.fov === 18)).toBe(true)
      expect(sync.isDirty()).toBe(false) // 重载的那份不再被自动保存写回一遍
    } finally {
      unflush()
      unregister()
    }
  })

  it('3b 建的旧节点没有编译基线指纹：按旧计划重编出基线，手改照样认得出', async () => {
    const director = await created()
    const meta = nodeById(director.directorNodeId)!.meta!
    const { compiledBase: _drop, ...legacyPlanMeta } = meta[DIRECTOR_PLAN_META_KEY] as Record<string, unknown>
    useGenerationCanvasStore.getState().updateNode(director.directorNodeId, { meta: { ...meta, [DIRECTOR_PLAN_META_KEY]: legacyPlanMeta } })
    handEditClosed(director.directorNodeId, (project) => Object.assign(cameraOf(project, 'shot:wide/camera'), narrowed(cameraOf(project, 'shot:wide/camera'))))
    const { result } = await run({ operation: 'upsert_director_camera', directorNodeId: director.directorNodeId, baseRevision: director.revision, shots: [{ id: 'close', size: '特写' }] })
    if (!result.applied) throw new Error('patch failed')
    expect(cameraOf(projectOf(director.directorNodeId), 'shot:wide/camera').motionTrajectory?.every((point) => point.fov === 18)).toBe(true)
    expect((nodeById(director.directorNodeId)?.meta?.[DIRECTOR_PLAN_META_KEY] as { compiledBase?: unknown }).compiledBase).toBeTruthy()
  })

  it('未选中且未打开的手调 3D-BOX 节点：拒绝替换 /scene 或覆盖手调属性，画布一字不改', async () => {
    const director = await created()
    handEditClosed(director.directorNodeId, (project) => {
      Object.assign(cameraOf(project, 'shot:close/camera'), narrowed(cameraOf(project, 'shot:close/camera')))
    })
    useGenerationCanvasStore.setState({ selectedNodeIds: [] })
    const before = JSON.stringify(nodeById(director.directorNodeId)?.meta)

    const sceneAttempt = await run({
      operation: 'upsert_director_cast',
      directorNodeId: director.directorNodeId,
      baseRevision: director.revision,
      scene: { template: 'street' },
    })
    expect(sceneAttempt.result).toMatchObject({ applied: false, rejected: 'invalid_patch' })
    if (!sceneAttempt.result.applied) {
      expect(sceneAttempt.result.messages.join(' ')).toMatch(/not selected or open/i)
      expect(sceneAttempt.result.messages.join(' ')).toMatch(/stage_scene/)
    }
    expect(sceneAttempt.compensation).toEqual([])
    expect(JSON.stringify(nodeById(director.directorNodeId)?.meta)).toBe(before)

    const overrideAttempt = await run({
      operation: 'upsert_director_camera',
      directorNodeId: director.directorNodeId,
      baseRevision: director.revision,
      shots: [{ id: 'close', size: '特写' }],
    })
    expect(overrideAttempt.result).toMatchObject({ applied: false, rejected: 'invalid_patch' })
    if (!overrideAttempt.result.applied) {
      expect(overrideAttempt.result.messages.join(' ')).toMatch(/hand adjustments/i)
      expect(overrideAttempt.result.messages.join(' ')).toMatch(/stage_scene/)
    }
    expect(overrideAttempt.compensation).toEqual([])
    expect(JSON.stringify(nodeById(director.directorNodeId)?.meta)).toBe(before)
  })

  it('readCanvasReadSource 仅对手调过的 3D-BOX 节点标出 directorHandAdjustedIds', async () => {
    const clean = await created()
    const tuned = await created()
    expect(readCanvasReadSource().directorHandAdjustedIds).not.toContain(clean.directorNodeId)
    expect(readCanvasReadSource().directorHandAdjustedIds).not.toContain(tuned.directorNodeId)
    handEditClosed(tuned.directorNodeId, (project) => {
      Object.assign(cameraOf(project, 'shot:close/camera'), narrowed(cameraOf(project, 'shot:close/camera')))
    })
    const ids = readCanvasReadSource().directorHandAdjustedIds ?? []
    expect(ids).toContain(tuned.directorNodeId)
    expect(ids).not.toContain(clean.directorNodeId)
  })

  it('未选中且未打开时：零手调 AI 节点与未碰手调实体的局部补丁照常放行且保留手调', async () => {
    const pureAi = await created()
    useGenerationCanvasStore.setState({ selectedNodeIds: [] })
    const purePatch = await run({
      operation: 'upsert_director_camera',
      directorNodeId: pureAi.directorNodeId,
      baseRevision: pureAi.revision,
      shots: [{ id: 'close', size: '特写' }],
    })
    expect(purePatch.result).toMatchObject({ applied: true, unchanged: false, reorderedOverrides: [] })

    const handTuned = await created()
    handEditClosed(handTuned.directorNodeId, (project) => {
      Object.assign(cameraOf(project, 'shot:wide/camera'), narrowed(cameraOf(project, 'shot:wide/camera')))
    })
    const wideHand = cameraOf(projectOf(handTuned.directorNodeId), 'shot:wide/camera').motionTrajectory
    useGenerationCanvasStore.setState({ selectedNodeIds: [] })
    const safePatch = await run({
      operation: 'upsert_director_camera',
      directorNodeId: handTuned.directorNodeId,
      baseRevision: handTuned.revision,
      shots: [{ id: 'close', size: '特写' }],
    })
    expect(safePatch.result).toMatchObject({ applied: true, unchanged: false, reorderedOverrides: [] })
    expect(cameraOf(projectOf(handTuned.directorNodeId), 'shot:wide/camera').motionTrajectory).toEqual(wideHand)
  })

  it('手建或旧版无 3D-BOX 计划的导演节点：明确拒绝覆盖并指引新建预演', async () => {
    const [manual] = generationCanvasTools.create_nodes([{ kind: 'director', title: '手搭导演台', prompt: '', position: { x: 0, y: 0 }, meta: { [DIRECTOR_PROJECT_META_KEY]: { scenes: [] } } }])
    useGenerationCanvasStore.setState({ selectedNodeIds: [] })
    const before = JSON.stringify(nodeById(manual.id)?.meta)
    const { result, compensation } = await run({
      operation: 'upsert_director_cast',
      directorNodeId: manual.id,
      baseRevision: 'dplan-0000000000000000',
      scene: { template: 'street' },
    })
    expect(result).toMatchObject({ applied: false, rejected: 'target_missing' })
    if (!result.applied) expect(result.messages.join(' ')).toMatch(/hand-built or legacy/i)
    expect(compensation).toEqual([])
    expect(JSON.stringify(nodeById(manual.id)?.meta)).toBe(before)
  })
})

describe('遗留 ②：预演时长以镜头时长为准', () => {
  beforeEach(resetCanvas)
  afterEach(resetCanvas)

  function videoShot(seconds?: number): string {
    const [node] = generationCanvasTools.create_nodes([{ kind: 'video', title: '镜头 1', prompt: '两个人在书房里说话', position: { x: 0, y: 0 } }])
    if (seconds !== undefined) useGenerationCanvasStore.getState().updateNode(node.id, { meta: { ...nodeById(node.id)?.meta, duration: seconds } })
    return node.id
  }

  it('镜头 6 秒、计划到 8 秒结束 → 拒绝并说出两个数，画布不多一个节点', async () => {
    const shot = videoShot(6)
    const count = useGenerationCanvasStore.getState().nodes.length
    const { result } = await run({ operation: 'create_director_plan', shotNodeId: shot, plan: plan(8) } as DirectorWriteInput)
    expect(result).toMatchObject({ applied: false, rejected: 'compile_failed' })
    if (result.applied) return
    expect(result.messages.join(' ')).toMatch(/6(\.0)?s[\s\S]*8(\.0)?s/)
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(count)
  })

  it('时长一致照常建；补丁把计划拉到 8 秒 → 拒绝；节点没声明时长不拦', async () => {
    const shot = videoShot(6)
    const { result } = await run({ operation: 'create_director_plan', shotNodeId: shot, plan: plan(6) } as DirectorWriteInput)
    if (!result.applied) throw new Error('create failed')
    const { result: patched } = await run({ operation: 'upsert_director_camera', directorNodeId: result.directorNodeId, baseRevision: result.revision, shots: [{ id: 'close', window: [3, 8] }] })
    expect(patched).toMatchObject({ applied: false, rejected: 'compile_failed' })
    const free = videoShot()
    const { result: unconstrained } = await run({ operation: 'create_director_plan', shotNodeId: free, plan: plan(8) } as DirectorWriteInput)
    expect(unconstrained.applied).toBe(true)
  })
})
