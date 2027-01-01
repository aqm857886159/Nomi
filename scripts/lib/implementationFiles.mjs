// 按相对导入求入口用到的文件，或反向求受影响的文件。供云端分流和失败记录共用。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

const SCRIPT_FILE = /(?:^|[\s"'])(?:\.\/)?((?:scripts|tests|electron|src|evals|docs|workers)\/[^\s"']+\.[cm]?[jt]sx?)/g

/** 一道门岗由哪几份脚本判：从 package.json 的命令里读，`pnpm run x` 往里接着读。 */
export function gateFiles(name, scripts, seen = new Set()) {
  if (!scripts[name] || seen.has(name)) return []
  seen.add(name)
  return [...scripts[name].matchAll(SCRIPT_FILE)].map((match) => match[1])
    .concat([...scripts[name].matchAll(/pnpm run (\S+)/g)].flatMap((match) => gateFiles(match[1], scripts, seen)))
}

const IMPORT = /(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g
const CANDIDATE_EXTS = ['', '.mjs', '.js', '.cjs', '.mts', '.cts', '.ts', '.tsx', '.jsx', '.json', '/index.mjs', '/index.js', '/index.cjs', '/index.mts', '/index.cts', '/index.ts', '/index.tsx']
// TS 的写法：import './x.js' 实际指向 x.ts（.mjs → .mts，.cjs → .cts）
const JS_TO_TS = { '.js': ['.ts', '.tsx'], '.mjs': ['.mts'], '.cjs': ['.cts'] }

// 显式给根目录时，调用方可能在两次遍历之间补齐或移走文件。只在本次遍历内复用。
// before（可选）是一次改动之前的内容（旧路径 → 文本）：引用刚被断开、文件刚被删掉的，那条边还在图里。
function importGraph(root, before = new Map()) {
  return { root, before, imports: new Map(), resolutions: new Map() }
}
const pushGraph = importGraph(repoRoot)

export function resolveRelative(file, spec, root) {
  return resolveImport(file, spec, importGraph(root))
}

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

/** 入口脚本 + 它的相对 import 传递闭包（仓库内文件，正斜杠相对路径），离入口近的在前。 */
export function implementationFiles(entries, root) {
  const graph = root === undefined ? pushGraph : importGraph(root)
  const seen = new Set(entries)
  for (const file of seen) for (const imported of importsOf(file, graph)) seen.add(imported)
  return seen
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
