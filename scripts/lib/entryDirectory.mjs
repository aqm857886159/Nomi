// 「一条一个文件」的账本目录的读写（2026-10-07）。逃逸账本与概念登记共用这一份，不各写一份。
//
// 为什么拆成一条一个文件：两本账本原来都是一个大 JSON 数组，几乎每个修复 PR 都往数组末尾追加一条，
// 两个 PR 同时在途时先合的那个必然让另一个在 GitHub 上变成 CONFLICTING（追加永远落在同一处）。
// 记录的身份（id / subject）落到文件名上以后，新增 = 新文件，git 不会冲突；改同一条才冲突，那是真冲突。
//
// 目录形状：`<dir>/_meta.json` 放账本顶层字段（schema、分类表……），其余每个 `*.json` 是一条记录。
// 本模块只管「读出来 / 写一条」；文件名 ↔ 身份的规则、排序、字段判据都在各自账本的库里
// （scripts/escape-ledger-lib.mjs、scripts/concept-registry-lib.mjs）。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

import { gitPaths } from './gitPaths.mjs'

export const META_FILE = '_meta.json'

/** 一条记录的落盘写法：两格缩进 + 结尾换行。账本写入只走这一处，免得两种写法互相改来改去。 */
export function formatEntryJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`
}

/** 工作树里还留着拆分前的大文件 → 抛错（两本账本共用这一条）。 */
export function refuseRetiredFile(repoRoot, rel) {
  if (fs.existsSync(path.join(repoRoot, rel))) {
    throw new Error(`${rel} 已拆成一条一个文件的目录，这个旧大文件不该还在——多半是合 main 时留下了它，里面新加的条目不会进账；按拆分 PR 正文里「在途 PR 怎么跟」的补搬命令搬进目录后删掉它`)
  }
}

function parse(label, text) {
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new Error(`${label} 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`, { cause: error })
  }
}

export function assemble(label, names, readText, parseItem = parse) {
  if (!names.includes(META_FILE)) throw new Error(`${label}/${META_FILE} 不存在（账本顶层字段住在这里）`)
  const meta = parseItem(`${label}/${META_FILE}`, readText(META_FILE))
  const entries = names
    .filter((name) => name !== META_FILE && name.endsWith('.json'))
    .sort()
    .map((name) => ({ name, value: parseItem(`${label}/${name}`, readText(name)) }))
  return { meta, entries }
}

/**
 * 工作树里的账本目录 → `{ meta, entries: [{ name, value }] }`；目录不存在 → null。
 * 任一文件不是合法 JSON → 抛错并点名文件（门岗读到坏账本必须红，不能当空账本放行）。
 */
export function readEntryDirectory(absDir) {
  if (!fs.existsSync(absDir)) return null
  const names = fs.readdirSync(absDir, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name)
  return assemble(absDir, names, (name) => fs.readFileSync(path.join(absDir, name), 'utf8'))
}

/** 解析 `git cat-file --batch` 的输出：`<sha> <type> <size>\n<内容>\n`，缺失的是 `<spec> missing\n`。 */
export function parseCatFileBatch(buffer, specs, { strict = false } = {}) {
  const out = new Map()
  let offset = 0
  for (const spec of specs) {
    const newline = buffer.indexOf(0x0a, offset)
    if (newline === -1) {
      if (strict) throw new Error(`${spec} 缺少批读帧头`)
      break
    }
    const header = buffer.subarray(offset, newline).toString('utf8')
    offset = newline + 1
    if (!strict && header.endsWith(' missing')) {
      out.set(spec, null)
      continue
    }
    const [oid, type, length, extra] = header.split(' ')
    const size = Number(length)
    if (strict) {
      if (oid !== spec || !OID.test(oid)) throw new Error(`OID 不符：${spec} 收到 ${oid}`)
      if (type !== 'blob') throw new Error(`${spec} 需要 blob，收到 ${type}`)
      if (extra !== undefined || !/^(0|[1-9]\d*)$/.test(length) || !Number.isSafeInteger(size)) throw new Error(`${spec} 长度无效`)
      if (offset + size >= buffer.length) throw new Error(`${spec} 帧截断`)
      if (buffer[offset + size] !== 10) throw new Error(`${spec} 帧尾缺 LF`)
    }
    const bytes = buffer.subarray(offset, offset + size)
    out.set(spec, strict ? decode(bytes, spec) : bytes.toString('utf8'))
    offset += size + 1
  }
  if (strict && offset !== buffer.length) throw new Error('批读响应有多余字节')
  return out
}

const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
function decode(bytes, label) {
  try { return decoder.decode(bytes) } catch { throw new Error(`${label} 不是有效 UTF-8`) }
}

function gitBytes(root, args, input) {
  const result = spawnSync('git', args, { cwd: root, input, maxBuffer: 256 * 1024 * 1024 })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`git ${args[0]} 失败：${String(result.stderr)}`)
  return result.stdout
}

function readBatch(root, specs, binary, strict) {
  const bytes = binary(root, ['cat-file', '--batch'], Buffer.from(specs.join('\n') + '\n'))
  return parseCatFileBatch(bytes, specs, { strict })
}

// 已锁定的提交或裸树。保留目录和非普通项，交给各账本核对身份，不能先过滤掉别名或链接。
export function readGitTree(root, ref, binary = gitBytes) {
  if (!OID.test(ref)) throw new Error(`无效对象号 ${ref}`)
  const bytes = binary(root, ['ls-tree', '-r', '-t', '-z', '--full-tree', ref])
  const rows = new Map()
  for (const line of decode(bytes, ref).split('\0').slice(0, -1)) {
    const tab = line.indexOf('\t')
    const [mode, type, oid, extra] = line.slice(0, tab).split(' ')
    const file = line.slice(tab + 1)
    if (tab < 0 || !file || extra !== undefined || !OID.test(oid) || rows.has(file)
      || !['040000 tree', '100644 blob', '100755 blob', '120000 blob', '160000 commit'].includes(mode + ' ' + type)) {
      throw new Error(`${ref} 树条目无效或重复：${line}`)
    }
    rows.set(file, { mode, type, oid })
  }
  if (bytes.length && bytes.at(-1) !== 0) throw new Error(`${ref} 缺 NUL 结束符`)
  function read(paths) {
    if (!paths.length) return new Map()
    const ids = paths.map(file => {
      const row = rows.get(file)
      if (row?.type !== 'blob' || row.mode === '120000') throw new Error(`${file} 必须是普通文件`)
      return row.oid
    })
    const texts = readBatch(root, [...new Set(ids)], binary, true)
    return new Map(paths.map((file, index) => [file, texts.get(ids[index])]))
  }
  return { ref, rows, read }
}

/**
 * 某个提交上的账本目录（relDir 相对仓库根，正斜杠）→ 同上形状；该提交上没有这个目录 → null。
 * 路径表一次 `ls-tree`，内容一次 `cat-file --batch`（一个进程读完整个目录）。
 */
export function readEntryDirectoryAtRef(repoRoot, ref, relDir) {
  const dir = relDir.replace(/\/+$/, '')
  const verify = spawnSync('git', ['rev-parse', '--verify', `${ref}^{commit}`], { cwd: repoRoot, encoding: 'utf8' })
  if (verify.status !== 0) throw new Error(`读不到提交 ${ref}：${String(verify.stderr).trim()}`)
  const commit = verify.stdout.trim()
  const paths = gitPaths(['ls-tree', '--name-only', commit, '--', `${dir}/`], { cwd: repoRoot })
  if (paths.length === 0) return null
  const names = paths.map((file) => file.slice(dir.length + 1)).filter((name) => name && !name.includes('/'))
  const specs = names.map((name) => `${commit}:${dir}/${name}`)
  const texts = readBatch(repoRoot, specs, gitBytes, false)
  return assemble(`${ref}:${dir}`, names, (name) => texts.get(`${commit}:${dir}/${name}`) ?? '')
}
