// 推送前门岗的「输入范围」声明：每道按路径选的门岗，在这里写明自己读哪些根目录、哪些扩展名、哪些固定文件；
// 它的实现依赖（相对 import，传递闭包）不手写，由 implementationFiles() 从入口脚本现读。
// 选择器（pre-push-contracts.mjs 的 selectGates）只用这份声明，不再手写路径正则——
// 10-09 复审实证：选择器与扫描器各写一份路径规则，tokens 漏了 .css 与它的依赖脚本、vocabularies 漏了 .mts / .cts。
// 谁改了扫描器的范围，就改这里；scripts/pre-push-contracts.node-test.mjs 的契约测试拿扫描器实际会读的样例路径喂选择器，漏了就红。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { declaredOwnerHomes } from './boundary-owners.mjs'
import { TEST_FILE } from './lib/scanGuardDetect.mjs'
import { touchesTypecheck } from './lib/typecheckCoverage.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const SOURCE_EXTS = ['ts', 'tsx', 'mts', 'cts']

/**
 * roots + exts：目录下该扩展名的任何文件都算输入；files：固定文件（含数据 / 基线）；entries：入口脚本，
 * 它和它的相对 import 闭包（实现依赖）也算输入；match（可选）：全仓任何位置命中该正则的路径也算输入——
 * 给「登记类核对」用：触发条件是「新增 / 改动被登记对象」，不能只是核对自己的输入。
 */
