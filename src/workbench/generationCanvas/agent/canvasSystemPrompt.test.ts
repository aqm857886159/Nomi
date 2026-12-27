import { describe, expect, it } from 'vitest'
import { buildGenerationPromptLanguageRule } from '../../../../electron/shared/agentCapabilities/promptLanguageRule'
import i18n from '../../../i18n/index'
import { buildStaticAgentSystemPrompt } from './canvasSystemPrompt'

describe('buildStaticAgentSystemPrompt', () => {
  it('leaves the prompt language, undo and confirmation rules to the shared identity', () => {
    for (const surface of ['generation', 'timeline'] as const) {
      const prompt = buildStaticAgentSystemPrompt('agent', surface)
      expect(prompt).toContain(surface === 'timeline' ? '预览·时间线' : '「生成画布」')
      for (const locale of ['en', 'zh-CN'] as const) expect(prompt).not.toContain(buildGenerationPromptLanguageRule(locale))
      expect(prompt).not.toMatch(/简体|Simplified\s+Chinese|征得同意|用户确认|审批/i)
    }
  })
})
