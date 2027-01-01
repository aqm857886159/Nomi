// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { V4ConsentCard } from './AgentPanelV4Consent'
import { resetTelemetryStoreForTests } from '../../settings/telemetryStore'
import { hasSettledAgentConversation } from '../../onboarding/onboardingProgress'
import {
  canAskFirstAgentConsent,
  hasAskedAgentConsent,
  markChecklistStep,
  markFirstAgentTurnCompleted,
  notifyTelemetrySettingsChanged,
} from '../../onboarding/onboardingState'
import type { LaneWorkspaceProjection } from '../../../../electron/shared/agentLane/laneContracts'
import type { TelemetryChoice, TelemetrySettingsView } from '../../../../electron/shared/contracts/telemetry'

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({ t: (key: string) => key }),
  }
})

function makeView(overrides: Partial<TelemetrySettingsView> = {}): TelemetrySettingsView {
  return {
    schemaVersion: 1,
    enabled: true,
    endpointMode: 'nomi',
    consentedAt: null,
    installSessionId: null,
    contentEnabled: false,
    regionMode: 'cn',
    decidedAt: null,
    disclosedAt: null,
    migrationComplete: true,
    scopeVersion: 3,
    endpointConfigured: true,
    status: 'configured',
    ...overrides,
  }
}

function createBridge(initialView = makeView()) {
  let current = { ...initialView }
  const telemetryGet = vi.fn(async () => ({ ...current }))
  const telemetryMigrate = vi.fn(async () => ({ ...current }))
  const telemetryMarkDisclosed = vi.fn(async () => {
    current = { ...current, disclosedAt: current.disclosedAt ?? '2026-12-08T00:00:00.000Z' }
    return { ...current }
  })
  const telemetrySet = vi.fn(async (payload: TelemetryChoice) => {
    if ('enabled' in payload) {
      current = {
        ...current,
        enabled: payload.enabled,
        contentEnabled: payload.enabled && (payload.contentEnabled ?? current.contentEnabled),
        decidedAt: '2026-12-08T00:01:00.000Z',
        consentedAt: payload.enabled ? '2026-12-08T00:01:00.000Z' : null,
        scopeVersion: payload.enabled ? 3 : 1,
        status: payload.enabled ? 'configured' : 'disabled',
      }
    }
    return { ...current }
  })

  let onChangedListener: ((view: TelemetrySettingsView) => void) | null = null
  const telemetryOnChanged = vi.fn((listener: (view: TelemetrySettingsView) => void) => {
    onChangedListener = listener
    return () => { onChangedListener = null }
  })

  return {
    telemetryGet,
    telemetryMigrate,
    telemetryMarkDisclosed,
    telemetrySet,
    emitChanged: (view: TelemetrySettingsView) => {
      current = { ...view }
      onChangedListener?.({ ...current })
    },
    bridge: {
      settings: {
        telemetry: {
          get: telemetryGet,
          migrate: telemetryMigrate,
          markDisclosed: telemetryMarkDisclosed,
          set: telemetrySet,
          onChanged: telemetryOnChanged,
        },
      },
    },
  }
}

async function flushMicrotasks() {
  for (let i = 0; i < 6; i += 1) await Promise.resolve()
}

