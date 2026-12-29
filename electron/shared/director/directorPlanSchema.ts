import { z } from 'zod'
import { aiSceneSchema } from './aiSceneSchema'
import { EVAL_SHOT_SIZES, CAMERA_MOVES, DIRECTOR_PLACEMENT_RELATIONS, DIRECTOR_SCENE_TEMPLATES } from './vocab'

const finite = z.number().finite()
const windowSchema = z.tuple([finite.nonnegative(), finite.nonnegative()]).refine(([a, b]) => b > a, 'window end must be greater than start')
const relation = z.enum(DIRECTOR_PLACEMENT_RELATIONS)
const environment = z.enum(['day', 'night', 'studio'])
const template = z.enum(DIRECTOR_SCENE_TEMPLATES)
const actorKind = z.enum(['person', 'vehicle', 'product', 'prop'])
const anchorName = z.string().regex(/^[a-z][a-z0-9_]*$/)
const move = z.enum(CAMERA_MOVES)
const extendedMove = z.union([move, z.enum(['pan', 'tilt', 'whip', 'rack_focus'])])

type IdentityRows = ReadonlyArray<{ id: string; remove?: boolean }>

export function duplicateDirectorIdentities(input: {
  actors?: IdentityRows
  setPieces?: IdentityRows
  shots?: IdentityRows
  blocking?: ReadonlyArray<{ actor: string }>
}, fullPlan = false) {
  const issues: { path: (string | number)[]; message: string }[] = []
  const refs = new Set<string>()
  const activeRefs = new Set<string>()
  const check = (
    rows: readonly { id: string; remove?: boolean }[],
    path: string[],
    field: string,
    seen = new Set<string>(),
    sharedActive?: Set<string>,
  ) => {
    rows.forEach((row, index) => {
      if (seen.has(row.id) || (!row.remove && sharedActive?.has(row.id))) {
        issues.push({ path: [...path, index, field], message: `duplicate ${field} "${row.id}"` })
      }
      seen.add(row.id)
      if (!row.remove) sharedActive?.add(row.id)
    })
  }
  check(input.actors ?? [], ['actors'], 'id', fullPlan ? refs : new Set<string>(), fullPlan ? undefined : activeRefs)
  check(
    input.setPieces ?? [],
    fullPlan ? ['scene', 'setPieces'] : ['setPieces'],
    'id',
    fullPlan ? refs : new Set<string>(),
    fullPlan ? undefined : activeRefs,
  )
  check(input.shots ?? [], ['shots'], 'id')
  if (!fullPlan) {
    const seenBlocking = new Set<string>()
    ;(input.blocking ?? []).forEach((row, index) => {
      if (seenBlocking.has(row.actor)) {
        issues.push({ path: ['blocking', index, 'actor'], message: `duplicate actor "${row.actor}"` })
      }
      seenBlocking.add(row.actor)
    })
  }
  return issues
}

export function validateDirectorUpsertIdentities(
  input: Parameters<typeof duplicateDirectorIdentities>[0],
  ctx: z.RefinementCtx,
): void {
  for (const issue of duplicateDirectorIdentities(input)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, ...issue })
  }
}

