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
 * 「DeepSeek V4 Flash」都成了「DeepSee… Flash」。后半截带着前导空格，读屏和文字内容仍是完整的名字。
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
