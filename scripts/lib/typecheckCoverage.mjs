// 「改了哪些文件会真被整库类型检查编译」——从真实的 tsconfig（TYPECHECK_PROJECTS）现算，不手写目录清单。
// 被选中 = 一定在某个 program 的根文件里；不在任何 program 里的文件（tests/ux 的 tsx、evals 非 test、packages、workers 等）
// 诚实地不选中 typecheck，而不是假装覆盖（见 scripts/pre-push-gate-table.mjs 的 TYPECHECK_NOT_COVERED）。
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { TYPECHECK_PROJECTS, TYPECHECK_SHARED_CONFIGS } from './typecheckProjects.mjs'

const defaultRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const cache = new Map()

const typescript = () => createRequire(import.meta.url)('typescript')
const relative = (root, file) => path.relative(root, file).split(path.sep).join('/')

/** 解析一份 tsconfig（和 tsc 同一个解析器）。读不了 / 解析出错 = 抛错（宁可阻断，不当没有）。 */
function parseConfig(configRel, root) {
  const ts = typescript()
  const configPath = path.join(root, configRel)
  const read = ts.readConfigFile(configPath, ts.sys.readFile)
  if (read.error) throw new Error(`读不了 ${configRel}：${ts.flattenDiagnosticMessageText(read.error.messageText, ' ')}`)
  return ts.parseJsonConfigFileContent(read.config, ts.sys, path.dirname(configPath), undefined, configPath)
}

/** 某份 tsconfig 实际展开的根文件（相对仓库根、正斜杠）。 */
export function programRootFiles(configRel, root = defaultRoot) {
  return parseConfig(configRel, root).fileNames.map((file) => relative(root, file))
}

const programCache = new Map()

/**
 * 某份 tsconfig 的 program 实际编译的**全部**仓库内文件 = 根文件（programRootFiles）+ 它们沿 import 拉进来的文件。
 * 只有根文件不够：736 个 src 文件 import electron/，改 electron/shared 会把 app 那份编坏（2026-12-05 实测 app program 含 773 个 electron/ 文件）。
 * 用 TypeScript 自己的解析（preProcessFile + resolveModuleName，同一份 compilerOptions / paths），不做类型检查；
 * 2026-12-05 对 tsconfig.app.json、electron/tsconfig.pi.json 和 `tsc --listFilesOnly` 逐个比对，一个不多一个不少（node_modules 除外）。
 * 六份合计约 3 秒（进程内缓存）。推送前按改动挑要跑哪几份 tsc 只读它（scripts/typecheck.mjs 的 typecheckJobsFor）。
 */
export function programFiles(configRel, root = defaultRoot) {
  const key = `${path.resolve(root)}::${configRel}`
  if (programCache.has(key)) return programCache.get(key)
  const ts = typescript()
  const parsed = parseConfig(configRel, root)
  const host = ts.createCompilerHost(parsed.options)
  const resolution = ts.createModuleResolutionCache(root, (file) => file, parsed.options)
  const seen = new Set()
  const queue = [...parsed.fileNames]
  const vendored = `${path.sep}node_modules${path.sep}`
  while (queue.length > 0) {
    const file = path.resolve(queue.pop())
    if (seen.has(file) || file.includes(vendored)) continue
    seen.add(file)
    let text
    try { text = fs.readFileSync(file, 'utf8') } catch { continue }
    const info = ts.preProcessFile(text, true, true)
    for (const reference of info.referencedFiles) queue.push(path.resolve(path.dirname(file), reference.fileName))
    for (const imported of info.importedFiles) {
      const resolved = ts.resolveModuleName(imported.fileName, file, parsed.options, host, resolution).resolvedModule
      if (resolved && !resolved.isExternalLibraryImport) queue.push(resolved.resolvedFileName)
    }
  }
  const files = new Set([...seen].map((file) => relative(root, file)))
  programCache.set(key, files)
  return files
}

/** 所有 program 的根文件并集 + 配置文件本身 + 公共配置（现算，进程内缓存）。 */
export function typecheckCoveredFiles(root = defaultRoot) {
  const key = path.resolve(root)
  if (!cache.has(key)) {
    const covered = new Set([...Object.values(TYPECHECK_PROJECTS), ...TYPECHECK_SHARED_CONFIGS])
    for (const config of Object.values(TYPECHECK_PROJECTS)) for (const file of programRootFiles(config, root)) covered.add(file)
    cache.set(key, covered)
  }
  return cache.get(key)
}

export function clearTypecheckCoverageCache() {
  cache.clear()
  programCache.clear()
}

/** 这些文件的存在与否会影响类型检查结果，但不是 tsc 的根文件：依赖版本、棘轮基线。 */
export const TYPECHECK_SIDE_INPUTS = Object.freeze(['package.json', 'pnpm-lock.yaml', 'scripts/test-types-baseline.json'])

export function touchesTypecheck(changedFiles, root = defaultRoot) {
  const sideInputs = new Set(TYPECHECK_SIDE_INPUTS)
  if (changedFiles.length === 0) return false
  if (changedFiles.some((file) => sideInputs.has(file))) return true
  // 任何 tsconfig*.json（含没人跑的 devlab 配置）：改了编译选项，宁可多跑一次
  if (changedFiles.some((file) => /(?:^|\/)tsconfig[^/]*\.json$/.test(file))) return true
  const covered = typecheckCoveredFiles(root)
  return changedFiles.some((file) => covered.has(file))
}
