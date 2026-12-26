#!/usr/bin/env node
// 根因合同声明了一个共享边界、概念登记里还没有它：在提交这一步认出主人、把那一行写好，跟着这次提交一起进。
// 「算不算没登记」只有 concept-owners-lib 的 evaluateContracts 一处判（check:concept-owners 用的也是它），这里只管补。
//
//   提交钩子               看这次放进提交的合同（动了登记或归属账就看全部）；补好的文件一并放进去，补了哪行打印出来
//   node scripts/register-boundaries.mjs                                 看全部合同
//   node scripts/register-boundaries.mjs '<文件>#<符号>' --to <subject>   认不出时你来答：它归这件事
//   node scripts/register-boundaries.mjs '<文件>#<符号>' --new            认不出时你来答：它是一件新的事
//
// 只在有把握时自己写（拿 2026-11-26 到 12-17 的 27 次红倒回去量的）：
//   · 这个文件还没有任何登记 → 合同自己的话就是登记：一份合同里没人认的边界合成一件事；
//   · 这个文件只有一件登记过的事，而且主人就住在这个文件 → 给它加一行。
//   文件里有别的事、主人却不在这里，倒回去看对错各半，所以不猜，让人答一句。
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import * as owners from './boundary-owners.mjs'
import { gitPaths } from './lib/gitPaths.mjs'

const CONTRACT = /^docs\/fixes\/.+\.root-cause\.json$/
/** 这两样一动，早先合同里的边界也可能对不上了，要把全部合同对一遍。 */
const touchesRegistry = (file) => file === owners.LEDGER_PATH || /^docs\/engineering\/concept-owners\/.+\.json$/.test(file)
const keyOf = (entry) => `${entry.path}#${entry.symbol}`
const kebab = (symbol) => symbol.replace(/([a-z0-9])([A-Z])|([A-Z]+)([A-Z][a-z])/g, '$1$3-$2$4').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase()
const firstSentence = (text) => String(text ?? '').trim().split(/(?<=[^\s])(?:[。；;]|\.(?=\s|$))/)[0].trim()

/** 新登记的分类抄谁：同一层目录里登记得最多的那一类，这层没有就往上一层找。 */
function neighbourOf(file, concepts) {
  for (let dir = path.posix.dirname(file); ; dir = path.posix.dirname(dir)) {
    const groups = new Map()
    for (const concept of concepts) {
      if (dir !== '.' && !concept.owner.path.startsWith(`${dir}/`)) continue
      const kind = [concept.subject.split('.')[0], concept.lifecycle, concept.authority_kind, concept.fact_kind].join('|')
      groups.set(kind, [...(groups.get(kind) ?? []), concept])
    }
    if (groups.size) return [...groups.values()].sort((left, right) => right.length - left.length)[0][0]
    if (dir === '.') return null
  }
}

/**
 * 没登记的边界 → 各写到哪。纯函数：不读盘、不写盘。
 * missing：[{ contract, path, symbol, responsibility }]；defined(entry)：这个文件里真有它；answers：Map<文件#符号, subject | true(新的一件)>。
 * 返回 { writes: [{ concept, added, created }], stuck: [{ ...boundary, why, choices }] }。
 */
