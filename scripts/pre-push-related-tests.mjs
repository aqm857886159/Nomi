// 推送前：按改动文件挑「相关单测」跑（2026-10-09 #1148：改了 build-electron.mjs，electron-build.test.mjs 必红，推送前钩子只跑固定几条，CI 才红）。
//
// 选法（不自己写 import 图，只用现成的三样东西）：
//   1. 改动文件本身就是测试 → 跑它；
//   2. 同目录、同名的测试（foo.mjs ↔ foo.test.mjs / foo.node-test.mjs，Foo.tsx ↔ Foo.test.tsx）——文件名约定；
//   3. git grep：哪些测试文件里「按引号包起来的路径 / 模块名」提到了改动文件（import './foo'、'build-electron.mjs'、
//      'scripts/build-electron.mjs'）——能看见 vitest 依赖图看不见的「按文本读被测文件 / 计算路径动态 import / 拷贝文件名清单」。
//      git grep 只做粗筛（含主名的引号串），随后逐个引号串按「真正的模块引用」核对（tokenReferences）：相对路径按测试所在目录解析、
//      带斜杠的路径要对上改动文件的路径尾巴、不带斜杠的裸名必须带扩展名；裸词 main 不再命中 'origin/main'（2026-10-11）。
//   4. 同一次 git grep 里再认一种：测试把改动文件的路径当字符串写着（名单、按文本读源码）。任何类型的改动文件都认，含删掉和改名前的旧路径。
//      搬走一个文件，写着旧路径的测试必红，而引用它的测试多半已经跟着改了，所以旧路径命中的排在引用前面
//      （2026-12-27 #2462：tailwindTokens.test.mjs 的名单里写着被搬走的 AiRewriteBar.tsx，本来搜得到，却排在第 40 名之后被截掉，云端才红）。
//   5. 起浏览器 / 页面服务的测试（import playwright）不进推送前：它们在 vitest 里冷启动 vite + chromium，和 typecheck 等并发时撞 30 秒超时
//      （2026-10-11 连续 5 次拦住无关的推送）；推送前只是加速器，这类只在 CI 跑，钩子输出里点名「交给 CI」并给数量。
//
// 为什么不用 vitest 自带的 `vitest related`（2026-10-09 在本机 Windows 实测，写给下一个想接它的人）：
//   · 它先给全部约 2000 个测试文件做 vite 转换、建好依赖图再挑，与改了几个文件无关：`related scripts/build-electron.mjs` 空转 110–140 秒；
//   · 位置参数的文件名过滤在 related 模式下不提前缩小范围（`related x --run <某个测试文件>` 仍跑了 6 分钟、跑进无关的 tests/ux）；
//   · 而且它根本没选中 electron-build.test.mjs——那个测试用 pathToFileURL 动态 import、spawn 脚本，依赖图看不见。
//   所以 related 既超预算（60–90 秒）、又漏掉今天这个实证。它的传递依赖能力我们没有（上面三条只到「直接提到」这一跳）：
//   这是已知残留，CI 是裁判；哪天 vitest 的 related 能按范围提前缩小、或有持久化的依赖图缓存，再换。
//
// 时间预算（RELATED_BUDGET_MS）只决定还开不开下一批，不掐正在跑的：最可能红的先跑，到点停在整份文件之间，跑完的结论全算数
// （红的照拦），没轮到的逐个打印名字、交给云端，状态记 124（没跑完，拦不拦由入口的 formatSummary 一处定）。
// 真挂死的由 runNode 的单门上限终止；那时前面已经跑完的红照样拦。
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { gitPaths } from './lib/gitPaths.mjs'
import { loadTypeScript } from './lib/moduleReferences.mjs'
import { resolveRelative } from './lib/scanGuardDetect.mjs'

const BATCH_RUNNER = fileURLToPath(new URL('./pre-push-vitest-batches.mjs', import.meta.url))

