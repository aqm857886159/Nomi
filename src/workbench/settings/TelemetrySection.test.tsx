// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TelemetrySection } from './TelemetrySection'
import { resetTelemetryStoreForTests } from './telemetryStore'
import { TELEMETRY_SETTINGS_SYNC_EVENT } from '../onboarding/onboardingState'
import type { TelemetryChoice, TelemetrySettingsView, TelemetrySummary } from '../../../electron/shared/contracts/telemetry'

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
    disclosedAt: '2026-12-08T00:00:00.000Z',
    migrationComplete: true,
    scopeVersion: 3,
    endpointConfigured: true,
    status: 'configured',
    ...overrides,
  }
}

function createBridge(initialView = makeView()) {
  let current = { ...initialView }
  const summaryData: TelemetrySummary = {
    pending: [{ eventName: 'app.started', timestamp: '2026-12-08T00:00:00.000Z' }],
    sent: [],
    pendingCount: 1,
    sentCount: 0,
    failedCount: 0,
    endpointConfigured: true,
  }
  const set = vi.fn(async (payload: TelemetryChoice) => {
    if ('enabled' in payload) {
      current = {
        ...current,
        enabled: payload.enabled,
        contentEnabled: payload.enabled && (payload.contentEnabled ?? current.contentEnabled),
        decidedAt: '2026-12-08T00:01:00.000Z',
        scopeVersion: payload.enabled ? 3 : 1,
        status: payload.enabled ? 'configured' : 'disabled',
      }
    }
    return { ...current }
  })
  const summary = vi.fn(async () => ({ ...summaryData }))
  const deleteAll = vi.fn(async () => {
    summaryData.pending = []
    summaryData.pendingCount = 0
    return { deletedCount: 1 }
  })

  return {
    set,
    summary,
    deleteAll,
    bridge: {
      settings: {
        telemetry: {
          get: vi.fn(async () => ({ ...current })),
          migrate: vi.fn(async () => ({ ...current })),
          markDisclosed: vi.fn(async () => ({ ...current })),
          set,
          summary,
          deleteAll,
        },
      },
    },
  }
}

async function flushMicrotasks() {
  for (let i = 0; i < 6; i += 1) await Promise.resolve()
}

