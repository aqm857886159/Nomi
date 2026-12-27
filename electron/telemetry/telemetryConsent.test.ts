import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { copyOldUserData } from '../../tests/world/oldUserData.mjs'
import { telemetryRegionPolicy } from './regionPolicy'
import { registerTelemetryIpc, TELEMETRY_CHANGED_IPC_CHANNEL } from '../settings/telemetryIpc'
import { flushTelemetry, readTelemetrySummary, recordTelemetryEvent } from './telemetryOutbox'
import { clearTelemetrySession, getTelemetrySessionId, telemetrySettingsPath } from './telemetrySettings'
import type { LegacyTelemetryConsent, TelemetryChoice, TelemetrySettingsView } from '../shared/contracts/telemetry'

const { handlers, country, fetch, sendToWindow } = vi.hoisted(() => ({
  sendToWindow: vi.fn<(channel: string, view: unknown) => void>(),
  handlers: new Map<string, (event: object, payload?: unknown) => unknown>(),
  country: vi.fn(() => 'CN'),
  fetch: vi.fn<typeof globalThis.fetch>(),
}))
vi.mock('electron', () => ({ app: { getVersion: () => '0.25.0', getLocaleCountryCode: country }, ipcMain: {
  handle: (channel: string, handler: (event: object, payload?: unknown) => unknown) => handlers.set(channel, handler),
}, BrowserWindow: { getAllWindows: () => [{ isDestroyed: () => false, webContents: { isDestroyed: () => false, send: sendToWindow } }] } }))
vi.mock('../ipcSenderGuard', () => ({ assertTrustedSender: vi.fn() }))
vi.mock('../appFetch', () => ({ appFetch: fetch }))
let root: string
const oldProfile = path.resolve(__dirname, '../../tests/fixtures/old-user-data/telemetry/v0.24.1-outbox')
const fresh = { asked: false, scopeAsked: false }
const oldRefusal = { asked: true, scopeAsked: false }
const record = () => recordTelemetryEvent({ eventName: 'timeline.adopted', props: { capability: 'image', source: 'canvas' } }, '0.25.0')
function invoke(channel: string, payload?: unknown): TelemetrySettingsView {
  return handlers.get('nomi:settings:telemetry-' + channel)!({}, payload) as TelemetrySettingsView
}
const migrate = (legacy: LegacyTelemetryConsent) => invoke('migrate', legacy)
const disclose = () => invoke('disclosed')
const choose = (choice: TelemetryChoice) => invoke('set', choice)

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-consent-'))
  vi.stubEnv('NOMI_SETTINGS_DIR', root)
  vi.stubEnv('NOMI_INTAKE_ENDPOINT', 'http://127.0.0.1')
  vi.stubEnv('NOMI_INTAKE_TOKEN', 'test-release')
  country.mockReturnValue('CN')
  fetch.mockReset().mockImplementation(async () => new Response('{}'))
  sendToWindow.mockReset()
  registerTelemetryIpc()
  clearTelemetrySession()
})
afterEach(async () => {
  await flushTelemetry()
  vi.unstubAllEnvs()
  fs.rmSync(root, { recursive: true, force: true })
})

