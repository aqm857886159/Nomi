import type { DirectorPlan } from '../../../../../../electron/shared/director/directorPlanSchema'
import { compileDirectorPlan } from '../model/compiler/directorPlanCompiler'
import { fingerprintDirectorProject, readDirectorCompiledBase, type DirectorCompiledBase } from '../model/planOverrides'

/** 上一次编译的指纹；3b 建的旧节点没有 → 用当前编译器重编旧计划求出来（一次性迁移，读写共用同一份判据）。 */
export function compiledBaseOf(planMeta: unknown, plan: DirectorPlan): DirectorCompiledBase {
  const stored = readDirectorCompiledBase((planMeta as { compiledBase?: unknown } | null)?.compiledBase)
  if (stored) return stored
  const recompiled = compileDirectorPlan(plan)
  return recompiled.ok ? fingerprintDirectorProject(recompiled.project) : { v: 1, entities: {} }
}

/**
 * 修订写路径的 3-way 基线：`base` 是节点上次编译落盘的指纹（用于识别创作者手调）；
 * `compiledBefore` 是当前编译器对补丁前计划算出的指纹（用于分离补丁改动与编译器升级漂移）。
 */
export function compiledBasesForUpdate(planMeta: unknown, plan: DirectorPlan): {
  base: DirectorCompiledBase
  compiledBefore?: DirectorCompiledBase
} {
  const stored = readDirectorCompiledBase((planMeta as { compiledBase?: unknown } | null)?.compiledBase)
  const recompiled = compileDirectorPlan(plan)
  const compiledBefore = recompiled.ok ? fingerprintDirectorProject(recompiled.project) : undefined
  return { base: stored ?? compiledBefore ?? { v: 1, entities: {} }, compiledBefore }
}
