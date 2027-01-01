import { describe, expect, it, vi } from 'vitest'
import type { ChipModel } from './ModelChipGroups'
import type { OnboardingVendorMeta } from './useOnboardingDrawerCatalog'
import { classifyConnection, projectOnboardingConnections } from './onboardingDrawerConnections'
import { connectionHomeStatus } from './modelSettingsHomeState'

function project(enabled: boolean, ids = ['auto']) {
  const vendorMeta = new Map<string, OnboardingVendorMeta>([['antigravity-cli', {
    name: 'Antigravity CLI', hasApiKey: false, baseUrl: '', enabled, authType: 'none', customCallOnly: false,
  }]])
  const model: ChipModel = { vendorKey: 'antigravity-cli', modelKey: 'auto', labelZh: 'Auto', kind: 'text', enabled: true, availability: { usable: true } }
  const openPage = vi.fn()
  return { openPage, ...projectOnboardingConnections({
    models: ids.map((modelKey) => ({ ...model, modelKey })), vendorMeta, dreaminaStatus: null, openPage,
    localNames: { dreamina: 'Dreamina', codex: 'Codex', antigravity: 'Antigravity CLI' },
  }) }
}

describe('model settings connection projection', () => {
  it('已登录但没有所需会员权限时，接入入口保留，首页不能显示已连接', () => {
    const result = projectOnboardingConnections({
      models: [], vendorMeta: new Map(), openPage: vi.fn(),
      dreaminaStatus: { installed: true, loggedIn: true, totalCredit: null, vipLevel: '', notMaestroVip: true },
      localNames: { dreamina: 'Dreamina', codex: 'Codex', antigravity: 'Antigravity' },
    })
    const key = 'dreamina-member'
    expect(result.homeConnections.map(item => item.vendorKey)).not.toContain(key)
    expect(result.availableHomeConnections.map(item => item.vendorKey)).toContain(key)
    expect(result.moreBuiltinPlatforms.find(item => item.vendorKey === key)?.connected).toBe(false)
  })

  it('uses catalog availability for local connections, each ComfyUI instance, Dreamina, and saved TTS credentials', () => {
    const local = ['comfyui-local', 'comfyui-local-2', 'codex-local', 'local-text', 'antigravity-cli', 'dreamina', 'local-speech']
    const vendorMeta = new Map<string, OnboardingVendorMeta>([...local, 'volcengine-speech'].map(key => [
      key, {
        name: key, enabled: true, baseUrl: 'http://127.0.0.1:1', customCallOnly: false, builtinPreset: true, hasApiKey: key === 'volcengine-speech',
        authType: local.includes(key) ? 'none' : 'bearer',
      },
    ]))
    const models: ChipModel[] = [...vendorMeta.keys()].map(vendorKey => ({
      vendorKey, modelKey: 'ordinary-model', labelZh: 'Sample', kind: 'text', enabled: true,
      availability: vendorKey === 'local-speech' || vendorKey === 'comfyui-local-2'
        ? { usable: true }
        : { usable: false, reason: vendorKey === 'volcengine-speech' ? 'credential_missing' : 'connection_required' },
    }))
    const result = projectOnboardingConnections({
      models, vendorMeta, openPage: vi.fn(),
      dreaminaStatus: { installed: true, loggedIn: true, totalCredit: null, vipLevel: '', notMaestroVip: false },
      localNames: { dreamina: 'Dreamina', codex: 'Codex', antigravity: 'Antigravity' },
    })
    expect(result.homeConnections.map(row => row.vendorKey)).toEqual(['local-speech', 'comfyui-local-2'])
    for (const key of ['comfyui-local', 'codex-local', 'local-text', 'antigravity-cli', 'dreamina-member']) {
      const row = result.groups.local.find(item => item.vendorKey === key)!
      expect(row).toBeDefined()
      expect(connectionHomeStatus(row).state, key).toBe('notConnected')
    }
    expect(result.localOptions.map(row => row.vendorKey)).toContain('local-speech')
    expect(result.moreBuiltinPlatforms.find(row => row.vendorKey === 'dreamina-member')?.connected).toBe(false)
    expect(result.moreBuiltinPlatforms.find(row => row.vendorKey === 'volcengine-speech')?.connected).toBe(false)
  })

  it.each([
    ['ready', 'empty'],
    ['checking', 'checking'],
    ['unreachable', 'notConnected'],
    ['unknown', 'unconfirmed'],
  ] as const)('keeps a configured local connection without models visible when its evidence is %s', (connectionStatus, display) => {
    const result = projectOnboardingConnections({
      models: [], dreaminaStatus: null, openPage: vi.fn(),
      localNames: { dreamina: 'Dreamina', codex: 'Codex', antigravity: 'Antigravity' },
      vendorMeta: new Map([['local-text', {
        enabled: true, hasApiKey: false, authType: 'none', baseUrl: 'http://127.0.0.1:1',
        name: 'Local', customCallOnly: false, connectionStatus,
      }]]),
    })
    expect(result.groups.local).toHaveLength(1)
    expect(connectionHomeStatus(result.groups.local[0]).state).toBe(display)
  })

  it('classifies local kinds before preset metadata and keeps AI candidates separate from their roots', () => {
    const vendorMeta = new Map<string, OnboardingVendorMeta>()
    for (const key of ['apimart', 'apimart--mini', 'comfyui-local', 'comfyui-local-2', 'local-text', 'local-speech',
      'codex-local', 'antigravity-cli', 'kie', 'fal', 'custom', 'apimart--candidate-1234']) {
      const local = ['comfyui-local', 'comfyui-local-2', 'local-text', 'local-speech', 'codex-local', 'antigravity-cli'].includes(key)
      vendorMeta.set(key, {
        name: key, enabled: true, baseUrl: '', authType: local ? 'none' : 'bearer', customCallOnly: false,
        builtinPreset: !key.includes('--') && key !== 'custom' && key !== 'comfyui-local-2',
        hasApiKey: !local && key !== 'fal',
        raw: key === 'apimart--candidate-1234' ? { adapterCandidateSourceVendorKey: 'apimart' } : undefined,
      })
    }
    const { groups, moreBuiltinPlatforms, localOptions } = projectOnboardingConnections({
      vendorMeta, openPage: vi.fn(),
      models: [{ vendorKey: 'local-text', modelKey: 'ollama-qwen', kind: 'text', labelZh: 'Qwen', enabled: true }],
      dreaminaStatus: { installed: true, loggedIn: true, totalCredit: null, vipLevel: '', notMaestroVip: false },
      localNames: { dreamina: 'Dreamina', codex: 'Codex', antigravity: 'Antigravity' },
    })
    expect(groups.featured.map(c => c.vendorKey)).toEqual(['apimart', 'apimart--mini'])
    expect(groups.local.map(c => [c.vendorKey, c.kind])).toEqual([
      ['comfyui-local', 'local'], ['comfyui-local-2', 'local'], ['dreamina-member', 'account'],
      ['codex-local', 'local'], ['local-text', 'local'], ['antigravity-cli', 'local'],
    ])
    expect(localOptions.map(c => c.vendorKey)).toContain('local-speech')
    expect(groups.custom.map(c => c.vendorKey)).toEqual(['custom', 'apimart--candidate-1234'])
    expect(groups.legacyBuiltin.map(c => c.vendorKey)).toEqual(['kie'])
    for (const row of [...groups.local, ...groups.custom, ...groups.featured]) expect(row.maintenance).toBeUndefined()
    const platform = (key: string) => moreBuiltinPlatforms.find(item => item.vendorKey === key)!
    expect(platform('dreamina-member')).not.toHaveProperty('maintenance')
    expect(platform('kie').maintenance).toBe(groups.legacyBuiltin[0].maintenance)
    expect(platform('fal').maintenance).toBe('unmaintained')
    expect(classifyConnection({ kind: 'api', vendorKey: 'unknown' }, undefined)).toBe('custom')
  })

  it.each([false, true])('routes the local CLI entry to its dedicated card when enabled=%s', (enabled) => {
    const result = project(enabled)
    expect(result.otherVendorGroups).toEqual([])
    const [entry] = enabled ? result.homeConnections : result.availableHomeConnections
    expect(entry).toMatchObject({ vendorKey: 'antigravity-cli', kind: 'local', name: 'Antigravity CLI' })
    expect(enabled ? result.availableHomeConnections : result.homeConnections).toEqual([])
    expect(entry.models).toHaveLength(0)
    entry.onOpen()
    expect(result.openPage).toHaveBeenCalledWith({ type: 'connection', vendorKey: 'antigravity-cli' })
  })
  it('counts families as models and keeps tools and automatic routing separate', () => {
    const [entry] = project(true, ['gemini-3.7-flash-high', 'gemini-3.7-flash-medium', 'gemini-3.7-flash-low', 'claude-sonnet-4-6', 'auto', 'generate_image']).homeConnections
    expect(entry.models).toHaveLength(2)
    expect(entry.auxiliaryCounts).toEqual({ tools: 1, routes: 1 })
  })
})


