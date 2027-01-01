// 技能格式门岗的判据本体（R17：判据住在 lib 里，才喂得进假仓库验「它会不会红」）。
//
// 守的不变量：**一个技能包只有一份清单，就是 SKILL.md 的 YAML frontmatter，而且它得是别人
// 也能读的那一份。** 2026-09-07 之前 Nomi 多一份 `skill.json`，两份还会漂（同一个技能的
// description 在两处不一样，模型在 Nomi 里和在 pi 里听到的自我介绍不同）。
//
// 判据分两类，刻意分开：
//   · F1–F4 是**我们自己能判的**：没有 skill.json、frontmatter 是合法 YAML、必填字段合规、
//     顶层键在规范闭集内。
//   · F6 是**让别人判**：直接调 pi 自带的加载器扫一遍 skills/，要求「一个不少、零 diagnostics」。
//     这条才是真正防「我们的解析器比别人宽松，所以看不见问题」那一族——2026-09-07 实测
//     main 上是 32/33 + 31 条警告，其中一个技能因为 description 里有个未加引号的 `: `
//     在 pi / Claude Code / Codex 里**整包读不出来**，而我们自己的正则解析器毫无察觉。
//   （F5「metadata.nomi 通过 Nomi 的 zod schema」不在这里：它需要 TypeScript 侧的 schema，
//     住在 electron/skills/builtinSkills.test.ts，一个语义一个 owner。）
//
// 顶层键白名单 = Agent Skills 规范闭集 ∪ {disable-model-invocation}。规范的参考校验器
// （agentskills/skills-ref 的 validator.py:104-115）对顶层做闭集校验，多一个就是 error；
// 而 `disable-model-invocation` 虽然不在那个闭集里，pi（dist/core/skills.js:262）与 Claude Code
// 都原生支持它，挪走反而会让那两家读不到。这是一处有意偏离，理由写在这里而不是散在代码里。
import fs from 'node:fs'
import path from 'node:path'
import yaml from 'js-yaml'
import { marked } from 'marked'
import { toFileUrl } from './lib/repoPaths.mjs'

/** Agent Skills 规范的顶层字段闭集（https://agentskills.io/specification）。 */
export const SPEC_TOP_LEVEL_FIELDS = Object.freeze([
  'name',
  'description',
  'license',
  'compatibility',
  'metadata',
  'allowed-tools',
])
/** 有意偏离：规范闭集之外我们额外允许的顶层键（理由见文件头）。 */
export const NOMI_EXTRA_TOP_LEVEL_FIELDS = Object.freeze(['disable-model-invocation'])
export const ALLOWED_TOP_LEVEL_FIELDS = Object.freeze([
  ...SPEC_TOP_LEVEL_FIELDS,
  ...NOMI_EXTRA_TOP_LEVEL_FIELDS,
])

export const MAX_NAME_LENGTH = 64
export const MAX_DESCRIPTION_LENGTH = 1024
/** 规范：1-64 字符，仅小写 a-z / 0-9 / 连字符，不得首尾连字符，不得连续连字符。 */
export const NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** 切出 frontmatter 原文；没有 `---` 开头就返回 null（= 没有 frontmatter）。 */
export function extractFrontmatter(source) {
  return splitFrontmatter(source).raw
}

function splitFrontmatter(source) {
  const normalized = String(source).replace(/^﻿/, '').replace(/\r\n/g, '\n')
  const end = normalized.startsWith('---') ? normalized.indexOf('\n---', 3) : -1
  if (end === -1) return { raw: null, body: normalized }
  return { raw: normalized.slice(4, end), body: normalized.slice(end + 4) }
}

const EXPORT_CONST = /\bexport\s+const\b/

function hasSourceDeclaration(text) {
  if (!EXPORT_CONST.test(text)) return false
  let found = false
  marked.walkTokens(marked.lexer(text), (token) => {
    // 只查叶子，避免引用块、列表的原文把内部代码块带回来。残缺反引号可能把声明包进 codespan。
    if (token.type !== 'code' && !token.tokens && !token.items && EXPORT_CONST.test(token.raw)) found = true
  })
  return found
}

/**
 * 校验一个技能目录。`files` 是 `{ 相对路径: 内容 }`，由调用方从磁盘或假仓库喂进来
 * ——门岗自己的测试要能造出「恢复了 skill.json 的那个仓库」，不能只跑真目录。
 */
