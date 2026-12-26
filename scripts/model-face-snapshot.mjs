/**
 * 模型面的**逐字节快照**：每个动词广播出去的那份 JSON Schema，加上说明书里模型读得到的每一句话。
 *
 * 为什么它要单独存在（不是 `check:tool-face` 的一部分）：那道门量的是语义与一致性（描述只有一个
 * owner、同组动词互相点名…），它**允许**字段与描述在满足那些规则的前提下变化。投影化这一刀换的是
 * 模型面的**真相源**（手写 → 从宿主契约 schema 派生），而换真相源的验收尺只有一条：**模型看到的东西
 * 逐字节没变**。这个模块管那把尺子怎么采、怎么存、怎么比；`check-model-face-frozen.mjs` 只负责跑它和说话。
 *
 * 存法（2026-12-26，复盘 docs/engineering/direction-checks/2026-12-26-split-ledgers.md）：一个工具一份文件，
 * 顺序单独一份（`_meta.json` 的 `order`）。原来是一份大 JSON，两条分支各改一个工具也会撞。
 */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { formatEntryJson, readEntryDirectory, refuseRetiredFile } from './lib/entryDirectory.mjs'

export const MODEL_FACE_DIR = 'scripts/model-face-baseline'
const RETIRED_FILE = 'scripts/model-face-baseline.json'
const VERBS_DIR = 'electron/shared/agentCapabilities/verbs'

/** 键序稳定：对象按键名排序递归重建，数组保持原序（目录顺序是合同，见 `verbDeclarations.ts` 文件头）。 */
export function stableSort(value) {
  if (Array.isArray(value)) return value.map(stableSort)
  if (value && typeof value === 'object') {
    const out = {}
    for (const key of Object.keys(value).sort()) {
      const child = stableSort(value[key])
      if (child !== undefined) out[key] = child
    }
    return out
  }
  return value
}

/**
 * 一个动词的模型面 = 发布出去的 JSON Schema + 说明书里模型真正读得到的那几项。
 * 函数字段（`prepareArguments` / `semanticInputOf`）不进快照：它们不是模型看得到的东西。
 */
function modelFaceOf(verb, { toPublishedJsonSchema, toModelFacingToolSpec }) {
  const spec = toModelFacingToolSpec(verb)
  return stableSort({
    name: spec.name,
    description: spec.description,
    promptSnippet: spec.promptSnippet,
    promptGuidelines: spec.promptGuidelines ?? null,
    examples: spec.examples ?? null,
    effect: spec.effect,
    nextAction: spec.nextAction,
    effectGroups: spec.effectGroups ?? null,
    internalGroup: spec.internalGroup ?? null,
    profiles: spec.profiles ?? null,
    profileReason: spec.profileReason ?? null,
    contractId: spec.contractId,
    alsoCovers: spec.alsoCovers ?? null,
    aliasBoundInput: spec.aliasBoundInput ?? null,
    mcpTransportFields: spec.mcpTransportFields ?? null,
    execution: spec.execution,
    publishedJsonSchema: toPublishedJsonSchema(verb.schema),
  })
}

/** 全部动词的模型面，按目录顺序（顺序本身是合同：它是提示词与 `tools/list` 的前缀）。 */
export async function captureModelFace() {
  const { VERB_DECLARATIONS } = await import('../electron/shared/agentCapabilities/verbDeclarations.ts')
  const { toPublishedJsonSchema } = await import('../electron/shared/agentCapabilities/modelVisibleJsonSchema.ts')
  const { toModelFacingToolSpec } = await import('../electron/shared/agentCapabilities/modelFacingTools.ts')
  return VERB_DECLARATIONS.map((verb) => modelFaceOf(verb, { toPublishedJsonSchema, toModelFacingToolSpec }))
}

/**
 * 声明了哪些工具：把 `verbs/` 里每个文件导出的 `…Verbs()` 都叫一遍 → Map(工具名 → 声明它的文件)。
 * 不经过装配入口（`verbDeclarations.ts`），所以装配漏了谁，和这份一对就看得出来。
 */
export async function declaredVerbs(repoRoot) {
  const declared = new Map()
  for (const name of fs.readdirSync(path.join(repoRoot, VERBS_DIR)).sort()) {
    if (!name.endsWith('.ts') || name.endsWith('.test.ts')) continue
    const module = await import(pathToFileURL(path.join(repoRoot, VERBS_DIR, name)).href)
    for (const [key, family] of Object.entries(module)) {
      if (!key.endsWith('Verbs') || typeof family !== 'function') continue
      for (const verb of family()) if (!declared.has(verb.name)) declared.set(verb.name, `${VERBS_DIR}/${name}`)
    }
  }
  return declared
}