export function validateDirectorPlanReferences(
  plan: {
    scene: { setPieces?: ReadonlyArray<{ id: string }> }
    actors: ReadonlyArray<{ id: string; placement: { ref: string } }>
    shots: ReadonlyArray<{
      id: string
      subject: string
      subjects?: readonly string[]
      angle: string | { over_shoulder: string } | { pov: string }
    }>
  },
  ctx: z.RefinementCtx,
): void {
  for (const issue of duplicateDirectorIdentities({
    actors: plan.actors,
    setPieces: plan.scene.setPieces,
    shots: plan.shots,
  }, true)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, ...issue })
  }
  const actorIds = new Set(plan.actors.map(a => a.id))
  const refs = new Set([...actorIds, ...(plan.scene.setPieces ?? []).map(p => p.id)])
  for (const actor of plan.actors) {
    if (!refs.has(actor.placement.ref) && !actor.placement.ref.startsWith('s1-')) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['actors', actor.id, 'placement', 'ref'], message: `unknown placement ref ${actor.placement.ref}` })
    }
  }
  for (const shot of plan.shots) {
    const root = shot.subject.split('.')[0]
    if (!actorIds.has(root)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['shots', shot.id, 'subject'], message: `unknown subject ${root}` })
    }
    shot.subjects?.forEach((subject, index) => {
      const id = subject.split('.')[0]
      if (!actorIds.has(id)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['shots', shot.id, 'subjects', index], message: `unknown subject ${id}` })
      }
    })
    const { angle } = shot
    const cameraActor = typeof angle === 'string'
      ? angle.trim().match(/^(?:over_shoulder|pov):(.+)$/)?.[1]
      : ('over_shoulder' in angle ? angle.over_shoulder : ('pov' in angle ? angle.pov : undefined))
    if (cameraActor !== undefined && !actorIds.has(cameraActor)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['shots', shot.id, 'angle'], message: `unknown camera actor ${cameraActor} (update with stage_camera)` })
    }
  }
}

export function unknownBlockingActors(
  actors: ReadonlyArray<{ id: string }>,
  blocking: ReadonlyArray<{ actor: string }> = [],
): string[] {
  const ids = new Set(actors.map((a) => a.id))
  return [...new Set(blocking.map(({ actor }) => actor).filter((id) => !ids.has(id)))]
}

export function validateNewDirectorBlocking(
  plan: { actors: ReadonlyArray<{ id: string }>; blocking?: ReadonlyArray<{ actor: string }> },
  ctx: z.RefinementCtx,
): void {
  const missing = new Set(unknownBlockingActors(plan.actors, plan.blocking))
  plan.blocking?.forEach(({ actor }, index) => {
    if (missing.has(actor)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['blocking', index, 'actor'],
        message: `blocking references unknown actor "${actor}"`,
      })
    }
  })
}

export const directorPlanSchema = z.object({
  version: z.literal(2).default(2),
  scene: z.object({
    tags: z.array(z.string().min(1)).default([]),
    environment,
    template: template.optional(),
    dressing: aiSceneSchema.optional(),
    setPieces: z.array(z.object({ id: z.string().min(1), kind: z.string().min(1), relation: z.object({ type: relation, ref: z.string().min(1) }).optional() })).default([]),
  }),
  actors: z.array(z.object({
    id: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]*$/),
    kind: actorKind,
    desc: z.string().min(1),
    anchors: z.record(anchorName, z.object({ x: finite, y: finite, z: finite }).optional()).optional(),
    placement: z.object({ relation, ref: z.string().min(1) }),
  })).min(1),
  blocking: z.array(z.object({
    actor: z.string().min(1),
    verb: z.enum(['walk_to', 'run_to', 'stop', 'sidestep', 'turn_to', 'hold_pose', 'drive_along', 'chase', 'static']),
    target: z.string().min(1).optional(),
    window: windowSchema,
    // Keep semantic intent open. The compiler resolves the small real asset
    // library and reports missing_asset for an unavailable pose instead of
    // manufacturing a clip name that cannot render.
    action: z.string().min(1).optional(),
  })).default([]),
  shots: z.array(z.object({
    id: z.string().min(1),
    window: windowSchema,
    transitionIn: z.enum(['cut', 'continuous']),
    subject: z.string().min(1),
    subjects: z.array(z.string().min(1)).optional(),
    size: z.enum(EVAL_SHOT_SIZES),
    angle: z.union([
      z.enum(['front', 'three_quarter', 'side', 'side_rear', 'back']),
      z.object({ over_shoulder: z.string().min(1) }).strict(),
      z.object({ pov: z.string().min(1) }).strict(),
    ]),
    height: z.enum(['eye', 'low', 'high', 'overhead']),
    move: z.object({ kind: z.union([extendedMove, z.literal('follow'), z.literal('static')]), direction: z.enum(['left', 'right', 'up', 'down', 'forward', 'backward']).optional(), amount: finite.positive().optional(), speed: z.enum(['slow', 'medium', 'fast']).default('medium'), easing: z.enum(['linear', 'ease_in', 'ease_out', 'ease_in_out']).default('linear') }),
  }).strict()).min(1),
}).strict().superRefine(validateDirectorPlanReferences)

