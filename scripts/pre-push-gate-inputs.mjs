// 推送前门岗的「输入范围」声明：每道按路径选的门岗，在这里写明自己读哪些根目录、哪些扩展名、哪些固定文件；
// 它的实现依赖（相对 import，传递闭包）不手写，由 implementationFiles() 从入口脚本现读。
// 选择器（pre-push-contracts.mjs 的 selectGates）只用这份声明，不再手写路径正则——
// 10-09 复审实证：选择器与扫描器各写一份路径规则，tokens 漏了 .css 与它的依赖脚本、vocabularies 漏了 .mts / .cts。
// 谁改了扫描器的范围，就改这里；scripts/pre-push-contracts.node-test.mjs 的契约测试拿扫描器实际会读的样例路径喂选择器，漏了就红。
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { FRAMEWORK_BASELINE_FILE, FRAMEWORK_REGISTRY_FILE } from './lib/datedDebts.mjs'
import { isScannedSourceFile } from './lib/fileSizeInputs.mjs'
import { gitPaths } from './lib/gitPaths.mjs'
import { hasCopyReference, isCopySource } from './lib/i18nCopyReference.mjs'
import { TEST_FILE } from './lib/scanGuardDetect.mjs'
import { TEST_TYPES_JOB, TYPECHECK_INPUT, TYPECHECK_PROJECTS } from './lib/typecheckProjects.mjs'
import { SELF_WRITTEN_FILE, isProductionCode } from './self-written-lib.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const SOURCE_EXTS = ['ts', 'tsx', 'mts', 'cts']

/** 只选出应用工程的显式 TS 值导入。语法交给兼容版 TypeScript，是否违法仍由 tsc app 判。 */
export function touchesAppTypeScriptImport(files, root = repoRoot) {
  if (!files.some((file) => TYPECHECK_INPUT.test(file))) return false
  const { include, exclude = [] } = JSON.parse(fs.readFileSync(path.join(repoRoot, TYPECHECK_PROJECTS.app), 'utf8'))
  return files.some((file) => {
    if (!include.some((glob) => path.posix.matchesGlob(file, glob)) || exclude.some((glob) => path.posix.matchesGlob(file, glob))) return false
    let source
    try { source = fs.readFileSync(path.join(root, file), 'utf8') } catch (error) {
      if (error.code === 'ENOENT') return false
      throw error
    }
    if (!SOURCE_EXTS.some((ext) => source.includes('.' + ext))) return false
    const ts = createRequire(import.meta.url)('typescript')
    function visit(node) {
      let specifier
      if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly) specifier = node.moduleSpecifier
      if (ts.isExportDeclaration(node) && !node.isTypeOnly) specifier = node.moduleSpecifier
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) specifier = node.arguments[0]
      if (specifier && ts.isStringLiteralLike(specifier)) return SOURCE_EXTS.includes(path.posix.extname(specifier.text).slice(1))
      return ts.forEachChild(node, visit)
    }
    return visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest))
  })
}

/**
 * roots + exts：目录下该扩展名的任何文件都算输入；files：固定文件（含数据 / 基线）；entries：入口脚本，
 * 它和它的相对 import 闭包（实现依赖）也算输入；match（可选）：全仓任何位置命中该正则的路径也算输入——
 * 给「登记类核对」用：触发条件是「新增 / 改动被登记对象」，不能只是核对自己的输入。
 * accepts（可选）复用扫描器本身的路径判据。
 * holds（可选）：(路径, 内容) 说这份文件算不算输入，给只看路径分不出来的用；follow（可选）：顺着 import 往里走时只走命中的文件，
 * 别的只算直接引用到的那一层。
 */
