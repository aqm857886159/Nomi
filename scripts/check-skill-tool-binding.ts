#!/usr/bin/env tsx
/**
 * 技能↔工具绑定门岗：**我们自己仓库里**的技能，正文不许复述注册表已经拥有的「工具性质」。
 *
 * 两个理由：技能要拿得出去（焊死工具性质 = 只能在 Nomi 里用），以及防 2026-09-18 那次复发。
 * **只管 `skills/` 和 `agent-skills/`——用户从外面装进来的技能一律不扫、不拦**，那一半在运行时解决。
 *
 * 判据本体与它为什么这么判，见 `scripts/skill-tool-binding-lib.mjs`。
 * 这里只做两件事：从注册表派生真相视图、把两棵技能目录喂给判据。
 *
 * 2026-09-18 补第五类：**字段该填什么值**也是注册表事实。技能写「`durationSec` 一律填 `0`」，
 * 而动词 schema 是 `z.number().positive()`——模型照技能填、被 ajv 当场拒，当天 5 次失败全是这一条。
 * 这一条的判据刻意不问「有没有复述」，只问「复述的**值**过不过得了那个字段的 schema」：
 * 过得了就一声不吭，所以举例子、写示例参数都不会被误伤，零误报是结构保证的。
 *
 * 2026-12-27 补第七类：反引号里直接写的 `名字: 值`。四份技能还在教 `carrier`、`kind: "style"` 的卡，
 * 那种卡 9 月就不起作用了；`director-*` 没声明工具，前几类整份跳过，所以这一类每一份都查。
 *
 * 与 `check:mcp-tool-references` 的分工（两个门岗，一条边的两半）：
 *   · 那个管 MCP 调用示例、内置技能的声明和退役名。
 *   · 这个管正文动词、时间轴操作和**性质**——名字对了、工具也在，但正文说它是只读的而它其实会写，一样出事。
 *     2026-09-18 那次 4/5 轮不干活就是后者，名字全程正确。
 */
import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { fileURLToPath } from 'node:url'
import { CAPABILITY_ALIAS_ENTRIES } from '../electron/shared/agentCapabilities/registry'
import { SHOT_WRITES } from '../electron/shared/agentCapabilities/isShotWrite'
import { VERB_DECLARATIONS } from '../electron/shared/agentCapabilities/verbDeclarations'
import { listFilesRecursive } from './skills-format-lib.mjs'
import { findInvalidSkillReferences } from './skill-tool-references'
import { faceByTool, facesOf, retiredFor } from './skill-tool-binding-faces'
import { findEffectRestatements, findFalseFieldValues, findFalsePairs, findUnknownFieldNames, declaredToolsOf, objectShapeOf, stringLiteralLines } from './skill-tool-binding-lib.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// 唯一真相源：注册表。别名与 effect 都现查，本文件不写死任何工具名或 effect 值。
// `pi` 面是模型在技能里会提到的那一面（`capabilityContract.ts:16-22`）。
const effectByAlias = new Map<string, string>(
  CAPABILITY_ALIAS_ENTRIES.filter((entry) => entry.surface === 'pi').map((entry) => [entry.alias, entry.contract.effect]),
)

// 每个动词模型可见 schema 的字段 → 那个字段自己的校验器。同样现取，不在本文件写死任何字段名或取值。
const fieldSchemasByTool = new Map<string, Map<string, { safeParse(value: unknown): { success: boolean } }>>()
for (const verb of VERB_DECLARATIONS) {
  const fields = new Map<string, { safeParse(value: unknown): { success: boolean } }>()
  const collect = (node: unknown, depth: number): void => {
    // `.shape` 要剥壳才拿得到：superRefine/optional/default 包一层就没有 `.shape` 了。
    const own = objectShapeOf(node) as Record<string, unknown> | undefined
    if (!own || depth > 2) return
    for (const [name, child] of Object.entries(own)) {
      if (!fields.has(name)) fields.set(name, child as { safeParse(value: unknown): { success: boolean } })
      // 数组元素的形状（`shots[]` 里那一层）——技能规定的字段几乎都住在这一层。
      const element = (child as { element?: unknown; _def?: { type?: unknown; innerType?: unknown } })
      collect(element.element ?? element._def?.innerType ?? element._def?.type, depth + 1)
      collect(child, depth + 1)
    }
  }
  collect(verb.schema, 0)
  fieldSchemasByTool.set(verb.name, fields)
}

