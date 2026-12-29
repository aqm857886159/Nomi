import { describe, expect, it } from 'vitest'
import { narrateGenerationError, narrateErrorActionLabel, narrateProgress, narrateTaskOutcome } from './narrate'
import i18n from '../../i18n'

describe('C1 honest narration boundary', () => {
  it('uses the approved phase wording and elapsed time from the first second', () => {
    expect(narrateProgress('queued')).toBe('排队中')
    expect(narrateProgress('generating', { elapsedMs: 1000 })).toBe('生成中 · 已等 1 秒')
    expect(narrateProgress('retrying', { elapsedMs: 18000 })).toContain('已等 18 秒')
    expect(narrateProgress('finalizing')).toBe('正在存到你电脑上')
  })
  it('omits unknown queue position and includes a real position', () => {
    expect(narrateProgress('comfyui-queued')).not.toMatch(/前面|%/)
    expect(narrateProgress('comfyui-queued', { queueAhead: 2 })).toBe('排队 · 前面 2 个')
  })
  it('keeps soft timeout in flight', () => {
    for (const phase of ['resolving', 'requesting', 'waiting'] as const) {
      expect(narrateProgress(phase, { elapsedMs: 42000 })).toBe('提交中 · 42 秒')
    }
    expect(narrateProgress('still-generating', { elapsedMs: 59999 })).toBe('比平时久 · 59 秒，还在跑')
    expect(narrateProgress('still-generating', { elapsedMs: 60000 })).toBe('比平时久 · 1 分钟，还在跑')
    expect(narrateTaskOutcome('cancelled')).toBe('已停下')
    expect(narrateTaskOutcome('running')).toBe('还在出')
  })
  it.each(['zh-CN', 'en'])('only unknown submissions mention a possible charge in %s', async locale => {
    await i18n.changeLanguage(locale)
    try {
      const unsent = narrateGenerationError('submission-not-sent')
      expect(unsent.reason + unsent.hint).not.toMatch(/扣费|charge/i)
      expect(narrateErrorActionLabel('retry', 'primary')).toBe(locale === 'en' ? 'Retry' : '重试')
      const unknown = narrateGenerationError('submission-unknown')
      expect(unknown.reason).toContain(locale === 'en' ? 'may have been charged' : '可能扣费')
      expect(unknown.hint).toBe('')
    } finally {
      await i18n.changeLanguage('zh-CN')
    }
  })
  it('provides English from the same owner', async () => {
    await i18n.changeLanguage('en')
    try {
      expect(narrateProgress('generating', { elapsedMs: 1000 })).toBe('Generating · 1s elapsed')
      expect(narrateProgress('waiting', { elapsedMs: 42000 })).toBe('Submitting · 42s')
      expect(narrateProgress('still-generating', { elapsedMs: 59000 })).toBe('Taking longer than usual · 59s, still running')
      expect(narrateProgress('still-generating', { elapsedMs: 120000 })).toBe('Taking longer than usual · 2 min, still running')
      expect(narrateTaskOutcome('cancelled')).toBe('Stopped')
    }
    finally { await i18n.changeLanguage('zh-CN') }
  })
})