it('keeps a saved key on a switched-off platform visible in the available row, with no pending mark', () => {
  const result = projectOnboardingConnections({
    models: [], dreaminaStatus: null, openPage: vi.fn(),
    localNames: { dreamina: 'Dreamina', codex: 'Codex', antigravity: 'Antigravity' },
    vendorMeta: new Map([['apimart', { name: 'APIMart', hasApiKey: true, enabled: false,
      baseUrl: 'http://127.0.0.1:1', authType: 'bearer', customCallOnly: false }]]),
  })
  expect(result.homeConnections).toEqual([])
  expect(result.groups.featured).toMatchObject([{ vendorKey: 'apimart', savedOnly: true }])
  expect(result.groups.legacyBuiltin).toEqual([])
  const row = result.availableHomeConnections.find(item => item.vendorKey === 'apimart')
  expect(row).toMatchObject({ vendorKey: 'apimart', name: 'APIMart' })
  expect(row).not.toHaveProperty('credentialVerificationPending')
})

// 第 8 轮验收抓到：英文界面的 Replicate / Runway / RunningHub 卡片底部、CTA 显示中文。
// 洞在「卡片拿的是原始目录（源里写死中文）而不是按语言取的那一份」，所以这里走真实投影入口，
// 把卡片会显示的每一个字段都拿出来查：英文轨里一个汉字都不许有。
describe('known vendor cards follow the UI language', () => {
  const HAN = /[\u3400-\u9fff]/u
  // 供应商行的名字用种子里的真名（含中文的那几家照抄种子），连接详情页的标题就是拿它显示的。
  const SEED_NAMES: Record<string, string> = { volcengine: '火山方舟', 'volcengine-speech': '火山豆包语音' }
  const allKnownVendorMeta = () => new Map<string, OnboardingVendorMeta>(
    ['apimart', 'agnes', 'kie', 'modelscope', 'volcengine', 'minimax', 'elevenlabs', 'meshy', 'fal', 'runway', 'runninghub', 'volcengine-speech', 'replicate']
      .map((key) => [key, { name: SEED_NAMES[key] ?? key, hasApiKey: false, baseUrl: '', enabled: false, authType: 'bearer', customCallOnly: false }]),
  )
  const project = () => projectOnboardingConnections({
    models: [], dreaminaStatus: null, openPage: vi.fn(),
    localNames: { dreamina: 'Dreamina', codex: 'Codex', antigravity: 'Antigravity' },
    vendorMeta: allKnownVendorMeta(),
  })
  const visibleStrings = (value: unknown): string[] => {
    if (typeof value === 'string') return [value]
    if (Array.isArray(value)) return value.flatMap(visibleStrings)
    if (value && typeof value === 'object') {
      return Object.entries(value).flatMap(([key, child]) => (key === 'url' || key === 'logo' || key === 'vendorKey' || key === 'key' ? [] : visibleStrings(child)))
    }
    return []
  }
  const cards = () => project().knownCards

  it('English cards carry no CJK text in any displayed field', async () => {
    const { default: i18n } = await import('../../i18n')
    const before = i18n.language
    await i18n.changeLanguage('en')
    try {
      const shown = cards()
      expect(shown.map((card) => card.directory.vendorKey)).toContain('replicate')
      for (const card of shown) {
        for (const text of visibleStrings(card.directory)) {
          expect(text, `${card.directory.vendorKey}: ${text}`).not.toMatch(HAN)
        }
      }
      // 连接详情页标题（connectionTitle）同样是界面文字：英文轨不许把种子里的中文名原样端出去。
      const { connectionTitle } = project()
      for (const card of shown) expect(connectionTitle(card.directory.vendorKey), card.directory.vendorKey).not.toMatch(HAN)
      const doubao = shown.find((card) => card.directory.vendorKey === 'volcengine-speech')!
      // 合同：「部分音色需单独购买，以控制台为准」英文必须同义。
      expect(doubao.directory.credentialHint).toMatch(/purchased separately/i)
      expect(doubao.directory.credentialHint).toMatch(/console/i)
    } finally {
      await i18n.changeLanguage(before)
    }
  })

  it('Chinese cards keep the contract wording', async () => {
    const { default: i18n } = await import('../../i18n')
    const before = i18n.language
    await i18n.changeLanguage('zh-CN')
    try {
      const byKey = new Map(cards().map((card) => [card.directory.vendorKey, card.directory]))
      expect(byKey.get('replicate')!.promo!.text).toContain('用量与计费以你的 Replicate 账户为准')
      expect(byKey.get('runway')!.credentialHint).toContain('生成按你的 Runway 账户 credits 计算，以 Runway 账户为准')
      expect(byKey.get('runninghub')!.promo!.text).toContain('用量与计费以你的 RunningHub 账户为准')
      expect(byKey.get('volcengine-speech')!.credentialHint).toContain('部分音色需单独购买，以控制台为准')
    } finally {
      await i18n.changeLanguage(before)
    }
  })
})
