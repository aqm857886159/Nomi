import { expect, it } from 'vitest'
import { planConfirmElicit, storyboardConfirmElicit } from './mcpPlanTrust'

it('keeps every field of plan and storyboard confirmations in the client locale', () => {
  for (const locale of ['en', 'zh-CN'] as const) {
    const prompts = [planConfirmElicit(3, locale), ...['patch_shots', 'propose_storyboard_plan', 'arrange_storyboard_to_timeline']
      .map(operation => storyboardConfirmElicit(operation, locale))]
    expect(prompts[0].message).toContain('3')
    for (const prompt of prompts) for (const field of Object.values(prompt)) {
      expect(/\p{Script=Han}/u.test(field)).toBe(locale === 'zh-CN')
    }
  }
})
