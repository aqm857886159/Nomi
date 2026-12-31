/**
 * 「AI 助手连接」卡的行为级测试：真卡 + 记账的桌面桥，数 installMcp / verifyMcp 被调了几次。
 *
 * 为什么要有：此前卡片的断言都是读源码字符串，「测试连接」里偷偷调一次 handleInstall（顺带写配置）全仓测试仍绿。
 * 端口被占时主按钮只许重验、不许写配置——这条防线现在由「数调用次数」守。
 * 测试宿主没有 DOM：用仓库已有的 react-reconciler 测试渲染器；状态框本体另有测试，这里换成记 props 的桩，
 * 卡片算出来的主按钮、标题、正文、动作回调照常流过去。
 */
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createReactTestRenderer } from '../../workbench/ai/v4/testReactRenderer'
import { MCP_VERIFY_REASONS, type McpConfigState, type McpVerifyReason } from '../../../electron/shared/mcpConnectionContract'

import type { McpMigrationPromptProps } from './McpMigrationPrompt'

const seen = vi.hoisted(() => ({ platform: 'darwin', readUsage: vi.fn(), listenUsage: vi.fn(), box: null as null | Record<string, unknown> & { detail: unknown; onPrimary: () => void; onRevoke: () => void; onRevokeConfirm: () => void; onTest: () => void; primaryLabel: unknown }, verify: vi.fn(), install: vi.fn(), revoke: vi.fn(), migrate: vi.fn(), state: vi.fn(), copy: vi.fn((key: string) => key), prompts: new Map<string, McpMigrationPromptProps>() }))

vi.mock('react-i18next', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-i18next')>(),
  useTranslation: () => ({ t: seen.copy, i18n: { language: 'zh-CN', resolvedLanguage: 'zh-CN' } }),
}))
vi.mock('../../desktop/bridge', () => ({
  getDesktopBridge: () => ({ platform: seen.platform, capability: { mcpInfo: () => null, mcpUsage: seen.readUsage, onMcpUsage: seen.listenUsage, verifyMcp: seen.verify, installMcp: seen.install, uninstallMcp: seen.revoke, mcpMigrationState: seen.state, migrateMcpHosts: seen.migrate } }),
}))
vi.mock('./FoldableModelCard', () => ({ FoldableModelCard: ({ children }: { children?: React.ReactNode }) => <>{children}</> }))
vi.mock('../../design', () => ({
  DesignButton: (props: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...props} />
  ),
  IconActionButton: ({ icon, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { icon: React.ReactNode }) => (
    <button {...rest}>{icon}</button>
  ),
  NomiSegmented: () => null,
  DesignSwitch: () => null,
  ICON_TIERS: {
    corner: { size: 13, stroke: 1.8 },
    tool: { size: 16, stroke: 2 },
    feature: { size: 18, stroke: 1.8 },
    hero: { size: 24, stroke: 1.5 },
  },
}))
vi.mock('./McpMigrationPrompt', async (importOriginal) => {
  const { McpMigrationPrompt: Prompt } = await importOriginal<typeof import('./McpMigrationPrompt')>()
  return {
    McpMigrationPrompt(props: McpMigrationPromptProps) {
      React.useLayoutEffect(() => {
        seen.prompts.set(props.phase, props)
        return () => { seen.prompts.delete(props.phase) }
      }, [props])
      return <Prompt {...props} />
    },
  }
})
vi.mock('./AssistantStatusBox', () => ({ AssistantStatusBox: (props: NonNullable<typeof seen.box>) => { seen.box = props; return null } }))

import { genericMcpSnippet } from './mcpGenericSnippet'
import { ConnectAssistantCard } from './ConnectAssistantCard'

type Reason = McpVerifyReason
const STALE_SHAPES: McpConfigState[] = ['legacy-launcher', 'stale-development', 'auth-stale', 'launcher-broken']

const info = (configState: McpConfigState, revision = 'original') => ({
  tokenReady: true, rpcRunning: true, server: { command: 'node', args: [] }, trustedHosts: [],
  clients: {
    claude: { installed: true, appInstalled: true, configPath: '', snippet: '', configState, revision, configuredCommand: null, configuredSettingsDir: null, launcherKind: 'http' },
  },
}) as never

