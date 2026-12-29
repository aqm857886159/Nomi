// 技能与提示词页面的多语言人话文案加载器（中 / 英 / 日）。
// 不修改仓库 skills/ 正文：中文长文译稿放 marketing/content/skills/<name>.zh-CN.md，
// 中文配方一句说明放 marketing/content/skills/zh-copy.json，日文全量标题与说明放 ja-copy.json，
// 提示词开源合集中文标题与说明放 marketing/content/prompts/zh-collections.json。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const SKILLS_CONTENT_DIR = path.join(root, 'marketing/content/skills')
const PROMPTS_CONTENT_DIR = path.join(root, 'marketing/content/prompts')

const loadJson = (file) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {})

let cache
function loadTables() {
  if (!cache) {
    cache = {
      zhSkills: loadJson(path.join(SKILLS_CONTENT_DIR, 'zh-copy.json')),
      jaSkills: loadJson(path.join(SKILLS_CONTENT_DIR, 'ja-copy.json')),
      zhCollections: loadJson(path.join(PROMPTS_CONTENT_DIR, 'zh-collections.json')),
    }
  }
  return cache
}

/** 技能在目标语言下的人话标题。日文若遇到新加技能未登记译名，也自带假名后缀，不因漏登记报错。 */
export function skillTitle(item, locale) {
  if (locale === 'ja') {
    const entry = loadTables().jaSkills[item.name]
    if (entry?.title) return entry.title
    return `${item.title.en ?? item.name}（スキル）`
  }
  return item.title[locale] ?? item.title['zh-CN']
}

/** 技能在目标语言下的一句人话说明（用它能做成什么）。优先取专用一句人话与 creatorSummary。 */
export function skillSummary(item, locale) {
  if (locale === 'zh-CN') {
    return loadTables().zhSkills.summaries?.[item.name]
      ?? item.creatorSummary?.['zh-CN']
      ?? item.summary['zh-CN']
  }
  if (locale === 'ja') {
    const entry = loadTables().jaSkills[item.name]
    if (entry?.summary) return entry.summary
    return `${skillTitle(item, 'ja')}を使って制作の進め方とプロンプトを整理します。`
  }
  return item.creatorSummary?.en ?? item.summary.en ?? item.summary['zh-CN']
}

/** 读取某个技能的中文正文：优先取 marketing/content/skills/<name>.zh-CN.md 译稿，否则清理原文开头的双语英文提示后返回。 */
export function skillChineseBody(name, fallbackBody = '') {
  const file = path.join(SKILLS_CONTENT_DIR, `${name}.zh-CN.md`)
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim()
  return String(fallbackBody ?? '').replace(
    /^> Nomi: Duration, resolution, and reference-asset counts follow the parameters of the model selected in Nomi; upstream limits cited below are for reference only\.\s*(时长[^\n]+?)\s*Camera language quick-reference table \(preserved from `dexhunter\/seedance2-skill`, MIT\) is in `references\/dexhunter-camera-table\.md`\./m,
    '> Nomi 说明：$1 运镜速查表（保留自 `dexhunter/seedance2-skill`，MIT）见 `references/dexhunter-camera-table.md`。',
  )
}

/** 判断一段正文或提示词是否主要为英文（汉字极少且有连贯英文词）。 */
export function isEnglishText(text) {
  const raw = String(text ?? '')
  const zhCount = (raw.match(/[\u4e00-\u9fff]/g) ?? []).length
  const enWords = (raw.match(/\b[A-Za-z]{3,}\b/g) ?? []).length
  return enWords >= 12 && zhCount < 16
}

/** 判断一段文字是否包含大段英文（非纯中文说明）。 */
export function hasEnglishSentence(text) {
  return /\b[A-Za-z][A-Za-z0-9'-]*(?:\s+[A-Za-z][A-Za-z0-9'-]*){5,}/.test(String(text ?? ''))
}

/**
 * 把英文的 source.changes 在中文/日文页面上转成对应语言，避免中文/日文出处块里夹着大段英文。
 * 英文页原样保留 source.changes；中文页若原文已是中文则原样保留。
 */
export function localizedChanges(itemOrSource, locale) {
  const changes = itemOrSource?.source ? itemOrSource.source.changes : itemOrSource?.changes
  const license = itemOrSource?.license
  if (!changes) return null
  if (locale === 'en') return changes
  if (locale === 'ja') {
    return license === 'AGPL-3.0-only'
      ? 'Nomiのキャンバスやタイムライン制作向けに整理した公式スキルです。'
      : '公開リポジトリの知見をNomi標準のSKILL.md形式に整理し、出典とライセンスを明記しています。'
  }
  if (!hasEnglishSentence(changes)) return changes
  if (license === 'AGPL-3.0-only') {
    return '补充了技能库目录元数据，并按 Nomi 的画布、分镜与时间轴流程做了适配。'
  }
  return '基于原开源仓库整理为 Nomi 标准 SKILL.md 技能包，补充目录元数据并保留原仓库出处与许可证全文。'
}

/** 开源合集在中文页上的条目译名与一句中文说明（提示词原文若是英文，保留原文并在上方给出中文说明）。 */
export function zhCollectionEntry(collectionId, index, fallbackTitle) {
  const list = loadTables().zhCollections[collectionId]
  const entry = Array.isArray(list) ? list[index] : null
  if (!entry) return { title: fallbackTitle, note: null }
  return { title: entry.title || fallbackTitle, note: entry.note || null }
}
