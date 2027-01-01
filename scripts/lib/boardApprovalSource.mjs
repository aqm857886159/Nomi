import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { mergeBase } from './baseRevision.mjs'
import { gitPaths } from './gitPaths.mjs'

export function parseBoardParityBase(args = process.argv.slice(2)) {
  const explicit = parseArgs({ args, options: { base: { type: 'string' } } }).values.base
  return explicit ?? (process.env.ROOT_CAUSE_BASE_REF || undefined)
}

const APPROVAL_REFERENCE = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:issues|pull)\/[1-9]\d*\b|#[1-9]\d*\b|\bD-\d{4}-[\w-]+\b/

function boardFiles(cwd, base, filter) {
  const pattern = 'docs/design/boards/*.board.json'
  return new Set([
    ...gitPaths(['diff', '--name-only', '--no-renames', `--diff-filter=${filter}`, base, '--', pattern], { cwd }),
    ...gitPaths(['ls-files', '--others', '--exclude-standard', '--', pattern], { cwd }),
  ])
}

export const changedBoardFiles = (cwd, baseRef) => boardFiles(cwd, mergeBase(cwd, 'HEAD', baseRef), 'AM')
export const addedBoardFiles = (cwd, baseRef) => boardFiles(cwd, mergeBase(cwd, 'HEAD', baseRef), 'A')

export function checkChangedBoardApprovals({ repoRoot, baseRef, dir, records, boardNames, addedFiles }) {
  const base = mergeBase(repoRoot, 'HEAD', baseRef)
  const changed = boardFiles(repoRoot, base, 'AM')
  const added = addedFiles ?? boardFiles(repoRoot, base, 'A')
  const errors = []
  for (const file of added) {
    errors.push(`[${file}] 手填清单（board.json）已停掉，不许新增（旧日期目录也不许补新文件）：新界面直接写成组件放进 design-lab.html，批过的格就是清单`)
  }
  for (const board of boardNames) {
    if (!records.some(row => row.dir === dir && row.board === board)) errors.push(`[${board}] 缺清单 ${board}.board.json`)
  }
  for (const row of records) {
    const file = path.relative(repoRoot, row.file).split(path.sep).join('/')
    const { approver, source } = row.manifest?.approval ?? {}
    if (changed.has(file) && typeof approver === 'string' && approver.trim().startsWith('用户')
      && !(typeof source === 'string' && APPROVAL_REFERENCE.test(source))) {
      errors.push(`[${file}] 用户拍板须在 approval.source 填写 GitHub 评论、PR 或 Issue 链接，或编号（如 #2108、D-1127-new-card-default）`)
    }
  }
  return errors
}

// R12 依次找相对引用的目标，优先级沿用拍板图规则。索引由调用方按本次扫描提供。
export function resolveBoardReference(from, spec, regular) {
  if (!spec.startsWith('.')) return null
  const base = path.resolve(path.dirname(from), spec)
  const candidates = [base, ...['.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs', '.cjs'].map((ext) => base + ext), ...['index.ts', 'index.tsx', 'index.js', 'index.mjs'].map((name) => path.join(base, name)), base.replace(/\.(?:m?js|jsx)$/, '.ts'), base.replace(/\.(?:m?js|jsx)$/, '.tsx')]
  return candidates.find((candidate) => {
    if (!regular.has(candidate)) regular.set(candidate, fs.statSync(candidate, { throwIfNoEntry: false })?.isFile() ?? false)
    return regular.get(candidate)
  })
}
