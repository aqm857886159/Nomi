/**
 * 导演计划的**语义局部合并与修订号**（方案 §3 + #486 扁平工具面的唯一 owner）。
 *
 * 2026-12-28 起淘汰 RFC-6902 路径字符串与 add/replace 分叉，改为两条按名字寻址的扁平 upsert：
 *   - `applyDirectorCastUpsert`   （`stage_cast`）：增/改/删角色、场景件、走位与布景；
 *   - `applyDirectorCameraUpsert` （`stage_camera`）：增/改/删镜头，含 `move` 局部合并与 `subjects` 无缝增改，自动按 `window[0]` 维持时间序。
 *
 * 应用完再走导演计划自己的无损归一与校验（引用存在、窗口递增…）；任何一条不过 → 整批拒绝，
 * 不落半截，并列出当前有效实体名或模板锚点。不改变规范化计划 → `unchanged: true`，调用方不写画布、不重编译。
 *
 * `touched` 列出直接改到的计划实体（`shot:<id>` / `actor:<id>` / `setPiece:<id>` / `scene` /
 * `blocking:<actorId>`），3c 覆盖层与未选中手调舞台守卫沿用同一份词表。
 */
import { stableProjectAgentJson } from '../legacyAgentJson'
import { synchronousSha256 } from '../synchronousSha256'
import { duplicateDirectorIdentities, normalizeDirectorMove, parseDirectorPlan, unknownBlockingActors, type DirectorPlan } from './directorPlanSchema'

export type DirectorPlanPatchResult =
  | Readonly<{ ok: true; plan: DirectorPlan; unchanged: boolean; touched: readonly string[] }>
  | Readonly<{ ok: false; errors: readonly string[] }>

type DirectorActorUpsert = Readonly<{
  id: string
  remove?: boolean
  kind?: string
  desc?: string
  placement?: Readonly<{ relation: string; ref: string }>
  anchors?: Readonly<Record<string, Readonly<{ x: number; y: number; z: number }> | undefined>>
}>

type DirectorSetPieceUpsert = Readonly<{
  id: string
  remove?: boolean
  kind?: string
  relation?: Readonly<{ type: string; ref: string }>
}>

type DirectorBlockingActionInput = Readonly<{
  verb: string
  target?: string
  window: readonly [number, number] | readonly number[]
  action?: string
}>

type DirectorBlockingUpsert = Readonly<{
  actor: string
  remove?: boolean
  actions?: readonly DirectorBlockingActionInput[]
}>

type DirectorSceneUpsert = Readonly<{
  environment?: string
  template?: string
  tags?: readonly string[]
}>

type DirectorCastUpsert = Readonly<{
  actors?: readonly DirectorActorUpsert[]
  setPieces?: readonly DirectorSetPieceUpsert[]
  blocking?: readonly DirectorBlockingUpsert[]
  scene?: DirectorSceneUpsert
}>

type DirectorShotMoveUpsert = Readonly<{
  kind?: string
  direction?: string
  amount?: number
  speed?: string
  easing?: string
}>

type DirectorShotUpsert = Readonly<{
  id: string
  remove?: boolean
  window?: readonly [number, number] | readonly number[]
  transitionIn?: string
  subject?: string
  subjects?: readonly string[]
  size?: string
  angle?: string | Readonly<{ over_shoulder: string }> | Readonly<{ pov: string }>
  height?: string
  move?: DirectorShotMoveUpsert
}>

type DirectorCameraUpsert = Readonly<{
  shots: readonly DirectorShotUpsert[]
}>

type Json = Record<string, unknown>

const TEMPLATE_ANCHOR_HINTS: Readonly<Record<string, string>> = Object.freeze({
  street: 's1-street-ground, s1-street-road-left, s1-street-road-right, s1-street-building-left, s1-street-building-right',
  room: 's1-room-floor, s1-room-back, s1-room-left',
  courtyard: 's1-courtyard-ground, s1-courtyard-wall-north, s1-courtyard-wall-east, s1-courtyard-gate, s1-courtyard-tree',
  product_stage: 's1-product-ground, s1-product-backdrop, s1-product-pedestal',
})

/** 修订号 = 规范化计划的内容哈希：同一份计划同一个号，撤销回去号也回去（ABA 无害——内容相同）。 */
export function directorPlanRevision(plan: DirectorPlan): string {
  return `dplan-${synchronousSha256(`nomi-director-plan:v1\0${stableProjectAgentJson(plan)}`).slice(0, 16)}`
}

