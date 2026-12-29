import { describe, expect, it } from 'vitest'
import { directorVerbs } from '../agentCapabilities/verbs/directorVerbs'
import { boundDirectorRejectionMessages, directorWriteResultSchema, directorWriteSemanticInputSchema } from '../agentCapabilities/directorWrite'
import { parseDirectorPlan, type DirectorPlan } from './directorPlanSchema'
import {
  applyDirectorCameraUpsert,
  applyDirectorCastUpsert,
  canonicalDirectorPlan,
  directorPlanRevision,
} from './planPatch'

function cafe(): DirectorPlan {
  const parsed = parseDirectorPlan({
    scene: { environment: 'day', template: 'room', tags: ['咖啡馆'] },
    actors: [
      { id: 'lin', kind: 'person', desc: '林', placement: { relation: 'at', ref: 's1-room-floor' } },
      { id: 'bob', kind: 'person', desc: '鲍勃', placement: { relation: 'in_front_of', ref: 'lin' } },
    ],
    shots: [
      { id: 'a', window: [0, 3], transitionIn: 'cut', subject: 'lin', size: '中景', angle: { over_shoulder: 'bob' }, height: 'eye', move: { kind: 'static' } },
      { id: 'b', window: [3, 6], transitionIn: 'cut', subject: 'bob', size: '中景', angle: { over_shoulder: 'lin' }, height: 'eye', move: { kind: 'push_in', direction: 'forward', speed: 'medium' } },
    ],
  })
  if (!parsed.success) throw new Error(parsed.error.message)
  return canonicalDirectorPlan(parsed.data)
}

describe('director plan reference & rejection contracts', () => {
  it.each(['over_shoulder', 'pov'] as const)('protects %s actor refs on delete, parse, camera upsert, and stage_scene', (key) => {
    const base = cafe()
    base.shots.pop()
    const shot = base.shots[0]!
    shot.angle = key === 'pov' ? { pov: 'bob' } : { over_shoulder: 'bob' }
    const before = JSON.stringify(base)
    const remove = { actors: [{ id: 'bob', remove: true as const }] }
    expect(applyDirectorCastUpsert(base, remove)).toMatchObject({
      ok: false, errors: [expect.stringContaining('camera angle')],
    })
    expect(JSON.stringify(base)).toBe(before)
    const bad = { ...shot, angle: `${key}:ghost` }
    expect(parseDirectorPlan({ ...base, shots: [bad] }).success).toBe(false)
    expect(applyDirectorCameraUpsert(base, { shots: [bad as never] }).ok).toBe(false)
    const scene = directorVerbs().find((v) => v.name === 'stage_scene')!
    const input = { scene: base.scene, actors: base.actors, shots: [bad] }
    expect(scene.schema.safeParse(input).success).toBe(false)
    expect(scene.schema.safeParse({ ...input, shots: [{ ...bad, angle: `${key}:bob` }] }).success).toBe(true)
    shot.angle = 'front'
    shot.subjects = ['lin', 'bob.head']
    expect(applyDirectorCastUpsert(base, remove)).toMatchObject({
      ok: true, plan: { shots: [{ subjects: ['lin'] }] },
    })
  })

  it('validates secondary subjects against actors including props', () => {
    const base = cafe()
    base.actors[1]!.kind = 'prop'
    base.scene.setPieces.push({ id: 'desk', kind: 'table' })
    for (const id of ['ghost.head', 'desk', 's1-room-floor']) {
      expect(applyDirectorCameraUpsert(base, { shots: [{ id: 'a', subjects: ['bob', id] }] }))
        .toMatchObject({ ok: false, errors: [expect.stringContaining('shots.a.subjects.1')] })
    }
    expect(applyDirectorCameraUpsert(base, { shots: [{ id: 'a', subjects: ['bob'] }] }).ok).toBe(true)
  })

  it.each([100, 101, 200])('preserves all %i missing-shot rejection messages within schema bounds', (count) => {
    const base = cafe()
    const operation = 'upsert_director_camera' as const
    const shots = Array.from({ length: count }, (_, i) => ({ id: `missing${i}`, remove: true as const }))
    directorWriteSemanticInputSchema.parse({ operation, directorNodeId: 'd', baseRevision: directorPlanRevision(base), shots })
    const result = applyDirectorCameraUpsert(base, { shots })
    if (result.ok) throw new Error('expected invalid_patch')
    expect(result.errors).toHaveLength(count)
    expect(directorWriteResultSchema.parse({
      applied: false, proposalId: 'p', operation, rejected: 'invalid_patch', messages: boundDirectorRejectionMessages(result.errors),
    })).toMatchObject({ messages: result.errors })
  })

  it('bounds oversized rejection batches (>200 or >2000 chars) and rejects empty cast edits', () => {
    const oversized = Array.from({ length: 205 }, (_, i) => `${i}:${'x'.repeat(2_050)}`)
    const bounded = boundDirectorRejectionMessages(oversized)
    expect(bounded).toHaveLength(200)
    expect(bounded.every((m) => m.length === 2_000)).toBe(true)
    expect(directorWriteResultSchema.parse({
      applied: false, proposalId: 'p', operation: 'upsert_director_camera', rejected: 'invalid_patch', messages: bounded,
    })).toMatchObject({ applied: false })
    expect(directorWriteSemanticInputSchema.safeParse({
      operation: 'upsert_director_cast', directorNodeId: 'd', baseRevision: 'r',
    }).success).toBe(false)
  })
})

