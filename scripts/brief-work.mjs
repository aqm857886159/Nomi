// 一份任务书说要动的是哪儿，那儿现在有几处、谁正在改；派工时写进任务书末尾，只摆不拦（2026-12-27 从 check-dispatch-brief.mjs 分出来，那边只管缺没缺项）。
import fs from 'node:fs'
import path from 'node:path'
import { OPEN_WORK_HEADING, openWorkRoot, openWorkText } from './open-work.mjs'

export const CALLER_LINE = /^\s*[-*]?\s*\**调用方\**\s*[：:]\s*(\S.*)$/m

export function briefSection(text, name) {
  const lines = text.split(/\r?\n/)
  const matches = (line) => new RegExp(`^\\s*(?:#{1,6}\\s*)?(?:${name})(?:[：:（(\\s]|$)`, 'i').test(line)
  let start = lines.findIndex((line) => /^\s*#{1,6}\s/.test(line) && matches(line))
  if (start < 0) start = lines.findIndex(matches)
  if (start < 0) return ''
  const level = lines[start].match(/^\s*(#+)/)?.[1].length ?? 6
  const end = lines.findIndex((line, i) => i > start && /^#{1,6}\s/.test(line) && line.match(/^#+/)[0].length <= level)
  return lines.slice(start, end < 0 ? undefined : end).join('\n')
}

/** 实现线：文件名 I- 开头（协调派线命名），或正文自称实现线。 */
export function isImplementationBrief(text, file = '') {
  return /^I-/.test(path.basename(file)) || /实现线/.test(text.split('\n', 1)[0])
}

/** 设计线：文件名 D- 开头（协调派线命名），或正文第一行自称设计线（调研 / 验收线不算）。 */
export function isDesignBrief(text, file = '') {
  const first = text.split('\n', 1)[0]
  return /^D-/.test(path.basename(file)) || (/设计线/.test(first) && !/调研线|验收线/.test(first))
}

/** 这份活自己说要干什么的三处：题目、目标、范围。「不改 / 不动」和审别人方案的半句不算；不看全文，因为不碰清单和背景里提一句「工具」「默认」很平常。 */
export function saidWork(text) {
  const said = [/^# (.+)$/m.exec(text)?.[1] ?? '', ...[...text.matchAll(/^(?:目标|范围|要做成什么)：(.*)$/gm)].map((m) => m[1])]
  return saidToDo(said.join('\n')).join('\n')
}
const saidToDo = (text) => text.split(/[，。；\n]/).filter((part) => !/[不别没](?:改|动|碰|评|变)|照旧|^只?(?:审|核(?!心))/.test(part.trim()))

/** 这份活自己说要改的文件和目录：题目、目标、「归谁」、范围（一行或整节）。只写了文件名的，带连字号或大小写的才认（`index.ts` 谁家都有）；`scripts/` 这样一整层的太宽，不认。
 * 文档常常只是照着做的材料（「设计系统照 …」），这种句子里的 `.md` 不算；设计线交的是图，点到的文档都是材料。 */
const PLACE = /(?<![\w./@-])(?:(?:\.?[\w@-]+\/){2,}|(?:\.?[\w@-]+\/)+[\w.@-]+|\w+(?:-|[a-z][A-Z])[\w-]*\.(?:[cm]?[jt]sx?|css|sh|py)\b)[\w.@/-]*(?<!\.)/g
export function workPlaces(text, name = '') {
  return [...new Set(workParts(text).flatMap((part) => (part.match(PLACE) ?? []).filter((place) => !place.endsWith('.md') || !(isDesignBrief(text, name) || /[照按读见]/.test(part)))))]
}
function workParts(text) {
  const body = text.replace(/```[\s\S]*?```/g, '')
  const section = briefSection(body, '范围')
  const scope = /^\s*#/.test(section) ? section.split(/^\s*(?:不在范围|范围外)[：:]/m, 1)[0] : ''
  return [saidWork(body), ...saidToDo([scope, ...[...body.matchAll(/^归谁：(.*)$/gm)].map((m) => m[1])].join('\n'))].join('\n').split('\n')
}

// 调用到它的地方：任务书点到的函数跑两层 door-map，点到的文件数谁在用它导出的东西，写进任务书末尾（线打开任务书就看得到，不用自己想起来查）。
// 怎么算没用：接下来 10 件「漏另一处」里，清单本来就含漏点的少于 3 件就删掉，2027-01-07 复查。
const SITES_HEADING = '## 调用到它的地方（自动）'
const SITES_LIMIT = 20
const withoutCallerSites = (text) => text.split(`\n${SITES_HEADING}`)[0]

export function callerNames(text) {
  const answer = CALLER_LINE.exec(text.replace(/```[\s\S]*?```/g, ''))?.[1] ?? ''
  const changed = /^改\s*([^；;]+)/.exec(answer)?.[1] ?? ''
  const quoted = [...changed.matchAll(/`([A-Za-z_$][\w$]*)(?:\(\))?`/g)].map((match) => match[1])
  return quoted.length ? quoted : [...new Set([...(/^[A-Za-z_$][\w$]{2,}(?![\w$./-])/.exec(changed) ?? []), ...(changed.match(FUNCTION_NAME) ?? [])])]
}
/** 正文里不加引号也看得出是函数名的：小写开头、中间有大写；`fooBar.ts` 是文件，不算。 */
const FUNCTION_NAME = /(?<![\w$./@-])[a-z][a-z0-9]*[A-Z][\w$]*(?![\w$/-]|\.\w)/g

/** 两层调用点，一处 = 「文件:顶层函数或对象」。 */
export async function callerSites(names, { files, readFile }) {
  const { mapDoorOccurrences } = await import('./door-map.mjs')
  const { default: ts } = await import('typescript')
  const parsed = new Map()
  const enclosing = ({ path: file, line }) => {
    if (!parsed.has(file)) parsed.set(file, ts.createSourceFile(file, readFile(file), ts.ScriptTarget.Latest, true))
    const source = parsed.get(file)
    const at = source.getPositionOfLineAndCharacter(line - 1, 0)
    const node = source.statements.find((statement) => statement.end > at)
    return (node?.name ?? node?.declarationList?.declarations[0]?.name)?.getText(source)
  }
  const sites = new Set()
  let targets = names
  for (let layer = 0; layer < 2 && targets.length; layer++) {
    const next = new Set()
    for (const hit of mapDoorOccurrences({ files, readFile, targetSymbols: targets, includeKeys: true })) {
      const owner = enclosing(hit)
      if (names.includes(owner)) continue
      sites.add(`${hit.path}:${owner ?? '（顶层）'}`)
      if (owner) next.add(owner)
    }
    targets = [...next]
  }
  return [...sites].sort()
}

/** 一份任务书点到的函数和文件，现在各有几处。「调用方」那行写了要改的，没查到也说一声；别处点到的，查不到就当它不是函数名。只有一个地方在用的文件不占行。`given` 可注入（拿旧案回放时用）。 */
export async function placesText(text, name = '', given = null) {
  const changing = callerNames(text)
  const working = isImplementationBrief(text, name) || isDesignBrief(text, name)
  const parts = working ? [...workParts(text), ...saidToDo(/^删掉：(.*)$/m.exec(text)?.[1] ?? '')] : []
  const functions = [...new Set([...changing, ...parts.flatMap((part) => part.match(FUNCTION_NAME) ?? [])])]
  const places = working ? workPlaces(text, name).filter((place) => /\.[cm]?[jt]sx?$/.test(place)) : []
  if (!functions.length && !places.length) return ''
  const { exportedSymbolsOf, mapDoorOccurrences, productionSources } = await import('./door-map.mjs')
  const sources = given ?? productionSources(['src', 'electron', ...(places.some((place) => place.startsWith('scripts/')) ? ['scripts'] : [])])
  const row = (verb, one, unit, sites) => `- ${verb} \`${one}\` 的${!sites.length ? '按名字没查到' : sites.length > SITES_LIMIT ? `有 ${sites.length} ${unit}，太多不列，自己看：\`node scripts/door-map.mjs ${one}\`` : `有 ${sites.length} ${unit}：${sites.join('；')}`}`
  const rows = []
  for (const one of functions) {
    const sites = await callerSites([one], sources)
    if (sites.length || changing.includes(one)) rows.push(row('调用到', one, '处', sites))
  }
  const exported = new Map(places.flatMap((place) => {
    const found = sources.files.filter((file) => file === place || file.endsWith(`/${place}`))
    return found.length === 1 ? [[found[0], new Set(exportedSymbolsOf(found[0], sources.readFile(found[0])))]] : []
  }))
  const uses = mapDoorOccurrences({ ...sources, targetSymbols: [...exported.values()].flatMap((names) => [...names]) })
  for (const [file, names] of exported) {
    // 光按名字会把别人家的 `run`、`main` 也数进来：还得提到这个文件。
    const from = path.parse(file).name
    const users = [...new Set(uses.filter((use) => use.path !== file && names.has(use.symbol)).map((use) => use.path))].filter((user) => sources.readFile(user).includes(from))
    if (users.length > 1) rows.push(row('引用', file, '个文件', users))
  }
  return rows.join('\n')
}

export function withCallerSites(text, body) {
  return `${withoutCallerSites(text).trimEnd()}\n\n${SITES_HEADING}\n\n${body}\n`
}

export const ownText = (text) => withoutCallerSites(text.split(`\n${OPEN_WORK_HEADING}`)[0])
/** 有几处、谁在改，写进任务书末尾；再派一次先去掉旧的那两段。断网、没装 gh、不在仓库里都照样派工。返回说给派工人的几句话。 */
export async function addWhatIsThere(file, root) {
  const before = fs.readFileSync(file, 'utf8')
  const text = ownText(before)
  const name = path.basename(file)
  const notes = []
  const section = async (what, write) => {
    try {
      const found = await write()
      if (found) notes.push(`${what}，已写进任务书末尾`)
      return found
    } catch (error) {
      notes.push(`没算出${what}（不影响派工）：${String(error.message).split('\n')[0]}`)
      return ''
    }
  }
  const places = await section('这件事现在有几处', () => placesText(text, name))
  const others = isImplementationBrief(text, name) || isDesignBrief(text, name)
    ? await section('谁正在改同样的文件', () => openWorkText(openWorkRoot(root), () => ({ places: workPlaces(text, name) })))
    : ''
  let after = places ? withCallerSites(text, places) : text
  if (others) after = `${after.trimEnd()}\n\n${OPEN_WORK_HEADING}\n\n${others}\n`
  if (after !== before) fs.writeFileSync(file, after)
  return notes
}