// 判据不许空转：一个收参数的动词若派生出 0 个字段，说明取字段那段读不动它的 schema，
// 判据对它什么都没查却仍会报绿。名单存**身份**不存数字，只减不增（R17 棘轮）。
const VERBS_TAKING_NO_PARAMETERS = new Set(['look_at_canvas'])
const vacuous = [...fieldSchemasByTool]
  .filter(([name, fields]) => fields.size === 0 && !VERBS_TAKING_NO_PARAMETERS.has(name))
  .map(([name]) => name)
if (vacuous.length > 0) {
  console.error(`❌ 判据空转：${vacuous.join(', ')} 派生出 0 个字段。`)
  console.error('   这些动词的 schema 读不出 `.shape`（多半又被包了一层），判据查不到它们却会报绿。')
  console.error('   修 scripts/skill-tool-binding-lib.mjs 的 objectShapeOf，别把动词加进 VERBS_TAKING_NO_PARAMETERS。')
  process.exit(1)
}

// 第六类：字段名。每个动词的模型面字段树 + 宿主面字段树，全部从 Zod 取（`skill-tool-binding-faces.ts`）；退役词 = 宿主面有、该文字所属动词的模型面全无。
if (SHOT_WRITES.some(name => !faceByTool.has(name) || retiredFor(facesOf([name])).size === 0)) {
  console.error('❌ 退役词表是空的：宿主面或模型面读不出字段树，字段名对账会什么都不查就报绿。')
  process.exit(1)
}

// 手写给模型看的话（不是技能，是代码里的字符串）：一份文件对应它在跟模型说的那几个动词。
// 名单只登记「哪份文件在对哪几个动词说话」，字段名一个不抄——对账用的键全从上面的 Zod 取。
// 新增一处手写的模型面文字就加一行（动词声明文件自己的描述不在此列：它和 schema 同处一个文件）。
const MODEL_FACING_TEXT_SOURCES: readonly { file: string; tools: readonly string[] }[] = [
  { file: 'electron/agentLane/laneModelContext.ts', tools: [...SHOT_WRITES, 'list_models'] },
  { file: 'electron/agentLane/laneContextBudget.mts', tools: [...SHOT_WRITES, 'list_models'] },
  { file: 'electron/shared/generationProblem.ts', tools: [...SHOT_WRITES, 'list_models', 'generate'] },
  { file: 'electron/shared/agentLane/laneFailureFromDecision.ts', tools: [...SHOT_WRITES, 'list_models', 'generate'] },
]

const skillFiles = ['skills', 'agent-skills'].flatMap(root => {
  const dir = path.join(repoRoot, root)
  const entries: string[] = listFilesRecursive(dir)
  const files = entries.filter(file => path.basename(file) === 'SKILL.md')
  if (!files.length) throw new Error(`${root} 下未找到 SKILL.md`)
  return files.map(file => path.join(dir, file))
})