export function checkSkillDirectory(dirName, files) {
  const errors = []
  const fail = (rule, message) => errors.push({ rule, dirName, message })

  // F1：仓库里不许再有 skill.json。
  for (const name of Object.keys(files)) {
    if (name === 'skill.json' || name.endsWith('/skill.json')) {
      fail('F1', `还有 ${name}——技能清单的唯一 owner 是 SKILL.md 的 frontmatter`)
    }
  }

  // F7 查公开仓输出路径，F9 查混进技能正文的源码声明。
  for (const [name, text] of Object.entries(files)) {
    for (const error of checkRadarTextHasNoPublicOutput(`${dirName}/${name}`, text)) errors.push({ ...error, dirName })
    if (name.endsWith('.md') && hasSourceDeclaration(name === 'SKILL.md' ? splitFrontmatter(text).body : text)) {
      fail('F9', `${name} 正文里出现 export const，请移除源码声明，示例请放在代码块中`)
    }
  }

  const body = files['SKILL.md']
  if (typeof body !== 'string') {
    fail('F2', '缺少 SKILL.md')
    return errors
  }

  const raw = extractFrontmatter(body)
  if (raw === null) {
    fail('F2', 'SKILL.md 没有 YAML frontmatter（必须以 --- 开头、以 --- 闭合）')
    return errors
  }

  // F2：frontmatter 必须是合法 YAML。用真解析器，不用正则——正则的宽松正是问题本身。
  let front
  try {
    front = yaml.load(raw, { schema: yaml.JSON_SCHEMA })
  } catch (error) {
    fail('F2', `frontmatter 不是合法 YAML：${error.message.split('\n')[0]}（多半是没加引号的值里带了 ": "）`)
    return errors
  }
  if (!front || typeof front !== 'object' || Array.isArray(front)) {
    fail('F2', 'frontmatter 必须是一个映射')
    return errors
  }

  // F3：必填字段齐全且合规。
  const name = front.name
  if (typeof name !== 'string' || !name.trim()) {
    fail('F3', '缺少必填字段 name')
  } else {
    if (name.length > MAX_NAME_LENGTH) fail('F3', `name 超过 ${MAX_NAME_LENGTH} 字符：${name.length}`)
    if (!NAME_PATTERN.test(name)) {
      fail('F3', `name「${name}」不合规范：只允许小写 a-z / 0-9 / 连字符，且不得首尾或连续连字符`)
    }
    if (name !== dirName) fail('F3', `name「${name}」必须与目录名「${dirName}」一致（Agent Skills 规范硬要求）`)
  }
  const description = front.description
  if (typeof description !== 'string' || !description.trim()) {
    fail('F3', '缺少必填字段 description')
  } else if (description.length > MAX_DESCRIPTION_LENGTH) {
    fail('F3', `description 超过 ${MAX_DESCRIPTION_LENGTH} 字符：${description.length}`)
  }

  // F4：顶层键在白名单内。Nomi 独有的东西一律住 metadata.nomi.*。
  for (const key of Object.keys(front)) {
    if (!ALLOWED_TOP_LEVEL_FIELDS.includes(key)) {
      fail('F4', `顶层键「${key}」不在允许列表内（${ALLOWED_TOP_LEVEL_FIELDS.join(' / ')}）——Nomi 独有字段请放 metadata.nomi.*`)
    }
  }
  if (front.metadata !== undefined && (!front.metadata || typeof front.metadata !== 'object' || Array.isArray(front.metadata))) {
    fail('F4', 'metadata 必须是一个映射')
  }

  return errors
}

/** 参考资料可能分多级目录，扫描所有 Markdown 和旧清单，不跟随符号链接。 */
export function readSkillDirectory(absDir) {
  const files = {}
  for (const rel of listFilesRecursive(absDir)) {
    if (!rel.endsWith('.md') && path.basename(rel) !== 'skill.json') continue
    const file = path.join(absDir, rel)
    if (fs.lstatSync(file).isFile()) files[rel] = fs.readFileSync(file, 'utf8')
  }
  return files
}