/** 把一份（已校验的）计划规范化成 JSON 纯值：默认值补齐、键序无关。 */
export function canonicalDirectorPlan(plan: DirectorPlan): DirectorPlan {
  return JSON.parse(JSON.stringify(plan)) as DirectorPlan
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function definedEntries(record: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined))
}

function windowStart(item: Json): number {
  return Array.isArray(item.window) && typeof item.window[0] === 'number' ? item.window[0] : Number.POSITIVE_INFINITY
}

/** 新增或调整窗口的镜头落在时间序里（稳定排序，同起点保持原相对次序）：编译器按数组顺序接「连续镜头」。 */
function orderShotsByStart(list: Json[]): void {
  const sorted = list.map((item, index) => ({ item, index })).sort((a, b) => windowStart(a.item) - windowStart(b.item) || a.index - b.index)
  sorted.forEach((entry, index) => { list[index] = entry.item })
}

function finalizeDraft(base: DirectorPlan, draft: Json & { scene: Json & { setPieces: Json[] }; actors: Json[]; shots: Json[]; blocking: Json[] }, touched: ReadonlySet<string>): DirectorPlanPatchResult {
  const actorIds = draft.actors.map((actor) => String(actor.id ?? '')).filter(Boolean)
  const setPieceIds = draft.scene.setPieces.map((piece) => String(piece.id ?? '')).filter(Boolean)
  const parsed = parseDirectorPlan(draft)
  if (!parsed.success) {
    const validRefs = [...actorIds, ...setPieceIds]
    const template = typeof draft.scene.template === 'string' ? draft.scene.template : undefined
    const anchorHint = template && TEMPLATE_ANCHOR_HINTS[template] ? `; template "${template}" anchors: ${TEMPLATE_ANCHOR_HINTS[template]}` : ''
    return {
      ok: false,
      errors: parsed.error.issues.map((issue) => {
        const where = issue.path.join('.') || '(plan)'
        if (issue.message.startsWith('unknown placement ref ')) {
          return `${where}: ${issue.message} (valid refs: ${validRefs.join(', ') || 'none'}${anchorHint})`
        }
        if (issue.message.startsWith('unknown subject ')) {
          return `${where}: ${issue.message} (existing actors: ${actorIds.join(', ') || 'none'})`
        }
        return `${where}: ${issue.message}`
      }),
    }
  }
  const legacyOrphans = new Set(unknownBlockingActors(base.actors, base.blocking))
  const missingBlockingActors = unknownBlockingActors(parsed.data.actors, parsed.data.blocking)
    .filter((id) => !legacyOrphans.has(id) || touched.has(`blocking:${id}`))
  if (missingBlockingActors.length) {
    return {
      ok: false,
      errors: missingBlockingActors.map((actor) => `blocking references unknown actor "${actor}"; existing actors: ${actorIds.join(', ') || 'none'}`),
    }
  }
  const plan = canonicalDirectorPlan(parsed.data)
  const unchanged = stableProjectAgentJson(plan) === stableProjectAgentJson(canonicalDirectorPlan(base))
  return { ok: true, plan, unchanged, touched: unchanged ? [] : [...touched] }
}

function draftOf(base: DirectorPlan): Json & { scene: Json & { setPieces: Json[] }; actors: Json[]; shots: Json[]; blocking: Json[] } {
  const source = clone(base) as unknown as Json & { scene: Json & { setPieces?: Json[] }; actors: Json[]; shots: Json[]; blocking?: Json[] }
  return {
    ...source,
    scene: { ...source.scene, setPieces: source.scene.setPieces ?? [] } as Json & { setPieces: Json[] },
    blocking: source.blocking ?? [],
  }
}

function upsertPrecheckErrors(base: DirectorPlan, upsert: DirectorCastUpsert | DirectorCameraUpsert): string[] {
  const baseDuplicates = duplicateDirectorIdentities(
    { actors: base.actors, setPieces: base.scene.setPieces, shots: base.shots },
    true,
  )
  const patchDuplicates = duplicateDirectorIdentities(upsert)
  return [...baseDuplicates, ...patchDuplicates].map(({ path, message }) => `${path.join('.')}: ${message}`)
}