describe('applyDirectorCameraUpsert', () => {
  it('rejects repeated patch owners before sequential merging', () => {
    const base = cafe()
    const before = JSON.stringify(base)
    const common = { directorNodeId: 'director-1', baseRevision: directorPlanRevision(base) }
    const shots = [{ id: 'b', size: '特写' as const }, { id: 'b', move: { speed: 'fast' as const } }]
    const camera = { ...common, shots }
    const castCases = [
      { actors: [{ id: 'bob', desc: 'B' }, { id: 'bob', desc: 'C' }] },
      { setPieces: [{ id: 'desk', kind: 'table' }, { id: 'desk', kind: 'seat' }] },
      { blocking: [{ actor: 'bob', actions: [] }, { actor: 'bob', remove: true }] },
    ]
    const verbs = directorVerbs()
    const cameraVerb = verbs.find((v) => v.name === 'stage_camera')!
    const castVerb = verbs.find((v) => v.name === 'stage_cast')!
    expect(cameraVerb.schema.safeParse(camera).success).toBe(false)
    expect(directorWriteSemanticInputSchema.safeParse({ operation: 'upsert_director_camera', ...camera }).success).toBe(false)
    expect(applyDirectorCameraUpsert(base, { shots }).ok).toBe(false)
    for (const patch of castCases) {
      expect(castVerb.schema.safeParse({ ...common, ...patch }).success).toBe(false)
      expect(directorWriteSemanticInputSchema.safeParse({ operation: 'upsert_director_cast', ...common, ...patch }).success).toBe(false)
      expect(applyDirectorCastUpsert(base, patch).ok).toBe(false)
    }
    expect(applyDirectorCastUpsert(base, { setPieces: [{ id: 'bob', kind: 'table' }] }).ok).toBe(false)
    expect(JSON.stringify(base)).toBe(before)
  })
  it('merges a single shot field and reports exactly that shot as touched', () => {
    const result = applyDirectorCameraUpsert(cafe(), { shots: [{ id: 'b', size: '特写' }] })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.plan.shots.find((shot) => shot.id === 'b')?.size).toBe('特写')
    expect(result.plan.shots.find((shot) => shot.id === 'a')?.size).toBe('中景')
    expect(result.touched).toEqual(['shot:b'])
    expect(result.unchanged).toBe(false)
  })

  it('merges partial move fields without dropping existing move.kind or move.direction', () => {
    const result = applyDirectorCameraUpsert(cafe(), { shots: [{ id: 'b', move: { speed: 'slow' } }] })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.plan.shots.find((shot) => shot.id === 'b')?.move).toEqual({
      kind: 'push_in',
      direction: 'forward',
      speed: 'slow',
      easing: 'linear',
    })
  })

  it('adds subjects to a shot that previously had no subjects without any add/replace split', () => {
    const withPasserby = applyDirectorCastUpsert(cafe(), {
      actors: [{ id: 'passerby', kind: 'person', desc: '路人', placement: { relation: 'near', ref: 's1-room-floor' } }],
    })
    if (!withPasserby.ok) throw new Error(withPasserby.errors.join('; '))
    const result = applyDirectorCameraUpsert(withPasserby.plan, {
      shots: [{ id: 'a', subjects: ['lin', 'passerby'] }],
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.plan.shots.find((shot) => shot.id === 'a')?.subjects).toEqual(['lin', 'passerby'])
  })

  it('treats an upsert that restates the current plan as unchanged with no touched entities', () => {
    const result = applyDirectorCameraUpsert(cafe(), { shots: [{ id: 'a', size: '中景' }] })
    expect(result).toMatchObject({ ok: true, unchanged: true, touched: [] })
  })

  it('adds a shot in time order and removes one cleanly, while refusing to delete the last shot', () => {
    const added = applyDirectorCameraUpsert(cafe(), {
      shots: [{ id: 'push', window: [1, 2], transitionIn: 'cut', subject: 'lin', size: '特写', angle: 'front', height: 'eye', move: { kind: 'push_in' } }],
    })
    expect(added.ok && added.plan.shots.map((shot) => shot.id)).toEqual(['a', 'push', 'b'])
    const removed = applyDirectorCameraUpsert(cafe(), { shots: [{ id: 'a', remove: true }] })
    expect(removed.ok && removed.plan.shots.map((shot) => shot.id)).toEqual(['b'])
    if (!removed.ok) return
    const deleteLast = applyDirectorCameraUpsert(removed.plan, { shots: [{ id: 'b', remove: true }] })
    expect(deleteLast.ok).toBe(false)
    if (!deleteLast.ok) expect(deleteLast.errors.join(' ')).toContain('at least one shot')
  })

  it('derives a content revision: same plan same id, any change a new id', () => {
    const plan = cafe()
    expect(directorPlanRevision(plan)).toBe(directorPlanRevision(cafe()))
    const changed = applyDirectorCameraUpsert(plan, { shots: [{ id: 'b', size: '特写' }] })
    expect(changed.ok && directorPlanRevision(changed.plan)).not.toBe(directorPlanRevision(plan))
    expect(directorPlanRevision(plan)).toMatch(/^dplan-[0-9a-f]{16}$/)
  })
})

