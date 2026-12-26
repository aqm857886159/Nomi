#!/usr/bin/env node
// 派工书检查（省 token 与方向检查在派工那一步的执行点）：协调会话发任务书前跑一遍。
//   node scripts/check-dispatch-brief.mjs <任务书.md>
//   node scripts/check-dispatch-brief.mjs --prompt   派工钩子用：从 stdin 的派工词里认出任务书逐份查（认法见 dispatchBriefFiles）
// 基础七项：① 写了范围；② 写了不碰清单；③ 写了停点（做到哪就停）；④ 若是修补第 3 轮及以上，必须引用方向检查复盘文档；⑤ 讲到模型可见工具改动，必须引用模型可见工具必读清单；
// ⑥ 实现线任务书要有一行「删掉：选 / 不选，理由」（P5 三条路里的「删掉」，只写在规则里时会被跳过）；⑦ 删东西不许写成「全仓搜到就删」，范围按归属列文件。
// ⑧ 实现类和设计类要答「调用方：」一行（不改已有函数的行为，或改哪个函数 + 数法 + 文件数 + 后果表）。
// ⑨ 路径落在交接处表（docs/engineering/seams.json）里、近期又修过（规则 RW「反复修先停下看类根因」）：
//    要有一行「交接处：<名字>，读了 <全图路径>」或「交接处：<名字>，不算同一处：<理由>」；表外路径照旧。
// ⑩ 实现线和验收线的目标合同：做完只按「目标：」那句判，判据要能失败——写明目标测试在「什么都不做」「全部拦下」两个没做成的版本上都红
//    （全部拦下确无意义可写「全部拦下不适用：<理由>」，什么都不做不许豁免）；实现线另要一句「新测试在主线上是红的」；
//    碰扣钱、权限放行、存盘格式、用户文件的，改成在自验里写反例，最多三条、不要日志（明确纯测试 / 文档 / 配置任务免这一项）。
// ⑪ 11-22 起从协调本机私有脚本搬进来的通用规则（不读计划表 / 决定账本 / 创作者动作图的那些），见 orchestrationProblems：
//    不许叫子线本机跑全量（放行写「本机全量：<理由>」）；实现线要写量到它的走查、推送前快检、eslint、正文判据；
//    出图、方向复盘、碰热点的要写「难在哪：」（不许写不适用），改模型看得见的工具、改默认值的再写「凭什么是它：」；界面验收要真点；起真窗要提 verify-nomi；
//    登记自写要提先查别人；照板做界面要写对照表；本机回环要写 NO_PROXY 与改道；Claude 子线要写临时文件去处与独立工作树。
//    报错文字直接写「补哪一句」；「证据目录」由任务书自己写，检查只认句式不认路径。
// ⑫ 实现线和设计线派工前用「归谁：」点名一个现成库或唯一主人文件，避免同一判断各写一份。
// ⑮ 只读线（标题或「声明：」行自称只读：普查、对账、走一遍找毛病、审方案）交的是报告、不改仓库，只要求范围和停点；
//    「不许做」的几条照查（本机全量、搜到就删、写审分离、「难在哪：」「凭什么是它：」）。实现 / 设计 / 验收 / 落地线、范围写了要改代码的，贴「只读」也不算。
// 派出去之前，这件事现在有几处（door-map.mjs 数）、谁正在改同样的文件（open-work.mjs 算），自动写进任务书末尾；只摆不拦，也不要人写。
// 另查范围内存在文件的热点（复用原计数器；文件热点缺方向文档拦，目录 / 概念只提示）。
// 界面任务还须引用设计系统。声明用关键词判，热点只读 Git，不调模型；退出码 1 = 缺项（派工前补齐）。
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { directionMessage, findHotspots, loadHistory, seamFixCommits } from './fix-churn.mjs'
import { loadSeams, SEAM_WINDOW_DAYS } from './fix-churn-units.mjs'
import { OPEN_WORK_HEADING, openWorkRoot, openWorkText } from './open-work.mjs'

const loadModule = createRequire(import.meta.url)
let capabilityIndexCache
const capabilityIndexMod = () => (capabilityIndexCache ??= loadModule('./build-capability-index.mjs'))
// 点到产品文件时才载入：派工钩子每次都起一个新进程，用不着就别付这份启动时间
const inferRoutes = (files) => loadModule('./pr-judgement-lib.mjs').inferRoutes(files)

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const CHECKS = [
  { key: '范围', re: /范围|scope|只(许)?改|仅改/i, hint: '写清改哪些文件 / 概念（范围）', readOnlyHint: '写清读哪些、报告写到哪（范围）' },
  { key: '不碰清单', re: /不碰|禁触|不许碰|禁止碰|do not touch/i, hint: '写不碰清单（哪些文件、目录、私有资料不许动）' },
  { key: '停点', re: /停点|停下|就停|做到.{0,12}停|stop (at|when|after)/i, hint: '写停点（例如「样张出来就停」「卡住 3 次就停下报告」）' },
]
const ROUND = /第\s*([0-9]+|[一二三四五六七八九十]+)\s*轮|round\s*([0-9]+)/i
const CN = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }
const REVIEW_REF = /Direction-Check|方向检查|类根因复盘|direction-check/i
const MODEL_FACING_TOOL_CHANGE = /模型可见工具|读动词|新动词|动词定义|VERB_DECLARATIONS|verbDeclarations|modelFacingTool|工具\s*schema|tool\s*schema/i
const MODEL_FACING_TOOL_CHECKLIST = /model-facing-tool-checklist\.md/i
// ⑥ 一行答案，形如「删掉：选。上游已下线…」或「删掉：不选，…」。
const DELETE_ANSWER = /^\s*[-*]?\s*\**删掉\**\s*[：:]\s*\S/m
// ⑫ 只查声明结构。设计阶段可指定待建文件，不能用范围里的路径或自动发现的提示代答。
const OWNER_LINE = /^[ \t]*(?:[-*][ \t]*)?\**归谁\**[ \t]*[：:][ \t]*(?:(现成库|唯一主人)[：:]?)?(.*)$/gm
const OWNER_PACKAGE = /^(?:@[\w-][\w.-]*\/)?[a-z][\w-]*(?:\.[\w-]+)*(?:@\d[\w.-]*)?$/i
const OWNER_FILE = /^(?:\.\/)?(?:[\w@-][\w@.-]*\/)*[\w-][\w.-]*\.[a-z]\w*(?::\d+)?$/i
const OWNER_HINT = '缺「归谁：」有效作答。单独写一行，填现成库的包名或唯一主人的仓库相对文件路径，例如「归谁：现成库（@xyflow/react）」或「归谁：唯一主人（electron/shared/canvas/edgeAdmission.ts）」。'
// ⑧ 实现类和设计类要有一行「调用方：」：不改已有函数的行为，或写清改哪个函数 + 数法 + 文件数 + 后果表。
const CALLER_LINE = /^\s*[-*]?\s*\**调用方\**\s*[：:]\s*(\S.*)$/m
const CALLER_UNCHANGED = /^不改已有函数的行为/
const CALLER_HINT = '改已有函数的行为前要先数清谁在用、每一处改后会怎样；不改就写「调用方：不改已有函数的行为」，要改就写「调用方：改 <函数名>；数法 <能重跑的命令>；共 <N> 个文件；后果表 <路径或见下>」'
const PLACEHOLDER = /[<＜>＞]/
const TABLE_COLUMNS = [/调用方/, /靠它|依赖|靠什么/, /改后|后果|会怎样/]
// ⑦ 「搜到哪删到哪」：同名的东西可能属于别家供应商、共享表、录下来的数据和历史文档。
// 形状 = 先搜（grep / 全仓 / 搜到 / 所有出现）再对搜到的「逐处 / 都 / 就」删。核对用的「全仓 grep 指向已删文件」和点名文件里删条目都不算。
const WHOLE_REPO_DELETE = /(grep|全仓|整个仓库|搜到|所有出现)[^\n。]{0,40}(逐处|每一?处|全部|都|就)\s*(删|改或删)/i