export const GATE_INPUTS = Object.freeze({
  // check-design-tokens.mjs：src 的 ts/tsx（禁用值扫描），以及 src / electron / tailwind.config.ts 的 ts tsx css mjs（color-mix 色相漂移扫描）；
  // 第 9 类（手写数字层级）还读基线 scripts/overlay-z-baseline.json（扫描器 scripts/lib/overlayZScan.mjs 在入口脚本的相对 import 闭包里）
  'check:tokens': { roots: ['src', 'electron'], exts: [...SOURCE_EXTS, 'css', 'mjs'], files: ['tailwind.config.ts', 'scripts/overlay-z-baseline.json'], entries: ['scripts/check-design-tokens.mjs'] },
  // check-vocabularies-scan.mjs：src / electron 下的 ts tsx mts cts；基线 scripts/vocabularies-baseline.json
  'check:vocabularies': { roots: ['src', 'electron'], exts: SOURCE_EXTS, files: ['scripts/vocabularies-baseline.json'], entries: ['scripts/check-vocabularies.mjs'] },
  // check-control-contract.mjs：src 下的 .tsx（不含测试）；文案存量 scripts/control-copy-baseline.json；
  // 规则七（原生 <button>）读 scripts/design-bypass-baseline.json，扫描器 scripts/lib/designBypassScan.mjs 在入口脚本的相对 import 闭包里，它还读 src/design/iconTiers.ts
  'check:controls': { roots: ['src'], exts: ['tsx'], files: ['scripts/control-copy-baseline.json', 'scripts/design-bypass-baseline.json', 'src/design/iconTiers.ts'], entries: ['scripts/check-control-contract.mjs'] },
  // check-test-temp-static.node-test.mjs + _test-temp.node-test.mjs：scripts 与 tests 下全部 JS / TS 源码（systemTempScan 按语法树扫，含 .cjs / .mts / .cts / .tsx / .jsx）；存量基线 scripts/test-temp-bypass-baseline.json
  'test:temp-helper': { roots: ['scripts', 'tests'], exts: ['mjs', 'js', 'cjs', 'ts', 'mts', 'cts', 'tsx', 'jsx'], files: ['scripts/test-temp-bypass-baseline.json'], entries: ['scripts/check-test-temp-static.node-test.mjs', 'scripts/_test-temp.node-test.mjs'] },
  // check-i18n-visible-text.mjs（check:i18n 里的整库「界面可见文案」扫描，本机 1–2 秒）：src / electron 下的 ts / tsx（含 locales 词典）+ electron 收缩基线。
  // 2026-12-17：#2020 第一轮把报错写成中文模板串，推送前只跑了 check:i18n 里「测试抄文案」一段，CI 才红
  'check:i18n-visible-text': { roots: ['src', 'electron'], exts: ['ts', 'tsx'], files: ['scripts/i18n-electron-baseline.json'], entries: ['scripts/check-i18n-visible-text.mjs'] },
  'check:desktop-strings-single-home': { roots: ['electron'], exts: ['ts', 'tsx'], entries: ['scripts/check-desktop-strings-single-home.mjs', 'scripts/check-desktop-strings-single-home.node-test.mjs'] },
  // check-root-cause-contracts.mjs（只验合同 schema + 路径，本机约 12 秒；整套连 54 条单测 > 90 秒只在 CI）：触发 = 任何根因合同改动
  // 2026-12-17：#2021 合同列了不在本次 diff 里的路径，推送前不跑、CI 判 schema 不合法
  'check:root-cause-contracts': { roots: [], exts: [], files: [], entries: ['scripts/check-root-cause-contracts.mjs'], match: /^docs\/fixes\/[^/]+\.root-cause\.json$/ },
  // check-concept-owners.mjs（只跑检查本体，本机约 4 秒；单测在 CI）：读概念登记与根因合同声明的共享边界，二者任一改动都可能让「声明了没登记」红
  // 2026-12-20：#2082 在 scripts/ 里给参数起了个和写接口同名的键，推送前没触发、CI 才红——它扫的是 scripts / src / electron 全部源码，源码变了也要跑
  // 2026-12-17：#2026 第 2 轮合同声明了 editingView / readCanvasView 两个共享边界、没登记进任何概念的 write_api，CI 红
  // 2026-12-26：原 check:boundary-owners 并入。合同声明过的主人还住在测试、工作流、配置文件里，改到那些文件也要跑；住在哪从合同现读
  'check:concept-owners': { roots: ['scripts', 'src', 'electron'], exts: [...SOURCE_EXTS, 'mjs'], files: [], entries: ['scripts/check-concept-owners.mjs'], match: /^docs\/(?:fixes\/[^/]+\.root-cause|engineering\/concept-owners\/.+)\.json$/, homes: declaredOwnerHomes(repoRoot) },
  // check-test-copy-literals.mjs：src electron scripts tests evals packages 下的测试 / 走查文件，加词典（src/i18n、electron/desktopStrings 在这些根里）
  'check:test-copy-literals': { roots: ['src', 'electron', 'scripts', 'tests', 'evals', 'packages'], exts: [...SOURCE_EXTS, 'js', 'mjs', 'cjs', 'json'], files: [], entries: ['scripts/check-test-copy-literals.mjs'] },
  // check-control-contract.test.mjs：规则红绿证明，只依赖规则脚本本身
  'test:control-contract': { roots: [], exts: [], files: [], entries: ['scripts/check-control-contract.test.mjs'] },
  // check-store-lifetime.mjs：src 下非测试的 ts / tsx（zustand store 的 declareStoreLifetime 声明与释放点）
  'check:store-lifetime': { roots: ['src'], exts: ['ts', 'tsx'], files: [], entries: ['scripts/check-store-lifetime.mjs'] },
  // check-icon-semantics.mjs：src / electron 下的 .tsx（图标用法）与词典；基线 icon-semantics-baseline.json；设计系统文档里的图标登记表
  'check:icon-semantics': { roots: ['src', 'electron'], exts: ['ts', 'tsx'], files: ['scripts/icon-semantics-baseline.json', 'scripts/design-bypass-baseline.json', 'docs/design/nomi-design-system.md'], entries: ['scripts/check-icon-semantics.mjs'] },
  'check:error-registries': { roots: ['src', 'electron'], exts: [...SOURCE_EXTS, 'js', 'jsx', 'mjs', 'cjs'], files: [], entries: ['scripts/check-error-registries.mjs'] },
  // check-error-surface.mjs：错误码词表、翻译与键映射，扫 src / electron
  'check:error-surface': { roots: ['src','electron'], exts: ['ts','tsx'], files: ['scripts/error-surface-baseline.json'], entries: ['scripts/check-error-surface.mjs'] },
  // check-heavy-path.mjs：src / electron 下非测试 ts 源
  'check:heavy-path': { roots: ['src','electron'], exts: ['ts','tsx','mts','cts'], files: ['scripts/heavy-path-baseline.json'], entries: ['scripts/check-heavy-path.mjs'] },
  // check-read-path-writes.mjs：src / electron 的 ts / tsx（AST）；反例测试 check-read-path-writes.node-test.mjs 读真实的 electron/projects/repository.ts
  'check:read-path-writes': { roots: ['src','electron'], exts: ['ts','tsx'], files: ['scripts/read-path-writes-baseline.json'], entries: ['scripts/check-read-path-writes.mjs', 'scripts/check-read-path-writes.node-test.mjs'] },
  // check-capability-lifecycle.mjs：组件 useEffect 发布 vs 非组件写入，扫 ts / tsx
  'check:capability-lifecycle': { roots: ['src','electron'], exts: ['ts','tsx'], files: [], entries: ['scripts/check-capability-lifecycle.mjs'] },
  // check-no-default-overwrite.mjs：src / electron / workers 的 ts / tsx（AST）
  'check:no-default-overwrite': { roots: ['src','electron','workers'], exts: ['ts','tsx'], files: ['scripts/no-default-overwrite-baseline.json'], entries: ['scripts/check-no-default-overwrite.mjs'] },
  // check-media-import-owner.mjs：媒体导入口的唯一 owner，扫 electron / src
  'check:media-import-owner': { roots: ['electron','src'], exts: ['ts','tsx'], files: ['scripts/media-import-owner-baseline.json'], entries: ['scripts/check-media-import-owner.mjs'] },
  // check-storyboard-owner.mjs：src/workbench 下的 ts / tsx（谁直接读 shot.params），2026-10-10 修好 Windows 路径后接入
  'check:storyboard-owner': { roots: ['src/workbench'], exts: ['ts','tsx'], files: [], entries: ['scripts/check-storyboard-owner.mjs'] },
  // 原 check:spend-receipt（只认 mcpGateConfirmation.ts 里字面的 confirmed: true）2026-11-21 删，由付费批准一个家的扫描接手：
  // scripts/concept-owners-approval.node-test.mjs 登记在 pre-push-scan-guards.mjs 的 SCAN_GUARDS，src / electron 任何改动都触发（原来只认三个固定文件）。
  // check-dangling-tokens.mjs：src 的 css token 定义与 ts / tsx 里的引用
  'check:dangling-tokens': { roots: ['src'], exts: ['css','ts','tsx'], files: ['tailwind.config.ts'], entries: ['scripts/check-dangling-tokens.mjs'] },
  // check-dangling-tailwind.mjs：tailwind.config.ts 的键 vs src 里的类名
  'check:dangling-tailwind': { roots: ['src'], exts: ['css','ts','tsx'], files: ['tailwind.config.ts','scripts/dangling-tailwind-baseline.json'], entries: ['scripts/check-dangling-tailwind.mjs'] },
  // check-walkthroughs.mjs：tests/ux（含 g1）的走查质量 + src 的 ts / tsx / css（比对类名是否存在）
  'check:walkthroughs': { roots: ['tests/ux','src'], exts: ['mjs','js','ts','tsx','css','json'], files: ['scripts/walkthrough-baseline.json'], entries: ['scripts/check-walkthroughs.mjs'] },
  // check-design-lab.mjs --mirrors-only：实验室注册表 / 基线 / 陈列格 mirrors 行号（任何 src 文件挪了位置都可能让行号越界），3 秒级
  'check:design-lab-mirrors': { roots: ['src', 'tests/ux/design-lab'], exts: ['ts', 'tsx', 'json', 'png', 'mjs'], files: ['docs/design/nomi-design-system.md'], entries: ['scripts/check-design-lab.mjs'] },
  // export-site-data.mts --check（官网数据过期核对，单跑约 2 秒）：官网数据从技能目录（skills/**，含 SKILL.md 与封面）、提示词库种子、表达包与其配图（public/）、
  // 模型档案 / 目录种子（入口的相对 import 闭包，实际 build:site 读什么这里就认什么）导出，写进 marketing/data/site-data.json 与 site-media.json 及派生图片；
  // 改了任一源头没重跑 build:site，CI 的 check:site 才红（2026-12-14 #1922 改了两份 SKILL.md、推送前全绿、CI Contracts 红）
  'check:site-data': { roots: ['skills', 'public', 'marketing/assets/library'], exts: ['md', 'txt', 'png', 'svg', 'jpg', 'jpeg', 'webp', 'gif'], files: ['electron/promptLibrary/promptLibrarySeed.json', 'electron/promptLibrary/builtinExpressionPack.json', 'marketing/data/site-data.json', 'marketing/data/site-media.json'], entries: ['scripts/site/export-site-data.mts'] },
  // pre-push-structure.node-test.mjs：钩子自己的契约 / 结构用例。它还静态扫 scripts/ 的直接 kill 例外，所以 scripts 下任一源文件变化都要重跑；pre-push-tracked-scan.node-test.mjs 从门表推导推送前脚本、守 readdirSync 冻结基线，同一组输入。
  'test:pre-push-structure': { roots: ['scripts'], exts: ['mjs', 'cjs', 'js', 'ts', 'mts', 'cts'], files: ['package.json', 'scripts/git-hooks.json', 'scripts/install-git-hooks.cjs'], entries: ['scripts/pre-push-structure.node-test.mjs', 'scripts/pre-push-tracked-scan.node-test.mjs'] },
  // check-scan-guard-census.mjs：扫描型守卫登记核对。被登记对象 = 全仓任何位置的测试文件（识别器认的 TEST_FILE：*.test.* / *.node-test.*，新增、改名、删除都算），
  // 所以用 match 全仓触发；package.json（gates:contracts 的门命令文本是核对的输入）与登记表（entries 闭包里的 pre-push-scan-guards.mjs）也算
  'check:scan-guard-census': { roots: [], exts: [], files: ['package.json'], entries: ['scripts/check-scan-guard-census.mjs'], match: TEST_FILE },
  // electron/quitLifecycleGuard.test.ts：用仓库的 eslint 配置去 lint 反例，所以 eslint 配置与 electron 下的代码都算输入
  'test:quit-lifecycle-guard': { roots: ['electron'], exts: SOURCE_EXTS, files: ['eslint.config.mjs'], entries: ['electron/quitLifecycleGuard.test.ts'] },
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

/** 输入范围不手写、从真实正本现算的门岗：typecheck 取自 TYPECHECK_PROJECTS 指向的 tsconfig 实际展开的根文件（scripts/lib/typecheckCoverage.mjs）。 */
export const DERIVED_INPUT_GATES = Object.freeze(['typecheck'])

/** 某道门岗的选择器：改动里有任何一个文件落在它的输入范围里就选中。 */
export function touchesGateInputs(name, changedFiles, root) {
  if (name === 'typecheck') {
    // typecheck 自己的入口脚本及其 import 闭包（typecheck.mjs / check-test-types.mjs / lib/typecheckProjects.mjs）：改了它们 CI 会红，必须选中
    const impl = implementationFiles(['scripts/typecheck.mjs', 'scripts/check-test-types.mjs'], root)
    const normalized = changedFiles.map((file) => file.split(path.win32.sep).join('/'))
    return touchesTypecheck(normalized, root ?? repoRoot) || normalized.some((file) => impl.has(file))
  }
  const input = GATE_INPUTS[name]
  if (!input) throw new Error(`没有登记输入范围的门岗：${name}`)
  const impl = implementationFiles(input.entries, root)
  const fixed = new Set(input.files)
  return changedFiles.map((file) => file.split(path.win32.sep).join('/')).some((file) => {
    if (fixed.has(file) || impl.has(file)) return true
    if (input.match?.test(file) || input.homes?.test(file)) return true
    const ext = path.posix.extname(file).slice(1)
    return input.exts.includes(ext) && input.roots.some((dir) => file.startsWith(`${dir}/`))
  })
}
