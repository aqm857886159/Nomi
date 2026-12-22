#!/usr/bin/env node
// 门岗：自写登记表（P0「只写我们独有的」）。路径与登记规则见 self-written-lib.mjs，容量上限在这里与可信 base 对比。
//
// 一句话：diff（merge-base..HEAD）里在 src/ 或 electron/ **新增**的代码文件，不在 domainRoots 里、
// 也没有被任何 entry 认领，就报。`enforceFrom` 之前只出警告，之后阻断合并（日期写在登记表里，由门岗读）。
//
// 另外：登记表自己的纪律（评估到期、新登记期限、最多续一次、to-replace 已替换要删）见 self-written-lib 的 validateRegistry / evaluateReviewDeadlines。
//
// 环境变量（给测试与特殊 CI 用）：
//   SELF_WRITTEN_BASE_REF   可信 base（缺省 merge-base(HEAD, origin/main)）
//   SELF_WRITTEN_TODAY      覆盖「今天」，验证警告期 / 阻断期用
//   SELF_WRITTEN_REPO_ROOT  覆盖仓库根（测试在临时 git 仓库里跑）
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { countTextLines, gitPaths, trackedFiles } from './lib/gitPaths.mjs'
import {
  SELF_WRITTEN_FILE, evaluateSelfWritten, isGatedCodeFile, isProductionCode, isTestFilePath, parseNumstatZ,
  pathMatches, selfWrittenScope, staticPrefixOf,
} from './self-written-lib.mjs'

const repoRoot = process.env.SELF_WRITTEN_REPO_ROOT
  || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const git = (args) => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim()

function resolveBase() {
  const explicit = process.env.SELF_WRITTEN_BASE_REF?.trim()
  if (explicit && !/^0+$/.test(explicit)) {
    try { git(['rev-parse', '--verify', `${explicit}^{commit}`]); return explicit } catch { /* 往下找 */ }
  }
  try { return git(['merge-base', 'HEAD', 'origin/main']) } catch { return null }
}

const LOC_FILE = 'scripts/self-written-loc-baseline.json'
function readLimit(raw) {
  const maxLoc = JSON.parse(raw)?.maxLoc
  if (!Number.isSafeInteger(maxLoc) || maxLoc < 0) throw new Error('maxLoc 必须是非负整数')
  return maxLoc
}

// capacity 由本门岗负责。首次引入时基线上确实没有该文件才免比较，读失败不能当成首次引入。
function checkCapacity(registry, base, errors, sourceFiles) {
  const maxLoc = readLimit(fs.readFileSync(path.join(repoRoot, LOC_FILE), 'utf8'))
  if (!base) throw new Error('拿不到可信 base，无法确认上限是否调大')
  if (gitPaths(['ls-tree', '--name-only', base, '--', LOC_FILE], { cwd: repoRoot }).length) {
    const previous = readLimit(git(['show', `${base}:${LOC_FILE}`]))
    if (maxLoc > previous) errors.push(`${LOC_FILE} 的 maxLoc 从 ${previous} 调大到 ${maxLoc}，只许往下调`)
  }
  const { registered, inDomain } = selfWrittenScope(registry)
  const files = sourceFiles
    .filter((file) => isProductionCode(file) && registered(file) && !inDomain(file))
  const loc = files.reduce((sum, file) => sum + countTextLines(fs.readFileSync(path.join(repoRoot, file), 'utf8')), 0)
  const summary = `登记的非领域生产源码 ${files.length} 个文件 · ${loc} 行（上限 ${maxLoc}）`
  if (loc > maxLoc) errors.push(`${summary}，超出 ${loc - maxLoc} 行，请接入现成实现或删减自写代码`)
  return summary
}

