import { describe, expect, it } from 'vitest'
import type { ChipModel } from './ModelChipGroups'
import { connectionHomeStatus } from './modelSettingsHomeState'

// D-1117-delete-verification：一条连接显示成什么，只转交展示投影（单个模型的五档在 electron/shared/modelStatusPresentation.test.ts）。
const model = (patch: Partial<ChipModel> = {}): ChipModel => ({
  vendorKey: 'future-api',
  modelKey: 'future-video-v1',
  labelZh: 'Future Video',
  kind: 'video',
  enabled: true,
  ...patch,
})

describe('model settings home status', () => {
  it('usable is 可使用 with a green dot, whatever the old verification records said', () => {
    const ready = model({ availability: { usable: true }, meta: { adapter: { state: 'failed' } } })
    expect(connectionHomeStatus({ models: [ready] })).toMatchObject({ state: 'ready', count: 1 })
  })

  it('a connection whose only model has a running format task shows 配置中', () => {
    const configuring = model({ availability: { usable: false, reason: 'model_unpublished' }, formatInProgress: true })
    expect(connectionHomeStatus({ models: [configuring] })).toMatchObject({ state: 'configuring', count: 1 })
  })

  it('a connection without a key is 待接入 without a count', () => {
    expect(connectionHomeStatus({ keyMissing: true, models: [model({ availability: { usable: true } })] }))
      .toEqual({ state: 'notConnected', tone: 'neutral', labelKey: 'onboardingProviders.modelStatus.notConnected' })
  })
})
