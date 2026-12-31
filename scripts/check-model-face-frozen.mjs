#!/usr/bin/env node
/**
 * 门岗 · **模型看到的工具面，改了就得有人说一声。**
 *
 * ── 它在治哪一类真实故障 ──
 *
 * 2026-09-18 把 12 个动词的模型面从「手写一份」换成「宿主契约 schema 的投影 / 有损投影」。好处是两份
 * schema 不可能再漂开；代价是**宿主那一侧的任何改动都会自动流到模型脸上**——上游给某个契约加一个
 * 必填字段，模型面就多一个模型可能根本填不出来的必填字段，而没有任何一层会说话。原型那次变异
 * （给 `cancel_job` 的宿主分支加一个必填 `requestedBy`）**全绿**，记在
 * `docs/plan/2026-09-18-tool-projection-cancel-job-prototype.md` 的那张表里；这道门就是补那一条。
 *
 * 它同时是那一刀的**验收尺**：换真相源不许改模型看到的任何一个字。
 *
 * ── 与 `check:tool-face` 不重叠 ──
 *
 * 那道门量的是语义与一致性（描述只有一个 owner、同效果组互相点名、字段都有描述…），它**允许**字段
 * 与文案在满足那些规则的前提下变化。这道门量的是「变了没有」：快照进仓库，改了要显式
 * `--update-baseline` 并在 PR 里说清为什么。两件事不是同一件。
 *
 * 基线在 `scripts/model-face-baseline/`：一个工具一份文件，`_meta.json` 的 `order` 是手写的名单。
 * 加工具、删工具、换先后，都先改名单再重算；有几个工具从名单数，不另写一个总数。
 *
 * 用法：
 *   pnpm exec tsx scripts/check-model-face-frozen.mjs                     校验
 *   pnpm exec tsx scripts/check-model-face-frozen.mjs --update-baseline   改基线（要在 PR 里逐条说明模型看到的什么变了）
 */
import path from 'node:path'

import { trackedFiles } from './lib/gitPaths.mjs'
import { importLocal, repoRoot } from './lib/repoPaths.mjs'
import { captureMcpFace, writeMcpFace, assemblyProblems, captureModelFace, entryProblems, MODEL_FACE_DIR, readModelFaceBaseline, rosterProblems, writeModelFaceEntries } from './model-face-snapshot.mjs'

const VERBS_DIR = 'electron/shared/agentCapabilities/verbs'
const UPDATE = 'pnpm exec tsx scripts/check-model-face-frozen.mjs --update-baseline'

function fail(title, lines, next) {
  console.error(`✖ ${title}`)
  for (const line of lines) console.error(`  · ${line}`)
  for (const line of next) console.error(`  → ${line}`)
  process.exit(1)
}

/**
 * 声明了哪些工具：把 `verbs/` 里每个文件导出的 `…Verbs()` 都叫一遍 → Map(工具名 → 声明它的文件)。
 * 不经过装配入口（`verbDeclarations.ts`），所以装配漏了谁，和这份一对就看得出来。
 */
async function declaredVerbs() {
  const declared = new Map()
  const files = trackedFiles({ cwd: repoRoot, roots: [VERBS_DIR] })
  for (const file of files.sort()) {
    if (path.posix.dirname(file) !== VERBS_DIR || !file.endsWith('.ts') || file.endsWith('.test.ts')) continue
    const module = await importLocal(file)
    for (const [key, family] of Object.entries(module)) {
      if (!key.endsWith('Verbs') || typeof family !== 'function') continue
      for (const verb of family()) if (!declared.has(verb.name)) declared.set(verb.name, file)
    }
  }
  return declared
}

let baseline
try {
  baseline = readModelFaceBaseline(repoRoot)
} catch (error) {
  fail('读不了模型面基线', [error.message], [])
}
const tools = await captureModelFace()

const assembly = assemblyProblems(await declaredVerbs(), tools)
if (assembly.length > 0) {
  fail(`声明的工具和装配出来的对不上（${assembly.length} 处）：`, assembly, [
    '改名单、重算都过不了这一条：漏装的补进装配；真不要的工具，连声明一起删。',
  ])
}

const roster = rosterProblems(baseline.order, tools)
if (roster.length > 0) {
  fail(`工具名单和装配出来的对不上（名单 ${baseline.order.length} 个，装配出 ${tools.length} 个）：`, roster, [
    '顺序是合同：它是提示词与 tools/list 的前缀，上游靠稳定前缀保住 KV-cache。',
    `确认是有意的：先手改 ${MODEL_FACE_DIR}/_meta.json 的 order，再跑 \`${UPDATE}\`，并在 PR 正文里说明。`,
  ])
}

const mcp = await captureMcpFace()
if (process.argv.includes('--update-baseline')) {
  writeMcpFace(repoRoot, baseline.order, mcp)
  writeModelFaceEntries(repoRoot, tools)
  console.log(`✅ 已重算模型面基线（${tools.length} 个动词）。PR 正文里逐条写清模型看到的什么变了、为什么。`)
  process.exit(0)
}

const changed = entryProblems(baseline.entries, tools)
if (JSON.stringify(baseline.mcp) !== JSON.stringify(mcp)) changed.push('MCP tools/list 名称、顺序、描述或 inputSchema 变化')
if (changed.length > 0) {
  fail(`模型看到的工具面变了（${changed.length} 处）：`, changed, [
    '这不是自动就该放行的事：模型面上多一个必填字段，就是多一个模型可能根本填不出来的值。',
    `确认是有意的：跑 \`${UPDATE}\`，并在 PR 正文里逐条说明。`,
  ])
}
console.log(`✅ ${tools.length} 个动词的模型面与基线逐字节相同。`)