/** `stage_cast`：按实体名扁平增/改/删角色、场景件、走位与布景。 */
export function applyDirectorCastUpsert(base: DirectorPlan, upsert: DirectorCastUpsert): DirectorPlanPatchResult {
  const precheck = upsertPrecheckErrors(base, upsert)
  if (precheck.length) return { ok: false, errors: precheck }
  const draft = draftOf(base)
  const errors: string[] = []
  const touched = new Set<string>()
  const hasScene = Boolean(upsert.scene && Object.values(upsert.scene).some((value) => value !== undefined))
  if (!upsert.actors?.length && !upsert.setPieces?.length && !upsert.blocking?.length && !hasScene) {
    return { ok: false, errors: ['provide at least one of actors, setPieces, blocking or scene'] }
  }

  if (hasScene && upsert.scene) {
    const { environment, template, tags } = upsert.scene
    if (environment !== undefined) draft.scene.environment = environment
    if (template !== undefined) draft.scene.template = template
    if (tags !== undefined) draft.scene.tags = clone([...tags])
    touched.add('scene')
  }

  for (const item of upsert.setPieces ?? []) {
    const index = draft.scene.setPieces.findIndex((piece) => piece.id === item.id)
    if (item.remove === true) {
      if (index < 0) {
        const names = draft.scene.setPieces.map((piece) => String(piece.id)).join(', ') || 'none'
        errors.push(`setPieces.${item.id}: set piece "${item.id}" not found (existing setPieces: ${names})`)
      } else {
        draft.scene.setPieces.splice(index, 1)
        touched.add(`setPiece:${item.id}`)
      }
      continue
    }
    if (index >= 0) {
      const merged = {
        ...draft.scene.setPieces[index],
        ...(item.kind !== undefined ? { kind: item.kind } : {}),
        ...(item.relation !== undefined ? { relation: clone(item.relation) } : {}),
      }
      draft.scene.setPieces[index] = merged
    } else {
      if (!item.kind) {
        errors.push(`setPieces.${item.id}: new set piece "${item.id}" requires kind`)
        continue
      }
      draft.scene.setPieces.push({
        id: item.id,
        kind: item.kind,
        ...(item.relation !== undefined ? { relation: clone(item.relation) } : {}),
      })
    }
    touched.add(`setPiece:${item.id}`)
  }

  for (const item of upsert.actors ?? []) {
    const index = draft.actors.findIndex((actor) => actor.id === item.id)
    if (item.remove === true) {
      if (index < 0) {
        const names = draft.actors.map((actor) => String(actor.id)).join(', ') || 'none'
        errors.push(`actors.${item.id}: actor "${item.id}" not found (existing actors: ${names})`)
        continue
      }
      const referencingShots = draft.shots
        .filter((shot) => {
          if (String(shot.subject ?? '').split('.')[0] === item.id) return true
          const angle = shot.angle
          const cameraActor = typeof angle === 'string'
            ? angle.trim().match(/^(?:over_shoulder|pov):(.+)$/)?.[1]
            : (angle && typeof angle === 'object'
              ? (('over_shoulder' in angle && typeof angle.over_shoulder === 'string' ? angle.over_shoulder : undefined)
                ?? ('pov' in angle && typeof angle.pov === 'string' ? angle.pov : undefined))
              : undefined)
          return cameraActor === item.id
        })
        .map((shot) => String(shot.id))
      if (referencingShots.length) {
        errors.push(`actors.${item.id}: cannot remove actor "${item.id}" while shot(s) ${referencingShots.join(', ')} use it as subject or camera angle; update those shots first with stage_camera`)
        continue
      }
      if (draft.actors.length <= 1) {
        errors.push(`actors.${item.id}: cannot remove the last actor in the scene`)
        continue
      }
      draft.actors.splice(index, 1)
      draft.blocking = draft.blocking.filter((row) => row.actor !== item.id)
      for (const shot of draft.shots) {
        if (Array.isArray(shot.subjects)) {
          const remaining = shot.subjects.filter((entry) => String(entry).split('.')[0] !== item.id)
          if (remaining.length) shot.subjects = remaining
          else delete shot.subjects
        }
      }
      touched.add(`actor:${item.id}`)
      continue
    }
    if (index >= 0) {
      draft.actors[index] = {
        ...draft.actors[index],
        ...(item.kind !== undefined ? { kind: item.kind } : {}),
        ...(item.desc !== undefined ? { desc: item.desc } : {}),
        ...(item.placement !== undefined ? { placement: clone(item.placement) } : {}),
        ...(item.anchors !== undefined ? { anchors: clone(item.anchors) } : {}),
      }
    } else {
      const missing = [
        !item.kind ? 'kind' : null,
        !item.desc ? 'desc' : null,
        !item.placement ? 'placement' : null,
      ].filter(Boolean)
      if (missing.length) {
        errors.push(`actors.${item.id}: new actor "${item.id}" requires ${missing.join(', ')}`)
        continue
      }
      draft.actors.push({
        id: item.id,
        kind: item.kind,
        desc: item.desc,
        placement: clone(item.placement),
        ...(item.anchors !== undefined ? { anchors: clone(item.anchors) } : {}),
      })
    }
    touched.add(`actor:${item.id}`)
  }

  for (const item of upsert.blocking ?? []) {
    const others = draft.blocking.filter((row) => row.actor !== item.actor)
    if (item.remove === true) {
      draft.blocking = others
      touched.add(`blocking:${item.actor}`)
      continue
    }
    if (!Array.isArray(item.actions)) {
      errors.push(`blocking.${item.actor}: provide actions[] (or remove: true) for actor "${item.actor}"`)
      continue
    }
    const actions = item.actions.map((action) => ({ ...clone(action), actor: item.actor }))
    draft.blocking = [...others, ...actions]
    touched.add(`blocking:${item.actor}`)
  }

  if (errors.length) return { ok: false, errors }
  return finalizeDraft(base, draft, touched)
}

