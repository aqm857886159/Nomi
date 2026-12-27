import type { LaneViewModelLabels } from '../../src/workbench/ai/lane/laneViewModel'

export const laneViewTestLabels: LaneViewModelLabels = {
  toolLabel: (name) => `[${name}]`,
  toolSummary: () => undefined,
  toolFailure: () => undefined,
  toolFailureDetail: (failure) => failure.code,
  assistantFailure: (text) => text,
  assistantRecovered: '[已自动重试]',
  thinkingLabel: '[thinking]',
  formatTokens: (value) => `${value}t`,
  formatCost: (usd) => `$${usd.toFixed(4)}`,
  retryLabel: (attempt, maxAttempts) => `[retry ${attempt}/${maxAttempts}]`,
  attachmentUnavailable: '[attachment-unavailable]',
  answered: '[answered]',
  rereadAfterHandEdit: '[reread-after-hand-edit]',
  skillLabel: (key) => `[skill:${key}]`,
}
