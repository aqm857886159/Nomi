// 「这个 PR 改了什么」的本地 git 取法（2026-10-24）：对 base..head 做 diff，文件表、逐文件新增行 / 删除行都从这一处出，diff 两侧的解析也在这里。
// 合并前扫描（scripts/merge-preflight.mjs）用它：base = merge-base(基线分支末端, PR head)，head = fetch 到的 PR head。
// 推送前 / CI（scripts/check-pr-judgement.mjs）和合并前扫描调同一个函数，保持同一口径。
//
// 为什么不用 GitHub 的 PR diff / 文件表接口：GitHub 给 PR diff 设了硬上限——超过 300 个文件就整个不给
// （HTTP 406「the diff exceeded the maximum number of files (300)」；#1269 改了 321 个文件，合并前扫描只能打「取不到 PR diff」）；
// 官方文档另写了整个 diff 20,000 行 / 1 MB 的上限；文件表接口（pulls/<n>/files）最多 3000 个文件。本地 git 没有这些上限。
// 口径和 GitHub 一样：PR 页面看的是三点 diff = diff(merge-base(基线, head), head)；git 文档：`git diff A...B` ≡ `git diff $(git merge-base A B) B`。
//
// 改名不做检测（--no-renames）：改名 = 旧路径 D + 新路径 A。逃逸账本靠它看见「条目文件改名 = 旧 id 消失」——旧路径以 D 进文件表，
// ledgerChanges 照常把它算成被删；不需要单独的「旧路径」字段，也就没有「漏传旧路径」这种错法。
//
// 输出格式用参数钉死，不吃本机 / 仓库的 git 配置。每一项压住的配置：
//   --src-prefix=a/ --dst-prefix=b/  diff.noprefix / diff.mnemonicPrefix / diff.srcPrefix（前缀不是 a/ b/，逐文件新增行一行都认不出）；
//   --no-color                       color.ui=always（行首多了颜色转义，新增行全丢）；
//   --no-ext-diff --no-textconv      diff.external / textconv 驱动（输出换成别的工具的格式）；
//   --no-renames                     diff.renames（文件表多出 R 记录，状态和路径对不上）；
//   --no-relative                    diff.relative（只剩当前子目录）；
//   -O/dev/null                      diff.orderFile（文件顺序变了，报告里列的前几个文件跟着变）；
//   --diff-algorithm=myers           diff.algorithm；
//   --ignore-submodules=none --submodule=short   diff.ignoreSubmodules / diff.submodule；
//   -c core.quotePath=false          非 ASCII 路径在 diff 头里被转成八进制，对不上文件表（文件表用 -z，本来就不转义）。
import { isGeneratedArtifact } from '../pr-judgement-lib.mjs'
import { countTextLines } from './gitPaths.mjs'

/** unified diff 文本 → Map(文件路径 → 该文件一侧的行文本，行首保留 diff 的「+」或「-」)。新增、删除两侧共用这一份解析。 */
function diffSideByFile(diffText, mark) {
  const header = mark.repeat(3)
  const out = new Map()
  for (const block of String(diffText || '').split(/^diff --git /m).slice(1)) {
    const lines = block.split(/\r?\n/)
    const paths = /^a\/(.+?) b\/(.+)$/.exec(lines[0] ?? '')
    if (!paths) continue
    out.set(paths[2], lines.filter((line) => line.startsWith(mark) && !line.startsWith(header)).join('\n'))
  }
  return out
}

/** unified diff 文本 → Map(文件路径 → 该文件的新增行文本)。AbortController 这类「看内容」的判据要按文件排除测试，不能整个 diff 一起扫。 */
export const addedLinesByFile = (diffText) => diffSideByFile(diffText, '+')

/** unified diff 文本 → Map(文件路径 → 该文件的删除行文本)。模型接入矩阵拿它和新增行对账：搬家、收窄 re-export 两边相抵，不算新增能力；package.json 被删的门岗命令也从这里取。 */
export const removedLinesByFile = (diffText) => diffSideByFile(diffText, '-')

export const PINNED_DIFF_ARGS = Object.freeze([
  '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '--no-relative',
  '--src-prefix=a/', '--dst-prefix=b/', '-O/dev/null', '--diff-algorithm=myers',
  '--ignore-submodules=none', '--submodule=short',
])

/** --no-renames 之下 name-status 只会出这几种状态；出别的（R / C 带相似度）= 格式没钉住，宁可失败也不拿错位的文件表去判。 */
const SINGLE_STATUS = /^[ADMTUX]$/

/**
 * git(args) → 标准输出（失败抛错）。base / head：提交号或引用。
 * 返回 { files: [{ path, status, additions, deletions, binary }]（status 是 git 的一个字母：A 新增 / D 删除 / M 修改 / T 类型变了），
 *        addedByFile: Map(路径 → 该文件的新增行), removedByFile: Map(路径 → 该文件的删除行，package.json 被删的门岗命令也从这里取) }。
 */
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'