export type DirectorPlan = z.infer<typeof directorPlanSchema>
export type DirectorPlanShot = DirectorPlan['shots'][number]
export type DirectorPlanActor = DirectorPlan['actors'][number]

const ENUM_ALIASES: Record<string, string> = {
  // These Chinese day terms are exact synonyms of the single `day` enum.
  白天: 'day', 白昼: 'day', daytime: 'day',
  // These Chinese night terms are exact synonyms of the single `night` enum.
  夜晚: 'night', 夜间: 'night',
  // These studio terms all name the same studio environment.
  摄影棚: 'studio', 棚拍: 'studio',
  // `街道` is the direct Chinese equivalent of the `street` template.
  街道: 'street',
  // These room terms are direct labels for the room template, without shot-direction meaning.
  房间: 'room', 室内: 'room',
  // `庭院` is the direct Chinese equivalent of the `courtyard` template.
  庭院: 'courtyard',
  // These actor-kind terms preserve the schema's four-way kind distinction.
  人: 'person', 人物: 'person', 角色: 'person', 车辆: 'vehicle', 汽车: 'vehicle', 车: 'vehicle', 产品: 'product', 道具: 'prop',
  // Each relation term is a direct bilingual or inflected spelling of one relation enum.
  附近: 'near', 前方: 'in_front_of', 前面: 'in_front_of', 后方: 'behind', 后面: 'behind', 左侧: 'left_of', 右侧: 'right_of',
  位于: 'at', 沿着: 'along',
  // These movement verbs preserve the requested action and do not choose a direction.
  走: 'walk_to', 行走: 'walk_to', walking: 'walk_to', walk: 'walk_to', 跑: 'run_to', 奔跑: 'run_to', run: 'run_to',
  停止: 'stop', 停下: 'stop', 横移: 'sidestep', 侧步: 'sidestep', 驾驶: 'drive_along', 开车: 'drive_along', 追逐: 'chase', 追赶: 'chase', 保持姿势: 'hold_pose',
  // `medium` is the only English size synonym with a one-to-one Chinese enum here.
  medium: '中景',
  // Push/pull spellings preserve direction; separators are removed by `alias`.
  push: 'push_in', pushin: 'push_in', pull: 'pull_out', pullout: 'pull_out',
  // These names are exact canonical spellings or separator/case variants.
  follow: 'follow', whip: 'whip', rackfocus: 'rack_focus',
  cut: 'cut', continuous: 'continuous',
}

export function normalizeDirectorEnumAlias(value: unknown): unknown {
  if (typeof value !== 'string') return value
  const trimmed = value.trim(), key = trimmed.toLowerCase().replace(/[\s_-]+/g, '')
  return ENUM_ALIASES[trimmed] ?? ENUM_ALIASES[key] ?? trimmed
}

const alias = normalizeDirectorEnumAlias

/** 把角度对象或松散字符串规范成扁平字符串（模型面使用），保留目标角色 id 大小写与连字符。 */
export function normalizeDirectorAngleString(value: unknown): unknown {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const record = value as Record<string, unknown>
    const keys = Object.keys(record)
    if (keys.length !== 1) return value
    const key = keys[0]
    if (key !== 'over_shoulder' && key !== 'pov') return value
    const target = record[key]
    if (typeof target !== 'string' || !target.trim()) return value
    return `${key}:${target.trim()}`
  }
  if (typeof value !== 'string') return value
  const trimmed = value.trim()
  const over = trimmed.match(/^(?:over[_ -]?shoulder|overshoulder)\s*[(:]\s*([^)\s]+)\s*\)?$/i)
  if (over) return `over_shoulder:${over[1]}`
  const pov = trimmed.match(/^pov\s*[(:]\s*([^)\s]+)\s*\)?$/i)
  if (pov) return `pov:${pov[1]}`
  return alias(trimmed.toLowerCase().replace(/[\s-]+/g, '_'))
}

