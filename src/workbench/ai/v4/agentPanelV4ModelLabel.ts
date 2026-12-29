// 模型钮上那串字怎么来（AgentPanelV4ModelTrigger 用；模型菜单的下拉也用 compactModelLabel）。纯函数，可单测。
import type { LaneThinking, LaneThinkingLevel } from '../../../../electron/shared/agentLane/laneContracts'
import type { TranslationKey } from '../../../i18n/translationKey'

/** 菜单里的档名（全名）。存整键字面量：词条删了编译器和死键门岗当场看得见，不靠拼前缀。 */
export const THINKING_LEVEL_KEYS = {
  off: 'agentPanelV4.thinkingLevels.off',
  minimal: 'agentPanelV4.thinkingLevels.minimal',
  low: 'agentPanelV4.thinkingLevels.low',
  medium: 'agentPanelV4.thinkingLevels.medium',
  high: 'agentPanelV4.thinkingLevels.high',
  xhigh: 'agentPanelV4.thinkingLevels.xhigh',
  max: 'agentPanelV4.thinkingLevels.max',
} as const satisfies Record<LaneThinkingLevel, TranslationKey>

/** 钮上的短档名。没有「关」：档为关时钮上不带档（visibleThinkingLevel）。 */
export const THINKING_SHORT_KEYS = {
  minimal: 'agentPanelV4.thinkingShort.minimal',
  low: 'agentPanelV4.thinkingShort.low',
  medium: 'agentPanelV4.thinkingShort.medium',
  high: 'agentPanelV4.thinkingShort.high',
  xhigh: 'agentPanelV4.thinkingShort.xhigh',
  max: 'agentPanelV4.thinkingShort.max',
} as const satisfies Record<Exclude<LaneThinkingLevel, 'off'>, TranslationKey>

/** 目录标签末尾的「 · 供应商」只在菜单里有用；钮上和下拉里只认模型本身。 */
export function compactModelLabel(label: string): string {
  return label.replace(/\s+[·|]\s+[^·|]+$/, '')
}

/** 钮上要不要带档位：模型真有档可选，且此刻不是「关」。 */
export function visibleThinkingLevel(thinking: LaneThinking | undefined): Exclude<LaneThinking['level'], 'off'> | undefined {
  if (!thinking || thinking.supportedLevels.length < 2 || thinking.level === 'off') return undefined
  return thinking.level
}

/**
 * 名字在这一排能分到多宽：它自己此刻的宽 + 右边推开的空档（flex-1 spacer）里还能让给钮的那部分（钮不过上限）。
 * 名字换成短的，钮缩窄多少、空档就多出多少，所以换前换后算出同一个数——判定不会自己来回翻，面板拉宽也会把它叫回来。
 * 前提（AgentPanelV4Composer 单行底排）：这一排除了模型钮和那个空档，别的控件都 shrink-0；钮里只有名字会缩。
 */
export function nameRoom(widths: Readonly<{ name: number; spare: number; button: number }>, maxButton: number): number {
  return widths.name + Math.max(0, Math.min(widths.spare, maxButton - widths.button))
}

/** 放不下全名时写的那一段：整个去掉家族名（Gemini 4 Neon → 4 Neon，GPT-6.1 Sol → 6.1 Sol）。拆不出家族名的原样。 */
export function modelWithoutFamily(name: string): string {
  return name.replace(/^\p{L}+[\s-]+(?=\S)/u, '')
}

/** 画布量字和排版差零点几像素；往「不写」那边让半像素——家族名断在中间没人认得。 */
const SUBPIXEL_SLACK = 0.5

/** 全名放得下才写全名。还没量到宽度（首帧、服务端渲染）时照写。 */
export function fullNameFits(name: string, room: number | undefined, measure: (text: string) => number): boolean {
  return room === undefined || room >= measure(name) + SUBPIXEL_SLACK
}
