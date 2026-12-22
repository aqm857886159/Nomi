import path from 'node:path'
import { parseArgs } from 'node:util'
import { gitPaths } from './gitPaths.mjs'

export function parseBoardParityBase(args = process.argv.slice(2)) {
  return parseArgs({ args, options: { base: { type: 'string' } } }).values.base
}

const APPROVAL_REFERENCE = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:issues|pull)\/[1-9]\d*\b|#[1-9]\d*\b|\bD-\d{4}-[\w-]+\b/

export function changedBoardFiles(cwd, baseRef) {
  const pattern = 'docs/design/boards/*.board.json'
  return new Set([
    ...gitPaths(['diff', '--name-only', '--no-renames', '--diff-filter=AM', '--merge-base', baseRef, '--', pattern], { cwd }),
    ...gitPaths(['ls-files', '--others', '--exclude-standard', '--', pattern], { cwd }),
  ])
}

export function checkChangedBoardApprovals({ repoRoot, baseRef, dir, records, boardNames }) {
  const changed = changedBoardFiles(repoRoot, baseRef)
  const errors = []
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
