#!/usr/bin/env node
// 不该进仓库的大文件和证据图。pre-commit 默认读 index，推送前和 Contracts 用 --diff 读 HEAD，都不读工作区。
import { isUtf8 } from 'node:buffer'
import { execFileSync } from 'node:child_process'

import { gitPaths } from './lib/gitPaths.mjs'

const binaryExtension = /\.(?:png|jpe?g|webp|gif|mp4|webm|mov|zip|gz|pdf|avif|bmp|ico|tiff)$/i

/** 仓里常规单文件红线 25 MB；官网目录 marketing/ 新增或改写单文件红线 3 MB（视频等大文件走 R2 桶 nomi-site-clips）。 */
const MAX_FILE_MB = 25
const MAX_MARKETING_FILE_MB = 3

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

/** 这次加进来或改过的文件里超过上限的（通用 25 MB + 官网 marketing/ 3 MB）。 */
function oversized(range) {
  const entries = gitPaths(['diff', '--raw', '--abbrev=40', '--no-renames', '--diff-filter=AM', ...range])
  const files = entries.flatMap((entry, i) => (entry.startsWith(':') ? [{ id: entry.split(' ')[3], file: entries[i + 1] }] : []))
  if (!files.length) return { general: [], marketing: [] }
  const sizes = execFileSync('git', ['cat-file', '--batch-check=%(objectsize)'], { input: files.map(({ id }) => `${id}\n`).join(''), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim().split('\n')
  const general = []
  const marketing = []
  files.forEach(({ file }, i) => {
    const bytes = Number(sizes[i])
    const label = `${file}（${(bytes / 1024 / 1024).toFixed(1)} MB）`
    if (file.startsWith('marketing/') && bytes > MAX_MARKETING_FILE_MB * 1024 * 1024) marketing.push(label)
    else if (bytes > MAX_FILE_MB * 1024 * 1024) general.push(label)
  })
  return { general, marketing }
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
  const big = oversized(range)
  if (big.marketing.length) {
    console.error(`官网目录（marketing/）新增或改写的单个文件不许超过 ${MAX_MARKETING_FILE_MB} MB：视频等大文件请放到 R2 桶 nomi-site-clips（走 /clips/*），在 marketing/content/site-films.json 登记并用 pnpm run site:clips -- upload-films <本机目录> 上传：`)
    for (const file of big.marketing) console.error(`  ✗ ${file}`)
    process.exitCode = 1
  }
  if (big.general.length) {
    console.error(`单个文件不许超过 ${MAX_FILE_MB} MB，放到仓库外面再引用：`)
    for (const file of big.general) console.error(`  ✗ ${file}`)
    process.exitCode = 1
  }
  if (blocked.length) {
    console.error('docs/evidence/ 禁止新增二进制文件。截图等放在 CI 产物或验收机，PR 正文附链接或哈希。')
    for (const file of blocked) console.error(`  ✗ ${file}`)
    process.exitCode = 1
  } else if (!big.general.length && !big.marketing.length) {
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
