// 「新上架」页的唯一 owner：记录形状、能不能用的三种状态、谁可以出这种页。
//
// 记录在 marketing/content/launches/<slug>.json。一个 /models/<slug> 只有一个主人：
// 有记录就出新上架页；写齐正式介绍（marketing/content/models）时必须删掉记录。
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

/** 有成片才出页：卡片、页面、门岗都问这一个。没片子的记录只是待拍，官网上看不见。 */
export const hasClip = (launch) => Boolean(launch.sample?.clip?.src && launch.sample.clip.poster)

const hasVerdict = ({ result }) => result?.verdict === 'yes' || (['half', 'no'].includes(result?.verdict) && Boolean(result.note?.['zh-CN'] && result.note.en))

export const publishedLaunches = (dir) => listLaunches(dir).filter(hasClip)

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
    if (hasEditorial(launch.slug)) errors.push(`${at}: 这个模型已经有正式介绍页，删掉新上架记录`)
    if (!pricingMap[launch.slug]?.rows?.length) errors.push(`${at}: marketing/content/prices/apimart.json 里没有它的价（没上架不出页）`)
    if ('status' in launch) errors.push(`${at}: 不许手填状态`)
    if (launch.sample?.clip && !launch.sample.asked.every(hasVerdict)) errors.push(`${at}: 有样片就要逐条写结果（asked[].result.verdict 是 yes / half / no，后两种带中英 note）`)
  }
  return errors
}
