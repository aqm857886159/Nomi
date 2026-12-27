// 推送前门岗的「输入范围」声明：每道按路径选的门岗，在这里写明自己读哪些根目录、哪些扩展名、哪些固定文件；
// 它的实现依赖（相对 import，传递闭包）不手写，由 implementationFiles() 从入口脚本现读。
// 选择器（pre-push-contracts.mjs 的 selectGates）只用这份声明，不再手写路径正则——
// 10-09 复审实证：选择器与扫描器各写一份路径规则，tokens 漏了 .css 与它的依赖脚本、vocabularies 漏了 .mts / .cts。
// 谁改了扫描器的范围，就改这里；scripts/pre-push-contracts.node-test.mjs 的契约测试拿扫描器实际会读的样例路径喂选择器，漏了就红。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { executableUnits } from './check-mcp-tool-references-lib.mjs'
import { TEST_FILE } from './lib/scanGuardDetect.mjs'
import { TYPECHECK_INPUT } from './lib/typecheckProjects.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const SOURCE_EXTS = ['ts', 'tsx', 'mts', 'cts']

/**
 * roots + exts：目录下该扩展名的任何文件都算输入；files：固定文件（含数据 / 基线）；entries：入口脚本，
 * 它和它的相对 import 闭包（实现依赖）也算输入；match（可选）：全仓任何位置命中该正则的路径也算输入——
 * 给「登记类核对」用：触发条件是「新增 / 改动被登记对象」，不能只是核对自己的输入。
 */
