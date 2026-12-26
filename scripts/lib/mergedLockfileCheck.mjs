// 合并树依赖锁文件冻结核验：防止两个并行 PR 各自修改 package.json / pnpm-lock.yaml（例如一方加到 devDependencies、
// 一方加到 dependencies）在各自旧基线上全绿，但合入后合并树违反 pnpm frozen-lockfile。
//
// 读法：
//   · 若 merge-tree 与 PR 头的 package.json、pnpm-lock.yaml 两个 blob OID 完全一致 → 直接跳过（state: 'unchanged'，零 pnpm 开销）；
//   · 一旦合并树任一文件与 PR 头不同 → 把合并树里的 package.json、pnpm-lock.yaml、可选 .npmrc 及 patches/* 解到临时目录，
//     直接调用 `pnpm install --frozen-lockfile --ignore-scripts --lockfile-only` 让 pnpm 自己判（不自写锁文件解析器）；
//   · 退出 0 → ok；明确报锁文件失配（ERR_PNPM_*LOCKFILE*）→ mismatch；pnpm 启动失败、超时、网络或其余未知错误一律 unverified（不放行）。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

import { cleanupTestTemp, makeTempDir } from '../_test-temp.mjs'

const PNPM_LOCKFILE_ARGS = Object.freeze(['install', '--frozen-lockfile', '--ignore-scripts', '--lockfile-only'])
const LOCKFILE_ERROR_RE = /\bERR_PNPM_(?:OUTDATED_LOCKFILE|NO_LOCKFILE|BROKEN_LOCKFILE|LOCKFILE_[A-Z_]+|FROZEN_LOCKFILE[A-Z_]*)\b/

const firstLine = (value) => String(value ?? '').split('\n').map((line) => line.trim()).find(Boolean) ?? ''

function summarizePnpmError(output, status) {
  const lines = String(output ?? '').split('\n').map((line) => line.trim()).filter(Boolean)
  const hit = lines.find((line) => LOCKFILE_ERROR_RE.test(line)) ?? lines[0] ?? `pnpm exit ${String(status ?? 'null')}`
  return hit.length > 240 ? `${hit.slice(0, 237)}...` : hit
}

function defaultRunPnpm(cwd) {
  const command = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm'
  return spawnSync(command, [...PNPM_LOCKFILE_ARGS], {
    cwd,
    encoding: 'utf8',
    timeout: 30_000,
    maxBuffer: 16 * 1024 * 1024,
    shell: process.platform === 'win32',
  })
}

function optionalBlobOid(git, ref, file) {
  try {
    return git(['rev-parse', '--verify', '--quiet', `${ref}:${file}`]).trim() || null
  } catch (error) {
    if (error?.status === 1) return null
    throw error
  }
}

function extractTreeFiles(git, treeOid, dir, { pkgOid, lockOid }) {
  if (pkgOid !== null) fs.writeFileSync(path.join(dir, 'package.json'), git(['cat-file', 'blob', pkgOid]))
  if (lockOid !== null) fs.writeFileSync(path.join(dir, 'pnpm-lock.yaml'), git(['cat-file', 'blob', lockOid]))
  const npmrcOid = optionalBlobOid(git, treeOid, '.npmrc')
  if (npmrcOid !== null) fs.writeFileSync(path.join(dir, '.npmrc'), git(['cat-file', 'blob', npmrcOid]))
  const patchRows = git(['ls-tree', '-r', '-z', treeOid, '--', 'patches']).split('\0').filter(Boolean)
  for (const row of patchRows) {
    const tab = row.indexOf('\t')
    if (tab < 0) continue
    const [, type, oid] = row.slice(0, tab).split(' ')
    const rel = row.slice(tab + 1)
    if (type !== 'blob' || !rel.startsWith('patches/') || rel.split('/').includes('..')) continue
    const dest = path.join(dir, rel)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.writeFileSync(dest, git(['cat-file', 'blob', oid]))
  }
}

/**
 * 核对 `git merge-tree --write-tree baseSha headSha` 的合并后依赖锁文件是否通过 pnpm 冻结校验。
 * @returns {{ ok: boolean, state: 'unchanged' | 'ok' | 'conflict' | 'mismatch' | 'unverified', line: string | null }}
 */
export function mergedLockfileCheckVerdict({ git, baseSha, headSha, treeOid: precomputedTreeOid = null, runPnpm = defaultRunPnpm }) {
  let treeOid = precomputedTreeOid
  if (!treeOid) {
    try {
      treeOid = git(['merge-tree', '--write-tree', baseSha, headSha]).split('\n')[0].trim()
    } catch (error) {
      return {
        ok: false,
        state: 'conflict',
        line: `✖ 合并树检查失败（base 与 PR 存在合并冲突，无法核对合并后依赖锁文件）：${firstLine(error?.message ?? error)}`,
      }
    }
  }

  const treePkgOid = optionalBlobOid(git, treeOid, 'package.json')
  const headPkgOid = optionalBlobOid(git, headSha, 'package.json')
  const treeLockOid = optionalBlobOid(git, treeOid, 'pnpm-lock.yaml')
  const headLockOid = optionalBlobOid(git, headSha, 'pnpm-lock.yaml')
  if (treePkgOid === headPkgOid && treeLockOid === headLockOid) {
    return { ok: true, state: 'unchanged', line: null }
  }

  const dir = makeTempDir('nomi-merged-lockfile-')
  let result
  try {
    extractTreeFiles(git, treeOid, dir, { pkgOid: treePkgOid, lockOid: treeLockOid })
    result = runPnpm(dir)
  } catch (error) {
    return {
      ok: false,
      state: 'unverified',
      line: `✖ 合并后依赖锁文件冻结核对没核成（pnpm 未能完成核对，不作通过放行）：${firstLine(error?.message ?? error)}`,
    }
  } finally {
    cleanupTestTemp(dir)
  }

  if (!result || typeof result !== 'object' || result.error || result.signal) {
    const reason = firstLine(result?.error?.message ?? result?.error ?? result?.signal ?? 'pnpm 未返回有效结果')
    return {
      ok: false,
      state: 'unverified',
      line: `✖ 合并后依赖锁文件冻结核对没核成（pnpm 未能完成核对，不作通过放行）：${reason}`,
    }
  }
  if (result.status === 0) {
    return {
      ok: true,
      state: 'ok',
      line: '✅ 合并后依赖锁文件冻结核对通过（合并树与 PR 头不同，已由 pnpm --frozen-lockfile 复核）',
    }
  }

  const output = `${result.stderr ?? ''}\n${result.stdout ?? ''}`
  const summary = summarizePnpmError(output, result.status)
  if (LOCKFILE_ERROR_RE.test(output)) {
    return {
      ok: false,
      state: 'mismatch',
      line: `✖ 合并后 package.json / pnpm-lock.yaml 冻结核对未通过（双方各自改依赖合入后失配，请合入最新 main 更新锁文件）：${summary}`,
    }
  }
  return {
    ok: false,
    state: 'unverified',
    line: `✖ 合并后依赖锁文件冻结核对没核成（pnpm 未能完成核对，不作通过放行）：${summary}`,
  }
}
