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

/**
 * 名字拆成「家族名 + 其余」（DeepSeek | V4.1 Flash）。挤的时候家族名先让，版本和型号最后让：
 * 同一家族里分彼此的是后面那截——12-05 真组件量过，按末尾一个词拆时 300 宽下「DeepSeek V4.1 Flash」和
 * 「DeepSeek V4 Flash」都成了「DeepSee… Flash」。后半截带着前导空格；家族名可能整段不画（showModelFamily），
 * 所以读屏靠钮上的 aria-label 读完整名字，不靠钮里露出的字。
 */
export function splitModelName(name: string): readonly [family: string, rest: string] {
  const at = name.indexOf(' ')
  return at > 0 ? [name.slice(0, at), name.slice(at)] : [name, '']
}

/** 钮上要不要带档位：模型真有档可选，且此刻不是「关」。 */
export function visibleThinkingLevel(thinking: LaneThinking | undefined): Exclude<LaneThinking['level'], 'off'> | undefined {
  if (!thinking || thinking.supportedLevels.length < 2 || thinking.level === 'off') return undefined
  return thinking.level
}

/**
 * 家族名在这一排能分到多宽：它自己此刻的宽 + 右边推开的空档（flex-1 spacer）里还能让给钮的那部分（钮不过上限）。
 * 家族名一藏，钮缩窄多少、空档就多出多少，所以藏前藏后算出同一个数——判定不会自己来回翻，面板拉宽也会把它叫回来。
 * 前提（AgentPanelV4Composer 单行底排）：这一排除了模型钮和那个空档，别的控件都 shrink-0；钮里只有家族名会缩。
 */
export function familyRoom(widths: Readonly<{ family: number; spare: number; button: number }>, maxButton: number): number {
  return widths.family + Math.max(0, Math.min(widths.spare, maxButton - widths.button))
}

/** 画布量字和排版差零点几像素；往「藏」那边让半像素——宁可不写家族名，也不留一个字母加省略号。 */
const FAMILY_SUBPIXEL_SLACK = 0.5

/**
 * 家族名画不画（协调 12-05：钮上读成「C Sonnet 5.5 · XHigh」——家族名被切成一个光秃秃的 C，像另一个模型）。
 * 放得下整段，或放得下「两个字 + …」才画；都放不下就整段不画，只留后半截「Sonnet 5.5 · XHigh」，绝不留残字。
 * 名字只有一个词（没有后半截）时永远画——藏了钮上就没字了；还没量到宽度（首帧、服务端渲染）时也画。
 */
export function showModelFamily(
  family: string,
  rest: string,
  room: number | undefined,
  measure: (text: string) => number,
): boolean {
  if (!rest || room === undefined) return true
  const twoAndEllipsis = `${Array.from(family).slice(0, 2).join('')}…`
  return room >= Math.min(measure(family), measure(twoAndEllipsis)) + FAMILY_SUBPIXEL_SLACK
}
