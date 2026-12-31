import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { createReactTestRenderer } from '../../workbench/ai/v4/testReactRenderer'
import { useIntegrationHandoffs } from './useOnboardingDrawerCatalog'
import { IntegrationSelfCheckPanel } from './IntegrationSelfCheckPanel'

// Keep the real page shell and observe the design buttons' public props before Mantine styling.
vi.mock('../../design', () => ({
  DesignButton: 'button',
  IconActionButton: 'button',
  ICON_TIERS: { corner: { size: 14 }, tool: { size: 16 } },
}))

const handoff = {
  requestId: 'request-7', target: 'verification' as const, sessionId: 'session-7', revision: 2,
  ownerClientId: 'nomi', display: { origin: 'https://display.example' },
}
const ready = {
  revision: 2, stage: 'ready_to_certify',
  config: { name: 'Workflow', modelKey: ' workflow-1 ', baseUrl: ' http://localhost:8188/ ' },
}
const failed = { ...ready, revision: 3, stage: 'failed', blockingReason: { code: 'workflow_invalid' } }

type Host = { props: Record<string, unknown> }
const mounted: Array<() => void> = []
afterEach(() => {
  mounted.splice(0).forEach((close) => close())
  vi.unstubAllGlobals()
})

async function mount(load = async () => ready) {
  const ack = vi.fn(async (_id: string) => ({ ok: true }))
  const start = vi.fn(async (): Promise<typeof ready> => failed)
  const onBack = vi.fn()
  const onDone = vi.fn()
  const onboarding = { integrationSessionGet: load, integrationSessionStartSelfCheck: start, integrationHandoffAck: ack }
  vi.stubGlobal('window', { nomiDesktop: { onboarding } })
  const nodes: Host[] = []
  const renderer = createReactTestRenderer<Host>({
    createInstance(_type, props) {
      const node = { props }
      nodes.push(node)
      return node
    },
  })
  mounted.push(renderer.close)
  const flush = async () => {
    renderer.flushPassiveEffects()
    await new Promise((resolve) => setTimeout(resolve, 0))
    renderer.flushPassiveEffects()
  }
  renderer.render(<IntegrationSelfCheckPanel handoff={handoff} onBack={onBack} onDone={onDone} />)
  await flush()
  const find = (attr: string, value: unknown = true) => {
    const node = nodes.find((item) => item.props[attr] === value)
    expect(node, attr).toBeDefined()
    return node!.props
  }
  const click = async (attr: string) => {
    const button = find(attr)
    expect(button.disabled).toBe(false)
    const onClick = button.onClick as () => void
    onClick()
    await flush()
  }
  return { ack, start, onBack, onDone, find, click, flush }
}

const header = 'data-model-settings-back'
const back = 'data-self-check-back'
const startButton = 'data-self-check-start'

