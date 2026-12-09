// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TelemetrySection } from './TelemetrySection'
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
    delete (window as unknown as { nomiDesktop?: unknown }).nomiDesktop
    container.remove()
    document.body.innerHTML = ''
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
})
