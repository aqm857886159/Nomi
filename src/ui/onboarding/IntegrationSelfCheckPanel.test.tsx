import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { createReactTestRenderer } from '../../workbench/ai/v4/testReactRenderer'
import { useIntegrationHandoffNavigation, useIntegrationHandoffs } from './useOnboardingDrawerCatalog'
import { createModelSettingsNavigation, currentModelSettingsPage } from './modelSettingsNavigation'
import { IntegrationSelfCheckPanel } from './IntegrationSelfCheckPanel'
import { COMFY_RECOVERY_REASONS } from '../../../electron/shared/integrationContract'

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
const workflow = { ...ready, id: handoff.sessionId, kind: 'comfyui-workflow', ownerClientId: 'nomi' }

type Host = { props: Record<string, unknown> }
const mounted: Array<() => void> = []
afterEach(() => {
  mounted.splice(0).forEach((close) => close())
  vi.unstubAllGlobals()
})

async function mount(load = async () => ready, requests: typeof handoff[] = [handoff]) {
  const ack = vi.fn(async (_id: string) => ({ ok: true }))
  const start = vi.fn(async (_payload?: Record<string, unknown>): Promise<unknown> => failed)
  const stop = vi.fn(async (): Promise<unknown> => ({ ...workflow, revision: 4, stage: 'cancelled' }))
  const onBack = vi.fn()
  const onDone = vi.fn()
  const onboarding = {
    integrationSessionGet: load, integrationSessionStartSelfCheck: start, integrationHandoffAck: ack,
    integrationSessionStopComfySelfCheck: stop,
    integrationHandoffList: async () => requests,
  }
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
  const shows = (text: string) => nodes.some((node) => node.props.children === text)
  const hasUsableAction = () => nodes.some(({ props }) => typeof props.onClick === 'function'
    && props.disabled !== true && [back, startButton, secondaryButton, 'data-self-check-view-previous'].some((attr) => props[attr] === true))
  const actionButtons = () => nodes.filter(({ props }) => [startButton, secondaryButton].some((attr) => props[attr] === true))
  return { ack, start, stop, onBack, onDone, find, click, flush, shows, hasUsableAction, actionButtons }
}

const header = 'data-model-settings-back'
const back = 'data-self-check-back'
const startButton = 'data-self-check-start'
const secondaryButton = 'data-self-check-secondary'

