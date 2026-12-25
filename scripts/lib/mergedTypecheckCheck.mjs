// 合并树全量类型检查核验：防止两个并行 PR 各自在旧基线上全绿，但合入后跨文件签名/类型失配把 main 打红
// （如 #1393 × #1387、#2184 × #2181）。
//
// 读法：
//   · 先算 `git merge-tree --write-tree baseSha headSha`；有冲突 → conflict；
//   · 快路径 1：合并树等于 PR 头树（PR 已基于最新 base）→ unchanged（零开销）；
//   · 快路径 2：forkSha..baseSha 未碰任何编译源码 / tsconfig / 依赖或基线输入 / program 引用的 JSON → unchanged（零开销）；
//   · 否则校验 root 存在 node_modules、且合并树的 package.json / pnpm-lock.yaml 与 root 检出逐字节一致
//     （否则软链过去的 node_modules 可能过期，一律 unverified 不放行）；
//   · 将合并树经 `git archive` 解到临时目录，软链 root 的 node_modules，执行 `<tmpDir>/scripts/typecheck.mjs`
//     （清空 NOMI_TYPECHECK_PATHS，跑全 5 份检查含 check:test-types），finally 摘软链并清理临时目录。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

import { cleanupTestTemp, makeTempDir } from '../_test-temp.mjs'
import { TYPECHECK_SIDE_INPUTS, programFiles } from './typecheckCoverage.mjs'
import { TYPECHECK_PROJECTS, TYPECHECK_SHARED_CONFIGS } from './typecheckProjects.mjs'

const DEPENDENCY_FILES = Object.freeze(['package.json', 'pnpm-lock.yaml'])
const ALWAYS_TRIGGER_FILES = new Set([
  ...TYPECHECK_SIDE_INPUTS,
  ...TYPECHECK_SHARED_CONFIGS,
  ...Object.values(TYPECHECK_PROJECTS),
])
const TSCONFIG_RE = /(?:^|\/)tsconfig[^/]*\.json$/
const COMPILED_CODE_RE = /\.[cm]?[jt]sx?$/
const TYPECHECK_FAILURE_RE = /类型检查未通过|\berror TS\d+:/
const TYPECHECK_SCRIPT_REL = 'scripts/typecheck.mjs'
const TYPECHECK_TIMEOUT_MS = 300_000
const UNTAR_TIMEOUT_MS = 60_000

const firstLine = (value) => String(value ?? '').split('\n').map((line) => line.trim()).find(Boolean) ?? ''

function summarizeTypecheckError(output, status) {
  const lines = String(output ?? '').split('\n').map((line) => line.trim()).filter(Boolean)
  const hit = lines.find((line) => /\berror TS\d+:/.test(line))
    ?? lines.find((line) => line.includes('类型检查未通过'))
    ?? lines[0]
    ?? `typecheck exit ${String(status ?? 'null')}`
  return hit.length > 240 ? `${hit.slice(0, 237)}...` : hit
}

function optionalBlobOid(git, ref, file) {
  try {
    return git(['rev-parse', '--verify', '--quiet', `${ref}:${file}`]).trim() || null
  } catch (error) {
    if (error?.status === 1) return null
    throw error
  }
}

