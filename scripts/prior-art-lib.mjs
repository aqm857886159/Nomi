// 「先查别人」门岗的判据本体（R27 / R29 的派工侧，2026-09-07）。
//
// 守的不变量：**任何实施动作之前，必须有一份可复核的「别人做过没有」报告，而且实施方案里指得到它。**
//
// 起因（这一族的类根因）：系统只奖励「做出来」，不惩罚「没查」。派工单的视角天然是
// 「把这件事做出来」，于是每个执行体都从零开始写，而依赖里 / 仓库里 / 生态里早已有一份。
// 2026-09-06 #546 的 pi SDK 评审是这个机制的一次显形（五项能力各写了一份更差的），
// 但它不是 pi 特有的——只要「查」这一步靠人记得，高负载下它就必漏。R29 把「框架已有的能力
// 不许再长一份」做成了门岗；本门岗补的是它的上游：**决定要不要写之前的那次检索本身**。
//
// 判据形状（刻意可机读、不判内容质量）：
//   ① 计划文档：docs/plan/<日期>-*.md 里**如果写了**「## 先查别人」一节，节内至少 3 条**带出处**
//      （URL 或 file:line）的条目。没有出处的条目 = 没查，只是写了句「查过了」。
//   ② PR：登记变更，或登记路径 / 通用区的生产代码合计净增（含 fix），要求正文或所引方案给出开源实现。
//      登记变更和所引方案仍需三条出处。只改已有实现，正文可直接给一条开源代码链接。
// 老文档按**日期阈值**豁免：阈值之前的计划不追溯（追溯只会让门岗一上线就是一片红，然后被无视）。
//
// 判据住在 lib 里是为了能被 node-test 喂假仓库：门岗自己的测试如果只能跑真实文档，
// 它就只测得到「今天的存量」，测不到「明天新增一份没查就写的方案会不会红」（R17）。

import fs from 'node:fs'
import { isProductionCode, selfWrittenScope } from './self-written-lib.mjs'

/** 标题由设计卡模板声明，旧卡允许省掉格号；模板改名会同步改变抽节入口。 */
const sectionTitle = fs.readFileSync(new URL('../docs/engineering/design-card.md', import.meta.url), 'utf8')
  .match(/^\| (★0 [^（|]+)（/m)?.[1].trim()
if (!sectionTitle) throw new Error('设计卡模板缺少 ★0 格名')
const SECTION_HEADING = new RegExp(`^(#{2,3})\\s*(?:★0\\s*)?${sectionTitle.replace(/^★0\s*/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*$`)
/**
 * 出处认三种，前两种是文本判据，第三种要真去看文件在不在：
 *   ① http(s) 链接；② file:line（带行号的仓库路径）；
 *   ③ 指向仓库里**真实存在**的文件的链接（相对方案文档解析）。
 * 第三种是 2026-09-07 第一次真跑时补的：一条指向 docs/audit/xxx.md 的链接当然是出处，
 * 而且它比「含冒号数字」更强——门岗能自己去确认那个文件在不在，指不到就不算数。
 */
