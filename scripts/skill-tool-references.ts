import { z } from 'zod'
import { LANE_CODING_TOOL_NAMES } from '../electron/agentLane/laneCodingTools.mts'
import { LANE_TOOL_REQUEST_TOOL_NAME } from '../electron/agentLane/laneToolGroups.mts'
import { plannedEdgeSchema } from '../electron/shared/agentCapabilities/canvasWrite'
import { mcpToolNames } from '../electron/shared/agentCapabilities/registry'
import { timelineEditPlanModelSchema } from '../electron/shared/agentCapabilities/timelineRead'
import { TIMELINE_WRITE_ALIASES } from '../electron/shared/agentCapabilities/timelineWrite'
import { timelineOperationSchema } from '../electron/shared/timeline/timelineOperations'
import { GENERATION_DEFAULT_TASK_KINDS } from '../electron/shared/contracts/generationModelDefaultsContract'
import { faceByTool } from './skill-tool-binding-faces'
import { allKeyNames, declaredToolsOf, faceTreeOf } from './skill-tool-binding-lib.mjs'

// faceByTool 由 VERB_DECLARATIONS 装配。外部技能还会引用 MCP 别名，读子技能用 pi 的 read。
const tools = new Set([...faceByTool.keys(), ...mcpToolNames(), ...LANE_CODING_TOOL_NAMES, LANE_TOOL_REQUEST_TOOL_NAME])
const methods = new Set<string>(Object.values(TIMELINE_WRITE_ALIASES))
// kind 在每个联合分支上，包含经 refine 包装的 text 操作。读不到任何一支就让门岗失败。
const kinds = new Set<string>(timelineOperationSchema.options.flatMap<string>(branch =>
  (branch instanceof z.ZodEffects ? branch.innerType() : branch).shape.kind.options,
))

// 裸 snake_case 默认按工具查。出现在正文里的枚举值、模型参数、错误码和叙事标签不是调用。
const values = new Set<string>([
  ...GENERATION_DEFAULT_TASK_KINDS, ...plannedEdgeSchema.shape.mode.unwrap().options,
  'negative_prompt', 'no_generic_contract', 'ensemble_unseen', 'ghost_flashback', 'silence_breakdown',
  'start_video', 'draft_enhance', 'draft_cache', 'generate_audio',
])

// 应用内的小工具没有 kind，只核名字；一次写几种操作的只剩外部这一个。
const timelineFields = allKeyNames(faceTreeOf(timelineEditPlanModelSchema))
const timeline = /\bnomi_timeline_edit\b/
const warning = /不(?:要|能|支持|可|允许|存在)|无法|禁止|\b(?:cannot|can't|do not|does not|doesn't|not supported|unsupported|never)\b/i
const assignment = /\b(kind|op|operation)\b["'`]?\s*[:=：]\s*["'`]?([\w-]+)/g
const shorthand = /\bnomi_timeline_edit(?:\.|\(\s*["']?)([\w-]+)(?=["']?\s*(?:\)|`|\())/g

type Finding = { line: number, kind: 'verb' | 'operation', name: string, text: string }

export function findInvalidSkillReferences(source: string, declared: string[] = declaredToolsOf(source)): Finding[] {
  const lines = source.split('\n')
  const hits: Finding[] = []
  for (const name of declared) {
    if (tools.has(name)) continue
    const index = Math.max(0, lines.findIndex(line => line.includes(name)))
    hits.push({ line: index + 1, kind: 'verb', name, text: lines[index]!.trim() })
  }

  let timelineExample = false
  let fenced = false
  for (const [index, line] of lines.entries()) {
    const report = (kind: Finding['kind'], name: string) => {
      hits.push({ line: index + 1, kind, name, text: line.trim() })
    }
    // 上下文只延续到紧接着的参数示例，不能把下一段画布节点的 kind 当作剪辑操作。
    if (/^\s*```/.test(line)) {
      fenced = !fenced
      if (!fenced) timelineExample = false
      continue
    }
    if (line.trim()) timelineExample = timeline.test(line) || (fenced && timelineExample)
    for (const clause of line.split(/[，。；;！!]|\.\s|\bbut\b|但是?|然而/)) {
      const negative = warning.test(clause)
      // 显式 kind/op 包括内联调用和跨行 JSON。operation 是传输层方法，不能拿它充当 kind。
      if (timelineExample && !negative) {
        for (const match of clause.matchAll(shorthand)) {
          if (!kinds.has(match[1]!)) report('operation', match[1]!)
        }
        for (const match of clause.matchAll(assignment)) {
          const name = match[2]!
          if (!(match[1] === 'operation' ? methods : kinds).has(name)) report('operation', name)
        }
      }

      for (const span of clause.matchAll(/`([^`]+)`/g)) {
        const before = clause.slice(0, span.index)
        const after = clause.slice(span.index! + span[0].length)
        if (timelineExample && /\b(?:kind|op|operation)\b\s*[:=：]\s*$/.test(before)) continue
        const code = span[1]!.trim()
        const call = /(?:调用|动词|工具|\bcall|\binvoke|\btool|\bverb)\s*$/i.test(before)
          || /^\s*(?:工具|动词|\btool\b)/i.test(after) || code.includes('(')
        // 支持单个名字、工具列表和带参数的调用。不把 JSON 中的字段值当作动词。
        const names = /^[\w-]+(?:\s*[/、,]\s*[\w-]+)+$/.test(code)
          ? code.split(/\s*[/、,]\s*/)
          : /^([a-z][\w-]*)(?=$|\s|\()/.exec(code)?.slice(1) ?? []
        const namedOperation = /^\s*(?:操作|\bop(?:eration)?\b)/i.test(after) || /(?:操作|\bop(?:eration)?)\s*$/i.test(before)
        // “用”本身也可引出字段、ID 或命令行。只有单个小写词才需要它来消歧。
        const singleVerb = /^[a-z]+$/.test(code) && /(?:用|\buse)\s*$/i.test(before)
        for (const name of names) {
          if (timeline.test(before) && !call && (namedOperation || !tools.has(name))) {
            if (negative || kinds.has(name)) continue
            if (!namedOperation && (timelineFields.has(name) || methods.has(name))) continue
            report('operation', name)
          } else if (!tools.has(name) && (call || ((singleVerb || name.includes('_')) && !values.has(name)))) {
            report('verb', name)
          }
        }
      }
    }
  }
  return hits
}
