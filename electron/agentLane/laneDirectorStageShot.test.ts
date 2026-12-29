// 3D-BOX 三件扁平工具（`stage_scene` / `stage_cast` / `stage_camera`，契约 `director.write`，延迟组 `director`）的
// lane 绑定、路由单源、首行回执区分、三类 #486 失败模式闭合与能力域编译期穷尽断言。
import { describe, expect, it } from 'vitest'
import { createCanvasLaneTools } from './laneCanvasTools'
import { createExtendedLaneTools } from './laneExtendedTools'
import { verbToTransportCall } from './laneVerbTransport'
import { LANE_DEFERRED_TOOL_CATALOG, LANE_DEFERRED_TOOL_GROUPS, LANE_MODEL_TOOL_CATALOG } from './laneToolCatalog'
import { DIRECTOR_WRITE_CAPABILITY, directorWriteSemanticInputSchema, type DirectorWriteInput, type DirectorWriteResult } from '../shared/agentCapabilities/directorWrite'
import { directorVerbs } from '../shared/agentCapabilities/verbs/directorVerbs'
import { parseDirectorPlan } from '../shared/director/directorPlanSchema'

const DIRECTOR_TOOL_NAMES = [
  DIRECTOR_WRITE_CAPABILITY.aliases.pi,
  ...DIRECTOR_WRITE_CAPABILITY.additionalAliases.pi,
] as const
type DirectorToolName = (typeof DIRECTOR_TOOL_NAMES)[number]
import { applyDirectorCameraUpsert, applyDirectorCastUpsert, directorPlanRevision } from '../shared/director/planPatch'

type DirectorCapabilityDomain =
  | 'scene_creation'
  | 'scene_setting'
  | 'actors_and_set_pieces'
  | 'actor_blocking'
  | 'shots_and_camera'

/** 编译期穷尽映射：3D-BOX 全部能力域严格归属三件扁平工具之一，无遗漏、无第 4 个工具。 */
const DIRECTOR_DOMAIN_OWNERS: Record<DirectorCapabilityDomain, readonly DirectorToolName[]> = {
  scene_creation: ['stage_scene'],
  scene_setting: ['stage_scene', 'stage_cast'],
  actors_and_set_pieces: ['stage_scene', 'stage_cast'],
  actor_blocking: ['stage_scene', 'stage_cast'],
  shots_and_camera: ['stage_scene', 'stage_camera'],
}

const SCENE_ARGS = {
  shotId: 'node-v1',
  scene: { environment: 'day', template: 'room', tags: ['书房'] },
  actors: [
    { id: 'reader', kind: 'person', desc: '读者', placement: { relation: 'at', ref: 's1-room-floor' } },
    { id: 'friend', kind: 'person', desc: '朋友', placement: { relation: 'in_front_of', ref: 'reader' } },
  ],
  shots: [
    { id: 'wide', window: [0, 3], transitionIn: 'cut', subject: 'reader', size: '全景', angle: 'front', height: 'eye', move: { kind: 'static' } },
    { id: 'close', window: [3, 6], transitionIn: 'cut', subject: 'friend', size: '中景', angle: 'over_shoulder:reader', height: 'eye', move: { kind: 'push_in', direction: 'forward', speed: 'medium' } },
  ],
}

const PLAN = {
  scene: SCENE_ARGS.scene,
  actors: SCENE_ARGS.actors,
  shots: [
    SCENE_ARGS.shots[0],
    { ...SCENE_ARGS.shots[1], angle: { over_shoulder: 'reader' } },
  ],
}

const context = { toolCallId: 'call-1', signal: new AbortController().signal }

function applied(overrides: Partial<Extract<DirectorWriteResult, { applied: true }>> = {}): DirectorWriteResult {
  return {
    applied: true,
    proposalId: 'prop-1',
    changeId: 'canvas:v1:prop-1',
    operation: 'create_director_plan',
    directorNodeId: 'node-d1',
    revision: 'dplan-0123456789abcdef',
    unchanged: false,
    plan: PLAN,
    issues: [],
    cuts: [
      { shot: 'wide', start: 0, end: 3, shotSize: '全景', move: 'static' },
      { shot: 'close', start: 3, end: 6, shotSize: '中景', move: 'push_in' },
    ],
    touched: ['shot:wide', 'shot:close'],
    reorderedOverrides: [],
    changedEntities: [],
    preview: { status: 'rendering', targetNodeId: 'node-v1', targetShotTitle: '镜 1 · 书房对话' },
    ...overrides,
  }
}