export function planRegistrations({ missing, concepts, defined, trustDomainOfPath, today, answers = new Map() }) {
  const writes = new Map()
  const stuck = []
  const homeless = new Map()
  const known = (subject) => writes.get(subject)?.concept ?? concepts.find((concept) => concept.subject === subject)
  const add = (concept, boundary) => {
    const entry = { path: boundary.path, symbol: boundary.symbol }
    const before = writes.get(concept.subject)
    writes.set(concept.subject, { ...before, concept: { ...concept, write_api: [...concept.write_api, entry] }, added: [...(before?.added ?? []), entry] })
  }
  for (const boundary of new Map(missing.map((item) => [keyOf(item), item])).values()) {
    if (!defined(boundary)) { stuck.push({ ...boundary, why: '这个文件里找不到它的定义：改名了、搬走了，还是合同写错了文件？改合同，或把搬家记进边界主人台账', choices: null }); continue }
    const answer = answers.get(keyOf(boundary))
    if (typeof answer === 'string') {
      const target = known(answer)
      if (!target) throw new Error(`没有登记过「${answer}」；名字就是 docs/engineering/concept-owners/ 里的文件名`)
      add(target, boundary)
      continue
    }
    const here = concepts.filter((concept) => [concept.owner, ...concept.write_api].some((entry) => entry.path === boundary.path))
    if (!answer && here.length === 1 && here[0].owner.path === boundary.path) add(known(here[0].subject), boundary)
    else if (answer || here.length === 0) homeless.set(boundary.contract, [...(homeless.get(boundary.contract) ?? []), boundary])
    else stuck.push({ ...boundary, why: '这个文件里已经有登记过的事，说不准它算哪件', choices: here.map(({ subject, name }) => ({ subject, name })) })
  }
  for (const [contract, boundaries] of homeless) {
    const [first] = boundaries
    const near = neighbourOf(first.path, concepts)
    const subject = near && `${near.subject.split('.')[0]}.${kebab(first.symbol)}`
    if (!near || known(subject)) { stuck.push(...boundaries.map((item) => ({ ...item, why: near ? `想新建「${subject}」，这个名字已经有了` : '仓里还没有可照的登记', choices: [] }))); continue }
    const name = firstSentence(first.responsibility) || first.symbol
    const added = boundaries.map(({ path: file, symbol }) => ({ path: file, symbol }))
    writes.set(subject, { created: true, added, concept: {
      name: [...concepts, ...[...writes.values()].map((write) => write.concept)].some((other) => other.name === name) ? `${name}（${first.symbol}）` : name,
      subject,
      lifecycle: near.lifecycle,
      authority_kind: near.authority_kind,
      trust_domain: trustDomainOfPath(first.path),
      fact_kind: near.fact_kind,
      migration_status: 'converged',
      owner: added[0],
      write_api: added,
      forbidden_derivations: [],
      allowed_consumers: [],
      since: today,
      notes: `提交时照合同 ${contract} 自动登记，分类抄自 ${near.subject}。${boundaries.map((item) => `${item.symbol}：${item.responsibility}`).join('；')}`,
    } })
  }
  return { writes: [...writes.values()], stuck }
}

function parseArgs(argv) {
  const answers = new Map()
  for (let index = 0; index < argv.length; index += 1) {
    const place = argv[index]
    if (place.startsWith('--') || !place.includes('#')) throw new Error("用法：register-boundaries.mjs ['<文件>#<符号>' --to <subject> | --new]")
    const how = argv[index += 1]
    if (how === '--new') answers.set(place, true)
    else if (how === '--to' && argv[index + 1]) answers.set(place, argv[index += 1])
    else throw new Error(`${place} 后面要跟 --to <subject> 或 --new`)
  }
  return answers
}