describe('TelemetrySection 双开关、告知清单与现有功能保留', () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>
  let env: ReturnType<typeof createBridge>

  beforeEach(() => {
    resetTelemetryStoreForTests()
    window.localStorage.clear()
    env = createBridge()
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    }))
    ;(window as unknown as { nomiDesktop?: unknown }).nomiDesktop = env.bridge
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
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

  it('关掉基础使用数据开关时，Agent 对话内容一并关闭并置灰，打开后恢复可切换', async () => {
    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <TelemetrySection />
        </MantineProvider>,
      )
      await flushMicrotasks()
    })

    const basicInput = () => container.querySelector<HTMLInputElement>('input[aria-label="settings.general.telemetry.basicLabel"]')!
    const conversationInput = () => container.querySelector<HTMLInputElement>('input[aria-label="settings.general.telemetry.conversationLabel"]')!

    expect(basicInput().checked).toBe(true)
    expect(conversationInput().checked).toBe(false)
    expect(conversationInput().disabled).toBe(false)

    // 开启对话内容开关
    await act(async () => {
      conversationInput().click()
      await flushMicrotasks()
    })
    expect(env.set).toHaveBeenCalledWith({ enabled: true, contentEnabled: true })
    expect(conversationInput().checked).toBe(true)

    // 关掉基础使用数据开关 → 对话内容随之关闭并置灰
    await act(async () => {
      basicInput().click()
      await flushMicrotasks()
    })
    expect(env.set).toHaveBeenCalledWith({ enabled: false })
    expect(basicInput().checked).toBe(false)
    expect(conversationInput().checked).toBe(false)
    expect(conversationInput().disabled).toBe(true)

    // 四行披露清单与保留动作存在
    expect(container.querySelector('[data-telemetry-disclosures-slot="ready"]')).not.toBeNull()
    expect(container.querySelector('[data-telemetry-detail]')).not.toBeNull()
    expect(container.querySelector('[data-telemetry-summary]')).not.toBeNull()
  })

  it('迁移结果是 enabled:true，删除全部后主进程变成 disabled，refresh 后两个开关显示必须是 disabled', async () => {
    env = createBridge(makeView({ enabled: true, contentEnabled: true, status: 'configured' }))
    let mainCurrent = makeView({ enabled: true, contentEnabled: true, status: 'configured' })
    env.bridge.settings.telemetry.get = vi.fn(async () => ({ ...mainCurrent }))
    env.bridge.settings.telemetry.migrate = vi.fn(async () => makeView({ enabled: true, contentEnabled: true, status: 'configured' }))
    const baseDeleteAll = env.bridge.settings.telemetry.deleteAll
    env.bridge.settings.telemetry.deleteAll = vi.fn(async () => {
      const result = await baseDeleteAll()
      mainCurrent = makeView({
        enabled: false,
        contentEnabled: false,
        decidedAt: '2026-12-08T00:02:00.000Z',
        scopeVersion: 1,
        status: 'disabled',
      })
      return result
    })
    ;(window as unknown as { nomiDesktop?: unknown }).nomiDesktop = env.bridge

    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <TelemetrySection />
        </MantineProvider>,
      )
      await flushMicrotasks()
    })

    const basicInput = () => container.querySelector<HTMLInputElement>('input[aria-label="settings.general.telemetry.basicLabel"]')!
    const conversationInput = () => container.querySelector<HTMLInputElement>('input[aria-label="settings.general.telemetry.conversationLabel"]')!
    expect(basicInput().checked).toBe(true)
    expect(conversationInput().checked).toBe(true)

    // 点「删除全部」→ 确认「删除全部」
    const findDeleteTriggers = () =>
      Array.from(container.querySelectorAll<HTMLButtonElement>('button')).filter(
        (btn) => btn.textContent?.includes('settings.general.telemetry.deleteAll'),
      )
    await act(async () => {
      findDeleteTriggers()[0]!.click()
      await flushMicrotasks()
    })
    const confirmBox = container.querySelector('[data-telemetry-delete-confirm]')!
    expect(confirmBox).not.toBeNull()
    const confirmDeleteBtn = Array.from(confirmBox.querySelectorAll<HTMLButtonElement>('button')).find(
      (btn) => btn.textContent?.includes('settings.general.telemetry.deleteAll'),
    )!
    await act(async () => {
      confirmDeleteBtn.click()
      await flushMicrotasks()
    })

    expect(env.bridge.settings.telemetry.deleteAll).toHaveBeenCalledTimes(1)
    expect(basicInput().checked).toBe(false)
    expect(conversationInput().checked).toBe(false)
    expect(conversationInput().disabled).toBe(true)
    expect(container.querySelector('[data-settings-section="telemetry"]')?.getAttribute('data-telemetry-state')).toBe('disabled')
  })

  it('opt-in 地区启动迁移为 disabled，用户开启后点「删除全部」，refresh 后开关保持与主进程一致的开启态，不会被旧迁移缓存打回关闭', async () => {
    env = createBridge(makeView({ regionMode: 'opt-in', enabled: false, contentEnabled: false, status: 'disabled' }))
    ;(window as unknown as { nomiDesktop?: unknown }).nomiDesktop = env.bridge

    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <TelemetrySection />
        </MantineProvider>,
      )
      await flushMicrotasks()
    })

    const basicInput = () => container.querySelector<HTMLInputElement>('input[aria-label="settings.general.telemetry.basicLabel"]')!
    expect(basicInput().checked).toBe(false)

    await act(async () => {
      basicInput().click()
      await flushMicrotasks()
    })
    expect(basicInput().checked).toBe(true)

    const deleteTrigger = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
      (btn) => btn.textContent?.includes('settings.general.telemetry.deleteAll'),
    )!
    await act(async () => {
      deleteTrigger.click()
      await flushMicrotasks()
    })
    const confirmDeleteBtn = Array.from(
      container.querySelector('[data-telemetry-delete-confirm]')!.querySelectorAll<HTMLButtonElement>('button'),
    ).find((btn) => btn.textContent?.includes('settings.general.telemetry.deleteAll'))!
    await act(async () => {
      confirmDeleteBtn.click()
      await flushMicrotasks()
    })

    expect(basicInput().checked).toBe(true)
  })

  it('冷启动加载态显示 statusLoading（非 statusDisabled），IPC 失败显示 unavailable 与重试钮并可点击恢复', async () => {
    let resolveGet!: (v: TelemetrySettingsView) => void
    env = createBridge(makeView({ enabled: true, status: 'configured' }))
    env.bridge.settings.telemetry.get = vi.fn(() => new Promise<TelemetrySettingsView>((resolve) => { resolveGet = resolve }))
    ;(window as unknown as { nomiDesktop?: unknown }).nomiDesktop = env.bridge

    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <TelemetrySection />
        </MantineProvider>,
      )
      await Promise.resolve()
    })

    const section = () => container.querySelector('[data-settings-section="telemetry"]')!
    expect(section().getAttribute('data-telemetry-state')).toBe('loading')
    expect(container.textContent).toContain('settings.general.telemetry.statusLoading')
    expect(container.textContent).not.toContain('settings.general.telemetry.statusDisabled')

    // 完成首次读取后再测失败 → unavailable + retry 恢复
    await act(async () => {
      resolveGet(makeView({ enabled: true, status: 'configured' }))
      await flushMicrotasks()
    })
    expect(section().getAttribute('data-telemetry-state')).toBe('configured')

    // 全新挂载遇 IPC 失败：必须进入 unavailable（绝不折叠成 disabled），点重试恢复 ready
    await act(async () => root.unmount())
    resetTelemetryStoreForTests()
    env = createBridge(makeView({ enabled: true, status: 'configured' }))
    env.bridge.settings.telemetry.get = vi.fn()
      .mockRejectedValueOnce(new Error('telemetry ipc down'))
      .mockResolvedValue(makeView({ enabled: true, status: 'configured' }))
    ;(window as unknown as { nomiDesktop?: unknown }).nomiDesktop = env.bridge
    root = createRoot(container)

    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <TelemetrySection />
        </MantineProvider>,
      )
      await flushMicrotasks()
    })

    expect(section().getAttribute('data-telemetry-state')).toBe('unavailable')
    expect(container.querySelector('[data-telemetry-error="true"]')).not.toBeNull()
    expect(container.textContent).toContain('settings.general.telemetry.statusUnavailable')
    expect(container.textContent).not.toContain('settings.general.telemetry.statusDisabled')
    const retryBtn = container.querySelector<HTMLButtonElement>('[data-telemetry-retry="true"]')
    expect(retryBtn).not.toBeNull()

    await act(async () => {
      retryBtn!.click()
      await flushMicrotasks()
    })

    expect(section().getAttribute('data-telemetry-state')).toBe('configured')
    expect(container.querySelector('[data-telemetry-error="true"]')).toBeNull()
  })

  it('removeAll 广播 TELEMETRY_SETTINGS_SYNC_EVENT，且 confirmScope 不再双写 localStorage', async () => {
    env = createBridge(makeView({ enabled: true, contentEnabled: false, scopeVersion: 1, decidedAt: null, status: 'configured' }))
    ;(window as unknown as { nomiDesktop?: unknown }).nomiDesktop = env.bridge

    const syncEvents: Event[] = []
    const onSync = (event: Event) => syncEvents.push(event)
    window.addEventListener(TELEMETRY_SETTINGS_SYNC_EVENT, onSync)
    try {
      await act(async () => {
        root.render(
          <MantineProvider env="test">
            <TelemetrySection />
          </MantineProvider>,
        )
        await flushMicrotasks()
      })

      // 确认 scope 更新：仅写主进程，不写 legacy localStorage key
      const scopeBtn = container.querySelector('[data-telemetry-scope-notice] button') as HTMLButtonElement
      expect(scopeBtn).not.toBeNull()
      await act(async () => {
        scopeBtn.click()
        await flushMicrotasks()
      })
      expect(window.localStorage.getItem('nomi:agent-consent-scope-asked:v2')).toBeNull()

      // 点击删除全部并确认：必须派发 TELEMETRY_SETTINGS_SYNC_EVENT
      syncEvents.length = 0
      const deleteTrigger = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
        (btn) => btn.textContent?.includes('settings.general.telemetry.deleteAll'),
      )!
      await act(async () => {
        deleteTrigger.click()
        await flushMicrotasks()
      })
      const confirmDeleteBtn = Array.from(
        container.querySelector('[data-telemetry-delete-confirm]')!.querySelectorAll<HTMLButtonElement>('button'),
      ).find((btn) => btn.textContent?.includes('settings.general.telemetry.deleteAll'))!
      await act(async () => {
        confirmDeleteBtn.click()
        await flushMicrotasks()
      })

      expect(syncEvents.length).toBeGreaterThanOrEqual(1)
    } finally {
      window.removeEventListener(TELEMETRY_SETTINGS_SYNC_EVENT, onSync)
    }
  })
})