describe('V4ConsentCard 地区告知、老用户再告知与 UX-A4 时机', () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>
  let env: ReturnType<typeof createBridge>

  const setup = (initialView = makeView()) => {
    env = createBridge(initialView)
    ;(window as unknown as { nomiDesktop?: unknown }).nomiDesktop = env.bridge
  }

  const mount = async (props: { force?: 'cn' | 'opt-in' | 'scope' | 'us' | 'first'; wholeOnly?: boolean } = {}) => {
    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <V4ConsentCard {...props} />
        </MantineProvider>,
      )
      await flushMicrotasks()
    })
  }

  const consentNode = () => container.querySelector<HTMLElement>('[data-v4-block="consent"]')
  const acceptButton = () => container.querySelector<HTMLButtonElement>('[data-v4-consent-accept]')
  const declineButton = () => container.querySelector<HTMLButtonElement>('[data-v4-consent-decline]')
  const settingsButton = () => container.querySelector<HTMLButtonElement>('[data-v4-consent-settings]')
  const conversationCheckbox = () => container.querySelector<HTMLInputElement>('[data-v4-consent-conversation-checkbox]')

  beforeEach(() => {
    resetTelemetryStoreForTests()
    window.localStorage.clear()
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    }))
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    setup()
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    resetTelemetryStoreForTests()
    delete (window as unknown as { nomiDesktop?: unknown }).nomiDesktop
    container.remove()
    document.body.innerHTML = ''
    window.localStorage.clear()
    vi.unstubAllGlobals()
  })

  it('告知卡只露一截时不显示；比对话区还高时只看到下半截照样显示但不记，上下边都看过、露满 1 秒才记', async () => {
    let report: (top: number) => void = () => {}
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: (entries: unknown[]) => void) {
        // 卡高 330，对话区是 92..369（jsdom 里高度取 window.innerHeight）；传卡的上边在哪。
        report = (top) => {
          const from = Math.max(top, 92), to = Math.min(top + 330, 369)
          callback([{ boundingClientRect: { height: 330, top, bottom: top + 330 }, intersectionRect: { height: to - from, top: from, bottom: to } }])
        }
      }
      observe() {}
      disconnect() {}
    })
    vi.stubGlobal('innerHeight', 277)
    markChecklistStep('generated')
    await mount({ wholeOnly: true })

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const at = async (top: number, ms: number): Promise<void> => {
      await act(async () => { report(top); vi.advanceTimersByTime(ms) })
    }

    await at(300, 2000)
    expect(consentNode()?.className).toContain('invisible')
    expect(env.telemetryMarkDisclosed).not.toHaveBeenCalled()

    await at(27, 2000)
    expect(consentNode()?.className).not.toContain('invisible')
    expect(env.telemetryMarkDisclosed).not.toHaveBeenCalled()

    await at(100, 500) // 闪一下就滚走
    await at(300, 2000)
    expect(env.telemetryMarkDisclosed).not.toHaveBeenCalled()

    await at(100, 999)
    expect(env.telemetryMarkDisclosed).not.toHaveBeenCalled()
    await at(100, 1)
    expect(env.telemetryMarkDisclosed).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
  })

  it('新装空白项目在首次生成或首轮对话前不出现，也不解锁 markDisclosed', async () => {
    await mount()
    expect(canAskFirstAgentConsent()).toBe(false)
    expect(consentNode()).toBeNull()
    expect(env.telemetryMarkDisclosed).not.toHaveBeenCalled()
  })

  it('CN 默认开：首次生成后出现告知卡并调用 markDisclosed；对话默认不勾，点「知道了」保持关闭对话内容', async () => {
    await mount()
    expect(consentNode()).toBeNull()

    await act(async () => {
      markChecklistStep('generated')
      await flushMicrotasks()
    })

    expect(consentNode()?.getAttribute('data-v4-consent-mode')).toBe('cn')
    expect(env.telemetryMarkDisclosed).toHaveBeenCalledTimes(1)
    expect(declineButton()).toBeNull()
    expect(settingsButton()).not.toBeNull()
    expect(conversationCheckbox()?.checked).toBe(false)

    await act(async () => {
      acceptButton()!.click()
      await flushMicrotasks()
    })

    expect(hasAskedAgentConsent()).toBe(false)
    expect(window.localStorage.getItem('nomi:agent-consent-asked:v1')).toBeNull()
    expect(env.telemetrySet).toHaveBeenCalledWith({ enabled: true, contentEnabled: false })
    expect(consentNode()).toBeNull()
  })

  it('opt-in 地区（EU/UK/CH/KR/未知）：两个等大按钮「不用了 / 开启」，点「不用了」写入关闭且不启遥测', async () => {
    setup(makeView({ regionMode: 'opt-in', enabled: false, status: 'disabled' }))
    markFirstAgentTurnCompleted()

    await mount()
    expect(consentNode()?.getAttribute('data-v4-consent-mode')).toBe('opt-in')
    expect(conversationCheckbox()?.checked).toBe(false)

    await act(async () => {
      declineButton()!.click()
      await flushMicrotasks()
    })

    expect(hasAskedAgentConsent()).toBe(false)
    expect(window.localStorage.getItem('nomi:agent-consent-asked:v1')).toBeNull()
    expect(env.telemetrySet).toHaveBeenCalledWith({ enabled: false })
    expect(consentNode()).toBeNull()
  })

  it('opt-in 地区勾选对话内容后点「开启」，同时开启基础与对话内容', async () => {
    setup(makeView({ regionMode: 'opt-in', enabled: false, status: 'disabled' }))
    markFirstAgentTurnCompleted()

    await mount()
    await act(async () => {
      conversationCheckbox()!.click()
      await flushMicrotasks()
    })
    expect(conversationCheckbox()?.checked).toBe(true)

    await act(async () => {
      acceptButton()!.click()
      await flushMicrotasks()
    })

    expect(env.telemetrySet).toHaveBeenCalledWith({ enabled: true, contentEnabled: true })
    expect(consentNode()).toBeNull()
  })

  it('US 地区：默认开启基础与对话内容，卡上不画对话内容勾选框，点「知道了」保持开启', async () => {
    setup(makeView({ regionMode: 'us', enabled: true, contentEnabled: true }))
    markChecklistStep('generated')

    await mount()
    expect(consentNode()?.getAttribute('data-v4-consent-mode')).toBe('us')
    expect(conversationCheckbox()).toBeNull()

    await act(async () => {
      acceptButton()!.click()
      await flushMicrotasks()
    })
    expect(env.telemetrySet).toHaveBeenCalledWith({ enabled: true, contentEnabled: true })
  })

  it('0.24 明确关过数据反馈的老用户：保持关闭，升级后不再弹出告知卡', async () => {
    setup(makeView({
      enabled: false,
      contentEnabled: false,
      decidedAt: '2026-12-08T00:00:00.000Z',
      consentedAt: null,
      status: 'disabled',
    }))
    markChecklistStep('generated')
    markFirstAgentTurnCompleted()

    await mount()
    expect(consentNode()).toBeNull()
    expect(env.telemetryMarkDisclosed).not.toHaveBeenCalled()
  })

  it('0.24 同意过旧范围的老用户：立即显示 scope 再告知卡，不影响未勾时的原有范围', async () => {
    window.localStorage.setItem('nomi:agent-consent-asked:v1', 'asked')
    setup(makeView({
      enabled: true,
      contentEnabled: false,
      consentedAt: '2026-09-20T00:00:00.000Z',
      decidedAt: null,
      scopeVersion: 1,
    }))

    await mount()
    expect(consentNode()?.getAttribute('data-v4-consent-mode')).toBe('scope')
    expect(conversationCheckbox()?.checked).toBe(false)

    await act(async () => {
      acceptButton()!.click()
      await flushMicrotasks()
    })
    expect(env.telemetrySet).toHaveBeenCalledWith({ enabled: true, contentEnabled: false })
  })

  it('点「在设置里关闭」派发打开设置 › 通用 › 隐私与诊断的深链事件', async () => {
    markChecklistStep('generated')
    const events: CustomEvent[] = []
    const handler = (event: Event) => events.push(event as CustomEvent)
    window.addEventListener('nomi-open-settings', handler)
    try {
      await mount()
      await act(async () => {
        settingsButton()!.click()
        await flushMicrotasks()
      })
      expect(events[0]?.detail).toEqual({ tab: 'general', section: 'telemetry' })
    } finally {
      window.removeEventListener('nomi-open-settings', handler)
    }
  })

  it('保留 force="cn" / "us" / "opt-in" / "scope" / "first" 供设计实验室直接取景', async () => {
    for (const [input, expected] of [
      ['cn', 'cn'],
      ['us', 'us'],
      ['opt-in', 'opt-in'],
      ['scope', 'scope'],
      ['first', 'cn'],
    ] as const) {
      await mount({ force: input })
      expect(consentNode()?.getAttribute('data-v4-consent-mode')).toBe(expected)
    }
  })

  it('告知卡出现前（disclosedRef=false）用户在设置页关闭遥测，同步后读取 api.get() 最新状态而非旧迁移缓存，后续达成里程碑不再弹卡', async () => {
    await mount()
    expect(consentNode()).toBeNull()
    expect(env.telemetryMarkDisclosed).not.toHaveBeenCalled()

    // 用户在设置页主动关闭遥测并广播同步事件
    await act(async () => {
      await env.telemetrySet({ enabled: false })
      notifyTelemetrySettingsChanged()
      await flushMicrotasks()
    })

    // 之后完成首次生成里程碑：因主进程已记录 decidedAt，不应再弹卡或调用 markDisclosed
    await act(async () => {
      markChecklistStep('generated')
      await flushMicrotasks()
    })

    expect(consentNode()).toBeNull()
    expect(env.telemetryMarkDisclosed).not.toHaveBeenCalled()
  })

  it('IPC 读取失败时不弹卡、不调用 markDisclosed；主进程通过 onChanged 推送 ready 后立即响应', async () => {
    setup(makeView({ regionMode: 'cn', enabled: true }))
    env.telemetryGet.mockRejectedValueOnce(new Error('telemetry bridge down'))
    markChecklistStep('generated')

    await mount()
    expect(consentNode()).toBeNull()
    expect(env.telemetryMarkDisclosed).not.toHaveBeenCalled()

    await act(async () => {
      env.emitChanged(makeView({ regionMode: 'cn', enabled: true, disclosedAt: null, decidedAt: null }))
      await flushMicrotasks()
    })
    expect(consentNode()?.getAttribute('data-v4-consent-mode')).toBe('cn')
    expect(env.telemetryMarkDisclosed).toHaveBeenCalledTimes(1)
  })
})

