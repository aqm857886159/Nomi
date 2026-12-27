// 字段名对账用的真相视图：每个动词的模型面字段树 + 宿主面字段树，全部现从 Zod 取。
// 门岗（check-skill-tool-binding.ts）与它的真 schema 测试共用这一份，谁也不另抄名单。
import { VERB_DECLARATIONS } from '../electron/shared/agentCapabilities/verbDeclarations'
import { generationPlanInputSchema, storyboardAuthorFieldsSchema } from '../electron/shared/agentCapabilities/generationPlanSchemas'
import { planAnchorSchema } from '../electron/shared/storyboard/storyboardPlanSchema'
import { faceTreeOf, retiredNamesOf } from './skill-tool-binding-lib.mjs'

export type FaceTree = ReturnType<typeof faceTreeOf>

export const faceByTool: ReadonlyMap<string, FaceTree> = new Map(VERB_DECLARATIONS.map((verb) => [verb.name, faceTreeOf(verb.schema)]))
export const hostTrees: readonly FaceTree[] = [faceTreeOf(generationPlanInputSchema), faceTreeOf(storyboardAuthorFieldsSchema), faceTreeOf(planAnchorSchema)]

/** 一份文字所属的那几个动词 → 它们的模型面（未注册的名字忽略）。 */
export function facesOf(tools: readonly string[]): Map<string, FaceTree> {
  return new Map(tools.flatMap((tool) => (faceByTool.has(tool) ? [[tool, faceByTool.get(tool)!] as const] : [])))
}

/** 退役词：宿主面有、这几个动词的模型面都没有的键名。 */
export function retiredFor(faces: ReadonlyMap<string, FaceTree>): Set<string> {
  return retiredNamesOf(hostTrees, [...faces.values()])
}
