import { describe, expect, it } from 'vitest'
import { NOMI_ERROR_ONLY_BEFORE_SUBMIT, tagNomiError, type NomiErrorCode } from '../../../electron/shared/nomiErrorCodes'
import { encodeStructuredErrorMessage } from '../../../electron/shared/vendorFailure'
import { classifyGenerationError } from './classifyError'

/** 生产上「没发出去」过 IPC 的那条消息：结构化字段不变，原因另走。 */
function notSent(message: string, params?: Record<string, string>): string {
  return encodeStructuredErrorMessage({ code: 'submission_not_sent', reason: 'never_reached_network', ...(params ? { params } : {}) }, message)
}

describe('先锁现状：没带原因码的记录照旧说「没发出去」', () => {
  it.each([
    ['老记录（只有 code/reason）', 'socket hang up'],
    ['没填密钥（裸消息）', 'API key missing: apimart'],
    ['模型没发布（裸消息）', 'Model is not configured: relay-x (not published: no executable request format)'],
  ])('%s', (_name, message) => {
    expect(classifyGenerationError(notSent(message)).kind).toBe('submission-not-sent')
  })
})

describe('带了原因码：说原因，配一个真能解决它的动作', () => {
  const cases: Array<[NomiErrorCode, Record<string, string>, string, string | null]> = [
    ['api-key-missing', { subject: 'APIMart' }, 'open-model-access', null],
    ['model-not-published', { subject: 'Relay X' }, 'open-model-access', null],
    ['reference-limit-exceeded', { max: '3', count: '5', context: 'image' }, 'edit-references', null],
    ['reference-unsendable', { subject: '尾帧' }, 'switch-model', 'edit-references'],
    ['custom-script-failed', { subject: 'TypeError: x is undefined' }, 'open-script', null],
  ]
  it.each(cases)('%s', (code, params, primary, secondary) => {
    const report = classifyGenerationError(notSent(tagNomiError(code, 'original'), params))
    expect({ kind: report.kind, primary: report.primary, secondary: report.secondary }).toEqual({ kind: code, primary, secondary })
    // 这几个码只在发出之前抛，表里必须登记成 true（取回阶段改码靠它）。
    expect(NOMI_ERROR_ONLY_BEFORE_SUBMIT[code]).toBe(true)
  })

  it('超上限那句写得出两个数', () => {
    const report = classifyGenerationError(notSent(tagNomiError('reference-limit-exceeded', 'x'), { max: '3', count: '5', context: 'image' }))
    expect(report.hint).toContain('3')
    expect(report.hint).toContain('5')
  })
})