function extendedDirectorTools(write: (input: DirectorWriteInput) => DirectorWriteResult) {
  const seen: DirectorWriteInput[] = []
  const tools = createExtendedLaneTools({
    execute: async (call) => {
      const translated = verbToTransportCall(call, [])
      if (!translated || translated.lane !== 'canvas' || translated.call.toolName !== DIRECTOR_WRITE_CAPABILITY.id) {
        throw new Error(`unexpected transport for ${call.toolName}`)
      }
      const input = translated.call.args as DirectorWriteInput
      seen.push(input)
      return { ok: true, result: write(input) }
    },
  })
  const byName = (name: DirectorToolName) => {
    const tool = tools.find((candidate) => candidate.name === name)
    if (!tool) throw new Error(`${name} not assembled in extended tools`)
    return tool
  }
  return { byName, seen }
}

describe('3D-BOX flat director tools · single-owner routing & exhaustiveness', () => {
  it('registers stage_scene, stage_cast, stage_camera exclusively in deferred group "director" with zero duplicates', () => {
    const canvasDefault = createCanvasLaneTools({
      read: async () => ({ nodes: [], edges: [], groups: [], selectedNodeIds: [] }),
      write: async () => { throw new Error('unused') },
    })
    const defaultNames = canvasDefault.map((t) => t.name)
    for (const name of DIRECTOR_TOOL_NAMES) {
      expect(defaultNames).not.toContain(name)
      expect(LANE_MODEL_TOOL_CATALOG.some((t) => t.name === name)).toBe(false)
      expect(LANE_DEFERRED_TOOL_CATALOG.some((t) => t.name === name)).toBe(true)
    }
    expect(LANE_DEFERRED_TOOL_GROUPS.find((g) => g.name === 'director')?.toolNames).toEqual([...DIRECTOR_TOOL_NAMES])
    const combined = [...LANE_MODEL_TOOL_CATALOG.map((t) => t.name), ...LANE_DEFERRED_TOOL_CATALOG.map((t) => t.name)]
    expect(new Set(combined).size).toBe(combined.length)
  })

  it('maps every 3D-BOX capability domain exhaustively to the 3 flat tools', () => {
    const covered = new Set(Object.values(DIRECTOR_DOMAIN_OWNERS).flat())
    expect([...covered].sort()).toEqual([...DIRECTOR_TOOL_NAMES].sort())
    expect(Object.keys(DIRECTOR_DOMAIN_OWNERS)).toHaveLength(5)
  })
})

describe('stage_scene · create-only with distinct Created NEW receipt (#486)', () => {
  it('translates to create_director_plan and prints Created NEW with attached shot title on first line', async () => {
    const { byName, seen } = extendedDirectorTools(() => applied())
    const tool = byName('stage_scene')
    const prepared = tool.prepareArguments!(SCENE_ARGS)
    const outcome = await tool.execute(prepared, context)
    expect(seen[0]).toMatchObject({ operation: 'create_director_plan', shotNodeId: 'node-v1' })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    const firstLine = outcome.text.split('\n')[0]
    expect(firstLine).toBe('Created NEW 3D-BOX node node-d1 (attached to video shot "镜 1 · 书房对话" node-v1), revision dplan-0123456789abcdef (undoable: undo with changeId canvas:v1:prop-1).')
    expect(outcome.text).toContain('- shot 1 (wide) 0.0-3.0s: measured 全景, move static; plan asked 全景, matches')
    expect(outcome.nextAction).toMatchObject({ kind: 'none', changeId: 'canvas:v1:prop-1' })
  })

  it('prints standalone on first line when shotId is omitted', async () => {
    const { byName } = extendedDirectorTools(() => applied({ preview: { status: 'none' } }))
    const tool = byName('stage_scene')
    const { shotId: _omit, ...standalone } = SCENE_ARGS
    const outcome = await tool.execute(tool.prepareArguments!(standalone), context)
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.text.split('\n')[0]).toBe('Created NEW 3D-BOX node node-d1 (standalone), revision dplan-0123456789abcdef (undoable: undo with changeId canvas:v1:prop-1).')
  })

  it('structurally rejects directorNodeId, baseRevision, and edits (cannot overwrite existing stage by construction)', () => {
    const { byName } = extendedDirectorTools(() => applied())
    const schema = byName('stage_scene').schema
    expect(schema.safeParse({ ...SCENE_ARGS, directorNodeId: 'node-d1' }).success).toBe(false)
    expect(schema.safeParse({ ...SCENE_ARGS, baseRevision: 'dplan-0123456789abcdef' }).success).toBe(false)
    expect(schema.safeParse({ ...SCENE_ARGS, edits: [] }).success).toBe(false)
  })

  it('rejects undefined subject or placement references before hitting the canvas', () => {
    const { byName } = extendedDirectorTools(() => applied())
    const broken = { ...SCENE_ARGS, shots: [{ ...SCENE_ARGS.shots[0], subject: 'stranger' }] }
    expect(() => byName('stage_scene').prepareArguments!(broken)).toThrow(/never defines/)
  })
})

