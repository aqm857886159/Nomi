// 「新上架」页的唯一 owner：记录形状、能不能用的三种状态、谁可以出这种页。
//
// 记录在 marketing/content/launches/<slug>.json。一个 /models/<slug> 只有一个主人：
// 独立新上架页和正式介绍不能重复。guide 只给已有介绍补作品与上手记录，沿用原网址。
// 「Nomi 里能不能用」永远从数据算：目录（site-data.json）+ 各正式版带过哪些模型（release-dates.json）。
// 记录里没有、也不许有手填的状态。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { compareVersions, parseStableVersion } from '../../site/released-version.mjs'
import { catalogEligibleModels, modelEditorial } from './data.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
export const LAUNCHES_DIR = path.join(root, 'marketing/content/launches')
const RELEASES_FILE = path.join(root, 'marketing/data/release-dates.json')

export function listLaunches(dir = LAUNCHES_DIR) {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')))
}

/** 老的独立样片仍然需要成片。创作者案例另由作品清单和署名决定，不要求另拍。 */
export const hasClip = (launch) => Boolean(launch.sample?.clip?.src && launch.sample.clip.poster)

// 交接的样片有成片但其余画面仍在占位时，不能把草稿放进模型库、站点地图或正常构建。
export const standaloneReady = (item) => !item.guide && hasClip(item) && !item.pendingSwaps?.length
  && (item.shots ?? []).every((shot) => shot.clip?.id && shot.clip.poster)

const hasVerdict = ({ result }) => result?.verdict === 'yes' || (['half', 'no'].includes(result?.verdict) && Boolean(result.note?.['zh-CN'] && result.note.en))

export function modelLaunches(dir) {
  const entries = listLaunches(dir)
  return {
    standalone: entries.filter(standaloneReady),
    guides: new Map(entries.filter((item) => item.guide).map(({ slug, guide }) => [slug, guide])),
  }
}

export function guideProblems(guide) {
  const problems = []
  const both = (copy) => ['zh-CN', 'en'].every((locale) => typeof copy?.[locale] === 'string' && copy[locale].trim())
  const parts = [guide.hero, ...(guide.cases ?? [])]
  if (!guide.cases?.length || parts.some((item) => !item?.id || !both(item.label) || !both(item.note))) problems.push('首屏和用途需要对应的片段和双语说明')
  const prompts = guide.prompts ?? []
  const features = guide.features ?? []
  if (features.some((item, index) => item?.listen && (index !== 0 || !both(item.detail)))) problems.push('试听片要放在介绍开头，并给出中英文听辨说明')
  if (!features.length || features.some((item) => !item?.id || !both(item.label) || !both(item.note))) problems.push('模型介绍需要给每项能力配片段和双语说明')
  const ids = [...parts, ...prompts, ...features].map((entry) => entry?.id)
  if (new Set(ids).size !== ids.length) problems.push('同一条片段只能出现一次')
  if (parts.some((item) => item?.prompt)) problems.push('提示词示例请单列在 prompts，不要和作品重复')
  if (prompts.some((item) => !item?.id || !item.text?.trim() || !both(item.title) || !both(item.context))) problems.push('创作者提示词需要原文和双语说明')
  if (!guide.reviews?.length || guide.reviews.some((r) => !r.name || !URL.canParse(r.url) || new URL(r.url).protocol !== 'https:' || typeof r.vendor !== 'boolean' || !both(r.worked) || !both(r.watch))) problems.push('上手记录需要署名、原文链接、来源类型和双语得失')
  if (!guide.steps?.length || guide.steps.some((step) => !step.shot || !both(step.alt) || !both(step.title) || !both(step.text))) problems.push('操作步骤需要界面图和双语说明')
  if (!guide.compare?.length || guide.compare.some((c) => !both(c.when) || !c.slug || !c.row || (c.version && !both(c.version)))) problems.push('对比项缺目录数据、同档价格或双语说明')
  if (!both(guide.versionTip) || !both(guide.versionDetail)) problems.push('缺双语版本选择说明')
  return problems
}

export function loadModelSince(file = RELEASES_FILE) {
  return JSON.parse(fs.readFileSync(file, 'utf8')).modelSince ?? {}
}

/**
 * none：内置目录里还没有。next：目录里有，已发布的那一版没有。
 * available：已发布版带着它；since 是最早带它的版本号，说不出时为 null。
 */
export function launchStatus(slug, data, modelSince) {
  if (!catalogEligibleModels(data).some((model) => model.slug === slug)) return { state: 'none', since: null }
  if (!(slug in modelSince)) return { state: 'next', since: null }
  const since = modelSince[slug]
  if (since && compareVersions(parseStableVersion(since), parseStableVersion(data.releasedVersion)) > 0) return { state: 'next', since: null }
  return { state: 'available', since }
}

/** 目录里有就用目录的能力事实；没有才用记录里从接口文档抄来的那份。 */
export function launchFacts(launch, data) {
  return data.models.find((model) => model.slug === launch.slug)?.facts ?? launch.specs
}

export function validateLaunches({ launches, data, pricingMap, hasEditorial = (slug) => Boolean(modelEditorial(slug, 'zh-CN')) }) {
  const errors = []
  for (const launch of launches) {
    const at = `launches/${launch.slug}.json`
    const listed = data.models.some((model) => model.slug === launch.slug)
    if (listed && launch.specs) errors.push(`${at}: 模型已进目录，删掉 specs（能力只认目录，不留第二份）`)
    if (!listed && !launch.specs) errors.push(`${at}: 模型还没进目录，要从接口文档抄一份 specs`)
    if (launch.guide) {
      if (!listed || !hasEditorial(launch.slug)) errors.push(`${at}: 案例需要对应的目录和双语介绍`)
      if (launch.sample || launch.specs) errors.push(`${at}: 案例和独立样片不能各出一页`)
      errors.push(...guideProblems(launch.guide).map((problem) => `${at}: ${problem}`))
    } else if (hasEditorial(launch.slug)) errors.push(`${at}: 这个模型已经有正式介绍页，删掉新上架记录`)
    if (!pricingMap[launch.slug]?.rows?.length) errors.push(`${at}: marketing/content/prices/apimart.json 里没有它的价（没上架不出页）`)
    if ('status' in launch) errors.push(`${at}: 不许手填状态`)
    if (launch.sample?.clip && !launch.sample.asked.every(hasVerdict)) errors.push(`${at}: 有样片就要逐条写结果（asked[].result.verdict 是 yes / half / no，后两种带中英 note）`)
  }
  return errors
}