/** `stage_camera`：按镜头名扁平增/改/删镜头，含 `move` 局部合并与 `subjects` 无缝增改，自动按 `window[0]` 排序。 */
export function applyDirectorCameraUpsert(base: DirectorPlan, upsert: DirectorCameraUpsert): DirectorPlanPatchResult {
  const precheck = upsertPrecheckErrors(base, upsert)
  if (precheck.length) return { ok: false, errors: precheck }
  const draft = draftOf(base)
  const errors: string[] = []
  const touched = new Set<string>()
  if (!upsert.shots.length) {
    return { ok: false, errors: ['shots: provide at least one shot update'] }
  }

  for (const item of upsert.shots) {
    const index = draft.shots.findIndex((shot) => shot.id === item.id)
    if (item.remove === true) {
      if (index < 0) {
        const names = draft.shots.map((shot) => String(shot.id)).join(', ') || 'none'
        errors.push(`shots.${item.id}: shot "${item.id}" not found (existing shots: ${names})`)
        continue
      }
      if (draft.shots.length <= 1) {
        errors.push(`shots.${item.id}: cannot remove shot "${item.id}" because a 3D-BOX plan must keep at least one shot`)
        continue
      }
      draft.shots.splice(index, 1)
      touched.add(`shot:${item.id}`)
      continue
    }
    if (index >= 0) {
      const existing = draft.shots[index]
      const existingMove = (existing.move && typeof existing.move === 'object' ? existing.move : {}) as Record<string, unknown>
      const mergedMove = item.move
        ? normalizeDirectorMove({ ...existingMove, ...definedEntries(clone(item.move) as Record<string, unknown>) })
        : existing.move
      draft.shots[index] = {
        ...existing,
        ...(item.window !== undefined ? { window: clone([...item.window]) } : {}),
        ...(item.transitionIn !== undefined ? { transitionIn: item.transitionIn } : {}),
        ...(item.subject !== undefined ? { subject: item.subject } : {}),
        ...(item.subjects !== undefined ? { subjects: clone([...item.subjects]) } : {}),
        ...(item.size !== undefined ? { size: item.size } : {}),
        ...(item.angle !== undefined ? { angle: clone(item.angle) } : {}),
        ...(item.height !== undefined ? { height: item.height } : {}),
        ...(mergedMove !== undefined ? { move: mergedMove } : {}),
      }
    } else {
      const missing = [
        item.window === undefined ? 'window' : null,
        item.subject === undefined ? 'subject' : null,
        item.size === undefined ? 'size' : null,
        item.angle === undefined ? 'angle' : null,
        item.height === undefined ? 'height' : null,
      ].filter(Boolean)
      if (missing.length) {
        errors.push(`shots.${item.id}: new shot "${item.id}" requires ${missing.join(', ')}`)
        continue
      }
      const nextMove = item.move
        ? normalizeDirectorMove(definedEntries(clone(item.move) as Record<string, unknown>)) as Record<string, unknown>
        : { kind: 'static' }
      if (!nextMove.kind) {
        errors.push(`shots.${item.id}.move.kind: new shot "${item.id}" with move must specify move.kind`)
        continue
      }
      draft.shots.push({
        id: item.id,
        window: clone([...item.window!]),
        transitionIn: item.transitionIn ?? 'cut',
        subject: item.subject,
        ...(item.subjects !== undefined ? { subjects: clone([...item.subjects]) } : {}),
        size: item.size,
        angle: clone(item.angle),
        height: item.height,
        move: nextMove,
      })
    }
    touched.add(`shot:${item.id}`)
  }

  if (errors.length) return { ok: false, errors }
  orderShotsByStart(draft.shots)
  return finalizeDraft(base, draft, touched)
}
