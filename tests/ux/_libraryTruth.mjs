// 技能库 / 提示词库走查的数量真源：直接从内容本身推出，不在走查里抄常数。
//  - 技能：skills/ 经产品的发现器 + 唯一可见性谓词 isCreatorVisibleSkill（和技能库同口径）。
//  - 效果：同一批 skills/ 包经 getCuratedPrompts 投影（提示词库「内置·效果」各组）。
//  - 公开库来源：打包快照里出现、且仍在 PROMPT_SOURCES 里的 sourceId（离线兜底用的就是它）。
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

export async function libraryContentTruth() {
  await import('tsx')
  const { isCreatorVisibleSkill } = await import('../../electron/skills/skillStore.ts')
  const { discoverSkillRecords } = await import('../../electron/agentLane/laneSkillCatalog.mts')
  const { getCuratedPrompts } = await import('../../electron/promptLibrary/curatedPrompts.ts')
  const { PROMPT_SOURCES } = await import('../../electron/promptLibrary/promptSources.ts')
  const { records } = await discoverSkillRecords([{ path: path.join(repoRoot, 'skills'), origin: 'builtin' }])
  const seed = createRequire(import.meta.url)('../../electron/promptLibrary/promptLibrarySeed.json')
  const activeIds = new Set(PROMPT_SOURCES.map((source) => source.id))
  const publicSources = [...new Set(seed.map((prompt) => prompt.sourceId).filter((id) => id && activeIds.has(id)))].sort()
  return {
    skills: records.filter(isCreatorVisibleSkill).length,
    effects: getCuratedPrompts(records).length,
    publicSources,
  }
}