export function prChanges({ git, base, head, contentScope }) {
  const diff = (args, paths = []) => git([
    '-c', 'core.quotePath=false',
    '-c', 'core.attributesFile=/dev/null',
    `--attr-source=${EMPTY_TREE}`,
    'diff', ...PINNED_DIFF_ARGS, ...args, base, head, '--', ...paths,
  ])
  const records = diff(['--name-status', '-z']).split('\0').filter(Boolean)
  if (records.length % 2 !== 0) throw new Error(`git diff --name-status 的输出不是「状态 + 路径」成对的（${records.length} 段）`)
  // -z 保留路径里的制表符、换行和非 ASCII 字符；--attr-source 指向空树压住 .gitattributes 的 -diff，使二进制标记只由真实字节内容决定。
  const stats = new Map()
  for (const record of diff(['--numstat', '-z']).split('\0').filter(Boolean)) {
    const row = /^(\d+|-)\t(\d+|-)\t(.+)$/s.exec(record)
    if (!row || (row[1] === '-') !== (row[2] === '-')) throw new Error('git diff --numstat 输出无效')
    const binary = row[1] === '-'
    stats.set(row[3], { additions: binary ? 0 : Number(row[1]), deletions: binary ? 0 : Number(row[2]), binary })
  }
  const files = []
  for (let i = 0; i < records.length; i += 2) {
    const status = records[i]
    if (!SINGLE_STATUS.test(status)) throw new Error(`git diff --name-status 出了预料之外的状态「${status}」（${records[i + 1]}）：格式没钉住，不拿错位的文件表去判`)
    const name = records[i + 1]
    if (!stats.has(name)) throw new Error(`git diff --numstat 缺少 ${name}`)
    let { additions, deletions, binary } = stats.get(name)
    // 防 .git/info/attributes 把文本机器产出标成 -diff：若候选机器产出被标 binary，核对真实 blob 前 8000 字节是否真含 NUL
    if (binary && status !== 'D' && isGeneratedArtifact(name.replaceAll('\\', '/'))) {
      const headBlob = git(['cat-file', 'blob', `${head}:${name}`])
      if (!headBlob.slice(0, 8000).includes('\0')) {
        binary = false
        if (status === 'A') additions = countTextLines(headBlob)
        else {
          let baseBlob
          try { baseBlob = git(['cat-file', 'blob', `${base}:${name}`]) } catch { baseBlob = '' }
          const delta = countTextLines(headBlob) - countTextLines(baseBlob)
          additions = Math.max(0, delta)
          deletions = Math.max(0, -delta)
        }
      }
    }
    files.push({ path: name, status, additions, deletions, binary })
  }
  // 正文门岗只有路由表指定的内容和 package.json 删行需要补丁；大的报告只读取计数。
  // 不传范围的调用者仍取得完整补丁。按批传 literal pathspec，路径中的 glob 也按字面匹配。
  const patches = []
  if (contentScope) {
    const scope = new RegExp(contentScope)
    const paths = files.filter(file => file.path === 'package.json' || (scope.test(file.path) && !isGeneratedArtifact(file.path.replaceAll('\\', '/')))).map(file => `:(literal)${file.path}`)
    for (let i = 0; i < paths.length; i += 128) patches.push(diff(['-U0'], paths.slice(i, i + 128)))
  } else {
    patches.push(diff(['-U0']))
  }
  const patch = patches.join('')
  return { files, addedByFile: addedLinesByFile(patch), removedByFile: removedLinesByFile(patch) }
}

const MANIFEST_RE = /(?:^|\/)package\.json$/
const NOT_SHIPPED_RE = /(?:^|\/)(?:node_modules|tests?|fixtures|__fixtures__)\//
const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']

/**
 * 这份改动新引进了哪些库：直接比两头所有 package.json 里的名字，所以升版本、挪位置天然不算。
 * 同一个 `@名字/` 早就在用的（那家早就挑过了）和 `@types/*`（跟着库走的类型声明）也不算。清单读不出来就抛错，不当成没有。
 */
export function newDependencies({ git, base, head }) {
  const namesAt = (ref) => new Set(git(['ls-tree', '-r', '-z', '--name-only', ref]).split('\0')
    .filter((file) => MANIFEST_RE.test(file) && !NOT_SHIPPED_RE.test(file))
    .flatMap((file) => {
      const manifest = JSON.parse(git(['show', `${ref}:${file}`]))
      return DEPENDENCY_FIELDS.flatMap((field) => Object.keys(manifest[field] ?? {}))
    }))
  const before = namesAt(base)
  const suppliers = new Set([...before].filter((name) => name.startsWith('@')).map((name) => name.split('/')[0]))
  return [...namesAt(head)].filter((name) => !before.has(name) && !suppliers.has(name.split('/')[0]) && !name.startsWith('@types/'))
}