/** 触发：改动里有这些根目录下的源码（含测试）。纯文档、配置不触发。 */
export const SOURCE_FILE = /^(?:src|electron|evals|scripts|tests)\/.*\.(?:[cm]?[jt]sx?)$/
export const NODE_TEST_FILE = /\.node-test\.mjs$/
export const VITEST_TEST_FILE = /\.test\.[cm]?[jt]sx?$/

/**
 * node:test 文件的启动参数前缀。必须能跑下 CI 里任何一个 node-test 文件：package.json 里有的用 `node --test`、
 * 有的用 `pnpm exec tsx --test`（check:model-schema / check:tool-face 的 node-test 会加载 .ts / .mts），
 * 推送前不分档、不手写第二张名单，统一用 tsx 加载器——它是 `node --test` 的超集（纯 .mjs 照跑）。
 * 以前这里写死 `--test`，被选中的 check-model-schema.node-test.mjs 报 ERR_UNKNOWN_FILE_EXTENSION 误红。
 */
export const NODE_TEST_ARGV_PREFIX = Object.freeze(['--import', 'tsx', '--test'])

/** 推送前入口里这一项的名字（登记在 pre-push-contracts.mjs 的 known 清单里；结构测试盯着它不被删）。 */
export const RELATED_TESTS_GATE = Object.freeze({ name: 'test:related' })
/** 「相关单测」的时间预算（毫秒）：vitest 与 node:test 两路并行，各自过了它就不再开新的一批。 */
export const RELATED_BUDGET_MS = 75_000
/** 一次最多跑几个测试文件；超出的按优先级截掉，名字照实打印，CI 会跑。 */
export const MAX_RELATED_FILES = 40
/** node:test 那一路一批几份（每批一个 node 进程，进程里每份测试再各起一个子进程）。 */
const NODE_BATCH_SIZE = 4
/** vitest 那一路逐份报结论的行首（pre-push-vitest-batches.mjs 打，runVitestLane 收）。 */
export const RESULT_PREFIX = '##related '

/** 一批一批跑：每开一批之前看一眼时间，过了 deadline 就不再开；第一批总要跑。返回没轮到的文件。 */
export async function runInBatches(files, size, deadline, runBatch) {
  let next = 0
  while (next < files.length && (next === 0 || Date.now() < deadline)) {
    await runBatch(files.slice(next, next + size))
    next += size
  }
  return files.slice(next)
}

/**
 * 整份跑不进 60–90 秒、所以不进「相关单测」的测试文件：文件 → 原因。它们仍在 CI 里跑（pre-push-contracts.node-test.mjs 由 check:claude-hooks-real-entry 跑；
 * parity 矩阵整份由 Vitest CI 分片和 `pnpm run test:parity-matrix` 跑，快对拍单测照进推送前 test:related）；
 * 它们里的快用例已拆到别的文件（见原因），在推送前由自己的门岗跑。
 */