export const GATE_INPUTS = Object.freeze({
  // 整库类型检查：不按工程挑，判据只有 TYPECHECK_INPUT 一条（合并树核验用同一条）
  typecheck: { roots: [], exts: [], files: [], match: TYPECHECK_INPUT, entries: ['scripts/typecheck.mjs', 'scripts/check-test-types.mjs'] },
  'check:filesize': {
    roots: [], exts: [], files: [], entries: ['scripts/check-file-sizes.mjs'], accepts: isScannedSourceFile,
  },
  'check:self-written': {
    roots: [], exts: [], files: [SELF_WRITTEN_FILE], entries: ['scripts/check-self-written.mjs'], accepts: isProductionCode,
  },
  'check:framework-boundary': {
    roots: [], exts: [],
    files: [FRAMEWORK_REGISTRY_FILE, FRAMEWORK_BASELINE_FILE, 'scripts/framework-boundary-advisory-exemptions.json', 'scripts/mcp-jsonrpc-literal-cap.json', 'package.json', 'pnpm-lock.yaml'],
    entries: ['scripts/check-framework-boundary.mjs'],
    match: /^(?:src|electron)\/(?!.*\.(?:test|spec|node-test)\.).*\.(?:tsx?|[mc]ts)$/,
  },
  // 对齐 CRUISE_TARGETS 和 .dependency-cruiser.mjs 的 exclude，devlab 仍属生产入口。
  'check:boundaries': {
    roots: [], exts: [],
    files: ['package.json', 'pnpm-lock.yaml', 'tsconfig.base.json', '.dependency-cruiser.mjs', 'scripts/boundaries-baseline.json'],
    entries: ['scripts/check-boundaries.mjs'],
    match: /^(?!.*(?:node_modules|\.test\.|\.node-test\.|\/testSupport\/|\/dev\/))(?:src|electron|workers)\/(?:.*\.(?:[jt]sx?|[mc][jt]s)|(?:.*\/)?package\.json)$/,
  },
  // 主题与 Tailwind 令牌门岗：推送前仅在改动主题令牌/Tailwind 配置/基线时触发，全仓扫描由 Cloud CI Contracts 运行
  'check:tokens': { roots: ['src/theme'], exts: ['css', 'ts', 'tsx'], files: ['tailwind.config.ts', 'scripts/overlay-z-baseline.json'], entries: ['scripts/check-design-tokens.mjs'] },
  'check:vocabularies': { roots: ['src', 'electron'], exts: SOURCE_EXTS, files: ['scripts/vocabularies-baseline.json'], entries: ['scripts/check-vocabularies.mjs'] },
  // 对齐 check-control-contract 的界面入口和词典。只选门；按钮、文案等判定仍由原扫描器负责。
  'check:controls': {
    roots: [], exts: [],
    files: ['scripts/design-bypass-baseline.json', 'src/design/iconTiers.ts', 'docs/GLOSSARY.md'],
    entries: ['scripts/check-control-contract.mjs'],
    match: /^src\/(?!.*\.(?:test|spec)\.tsx?$)(?:.*\.tsx|i18n\/.*\.ts)$/,
  },
  'test:temp-helper': { roots: ['scripts', 'tests'], exts: ['mjs', 'js', 'cjs', 'ts', 'mts', 'cts', 'tsx', 'jsx'], files: ['scripts/test-temp-bypass-baseline.json'], entries: ['scripts/check-test-temp-static.node-test.mjs', 'scripts/_test-temp.node-test.mjs'] },
  // 可见文案与测试抄文案：推送前仅在改动 i18n 词典/桌面文案/基线时触发，全仓扫描由 Cloud CI Contracts 运行
  'check:i18n-visible-text': { roots: ['src/i18n'], exts: ['ts', 'tsx'], files: ['scripts/i18n-electron-baseline.json', 'electron/desktopStrings.ts'], entries: ['scripts/check-i18n-visible-text.mjs'] },
  // 以下几项已折叠进 ESLint w2-folded-guards（由 lint:changed 在同一次 AST 遍历中对所有改动文件即时生效）；独立脚本仅在脚本或基线改动时本地触发，全仓留在 CI
  // check-concept-owners（全仓 TS AST 实测 35.9s）：推送前仅在改动概念登记、根因合同或规则检查脚本时触发，全仓扫描由 Cloud CI Contracts 运行
  'check:concept-owners': { roots: [], exts: [], files: ['scripts/check-rule-aliases.mjs', 'scripts/concept-owners-baseline.json'], entries: ['scripts/check-concept-owners.mjs'], match: /^docs\/(?:fixes\/[^/]+\.root-cause|engineering\/concept-owners\/[^/]+)\.json$/ },
  // 测试 / 走查文件改动也触发（对齐 check-test-copy-literals.mjs 的 collectTestFiles；本机实测 ~3.5s，避免词典撞词漏到云端 Contracts 红灯）
  'check:test-copy-literals': {
    roots: ['src/i18n'],
    exts: ['ts', 'tsx'],
    files: ['electron/desktopStrings.ts', 'scripts/test-copy-literals-baseline.json'],
    entries: ['scripts/check-test-copy-literals.mjs'],
    match: /^(?:(?:src|electron|scripts|tests|evals|packages)\/.*\.(?:test|spec|node-test)\.[cm]?[jt]sx?|tests\/.*\.(?:[cm]?[jt]sx?|json))$/,
  },
  // 只看工具目录生成出来的样子，输入就是入口脚本的 import 闭包。
  'check:mcp-payload': { roots: [], exts: [], files: ['scripts/mcp-payload-baseline.json', 'scripts/mcp-payload-ledger.json'], entries: ['scripts/check-mcp-payload.ts'] },
  'check:tool-face': { roots: ['electron/agentLane', 'electron/shared/agentCapabilities', 'electron/shared/agentLane', 'electron/harness'], exts: ['ts', 'mts', 'cts'], files: ['scripts/tool-face-baseline.json'], entries: ['scripts/check-tool-face.ts'] },
  'check:model-schema': { roots: [], exts: [], files: ['scripts/model-schema-baseline.json'], entries: ['scripts/check-model-schema.ts'] },
  'check:model-face-snapshot': { roots: ['electron/shared/agentCapabilities', 'electron/agentLane', 'electron/capabilityCore'], exts: SOURCE_EXTS, files: ['scripts/model-face-baseline.json'], entries: ['scripts/check-model-face-frozen.mjs'], match: /^scripts\/model-face-baseline\// },
  'check:verb-host-shapes': { roots: ['electron/shared/agentCapabilities', 'electron/agentLane', 'electron/capabilityCore'], exts: SOURCE_EXTS, files: ['scripts/provenance-unverifiable-baseline.json', 'electron/shared/generationShotEnvelope.ts', 'electron/shared/capabilityModeManifest.ts'], entries: ['scripts/check-verb-host-conformance.mjs', 'electron/agentLane/laneVerbTransport.ts'] },
  // check:i18n 整道（中英两边键齐不齐、英文带数的有没有单复数、引用的键在不在词典里、文案谈没谈钱）：词典，和引用了文案键的源码。
  // 2026-12-27：剪辑页那份缺单复数和动态键登记，推送前只跑了抄文案一段，云端十五分钟后才红。没碰文案的改动不跑；
  // 按中文字样判错误的写法（check-i18n-fragile-match）出在没引用文案的文件里时，仍由云端拦。
  'check:i18n': {
    roots: ['src/i18n'], exts: ['ts'], holds: (file, source) => isCopySource(file) && hasCopyReference(source),
    files: ['electron/desktopStrings.ts', 'electron/harness/context/agentContext.ts', 'src/config/knownVendors.ts', 'scripts/i18n-fragile-match-baseline.json'],
    entries: ['scripts/check-i18n-count-plural.node-test.mjs', 'scripts/check-i18n-no-cost-claims.node-test.mjs', 'scripts/check-i18n-no-cost-claims.mjs', 'scripts/check-i18n-key-parity.ts', 'scripts/check-i18n-key-refs.ts', 'scripts/check-i18n-fragile-match.mjs'],
    follow: /^(?:scripts|tests)\//,
  },
  'test:control-contract': { roots: [], exts: [], files: [], entries: ['scripts/check-control-contract.test.mjs'] },
  'check:store-lifetime': { roots: ['src'], exts: ['ts', 'tsx'], files: [], entries: ['scripts/check-store-lifetime.mjs'] },
  'check:icon-semantics': { roots: [], exts: [], files: ['scripts/icon-semantics-baseline.json', 'scripts/design-bypass-baseline.json', 'docs/design/nomi-design-system.md'], entries: ['scripts/check-icon-semantics.mjs'] },
  'check:error-registries': { roots: [], exts: [], files: [], entries: ['scripts/check-error-registries.mjs'] },
  'check:error-surface': { roots: [], exts: [], files: ['scripts/error-surface-baseline.json'], entries: ['scripts/check-error-surface.mjs'] },
  'check:heavy-path': { roots: [], exts: [], files: ['scripts/heavy-path-baseline.json'], entries: ['scripts/check-heavy-path.mjs'] },
  // Bucket-1 底线守卫：保持 src / electron 实时触发
  'check:read-path-writes': { roots: ['src', 'electron'], exts: ['ts', 'tsx'], files: ['scripts/read-path-writes-baseline.json'], entries: ['scripts/check-read-path-writes.mjs', 'scripts/check-read-path-writes.node-test.mjs'] },
  'check:no-default-overwrite': { roots: ['src', 'electron', 'workers'], exts: ['ts', 'tsx'], files: ['scripts/no-default-overwrite-baseline.json'], entries: ['scripts/check-no-default-overwrite.mjs'] },
  'check:storyboard-owner': { roots: [], exts: [], files: [], entries: ['scripts/check-storyboard-owner.mjs'] },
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

// 钩子和 touchesCachedImplementation 只服务本轮固定的源码快照。显式给根目录时，调用方可能在两次遍历之间
// 补齐文件、改后缀或移走文件，引用它的文件时间和大小都不变。那种图只能在本次遍历内复用。
// before（可选）是一次改动之前的内容（旧路径 → 文本）：引用刚被断开、文件刚被删掉的，那条边还在图里。
function importGraph(root, before = new Map()) {
  return { root, before, imports: new Map(), resolutions: new Map() }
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
      if (graph.before.has(candidate) || fs.statSync(path.join(graph.root, candidate), { throwIfNoEntry: false })?.isFile()) {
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
  let text = graph.before.get(file)
  try { text = `${fs.readFileSync(path.join(graph.root, file), 'utf8')}\n${text ?? ''}` } catch { if (text === undefined) return [] }
  const imports = []
  for (const match of text.matchAll(IMPORT)) {
    const resolved = resolveImport(file, match[1], graph)
    if (resolved) imports.push(resolved)
  }
  graph.imports.set(file, imports)
  return imports
}

/** 入口脚本 + 它的相对 import 传递闭包（仓库内文件，正斜杠相对路径），离入口近的在前。follow：只往命中的文件里走（见 GATE_INPUTS）。 */
export function implementationFiles(entries, root, follow) {
  const graph = root === undefined ? pushGraph : importGraph(root)
  const seen = new Set(entries)
  for (const file of seen) if (!follow || follow.test(file)) for (const imported of importsOf(file, graph)) seen.add(imported)
  return seen
}

/**
 * 一个实现闭包的缓存：门岗名（或守卫测试文件）→ 它的入口脚本及其相对 import 闭包。一次进程里只算一次：推送前登记了上百道门岗（含几十个扫描型守卫，
 * 闭包要走 electron / src 的生产模块），选一次门岗就把闭包全走一遍的话，结构测试里循环调用 selectGates 几百次会慢到几分钟。
 * 钩子是一次性进程，仓库文件在进程里不会变。
 */
const implementationCache = new Map()
export function touchesCachedImplementation(key, files, entriesOf) {
  let impl = implementationCache.get(key)
  if (!impl) {
    impl = implementationFiles(entriesOf(key), undefined, GATE_INPUTS[key]?.follow)
    implementationCache.set(key, impl)
  }
  return files.some((file) => impl.has(file))
}

/** 反着走同一张图：files 里顺着 import 走得到 targets 的那些（隔几层都算，targets 自己也算）。before 见 importGraph。 */
export function filesReaching(targets, { files, root = repoRoot, before }) {
  const graph = importGraph(root, before)
  const importers = new Map()
  for (const file of new Set([...files, ...graph.before.keys()])) {
    for (const imported of importsOf(file, graph)) {
      if (!importers.has(imported)) importers.set(imported, [])
      importers.get(imported).push(file)
    }
  }
  const seen = new Set(targets)
  for (const file of seen) for (const importer of importers.get(file) ?? []) seen.add(importer)
  return seen
}

/** 某道门岗的选择器：改动里有任何一个文件落在它的输入范围里就选中。 */
export function touchesGateInputs(name, changedFiles, root) {
  const input = GATE_INPUTS[name]
  if (!input) throw new Error(`没有登记输入范围的门岗：${name}`)
  const impl = implementationFiles(input.entries, root, input.follow)
  const holds = (file) => {
    try { return input.holds(file, fs.readFileSync(path.join(root ?? repoRoot, file), 'utf8')) } catch { return false } // 删掉的文件不会再引用谁
  }
  const fixed = new Set(input.files)
  return changedFiles.map((file) => file.split(path.win32.sep).join('/')).some((file) => {
    if (fixed.has(file) || impl.has(file)) return true
    if (input.accepts?.(file) || input.match?.test(file)) return true
    if (input.holds && holds(file)) return true
    const ext = path.posix.extname(file).slice(1)
    return input.exts.includes(ext) && input.roots.some((dir) => file.startsWith(`${dir}/`))
  })
}

// 草稿只在改动测试类型输入时复用现有增量 typecheck，正式推送和 CI 的选择不动。
// tsconfig.test.json 还包括 scripts/**/*.ts。allowJs 使这些入口引用的 JS 也会改变调用签名。
export function touchesDraftTestTypes(files) {
  if (!files.some(file => TYPECHECK_INPUT.test(file))) return false
  const inputs = implementationFiles(GATE_INPUTS.typecheck.entries)
  if (files.some(file => inputs.has(file) || file === 'package.json' || file === 'pnpm-lock.yaml')) return true
  // 使用两份测试工程自己的 include。浏览器夹具与 devlab 有各自的工程。
  for (const project of TEST_TYPES_JOB.projects) {
    const dir = path.posix.dirname(project)
    if (files.includes(project)) return true
    let config
    try { config = JSON.parse(fs.readFileSync(path.join(repoRoot, project), 'utf8')) } catch { return true }
    if (config.extends && files.includes(path.posix.join(dir, config.extends))) return true
    if (!Array.isArray(config.include)) return true
    if (config.include.some(pattern => files.some(file => path.posix.matchesGlob(file, path.posix.join(dir, pattern))))) return true
  }
  const scripts = files.filter(file => /^scripts\/.*\.(?:[cm]?js|json)$/.test(file))
  if (!scripts.length) return false
  // 已删路径在新图中找不到，保守选中。只沿 scripts 内部追溯，避免扫描整个应用。
  if (scripts.some(file => !fs.existsSync(path.join(repoRoot, file)))) return true
  const entries = gitPaths(['ls-files', '--', 'scripts/*.ts'], { cwd: repoRoot })
  const imported = implementationFiles(entries, undefined, /^scripts\//)
  return scripts.some(file => imported.has(file))
}
