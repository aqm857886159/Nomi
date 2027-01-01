import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ previous: { lastExit: 'unknown', stage: null as string | null }, sent: [] as Array<{ eventName: string; props: unknown }> }))
vi.mock('electron', () => ({ app: { getVersion: () => '0.26.0' } }))
vi.mock('./telemetryOutbox', () => ({ recordTelemetryEvent: (event: { eventName: string; props: unknown }) => { h.sent.push(event) } }))
vi.mock('./taskSettlement', () => ({ recordTaskSettlement: () => {} }))
vi.mock('../desktopLocale', () => ({ getDesktopLocale: () => 'zh-CN' }))
vi.mock('./telemetrySettings', () => ({ readTelemetrySettings: () => ({ enabled: true }), readInstallAgeBucket: () => 'd1-7' }))
vi.mock('./sessionExit', () => ({ settleAppSessionExit: () => h.previous }))

import { recordAppStarted } from './telemetryLifecycle'

const stages = () => h.sent.filter((event) => event.eventName === 'app.previous_exit').map((event) => event.props)

describe('上一次停在启动的哪一步，什么时候发', () => {
  beforeEach(() => { h.sent.length = 0 })

  it('上一次没好好结束 → 另发一条，只带步子；app.started 格子不变', () => {
    h.previous = { lastExit: 'abnormal', stage: 'window-blank' }
    recordAppStarted()
    expect(stages()).toEqual([{ stage: 'window-blank' }])
    expect(h.sent.find((event) => event.eventName === 'app.started')?.props).not.toHaveProperty('stage')
  })

  it.each([['clean', 'first-frame'], ['unknown', null], ['abnormal', null]])('%s / %s → 不发', (lastExit, stage) => {
    h.previous = { lastExit: lastExit as string, stage }
    recordAppStarted()
    expect(stages()).toEqual([])
  })
})