export const GATE_INPUTS = Object.freeze({
  // 静态依赖随检查脚本的 import 闭包走。这里只补动态装配、扫描目录和从磁盘读取的数据。
  'check:mcp-payload': { roots: [], exts: [], files: ['scripts/mcp-payload-baseline.json', 'scripts/mcp-payload-ledger.json'], entries: ['scripts/check-mcp-payload.ts'] },
  'check:tool-face': { roots: ['electron/agentLane', 'electron/shared/agentCapabilities', 'electron/shared/agentLane', 'electron/harness'], exts: ['ts', 'mts', 'cts'], files: ['scripts/tool-face-baseline.json'], entries: ['scripts/check-tool-face.ts'] },
  'check:agent-facing-tool-names': { roots: [], exts: [], files: ['docs/integrate-with-your-agent.md', 'scripts/agent-facing-tool-names-baseline.json'], entries: ['scripts/check-agent-facing-tool-names.mjs'], match: /^(?:agent-)?skills\/(?:.*\/)?SKILL\.md$/ },
  'check:agent-tool-face-usecases': { roots: ['evals/datasets', 'docs/plan/agent-tool-face-v2-evidence'], exts: ['json'], files: ['tests/system/agent-tool-face-usecases.json'], entries: ['scripts/check-agent-tool-face-usecases.ts'], match: /^skills\/(?:.*\/)?SKILL\.md$/ },
  'check:walkthrough-tool-args': { roots: ['tests/ux'], exts: ['mjs', 'mts', 'ts'], files: [], entries: ['scripts/check-walkthrough-tool-args.ts'] },
  'check:mcp-tool-refs': { roots: [], exts: [], files: ['scripts/retired-tool-names.json'], entries: ['scripts/check-mcp-tool-references.ts'], match: /^(?:(?:docs|tests(?!\/agent-runtime\/))\/.*\.(?:js|mjs|mts|ts|tsx)|skills\/[^/]+\/SKILL\.md)$/, markdown: executableUnits },
  'check:model-schema': { roots: [], exts: [], files: ['scripts/model-schema-baseline.json'], entries: ['scripts/check-model-schema.ts'] },
  'check:model-face-snapshot': { roots: ['electron/shared/agentCapabilities', 'electron/agentLane', 'electron/capabilityCore'], exts: SOURCE_EXTS, files: ['scripts/model-face-baseline.json'], entries: ['scripts/check-model-face-frozen.mjs'], match: /^scripts\/model-face-baseline\// },
  'check:verb-host-shapes': { roots: ['electron/shared/agentCapabilities', 'electron/agentLane', 'electron/capabilityCore'], exts: SOURCE_EXTS, files: ['scripts/provenance-unverifiable-baseline.json', 'electron/shared/generationShotEnvelope.ts', 'electron/shared/capabilityModeManifest.ts'], entries: ['scripts/check-verb-host-conformance.mjs', 'electron/agentLane/laneVerbTransport.ts'] },
  'test:board-approvals': { roots: [], exts: [], files: [], entries: ['scripts/gates-evidence-approvals.node-test.mjs'], match: /^docs\/design\/boards\// },
  // 整库类型检查：不按工程挑，判据只有 TYPECHECK_INPUT 一条（合并树核验用同一条）
  typecheck: { roots: [], exts: [], files: [], match: TYPECHECK_INPUT, entries: ['scripts/typecheck.mjs', 'scripts/check-test-types.mjs'] },
  // 主题与 Tailwind 令牌门岗：推送前仅在改动主题令牌/Tailwind 配置/基线时触发，全仓扫描由 Cloud CI Contracts 运行
  'check:tokens': { roots: ['src/theme'], exts: ['css', 'ts', 'tsx'], files: ['tailwind.config.ts', 'scripts/overlay-z-baseline.json'], entries: ['scripts/check-design-tokens.mjs'] },
  'check:vocabularies': { roots: ['src', 'electron'], exts: SOURCE_EXTS, files: ['scripts/vocabularies-baseline.json'], entries: ['scripts/check-vocabularies.mjs'] },
  'check:controls': { roots: [], exts: [], files: ['scripts/control-copy-baseline.json', 'scripts/design-bypass-baseline.json', 'src/design/iconTiers.ts'], entries: ['scripts/check-control-contract.mjs'] },
  'test:temp-helper': { roots: ['scripts', 'tests'], exts: ['mjs', 'js', 'cjs', 'ts', 'mts', 'cts', 'tsx', 'jsx'], files: ['scripts/test-temp-bypass-baseline.json'], entries: ['scripts/check-test-temp-static.node-test.mjs', 'scripts/_test-temp.node-test.mjs'] },
  // 可见文案与测试抄文案：推送前仅在改动 i18n 词典/桌面文案/基线时触发，全仓扫描由 Cloud CI Contracts 运行
  'check:i18n-visible-text': { roots: ['src/i18n'], exts: ['ts', 'tsx'], files: ['scripts/i18n-electron-baseline.json', 'electron/desktopStrings.ts'], entries: ['scripts/check-i18n-visible-text.mjs'] },
  // 以下 5 项已折叠进 ESLint w2-folded-guards（由 lint:changed 在同一次 AST 遍历中对所有改动文件即时生效）；独立脚本仅在脚本或基线改动时本地触发，全仓留在 CI
  'check:desktop-strings-single-home': { roots: [], exts: [], files: ['electron/desktopStrings.ts'], entries: ['scripts/check-desktop-strings-single-home.mjs', 'scripts/check-desktop-strings-single-home.node-test.mjs'] },
  // check-concept-owners（全仓 TS AST 实测 35.9s）：推送前仅在改动概念登记、根因合同或规则检查脚本时触发，全仓扫描由 Cloud CI Contracts 运行
  'check:concept-owners': { roots: [], exts: [], files: ['scripts/check-rule-aliases.mjs', 'scripts/concept-owners-baseline.json'], entries: ['scripts/check-concept-owners.mjs'], match: /^docs\/(?:fixes\/[^/]+\.root-cause|engineering\/concept-owners\/[^/]+)\.json$/ },
  'check:test-copy-literals': { roots: ['src/i18n'], exts: ['ts', 'tsx'], files: ['electron/desktopStrings.ts', 'scripts/test-copy-literals-baseline.json'], entries: ['scripts/check-test-copy-literals.mjs'] },
  'test:control-contract': { roots: [], exts: [], files: [], entries: ['scripts/check-control-contract.test.mjs'] },
  'check:store-lifetime': { roots: ['src'], exts: ['ts', 'tsx'], files: [], entries: ['scripts/check-store-lifetime.mjs'] },
  'check:icon-semantics': { roots: [], exts: [], files: ['scripts/icon-semantics-baseline.json', 'scripts/design-bypass-baseline.json', 'docs/design/nomi-design-system.md'], entries: ['scripts/check-icon-semantics.mjs'] },
  'check:error-registries': { roots: [], exts: [], files: [], entries: ['scripts/check-error-registries.mjs'] },
  'check:error-surface': { roots: [], exts: [], files: ['scripts/error-surface-baseline.json'], entries: ['scripts/check-error-surface.mjs'] },
  'check:heavy-path': { roots: [], exts: [], files: ['scripts/heavy-path-baseline.json'], entries: ['scripts/check-heavy-path.mjs'] },
  // Bucket-1 底线守卫：保持 src / electron 实时触发
  'check:read-path-writes': { roots: ['src', 'electron'], exts: ['ts', 'tsx'], files: ['scripts/read-path-writes-baseline.json'], entries: ['scripts/check-read-path-writes.mjs', 'scripts/check-read-path-writes.node-test.mjs'] },
  'check:capability-lifecycle': { roots: [], exts: [], files: [], entries: ['scripts/check-capability-lifecycle.mjs'] },
  'check:no-default-overwrite': { roots: ['src', 'electron', 'workers'], exts: ['ts', 'tsx'], files: ['scripts/no-default-overwrite-baseline.json'], entries: ['scripts/check-no-default-overwrite.mjs'] },
  'check:media-import-owner': { roots: [], exts: [], files: ['scripts/media-import-owner-baseline.json'], entries: ['scripts/check-media-import-owner.mjs'] },
  'check:storyboard-owner': { roots: [], exts: [], files: [], entries: ['scripts/check-storyboard-owner.mjs'] },
  'check:dangling-tokens': { roots: ['src/theme'], exts: ['css'], files: ['tailwind.config.ts'], entries: ['scripts/check-dangling-tokens.mjs'] },
  'check:dangling-tailwind': { roots: ['src/theme'], exts: ['css'], files: ['tailwind.config.ts', 'scripts/dangling-tailwind-baseline.json'], entries: ['scripts/check-dangling-tailwind.mjs'] },
  // check-walkthroughs（全仓实测 15s）：推送前仅在改动 tests/ux 走查或基线时触发
  'check:walkthroughs': { roots: ['tests/ux'], exts: ['mjs', 'js', 'ts', 'tsx', 'json'], files: ['scripts/walkthrough-baseline.json'], entries: ['scripts/check-walkthroughs.mjs'] },
  'check:design-lab-mirrors': { roots: ['src/devlab', 'tests/ux/design-lab'], exts: ['ts', 'tsx', 'json', 'png', 'mjs'], files: ['docs/design/nomi-design-system.md'], entries: ['scripts/check-design-lab.mjs'] },
  'check:site-data': { roots: ['skills', 'public', 'marketing/assets/library'], exts: ['md', 'txt', 'png', 'svg', 'jpg', 'jpeg', 'webp', 'gif'], files: ['electron/promptLibrary/promptLibrarySeed.json', 'electron/promptLibrary/builtinExpressionPack.json', 'marketing/data/site-data.json', 'marketing/data/site-media.json'], entries: ['scripts/site/export-site-data.mts'] },
  'test:pre-push-structure': { roots: ['scripts'], exts: ['mjs', 'cjs', 'js', 'ts', 'mts', 'cts'], files: ['package.json', 'scripts/git-hooks.json', 'scripts/install-git-hooks.cjs'], entries: ['scripts/pre-push-structure.node-test.mjs', 'scripts/pre-push-tracked-scan.node-test.mjs'] },
  'check:scan-guard-census': { roots: [], exts: [], files: ['package.json'], entries: ['scripts/check-scan-guard-census.mjs'], match: TEST_FILE },
  'test:quit-lifecycle-guard': { roots: [], exts: [], files: ['electron/quitTeardown.ts', 'eslint.config.mjs'], entries: ['electron/quitLifecycleGuard.test.ts'] },
})

const IMPORT = /(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g
const CANDIDATE_EXTS = ['', '.mjs', '.js', '.cjs', '.mts', '.cts', '.ts', '.tsx', '.jsx', '.json', '/index.mjs', '/index.js', '/index.cjs', '/index.mts', '/index.cts', '/index.ts', '/index.tsx']
// TS 的写法：import './x.js' 实际指向 x.ts（.mjs → .mts，.cjs → .cts）
const JS_TO_TS = { '.js': ['.ts', '.tsx'], '.mjs': ['.mts'], '.cjs': ['.cts'] }

// 钩子和 closureOf 只服务本轮固定的源码快照。显式给根目录时，调用方可能在两次遍历之间
// 补齐文件、改后缀或移走文件，引用它的文件时间和大小都不变。那种图只能在本次遍历内复用。
function importGraph(root) {
  return { root, imports: new Map(), resolutions: new Map() }
}
const pushGraph = importGraph(repoRoot)

function resolveImport(fromFile, spec, graph) {
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), spec))
  if (graph.resolutions.has(base)) return graph.resolutions.get(base)
  const extension = path.posix.extname(base)
  const swapped = (JS_TO_TS[extension] ?? []).map((replacement) => `${base.slice(0, -extension.length)}${replacement}`)
  let resolved = null
  for (const candidate of [...CANDIDATE_EXTS.map((suffix) => `${base}${suffix}`), ...swapped]) {
    try {
      if (fs.statSync(path.join(graph.root, candidate), { throwIfNoEntry: false })?.isFile()) {
        resolved = candidate
        break
      }
    } catch { /* 下一个候选 */ }
  }
  graph.resolutions.set(base, resolved)
  return resolved
}