// 豁免必须独占声明行，正文举例或「纯文档 + 代码」不算；范围含产品代码或生产脚本（排除测试后缀）同样不能豁免。
const CHECK_ONLY = /^\s*(?:#{1,6}\s*)?(?:[-*]\s*)?(?:(?:任务类型|类别|声明|范围)\s*[：:]\s*)?(?:纯|只改)(?:测试|文档|配置)(?:\s*[/、+与和]\s*(?:纯)?(?:测试|文档|配置))*[。；\s]*$/m
const NON_TEST_PROD_PATH = /\.(?:test|spec|node-test|e2e)\.[^.]+$/i
function scopedProdOrScriptFiles(text) {
  const scope = briefSection(text, '范围|scope|只许改').split(/^\s*(?:不在范围|范围外)[：:]/m, 1)[0]
  const matches = scope.match(/(?:src|electron|scripts)\/[\w./-]+\.(?:[cm]?[jt]sx?|css|scss)\b/g) ?? []
  return matches.filter((file) => !NON_TEST_PROD_PATH.test(file))
}
// ⑩ 目标合同。没做成的版本和「红」要在同一句里（句号或换行断句）。
const GOAL_LINE = /^[ \t]*[-*]?[ \t]*\**目标\**[ \t]*[：:][ \t]*\S/m
const DO_NOTHING = /什么(?:都|也)不做|不做任何(?:改动|事)/
const BLOCK_ALL = /全部(?:拦下|拦住|拒绝|挡住)|一律(?:拦|拒|挡)|全拦/
const BLOCK_ALL_NA = /^[ \t]*[-*]?[ \t]*\**全部拦下不适用\**[ \t]*[：:][ \t]*(\S.*)$/m
// 反例只留给错了收不回来的四件事，最多三条、不要日志。2026-12-27 以前每份实现任务书都要「每条反例改坏、还原、日志进报告」，
// 十几条线同时在本机排队跑反例，有一条跑了两小时；别的任务有一条「新测试在主线上是红的」就够证明测试抓得住。
const ONLY_RED_ON_MAIN = [/测试|用例|走查|断言/, /主线|主干|origin\/main|修前|改前/, /红/]
const FEW_COUNTEREXAMPLES = [/反例/, /(?:最多|至多|不超过)\s*[一两二三1-3]\s*条/, /红/]
const IRREVERSIBLE = [
  ['扣钱', /扣[钱费]|花钱|计费/],
  ['权限放行', /权限|授权|放行/],
  ['存盘格式', /存盘|落盘|[老旧]项目/],
  ['用户文件', /用户(?:的|自己的)?(?:文件|素材)/],
]
// 「不付费」「一分钱不花」「不改存盘格式」是说这份任务不碰它；「不重复扣钱」是目标本身，要留着。
const DISCLAIMED = /一分钱不花|(?:不|别|无需|不用)(?:花钱|付费)|(?:不|别|无需|不用|不必)(?:改|碰|动|涉及|新增)[^，。；;\n]*/g

function briefSection(text, name) {
  const lines = text.split(/\r?\n/)
  const matches = (line) => new RegExp(`^\\s*(?:#{1,6}\\s*)?(?:${name})(?:[：:（(\\s]|$)`, 'i').test(line)
  let start = lines.findIndex((line) => /^\s*#{1,6}\s/.test(line) && matches(line))
  if (start < 0) start = lines.findIndex(matches)
  if (start < 0) return ''
  const level = lines[start].match(/^\s*(#+)/)?.[1].length ?? 6
  const end = lines.findIndex((line, i) => i > start && /^#{1,6}\s/.test(line) && line.match(/^#+/)[0].length <= level)
  return lines.slice(start, end < 0 ? undefined : end).join('\n')
}

/** 这份任务书要做的事（目标、归谁、范围，不含「不碰」）碰到哪几件错了收不回来的事。花钱的文件按测试路由表认，不另写一份。 */
export function irreversibleTouched(text) {
  const body = text.replace(/```[\s\S]*?```/g, '')
  const scope = briefSection(body, '范围|scope|只许改').split(/^\s*(?:不在范围|范围外)[：:]|不碰[^：:\n]{0,8}[：:]/m, 1)[0]
  const work = [...body.split('\n').filter((line) => GOAL_LINE.test(line) || /^\s*[-*]?\s*\**归谁/.test(line)), scope].join('\n')
  const said = work.replace(DISCLAIMED, '')
  const files = (work.match(/(?:src|electron)\/[\w./-]+\.\w+/g) ?? []).map((file) => ({ path: file, status: 'M' }))
  const spends = files.length > 0 && inferRoutes(files).categories.some((route) => route.id === 'spend')
  return IRREVERSIBLE.filter(([name, re]) => re.test(said) || (spends && name === '扣钱')).map(([name]) => name)
}

export function roundNumber(text) {
  const m = ROUND.exec(text)
  if (!m) return 0
  const raw = m[1] || m[2]
  return /^\d+$/.test(raw) ? Number(raw) : (CN[raw] ?? (raw.length === 2 && raw[0] === '十' ? 10 + (CN[raw[1]] ?? 0) : 0))
}

/** 实现线：文件名 I- 开头（协调派线命名），或正文自称实现线。 */
/** 设计线：文件名 D- 开头（协调派线命名），或正文第一行自称设计线（调研 / 验收线不算）。 */
export function isDesignBrief(text, file = '') {
  const first = text.split('\n', 1)[0]
  return /^D-/.test(path.basename(file)) || (/设计线/.test(first) && !/调研线|验收线/.test(first))
}

function hasConcreteOwner(instructions) {
  const lines = [...instructions.matchAll(OWNER_LINE)]
  if (lines.length !== 1) return false
  const [, kind, answer] = lines[0]
  const target = answer.trim().replace(/。$/, '')
    .replace(/^[（(](.*)[）)]$/, '$1').trim()
    .replace(/^`(.*)`$/, '$1')
  if (kind !== '现成库' && OWNER_FILE.test(target)) return true
  return kind !== '唯一主人' && OWNER_PACKAGE.test(target) && !/^(?:none|na|tbd|todo|unknown|null)$/i.test(target)
}

/** 有没有一张表：表头三列意思都在（调用方 / 靠它什么 / 改后会怎样），表头后至少一行有内容。 */
function hasConsequenceTable(text) {
  const lines = text.split(/\r?\n/)
  return lines.some((line, i) => {
    if (!/^\s*\|/.test(line) || !TABLE_COLUMNS.every((re) => re.test(line))) return false
    let j = i + 1
    if (/^\s*\|[\s:|-]+\|?\s*$/.test(lines[j] ?? '')) j += 1
    return /^\s*\|/.test(lines[j] ?? '') && /[^\s|]/.test(lines[j])
  })
}

/** 「调用方：」作答的缺项说明（空数组 = 通过）。 */
export function callerAnswerProblems(text) {
  const body = text.replace(/```[\s\S]*?```/g, '')
  const answer = CALLER_LINE.exec(body)?.[1].trim()
  const fix = `。${CALLER_HINT}`
  if (!answer) return [`缺「调用方：」作答${fix}`]
  if (CALLER_UNCHANGED.test(answer)) return []
  const field = (re) => { const v = re.exec(answer)?.[1]?.trim(); return v && !PLACEHOLDER.test(v) ? v : '' }
  const missing = []
  if (!field(/^改\s*([^；;]+)/)) missing.push('改哪个函数')
  if (!field(/数法\s*([^；;]+)/)) missing.push('数法（一条能重跑的命令）')
  if (!field(/共\s*(\d+)\s*个文件/)) missing.push('共几个文件')
  const table = field(/后果表\s*([^；;。]+)/)
  if (!table) missing.push('后果表（路径或「见下」）')
  else if (/^见下/.test(table) && !hasConsequenceTable(body)) missing.push('后果表本身（写了「见下」，但没有表头含「调用方」「靠它什么」「改后会怎样」三列、至少一行的表）')
  return missing.length ? [`「调用方：」作答不全，缺${missing.join('、')}${fix}`] : []
}

// ⑨ 交接处
const SEAM_LINE = /^\s*[-*]?\s*\**交接处\**\s*[：:]\s*(\S.*)$/gm
const SEAM_HINT = '任务书里加一行「交接处：<这一处的名字>，读了 <全图路径>」，或「交接处：<这一处的名字>，不算同一处：<理由>」；没有全图就先画（画完登记进 docs/engineering/seams.json）'

/** 任务书里点到的路径（反引号里带 / 的），取范围一节；没有范围一节就取全文。绝对路径剥到仓库内相对部分。 */
export function briefPaths(text) {
  const body = text.replace(/```[\s\S]*?```/g, '')
  const scope = briefSection(body, '范围|scope').split(/^\s*(?:不在范围|范围外)[：:]/m, 1)[0]
  const source = scope || body
  return [...new Set([...source.matchAll(/`([^`\s]+\/[^`\s]*)`/g)].map((m) => m[1].replace(/^\/.*?\/(electron|src|tests|scripts)\//, '$1/').replace(/\*+$/, '')))]
}

/** 「读了 <路径>」里的路径要在仓库里真实存在。 */
const mapExists = (root, raw) => {
  const rel = raw.replace(/^[`'"「（(]+|[`'"」）)，。；,.;]+$/g, '')
  return rel !== '' && !path.isAbsolute(rel) && !rel.split(/[\\/]/).includes('..') && fs.existsSync(path.join(root, rel))
}

/** ⑨ 交接处检查：返回缺项说明（空 = 通过）。seams / history 可注入（测试用），默认读仓库表与 ref 上近 14 天的历史。 */
export function seamProblems(text, { root = REPO_ROOT, ref = 'origin/main', seams, history, now = Date.now() } = {}) {
  const paths = briefPaths(text)
  const table = (seams ?? loadSeams(root)).filter((seam) => paths.some((p) => seam.patterns.some((prefix) => p.startsWith(prefix))))
  if (!table.length) return []
  const log = history ?? loadHistory(root, { ref, days: SEAM_WINDOW_DAYS })
  const lines = [...text.replace(/```[\s\S]*?```/g, '').matchAll(SEAM_LINE)].map((m) => m[1])
  const problems = []
  for (const seam of table) {
    const fixes = seamFixCommits(log, now, seam)
    if (fixes.length < seam.prior) continue
    const answered = lines.some((line) => (line.includes(seam.name) || line.includes(seam.id)) && (
      /不算同一处\s*[：:]\s*\S/.test(line) || [...line.matchAll(/读了\s*(\S+)/g)].some((m) => mapExists(root, m[1]))))
    if (answered) continue
    problems.push([
      `${seam.label}${seam.checked ? '' : '（这一行的路径范围没核过，可能误伤；确实不是同一处就写「不算同一处：<理由>」）'}近 ${SEAM_WINDOW_DAYS} 天已修过 ${fixes.length} 次，这一刀是第 ${fixes.length + 1} 次，先停下看它的全图，没有就先画：`,
      ...fixes.slice(0, 12).map((c) => `    ${c.sha.slice(0, 9)} ${c.subject.slice(0, 80)}`),
      ...(fixes.length > 12 ? [`    …另 ${fixes.length - 12} 个`] : []),
      `  全图：${seam.map ?? '还没有，先画'}`,
      `  ${SEAM_HINT}`,
    ].join('\n'))
  }
  return problems
}

export function isImplementationBrief(text, file = '') {
  return /^I-/.test(path.basename(file)) || /实现线/.test(text.split('\n', 1)[0])
}

/** 验收线：文件名 V- 开头（协调派线命名），或正文第一行自称验收线。 */
export function isAcceptanceBrief(text, file = '') {
  return /^V-/.test(path.basename(file)) || /验收线/.test(text.split('\n', 1)[0])
}

// ⑮ 「只读」要是一个短句的开头（「声明：纯文档，只读不改码」），或写在标题括号里（「（Mac，Codex 只读线）」）；「旧工作树只读」「给只读项目加提示」说的是别的东西，不算。
const SAYS_READ_ONLY = /[#：:，,、；;。·（(]\s*纯?只读|[（(][^（）()]*\s只读/

/** 只读线：标题或「声明：」行自称只读，且不是要交代码、设计或验收结论的线。 */
export function isReadOnlyBrief(text, file = '') {
  if (/^L-/.test(path.basename(file)) || isImplementationBrief(text, file) || isDesignBrief(text, file) || isAcceptanceBrief(text, file)) return false
  const [title, ...rest] = text.replace(/```[\s\S]*?```/g, '').split(/\r?\n/)
  if (![title, ...rest.filter((line) => /^\s*(?:[-*]\s*)?\**声明\**\s*[：:]/.test(line))].some((line) => SAYS_READ_ONLY.test(line))) return false
  const scope = briefSection(text, '范围|scope').replace(/(?:不|别|勿|禁止)(?:许|要|能|得|准)?改/g, '')
  return !/改[^\n。]{0,20}(?:src|electron|scripts|tests)\//.test(scope)
}

/** ⑩ 目标合同的缺项说明（空数组 = 通过）。 */
export function goalContractProblems(text, { implementation = false } = {}) {
  const body = text.replace(/```[\s\S]*?```/g, '')
  const saysRed = (version) => body.split(/[。\n]/).some((sentence) => version.test(sentence) && /红/.test(sentence))
  const blockAllNa = BLOCK_ALL_NA.exec(body)?.[1].trim()
  const missing = []
  if (!GOAL_LINE.test(body)) missing.push('以「目标：」开头的一行（用这个结果的人要做成什么、做成时看见什么）')
  if (!saysRed(DO_NOTHING)) missing.push('「什么都不做」时目标测试必须红（这半句不能豁免）')
  if (!saysRed(BLOCK_ALL) && !(blockAllNa && !PLACEHOLDER.test(blockAllNa))) missing.push('「全部拦下」时目标测试必须红（确实没有意义就写一行「全部拦下不适用：<理由>」）')
  const realCheckOnly = CHECK_ONLY.test(text) && scopedProdOrScriptFiles(text).length === 0
  const touched = implementation && !realCheckOnly ? irreversibleTouched(text) : []
  if (touched.length && !FEW_COUNTEREXAMPLES.every((re) => re.test(briefSection(body, '自验')))) {
    missing.push(`自验里「反例最多三条，改坏必须红：① … ② …」（这份碰到${touched.join('、')}；不用交日志）`)
  } else if (implementation && !realCheckOnly && !touched.length && !body.split(/[。\n]/).some((sentence) => ONLY_RED_ON_MAIN.every((re) => re.test(sentence)))) {
    missing.push('一句「新测试在主线上是红的」（这份不碰扣钱、权限放行、存盘格式、用户文件，不要求反例）')
  }
  return missing.length ? [`缺目标合同（做完只按目标判，判据要能失败）：${missing.join('；')}`] : []
}

// ⑪ 通用规则（原协调本机 brief-check.mjs，不读私有数据的部分）。
// 11-22 加：任务书不许叫子线在本机跑全量（全量单测 / gates:contracts / 设计实验室 / 整套门岗）。这些 CI 每次都跑，
// 本机再跑一遍要排重命令锁：11-22 GPT-6 线 126 分钟、弹窗外壳线 167 分钟，大头都在这（和 R11「推送前只跑快检，完整门岗交 CI」矛盾）。
// 子线只跑定向测试、eslint、推送前快检；全量看 CI。真要本机跑，写一行「本机全量：<为什么 CI 替不了>」。
const FULL_RUN = /(`pnpm (run )?test`|全量\s*`?pnpm (run )?test|gates:contracts|check:design-lab|gates:design-lab|gates:full|`pnpm run gates`)/
const NOT_LOCAL = /CI|不跑|不要跑|别跑|不在本机|不用跑/
const LOCAL_FULL_LINE = /^本机全量：\S/m
// 原第 4 条（要实现线本机先跑 gates:contracts / 设计实验室 / 全量测试）已删：要保住的是「别让验收白做」，现在推送后 CI 和独立验收并行，CI 红了修完只复验增量。这里不再要求任何东西。

// 否定说法不算提到：「不起窗口」「不改界面」「不截图」「别碰拍板图」这类写在不碰清单 / 声明里的句子，
// 正说明这份任务书不做那件事，不该触发「要起真窗 / 要引设计系统」这类要求。
// 来由：11-22 协调派只读线时，「不起窗口」「不改界面」各触发一次误报，只能改措辞绕开；搬进仓库后每条线都会撞上。
export function withoutNegatedMentions(text) {
  return String(text).replace(/(?:不|别|无需|不用|不必|没有|不要)(?:要|去|会)?(?:改|碰|动|起|开|拍|出|做|跑)?(?:真窗|真\s?App|起窗口?|窗口|界面|样张|拍板图?|截图|真点)/g, '')
}

/** 不许叫子线本机跑全量（只读线也查）。 */
function localFullRunProblems(text) {
  if (LOCAL_FULL_LINE.test(text)) return []
  return text.split(/\r?\n/).flatMap((line, i) => FULL_RUN.test(line) && !NOT_LOCAL.test(line)
    ? [`第 ${i + 1} 行要子线本机跑全量（CI 会跑，本机跑要排锁）：${line.trim().slice(0, 120)}。改成「定向测试 + eslint + 推送前快检，全量看 CI」；确实 CI 替不了就加一行「本机全量：<理由>」`]
    : [])
}

/** 这份活自己说要干什么的三处：题目、目标、范围。「不改 / 不动」和审别人方案的半句不算；不看全文，因为不碰清单和背景里提一句「工具」「默认」很平常。 */
function saidWork(text) {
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
const CHANGES_DEFAULT = /改默认|(?:[改换设][成为]|作为|当)\S{0,8}默认|默认\S{0,14}[改换设][成为到]|默认(?:用|走|选)(?!的)/
const OLD_ANSWER = /拍过?板|(?:早就?|已经?)定|定过|沿用|照旧|照现在/

/** 5 难在哪（方向复盘线只读也查）：要去看别人怎么做的活，任务书点明难在哪，跟谁学由做的人去找（规则 P5「动手前想清楚怎么做到最好」）。
 * 12-26 从「同类产品：」换来：那一行让派工的人先替做的人锁死看哪家。整块归谁由「归谁：」和复盘模板第 5 节管，这里不再要一遍。
 * 改模型看得见的工具、改默认值的，任务书往往把旧答案当成起点（12-23 两次：照旧工具的写法设计、照两个月前的默认模型派），再要一行「凭什么是它：」。 */
function hardPartProblems(text, { name = '', needed = false } = {}) {
  const work = saidWork(text)
  const setsAnswer = !/^V-/.test(name) && (MODEL_FACING_TOOL_CHANGE.test(work) || (/工具/.test(work) && /electron\/shared\/agentCapabilities\//.test(work)) || CHANGES_DEFAULT.test(work))
  if (!needed && !setsAnswer && !/类根因复盘/.test(text) && !/^R-.*direction/.test(name.replace(/\.md$/, ''))) return []
  const line = (key) => new RegExp(`^${key}：(.*)$`, 'm').exec(text)?.[1].trim().replace(/^不适用.*/, '') ?? ''
  const problems = []
  if (!line('难在哪')) problems.push('缺「难在哪：」一行（出图、方向复盘、碰了反复修的地方、改模型看得见的工具、改默认值都要）：用外行也懂的一句话写，不许写「不适用」；跟谁学由做的人去找')
  if (setsAnswer && line('凭什么是它').split(/[，。；、]/).every((part) => !part.trim() || OLD_ANSWER.test(part))) {
    problems.push('缺「凭什么是它：」一行（改模型看得见的工具、改默认值要）：今天还成立的理由。只写「早就拍过板 / 沿用现在的」不算；还没定就写「没定，由做的人去找」')
  }
  return problems
}

/**
 * 派工通用规则：返回缺项说明（空数组 = 通过）。
 * name = 任务书文件名（I- / L- 开头算建造线、V- 开头算验收线）；hotspot = 范围内命中了文件热点（要方向检查的地方）。
 */
export function orchestrationProblems(text, { name = '', hotspot = false } = {}) {
  const problems = []
  const lines = text.split(/\r?\n/)
  const baseName = name.replace(/\.md$/, '')
  const isBuildLine = /^[IL]-/.test(baseName)
  const isAcceptance = /^V-/.test(baseName)
  const touchesProduct = /(^|[\s`（(])(src|electron)\//m.test(text)
  const touchesCode = /(^|[\s`（(])(src|electron|tests|scripts)\//m.test(text)
  const scopedFiles = scopedProdOrScriptFiles(text)
  const rawConfigOnly = /^声明：纯(配置|文档|测试)/m.test(text)
  const configOnly = rawConfigOnly && scopedFiles.length === 0
  if (rawConfigOnly && scopedFiles.length > 0) {
    problems.push(`范围含产品 / 生产脚本文件（${scopedFiles.slice(0, 3).join('、')}），禁止写「声明：纯配置/文档/测试」绕过走查与快检`)
  }

  problems.push(...localFullRunProblems(text))
  // 4b 改产品界面结构的实现线，要先找出「量到它的走查」并在本机跑（走查 CI 不跑）。
  // 来由：2026-11-14 窄窗外壳 PR 把 Skill 钮的文字包进一个 span，线上才跑的一条走查用「子元素 == ['svg']」量这颗钮，推上去才红。
  if (isBuildLine && touchesProduct && !configOnly && !text.includes('量到它的走查')) {
    problems.push('改产品代码的实现线要写明：改了哪些带 data-* 标记的元素，就在 tests/ux 里按标记找出「量到它的走查」（walk 和 .test.mjs 两种文件都算），全部在本机跑一遍；任务书里补一句含「量到它的走查」的话')
  }
  // 4d 要交 PR 正文草稿的实现线，必须自己先跑一遍正文判据（来由：2026-11-14 发送前核输入那条线交回的正文缺 5 节，协调补了三轮）。
  if (isBuildLine && /\.tmp-pr-body\.md/.test(text) && !text.includes('check-pr-judgement')) {
    problems.push('这份任务书要线交 PR 正文草稿，缺一句让它自己先跑正文判据：NOMI_PR_BODY="$(cat .tmp-pr-body.md)" NOMI_PR_JUDGEMENT_STAGE=merge node scripts/check-pr-judgement.mjs --pr（除「独立验收」几条外要清零，输出贴进报告）')
  }
  // （原 4g「新加扫描守卫要登记进推送前扫描名单」11-21 删：按写法扫描只算提示；登记核对由 4h 的推送前快检整套覆盖。）
  // 4h 实现线交回前自己把推送前快检整套跑一遍（来由：2026-11-17 一晚上三条线的推送各被拦一次，都是推送前快检里有、线自己没跑的）。
  if (isBuildLine && touchesProduct && !configOnly && !text.includes('pre-push-contracts')) {
    problems.push('实现线任务书缺一句：提交后、交回前跑一遍推送前快检 `env NOMI_PR_BODY_FILE=.tmp-pr-body.md node scripts/pre-push-contracts.mjs`（约 2 分钟，走锁），红的修完再交')
  }
  // 4f 改代码的实现线，交回前要对自己改过的文件跑代码检查，新增警告为 0（来由：2026-11-14 修补线留了没用到的变量，推送前才红）。
  if (isBuildLine && touchesCode && !/^声明：纯(配置|文档)/m.test(text) && !/eslint/i.test(text)) {
    problems.push('改代码的实现线，交回前要对自己改过的文件跑代码检查，任务书里补一句：npx eslint $(git diff --name-only origin/main...HEAD -- "*.ts" "*.tsx" "*.mjs")，新增警告为 0')
  }
  // 4g（原编号沿用）给已开 PR 做修补的实现线，交的是并进完整正文之后的正文，并自己跑过正文判据（来由：2026-11-14 参数面板修补线只交增补，被挡）。
  if (isBuildLine && /正文增补|body-addendum/.test(text) && !text.includes('check-pr-judgement')) {
    problems.push('这份任务书让线交 PR 正文增补，要改成：把增补并进现有完整正文（gh pr view <号> --json body 取）存成 .tmp-pr-body.md，自己跑 NOMI_PR_BODY="$(cat .tmp-pr-body.md)" NOMI_PR_JUDGEMENT_STAGE=merge node scripts/check-pr-judgement.mjs --pr，除「独立验收」几条外清零')
  }
  // 5b 把拍板清单 / 板源放进仓库的实现线，必须写明别家产品的截图不进仓库（来由：2026-11-14 参数面板线把带同类产品真截图的板源整目录入库）。
  if (isBuildLine && /docs\/design\/boards\/|拍板清单入库|板源入库/.test(text) && !/截图不进仓库/.test(text)) {
    problems.push('这份任务书要把拍板清单 / 板源放进仓库，缺一句「别家产品的截图不进仓库」（图放设计资料库，板上只写指路；入库前在板目录里搜一遍图片）')
  }
  // 5 出图、方向复盘、碰了反复修的地方（热点 / 引用方向检查文档），都要点明难在哪。
  if (!isAcceptance) {
    const draws = /(出|画|交)(一版|几张)?(探索图|样张|探索稿|板稿)/.test(text) && !/^L-/.test(baseName) && !configOnly
    const ridesHotspot = hotspot || /docs\/engineering\/direction-checks\/[^\s`#)]+\.md/.test(text)
    problems.push(...hardPartProblems(text, { name, needed: draws || ridesHotspot }))
  }
  // 6 界面验收任务书，必须要求每个控件真点一次并写下点完之后创作者看见什么。
  if (isAcceptance && /界面|真窗|拍板/.test(withoutNegatedMentions(text)) && !/各点一次|真点一次|每个控件.*点/.test(text)) {
    problems.push('界面验收任务书要写明「每个控件真点一次，并写下点完之后创作者看见什么」')
  }
  // 7 要起真窗验证的任务书，必须指向共用的验证驱动和技能（来由：2026-11-15 量过 83 条线，36 条各自现写驱动脚本，用常驻驱动的 0 条）。
  if (/真窗|真 App|真点|每个控件真点一次|起窗|截图/.test(withoutNegatedMentions(text)) && !/^声明：不起窗口/m.test(text)) {
    for (const need of ['verify-nomi', 'verify-line-meter']) {
      if (!text.includes(need)) {
        problems.push(`这份任务书要起真窗验证，却没提 ${need}：验证一节写「用 verify-nomi 技能（node tests/ux/ui.mjs up … → goto <功能名>）」，点名从哪个 goto 名出发、读回哪个标记或文案，并要求报告交 node scripts/verify-line-meter.mjs <证据目录> 那一行；确实不起窗口就写一行「声明：不起窗口」`)
      }
    }
  }
  // 8 登记自写 / 新增通用能力的任务书，必须要求把查证写成设计卡里的「## 先查别人」一节，并在交回前带正文跑那道门岗。
  if (isBuildLine && /登记[^\n]{0,12}自写|自写[^\n]{0,12}登记|self-written\.json|新增功能|新增通用/.test(text) && !/^声明：不登记自写/m.test(text)) {
    for (const need of ['先查别人', 'check-pr-judgement']) {
      if (!text.includes(need)) {
        problems.push(`这份任务书涉及自写 / 新增能力，却没提 ${need}：要求线在设计卡里写「## 先查别人」一节（每条带 URL 或 file:line 出处，只写真打开看过的），交回前跑 NOMI_PR_BODY="$(cat .tmp-pr-body.md)" node scripts/check-pr-judgement.mjs --pr；不登记自写就写一行「声明：不登记自写」`)
      }
    }
  }
  // 10 照拍板图做界面的实现线：要有「元素 × 状态 → 图上哪一块 → 组件 → 断言」对照表，交付要有并排图（来由：2026-11-16 付费确认拆 3 轮、模型面费用 5 轮，拍板图 / 清单 / 断言各说一套）。
  if (isBuildLine && !configOnly && /docs\/design\/boards\/|\.board\.json|拍板图|照板|照样张|对样张/.test(text)) {
    const row = /^对照表：\s*(\S.*)$/m.exec(text)
    const waived = row && /^不照板实现\s*[：:]\s*\S/.test(row[1])
    const tablePath = row && !waived ? row[1].split(/[\s（(，,]/)[0].replace(/^`|`$/g, '') : ''
    if (!row) problems.push('这份任务书照拍板图做界面，缺「对照表：<路径>」一行：派之前先由一条不写实现的线出「元素 × 状态 → 图上哪一块 → 组件 → 断言」对照表，任务书和断言只从表里抄；不是照板实现就写「对照表：不照板实现：<理由>」')
    else if (!waived && !fs.existsSync(tablePath)) problems.push(`「对照表：」指的文件不存在：${tablePath}。先出表再派`)
    if (!waived && !/并排图/.test(text)) {
      problems.push('照拍板图做界面的任务书，交付里要写明：每个已认领（implemented）的元素 × 每个状态，交同一次提交上出的「拍板图 | 真截图」并排图和一份逐行索引（元素 id · 状态 · 文件名 · 提交号），另一条线逐态核过才合')
    }
  }
  // 11 要本机回环 / 替身收报文的任务书（来由：2026-11-20 #1567 两轮验收没过都不是产品错：把「不碰代理」读成连子进程 NO_PROXY 也不许；自写探针没走改道）。
  const wantsLoopback = /本机回环|回环假服务|替身|本机假服务/.test(text)
  if (wantsLoopback && /不(改|碰|动)[^\n]{0,24}代理/.test(text) && !/NO_PROXY/.test(text)) {
    problems.push('这份任务书要走本机回环，又写了「不碰代理」类禁令，却没写清子进程 NO_PROXY 的口径：补一句「给自己起的子进程加 NO_PROXY=127.0.0.1,localhost 是允许的，不是停点」')
  }
  if (wantsLoopback && /报文|请求体|请求 ?body|\bPOST\b/.test(text)) {
    if (!/NOMI_TEST_NETWORK_REDIRECTS|startRehearsalStandIn/.test(text)) {
      problems.push('这份任务书要读替身收到的报文，却没点名现成改道：写明用 NOMI_TEST_NETWORK_REDIRECTS（源站 → 本机替身）或 startRehearsalStandIn，不让线自写函数级探针去接供应商地址')
    }
    if (!/金丝雀/.test(text) || !/金丝雀不过|替身收不到|函数级探针顶替/.test(text)) {
      problems.push('这份任务书要读替身报文，缺金丝雀两句：「先跑一条金丝雀，替身日志里有一行带方法、路径、请求体」和停点「金丝雀不过（替身收不到）就停这一步、写卡在哪，不许改用函数级探针顶替」')
    }
  }
  // 12 / 13 派给 Claude 子线（标题写 Claude）的任务书。
  const firstLine = lines[0] ?? ''
  // 12 临时文件不进共用草稿目录（来由：2026-11-21 两条 Claude 线都往协调会话的 scratchpad 写 commit-msg.txt，互相覆盖）。
  if (/Claude/.test(firstLine) && !/不(写|进|放)[^\n]{0,8}(草稿目录|scratchpad)/.test(text)) {
    problems.push('派给 Claude 子线的任务书缺一句：「提交说明、正文草稿、临时脚本和证据一律放 <证据目录>/<线名>/，不写草稿目录（scratchpad，几条线共用、会互相覆盖）」（<证据目录> 写任务书自己指定的目录）')
  }
  // 13 写代码的要在独立工作树里干，不能指定别人的现成工作树去写（来由：2026-11-21 L-editor-owner-door 指定别人的工作树，钩子拦了写）。
  if (/Claude/.test(firstLine) && /实现线|修补线|写代码/.test(firstLine) && !/独立工作树|isolation/.test(text)) {
    problems.push('派给 Claude 写代码子线的任务书要写明「在你自己的独立工作树里做（派时 isolation: worktree）；要接已有分支就 git checkout -b <分支>-2 <旧头>，旧工作树只读」，不要指定别人的工作树去写')
  }
  return problems
}

/** 返回缺项说明数组（空 = 通过）；热点只读 Git，提示写入 warnings。 */
export function checkDispatchBrief(text, {
  name = '',
  implementation = isImplementationBrief(text, name),
  design = isDesignBrief(text, name),
  acceptance = false,
  root = REPO_ROOT, ref = 'origin/main', warnings = [], seamOptions = {},
} = {}) {
  const problems = []
  // 「」引号里、代码块里的是举例（讲反面例子、测试样本），不是指令。
  const instructions = text.replace(/```[\s\S]*?```/g, '').replace(/「[^」\n]*」/g, '')
  const wide = WHOLE_REPO_DELETE.exec(instructions)
  if (wide) problems.push(`删除范围写成了「搜到就删」（${wide[0].slice(0, 40)}）：按归属列出只许改的文件，搜索只用来最后核对剩下什么`)
  problems.push(...modelRoutingProblems(text))
  if (!implementation && !design && !acceptance && isReadOnlyBrief(text, name)) {
    for (const c of CHECKS) if (c.key !== '不碰清单' && !c.re.test(text)) problems.push(`缺${c.key}：${c.readOnlyHint ?? c.hint}`)
    return [...problems, ...localFullRunProblems(text), ...hardPartProblems(text, { name })]
  }
  for (const c of CHECKS) if (!c.re.test(text)) problems.push(`缺${c.key}：${c.hint}`)
  const n = roundNumber(text)
  if (n >= 3 && !REVIEW_REF.test(text)) problems.push(`这是第 ${n} 轮修补：同一处第 3 轮就停，改派类根因复盘（docs/engineering/direction-check-template.md），任务书里要引用复盘文档`)
  if (MODEL_FACING_TOOL_CHANGE.test(text) && !MODEL_FACING_TOOL_CHECKLIST.test(text)) problems.push('讲到模型可见工具改动：任务书必须引用 docs/engineering/model-facing-tool-checklist.md（先调研再动代码）')
  if (implementation && !DELETE_ANSWER.test(text)) problems.push('缺「删掉：」一行：先答这件事能不能直接删（选 / 不选，加一句理由），再写怎么修或怎么做（CLAUDE.md P5 三条路）')
  if (implementation || design) {
    if (!hasConcreteOwner(instructions)) problems.push(OWNER_HINT)
    problems.push(...callerAnswerProblems(text))
  }
  if (implementation || acceptance) problems.push(...goalContractProblems(text, { implementation }))
  const formatInstruction = '报告第一行以『通过』或『不通过』开头'
  const acceptanceTitle = /^\s*(?:#{1,6}\s+)?V-/.test(text.split('\n', 1)[0])
  if ((acceptance || acceptanceTitle || isAcceptanceBrief(text, name)) && !text.includes(formatInstruction)) {
    problems.push(`验收任务书缺报告格式说明，请补上「${formatInstruction}」。`)
  }
  const scope = briefSection(text, '范围|scope').split(/^\s*(?:不在范围|范围外)[：:]/m, 1)[0]
  // 流程批准不是界面拍板，明确排除的界面也不触发设计要求。
  const interfaceText = withoutNegatedMentions(text).replace(/^\s*(?:不在范围|范围外)[：:][^\n]*/gm, '').replace(/[^。\n]*用户[^。\n]*拍板[^。\n]*/g, (sentence) => /界面|样张|拍板图/.test(sentence) ? sentence : '')
  const scopedPaths = [...new Set([...scope.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]))]
  if ((/界面|样张|拍板/.test(interfaceText) || scopedPaths.some((file) => /^src\/.+\.tsx$/.test(file) && !/\.(test|spec)\.tsx$/.test(file))) && !/docs\/design\/nomi-design-system\.md(?:#[^\s`)]*)?/.test(text)) {
    problems.push('缺设计系统引用：范围含 src/ 下 .tsx 界面文件或正文提到界面 / 样张 / 拍板时，必须引用 docs/design/nomi-design-system.md（可带章节）')
  }
  const files = scopedPaths.filter((file) =>
    !path.isAbsolute(file) && !file.split(/[\\/]/).includes('..') && fs.existsSync(path.join(root, file)) && fs.statSync(path.join(root, file)).isFile())
  const hits = files.length ? findHotspots(root, files, { ref }) : []
  const fileHits = hits.filter((hit) => !hit.unit && hit.reasons.some((reason) => !reason.startsWith('目录 ')))
  const advisory = hits.filter((hit) => !fileHits.includes(hit))
  if (advisory.length) warnings.push(`仅提示（目录 / 概念热点，不拦）：\n${advisory.map((hit) => `${hit.path}：${hit.reasons.join('；')}`).join('\n')}`)
  if (fileHits.length && !/docs\/engineering\/direction-checks\/[^\s`#)]+\.md(?:#[^\s`)]*)?/.test(text)) {
    problems.push(`${directionMessage(fileHits)}\n先派独立方向检查，并在任务书引用 docs/engineering/direction-checks/ 下的方向检查文档`)
  }
  problems.push(...seamProblems(text, { root, ref, ...seamOptions }))
  problems.push(...orchestrationProblems(text, { name, hotspot: fileHits.length > 0 }))
  return problems
}

// ⑭ 写审分离护栏（仅在任务书同时显式声明作者模型与评审模型时触发，零误伤旧任务书）。
const AUTHOR_MODEL_LINE = /^[ \t]*(?:[-*][ \t]*)?\**(?:作者模型|实现模型)\**[ \t]*[：:][ \t]*(\S.*)$/m
const REVIEW_MODEL_LINE = /^[ \t]*(?:[-*][ \t]*)?\**(?:评审模型|验收模型)\**[ \t]*[：:][ \t]*(\S.*)$/m
const CROSS_MODEL_WAIVER = /跨模型不可用理由\s*[：:]\s*\S+/

function detectModelFamily(label) {
  const s = String(label ?? '').toLowerCase()
  if (/claude|opus|sonnet|haiku/.test(s)) return 'claude'
  if (/gemini|neon|carbon|helium|hydrogen|antigravity/.test(s)) return 'gemini'
  if (/codex|astra|gpt-|openai/.test(s)) return 'openai-codex'
  return null
}

/** 显式作者/评审模型写审分离检查（Writer ≠ Reviewer）；未写声明的旧任务书返回空数组。 */
export function modelRoutingProblems(text) {
  const body = String(text ?? '').replace(/```[\s\S]*?```/g, '').replace(/「[^」\n]*」/g, '')
  const authorModel = AUTHOR_MODEL_LINE.exec(body)?.[1]?.trim() ?? ''
  const reviewModel = REVIEW_MODEL_LINE.exec(body)?.[1]?.trim() ?? ''
  const authorFamily = detectModelFamily(authorModel)
  const reviewFamily = detectModelFamily(reviewModel)
  if (authorFamily && reviewFamily && authorFamily === reviewFamily && !CROSS_MODEL_WAIVER.test(body)) {
    return [`违反写审分离（作者模型：${authorModel}；评审模型：${reviewModel}，同属 ${authorFamily} 家族）：请换跨家族模型做独立评审，确因不可用时写「跨模型不可用理由：<原因>」。`]
  }
  return []
}

/**
 * T-8 自动发现触点 2：派工书校验时，按任务书提到的 src/ / electron/ 路径自动输出「已有主人与现成库」速查
 * （不依赖 Claude Code PreToolUse hook，覆盖蜂群 worker / Antigravity / Codex 等所有宿主，严格 ≤ 2500 字节）。
 */
export function briefCapabilityHints(text, { root = REPO_ROOT, registries = null } = {}) {
  const paths = briefPaths(text).filter((p) => /^(?:src|electron)\//.test(p) && !/\.(?:test|spec|e2e)\.[^.]+$/.test(p))
  if (paths.length === 0) return ''
  const { buildCapabilityIndex, loadRegistries } = capabilityIndexMod()
  let loaded = registries
  if (!loaded) {
    try { loaded = loadRegistries(root) } catch { return '' }
  }
  const primary = paths[0]
  const index = buildCapabilityIndex({ ...loaded, targetRel: primary, maxBytes: 2200 })
  if (!index.text) return ''
  return `【动手前自动发现 · 已有主人与现成库（按任务范围 ${primary}${paths.length > 1 ? ` 等 ${paths.length} 处` : ''}）】\n${index.text}`
}

// 直接上游包含类型消费者；有界遍历只沿运行时依赖。
// 调用到它的地方：任务书点到的函数跑两层 door-map，点到的文件数谁在用它导出的东西，写进任务书末尾（线打开任务书就看得到，不用自己想起来查）。
// 怎么算没用：接下来 10 件「漏另一处」里，清单本来就含漏点的少于 3 件就删掉，2027-01-07 复查。
const SITES_HEADING = '## 调用到它的地方（自动）'
const SITES_LIMIT = 20
export const withoutCallerSites = (text) => text.split(`\n${SITES_HEADING}`)[0]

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

// 派工词里提到的 briefs 目录下的文件，不都是任务书：还有被审的方案、清单、共用规矩、要写出来的产物。
// 任务书 = 文件名「大写字母-」开头（I- / R- / V- …），或路径前面紧挨着写了「任务书：」「派工书：」。
// 一份都认不出来就全查（宁可多查）；派工词自己写了范围和停点的，它自己就是任务书，提到的都是材料。
// 来由：2026-12-26 一次派八个人，审方案的派工词里点到方案本身，方案也被当任务书查，来回拦了三轮。
const BRIEF_PATH = /(?:[A-Za-z]:)?[\\/](?:[^\s'"`<>「」（）()，。；、：:]*[\\/])?briefs[\\/][^\s'"`<>「」（）()，。；、：:]*?\.md(?![\w-])/g
export function dispatchBriefFiles(prompt) {
  const text = String(prompt ?? '')
  const mentions = [...text.matchAll(BRIEF_PATH)].map((m) => ({
    file: m[0],
    brief: /^[A-Z]+-/.test(path.win32.basename(m[0])) || /(?:任务书|派工书)\s*[：:]?\s*[`'"（(]?$/.test(text.slice(0, m.index)),
  }))
  const named = mentions.filter((m) => m.brief)
  const selfContained = CHECKS.every((c) => c.key === '不碰清单' || c.re.test(text))
  return [...new Set((named.length || selfContained ? named : mentions).map((m) => m.file))]
}

/** 末尾要自动写上「有几处、谁在改」的几份：上面认出来的，加上写在「任务书」后面的 .md / .txt，不看放在哪个目录；中间只许隔「全文在」「先读完再照它做」这类话。
 * 放得比检查宽，因为它只往末尾添一段，认多了也不拦谁。 */
const NAMED_BRIEF = /(?:任务书|派工书)(?:全文|就?在|是|这个文件里?|先|再|然后|从头|整份|完整|严格|通读|读[完透]?|一遍|照着?|它|办|做|[\s*`'"「（()）《，,、：:])*((?:[A-Za-z]:)?[\\/][^\s'"`<>「」（）()，。；、：:]*?\.(?:md|txt))(?![\w-])/g
export const briefsToTell = (prompt) => [...new Set([...dispatchBriefFiles(prompt), ...[...String(prompt ?? '').matchAll(NAMED_BRIEF)].map((match) => match[1])])]

const ownText = (text) => withoutCallerSites(text.split(`\n${OPEN_WORK_HEADING}`)[0])
/** 有几处、谁在改，写进任务书末尾；再派一次先去掉旧的那两段。断网、没装 gh、不在仓库里都照样派工。返回说给派工人的几句话。 */
async function addWhatIsThere(file) {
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
    ? await section('谁正在改同样的文件', () => openWorkText(openWorkRoot(REPO_ROOT), () => ({ places: workPlaces(text, name) })))
    : ''
  const after = [places ? withCallerSites(text, places) : text, ...(others ? [`${OPEN_WORK_HEADING}\n\n${others}\n`] : [])]
  const joined = after.length > 1 ? `${after[0].trimEnd()}\n\n${after[1]}` : after[0]
  if (joined !== before) fs.writeFileSync(file, joined)
  return notes
}

/** 查一份任务书。problems 空 = 通过。 */
function checkFile(file) {
  const text = ownText(fs.readFileSync(file, 'utf8'))
  const name = path.basename(file)
  const warnings = []
  const problems = checkDispatchBrief(text, { name, acceptance: isAcceptanceBrief(text, file), warnings })
  if (problems.length) return { warnings, problems, notes: [] }
  const notes = [briefCapabilityHints(text)].filter(Boolean)
  notes.push(isReadOnlyBrief(text, name)
    ? '派工书检查：按只读线查，范围和停点齐全。'
    : '派工书检查：范围、不碰清单、停点、删不删、归谁、调用方、删除范围齐全，第 3 轮复盘、模型可见工具清单、目标合同、热点方向检查与设计系统引用检查通过。')
  return { warnings, problems, notes }
}

const report = (file, problems) => `派工书检查：${problems.length} 项缺失（${path.basename(file)}）\n${problems.map((p) => `  · ${p}`).join('\n')}`

/** 派工钩子：stdin 是 Claude 给 PreToolUse 钩子的 JSON。缺项写 stderr、返回 2；通过不出声。 */
async function checkPrompt() {
  let prompt
  try { prompt = JSON.parse(fs.readFileSync(0, 'utf8'))?.tool_input?.prompt } catch { return 0 }
  let blocked = false
  for (const file of dispatchBriefFiles(prompt).filter((candidate) => fs.existsSync(candidate))) {
    const { warnings, problems } = checkFile(file)
    if (!problems.length) continue
    blocked = true
    console.error([...warnings, report(file, problems)].join('\n'))
  }
  if (!blocked) for (const file of briefsToTell(prompt)) if (fs.statSync(file, { throwIfNoEntry: false })?.isFile()) await addWhatIsThere(file)
  return blocked ? 2 : 0
}

async function main() {
  const file = process.argv[2]
  if (file === '--prompt') return checkPrompt()
  if (!file || !fs.existsSync(file)) { console.error('用法：node scripts/check-dispatch-brief.mjs <任务书.md>'); return 2 }
  const { warnings, problems, notes } = checkFile(file)
  for (const warning of warnings) console.warn(warning)
  if (problems.length) { console.error(report(file, problems)); return 1 }
  for (const note of [...notes, ...await addWhatIsThere(file)]) console.log(note)
  return 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => { process.exitCode = code })
}