function checkoutBlobOid(git, root, file) {
  const abs = path.join(root, file)
  let stat
  try {
    stat = fs.lstatSync(abs)
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
  if (!stat.isFile()) return 'non-file'
  return git(['hash-object', '--', abs]).trim() || null
}

function hasPathEntry(target) {
  try {
    fs.lstatSync(target)
    return true
  } catch (error) {
    if (error?.code === 'ENOENT') return false
    throw error
  }
}

function removeSymlinkIfPresent(linkPath) {
  try {
    if (fs.lstatSync(linkPath).isSymbolicLink()) fs.unlinkSync(linkPath)
  } catch {
    // best-effort unlink before cleanupTestTemp
  }
}

function defaultRunTypecheck(cwd) {
  const env = { ...process.env }
  delete env.NOMI_TYPECHECK_PATHS
  return spawnSync(process.execPath, [path.join(cwd, TYPECHECK_SCRIPT_REL)], {
    cwd,
    env,
    encoding: 'utf8',
    timeout: TYPECHECK_TIMEOUT_MS,
    maxBuffer: 16 * 1024 * 1024,
  })
}

function findTypecheckTriggerFile(changedFiles, root) {
  if (changedFiles.length === 0) return null
  const direct = changedFiles.find((file) => (
    ALWAYS_TRIGGER_FILES.has(file)
    || TSCONFIG_RE.test(file)
    || COMPILED_CODE_RE.test(file)
  ))
  if (direct) return direct

  const jsonFiles = changedFiles.filter((file) => file.endsWith('.json'))
  if (jsonFiles.length === 0) return null

  // 源码目录里的 JSON 可能被合并树新增 import，保守触发；其余 JSON 只在任一真实 TS program 引进时触发。
  const sourceJson = jsonFiles.find((file) => file.startsWith('src/') || file.startsWith('electron/'))
  if (sourceJson) return sourceJson

  const existingConfigs = Object.values(TYPECHECK_PROJECTS).filter((config) => fs.existsSync(path.join(root, config)))
  if (existingConfigs.length === 0) return null

  for (const config of existingConfigs) {
    const files = programFiles(config, root)
    const hit = jsonFiles.find((file) => files.has(file))
    if (hit) return hit
  }
  return null
}

function resolveRootNodeModules(root) {
  const candidate = path.join(root, 'node_modules')
  try {
    const resolved = fs.realpathSync(candidate)
    if (!fs.statSync(resolved).isDirectory()) return null
    return resolved
  } catch {
    return null
  }
}

function materializeTree(git, treeOid, dir, rootNodeModules) {
  const tarPath = path.join(dir, '.nomi-merged-tree.tar')
  git(['archive', '--format=tar', '-o', tarPath, treeOid])
  const untar = spawnSync('tar', ['-xf', tarPath, '-C', dir], {
    encoding: 'utf8',
    timeout: UNTAR_TIMEOUT_MS,
    maxBuffer: 16 * 1024 * 1024,
  })
  try {
    fs.unlinkSync(tarPath)
  } catch {
    // 临时目录会在 finally 整体清理
  }
  if (untar.error || untar.signal || untar.status !== 0) {
    const reason = firstLine(untar.error?.message ?? untar.signal ?? untar.stderr ?? `tar exit ${String(untar.status ?? 'null')}`)
    throw new Error(`解包合并树失败：${reason}`)
  }
  const destNodeModules = path.join(dir, 'node_modules')
  if (hasPathEntry(destNodeModules)) {
    throw new Error('合并树已包含 node_modules，无法挂载本地依赖目录')
  }
  fs.symlinkSync(rootNodeModules, destNodeModules, process.platform === 'win32' ? 'junction' : 'dir')
  return destNodeModules
}

/**
 * 核对 `git merge-tree --write-tree baseSha headSha` 的合并树是否通过全量类型检查（5 份含 check:test-types）。
 * @returns {{ ok: boolean, state: 'unchanged' | 'ok' | 'conflict' | 'failed' | 'unverified', reason?: string, line: string | null }}
 */
export function mergedTypecheckCheckVerdict({ git, baseSha, headSha, root, runTypecheck = defaultRunTypecheck }) {
  let treeOid
  try {
    treeOid = git(['merge-tree', '--write-tree', baseSha, headSha]).split('\n')[0].trim()
  } catch (error) {
    return {
      ok: false,
      state: 'conflict',
      line: `✖ 合并树检查失败（base 与 PR 存在合并冲突，无法核对合并后全量类型检查）：${firstLine(error?.message ?? error)}`,
    }
  }

  const headTreeOid = git(['rev-parse', '--verify', `${headSha}^{tree}`]).trim()
  if (treeOid === headTreeOid) {
    return { ok: true, state: 'unchanged', reason: 'head already on base', line: null }
  }

  const forkSha = git(['merge-base', baseSha, headSha]).trim()
  const baseChanged = git(['diff-tree', '--no-commit-id', '-r', '--no-renames', '--name-only', '-z', forkSha, baseSha])
    .split('\0')
    .filter(Boolean)

  let triggerFile
  try {
    triggerFile = findTypecheckTriggerFile(baseChanged, root)
  } catch (error) {
    return {
      ok: false,
      state: 'unverified',
      line: `✖ 合并后全量类型检查没核成（无法判断基线改动是否影响类型检查，不作通过放行）：${firstLine(error?.message ?? error)}`,
    }
  }
  if (!triggerFile) {
    return { ok: true, state: 'unchanged', reason: 'base touched no typecheck inputs', line: null }
  }

  const rootNodeModules = resolveRootNodeModules(root)
  if (!rootNodeModules) {
    return {
      ok: false,
      state: 'unverified',
      line: `✖ 合并后全量类型检查没核成（基线改了 ${triggerFile}，但本机检出缺少 node_modules，不作通过放行）`,
    }
  }

  for (const depFile of DEPENDENCY_FILES) {
    const mergedOid = optionalBlobOid(git, treeOid, depFile)
    const localOid = checkoutBlobOid(git, root, depFile)
    if (mergedOid !== localOid) {
      return {
        ok: false,
        state: 'unverified',
        line: `✖ 合并后全量类型检查没核成（合并树的 ${depFile} 与本机检出不一致，symlink 的 node_modules 可能过期，不作通过放行；请切到依赖一致的工作树并执行 pnpm install 后重跑）`,
      }
    }
  }

  if (optionalBlobOid(git, treeOid, TYPECHECK_SCRIPT_REL) === null) {
    return {
      ok: false,
      state: 'unverified',
      line: `✖ 合并后全量类型检查没核成（合并树缺少 ${TYPECHECK_SCRIPT_REL}，不作通过放行）`,
    }
  }

  const dir = makeTempDir('nomi-merged-typecheck-')
  let nodeModulesLink = null
  let result
  try {
    nodeModulesLink = materializeTree(git, treeOid, dir, rootNodeModules)
    result = runTypecheck(dir)
  } catch (error) {
    return {
      ok: false,
      state: 'unverified',
      line: `✖ 合并后全量类型检查没核成（未能完成核对，不作通过放行）：${firstLine(error?.message ?? error)}`,
    }
  } finally {
    if (nodeModulesLink) removeSymlinkIfPresent(nodeModulesLink)
    cleanupTestTemp(dir)
  }

  if (!result || typeof result !== 'object' || result.error || result.signal) {
    const reason = firstLine(result?.error?.message ?? result?.error ?? result?.signal ?? 'typecheck 未返回有效结果')
    return {
      ok: false,
      state: 'unverified',
      line: `✖ 合并后全量类型检查没核成（未能完成核对，不作通过放行）：${reason}`,
    }
  }
  if (result.status === 0) {
    return {
      ok: true,
      state: 'ok',
      line: `✅ 合并后全量类型检查通过（基线改了 ${triggerFile}，已在合并树跑完 5 份检查）`,
    }
  }

  const output = `${result.stderr ?? ''}\n${result.stdout ?? ''}`
  const summary = summarizeTypecheckError(output, result.status)
  if (TYPECHECK_FAILURE_RE.test(output)) {
    return {
      ok: false,
      state: 'failed',
      line: `✖ 合并后全量类型检查未通过（基线改了 ${triggerFile}，请先合入最新 main 修复类型错误）：${summary}`,
    }
  }
  return {
    ok: false,
    state: 'unverified',
    line: `✖ 合并后全量类型检查没核成（未能完成核对，不作通过放行）：${summary}`,
  }
}
