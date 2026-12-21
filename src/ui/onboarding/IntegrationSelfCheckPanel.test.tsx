/**
 * 自检失败回退的行为测试：失败后必须有「返回修改设置」，
 * 它要撤掉 handoff 并把 modelKey 交回抽屉层，而不是把用户钉在自检屏。
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createReactTestRenderer } from '../../workbench/ai/v4/testReactRenderer'

const seen = vi.hoisted(() => ({
  get: vi.fn(),
  ack: vi.fn(),
  start: vi.fn(),
  onBack: vi.fn(),
  onDone: vi.fn(),
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'zh-CN', resolvedLanguage: 'zh-CN' } }),
}))
vi.mock('../../vendor/tablerIcons', () => ({ IconAlertTriangle: () => null }))
vi.mock('../../design', () => ({
  DesignButton: (props: React.ButtonHTMLAttributes<HTMLButtonElement>) => <button {...props} />,
  ICON_TIERS: { corner: { size: 13, stroke: 1.8 } },
}))

import { IntegrationSelfCheckPanel, type IntegrationVerificationHandoff } from './IntegrationSelfCheckPanel'

const handoff: IntegrationVerificationHandoff = {
  requestId: 'req-1',
  target: 'verification',
  sessionId: 'session-1',
  revision: 1,
  ownerClientId: 'nomi',
  display: { name: '本地 ComfyUI 工作流' },
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('IntegrationSelfCheckPanel: failed local ComfyUI self-check can go back', () => {
  let renderer: ReturnType<typeof createReactTestRenderer>
  const buttons = new Map<string, () => void>()
  const settle = async () => {
    for (let index = 0; index < 4; index += 1) {
      await tick()
      renderer.flushPassiveEffects()
    }
  }

  beforeEach(() => {
    buttons.clear()
    seen.get.mockReset().mockResolvedValue({
      revision: 1,
      config: { name: '本地 ComfyUI 工作流', modelKey: 'h3-dualpass' },
      selections: [{ modelKey: 'h3-dualpass' }],
    })
    seen.ack.mockReset().mockResolvedValue({ ok: true })
    seen.start.mockReset()
    seen.onBack.mockReset()
    seen.onDone.mockReset()
    vi.stubGlobal('window', {
      nomiDesktop: {
        onboarding: {
          integrationSessionGet: seen.get,
          integrationHandoffAck: seen.ack,
          integrationSessionStartSelfCheck: seen.start,
        },
      },
    })
    renderer = createReactTestRenderer({
      createInstance: (type, props) => {
        if (type === 'button') {
          const key = props['data-self-check-back']
            ? 'back'
            : props['data-self-check-start']
              ? 'start'
              : null
          if (key && typeof props.onClick === 'function') buttons.set(key, props.onClick as () => void)
        }
        return { props }
      },
      commitUpdate: (_instance, props) => {
        if (!props || typeof props.onClick !== 'function') return
        const key = props['data-self-check-back']
          ? 'back'
          : props['data-self-check-start']
            ? 'start'
            : null
        if (key) buttons.set(key, props.onClick as () => void)
      },
    })
  })

  afterEach(() => {
    renderer.close()
    vi.unstubAllGlobals()
  })

  it('offers a back action that clears the handoff and returns the workflow model key', async () => {
    renderer.render(<IntegrationSelfCheckPanel handoff={handoff} onDone={seen.onDone} onBack={seen.onBack} />)
    await settle()

    expect(buttons.has('start')).toBe(true)
    expect(buttons.has('back')).toBe(true)

    const back = buttons.get('back') as unknown as () => Promise<void>
    await back()
    await settle()

    expect(seen.ack).toHaveBeenCalledWith('req-1')
    expect(seen.onBack).toHaveBeenCalledWith('h3-dualpass')
    expect(seen.onDone).not.toHaveBeenCalled()
  })
})