describe('integration self-check exit', () => {
  it('does not echo a transport error or offer an immediate second submission', async () => {
    const { find, click, start, onDone, ack } = await mount()
    start.mockRejectedValueOnce(new Error('DEMO_PRIVATE_FIELD_104'))
    await click(startButton)
    expect(find('role', 'alert').children).toBe(i18n.t('modelSetup.integrationSelfCheckUnknown'))
    expect(find(startButton).disabled).toBe(true)
    expect(find(back).disabled).toBe(false)
    expect(onDone).not.toHaveBeenCalled()
    expect(ack).not.toHaveBeenCalled()
  })

  it('offers both exits and an enabled Start in the ready page shell', async () => {
    const { find } = await mount()
    find('data-model-settings-page', 'selfCheck')
    expect(find(header)).toMatchObject({ disabled: false, 'aria-label': i18n.t('modelSetup.integrationSelfCheckBack') })
    expect(find(back)).toMatchObject({ disabled: false, variant: 'subtle' })
    expect(find(startButton)).toMatchObject({ disabled: false, variant: 'filled' })
  })

  it('keeps failure visible, stops stale retries and returns to the workflow only after ack', async () => {
    const { find, click, start, ack, onBack, onDone } = await mount()
    await click(startButton)
    expect(start).toHaveBeenCalledWith({ sessionId: handoff.sessionId, expectedRevision: 2 })
    expect(find('role', 'alert').children).toContain('workflow_invalid')
    expect(find(startButton).disabled).toBe(true)
    expect(find(back).variant).toBe('filled')
    expect(ack).not.toHaveBeenCalled()
    await click(back)
    expect(ack).toHaveBeenCalledExactlyOnceWith(handoff.requestId)
    expect(onBack).toHaveBeenCalledExactlyOnceWith({
      modelKey: 'workflow-1', baseUrl: 'http://localhost:8188/', requestId: handoff.requestId,
    })
    expect(onDone).not.toHaveBeenCalled()
  })

  it.each([header, back])('keeps both exits usable after a load error via %s', async (exit) => {
    const { find, click, ack, onBack } = await mount(async () => { throw new Error('unavailable') })
    expect(find('role', 'alert').children).toBe(i18n.t('modelSetup.integrationUnavailable'))
    expect(find(header).disabled).toBe(false)
    expect(find(back).disabled).toBe(false)
    expect(find(startButton).disabled).toBe(true)
    await click(exit)
    expect(ack).toHaveBeenCalledWith(handoff.requestId)
    expect(onBack).toHaveBeenCalledWith({ modelKey: undefined, baseUrl: handoff.display.origin, requestId: handoff.requestId })
  })

  it('stays on the page with a retryable alert when acknowledgement rejects', async () => {
    const { find, click, ack, onBack, onDone } = await mount()
    ack.mockRejectedValueOnce(new Error('IPC failed'))
    await click(header)
    expect(find('role', 'alert').children).toBe(i18n.t('modelSetup.integrationSelfCheckBackFailed'))
    expect(onBack).not.toHaveBeenCalled()
    expect(onDone).not.toHaveBeenCalled()
    expect(find(header).disabled).toBe(false)
    await click(back)
    expect(onBack).toHaveBeenCalledOnce()
  })

  it('allows exit if another subscriber already removed the request', async () => {
    const { click, ack, onBack, onDone } = await mount()
    ack.mockResolvedValueOnce({ ok: false })
    await click(header)
    expect(onBack).toHaveBeenCalledOnce()
    expect(onDone).not.toHaveBeenCalled()
  })

  it('locks both exits during a run and completes a successful check without navigating back', async () => {
    const { find, click, start, ack, onBack, onDone, flush } = await mount()
    let finish!: (value: typeof ready) => void
    start.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    await click(startButton)
    expect(find(header).disabled).toBe(true)
    expect(find(back).disabled).toBe(true)
    expect(find(startButton)).toMatchObject({ disabled: true, loading: true })
    expect(ack).not.toHaveBeenCalled()
    finish({ ...ready, stage: 'completed', revision: 3 })
    await flush()
    expect(ack).toHaveBeenCalledExactlyOnceWith(handoff.requestId)
    expect(onDone).toHaveBeenCalledOnce()
    expect(onBack).not.toHaveBeenCalled()
  })

  it('locks both exits while acknowledging, then unlocks them together', async () => {
    const { find, click, ack, onBack, flush } = await mount()
    let finish!: (value: { ok: boolean }) => void
    ack.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    await click(back)
    expect(find(header).disabled).toBe(true)
    expect(find(back)).toMatchObject({ disabled: true, loading: true })
    expect(find(startButton).disabled).toBe(true)
    expect(onBack).not.toHaveBeenCalled()
    finish({ ok: true })
    await flush()
    expect(find(header).disabled).toBe(false)
    expect(find(back).disabled).toBe(false)
    expect(onBack).toHaveBeenCalledOnce()
  })
})

describe('self-check handoff polling', () => {
  it('ignores a stale list that resolves after an acknowledgement refresh', async () => {
    let finishPoll!: (entries: typeof handoff[]) => void
    const pendingPoll = new Promise<typeof handoff[]>((resolve) => { finishPoll = resolve })
    const list = vi.fn(async (): Promise<typeof handoff[]> => [])
      .mockResolvedValueOnce([handoff])
      .mockReturnValueOnce(pendingPoll)
    let poll!: () => void
    let changed!: () => void
    const unsubscribe = vi.fn()
    vi.stubGlobal('window', {
      setInterval: (callback: () => void) => { poll = callback; return 1 },
      clearInterval: vi.fn(),
      nomiDesktop: { onboarding: {
        integrationHandoffList: list,
        integrationHandoffSubscribe: (callback: () => void) => { changed = callback; return unsubscribe },
      } },
    })
    const refresh = vi.fn()
    const openPage = vi.fn()
    let requests!: string[]
    function Drawer() {
      const { integrationHandoffs } = useIntegrationHandoffs(true, refresh, openPage)
      requests = integrationHandoffs.map((entry) => entry.requestId)
      return null
    }
    const renderer = createReactTestRenderer()
    mounted.push(renderer.close)
    renderer.render(<Drawer />)
    renderer.flushPassiveEffects()
    await Promise.resolve()
    renderer.flushPassiveEffects()
    expect(requests).toEqual([handoff.requestId])
    poll()
    changed()
    await Promise.resolve()
    renderer.flushPassiveEffects()
    expect(requests).toEqual([])
    finishPoll([handoff])
    await pendingPoll
    renderer.flushPassiveEffects()
    expect(requests).toEqual([])
    expect(list).toHaveBeenCalledTimes(3)
    expect(openPage).not.toHaveBeenCalled()
  })
})