const registryPath = path.join(repoRoot, SELF_WRITTEN_FILE)
if (!fs.existsSync(registryPath)) {
  console.error(`✖ 自写登记表不存在：${SELF_WRITTEN_FILE}`)
  process.exit(1)
}
let registry
try {
  registry = JSON.parse(fs.readFileSync(registryPath, 'utf8'))
} catch (error) {
  console.error(`✖ ${SELF_WRITTEN_FILE} 解析失败：${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}

const base = resolveBase()
let added = []
let baseRegistry = null
let changedFiles = null
let modifiedFiles = []
if (base) {
  // 走 gitPaths（加 -z、按 NUL 切）：git 默认会把中文路径转义成八进制串，按行读会漏判（check:git-path-quoting）
  const names = gitPaths(['diff', '--name-only', '--diff-filter=A', '-M', base, 'HEAD', '--', 'src', 'electron'], { cwd: repoRoot })
  added = names.map((file) => {
    let content = ''
    try { content = execFileSync('git', ['show', `HEAD:${file}`], { cwd: repoRoot, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }) } catch { /* 读不到当空文件 */ }
    return { path: file, content }
  })
  // 评估到期真拦：要 base 登记表（判延期 / 新登记）与这次改动碰过的全部文件（含修改、删除）
  try { baseRegistry = JSON.parse(execFileSync('git', ['show', `${base}:${SELF_WRITTEN_FILE}`], { cwd: repoRoot, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })) } catch { baseRegistry = null }
  changedFiles = gitPaths(['diff', '--name-only', '--no-renames', base, 'HEAD'], { cwd: repoRoot })
  try {
    const rawNumstat = execFileSync(
      'git',
      ['diff', '-z', '--no-renames', '--numstat', '--diff-filter=M', base, 'HEAD', '--', 'src', 'electron'],
      { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    )
    modifiedFiles = parseNumstatZ(rawNumstat)
  } catch (error) {
    console.error(`✖ 无法统计改动行数（git diff --numstat 失败，fail-closed）：${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}

const today = process.env.SELF_WRITTEN_TODAY || new Date().toISOString().slice(0, 10)
const isDirectory = (file) => fs.statSync(path.join(repoRoot, file), { throwIfNoEntry: false })?.isDirectory() ?? false
// 词干必须命中同目录下可提交的非测试源码，忽略的产物和符号链接都不算。
const sourceFiles = trackedFiles({ cwd: repoRoot, roots: ['src', 'electron'] })
const filesByDirectory = Map.groupBy(
  sourceFiles.filter((name) => isGatedCodeFile(name) && !isTestFilePath(name)),
  path.posix.dirname,
)
function exists(file, section) {
  const prefix = staticPrefixOf(file)
  if (section !== 'domainRoots' || prefix === file.replaceAll('\\', '/')) return fs.existsSync(path.join(repoRoot, prefix))
  return filesByDirectory.get(prefix)?.some((name) =>
    pathMatches(file, name) && fs.lstatSync(path.join(repoRoot, name), { throwIfNoEntry: false })?.isFile()
  ) ?? false
}
const { errors, warnings, advisories, violations, enforcing } = evaluateSelfWritten({
  registry, added, today, exists, isDirectory, baseRegistry, changedFiles, modifiedFiles,
})
let capacity
try {
  capacity = checkCapacity(registry, base, errors, sourceFiles)
} catch (error) {
  errors.push(`${LOC_FILE} 容量检查失败：${error.message}`)
}

for (const message of warnings) console.warn(`⚠️ [警告期，${registry.enforceFrom} 起阻断] ${message}`)
for (const advisory of advisories) console.warn(advisory)
if (errors.length > 0) {
  console.error('✖ 自写登记门岗失败（P0：Nomi 自己写的只有领域本身）：')
  for (const message of errors) console.error(`  - ${message}`)
  process.exit(1)
}
console.log(`✅ 自写登记门岗：${registry.domainRoots.length} 条领域豁免 · ${registry.entries.length} 项登记 · 新增代码文件 ${added.length} 个`
  + `（${violations.length} 个未认领，${enforcing ? '已进入阻断期' : `警告期至 ${registry.enforceFrom}`}）· ${capacity}`)