const SOURCE_URL = /https?:\/\/\S+/
const SOURCE_FILE_LINE = /[\w@./+-]+\.[A-Za-z0-9]+:\d+/
/** markdown 链接目标，以及裸写的仓库路径。 */
const LINK_TARGET = /\]\(([^)\s]+)\)|(?:^|[\s`(])((?:\.{1,2}\/|docs\/|src\/|electron\/|scripts\/|tests\/)[\w@./+-]+\.[A-Za-z0-9]+)/g

/** 把方案文档里的相对路径解析成仓库相对路径（不碰磁盘，纯字符串）。 */
export function resolveFromPlan(planFile, target) {
  const clean = String(target).split('#')[0].split('?')[0]
  if (!clean || /^[a-z]+:/i.test(clean)) return null
  const base = String(planFile).replaceAll('\\', '/').split('/').slice(0, -1)
  const segments = clean.startsWith('/') ? clean.slice(1).split('/') : [...base, ...clean.split('/')]
  const stack = []
  for (const segment of segments) {
    if (!segment || segment === '.') continue
    if (segment === '..') stack.pop()
    else stack.push(segment)
  }
  return stack.join('/') || null
}

/** 这一条目有没有出处。`fileExists` 拿仓库相对路径问「在不在」，不给就只认前两种。 */
function hasSource(planFile, line, fileExists) {
  if (SOURCE_URL.test(line) || SOURCE_FILE_LINE.test(line)) return true
  if (typeof fileExists !== 'function') return false
  for (const match of line.matchAll(LINK_TARGET)) {
    const resolved = resolveFromPlan(planFile, match[1] ?? match[2])
    if (resolved && fileExists(resolved)) return true
  }
  return false
}
const BULLET = /^\s*(?:[-*+]\s+|\d+[.)]\s+)/
const PLAN_DATE = /(?:^|\/)(\d{4}-\d{2}-\d{2})-/
const PLAN_REFERENCE = /docs\/plan\/[\w./+-]+\.md/g

/** 门岗上线日：这天（含）之后新建的计划文档才受本门岗管。 */
export const PRIOR_ART_THRESHOLD_DATE = '2026-09-07'
/** 一节里至少要有几条带出处的条目。模板四问（依赖 / 仓库 / 生态 / 自媒体）答满是 4，留 1 条余量。 */
export const PRIOR_ART_MIN_SOURCED_ENTRIES = 3
/** 报告模板的四层跨界提示，写进报错文案，省得每个人再去翻文档。 */
export const PRIOR_ART_TEMPLATE_QUESTIONS = [
  '分流判定（A 外调 / B 仓内单源演进）',
  'L1 底层机制与协议（跨界高用户量开源/SDK，带 file:line 或 blob URL）',
  'L2 同类画布/视频业务取舍（带出处）',
  'L3 交互编排、组件库与 Icon 语义 + 踩坑（论坛/issue/TikHub，带 URL）',
  'L4 收敛结论：直接引库 / 借心智 / 砍包袱 / 守护城河',
]

/** 从路径里取计划文档的日期前缀；没有日期前缀的一律当老文档（返回 null）。 */
export function planDate(file) {
  const match = PLAN_DATE.exec(String(file).replaceAll('\\', '/'))
  return match ? match[1] : null
}

// 只认指到源码的链接。普通网页、仓库首页、issue 和 README 不能替代实现对照。
// 这里只查链接形状，是否开源、代码是否相关由评审核实。
// 正向源码路径白名单：源头拒绝文档后缀、目录截断、多斜杠、紧贴正文与强调符绕过
const SOURCE_FILE_PATH = /(?:\/(?:Dockerfile|Makefile)|\.(?:[cm]?[jt]sx?|py|pyi|go|rs|java|kt|kts|swift|cc?|cpp|cxx|hh?|hpp|cs|rb|php|sh|bash|zsh|ps1|lua|sql|graphql|gql|proto|wasm|wat|vue|svelte|astro|css|scss|sass|less|json|jsonc|ya?ml|toml|zig|scala|cljs?|exs?|erl|hrl|dart|mm?|pl|nim|mli?|hs|tf|hcl|nix|gradle|cmake))$/i

function hasCodeLink(line) {
  for (const [raw] of line.matchAll(/https?:\/\/[\p{L}\p{N}\-._~:/?#@!$&+,;=%]+/gu)) {
    const link = raw.replace(/[.,;:!?~_*]+$/u, '')
    const url = URL.parse(link)
    if (!url || !SOURCE_FILE_PATH.test(url.pathname)) continue
    const target = url.host + url.pathname
    if (/^(?:github\.com|gitee\.com)\/[\w.-]+\/[\w.-]+\/(?:blob|raw)\/[^/]+\/.+/.test(target)
      || /^raw\.githubusercontent\.com\/[\w.-]+\/[\w.-]+\/[^/]+\/.+/.test(target)
      || /^gitlab\.com\/(?:[\w.-]+\/){2,}-\/(?:blob|raw)\/[^/]+\/.+/.test(target)
      || /^(?:codeberg\.org|bitbucket\.org)\/[\w.-]+\/[\w.-]+\/src\/[^/]+\/.+/.test(target)) return true
  }
  return false
}

/**
 * 抽出「先查别人」一节。返回 { found, entries, sourced, hasCode }：
 * entries = 节内的条目行，sourced = 其中带出处的那些。
 * 节的边界 = 下一个同级或更高级标题（更深的 #### 属于节内，允许分小标题）。
 */
export function extractPriorArtSection(markdown, { planFile = '', fileExists } = {}) {
  const lines = String(markdown ?? '').split('\n')
  let level = 0
  let start = -1
  for (let index = 0; index < lines.length; index += 1) {
    const match = SECTION_HEADING.exec(lines[index])
    if (!match) continue
    level = match[1].length
    start = index + 1
    break
  }
  if (start === -1) return { found: false, entries: [], sourced: [], hasCode: false }

  const body = []
  for (let index = start; index < lines.length; index += 1) {
    const heading = /^(#{1,6})\s/.exec(lines[index])
    if (heading && heading[1].length <= level) break
    body.push(lines[index])
  }
  const entries = body.filter((line) => BULLET.test(line) || /^\s*\|[^|]/.test(line))
  const sourced = entries.filter((line) => hasSource(planFile, line, fileExists))
  return { found: true, entries, sourced, hasCode: body.some(hasCodeLink) }
}

/**
 * 一份计划文档合不合格。返回错误数组（空 = 通过）。
 * `required: false`（计划文档的常规检查）：没有这一节不红，有就必须像样；
 * `required: true`（PR 引入通用能力时引用的那份方案）：必须有，而且像样。
 */
export function evaluatePlan(file, markdown, { fileExists, required = true, requireCode = false } = {}) {
  const section = extractPriorArtSection(markdown, { planFile: file, fileExists })
  if (!section.found) {
    if (!required) return []
    return [`${file}: 缺少「## 先查别人」一节 —— 实施之前必须先有一份可复核的检索报告。`
      + `\n      模板四问：${PRIOR_ART_TEMPLATE_QUESTIONS.join(' / ')}`]
  }
  if (section.sourced.length < PRIOR_ART_MIN_SOURCED_ENTRIES) {
    return [`${file}: 「先查别人」节只有 ${section.sourced.length} 条带出处的条目`
      + `（要求 ≥ ${PRIOR_ART_MIN_SOURCED_ENTRIES}，共 ${section.entries.length} 条）`
      + ' —— 没有 URL 或 file:line 的条目等于只写了句「查过了」。']
  }
  if (requireCode && !section.hasCode) return [`${file}: 「先查别人」节至少需要 1 条开源代码链接（如 GitHub /blob/ 文件链接）`]
  return []
}