export const SLOW_TEST_FILES = Object.freeze({
  'scripts/pre-push-contracts.node-test.mjs': '真入口 / tsc 探针 / 超时用例整份 > 90 秒；其中的契约 / 结构用例已拆到 scripts/pre-push-structure.node-test.mjs（推送前门岗 test:pre-push-structure）',
  'electron/parity/officialWire.matrix.test.ts': '官方字段矩阵 326 格单跑 46s+，合并相关单测易超 RELATED_BUDGET_MS（75s）；快对拍单测照进相关单测，完整矩阵在 CI 与 test:parity-matrix 跑',
  'electron/capabilityCore/modelOnboarding/tryModelIntent.matrix.test.ts': '接入试跑 227 格矩阵单跑 ~60s，并发推送易超 RELATED_BUDGET_MS（75s）；快单测照进相关单测，完整矩阵在 CI 与 test:parity-matrix 跑',
  'electron/parity/paramValueType.parity.test.ts': '参数值类型全档案矩阵单跑 ~45s，合并相关单测易超 RELATED_BUDGET_MS（75s）；完整矩阵在 CI 与 test:parity-matrix 跑',
  'electron/parity/draftNodeSendParity.test.ts': '起草→落地节点→显示→发出全档案矩阵 336 例单跑 149.10s，超过 RELATED_BUDGET_MS（75s）；快对拍单测照进 test:related，完整矩阵在 CI Vitest 分片与 test:parity-matrix 跑',
  'tests/model-params/contracts.test.mjs': '模型参数合同全量矩阵单跑 ~45s，合并相关单测易超 RELATED_BUDGET_MS（75s）；完整矩阵在 CI 与 test:parity-matrix 跑',
  'electron/workspace/saveFaultSweep.test.ts': '磁盘落盘 146 轮故障注入矩阵单跑 80s+，超过 RELATED_BUDGET_MS（75s）；快落盘对拍单测（saveParity / workspaceManifestTransaction / workspaceRepository）照进相关单测，完整故障矩阵在 CI 与 test:save-fault-sweep 跑',
  'src/workbench/generationCanvas/nodes/nodeReferenceAdd.classes.test.ts': '全档案 × 4 渠道 × 4 起点 BFS 814 格矩阵在 origin/main 单跑 84s+，超过 RELATED_BUDGET_MS（75s）；快参考单测（edgeAdmission / nodeReferenceLayout / referenceSlots / nodeAssetDrop / modeForInputs.exhaustive）照进相关单测，完整矩阵在 CI 与 test:reference-add-matrix 跑',
  'evals/t-text/tier2.node-test.mjs': '全量 15 组 × 60 trial 离线演练单跑 38.6–53.5s，合并相关单测易超 RELATED_BUDGET_MS（75s）；快单测（evals/t-text/t-text.node-test.mjs）照进相关单测，完整演练在 CI full 车道 test:node-suites 跑',
  'scripts/check-mcp-operation-constructible.node-test.mjs': 'gate-mutation-harness 串行跑 7 次 node --import tsx 变异副本，单跑 59.81s、并发 121.84s，超过 RELATED_BUDGET_MS（75s）；完整变异自检由 CI gates:contracts 的 check:mcp-operation-constructible 跑',
  'scripts/check-verb-host-conformance.node-test.mjs': 'gate-mutation-harness 串行跑变异副本，单跑 270.22s，超过 RELATED_BUDGET_MS（75s）；完整变异自检由 CI gates:contracts 的 check:verb-host-conformance 跑',
  'scripts/check-model-face-frozen.node-test.mjs': 'gate-mutation-harness 串行跑变异副本，单跑 118.55s，超过 RELATED_BUDGET_MS（75s）；完整变异自检由 CI gates:contracts 的 check:model-face-frozen 跑',
})

/**
 * 这个测试文件是否起浏览器：静态 import / 动态 import() / require 了 playwright 或 playwright-core。
 * 结构信号而不是文件名猜；只在字符串里提到 playwright 不算。（tests/ux 下 createServer 起 vite 的测试全都同时 import playwright。）
 */
