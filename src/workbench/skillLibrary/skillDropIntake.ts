/**
 * 技能「拖进来」的收件层（2026-09-07）。
 *
 * 为什么要它（真实用户摩擦，本轮走查实拍）：
 *  ① 群里发来的技能是**一个 zip**，用户的第一反应是把它拖进面板——今天拖进来**什么都不会发生**
 *     （主进程的 will-navigate 守卫把默认导航挡了，于是连报错都没有，静默）。导入只有一条路：
 *     点「导入文件」→ 系统对话框。
 *  ② pi / bigpowers 这类生态里的技能是**一个文件夹**（`audit-code/SKILL.md`），
 *     系统对话框的 `accept` 选不中文件夹，用户得先自己压成 zip 才进得来——凭什么？
 *
 * 拖拽是**加速器不是新入口**（设计系统 §1.5.2：快捷键/手势不占常驻预算），
 * 所以这里不新增按钮，只让已有的技能库面板认得「松手」这个动作。
 *
 * 边界：这里只做**输入形状归一**（DataTransfer → 一个或多个 `{dirName, files}`），
 * 格式解析仍复用 `parseSkillImport.ts` 的既有导出，真正的安全校验仍在主进程
 * （`electron/skills/skillPackage.ts`）——渲染层的判断一律不可信。
 */
import { collectDropFolder, dropItemCount, DropScanLimitError, takeDropItems, type DirEntryLike, type DropEntryBudget } from '../assets/assetFileDropIntake'
export type { DirEntryLike } from '../assets/assetFileDropIntake'

import {
  MAX_DEPTH,
  isImportableTextPath,
  parseSkillImportFile,
  readFrontmatterName,
  type SkillImportParse,
} from './parseSkillImport'

/**
 * 「哪些路径收得进来」（文本扩展名 / 深度上限 / `scripts` `bin` `hooks` 可执行区）
 * 只有一份判据，住在 `parseSkillImport.ts`——zip 那条路径和这条路径抄两份，就是
 * 「同一条规则两份定义」，症状是同一个技能包拖进来成功、压成 zip 反而被整包拒掉。
 */
/** 单次拖入的文件数上限：技能是知识层，几十个文件已经离谱，防误拖整个下载目录。 */
const MAX_ENTRIES = 400

export type FolderIntake = { files: Record<string, string>; skipped: string[] }

export async function collectFolderFiles(root: DirEntryLike, budget = { remaining: MAX_ENTRIES }): Promise<FolderIntake> {
  const { files: accepted, skipped } = await collectDropFolder(root, {
    budget,
    take(entry, path, depth) {
      if (entry.name.startsWith('.') || entry.name === '__MACOSX') return 'ignore'
      if (entry.isDirectory) return depth >= MAX_DEPTH ? 'ignore' : 'read'
      return isImportableTextPath(path) ? 'read' : 'skip'
    },
  })
  const files: Record<string, string> = {}
  for (const { file, relativePath } of accepted) {
    try {
      files[relativePath] = await file.text()
    } catch {
      skipped.push(relativePath)
    }
  }
  return { files, skipped }
}

/** 文件夹 → 导入载荷。目录名建议同 md 路径：frontmatter name > 文件夹名。 */
export async function packageFromFolder(root: DirEntryLike, budget?: DropEntryBudget): Promise<SkillImportParse> {
  let folder: FolderIntake
  try {
    folder = await collectFolderFiles(root, budget)
  } catch (error) {
    if (error instanceof DropScanLimitError) return { ok: false, reason: 'tooBig' }
    throw error
  }
  const { files, skipped } = folder
  if (!Object.keys(files).length && !skipped.length) return { ok: false, reason: 'empty' }
  const body = files['SKILL.md']
  if (!body?.trim()) return { ok: false, reason: 'noSkillMd' }
  return { ok: true, payload: { dirName: readFrontmatterName(body) || root.name, files }, skipped }
}

/**
 * 松手那一刻的收件：把 DataTransfer 里的每一项归一成一次导入尝试。
 *
 * 一次拖多个是允许的（群里常常一口气发三个技能包），每一项各自成败、各自给回执——
 * 一个坏包不该把另外两个好包一起否掉。
 */
export async function parseSkillDrop(dataTransfer: DataTransfer): Promise<SkillImportParse[]> {
  if (dropItemCount(dataTransfer) > MAX_ENTRIES) return [{ ok: false, reason: 'tooBig' }]
  const { folders, files: plainFiles, skipped } = await takeDropItems(dataTransfer)
  // 顶层技能目录只占入口名额。普通文件、读取失败项和所有目录的子项共用一次拖入的额度。
  const budget = { remaining: MAX_ENTRIES - plainFiles.length - skipped.length }
  const results: SkillImportParse[] = []
  for (const folder of folders) {
    const result = await packageFromFolder(folder, budget)
    // 总量超限不能导入半批。单个目录结构有问题则仅该包失败。
    if (budget.remaining < 0) return [result]
    results.push(result)
  }
  for (const file of plainFiles) results.push(await parseSkillImportFile(file))
  return results
}