/**
 * 计划文档侧的门岗。`plans` = Map<仓库相对路径, 正文>。
 * 只管日期 >= threshold 的文档；没有日期前缀的老文档不追溯。
 */
export function evaluatePlans({ plans, threshold = PRIOR_ART_THRESHOLD_DATE, fileExists }) {
  const errors = []
  for (const [file, markdown] of plans) {
    const date = planDate(file)
    if (!date || date < threshold) continue
    errors.push(...evaluatePlan(file, markdown, { fileExists, required: false }))
  }
  return errors
}

/**
 * 只评本次改动动过的计划文档（2026-10-02）。老方案里的 file:line / 链接是写它那天指向的文件；之后任何一次
 * 删除或搬家都会让它们「指不到」，于是每删一个脚本就多一份历史方案变红——门岗红灯里 prior-art 60 次，
 * 绝大多数是这一类登记摩擦。判据的本意是「新写的方案要有可复核的检索」，不是「历史方案的链接永远活着」。
 * changed = null（算不出本次改动）→ 退回全量判，不拿算不出来当通过。
 */
export function scopePlansToChanged(plans, changed) {
  if (!changed) return plans
  return new Map([...plans].filter(([file]) => changed.has(file)))
}

/** PR 正文里引用到的计划文档路径（去重，保序）。 */
export function referencedPlans(body) {
  const found = new Set()
  for (const match of String(body ?? '').matchAll(PLAN_REFERENCE)) found.add(match[0])
  return [...found]
}

// 两版登记取并集，删改登记不能把仍在增长的实现藏起来。仅在命中的生产文件间抵消增删。
function priorArtRequired({ registry, baseRegistry, files, registryChanged }) {
  const scopes = [...new Set([registry, baseRegistry].filter(Boolean))].map(selfWrittenScope)
  let touched = false
  let net = 0
  for (const file of files) {
    if (!isProductionCode(file.path) || !scopes.some((scope) => scope.generic(file.path) || scope.registered(file.path))) continue
    touched = true
    if (file.binary || !Number.isFinite(file.additions) || !Number.isFinite(file.deletions)) {
      if (file.status !== 'D') return true // 缺行数不能证明净删减
      continue
    }
    net += file.additions - file.deletions
  }
  return registryChanged || (touched && net > 0)
}

/** 正文和引用方案是两个可选的查证入口，任一个合格就通过。 */
export function evaluatePullRequest({ body, files = [], registry, baseRegistry, registryChanged = false, plans = new Map(), fileExists } = {}) {
  if (!priorArtRequired({ files, registry, baseRegistry, registryChanged })) return []
  const own = extractPriorArtSection(body, { fileExists })
  const errors = []
  if (own.found) {
    if (registryChanged && own.sourced.length < PRIOR_ART_MIN_SOURCED_ENTRIES) {
      errors.push(`PR 正文的「先查别人」节只有 ${own.sourced.length} 条带出处的条目（要求 ≥ ${PRIOR_ART_MIN_SOURCED_ENTRIES}）`)
    } else if (own.hasCode) return []
    else errors.push('PR 正文的「先查别人」节至少需要 1 条开源代码链接（如 GitHub /blob/ 文件链接）')
  }
  for (const file of referencedPlans(body)) {
    const markdown = plans.get(file)
    if (markdown === undefined) {
      errors.push(`PR 正文引用的方案不存在于本分支：${file}`)
      continue
    }
    const problems = evaluatePlan(file, markdown, { fileExists, requireCode: true })
    if (problems.length === 0) return []
    errors.push(...problems.map((error) => `PR 引用的方案不合格 → ${error}`))
  }
  if (!errors.length) errors.push('自写登记表变更或通用生产代码净增，须在「## 先查别人」节给出至少 1 条开源代码链接，或引用合格的 docs/plan/*.md 方案。')
  return errors
}