describe('stage_cast · flat cast/blocking upsert with Updated EXISTING receipt (#486)', () => {
  it('adds a walking passerby in one flat call and prints Updated EXISTING on first line', async () => {
    const basePlan = parseDirectorPlan(PLAN)
    if (!basePlan.success) throw new Error('fixture plan invalid')
    const baseRevision = directorPlanRevision(basePlan.data)
    const castArgs = {
      directorNodeId: 'node-d1',
      baseRevision,
      actors: [{ id: 'passerby', kind: 'person', desc: '路人', placement: { relation: 'near', ref: 's1-room-left' } }],
      blocking: [{ actor: 'passerby', actions: [{ verb: 'walk_to', target: 's1-room-back', window: [0, 6] }] }],
    }
    const { byName, seen } = extendedDirectorTools((input) => {
      if (input.operation !== 'upsert_director_cast') throw new Error('expected upsert_director_cast')
      const patched = applyDirectorCastUpsert(basePlan.data, input)
      if (!patched.ok) throw new Error(patched.errors.join('; '))
      return applied({
        operation: 'upsert_director_cast',
        plan: patched.plan,
        revision: directorPlanRevision(patched.plan),
        touched: [...patched.touched],
      })
    })
    const tool = byName('stage_cast')
    const outcome = await tool.execute(tool.prepareArguments!(castArgs), context)
    expect(seen[0]).toMatchObject({ operation: 'upsert_director_cast', directorNodeId: 'node-d1', baseRevision })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.text.split('\n')[0]).toMatch(/^Updated EXISTING 3D-BOX node node-d1 \(actor:passerby, blocking:passerby; attached to video shot "镜 1 · 书房对话" node-v1\), revision dplan-/)
  })

  it('requires at least one of actors, setPieces, blocking or scene', () => {
    const { byName } = extendedDirectorTools(() => applied())
    expect(byName('stage_cast').schema.safeParse({ directorNodeId: 'node-d1', baseRevision: 'dplan-1' }).success).toBe(false)
  })
})

