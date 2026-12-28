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