const verifyFailing = (reason: Reason) => ({ ok: false, reason, latencyMs: null, toolCount: null, stale: false, detail: '' })
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('ConnectAssistantCard: which button writes the config, and how often', () => {
  let renderer: ReturnType<typeof createReactTestRenderer>
  const settle = async () => { for (let i = 0; i < 4; i += 1) { await tick(); renderer.flushPassiveEffects() } }
  const mount = async (configState: McpConfigState, reason: Reason) => {
    seen.verify.mockResolvedValue(verifyFailing(reason))
    renderer.render(<ConnectAssistantCard info={info(configState)} onChanged={() => undefined} onTrustChange={() => undefined} />)
    await settle()
  }
  const ask = () => {
    const prompt = seen.prompts.get('ask')
    if (prompt?.phase !== 'ask') throw new Error('Missing migration confirmation')
    return prompt
  }
  const done = () => {
    const prompt = seen.prompts.get('done')
    if (prompt?.phase !== 'done') throw new Error('Missing migration receipt')
    return prompt
  }
  const remount = () => { renderer.close(); renderer = createReactTestRenderer() }
  const text = (node: unknown) => renderToStaticMarkup(<>{node as React.ReactNode}</>)

  beforeEach(() => {
    seen.platform = 'darwin'
    seen.readUsage.mockReset().mockResolvedValue({})
    seen.listenUsage.mockReset().mockReturnValue(vi.fn())
    seen.box = null
    seen.revoke.mockReset().mockReturnValue({ ok: true })
    seen.migrate.mockReset()
    seen.state.mockReset().mockResolvedValue(null)
    seen.prompts.clear()
    seen.copy.mockClear()
    seen.verify.mockReset()
    seen.install.mockReset().mockReturnValue({ ok: true })
    vi.stubGlobal('window', { setInterval, clearInterval, addEventListener: () => undefined, removeEventListener: () => undefined, localStorage: { getItem: () => null, setItem: () => undefined }, setTimeout, clearTimeout })
    renderer = createReactTestRenderer()
  })
  afterEach(() => { renderer.close(); vi.unstubAllGlobals() })

  it.each(['win32', 'darwin'])('copies the generic credential independently of the selected Claude client and the four private setup actions on %s', async (platform) => {
    seen.platform = platform
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const buttons = new Map<string, () => void>()
    renderer.close()
    renderer = createReactTestRenderer({
      createInstance: (type, props) => {
        const key = props['data-assistant-generic-copy'] ? 'generic' : props['data-assistant-manual-copy']
        if (type === 'button' && typeof key === 'string' && !props.disabled) buttons.set(key, props.onClick as () => void)
        return { props }
      },
    })
    const server = { command: 'node', args: ['launcher.js'], env: { NOMI_MCP_CLIENT: 'generic', NOMI_MCP_CLIENT_PROOF: 'generic-proof' } }
    const onboarding = { claude: 'claude mcp add', codex: 'codex mcp add', cursor: 'cursor://install', vscode: 'vscode:mcp/install' }
    const snapshot = {
      tokenReady: true, rpcRunning: true, server, trustedHosts: ['claude'], onboarding,
      clients: {
        claude: { installed: false, appInstalled: true, configPath: '', snippet: 'private claude config', configState: 'absent' as const,
          configuredCommand: null, configuredSettingsDir: null, launcherKind: 'packaged' as const },
      },
    }
    renderer.render(<ConnectAssistantCard info={snapshot} onChanged={() => undefined} onTrustChange={() => undefined} />)
    await settle()
    for (const [key, value] of Object.entries({ generic: genericMcpSnippet(server), ...onboarding })) {
      buttons.get(key)!()
      await settle()
      expect(writeText).toHaveBeenLastCalledWith(value)
    }
    expect(seen.copy).toHaveBeenCalledWith(platform === 'win32' ? 'onboardingProviders.assistant.manual.windowsHint' : 'onboardingProviders.assistant.manual.hint')
    expect(writeText).toHaveBeenCalledTimes(5)
    writeText.mockRejectedValueOnce(new Error('fixture-private-credential'))
    buttons.get('codex')!()
    await settle()
    expect(writeText).toHaveBeenLastCalledWith(onboarding.codex)
    expect(seen.copy).toHaveBeenCalledWith('onboardingProviders.assistant.manual.copyFailed')
    expect(JSON.stringify(seen.copy.mock.calls)).not.toContain('fixture-private-credential')
    expect(seen.revoke).not.toHaveBeenCalled()
    expect(seen.install).not.toHaveBeenCalled()
  })

  const manualCodex = (appInstalled = false) => ({
    tokenReady: true, rpcRunning: true, server: { command: 'node', args: [] }, trustedHosts: [],
    onboarding: { claude: 'claude mcp add', codex: 'codex mcp add nomi', cursor: 'cursor://install', vscode: 'vscode:mcp/install' },
    clients: {
      codex: {
        installed: false, appInstalled, configPath: '', configState: 'absent' as const,
        snippet: '[mcp_servers.nomi]\ncommand = "Nomi"\nenv = { NOMI_MCP_CLIENT_PROOF = "fixture-private" }\n',
        configuredCommand: null, configuredSettingsDir: null, launcherKind: 'packaged' as const,
      },
    },
  })

  it.each([
    ['win32', false, true], ['win32', true, false], ['darwin', false, false],
  ] as const)('keeps one Codex project copy action on %s with app marker %s', async (platform, installed, manualCopy) => {
    seen.platform = platform
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const buttons = new Map<string, () => void>()
    renderer.close()
    renderer = createReactTestRenderer({
      createInstance: (type, props) => {
        const key = props['data-assistant-manual-copy']
        if (type === 'button' && typeof key === 'string' && !props.disabled) buttons.set(key, props.onClick as () => void)
        return { props }
      },
    })
    const snapshot = manualCodex(installed)
    renderer.render(<ConnectAssistantCard initialClient="codex" info={snapshot} onChanged={() => undefined} onTrustChange={vi.fn()} />)
    await settle()
    expect(buttons.has('codex-project')).toBe(manualCopy)
    expect(buttons.size).toBe(manualCopy ? 5 : 4)
    expect(writeText).not.toHaveBeenCalled()
    if (manualCopy) buttons.get('codex-project')!()
    if (installed) (seen.box!.onCopy as () => void)()
    await settle()
    if (manualCopy || installed) expect(writeText.mock.calls).toEqual([[snapshot.clients.codex.snippet]])
    expect(seen.verify).not.toHaveBeenCalled()
    expect(seen.install).not.toHaveBeenCalled()
    expect(seen.revoke).not.toHaveBeenCalled()
    expect(JSON.stringify(seen.copy.mock.calls)).not.toContain('fixture-private')
  })

  it('copies just the displayed read-only question on request, without a command or config write', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const question = 'onboardingProviders.assistant.example'
    let copyCheck!: () => void
    renderer.close()
    renderer = createReactTestRenderer({
      createInstance: (type, props) => {
        if (type === 'button' && props['data-assistant-check-copy']) copyCheck = props.onClick as () => void
        return { props }
      },
    })
    renderer.render(<ConnectAssistantCard initialClient="codex" info={manualCodex()} onChanged={vi.fn()} onTrustChange={vi.fn()} />)
    await settle()
    expect(seen.copy).toHaveBeenCalledWith('onboardingProviders.assistant.noneDetected', expect.objectContaining({ check: question }))
    expect(writeText).not.toHaveBeenCalled()
    copyCheck()
    await settle()
    expect(writeText.mock.calls).toEqual([[question]])
    expect(seen.install).not.toHaveBeenCalled()
    expect(seen.verify).not.toHaveBeenCalled()
  })

  it('does not offer a stale Codex block without a ready credential', async () => {
    seen.platform = 'win32'
    const copy = vi.fn()
    renderer.close()
    renderer = createReactTestRenderer({
      createInstance: (_type, props) => {
        if (props['data-assistant-manual-copy']) copy()
        return { props }
      },
    })
    renderer.render(<ConnectAssistantCard info={{ ...manualCodex(), tokenReady: false }} onChanged={vi.fn()} onTrustChange={vi.fn()} />)
    await settle()
    expect(copy).not.toHaveBeenCalled()
    expect(seen.verify).not.toHaveBeenCalled()
    expect(seen.install).not.toHaveBeenCalled()
  })

  it('does not bury a project-only visit behind detection or an older initial read, and never unlocks host controls', async () => {
    let finish!: (value: object) => void
    const dispose = vi.fn()
    seen.readUsage.mockReturnValue(new Promise(resolve => { finish = resolve }))
    seen.listenUsage.mockReturnValue(dispose)
    const trust = vi.fn()
    const markers = new Set<string>()
    renderer.close()
    renderer = createReactTestRenderer({
      createInstance: (_type, props) => {
        if (props['data-assistant-trust-row']) markers.add('trust')
        return { props }
      },
    })
    renderer.render(<ConnectAssistantCard initialClient="codex" info={manualCodex()} onChanged={vi.fn()} onTrustChange={trust} />)
    await settle()
    expect(seen.listenUsage.mock.invocationCallOrder[0]).toBeLessThan(seen.readUsage.mock.invocationCallOrder[0]!)
    const visit = { reportedName: 'ignore-me', lastSeenAt: 100, lastCall: null, inFlight: 0, callCount: 0 }
    seen.listenUsage.mock.calls[0]![0]({ codex: visit })
    await settle()
    finish({})
    await settle()
    expect(seen.box).toMatchObject({ box: 'recent', client: 'Codex', usage: visit, readOnly: true, setupAvailable: false, primaryLabel: undefined })
    expect(seen.copy).toHaveBeenCalledWith('onboardingProviders.assistant.sayNow', { client: 'Codex' })
    expect(markers.size).toBe(0)
    expect(trust).not.toHaveBeenCalled()
    expect(seen.verify).not.toHaveBeenCalled()
    expect(seen.install).not.toHaveBeenCalled()
    expect(seen.revoke).not.toHaveBeenCalled()
    remount()
    expect(dispose).toHaveBeenCalledOnce()
  })

  it('port busy (http-not-listening): the primary button is test-connection: installMcp 0 times, verifyMcp +1', async () => {
    await mount('current', 'http-not-listening')
    expect(seen.box).toMatchObject({ box: 'broken', primaryLabel: 'onboardingProviders.assistant.box.test', brokenTitle: 'onboardingProviders.assistant.portBusyTitle' })
    expect(text(seen.box!.detail)).toContain('httpNotListening')
    const verifiedBefore = seen.verify.mock.calls.length
    expect(verifiedBefore).toBe(1)

    seen.box!.onPrimary()
    await settle()

    expect(seen.install).toHaveBeenCalledTimes(0)
    expect(seen.verify).toHaveBeenCalledTimes(verifiedBefore + 1)
  })

  it('test-connection itself (the status box secondary action) never writes the config, whatever the broken reason', async () => {
    for (const reason of MCP_VERIFY_REASONS.filter((r) => r !== 'ok')) {
      seen.install.mockClear()
      await mount('current', reason)
      const before = seen.verify.mock.calls.length
      seen.box!.onTest()
      await settle()
      expect(seen.install, `reason ${reason}`).toHaveBeenCalledTimes(0)
      expect(seen.verify.mock.calls.length, `reason ${reason}`).toBe(before + 1)
      remount()
    }
  })

  it('repair reasons: the primary button writes the config exactly once (installMcp +1), then re-verifies', async () => {
    const repairReasons = MCP_VERIFY_REASONS.filter((r) => r !== 'ok' && r !== 'not-installed' && r !== 'http-not-listening')
    expect(repairReasons.length).toBeGreaterThan(0)
    for (const reason of repairReasons) {
      seen.install.mockClear()
      await mount('current', reason)
      expect(seen.box!.primaryLabel, `reason ${reason}`).toBe('onboardingProviders.assistant.repair')
      const before = seen.verify.mock.calls.length
      seen.box!.onPrimary()
      await settle()
      expect(seen.install, `reason ${reason}`).toHaveBeenCalledTimes(1)
      expect(seen.install).toHaveBeenCalledWith({ client: 'claude', revision: 'original', intent: 'rewrite' })
      expect(seen.verify.mock.calls.length, `reason ${reason}`).toBe(before + 1)
      remount()
    }
  })

  it('stale config shapes: the primary button is upgrade and writes once', async () => {
    for (const shape of STALE_SHAPES) {
      seen.install.mockClear()
      await mount(shape, 'ok')
      expect(seen.box, `shape ${shape}`).toMatchObject({ box: 'broken', primaryLabel: 'onboardingProviders.assistant.upgrade' })
      seen.box!.onPrimary()
      await settle()
      expect(seen.install, `shape ${shape}`).toHaveBeenCalledTimes(1)
      remount()
    }
  })

  it('shows protected entries read-only while keeping explicit revoke for custom stdio', async () => {
    const snapshot = manualCodex(true)
    const entry = { ...snapshot.clients.codex, installed: true, configState: 'custom' as const, revision: 'mixed', entryNotOwned: true }
    const mixed = { ...snapshot, clients: { codex: entry } }
    renderer.render(<ConnectAssistantCard initialClient="codex" info={mixed} onChanged={vi.fn()} onTrustChange={vi.fn()} />)
    await settle()
    expect(seen.box).toMatchObject({ box: 'broken', readOnly: true, primaryLabel: undefined, confirmingRevoke: false })
    expect(seen.box!.brokenTitle).toBe('onboardingProviders.assistant.status.review')
    expect(text(seen.box!.detail)).toContain('onboardingProviders.assistant.refused.entryNotOwned')
    expect(seen.verify).not.toHaveBeenCalled()
    expect(seen.revoke).not.toHaveBeenCalled()
    expect(seen.install).not.toHaveBeenCalled()
    remount()
    await mount('custom', 'client-auth-missing')
    expect(seen.box!.readOnly).toBe(false)
    seen.box!.onRevoke()
    await settle()
    expect(seen.box!.confirmingRevoke).toBe(true)
    expect(seen.revoke).not.toHaveBeenCalled()
    seen.box!.onRevokeConfirm()
    expect(seen.revoke).toHaveBeenCalledWith({ client: 'claude', revision: 'original', intent: 'revoke' })
  })

  it('invalidates only the replaced confirmation and sends a new explicit switch', async () => {
    const render = (revision: string) => renderer.render(<ConnectAssistantCard info={info('current', revision)} onChanged={() => undefined} onTrustChange={() => undefined} />)
    await mount('current', 'ok')
    seen.box!.onRevoke()
    await settle()
    expect(seen.box!.confirmingRevoke).toBe(true)
    render('replacement')
    await settle()
    expect(seen.box!.confirmingRevoke).toBe(false)
    seen.box!.onRevokeConfirm()
    expect(seen.revoke).not.toHaveBeenCalled()
    seen.box!.onRevoke()
    await settle()
    render('replacement')
    await settle()
    seen.box!.onRevokeConfirm()
    expect(seen.revoke).toHaveBeenCalledWith({ client: 'claude', revision: 'replacement', intent: 'revoke' })
    await mount('launcher-elsewhere', 'ok')
    seen.box!.onPrimary()
    expect(seen.install).toHaveBeenCalledWith({ client: 'claude', revision: 'original', intent: 'switch' })
  })

  it('retries the failed observation even when the refreshed host has a new revision', async () => {
    const targets = [{ client: 'cursor', revision: 'first' }, { client: 'claude', revision: 'second' }]
    const list = (rows: typeof targets) => ({ appVersion: '1', hosts: rows.map(row => ({ ...row, label: row.client })) })
    seen.state.mockResolvedValueOnce(list(targets)).mockResolvedValue(list([{ client: 'cursor', revision: 'third' }]))
    seen.migrate.mockResolvedValueOnce([{ client: 'cursor', ok: false, reason: 'write-failed' }, { client: 'claude', ok: true }])
      .mockResolvedValueOnce([{ client: 'cursor', ok: false, reason: 'host-changed', targetChanged: true }])
    await mount('current', 'ok')
    ask().onConfirm()
    await settle()
    expect(seen.migrate).toHaveBeenCalledWith(targets)
    await mount('current', 'ok')
    done().onRetry()
    await settle()
    expect(seen.migrate).toHaveBeenLastCalledWith([targets[0]])
    expect(seen.migrate).toHaveBeenCalledTimes(2)
  })

  it.each(['retry', 'confirm'])('keeps mixed migration results visible with %s first', async (first) => {
    const a = { client: 'claude', revision: 'a' }
    const b = { client: 'cursor', revision: 'b' }
    const c = { client: 'claude-desktop', revision: 'c' }
    const updated = { ...b, revision: 'b2' }
    const list = (...rows: (typeof a)[]) => ({ appVersion: '1', hosts: rows.map(row => ({ ...row, label: row.client })) })
    seen.state.mockResolvedValueOnce(list(a, b, c)).mockResolvedValue(list(updated, { ...c, revision: 'c2' }))
    const success = (client: string) => ({ client, ok: true, kind: 'forwarder', backupPath: null })
    const failure = { client: c.client, ok: false, reason: 'write-failed' }
    seen.migrate.mockResolvedValueOnce([success(a.client), { client: b.client, ok: false, reason: 'host-changed', targetChanged: true }, failure])
      .mockImplementation(([row]: (typeof a)[]) => Promise.resolve([success(row.client)]))
    await mount('current', 'ok')
    ask().onConfirm()
    await settle()
    seen.copy.mockClear()
    await mount('current', 'ok')
    expect(done().results).toEqual([success(a.client), failure])
    expect(ask().hosts).toEqual([b.client])
    expect(seen.copy).toHaveBeenCalledWith('onboardingProviders.assistant.migration.done', { count: 1 })
    expect(seen.copy).toHaveBeenCalledWith('onboardingProviders.assistant.migration.failed.writeFailed', { client: c.client })
    expect(seen.copy).toHaveBeenCalledWith('onboardingProviders.assistant.migration.ask', { clients: b.client })
    expect(seen.migrate).toHaveBeenCalledTimes(1)
    expect(seen.migrate).toHaveBeenCalledWith([a, b, c])
    for (const action of [first, first === 'retry' ? 'confirm' : 'retry']) {
      if (action === 'retry') done().onRetry()
      else ask().onConfirm()
      await settle()
      expect(seen.migrate).toHaveBeenLastCalledWith([action === 'retry' ? c : updated])
    }
    expect(seen.migrate).toHaveBeenCalledTimes(3)
    expect(seen.prompts.has('ask')).toBe(false)
    expect(done().results).toEqual([success(a.client), success(b.client), success(c.client)])
  })

  it('every reason has its own body text; only handshake-failed may show the generic one', async () => {
    // 守 REASON_I18N 不漏归类：新增原因若没有自己的正文，会静默回落到 handshakeFailed 的文案。
    // satisfies Record<…> 让新增原因不补进这张表就过不了类型检查，补进来后下面的断言再核卡里真的有对应正文。
    const bodyKey = {
      ok: 'handshakeFailed', 'not-installed': 'handshakeFailed', 'command-missing': 'commandMissing', 'argument-missing': 'argumentMissing',
      'spawn-failed': 'spawnFailed', timeout: 'timeout', 'handshake-failed': 'handshakeFailed', 'client-auth-missing': 'clientAuthMissing',
      'http-not-listening': 'httpNotListening',
    } satisfies Record<Reason, string>
    for (const reason of MCP_VERIFY_REASONS.filter((r) => r !== 'ok' && r !== 'not-installed')) {
      await mount('current', reason)
      expect(text(seen.box!.detail), `reason ${reason}`).toContain(`onboardingProviders.assistant.reason.${bodyKey[reason]}`)
      remount()
    }
  })

  it('pre-selects the client requested via initialClient (Settings Automation client row deep-link)', async () => {
    const multiInfo = {
      tokenReady: true,
      rpcRunning: true,
      server: { command: 'node', args: [] },
      trustedHosts: [],
      clients: {
        claude: { installed: true, appInstalled: true, configPath: '', snippet: '', configState: 'current', configuredCommand: null, configuredSettingsDir: null, launcherKind: 'http' },
        codex: { installed: false, appInstalled: true, configPath: '', snippet: '', configState: 'missing', configuredCommand: null, configuredSettingsDir: null, launcherKind: 'http' },
      },
    } as never
    seen.verify.mockResolvedValue({ ok: true, reason: 'ok', latencyMs: 1, toolCount: 2, stale: false, detail: '' })
    renderer.render(
      <ConnectAssistantCard
        info={multiInfo}
        initialClient="codex"
        onChanged={() => undefined}
        onTrustChange={() => undefined}
      />,
    )
    await settle()
    expect(seen.box).toMatchObject({ client: 'Codex', box: 'none', primaryLabel: 'onboardingProviders.assistant.connect' })
  })
})