describe('地区、迁移与告知共同控制自动发送', () => {
  it.each([
    ['CN', true, false], ['US', true, true], ['DE', false, false], ['GB', false, false],
    ['CH', false, false], ['KR', false, false], ['', false, false], ['en', false, false],
  ] as const)('系统地区 %s', (code, enabled, contentEnabled) => {
    expect(telemetryRegionPolicy(code)).toMatchObject({ enabled, contentEnabled })
  })

  it('0.24 拒绝且无设置文件：即使告知显示、再次迁移或重开，也绝不上传', async () => {
    expect(record()).toBe(true)
    expect(fs.existsSync(telemetrySettingsPath())).toBe(false)
    expect(readTelemetrySummary().pendingCount).toBe(1)
    await flushTelemetry()
    expect(fetch).toHaveBeenCalledTimes(0)
    migrate(oldRefusal)
    disclose()
    expect(record()).toBe(false)
    clearTelemetrySession()
    const replay = migrate(fresh)
    expect(replay).toMatchObject({ enabled: false, contentEnabled: false, migrationComplete: true, decidedAt: expect.any(String) })
    expect(JSON.parse(fs.readFileSync(telemetrySettingsPath(), 'utf8'))).toMatchObject({ enabled: false, decidedAt: replay.decidedAt })
    await flushTelemetry()
    expect(fetch).toHaveBeenCalledTimes(0)
    expect(readTelemetrySummary().pendingCount).toBe(0)
  })

  it('CN 新装告知前只在本机排队，显示后发送端收到一次请求，重报告知不重复发送', async () => {
    expect(() => disclose()).toThrow('migration is pending')
    expect(migrate(fresh)).toMatchObject({ enabled: true, contentEnabled: false, disclosedAt: null })
    expect(record()).toBe(true)
    await flushTelemetry()
    expect(fetch).toHaveBeenCalledTimes(0)
    expect(readTelemetrySummary()).toMatchObject({ pendingCount: 1, sentCount: 0 })
    expect(JSON.parse(fs.readFileSync(path.join(root, 'telemetry-outbox.json'), 'utf8')).pending).toHaveLength(1)
    const shown = disclose().disclosedAt
    await flushTelemetry()
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls[0][0]).toBe('http://127.0.0.1/v1/events')
    expect(readTelemetrySummary()).toMatchObject({ pendingCount: 0, sentCount: 1 })
    expect(disclose().disclosedAt).toBe(shown)
    await flushTelemetry()
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('未告知队列最多一百条，超过七天的事件不会在以后显示告知时发出', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const start = Date.UTC(2026, 11, 7)
    vi.setSystemTime(start)
    try {
      migrate(fresh)
      for (let i = 0; i < 101; i++) expect(record()).toBe(true)
      await flushTelemetry()
      expect(readTelemetrySummary().pendingCount).toBe(100)
      expect(fetch).toHaveBeenCalledTimes(0)
      vi.setSystemTime(start + 7 * 86_400_000 + 1)
      disclose()
      await flushTelemetry()
      expect(readTelemetrySummary().pendingCount).toBe(0)
      expect(fetch).toHaveBeenCalledTimes(0)
    } finally { vi.useRealTimers() }
  })

  it('地区信号从 US 变为未知，没有主动决定时恢复关闭，新地区须重新告知', async () => {
    country.mockReturnValue('US')
    migrate(fresh)
    disclose()
    country.mockReturnValue('')
    expect(invoke('get')).toMatchObject({ enabled: false, contentEnabled: false, disclosedAt: null })
    expect(record()).toBe(false)
    await flushTelemetry()
    expect(fetch).toHaveBeenCalledTimes(0)
  })

  it('未知地区的老用户：曾经开启不扩大同意，拒绝持久化，显式同意后才出站', async () => {
    country.mockReturnValue('')
    copyOldUserData(oldProfile, root)
    expect(migrate(oldRefusal)).toMatchObject({ enabled: false, contentEnabled: false, decidedAt: null })
    disclose()
    const declined = choose({ enabled: false })
    expect(declined.decidedAt).toEqual(expect.any(String))
    expect(record()).toBe(false)
    await flushTelemetry()
    expect(fetch).toHaveBeenCalledTimes(0)
    choose({ enabled: true, contentEnabled: false })
    expect(record()).toBe(true)
    await flushTelemetry()
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('0.24.1 六条旧事件迁移后在告知前零请求，告知后同批发往 events', async () => {
    copyOldUserData(oldProfile, root)
    const pending = JSON.parse(fs.readFileSync(path.join(root, 'telemetry-outbox.json'), 'utf8')).pending
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(pending[0].timestamp))
    try {
      migrate(oldRefusal)
      await flushTelemetry()
      expect(fetch).toHaveBeenCalledTimes(0)
      expect(readTelemetrySummary().pendingCount).toBe(6)
      disclose()
      await flushTelemetry()
      expect(fetch).toHaveBeenCalledTimes(1)
      const [url, init] = fetch.mock.calls[0]
      expect(url).toBe('http://127.0.0.1/v1/events')
      const sent = JSON.parse(String(init?.body)).events
      expect(sent.map((row: { eventName: string }) => row.eventName)).toEqual(pending.map((row: { eventName: string }) => row.eventName))
      expect(sent.every((row: { systemProps: object }) => !('appPatch' in row.systemProps))).toBe(true)
      expect(readTelemetrySummary()).toMatchObject({ pendingCount: 0, sentCount: 6 })
    } finally { vi.useRealTimers() }
  })

  it('每次启动会话号重抽，旧文件的标识不复用，首次配置时间保留', () => {
    copyOldUserData(oldProfile, root)
    const { installSessionId, consentedAt } = JSON.parse(fs.readFileSync(telemetrySettingsPath(), 'utf8'))
    migrate(oldRefusal)
    const first = getTelemetrySessionId()
    expect(first).not.toBe(installSessionId)
    expect(getTelemetrySessionId()).toBe(first)
    clearTelemetrySession()
    expect(getTelemetrySessionId()).not.toBe(first)
    expect(JSON.parse(fs.readFileSync(telemetrySettingsPath(), 'utf8')).firstSeenAt).toBe(consentedAt)
  })

  const privateEmail = 'private@example.invalid'
  const recordContent = () => recordTelemetryEvent({ eventName: 'agent.trajectory.submitted', props: {
    model: 'test-model', steps: [], outcome: 'completed', retryCount: 0, durationBucket: '1-5s',
    tokenBucket: '<1k', attachments: [], truncated: false, messages: { input: 'old draft ' + privateEmail, output: '', tools: [] },
  } }, '0.25.0')

  it('CN 结构告知不能解锁 US 正文：在美国重新告知前保持零请求', async () => {
    expect(migrate(fresh)).toMatchObject({ regionMode: 'cn', contentEnabled: false })
    expect(disclose().disclosedAt).toEqual(expect.any(String))
    country.mockReturnValue('US')
    expect(invoke('get')).toMatchObject({ regionMode: 'us', contentEnabled: true, disclosedAt: null })
    expect(recordContent()).toBe(true)
    await flushTelemetry()
    expect(fetch).toHaveBeenCalledTimes(0)
    expect(readTelemetrySummary().pendingCount).toBe(1)
    disclose()
    await flushTelemetry()
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body)).props.messages.input).toContain('old draft')
  })

  it('允许正文时入队前脱敏，合法草稿留在本机队列', async () => {
    country.mockReturnValue('US')
    migrate(fresh)
    expect(recordContent()).toBe(true)
    await flushTelemetry()
    const queued = fs.readFileSync(path.join(root, 'telemetry-outbox.json'), 'utf8')
    expect(queued).toContain('old draft')
    expect(queued).not.toContain(privateEmail)
  })

  it('发送端重放本机轨迹时只收到脱敏草稿', async () => {
    country.mockReturnValue('US')
    migrate(fresh)
    disclose()
    vi.stubEnv('NOMI_INTAKE_ENDPOINT', '')
    expect(recordContent()).toBe(true)
    await flushTelemetry()
    expect(readTelemetrySummary().pendingCount).toBe(1)
    vi.stubEnv('NOMI_INTAKE_ENDPOINT', 'http://127.0.0.1')
    await flushTelemetry()
    expect(fetch).toHaveBeenCalledTimes(1)
    const body = String(fetch.mock.calls[0][1]?.body)
    expect(body).toContain('old draft')
    expect(body).not.toContain(privateEmail)
  })

  it('待发期间撤销正文同意会清除本地正文；恢复同意后只发结构并走独立路由', async () => {
    country.mockReturnValue('US')
    expect(migrate(fresh)).toMatchObject({ enabled: true, contentEnabled: true })
    expect(recordTelemetryEvent({ eventName: 'agent.trajectory.submitted', props: {
      model: 'test-model', steps: [], outcome: 'completed', retryCount: 0, durationBucket: '1-5s',
      tokenBucket: '<1k', attachments: [], truncated: false, messages: { input: 'legitimate message', output: '', tools: [] },
    } }, '0.25.0')).toBe(true)
    await flushTelemetry()
    expect(fetch).toHaveBeenCalledTimes(0)
    choose({ enabled: true, contentEnabled: false })
    expect(fs.readFileSync(path.join(root, 'telemetry-outbox.json'), 'utf8')).not.toContain('messages')
    choose({ enabled: true, contentEnabled: true })
    disclose()
    await flushTelemetry()
    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe('http://127.0.0.1/v1/trajectories')
    const payload = JSON.parse(String(init?.body))
    expect(payload.props).toMatchObject({ model: 'test-model', outcome: 'completed' })
    expect(payload.props).not.toHaveProperty('messages')
  })

  it('请求进行中关闭：取消发送，旧回执不能重建已删除的队列', async () => {
    migrate(fresh)
    disclose()
    let resolve!: (r: Response) => void
    fetch.mockImplementationOnce(() => new Promise(r => { resolve = r }))
    expect(record()).toBe(true)
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
    const signal = fetch.mock.calls[0][1]?.signal
    choose({ enabled: false })
    expect(signal?.aborted).toBe(true)
    resolve(new Response('{}'))
    await flushTelemetry()
    expect(readTelemetrySummary()).toMatchObject({ pendingCount: 0, sentCount: 0 })
    expect(fs.existsSync(path.join(root, 'telemetry-outbox.json'))).toBe(false)
  })

  it('migrate / disclosed / set / deleteAll 全部通过单一广播通道推送最新视图', () => {
    migrate(fresh)
    disclose()
    choose({ enabled: true, contentEnabled: true })
    invoke('delete')

    const pushed = sendToWindow.mock.calls.map(([channel, view]) => ({ channel, view: view as TelemetrySettingsView }))
    expect(pushed.map((item) => item.channel)).toEqual([
      TELEMETRY_CHANGED_IPC_CHANNEL,
      TELEMETRY_CHANGED_IPC_CHANNEL,
      TELEMETRY_CHANGED_IPC_CHANNEL,
      TELEMETRY_CHANGED_IPC_CHANNEL,
    ])
    expect(pushed[0]!.view.migrationComplete).toBe(true)
    expect(pushed[1]!.view.disclosedAt).not.toBeNull()
    expect(pushed[2]!.view.contentEnabled).toBe(true)
    expect(pushed[3]!.view.enabled).toBe(true)
  })
})