const offenders: string[] = []
let scanned = 0
for (const file of skillFiles) {
  const relative = path.relative(repoRoot, file).split(path.sep).join('/')
  const source = fs.readFileSync(file, 'utf8')
  const declared = declaredToolsOf(source)
  if (declared.length > 0) scanned += 1
  for (const finding of findInvalidSkillReferences(source, declared)) {
    offenders.push(`${relative}:${finding.line} [${finding.kind}] ${finding.name} —— ${finding.text}`)
  }
  for (const finding of findEffectRestatements(source, declared, effectByAlias)) {
    const subject = finding.tools.length > 0 ? finding.tools.join(', ') : '（泛指工具）'
    offenders.push(`${relative}:${finding.line} [${finding.kind}] ${subject} —— ${finding.text}`)
  }
  const declaredFaces = facesOf(declared)
  for (const finding of declared.length > 0 ? findUnknownFieldNames(source, declaredFaces, retiredFor(declaredFaces)) : []) {
    offenders.push(`${relative}:${finding.line} [field_name:${finding.why}] ${finding.name} 不在 ${declared.join('/')} 的模型面里 —— ${finding.text}`)
  }
  for (const finding of findFalseFieldValues(source, declared, fieldSchemasByTool)) {
    offenders.push(`${relative}:${finding.line} [field_value] ${finding.tool}.${finding.field} 收不下 `
      + `${JSON.stringify(finding.value)} —— ${finding.text}`)
  }
  // 第七类：没声明工具的技能（`director-*`）也查，按全部动词算。
  const usable = declared.length > 0 ? declaredFaces : faceByTool
  for (const finding of findFalsePairs(source, usable, retiredFor(usable))) {
    offenders.push(`${relative}:${finding.line} [pair:${finding.why}] ${finding.field}: ${JSON.stringify(finding.value)} `
      + `${finding.why === 'value' ? '工具收不下' : '工具里没有这个字段'} —— ${finding.text}`)
  }
}

let handWritten = 0
for (const source of MODEL_FACING_TEXT_SOURCES) {
  const faces = facesOf(source.tools)
  const retired = retiredFor(faces)
  handWritten += 1
  for (const piece of stringLiteralLines(ts, source.file, fs.readFileSync(path.join(repoRoot, source.file), 'utf8'))) {
    for (const finding of findUnknownFieldNames(piece.text, faces, retired)) {
      offenders.push(`${source.file}:${piece.line} [field_name:${finding.why}] ${finding.name} 不在 ${source.tools.join('/')} 的模型面里 —— ${finding.text}`)
    }
  }
}

if (offenders.length > 0) {
  console.error(`✖ ${offenders.length} 处技能正文与注册表对不上（动词或时间轴操作不存在 / 复述了工具性质 / 给字段规定了收不下的值 / 教了模型面没有的字段名）：`)
  for (const offender of offenders) console.error(`  ${offender}`)
  console.error('')
  console.error('  [verb] 核对动词注册表和 MCP 工具名。[operation] 核对 nomi_timeline_edit 编辑计划的 kind，操作表在 electron/shared/timeline/timelineOperations.ts。')
  console.error('  读/写、要不要先问用户、花不花钱、可不可逆——这四件事住在 CapabilityContract 上，')
  console.error('  并且已经由 verbConsequence(effect, nextAction) 派生成模型读到的后果句')
  console.error('  （electron/shared/agentCapabilities/verbDeclaration.ts:140，全仓只此一份）。')
  console.error('  正文里再写一遍，就是第二份不会随注册表更新的副本——2026-09-18 那次 Agent 4/5 轮')
  console.error('  不调工具，就是一句为上一代工具写的性质描述压过了真相。')
  console.error('')
  console.error('  怎么改：把那句性质描述删掉。技能该写的是「做什么」，不是「这个工具是什么」。')
  console.error('  工作流意图（先审再生成、分阶段停下）留着——那是技能自己的内容，注册表里没有。')
  console.error('')
  console.error('  [field_name]：技能里写的字段名在工具的模型面 schema 里不存在（path = 点路径走不通；retired = 宿主面的名字、模型面已不收）。')
  console.error('  [pair]：反引号里写的「名字: 值」，工具里没有这个名字，或者这个名字收不下这个值。')
  console.error('  怎么改：整句换成模型面的名字（键从 electron/shared/agentCapabilities/verbs/writeVerbs.ts 的 schema 看），不要留新旧两种说法，也不要给 schema 加别名。')
  process.exit(1)
}

console.log(`✅ 技能↔工具绑定：${skillFiles.length} 个技能（其中 ${scanned} 个声明了工具）动词和时间轴操作对账通过，正文均未复述 ${effectByAlias.size} 个已注册工具的性质，字段名与 ${handWritten} 份手写模型面文字都对得上模型面 schema`)
