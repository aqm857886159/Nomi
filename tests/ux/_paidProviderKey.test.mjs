// 测试拿真供应商密钥的唯一入口：只有被点头花钱的那一场才给，其余一律空串（免费路径结构上拿不到）。
import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

import { paidProviderKey, paidProviderKeyHint, paidSpendOpenedBy } from './_paidProviderKey.mjs'
import { WALK_SKIPPED_EXIT_CODE } from './_walkSkipCode.mjs'

// 假值：测试只验「给不给」，不碰任何真密钥。
const shell = { FAKE_VENDOR_API_KEY: '  fake-vendor-key-123  ' }

describe('paidProviderKey', () => {
  it('找参考没有可用钥匙时报告没跑，不把拒绝当通过', () => {
    const run = spawnSync(process.execPath, ['tests/ux/find-reference.paid.mjs'], {
      encoding: 'utf8',
      env: { CI: 'true', NOMI_PAID_REHEARSAL: 'no-key' },
    })
    expect(run.stderr).toContain('TIKHUB_API_KEY')
    expect(run.status).toBe(WALK_SKIPPED_EXIT_CODE)
  })

  it('shell 里带着密钥但没点头花钱：给空串（什么都不做就会漏出去的那种情形）', () => {
    expect(paidProviderKey('FAKE_VENDOR_API_KEY', shell)).toBe('')
    expect(paidProviderKey('FAKE_VENDOR_API_KEY', { ...shell, NOMI_SPEND_OK: '0' })).toBe('')
  })

  it('点头花钱（NOMI_SPEND_OK=1、非 CI、非演练）：给 trim 后的值；没设这个变量仍是空串', () => {
    const opened = { ...shell, NOMI_SPEND_OK: '1' }
    expect(paidProviderKey('FAKE_VENDOR_API_KEY', opened)).toBe('fake-vendor-key-123')
    expect(paidProviderKey('OTHER_API_KEY', opened)).toBe('')
  })

  it('CI 里、或开着演练开关：即使有 NOMI_SPEND_OK=1 也不给（演练永远不碰真密钥）', () => {
    expect(paidProviderKey('FAKE_VENDOR_API_KEY', { ...shell, NOMI_SPEND_OK: '1', CI: 'true' })).toBe('')
    expect(paidProviderKey('FAKE_VENDOR_API_KEY', { ...shell, NOMI_SPEND_OK: '1', NOMI_PAID_REHEARSAL: 'no-key' })).toBe('')
    expect(paidSpendOpenedBy({ NOMI_SPEND_OK: '1' })).toBe(true)
  })

  it('提示语说清是没点头还是没设，且不回显密钥值', () => {
    expect(paidProviderKeyHint('FAKE_VENDOR_API_KEY', shell)).toContain('NOMI_SPEND_OK=1')
    expect(paidProviderKeyHint('FAKE_VENDOR_API_KEY', { ...shell, NOMI_SPEND_OK: '1' })).toBe('没有设 FAKE_VENDOR_API_KEY')
    expect(paidProviderKeyHint('FAKE_VENDOR_API_KEY', shell)).not.toContain('fake-vendor-key-123')
  })
})
