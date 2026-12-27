import type { SkillListItemDto } from '../../api/skillApi'
import { getCreationAiMode, modeAllowsWriteTools } from '../creationAiModes'
import type { RewriteSkillRef } from './rewriteSession'
import { modelText } from '../../ai/systemPrompt/modelText'

/**
 * 「怎么改」的模型面文字：常用改法的一句话要求、写作 Skill 怎么挂、整条提示词怎么拼。
 * （界面上的字在 i18n；这里是给模型看的，不随界面语言变。）
 */
export const REWRITE_PRESET_INSTRUCTIONS = {
  rewrite: '换一种写法重新表达，保持原意、信息和篇幅大致不变。',
  shorter: '缩短：删去冗余和重复，保留关键信息与原意。',
  longer: '扩写：补充细节与画面感，保持原有的语气和视角。',
} as const

export const REWRITE_TONE_INSTRUCTIONS = {
  formal: '把语气改得更正式、更书面。',
  casual: '把语气改得更口语、更自然。',
  restrained: '把语气改得更克制、更冷静，少用形容词。',
  warm: '把语气改得更温暖、更有感情。',
} as const

export const REWRITE_TRANSLATE_INSTRUCTIONS = {
  en: '翻译成英文。',
  zh: '翻译成中文。',
  ja: '翻译成日文。',
} as const

/** 改写发出去的那一份请求；先问约多少的也用它，问的和发的不会是两份。 */
export const rewriteTaskRequest = (prompt: string, brain: { vendor: string; modelKey: string }) =>
  ({ kind: 'prompt_refine' as const, prompt, extras: { modelKey: brain.modelKey } })

const BOM = String.fromCharCode(0xfeff)

/** 去掉 SKILL.md 开头的 frontmatter，只留方法正文。 */
export function skillBodyText(raw: string): string {
  const text = raw.startsWith(BOM) ? raw.slice(1) : raw
  const match = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.exec(text)
  return (match ? text.slice(match[0].length) : text).trim()
}

/** 选区会被结果直接替换。内置技能必须明确声明可就地替换；老用户自建未声明该字段时保持既有行为（显式 false 则退出）。 */
export function isWritingSkill(skill: SkillListItemDto): boolean {
  const optedIn = skill.rewriteInPlace === true || (skill.origin === 'user' && skill.rewriteInPlace === undefined)
  if (!optedIn || skill.isPlaybook || skill.manifestError) return false
  if (skill.neededProviders.some((kind) => kind !== 'text')) return false
  const applies = skill.curation?.appliesTo
  return !applies || applies.includes('text')
}

export function toRewriteSkillRef(skill: SkillListItemDto, title: string): RewriteSkillRef {
  return { key: skill.name, title, body: skillBodyText(skill.body ?? '') }
}

const MAX_SKILL_BODY = 6000

export function buildRewritePrompt(input: {
  original: string
  instruction: string
  skill: RewriteSkillRef | null
  /** 当前选用的「提示词模式」（故事 / 剧本……）。只有自由写作的模式才带进来当文体约定。 */
  modeId?: string
}): string {
  const mode = input.modeId ? getCreationAiMode(input.modeId) : null
  // 纯问答（「不要主动改写文稿」）和专职模式（素材 / 分镜 / 提示词 / 审校，各有各的产出格式）都不是「改这几句话」的文体约定。
  const modeConvention = mode && modeAllowsWriteTools(mode) && !mode.dedicatedJob ? mode.prompt : ''
  return [
    '你是写作编辑。只改写下面「原文」这一段，不要动它之外的任何内容。',
    modeConvention ? modelText`当前文稿的写作约定（只作文体与格式参考，本次任务以「要求」为准）：\n${modeConvention}` : '',
    input.skill?.body ? modelText`只借用下面的写作方法改写原文。分析和自检留在内部，不要输出评语、评分、追问或表格。\n"""\n${input.skill.body.slice(0, MAX_SKILL_BODY)}\n"""` : '',
    modelText`要求：${input.instruction.trim() || REWRITE_PRESET_INSTRUCTIONS.rewrite}`,
    modelText`原文：\n"""\n${input.original}\n"""`,
    '只输出改写后的这一段文字本身：不要解释、不要加引号或标题；保持原文的语言（要求是翻译时除外）和原有的格式记号（如行首的「△ 」）；原文有几个段落，就还输出几个段落。',
  ].filter(Boolean).join('\n\n')
}

/** 模型常见的「多余包装」：代码围栏、整段被引号包住。 */
export function cleanRewriteOutput(raw: string, original: string): string {
  let text = (raw.startsWith(BOM) ? raw.slice(1) : raw).trim()
  const fenced = /^```[a-zA-Z]*\r?\n([\s\S]*?)\r?\n```$/.exec(text)
  if (fenced) text = fenced[1]!.trim()
  const pairs: Array<[string, string]> = [['“', '”'], ['"', '"'], ['「', '」']]
  for (const [open, close] of pairs) {
    if (text.length > 1 && text.startsWith(open) && text.endsWith(close) && !(original.startsWith(open) && original.endsWith(close))) {
      text = text.slice(open.length, text.length - close.length).trim()
      break
    }
  }
  return text
}
