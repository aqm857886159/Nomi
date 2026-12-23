#!/usr/bin/env node
// pre-commit 默认读 index，Contracts 用 --diff 读 HEAD。两条路都不读工作区。
import { isUtf8 } from 'node:buffer'
import { execFileSync } from 'node:child_process'

import { gitPaths } from './lib/gitPaths.mjs'

const binaryExtension = /\.(?:png|jpe?g|webp|gif|mp4|webm|mov|zip|gz|pdf|avif|bmp|ico|tiff)$/i

function diffBase() {
  // CI 固定事件中的基线，避免 push 到 main 时 origin/main 已经指向 HEAD。
  const sha = process.env.EVIDENCE_BASE_REF?.trim()
  if (sha && !/^0+$/.test(sha)) return sha
  return `refs/remotes/origin/${process.env.GITHUB_BASE_REF || 'main'}`
}

function mergeHeadSha() {
  try {
    return execFileSync('git', ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null
  } catch {
    return null
  }
}

function objectId(spec) {
  try {
    return execFileSync('git', ['rev-parse', '-q', '--verify', spec], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null
  } catch {
    return null
  }
}

function checkEvidence(diff) {
  // 关闭相似度推断，重命名和复制的目标统一成为 A。范围只含证据目录，拍板图由 board-parity 管。
  const range = diff ? [`${diffBase()}...HEAD`] : ['--cached']
  const mergeHead = diff ? null : mergeHeadSha()
  const files = gitPaths(['diff', '--no-renames', '--diff-filter=A', '--name-only', ...range, '--', 'docs/evidence/']).filter((file) => {
    if (!mergeHead) return true
    const inherited = objectId(`${mergeHead}:${file}`)
    return !inherited || inherited !== objectId(`:${file}`)
  })
  const blocked = files.filter((file) => {
    if (binaryExtension.test(file)) return true
    const blob = execFileSync('git', ['cat-file', 'blob', `${diff ? 'HEAD' : ''}:${file}`], { maxBuffer: 128 * 1024 * 1024 })
    // UTF-8 也能编码 NUL 等控制字节。保留文本空白和日志中的 ANSI 转义。
    return !isUtf8(blob) || blob.some((byte) => byte < 9 || (byte > 13 && byte < 32 && byte !== 27))
  })
  if (blocked.length) {
    console.error('docs/evidence/ 禁止新增二进制文件。截图等放在 CI 产物或验收机，PR 正文附链接或哈希。')
    for (const file of blocked) console.error(`  ✗ ${file}`)
    process.exitCode = 1
  } else {
    console.log(`✓ 证据检查通过（${diff ? 'HEAD' : '暂存区'}，新增 ${files.length} 个文件）`)
  }
}

try {
  const args = process.argv.slice(2)
  if (args.length && (args.length !== 1 || args[0] !== '--diff')) throw new Error('用法：check-no-evidence-binaries.mjs [--diff]')
  checkEvidence(args.length === 1)
} catch (error) {
  console.error(`证据检查未完成：${error.message}`)
  process.exitCode = 1
}
