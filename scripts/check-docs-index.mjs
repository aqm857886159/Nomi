#!/usr/bin/env node
/**
 * 文档索引棘轮：方案文档与教训文档必须被 docs/README.md 或 docs 树中的某个 INDEX.md 链接。
 *
 * baseline 记录具体文件路径，不记裸数字。裸数字会允许“收录一篇旧文档，同时新增一篇
 * 失联文档”蒙混过关；具体身份才能保证历史债只减不增。
 *
 * docs/lessons 一并纳管（2026-09-02）：教训库的入口就是 INDEX.md，孤儿教训文件等于不存在
 * ——没人会去 grep 一条自己不知道存在的坑。这条罩着的是纪律「新增一条就挂号」。
 *
 * 扫描本身住在 `scripts/docs-index-lib.mjs`（2026-09-05 抽出）：main 上的自动补齐脚本
 * 要用同一份判据决定「把哪篇写进索引」，两处各写一份链接解析必然漂成两套语义。
 * 本文件只负责棘轮基线与红绿——判断逻辑没变。
 *
 * 同一道门里还有一条不走基线的判据（2026-11-14）：全仓 markdown 里 `![](相对路径)` 指向的文件必须存在，基线 0——
 * 证据目录要整体搬出仓库，嵌图指向搬走的文件就是死图。判据实现在 docs-index-lib 的 findDeadImageEmbeds。
 *
 * 在 `gates:contracts` 里本门岗是 **advisory**（失败只出 warning 注解，不阻断）：
 * 补齐由 `.github/workflows/docs-autosync.yml` 在 main 上自动做掉。直接运行本脚本
 * 仍然 fail-closed（退出码 1），autosync 用的就是这个语义来验证补齐成功。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { findDeadImageEmbeds, listTrackedMarkdown, scanDocumentIndex, toRepoRelative, validateArchitectureAnchors } from './docs-index-lib.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const baselinePath = path.join(repoRoot, 'scripts', 'docs-index-baseline.json')

function relative(file) {
  return toRepoRelative(repoRoot, file)
}

function readBaseline() {
  if (!fs.existsSync(baselinePath)) return null
  const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'))
  const list = baseline.unindexedDocuments
  if (!Array.isArray(list) || list.some((value) => typeof value !== 'string')) {
    console.error(`✖ ${relative(baselinePath)} 的 unindexedDocuments 必须是文件路径字符串数组`)
    process.exit(1)
  }
  const duplicates = list.filter((value, index) => list.indexOf(value) !== index)
  if (duplicates.length > 0) {
    console.error(`✖ 基线里有重复路径：${[...new Set(duplicates)].join(', ')}`)
    process.exit(1)
  }
  return list
}

function writeBaseline(paths) {
  const baseline = {
    _comment: [
      '文档索引棘轮基线：只减不增。',
      '扫描 docs/plan/**/*.md、docs/superpowers/plans/**/*.md 与 docs/lessons/**/*.md。',
      '身份使用仓库相对路径；新增未收录文档必须进索引，不能追加到本数组。',
    ],
    unindexedDocuments: paths,
  }
  fs.writeFileSync(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`)
}

const deadImages = findDeadImageEmbeds(repoRoot, listTrackedMarkdown(repoRoot))
if (deadImages.length > 0) {
  console.error(`✖ ${deadImages.length} 处文档嵌图指向不存在的文件（基线 0）`)
  for (const { doc, target } of deadImages) console.error(`  ${doc} → ${target}`)
  console.error('  → 改成图片真实所在的相对路径；图确实没了就删掉这行嵌图')
  process.exit(1)
}

const archAnchors = validateArchitectureAnchors(repoRoot)
if (archAnchors.errors.length > 0) {
  console.error(`✖ docs/ARCHITECTURE-NOW.md 锚点检查失败（${archAnchors.errors.length} 处）：`)
  for (const message of archAnchors.errors) console.error(`  ${message}`)
  process.exit(1)
}

const { documents, indexed, unindexed } = scanDocumentIndex(repoRoot)

const updateBaseline = process.argv.includes('--update-baseline')
const allowedList = readBaseline()
if (allowedList === null) {
  if (!updateBaseline) {
    console.error(`✖ 缺少 ${relative(baselinePath)}；先核对实扫结果，再用 --update-baseline 初始化存量`)
    process.exit(1)
  }
  writeBaseline(unindexed)
  console.log(`✅ 已初始化文档索引基线：${unindexed.length} 篇未收录存量`)
  process.exit(0)
}

const allowed = new Set(allowedList)
const added = unindexed.filter((file) => !allowed.has(file))
const removed = allowedList.filter((file) => !unindexed.includes(file))

if (updateBaseline) {
  if (added.length > 0) {
    console.error(`✖ 拒绝抬高基线：仍有 ${added.length} 篇新增未收录方案；先把它们写进索引`)
    for (const file of added) console.error(`  ${file}`)
    process.exit(1)
  }
  writeBaseline(allowedList.filter((file) => unindexed.includes(file)))
  console.log(`✅ 已下调文档索引基线：${allowedList.length} → ${allowedList.length - removed.length}`)
  process.exit(0)
}

console.log(
  `文档索引覆盖：${documents.length} 篇方案；${indexed.size} 篇已收录；${unindexed.length} 篇未收录（基线 ${allowedList.length}）`,
)

if (added.length > 0) {
  console.error(`✖ 文档索引回归：${added.length} 篇新增未收录方案`)
  for (const file of added) console.error(`  ${file}`)
  console.error('  → 在 docs/README.md 或某个 docs/**/INDEX.md 中用 Markdown 链接收录，不能抬高 baseline')
  process.exit(1)
}

if (removed.length > 0) {
  console.log(`↓ 存量减少 ${removed.length} 篇；请从 baseline 删除这些路径锁定战果：`)
  for (const file of removed) console.log(`  ${file}`)
}

console.log('✅ 文档索引棘轮通过（只减不增）')