describe('integration self-check exit', () => {
  it('carries the saved connection and only an acknowledged ready revision when returning to edit', async () => {
    const saved = { ...workflow, config: { ...workflow.config, workflowVendorKey: 'comfyui-2', workflowBinding: {}, workflow: { bytes: 500 } } }
    const { onBack, ack, click } = await mount(async () => saved)
    await click(back)
    expect(onBack).toHaveBeenCalledWith(expect.objectContaining({
      workflowVendorKey: 'comfyui-2', resume: { sessionId: handoff.sessionId, revision: handoff.revision, name: 'Workflow', binding: {} },
    }))
    ack.mockResolvedValueOnce({ ok: false })
    await click(header)
    expect(onBack.mock.calls.at(-1)?.[0].resume).toBeUndefined()
  })

  it.each(['zh-CN', 'en'])('acknowledges real generation and possible cost before the ComfyUI action (%s)', async (language) => {
    const previous = i18n.language
    try {
      await i18n.changeLanguage(language)
      const { find, start, ack, shows } = await mount(async () => workflow)
      expect(shows(i18n.t('modelSetup.integrationWorkflowHint'))).toBe(true)
      expect(shows(i18n.t('modelSetup.integrationWorkflowScope'))).toBe(true)
      expect(shows(i18n.t('modelSetup.integrationSelfCheckHint'))).toBe(false)
      expect(find(startButton).disabled).toBe(false)
      expect(start).not.toHaveBeenCalled()
      expect(ack).not.toHaveBeenCalled()
    } finally {
      await i18n.changeLanguage(previous)
    }
  })

  it('never starts the newer workflow through a stale request and leaves Back available', async () => {
    const { find, ack, start, click } = await mount(async () => ({ ...workflow, revision: 3 }))
    expect(find(startButton).disabled).toBe(true)
    expect(find('role', 'alert').children).toBe(i18n.t('modelSetup.integrationUnavailable'))
    await click(back)
    expect(ack).toHaveBeenCalledExactlyOnceWith(handoff.requestId)
    expect(start).not.toHaveBeenCalled()
  })

  it('does not run or acknowledge a requeued copy after another subscriber has removed this request', async () => {
    const { find, ack, start, click } = await mount(async () => workflow, [{ ...handoff, requestId: 'replacement' }])
    await click(startButton)
    expect(start).not.toHaveBeenCalled()
    expect(ack).not.toHaveBeenCalled()
    expect(find(startButton).disabled).toBe(true)
    expect(find(back).disabled).toBe(false)
    expect(find('role', 'alert').children).toBe(i18n.t('modelSetup.integrationUnavailable'))
  })

  it.each(['cancelled', 'other', 'missing', 'completed'])('acknowledges only a matching finished workflow (%s)', async (state) => {
    const { find, ack, start, click, onDone } = await mount(async () => workflow)
    const result = { ...workflow, stage: state === 'cancelled' ? state : 'completed', revision: 4 }
    start.mockResolvedValueOnce(state === 'missing' ? null : state === 'other' ? { ...result, id: 'other' } : result)
    await click(startButton)
    expect(start).toHaveBeenCalledExactlyOnceWith({ sessionId: handoff.sessionId, expectedRevision: handoff.revision })
    if (state === 'completed') {
      expect(ack).toHaveBeenCalledExactlyOnceWith(handoff.requestId)
      expect(onDone).toHaveBeenCalledOnce()
    } else {
      expect(ack).not.toHaveBeenCalled()
      expect(onDone).not.toHaveBeenCalled()
      expect(find(startButton).disabled).toBe(true)
      expect(find(back).disabled).toBe(false)
      expect(state === 'cancelled' ? find('role', 'status').children : find('role', 'alert').children).toBeTruthy()
    }
  })

  it('offers both exits and an enabled Start in the ready page shell', async () => {
    const { find, shows } = await mount()
    expect(shows(i18n.t('modelSetup.integrationSelfCheckHint'))).toBe(true)
    expect(shows(i18n.t('modelSetup.integrationWorkflowHint'))).toBe(false)
    find('data-model-settings-page', 'selfCheck')
    expect(find(header)).toMatchObject({ disabled: false, 'aria-label': i18n.t('modelSetup.integrationSelfCheckBack') })
    expect(find(back)).toMatchObject({ disabled: false, variant: 'subtle' })
    expect(find(startButton)).toMatchObject({ disabled: false, variant: 'filled' })
  })

  it.each([
    ['comfy_certification_recovery_required', 'integrationComfyRetrieve'],
    ['comfy_previous_import_failed', 'integrationComfySaveAgain'],
  ])('only requests receipt recovery after a restarted self-check (%s)', async (code, label) => {
    const token = code === 'comfy_previous_import_failed' ? { comfyRecoveryToken: 'opaque-receipt' } : {}
    const paused = { ...workflow, revision: 3, blockingReason: { code }, ...token }
    const { start, click, shows } = await mount(async () => paused)
    expect(shows(i18n.t(`modelSetup.${label}`))).toBe(true)
    start.mockResolvedValueOnce(paused)
    await click(startButton)
    expect(start).toHaveBeenCalledExactlyOnceWith({
      sessionId: handoff.sessionId, expectedRevision: 3, recoverComfyOnly: true, ...token,
    })
  })

  it.each(COMFY_RECOVERY_REASONS)('offers a continue or retry button for %s except while running', async (code) => {
    const { actionButtons, click, start } = await mount(async () => ({
      ...workflow, blockingReason: { code }, previousComfyBaseUrl: 'http://127.0.0.1:8189', comfyRecoveryToken: 'current-offer',
    }))
    const buttons = actionButtons()
    expect(buttons.length).toBeGreaterThanOrEqual(1)
    expect(buttons.length).toBeLessThanOrEqual(2)
    if (code === 'comfy_previous_running') {
      expect(buttons).toHaveLength(1)
      expect(buttons[0].props.children).toBe(i18n.t('modelSetup.integrationComfyRetrieve'))
      await click(startButton)
      expect(start).toHaveBeenCalledExactlyOnceWith({
        sessionId: handoff.sessionId, expectedRevision: 2, recoverComfyOnly: true, comfyRecoveryToken: 'current-offer',
      })
      return
    }
    const continueLabels = new Set<string>([
      String(i18n.t('modelSetup.integrationSelfCheckAction')),
      String(i18n.t('modelSetup.integrationComfyConfirmLocalRetry')),
      String(i18n.t('modelSetup.integrationComfyConfirmRetry')),
    ])
    const forward = buttons.find(({ props }) => continueLabels.has(String(props.children)))
    expect(forward, `${code} must expose a continue or retry button`).toBeDefined()
    expect(forward!.props.disabled).toBe(false)
    await click(forward!.props[secondaryButton] === true ? secondaryButton : startButton)
    expect(start).toHaveBeenCalledOnce()
    expect(start.mock.calls[0][0]).not.toMatchObject({ recoverComfyOnly: true })
  })

  it('enables Start once the original result is accounted for', async () => {
    const { find, click, start } = await mount(async () => ({
      ...workflow, blockingReason: { code: 'comfy_previous_finished' },
    }))
    expect(find(startButton).children).toBe(i18n.t('modelSetup.integrationSelfCheckAction'))
    await click(startButton)
    expect(start).toHaveBeenCalledExactlyOnceWith({ sessionId: handoff.sessionId, expectedRevision: 2 })
  })

  it('offers a retry without another charge warning when the workflow is proven local', async () => {
    const { find, click, start } = await mount(async () => ({
      ...workflow, blockingReason: { code: 'comfy_previous_not_found_local' }, comfyRecoveryToken: 'current-offer',
    }))
    expect(find(startButton).children).toBe(i18n.t('modelSetup.integrationComfyConfirmLocalRetry'))
    await click(startButton)
    expect(start).toHaveBeenCalledExactlyOnceWith({
      sessionId: handoff.sessionId, expectedRevision: 2, confirmComfyRetry: true, comfyRecoveryToken: 'current-offer',
    })
  })

  it('opens the original ComfyUI after the connection address changes', async () => {
    const previousComfyBaseUrl = 'http://127.0.0.1:8189'
    const { find, shows, start } = await mount(async () => ({
      ...workflow, revision: 3, blockingReason: { code: 'comfy_previous_connection_changed' }, previousComfyBaseUrl,
    }))
    const open = vi.fn()
    window.open = open
    expect(shows(i18n.t('modelSetup.integrationComfyPreviousConnectionUnknown'))).toBe(true)
    expect(shows(i18n.t('modelSetup.integrationComfySaveAgain'))).toBe(false)
    const view = find('data-self-check-view-previous')
    const label = i18n.t('modelSetup.integrationComfyOpenResults')
    expect(view).toMatchObject({ 'aria-label': label, title: label })
    const openPrevious = view.onClick as () => void
    openPrevious()
    expect(open).toHaveBeenCalledExactlyOnceWith(previousComfyBaseUrl, '_blank', 'noopener')
    expect(start).not.toHaveBeenCalled()
  })

  it('distinguishes a completed unsaved result from a task whose outcome was never seen', async () => {
    const { find, shows, click, start } = await mount(async () => ({
      ...workflow, previousResultCompleted: true, comfyRecoveryToken: 'confirmed-miss', comfyRetryBilling: 'local',
      blockingReason: { code: 'comfy_previous_result_unavailable' },
    }))
    expect(shows(i18n.t('modelSetup.integrationComfyCompletedMissing'))).toBe(true)
    expect(find(startButton).children).toBe(i18n.t('modelSetup.integrationComfySaveAgain'))
    expect(find(secondaryButton).children).toBe(i18n.t('modelSetup.integrationComfyConfirmLocalRetry'))
    expect(find('data-self-check-view-previous').onClick).toBeTypeOf('function')
    await click(secondaryButton)
    expect(start).toHaveBeenCalledExactlyOnceWith({
      sessionId: handoff.sessionId, expectedRevision: 2, confirmComfyRetry: true, comfyRecoveryToken: 'confirmed-miss',
    })
  })

  it('shows the saved success when reopened after session recovery', async () => {
    const { shows, start } = await mount(async () => ({ ...workflow, revision: 3, stage: 'completed' }))
    expect(shows(i18n.t('modelSetup.integrationComfyRecovered'))).toBe(true)
    expect(start).not.toHaveBeenCalled()
  })

  it('can stop the original self-check when reopened while it is running', async () => {
    const { click, stop, start, ack, shows } = await mount(async () => ({ ...workflow, revision: 3, stage: 'certifying' }))
    expect(shows(i18n.t('modelSetup.integrationWorkflowRunning'))).toBe(true)
    await click('data-self-check-stop')
    expect(stop).toHaveBeenCalledExactlyOnceWith(handoff.sessionId)
    expect(start).not.toHaveBeenCalled()
    expect(ack).not.toHaveBeenCalled()
    expect(shows(i18n.t('modelSetup.integrationComfyStopped'))).toBe(true)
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
  it('opens only the prepared request, including after an ACK and resubmission of the same revision', () => {
    const first = { ...handoff, requestId: 'first', sessionId: 'session-a' }
    const prior = { ...handoff, requestId: 'retired' }
    const target = { vendorKey: 'comfyui-2', modelKey: 'film-b', handoff }
    let controls!: ReturnType<typeof useIntegrationHandoffNavigation>
    let homeRequest = 0
    const reload = vi.fn(async () => undefined)
    function Drawer({ requests }: { requests: typeof handoff[] }) {
      const [nav, setNavigation] = React.useState(() => createModelSettingsNavigation({ type: 'connection', vendorKey: 'comfyui' }))
      controls = useIntegrationHandoffNavigation({
        page: currentModelSettingsPage(nav), homeRequest, integrationHandoffs: requests, setNavigation, reloadIntegrationHandoffs: reload,
      })
      return null
    }
    const renderer = createReactTestRenderer()
    mounted.push(renderer.close)
    const show = (...requests: typeof handoff[]) => {
      renderer.render(<Drawer requests={requests} />)
      renderer.flushPassiveEffects()
      return controls.verificationHandoff?.requestId
    }
    expect(show(first, prior)).toBe(first.requestId)
    controls.openVerificationHandoff(target)
    expect(show(first, prior)).toBeUndefined()
    expect(show(first, prior, handoff)).toBe(handoff.requestId)
    homeRequest++
    expect(show(first, handoff)).toBe(handoff.requestId)
    expect(show(first, { ...handoff, revision: 3 })).toBeUndefined()
    expect(show(first)).toBeUndefined()
    homeRequest++
    expect(show(first)).toBe(first.requestId)
  })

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
