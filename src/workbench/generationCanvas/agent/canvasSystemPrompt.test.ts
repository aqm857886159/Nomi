import { describe, expect, it } from 'vitest'
import { buildGenerationPromptLanguageRule } from '../../../../electron/shared/agentCapabilities/promptLanguageRule'
import { setAppLocale } from '../../../i18n'
import { buildStaticAgentSystemPrompt } from './canvasSystemPrompt'

describe('buildStaticAgentSystemPrompt prompt language rule', () => {
  it('shares the single generation prompt language rule with buildLanguageRule across en and zh-CN', () => {
    try {
      setAppLocale('en')
      const enPrompt = buildStaticAgentSystemPrompt('agent', 'generation')
      expect(enPrompt).toContain(buildGenerationPromptLanguageRule('en'))
      expect(enPrompt).not.toContain('生成提示词一律用简体中文书写')
      expect(enPrompt).not.toMatch(/Simplified\s+Chinese/i)

      setAppLocale('zh-CN')
      const zhPrompt = buildStaticAgentSystemPrompt('agent', 'generation')
      expect(zhPrompt).toContain(buildGenerationPromptLanguageRule('zh-CN'))
      expect(zhPrompt).toContain('简体中文界面')
      expect(zhPrompt).not.toContain('生成提示词一律用简体中文书写')
    } finally {
      setAppLocale('zh-CN')
    }
  })
})