export function startsBrowser(source) {
  // 语句必须从行首起：测试里拿字符串举例的 "import … from 'playwright'" 不算（行首是 assert / const x = '…'）
  return /^\s*(?:import\b[^\n'"]*from\s*|import\s*|\}\s*from\s*|(?:const|let|var)\s[^\n=]*=\s*(?:await\s+)?(?:import|require)\s*\(\s*)(['"])(?:playwright|playwright-core)\1/m.test(source)
}

const MODULE_EXT = /\.[cm]?[jt]sx?$|\.json$/

/**
 * 测试里的一个路径串 token 是否指向 changedFile（都是仓库相对 posix 路径）。规则：
 *   · './x' '../x'：按测试文件所在目录解析，与改动文件（去扩展名；index 文件也认它所在目录）比；
 *   · 含斜杠的（'src/main'、'@/main'、模板前缀 ${root}/scripts/a.mjs）：去掉别名与模板前缀后，要等于改动文件路径或是它的路径尾巴；
 *   · 不含斜杠的裸名：必须带扩展名且主名相同（'build-electron.mjs'）；裸词 'main' 不算——'origin/main' 之类字样不是文件引用。
 */
export function tokenReferences(token, testFile, changedFile) {
  const cleaned = token.replace(/\$\{[^}]*\}/g, '').trim()
  if (!cleaned) return false
  const hasExt = MODULE_EXT.test(cleaned)
  const bare = cleaned.replace(MODULE_EXT, '')
  const changedNoExt = changedFile.replace(MODULE_EXT, '')
  const isIndex = path.posix.basename(changedNoExt) === 'index'
  const targets = isIndex ? [changedNoExt, path.posix.dirname(changedNoExt)] : [changedNoExt]
  const withoutIndex = (value) => (value.endsWith('/index') ? [value, value.slice(0, -'/index'.length)] : [value])
  if (bare.startsWith('.')) {
    return withoutIndex(bare).some((variant) => targets.includes(path.posix.normalize(path.posix.join(path.posix.dirname(testFile), variant))))
  }
  const anchored = bare.replace(/^@\//, 'src/').replace(/^\/+/, '')
  if (anchored.includes('/')) {
    return withoutIndex(anchored).some((variant) => targets.some((target) => target === variant || target.endsWith(`/${variant}`)))
  }
  return hasExt && !isIndex && anchored === path.posix.basename(changedNoExt)
}

/** 一行文本里的所有路径串：引号串再按空白 / 常见分隔符切开。 */
function pathTokens(line) {
  const tokens = []
  for (const match of line.matchAll(/(['"`])([^'"`\n]+)\1/g)) tokens.push(...match[2].split(/[\s,;:=()]+/).filter(Boolean))
  return tokens
}

const REFERENCE_EXT ='(\\.[cm]?[jt]sx?)?'
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** 文件主名：去掉目录、扩展名、以及 .test / .node-test 后缀。 */
export function stemOf(file) {
  return path.posix.basename(file).replace(/\.(?:node-)?test(?=\.)/, '').replace(/\.[cm]?[jt]sx?$/, '').replace(/\.json$/, '')
}

/** 一处提到的开头：引号，或上一级目录的斜杠。 */
const LEAD = `[/'"\`]`

/** 在测试文件里「LEAD + 主名 + 可选扩展名 + 引号」提到该文件的正则（git grep -P），不含 LEAD。index 文件改按它所在目录名找。 */
export function referencePattern(file) {
  const stem = stemOf(file)
  const tail = `['"\`]`
  if (stem === 'index') {
    const parent = path.posix.basename(path.posix.dirname(file))
    return `${escapeRegex(parent)}(/index${REFERENCE_EXT})?${tail}`
  }
  return `${escapeRegex(stem)}${REFERENCE_EXT}${tail}`
}

/**
 * 把许多模式拼成一条 `LEAD(a|b|c)`：每行只扫一遍（97 个改动文件，CPU 从 55.8 秒降到 2.9 秒，命中一样）。
 * 每 100 个一段：PCRE 编译后有 64K 上限，400 个拼成一条时 git 直接退出 128。
 */
function joinedPatterns(patterns, size = 100) {
  return Array.from({ length: Math.ceil(patterns.length / size) }, (_, i) =>
    `${LEAD}(?:${patterns.slice(i * size, (i + 1) * size).join('|')})`)
}

/** 改动文件的路径写在字符串里时长什么样：去掉第一级目录的尾巴（名单常按 src/ 起写），尾巴里没有目录就用全路径；根目录下的文件名太泛，不找。 */
function pathMention(file) {
  const tail = file.slice(file.indexOf('/') + 1)
  const needle = tail.includes('/') ? tail : file
  if (!needle.includes('/')) return null
  // 路径串前面不是引号就是上一级目录的斜杠；紧跟 ./ 的是相对引用，归 tokenReferences 按测试所在目录解析；后面要到边界，a.ts 不认 a.tsx。
  // 「不紧跟 ./」只在命中的行上核，不写进 git grep：带着往回看的断言，一次要多花二十秒处理器。
  const text = `${escapeRegex(needle)}(?!\\w)`
  return { coarse: text, exact: new RegExp(`(?<!\\.)${LEAD}${text}`) }
}

function gitLines(root, args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })
    .split('\n').map((line) => line.trim()).filter(Boolean)
}

const isTestFile = (file) => NODE_TEST_FILE.test(file) || VITEST_TEST_FILE.test(file)

function importsChangedTypeScript(file, source, changedModules, root) {
  const ts = loadTypeScript()
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS)
  return ast.statements.some((statement) => {
    if (!ts.isImportDeclaration(statement)) return false
    const bindings = statement.importClause?.namedBindings
    const spec = statement.moduleSpecifier.text
    return bindings && ts.isNamedImports(bindings) && bindings.elements.length > 0
      && spec?.startsWith('.') && changedModules.has(resolveRelative(file, spec, root))
  })
}

/**
 * 谁先跑、超出上限时留谁（小者先）——只有这一张表。
 * gonePath：写着已经不在的路径；namedImport：.mjs 里具名引用了改动的 TS（tsc 不查 .mjs 的引用，只有跑起来才知道断没断）。
 */
const RANK = Object.freeze({ changed: 0, gonePath: 1, namedImport: 2, sameName: 3, path: 4, sameDirectory: 5, reference: 6 })

/**
 * 选相关单测。files = 改动路径（origin/main...HEAD）；exclude = 已经由别的门岗跑的测试文件（不重复）。
 * 返回 { vitest: [...], node: [...], browser: [...], skipped: [{ file, reason }], truncated: [...] }，各自按先后排好；没有一条测试提到改动 → 全空。
 * 仓库根下 git 命令失败时抛错（调用方当「算不出」处理，不当通过）。
 */
export function relatedTests(files, { root, exclude = new Set(), maxFiles = MAX_RELATED_FILES } = {}) {
  const sources = files.filter((file) => SOURCE_FILE.test(file))
  const tracked = new Set(gitPaths(['ls-files', '--', '*.test.ts', '*.test.tsx', '*.test.mjs', '*.test.js', '*.test.cjs', '*.node-test.mjs'], { cwd: root }).filter(isTestFile))
  const ordered = new Map() // file → 优先级（小者先）
  const add = (file, rank) => { if (tracked.has(file) && !(ordered.get(file) <= rank)) ordered.set(file, rank) }
  const changedDirs = new Set(sources.map((file) => path.posix.dirname(file)))

  for (const file of sources) {
    if (isTestFile(file)) add(file, RANK.changed)
    const dir = path.posix.dirname(file)
    const stem = stemOf(file)
    for (const test of tracked) {
      if (path.posix.dirname(test) === dir && stemOf(test) === stem && test !== file) add(test, RANK.sameName)
    }
  }
  // 按文本提到：一次 git grep 带上所有改动文件的模式（-l 只要文件名）。没有命中时 git grep 退出码为 1 → 当空。
  // 只开三条线程：默认按核数开，几千个小文件的力气都花在线程互相等锁上（一次 0.40 → 0.17 处理器秒，墙钟不变）。
  const changedSources = sources.filter((file) => !isTestFile(file))
  const mentions = files.flatMap((file) => {
    const mention = pathMention(file)
    return mention ? [{ ...mention, rank: fs.existsSync(path.join(root, file)) ? RANK.path : RANK.gonePath }] : []
  })
  // 两类各拼各的：混成一条要多花一半力气（82 个改动文件 1.5 → 2.2 处理器秒）。
  const patterns = [...joinedPatterns(changedSources.map(referencePattern)), ...joinedPatterns(mentions.map((mention) => mention.coarse))]
  if (patterns.length > 0) {
    let lines = []
    try {
      lines = gitLines(root, ['grep', '--threads=3', '-n', '-P', ...patterns.flatMap((pattern) => ['-e', pattern]), '--', '*.test.ts', '*.test.tsx', '*.test.mjs', '*.test.js', '*.test.cjs', '*.node-test.mjs'])
    } catch (error) {
      if (error.status !== 1) throw error
    }
    // 粗筛命中的行，逐个路径串按真正的模块引用核对（裸词 main 不会命中 'origin/main'）
    for (const line of lines) {
      const first = line.indexOf(':')
      const second = line.indexOf(':', first + 1)
      if (first < 0 || second < 0) continue
      const hit = line.slice(0, first)
      const text = line.slice(second + 1)
      for (const mention of mentions) if (mention.exact.test(text)) add(hit, mention.rank)
      if (ordered.has(hit)) continue
      const tokens = pathTokens(text)
      if (changedSources.some((file) => tokens.some((token) => tokenReferences(token, hit, file)))) add(hit, changedDirs.has(path.posix.dirname(hit)) ? RANK.sameDirectory : RANK.reference)
    }
  }

  return selectRunnableTests(ordered, sources, { root, exclude, maxFiles })
}

function selectRunnableTests(ordered, sources, { root, exclude, maxFiles }) {
  const changedModules = new Set(sources.filter((file) => /\.[cm]?tsx?$/.test(file)))
  const picked = []
  const skipped = []
  const browser = []
  for (const [file, rank] of [...ordered.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (exclude.has(file)) continue
    if (file in SLOW_TEST_FILES) { skipped.push({ file, reason: SLOW_TEST_FILES[file] }); continue }
    if (!fs.existsSync(path.join(root, file))) continue // 改动里被删掉的测试
    const source = fs.readFileSync(path.join(root, file), 'utf8')
    if (startsBrowser(source)) { browser.push(file); continue }
    const named = rank > RANK.namedImport && ordered.size > maxFiles && changedModules.size > 0 && file.endsWith('.mjs')
      && importsChangedTypeScript(file, source, changedModules, root)
    picked.push({ file, rank: named ? RANK.namedImport : rank })
  }
  const inOrder = picked.sort((a, b) => a.rank - b.rank).map((item) => item.file)
  const kept = inOrder.slice(0, maxFiles)
  return {
    vitest: kept.filter((file) => VITEST_TEST_FILE.test(file)),
    node: kept.filter((file) => NODE_TEST_FILE.test(file)),
    browser,
    skipped,
    truncated: inOrder.slice(maxFiles),
  }
}

// NODE_TEST_CONTEXT 从子进程环境里删掉（runNode 把 undefined 当删除）：钩子若被包在外层 node --test 里，子进程里的 node --test 会因它而不真跑（假绿）
const CHILD_ENV = Object.freeze({ NODE_TEST_CONTEXT: undefined })

/**
 * vitest 那一路：一个进程自己分批，每份、每批跑完各打一行。返回 { label, status, output, passed, left, unfinished, elsewhere }。
 * 进程被终止（124）时已经打出来的结论照样算数：里面有红就是红。output 只留有红的那几批——入口只截最后几十行，别让后面的绿把红顶出去。
 */
async function runVitestLane(files, run, { budgetMs, hangMs }) {
  const result = await run([BATCH_RUNNER, String(budgetMs), ...files], CHILD_ENV, { timeoutMs: hangMs, name: `${RELATED_TESTS_GATE.name}(vitest)` })
  const verdicts = new Map()
  const red = []
  let end = null
  let segment = []
  for (const line of result.output.split('\n')) {
    if (!line.startsWith(RESULT_PREFIX)) { segment.push(line); continue }
    const entry = JSON.parse(line.slice(RESULT_PREFIX.length))
    if (entry.file) verdicts.set(entry.file, entry.ok)
    else if (entry.left) end = entry
    else {
      if (!entry.ok) red.push(...segment)
      segment = []
    }
  }
  const failed = files.filter((file) => verdicts.get(file) === false)
  return {
    label: 'vitest',
    status: failed.length > 0 && result.status === 124 ? 1 : result.status,
    output: [...red, ...segment].join('\n'), // segment：最后一批之后的话（起不来的原因、被终止的说明）
    passed: files.filter((file) => verdicts.get(file)).length,
    left: end?.left ?? [],
    elsewhere: end?.elsewhere ?? [],
    unfinished: end ? [] : files.filter((file) => !verdicts.has(file)),
  }
}

/** node:test 那一路：每批一个 node 进程。 */
async function runNodeLane(files, run, { budgetMs, hangMs }) {
  const lane = { label: 'node:test', status: 0, output: '', passed: 0, left: [], elsewhere: [], unfinished: [] }
  lane.left = await runInBatches(files, NODE_BATCH_SIZE, Date.now() + budgetMs, async (batch) => {
    const result = await run([...NODE_TEST_ARGV_PREFIX, ...batch], CHILD_ENV, { timeoutMs: hangMs, name: `${RELATED_TESTS_GATE.name}(node:test)` })
    if (result.status === 0) { lane.passed += batch.length; return }
    if (result.status === 124) lane.unfinished.push(...batch)
    if (lane.status === 0 || lane.status === 124) lane.status = result.status
    lane.output += `${result.output}\n`
  })
  return lane
}

/**
 * 跑相关单测，返回一道门岗结果 { name, status, output, ms, note }。run = runNode（由入口注入，避免循环 import）。
 * budgetMs：过了就不再开新批；hangMs：只用来终止挂死的，不给就用 run 自己的单门上限。任何一路真红优先报真红；没红但没跑全 → 124，note 点名没跑的文件。
 */
export async function runRelatedTests(selection, run, { budgetMs = RELATED_BUDGET_MS, hangMs } = {}) {
  const started = Date.now()
  const limits = { budgetMs, hangMs }
  const lanes = await Promise.all([
    selection.vitest.length > 0 ? runVitestLane(selection.vitest, run, limits) : null,
    selection.node.length > 0 ? runNodeLane(selection.node, run, limits) : null,
  ].filter(Boolean))
  const notes = lanes.length === 0 ? ['没有找到相关单测（改动文件没有同名测试，也没有测试文件提到它）'] : []
  for (const lane of lanes) {
    if (lane.passed > 0) notes.push(`${lane.label} ${lane.passed} 个文件通过`)
    if (lane.left.length > 0) notes.push(`${lane.label} 到了 ${budgetMs / 1000} 秒预算，没轮到的 ${lane.left.length} 个交给云端：${lane.left.join('、')}`)
    if (lane.unfinished.length > 0) notes.push(`${lane.label} 没跑到头，没有结论的 ${lane.unfinished.length} 个：${lane.unfinished.join('、')}`)
    if (lane.elsewhere.length > 0) notes.push(`${lane.elsewhere.length} 个归别的车道跑：${lane.elsewhere.join('、')}`)
  }
  if (selection.truncated.length > 0) notes.push(`另有 ${selection.truncated.length} 个相关单测超出单次上限（${MAX_RELATED_FILES} 个）没挑进来，交给云端：${selection.truncated.join('、')}`)
  for (const item of selection.skipped) notes.push(`${item.file} 太慢没跑，CI 会跑（${item.reason}）`)
  if (selection.browser.length > 0) notes.push(browserNote(selection.browser))
  const red = lanes.filter((lane) => lane.status !== 0 && lane.status !== 124)
  const partial = lanes.some((lane) => lane.status === 124 || lane.left.length + lane.unfinished.length > 0)
  return {
    name: RELATED_TESTS_GATE.name,
    status: red[0]?.status ?? (partial ? 124 : 0),
    output: red.map((lane) => lane.output).join('\n'),
    ms: Date.now() - started,
    note: notes.join('；'),
  }
}

function browserNote(files) {
  return `${files.length} 个起浏览器的测试交给 CI（推送前并发时冷启动 vite + chromium 会撞超时）：${files.join('、')}`
}