export function normalizeDirectorMove(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  const move = { ...(value as Record<string, unknown>) }
  if (move.kind !== undefined) move.kind = alias(move.kind)
  // `in`/`out` are unambiguous direction shorthands; no camera kind is inferred.
  if (move.direction === 'in') move.direction = 'forward'
  if (move.direction === 'out') move.direction = 'backward'
  return move
}

export function normalizeDirectorPlan(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  const input = value as Record<string, unknown>
  const scene = input.scene && typeof input.scene === 'object' ? { ...(input.scene as Record<string, unknown>) } : input.scene
  const sceneRecord = scene && typeof scene === 'object' && !Array.isArray(scene) ? scene as Record<string, unknown> : undefined
  if (sceneRecord) {
    sceneRecord.environment = alias(sceneRecord.environment)
    sceneRecord.template = alias(sceneRecord.template)
    if (Array.isArray(sceneRecord.setPieces)) sceneRecord.setPieces = sceneRecord.setPieces.map((piece: unknown) => {
      if (!piece || typeof piece !== 'object') return piece
      const next = { ...(piece as Record<string, unknown>) }
      next.relation = next.relation && typeof next.relation === 'object' ? { ...(next.relation as Record<string, unknown>), type: alias((next.relation as Record<string, unknown>).type) } : next.relation
      return next
    })
  }
  const actors = Array.isArray(input.actors) ? input.actors.map((actor) => {
    if (!actor || typeof actor !== 'object') return actor
    const next = { ...(actor as Record<string, unknown>) }
    next.kind = alias(next.kind)
    if (next.placement && typeof next.placement === 'object') next.placement = { ...(next.placement as Record<string, unknown>), relation: alias((next.placement as Record<string, unknown>).relation) }
    return next
  }) : input.actors
  const blocking = Array.isArray(input.blocking) ? input.blocking.map((action) => {
    if (!action || typeof action !== 'object') return action
    const next: Record<string, unknown> = { ...(action as Record<string, unknown>), verb: alias((action as Record<string, unknown>).verb) }
    if (typeof next.action === 'string') next.action = next.action.trim().toLowerCase().replace(/[\s-]+/g, '_')
    return next
  }) : input.blocking
  const shots = Array.isArray(input.shots) ? input.shots.map((shot) => {
    if (!shot || typeof shot !== 'object') return shot
    const next = { ...(shot as Record<string, unknown>) }
    next.size = alias(next.size)
    next.transitionIn = alias(next.transitionIn)
    if (typeof next.angle === 'string') {
      const trimmed = next.angle.trim()
      const over = trimmed.match(/^(?:over[_ -]?shoulder|overshoulder)\s*[(:]\s*([^)\s]+)\s*\)?$/i)
      const pov = trimmed.match(/^pov\s*[(:]\s*([^)\s]+)\s*\)?$/i)
      next.angle = over ? { over_shoulder: over[1] } : pov ? { pov: pov[1] } : alias(trimmed.toLowerCase().replace(/[\s-]+/g, '_'))
    }
    next.move = normalizeDirectorMove(next.move)
    return next
  }) : input.shots
  return { ...input, scene, actors, blocking, shots }
}

export function parseDirectorPlan(value: unknown): { success: true; data: DirectorPlan } | { success: false; error: z.ZodError } {
  const result = directorPlanSchema.safeParse(normalizeDirectorPlan(value))
  return result.success ? result : { success: false, error: result.error }
}