describe('hasSettledAgentConversation', () => {
  const baseSnapshot = (overrides: Partial<LaneWorkspaceProjection> = {}): Pick<LaneWorkspaceProjection, 'lanes' | 'active'> => ({
    lanes: [{ laneName: 'main', sessionId: 's1', createdAt: 1, updatedAt: 1 }],
    active: {
      lane: 'main',
      parts: [],
      running: false,
      usage: {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        totalTokens: 0,
        cost: { state: 'unknown', reason: 'no-settled-turn' },
        context: { tokens: { state: 'unknown', reason: 'no-settled-turn' }, tidyAt: 80, tidyCost: 'nothing' },
        reasoningTokens: { state: 'unknown', reason: 'no-settled-turn' },
      },
      thinking: { supportedLevels: ['off'], level: 'off', canTurnOff: true },
      queues: [],
    },
    ...overrides,
  })

  function turnSnapshot(turn: Pick<LaneWorkspaceProjection['active'], 'running' | 'parts'>) {
    const snapshot = baseSnapshot()
    return { ...snapshot, active: { ...snapshot.active, ...turn } }
  }

  it('returns false for a blank single-lane project', () => {
    expect(hasSettledAgentConversation(baseSnapshot())).toBe(false)
  })

  it('returns false while an assistant turn is still running or streaming or interrupted', () => {
    const runningSnapshot = turnSnapshot({
      running: true,
      parts: [{ kind: 'assistant-text', sequence: 1, entrySeq: 1, contentIndex: 0, text: 'hello', streaming: true }],
    })
    expect(hasSettledAgentConversation(runningSnapshot)).toBe(false)

    const interruptedSnapshot = turnSnapshot({
      running: false,
      parts: [{ kind: 'assistant-text', sequence: 1, entryId: 'interrupted', entrySeq: 1, contentIndex: 0, text: 'partial', streaming: false, interrupted: true }],
    })
    expect(hasSettledAgentConversation(interruptedSnapshot)).toBe(false)
  })

  it('returns true once an assistant turn finishes cleanly or multiple historical threads exist', () => {
    const completedSnapshot = turnSnapshot({
      running: false,
      parts: [{ kind: 'assistant-text', sequence: 1, entryId: 'completed', entrySeq: 1, contentIndex: 0, text: 'Done.', streaming: false }],
    })
    expect(hasSettledAgentConversation(completedSnapshot)).toBe(true)

    const multiThreadSnapshot = baseSnapshot({
      lanes: [
        { laneName: 'main', sessionId: 's1', createdAt: 1, updatedAt: 1 },
        { laneName: 'thread-2', sessionId: 's2', createdAt: 2, updatedAt: 2 },
      ],
    })
    expect(hasSettledAgentConversation(multiThreadSnapshot)).toBe(true)
  })

  it('随包片子带来的对话不算他聊过；他自己开口得到回复就算', () => {
    const lanes = [{ laneName: '冬禾护手霜', sessionId: 's1', createdAt: 1, updatedAt: 1 }]
    const reply = (sequence: number) => ({ kind: 'assistant-text' as const, sequence, entryId: `a${sequence}`, entrySeq: sequence, contentIndex: 0, text: '好', streaming: false })
    const shipped = [1, 2, 3].map(reply)
    const film = baseSnapshot({ lanes })
    const opened = { ...film, active: { ...film.active, lane: '冬禾护手霜', parts: shipped } }
    expect(hasSettledAgentConversation(opened)).toBe(false)
    expect(hasSettledAgentConversation({ ...opened, active: { ...opened.active, parts: [...shipped, reply(4)] } })).toBe(true)

    const startedOwn = { lanes: [...lanes, { laneName: '新对话 2', sessionId: 's2', createdAt: 2, updatedAt: 2 }], active: { ...film.active, lane: '新对话 2' } }
    expect(hasSettledAgentConversation(startedOwn)).toBe(false)
    expect(hasSettledAgentConversation({ ...startedOwn, active: { ...startedOwn.active, parts: [reply(1)] } })).toBe(true)
  })
})