function importsOf(file, graph) {
  if (graph.imports.has(file)) return graph.imports.get(file)
  let text
  try { text = fs.readFileSync(path.join(graph.root, file), 'utf8') } catch { return [] }
  const imports = []
  for (const match of text.matchAll(IMPORT)) {
    const resolved = resolveImport(file, match[1], graph)
    if (resolved) imports.push(resolved)
  }
  graph.imports.set(file, imports)
  return imports
}

/** 入口脚本 + 它的相对 import 传递闭包（仓库内文件，正斜杠相对路径）。 */
export function implementationFiles(entries, root) {
  const graph = root === undefined ? pushGraph : importGraph(root)
  const seen = new Set()
  const queue = [...entries]
  while (queue.length) {
    const file = queue.pop()
    if (seen.has(file)) continue
    seen.add(file)
    queue.push(...importsOf(file, graph))
  }
  return seen
}

/** 某道门岗的选择器：改动里有任何一个文件落在它的输入范围里就选中。 */
export function touchesGateInputs(name, changedFiles, root) {
  const input = GATE_INPUTS[name]
  if (!input) throw new Error(`没有登记输入范围的门岗：${name}`)
  const impl = implementationFiles(input.entries, root)
  const fixed = new Set(input.files)
  return changedFiles.map((file) => file.split(path.win32.sep).join('/')).some((file) => {
    if (fixed.has(file) || impl.has(file)) return true
    if (input.match?.test(file)) return true
    // 与引用门本身共用代码围栏识别，普通 Markdown 不启动 tsx。
    if (input.markdown && /^docs\/.+\.md$/.test(file)) {
      const full = path.join(root ?? repoRoot, file)
      if (!fs.lstatSync(full, { throwIfNoEntry: false })?.isFile()) return false
      return input.markdown(fs.readFileSync(full, 'utf8'), file).length > 0
    }
    const ext = path.posix.extname(file).slice(1)
    return input.exts.includes(ext) && input.roots.some((dir) => file.startsWith(`${dir}/`))
  })
}