/**
 * 声明和装配逐名对账。名单是手写的，跟着错的装配一起改就看不出漏了谁（2026-12-26 #2396 复核：漏装两个取消工具、
 * 名单同步改，重算就放行了），所以这一条不看名单，重算之前也要过。反过来，装配出一个声明里数不到的，
 * 就是上面那个数法漏看了一处，同样点名。
 */
export function assemblyProblems(declared, tools) {
  const assembled = new Set(tools.map((tool) => tool.name))
  return [
    ...[...declared].filter(([name]) => !assembled.has(name)).map(([name, file]) => `- ${name}（${file} 里声明了，没装配上）`),
    ...[...assembled].filter((name) => !declared.has(name)).map((name) => `+ ${name}（装配出来了，${VERBS_DIR}/ 里没有哪个 …Verbs() 声明它）`),
  ]
}

/** 进仓的基线：`order` 是手写的工具名单，`entries` 是每个工具一份的模型面。 */
export function readModelFaceBaseline(repoRoot) {
  refuseRetiredFile(repoRoot, RETIRED_FILE)
  const directory = readEntryDirectory(path.join(repoRoot, MODEL_FACE_DIR))
  if (!directory) throw new Error(`没有模型面基线目录 ${MODEL_FACE_DIR}`)
  const { order } = directory.meta
  if (!Array.isArray(order) || order.length === 0 || new Set(order).size !== order.length || !order.every((name) => typeof name === 'string' && name)) {
    throw new Error(`${MODEL_FACE_DIR}/_meta.json 的 order 必须是不重复的工具名单`)
  }
  return { order, entries: directory.entries }
}

/**
 * 名单和装配结果差在哪。名单是**手写的**：有几个工具、谁先谁后都以它为准，所以模块没加载全、少装配一个，
 * 都会在这里点名（这一条原来靠一个手写的总数守）。`--update-baseline` 也不替人改它，改名单就是一次签名。
 */
export function rosterProblems(order, tools) {
  const names = tools.map((tool) => tool.name)
  const problems = []
  names.forEach((name, index) => {
    if (!order.includes(name)) problems.push(`+ ${name}（新工具，名单里还没有；排在 ${index === 0 ? '最前面' : `${names[index - 1]} 后面`}）`)
  })
  for (const name of order) if (!names.includes(name)) problems.push(`- ${name}（工具没了，或者没装配上）`)
  if (problems.length === 0 && order.some((name, index) => name !== names[index])) {
    // 每个工具都在，先后不同。目录顺序是合同不是审美：它进系统提示词与 `tools/list`，是 prompt/KV-cache 的
    // 前缀（`verbDeclarations.ts` 文件头）。逐工具比对看不见这一种，所以单独认它。
    problems.push(`目录**顺序**变了\n      名单：${order.join(' → ')}\n      现在：${names.join(' → ')}`)
  }
  return problems
}

/**
 * 每个工具的那份文件和现在的模型面差在哪；文件多了、少了、文件名和里面的名字不一样，都算。
 * 比的是解析出来的内容：只动缩进、换行不算变，因为模型看到的一个字都没动；内容和键的先后变了照样算。
 */
export function entryProblems(entries, tools) {
  const problems = []
  const byFile = new Map(entries.map(({ name, value }) => [name, value]))
  for (const tool of tools) {
    const file = `${tool.name}.json`
    if (!byFile.has(file)) problems.push(`+ ${tool.name}（还没有 ${file}）`)
    else if (formatEntryJson(byFile.get(file)) !== formatEntryJson(tool)) problems.push(`~ ${tool.name}`)
    byFile.delete(file)
  }
  for (const file of byFile.keys()) problems.push(`- ${file}（没有哪个工具对应这份文件）`)
  return problems
}

/** 重写每个工具的那份文件，删掉没人对应的；名单不碰。 */
export function writeModelFaceEntries(repoRoot, tools) {
  const dir = path.join(repoRoot, MODEL_FACE_DIR)
  const keep = new Set(tools.map((tool) => `${tool.name}.json`))
  for (const { name } of readModelFaceBaseline(repoRoot).entries) if (!keep.has(name)) fs.unlinkSync(path.join(dir, name))
  for (const tool of tools) fs.writeFileSync(path.join(dir, `${tool.name}.json`), formatEntryJson(tool))
}