export async function run({ repoRoot, argv = [], environment = process.env, log = console.log, error = console.error }) {
  const hook = environment.NOMI_GIT_HOOK_DISPATCH === 'pre-commit'
  // 绝大多数提交不碰合同也不碰登记：到这里就走，不带起 TypeScript 解析。
  const staged = hook ? gitPaths(['diff', '--cached', '--name-only'], { cwd: repoRoot }) : []
  const every = !hook || staged.some(touchesRegistry)
  if (!every && !staged.some((file) => CONTRACT.test(file))) return 0
  const files = (every ? gitPaths(['ls-files', '--cached', '--others', '--exclude-standard', '--', 'docs/fixes/'], { cwd: repoRoot }) : staged)
    .filter((file) => CONTRACT.test(file) && fs.existsSync(path.join(repoRoot, file)))
  const [lib, { loadConceptRegistry, conceptFileName, CONCEPT_OWNERS_DIR }, { formatEntryJson }, { collectDefinitions, DEFINITION_ROOTS, workingTreeSource }, { todayUtc }] = await Promise.all([
    import('./concept-owners-lib.mjs'), import('./concept-registry-lib.mjs'), import('./lib/entryDirectory.mjs'),
    import('./concept-owners-scan.mjs'), import('./lib/datedDebts.mjs')])
  const answers = parseArgs(argv)
  const { concepts } = loadConceptRegistry(repoRoot)
  const contracts = files.map((file) => ({ file, contract: JSON.parse(fs.readFileSync(path.join(repoRoot, file), 'utf8')) }))
  const ledger = owners.readLedger(repoRoot)
  const frozen = new Set((JSON.parse(fs.readFileSync(path.join(repoRoot, 'scripts/concept-owners-baseline.json'), 'utf8')).unregistered_boundaries ?? []).map(lib.boundaryKey))
  const unregistered = (items, book) => lib.evaluateContracts({ concepts, contracts: items, ledger: book, retirementStands: () => true }).findings
    .filter((item) => item.rule === 'unregistered-boundary' && !frozen.has(lib.boundaryKey(item)))
  const red = new Set(unregistered(contracts, ledger).map((item) => item.contract))
  // 归属账里改过名、搬过家的，要登记的是现在的名字：逐条换成新的再问一遍。
  const anchors = owners.reanchorResolver(ledger)
  const missing = contracts.filter(({ file }) => red.has(file)).flatMap(({ file, contract }) => contract.shared_boundaries.flatMap((boundary) => {
    const only = (entry) => [{ file, contract: { ...contract, doors: [], shared_boundaries: [entry] } }]
    if (!unregistered(only(boundary), ledger).length) return []
    const now = anchors.resolve({ contract: file, path: boundary.path, symbol: boundary.symbol })
    return unregistered(only({ ...boundary, path: now.path, symbol: now.symbol }), { reanchored: [], retirements: [] })
      .map((item) => ({ ...item, responsibility: boundary.responsibility ?? '' }))
  }))
  if (!missing.length) return 0

  // 补完会不会立刻变成「第二个写口」：同名的定义别处还有，写上去只是换一种红，得人先改名或合并。
  const source = workingTreeSource(repoRoot)
  const twins = ({ concept, added }) => {
    const symbols = added.map((entry) => entry.symbol)
    const files = gitPaths(['grep', '-z', '-l', '-w', '-F', '--untracked', ...symbols.flatMap((symbol) => ['-e', symbol]), '--', ...DEFINITION_ROOTS, ...added.map((entry) => entry.path)], { cwd: repoRoot })
    return lib.evaluateOwnership({
      concepts: [concept, ...concepts.filter((other) => other.subject !== concept.subject)],
      definitions: collectDefinitions({ files, read: source.read, symbols }), exists: source.exists, read: source.read,
    }).secondWritePorts.filter((item) => item.concept === concept.name && symbols.includes(item.symbol))
  }
  const plan = (rest) => {
    const { writes, stuck } = planRegistrations({
      missing: rest, concepts, answers, today: todayUtc(environment), trustDomainOfPath: lib.trustDomainOfPath,
      defined: (entry) => owners.ownerDefinedAt(repoRoot, entry),
    })
    const repeated = new Map()
    for (const write of writes) for (const twin of twins(write)) for (const entry of write.added.filter(({ symbol }) => symbol === twin.symbol)) repeated.set(keyOf(entry), [...(repeated.get(keyOf(entry)) ?? []), twin.path])
    if (!repeated.size) return { writes, stuck }
    // 重名的先拿出来，剩下的重新分一遍：同一份合同里没问题的那几处照样写好。
    const again = plan(rest.filter((item) => !repeated.has(keyOf(item))))
    const held = rest.filter((item) => repeated.has(keyOf(item))).map((item) => ({ ...item, why: `别处还有同名的一份：${repeated.get(keyOf(item)).join('、')}。收成一份，或给这一个改名`, choices: null }))
    return { writes: again.writes, stuck: [...again.stuck, ...held] }
  }
  const { writes, stuck } = plan(missing)
  // `git commit <文件>` 用的是临时暂存区，钩子放进去的文件回不到真的那份里，这种提交只写盘、请人再提交一次。
  const partial = hook && /(?:^|[\\/])next-index-[^\\/]*$/.test(environment.GIT_INDEX_FILE ?? '')
  const pending = []
  for (const { concept, added, created } of writes) {
    const file = `${CONCEPT_OWNERS_DIR}/${conceptFileName(concept.subject)}`
    const half = !created && gitPaths(['diff', '--name-only', '--', file], { cwd: repoRoot }).length > 0
    fs.writeFileSync(path.join(repoRoot, file), formatEntryJson(concept))
    if (partial || half) pending.push(file)
    else execFileSync('git', ['add', '--', file], { cwd: repoRoot })
    log(`＋ ${file}${created ? '（新建）' : ''}：「${concept.name}」${created ? '主人' : '多一个入口'} ${added.map(keyOf).join('、')}`)
  }
  if (writes.length) log('  共享边界的登记已替你写好，跟这次提交一起进；认错了就改上面的文件。')
  if (pending.length) error(`✖ 这几份写好了，还没放进提交：${pending.join('、')}\n  看一眼，git add 它们再提交一次。`)
  if (stuck.length) error(`✖ 合同里有 ${stuck.length} 处共享边界认不出主人（R33），补上再提交：`)
  for (const { contract, why, choices, ...entry } of stuck) {
    error(`  - ${keyOf(entry)}（${contract}）\n    差什么：${why}`)
    if (choices === null) continue
    const answerWith = `    node scripts/register-boundaries.mjs '${keyOf(entry)}'`
    for (const { subject, name } of choices) error(`${answerWith} --to ${subject}   （${name}）`)
    error(`${answerWith} --new   （都不是，是一件新的事）`)
  }
  return pending.length || stuck.length ? 1 : 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run({ repoRoot: execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim(), argv: process.argv.slice(2) })
    .then((code) => { process.exitCode = code })
    .catch((failure) => { console.error(`✖ 登记共享边界没跑成：${failure.message}`); process.exitCode = 1 })
}