describe('applyDirectorCastUpsert', () => {
  it('adds a walking passerby (actors + blocking) in one flat upsert', () => {
    const result = applyDirectorCastUpsert(cafe(), {
      actors: [{ id: 'passerby', kind: 'person', desc: '路人', placement: { relation: 'near', ref: 's1-room-left' } }],
      blocking: [{ actor: 'passerby', actions: [{ verb: 'walk_to', target: 's1-room-back', window: [0, 6] }] }],
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.plan.actors.map((actor) => actor.id)).toEqual(['lin', 'bob', 'passerby'])
    expect(result.plan.blocking).toEqual([{ actor: 'passerby', verb: 'walk_to', target: 's1-room-back', window: [0, 6] }])
    expect(result.touched).toEqual(['actor:passerby', 'blocking:passerby'])
  })

  it('normalizes lossless synonyms before comparing (中文同义词)', () => {
    const result = applyDirectorCastUpsert(cafe(), { scene: { environment: '白天' } })
    expect(result).toMatchObject({ ok: true, unchanged: true })
  })

  it('refuses to remove an actor referenced by a shot subject or camera angle and names the shots to update with stage_camera', () => {
    const result = applyDirectorCastUpsert(cafe(), { actors: [{ id: 'bob', remove: true }] })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors.join(' ')).toContain('stage_camera')
    expect(result.errors.join(' ')).toContain('shot(s) a, b')
  })

  it('lists valid existing refs and template anchors when a new actor has an unknown placement.ref', () => {
    const result = applyDirectorCastUpsert(cafe(), {
      actors: [{ id: 'guest', kind: 'person', desc: '客人', placement: { relation: 'near', ref: 'nowhere' } }],
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    const text = result.errors.join(' ')
    expect(text).toContain('unknown placement ref nowhere')
    expect(text).toContain('lin, bob')
    expect(text).toContain('s1-room-floor')
  })

  it('upserts and removes setPieces and replaces blocking cleanly', () => {
    const added = applyDirectorCastUpsert(cafe(), {
      setPieces: [{ id: 'counter', kind: 'counter', relation: { type: 'at', ref: 's1-room-back' } }],
      blocking: [{ actor: 'lin', actions: [{ verb: 'walk_to', target: 'counter', window: [0, 2] }] }],
    })
    expect(added.ok).toBe(true)
    if (!added.ok) return
    expect(added.plan.scene.setPieces).toEqual([{ id: 'counter', kind: 'counter', relation: { type: 'at', ref: 's1-room-back' } }])
    expect(added.plan.blocking).toEqual([{ actor: 'lin', verb: 'walk_to', target: 'counter', window: [0, 2] }])
    const removed = applyDirectorCastUpsert(added.plan, { blocking: [{ actor: 'lin', remove: true }] })
    expect(removed.ok && removed.plan.blocking).toEqual([])
  })

  it('preserves untouched legacy orphan blocking actors on unrelated edits while rejecting new or touched orphans', () => {
    const legacy = {
      ...cafe(),
      blocking: [{ actor: 'ghost', verb: 'static' as const, window: [0, 2] as [number, number] }],
    }
    const camEdit = applyDirectorCameraUpsert(legacy, { shots: [{ id: 'a', size: '特写' }] })
    expect(camEdit.ok).toBe(true)
    if (camEdit.ok) expect(camEdit.plan.blocking).toEqual(legacy.blocking)

    const sceneEdit = applyDirectorCastUpsert(legacy, { scene: { environment: 'night' } })
    expect(sceneEdit.ok).toBe(true)

    const touchedOrphan = applyDirectorCastUpsert(legacy, {
      blocking: [{ actor: 'ghost', actions: [{ verb: 'walk_to', window: [0, 2] }] }],
    })
    expect(touchedOrphan.ok).toBe(false)

    const removedOrphan = applyDirectorCastUpsert(legacy, { blocking: [{ actor: 'ghost', remove: true }] })
    expect(removedOrphan.ok && removedOrphan.plan.blocking).toEqual([])

    const newOrphan = applyDirectorCastUpsert(cafe(), {
      blocking: [{ actor: 'ghost', actions: [{ verb: 'static', window: [0, 2] }] }],
    })
    expect(newOrphan.ok).toBe(false)
  })
})