describe('stage_camera · partial shot & move merge + subjects add without add/replace trap (#486)', () => {
  it('adds passerby to subjects and slows down move while preserving move.kind & direction', async () => {
    const base = parseDirectorPlan(PLAN)
    if (!base.success) throw new Error('fixture plan invalid')
    const withPasserby = applyDirectorCastUpsert(base.data, {
      actors: [{ id: 'passerby', kind: 'person', desc: '路人', placement: { relation: 'near', ref: 's1-room-left' } }],
    })
    if (!withPasserby.ok) throw new Error(withPasserby.errors.join('; '))
    const baseRevision = directorPlanRevision(withPasserby.plan)
    let updatedPlan = withPasserby.plan

    const { byName, seen } = extendedDirectorTools((input) => {
      if (input.operation !== 'upsert_director_camera') throw new Error('expected upsert_director_camera')
      const patched = applyDirectorCameraUpsert(withPasserby.plan, input)
      if (!patched.ok) throw new Error(patched.errors.join('; '))
      updatedPlan = patched.plan
      return applied({
        operation: 'upsert_director_camera',
        plan: patched.plan,
        revision: directorPlanRevision(patched.plan),
        touched: [...patched.touched],
        cuts: [
          { shot: 'wide', start: 0, end: 3, shotSize: '全景', move: 'static' },
          { shot: 'close', start: 3, end: 6, shotSize: '近景', move: 'push_in' },
        ],
        reorderedOverrides: ['shot:close/camera.position'],
        changedEntities: ['actor:friend'],
      })
    })

    const tool = byName('stage_camera')
    const outcome = await tool.execute(tool.prepareArguments!({
      directorNodeId: 'node-d1',
      baseRevision,
      shots: [
        { id: 'wide', subjects: ['reader', 'passerby'] },
        { id: 'close', size: '特写', move: { speed: 'slow' } },
      ],
    }), context)

    expect(seen[0]).toMatchObject({ operation: 'upsert_director_camera', directorNodeId: 'node-d1', baseRevision })
    expect(updatedPlan.shots.find((s) => s.id === 'wide')?.subjects).toEqual(['reader', 'passerby'])
    expect(updatedPlan.shots.find((s) => s.id === 'close')?.move).toEqual({
      kind: 'push_in',
      direction: 'forward',
      speed: 'slow',
      easing: 'linear',
    })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.text.split('\n')[0]).toMatch(/^Updated EXISTING 3D-BOX node node-d1 \(shot:wide, shot:close; attached to video shot "镜 1 · 书房对话" node-v1\), revision dplan-/)
    expect(outcome.text).toContain('- shot 2 (close) 3.0-6.0s: measured 近景, move push_in; plan asked 特写, measured differs — say so')
    expect(outcome.text).toContain('Hand adjustments REPLACED by this edit: shot 2 (close) camera position.')
    expect(outcome.text).toContain('Also moved by recompiling (the user\'s hand adjustments there are kept): actor:friend.')
  })

  it('renders stale_revision and unchanged responses clearly', async () => {
    const { byName } = extendedDirectorTools(() => ({
      applied: false,
      proposalId: 'prop-stale',
      operation: 'upsert_director_camera',
      rejected: 'stale_revision',
      messages: ['old'],
      currentRevision: 'dplan-ffffffffffffffff',
    }))
    const stale = await byName('stage_camera').execute({
      directorNodeId: 'node-d1',
      baseRevision: 'dplan-0123456789abcdef',
      shots: [{ id: 'wide', size: '特写' }],
    }, context)
    expect(stale.ok).toBe(false)
    if (!stale.ok) {
      expect(stale.failure.code).toBe('capability_target_stale')
      expect(stale.failure.message).toContain('dplan-ffffffffffffffff')
      expect(stale.failure.nextAction).toContain('stage_camera')
    }

    const unchangedHarness = extendedDirectorTools(() => applied({
      operation: 'upsert_director_camera',
      unchanged: true,
      touched: [],
    }))
    const unchanged = await unchangedHarness.byName('stage_camera').execute({
      directorNodeId: 'node-d1',
      baseRevision: 'dplan-0123456789abcdef',
      shots: [{ id: 'wide', size: '全景' }],
    }, context)
    expect(unchanged.ok && unchanged.text).toMatch(/^Unchanged: the plan already says this for EXISTING 3D-BOX node node-d1/)
  })

  it('rejects angle objects with unknown or conflicting keys and oversized entity IDs/batches', () => {
    const verbs = directorVerbs()
    const stageScene = verbs.find((verb) => verb.name === 'stage_scene')!
    const stageCamera = verbs.find((verb) => verb.name === 'stage_camera')!
    for (const badAngle of [
      { pov: 'reader', extra: true },
      { over_shoulder: 'reader', typo: 'friend' },
      { pov: 'reader', over_shoulder: 'friend' },
    ]) {
      const preparedScene = stageScene.prepareArguments!({
        ...SCENE_ARGS,
        shots: [{ ...SCENE_ARGS.shots[0], angle: badAngle }],
      })
      expect(stageScene.schema.safeParse(preparedScene).success).toBe(false)
      const preparedCam = stageCamera.prepareArguments!({
        directorNodeId: 'node-d1',
        baseRevision: 'dplan-0123456789abcdef',
        shots: [{ id: 'wide', angle: badAngle }],
      })
      expect(stageCamera.schema.safeParse(preparedCam).success).toBe(false)
    }
    expect(directorWriteSemanticInputSchema.safeParse({
      operation: 'upsert_director_camera',
      directorNodeId: 'node-d1',
      baseRevision: 'dplan-0123456789abcdef',
      shots: [{ id: 's'.repeat(504), size: '特写' }],
    }).success).toBe(false)
    expect(directorWriteSemanticInputSchema.safeParse({
      operation: 'upsert_director_cast',
      directorNodeId: 'node-d1',
      baseRevision: 'dplan-0123456789abcdef',
      actors: Array.from({ length: 100 }, (_, i) => ({ id: `a${i}`, desc: 'x' })),
      setPieces: Array.from({ length: 100 }, (_, i) => ({ id: `p${i}`, kind: 'box' })),
      scene: { environment: 'night' },
    }).success).toBe(false)
    expect(stageScene.schema.safeParse(stageScene.prepareArguments!({
      ...SCENE_ARGS,
      blocking: [{ actor: 'ghost', verb: 'static', window: [0, 2] }],
    })).success).toBe(false)
  })
})
