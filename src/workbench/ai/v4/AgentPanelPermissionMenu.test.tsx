// @vitest-environment jsdom
import React from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import type { VendorPricePreview } from '../../../../electron/shared/contracts/vendorPricePreview'
import i18n from '../../../i18n'
import { resetGenerationModelDefaultsForTest } from '../../generationCanvas/model/generationModelDefaults'
import { useStarterClipPrice } from '../../generationCanvas/spend/useStarterClipPrice'
import { AgentPanelPermissionMenu } from './AgentPanelPermissionMenu'
import type { PermissionTier } from './agentPanelV4Types'

vi.mock(import('../../generationCanvas/spend/useStarterClipPrice'), async original => ({
  ...await original(),
  useStarterClipPrice: vi.fn(),
}))

const rough: VendorPricePreview = {
  kind: 'rough', basis: 'official-tier', sourceReason: 'tiered', mediaKind: 'video',
  origin: 'snapshot', source: 'snapshot', asOf: '2026-12-27', unit: 'credits', credits: 2.5,
}

afterEach(async () => {
  resetGenerationModelDefaultsForTest()
  await i18n.changeLanguage('zh-CN')
})

it.each(['zh-CN', 'en'])('直接生成按卡上或已记住的档位显示粗估，等待、免费与未知分开说 (%s)', async locale => {
  await i18n.changeLanguage(locale)
  resetGenerationModelDefaultsForTest({ loaded: true, starter: '480p' })
  const host = document.createElement('div')
  const root = createRoot(host)
  const clip = vi.mocked(useStarterClipPrice)
  const say = (quote: VendorPricePreview | null, pending = false, permission: PermissionTier = 'request') => {
    clip.mockReturnValue({ vendorKey: 'vendor', quote, pending })
    flushSync(() => root.render(<AgentPanelPermissionMenu permission={permission} onCard="720p" onSelect={vi.fn()} />))
    return host.querySelector('[data-v4-permission-why="direct"]')!.textContent
  }
  const zh = locale === 'zh-CN'
  const tier = zh ? '不再问，视频按 720p' : "Won't ask. 720p video"
  const credits = i18n.t('generationCommon.composer.sendCost.amount.credits', { value: '2.5' })
  try {
    expect(say(null, true)).toBe(tier)
    expect(say(rough, true)).toBe(tier)
    expect(say({ kind: 'local', origin: 'local', unit: 'usd', usd: 0, source: 'local' })).toBe(tier)
    expect(say({ kind: 'unknown', reason: 'tiered', asOf: rough.asOf })).toBe(tier + (zh ? '，价未知' : ', No estimate'))
    expect(say(rough)).toBe(tier + (zh ? `，5 秒约 ${credits}` : `, 5 s about ${credits}`))
    expect(clip).toHaveBeenLastCalledWith('720p')
    expect(say(rough, false, 'direct')).toBe(zh ? `不再问，视频按 480p，5 秒约 ${credits}` : `Won't ask. 480p video, 5 s about ${credits}`)
    expect(clip).toHaveBeenLastCalledWith('480p')
  } finally {
    root.unmount()
  }
})