/** 扫一个 skills 根，返回 `{ dirName, files }` 列表（只收含 SKILL.md 的目录，与加载器同规则）。 */
export function collectSkillDirectories(skillsRoot) {
  if (!fs.existsSync(skillsRoot)) return []
  return fs.readdirSync(skillsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .filter((dirName) => fs.existsSync(path.join(skillsRoot, dirName, 'SKILL.md')))
    .map((dirName) => ({ dirName, files: readSkillDirectory(path.join(skillsRoot, dirName)) }))
}

/**
 * F6：让 pi 自己的加载器判分。要求「目录里有几个 SKILL.md 就加载出几个，且零 diagnostics」。
 * 这条不是我们写的判据——它证明的是「别人能不能读我们的东西」，而 `check:framework-boundary`
 * 管的是反方向（pi 已有的能力不许再写一份）。
 * 加载器路径写死到 dist：包的 exports 没暴露这个子路径，而我们要的正是它内部那份判据。
 */
export async function checkPiLoader(skillsRoot, repoRoot) {
  const loaderPath = path.join(
    repoRoot,
    'node_modules/@earendil-works/pi-coding-agent/dist/core/skills.js',
  )
  if (!fs.existsSync(loaderPath)) {
    return { skipped: true, reason: `pi 加载器不在（${loaderPath}）——今天没查成，不当通过` }
  }
  const { loadSkillsFromDir } = await import(toFileUrl(loaderPath))
  const expected = collectSkillDirectories(skillsRoot).length
  const result = loadSkillsFromDir({ dir: skillsRoot, source: 'path' })
  const errors = []
  if (result.skills.length !== expected) {
    errors.push({
      rule: 'F6',
      dirName: '(pi loader)',
      message: `pi 只加载出 ${result.skills.length} 个技能，目录里有 ${expected} 个——有技能在别的宿主里是不存在的`,
    })
  }
  for (const diagnostic of result.diagnostics) {
    errors.push({
      rule: 'F6',
      dirName: path.basename(path.dirname(diagnostic.path ?? '')) || '(pi loader)',
      message: `pi 加载器有话说：${String(diagnostic.message).split('\n')[0]}`,
    })
  }
  return { skipped: false, errors, loaded: result.skills.length, expected }
}

// ── F7 / F8：竞品雷达的产出只落私有仓（用户 2026-10-15 拍板；#1169 把一份竞品报告提交进了公开主仓）──
// 删掉公开仓里的输出位置，比写规则文字强：技能与规程里不许再出现这两个路径（出现 = 有人要往公开仓写），
// 公开仓 docs/research/competitive/ 除指路 README 外不许有任何文件（出现 = 已经写进来了）。
// 判据在 lib 里，才喂得进假仓库验「它会不会红」。
export const PUBLIC_RADAR_OUTPUT_PATTERN = /docs\/research\/competitive|outputs\/competitive-radar/
export const PUBLIC_COMPETITIVE_DIR = 'docs/research/competitive'
export const PUBLIC_COMPETITIVE_ALLOWED = Object.freeze(['README.md'])

/** F7：一段文本（技能文件、规程、hook 脚本）里出现公开仓输出路径就红。 */
export function checkRadarTextHasNoPublicOutput(label, text) {
  if (!PUBLIC_RADAR_OUTPUT_PATTERN.test(String(text))) return []
  return [{ rule: 'F7', dirName: label, message: '出现了公开主仓的竞品雷达输出路径——产出只能落私有仓 Nomi-service 的 research/competitive/<日期>/' }]
}

/** F8：`relativePaths` 是公开仓 docs/research/competitive/ 下的全部文件（相对该目录），除 README.md 外出现任何一个就红。 */
export function checkPublicCompetitiveDir(relativePaths) {
  return relativePaths
    .filter((rel) => !PUBLIC_COMPETITIVE_ALLOWED.includes(rel))
    .map((rel) => ({ rule: 'F8', dirName: `${PUBLIC_COMPETITIVE_DIR}/${rel}`, message: '公开主仓不放竞品报告与资料——挪到私有仓 Nomi-service 的 research/competitive/' }))
}

/** 递归列出一个目录下的全部文件（相对路径，正斜杠）；目录不存在 = 空。 */
export function listFilesRecursive(absDir, prefix = '') {
  if (!fs.existsSync(absDir)) return []
  return fs.readdirSync(absDir, { withFileTypes: true }).flatMap((entry) => {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    return entry.isDirectory() ? listFilesRecursive(path.join(absDir, entry.name), rel) : [rel]
  })
}
