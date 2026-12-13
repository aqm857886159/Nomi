import { afterEach, expect, it, vi } from 'vitest'
import { canvasEditConfirmElicit, delegatedLocalApproval, planConfirmElicit, storyboardConfirmElicit } from './mcpPlanTrust'
import { CODEX_WRITES_PROOF_ENV } from './security'

afterEach(() => vi.unstubAllEnvs())

it.each(['claude', 'cursor', 'trae'])('isolates %s delegation from Codex proof state', client => {
  vi.stubEnv(CODEX_WRITES_PROOF_ENV, '')
  expect(delegatedLocalApproval(client, 'document.write', 'append')).toEqual({ documentConfirmed: true })
  expect(delegatedLocalApproval(client, 'timeline.write', 'apply')).toEqual({ planConfirmed: true })
  expect(delegatedLocalApproval(client, 'canvas.write', 'patch_shots')).toEqual({ planConfirmed: true })
  expect(delegatedLocalApproval(client, 'canvas.delete', 'delete_canvas_nodes')).toEqual({ confirmation: true })
  expect(delegatedLocalApproval(client, 'canvas.delete', 'undo_canvas_delete')).toEqual({ confirmation: true })
  expect(delegatedLocalApproval(client, 'canvas.write', 'delete_canvas_nodes')).toBeUndefined()
  for (const method of ['canvas.delete', 'nomi_start_generation', 'production.control', 'model.onboarding.remove']) {
    expect(delegatedLocalApproval(client, method, 'apply')).toBeUndefined()
  }
  for (const untrusted of ['codex', 'external', null]) {
    expect(delegatedLocalApproval(untrusted, 'document.write', 'append')).toBeUndefined()
    expect(delegatedLocalApproval(untrusted, 'canvas.delete', 'delete_canvas_nodes')).toBeUndefined()
    expect(delegatedLocalApproval(untrusted, 'canvas.delete', 'undo_canvas_delete')).toBeUndefined()
  }
})

it('keeps every field of plan and storyboard confirmations in the client locale', () => {
  for (const locale of ['en', 'zh-CN'] as const) {
    const prompts = [planConfirmElicit(3, locale), canvasEditConfirmElicit('set_node_prompt', locale), ...['patch_shots', 'propose_storyboard_plan', 'arrange_storyboard_to_timeline']
      .map(operation => storyboardConfirmElicit(operation, locale))]
    expect(prompts[0].message).toContain('3')
    for (const prompt of prompts) for (const field of Object.values(prompt)) {
      expect(/\p{Script=Han}/u.test(field)).toBe(locale === 'zh-CN')
    }
  }
})
