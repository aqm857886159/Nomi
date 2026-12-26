// 根因合同住在哪、叫什么。近的平铺在 docs/fixes/，旧的整月收进 docs/fixes/archive/<年-月>/。
// 名字只有一个：docs/fixes/<文件名>，归档也不改名。冻结账、归属账、复发引用、历史哈希都按名字认，所以搬家一处都不用跟着改；
// 只有要打开文件的人才用实际路径。位置的写法只在这里，别处不再各写一条正则。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

export const CONTRACTS_DIR = 'docs/fixes'
const CONTRACT_FILE = /^docs\/fixes\/(?:archive\/(\d{4}-\d{2})\/)?([^/]+\.root-cause\.json)$/

/** 仓库路径 → 合同的名字；不是根因合同就是 null。 */
export function contractName(file) {
  const match = CONTRACT_FILE.exec(file)
  return match && `${CONTRACTS_DIR}/${match[2]}`
}

/** 一批仓库路径 → Map(名字 → 实际路径)，按名字排好。放错地方、或一份合同有两处：点名报错，不替人挑一份。 */
export function contractPaths(files) {
  const found = new Map()
  for (const file of files) {
    if (!file.startsWith(`${CONTRACTS_DIR}/`) || !file.endsWith('.root-cause.json')) continue
    const [, month, base] = CONTRACT_FILE.exec(file) ?? []
    if (!base || (month && !base.startsWith(`${month}-`))) {
      throw new Error(`根因合同放错了地方：${file}。只能直接放在 ${CONTRACTS_DIR}/，或收进和它日期同月的 ${CONTRACTS_DIR}/archive/<年-月>/`)
    }
    const name = `${CONTRACTS_DIR}/${base}`
    if (found.has(name)) throw new Error(`同一份根因合同有两处，留一处：${found.get(name)}、${file}`)
    found.set(name, file)
  }
  return new Map([...found].sort(([left], [right]) => (left < right ? -1 : 1)))
}

/** 磁盘上的全部合同（没有 docs/fixes 就是空）。要按 git 口径列文件的检查，自己列好了交给 contractPaths。 */
export function contractsOnDisk(root) {
  const dir = path.join(root, CONTRACTS_DIR)
  const names = fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }) : []
  return contractPaths(names.map((name) => `${CONTRACTS_DIR}/${String(name).split(path.sep).join('/')}`))
}

/** 按位置打开合同的地方：文档链接、概念登记的说明、审计名单、逃逸账本。别处（账、合同自己）记的是名字，归档不用改。 */
const LINK_HOMES = ['*.md', ':(glob)docs/engineering/concept-owners/**/*.json', ':(glob)docs/audit/*.json', ':(glob)tests/ux/full-walk/escapeLedger/*.json']

/** 合同已经归档、引用还写着旧位置的 → [{ file, line, link: 原来写的, at: 合同现在的位置 }]。相对链接（../fixes/…、同目录的 ](…)）也算。 */
export function staleLinks({ root, contractFiles }) {
  if ([...contractFiles].every(([name, at]) => name === at)) return []
  const { status, stdout, stderr } = spawnSync('git', ['grep', '-z', '-n', '-o', '-I', '--untracked', '-E', '(fixes/|\\]\\()[A-Za-z0-9._-]+\\.root-cause\\.json', '--', ...LINK_HOMES], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (status !== 0 && status !== 1) throw new Error(`git grep 失败：${stderr}`)
  return stdout.split('\n').filter(Boolean).flatMap((row) => {
    const [file, line, link] = row.split('\0')
    const name = `${CONTRACTS_DIR}/${link.replace(/^(?:fixes\/|\]\()/, '')}`
    const at = contractFiles.get(name)
    return at && at !== name ? [{ file, line: Number(line), link, at }] : []
  })
}

/** base..head 里原样搬了家的合同（名字、内容都没变）→ 新位置的集合。文件表故意不认改名（lib/prChanges.mjs），所以单独问一次 git。 */
export function movedContracts(git, base, head) {
  const fields = git(['diff', '-z', '--name-status', '-M100%', '--diff-filter=R', base, head, '--', CONTRACTS_DIR]).split('\0')
  const moved = new Set()
  for (let i = 0; i + 2 < fields.length; i += 3) {
    const [from, to] = [fields[i + 1], fields[i + 2]]
    if (contractName(from) && contractName(from) === contractName(to)) moved.add(to)
  }
  return moved
}
