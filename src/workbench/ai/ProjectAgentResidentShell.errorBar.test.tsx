import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../i18n'
import i18n from '../../i18n'
import { zhAgentLaneError } from '../../i18n/locales/agentLaneError'
import { createReactTestRenderer } from './v4/testReactRenderer'
import type { LaneWorkspaceProjection } from '../../../electron/shared/agentLane/laneContracts'
import type { LaneClient } from './lane/laneClient'

const hoisted = vi.hoisted(() => {
  const say = vi.fn<LaneClient['say']>()
  const createLane = vi.fn<LaneClient['createLane']>(async () => ({ ok: true }) as Awaited<ReturnType<LaneClient['createLane']>>)
  const openFeedbackFor = vi.fn()
  const withProjectAction = vi.fn((run: (project: { binding: { projectId: string } }) => unknown) =>
    run({ binding: { projectId: 'proj-feedback-1' } }))
  let activeParts: LaneWorkspaceProjection['active']['parts'] = []
  const workspace: LaneWorkspaceProjection = {
    workspaceId: 'workspace-a',
    lanes: [{ laneName: 'main', sessionId: 'session-main', createdAt: 1, updatedAt: 1 }],
    active: {
      lane: 'main',
      running: false,
      get parts() { return activeParts },
      queues: [],
      usage: {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        totalTokens: 0,
        context: { tokens: { state: 'unknown', reason: 'no-settled-turn' }, tidyAt: 80, tidyCost: 'nothing' },
        reasoningTokens: { state: 'unknown', reason: 'no-settled-turn' },
        cost: { state: 'unknown', reason: 'no-settled-turn' },
      },
      thinking: { level: 'off', supportedLevels: ['off'], canTurnOff: true },
      history: { hasMore: false },
    },
  }
  const owner = {
    subscriptionId: 'workspace-a',
    binding: { projectId: 'proj-feedback-1', immutableProjectUuid: 'uuid-feedback-1', projectGeneration: 1 },
  }
  const storeState = {
    projectAgentDockCollapsed: false,
    setProjectAgentDockCollapsed: vi.fn(),
    projectAgentDraft: '帮我做一个镜头',
    setProjectAgentDraft: vi.fn(),
    projectAgentDraftRevision: 0,
    projectAgentDraftDisplayText: null as string | null,
    projectAgentDraftIntent: null,
    projectAgentAdmissionId: null as string | null,
    projectAgentAttachments: [] as unknown[],
    setProjectAgentAttachments: vi.fn(),
    projectAgentReferences: [] as unknown[],
    projectAgentRecoveredDrafts: [] as unknown[],
    creationActiveSkill: null,
    setCreationActiveSkill: vi.fn(),
    selectedLibraryPrompt: null,
    setSelectedLibraryPrompt: vi.fn(),
    projectAgentApprovalPolicy: { mode: 'request' as const },
    setProjectAgentApprovalPolicy: vi.fn(),
    setStoryboardPlannerLauncher: vi.fn(),
    setRemakeLauncher: vi.fn(),
    beginStoryboardWriting: vi.fn(),
    endStoryboardWriting: vi.fn(),
    timeline: { fps: 30, tracks: [] },
    activeDocumentId: 'doc-1',
    storyboardDesignsByDocumentId: {},
    activeStoryboardId: null,
    workbenchDocuments: [{ id: 'doc-1', title: 'Doc', updatedAt: 1, contentJson: { type: 'doc', content: [] } }],
    creationAiModeId: 'default',
    setWorkspaceMode: vi.fn(),
  }
  // 下一步卡：项目里放了几张图，挂附件时照真的那样写进 store。
  const projectImages: { assetId: string }[] = []
  let capturedNextStep: React.ReactNode = null
  const addAsset = vi.fn(async (asset: { id: string; name: string }) => {
    storeState.projectAgentAttachments = [...storeState.projectAgentAttachments, {
      id: asset.id, fileName: asset.name, status: 'ready', kind: 'image', contentType: 'image/png', sizeBytes: 1,
      assetId: asset.id, contentHash: `hash-${asset.id}`, version: 1, url: `nomi-local://${asset.id}`,
    }]
    return { url: `nomi-local://${asset.id}` }
  })
  let capturedSubmit: ((choice?: 'primary' | 'secondary') => void) | undefined
  type FlowHandlers = { onErrorAction?: (index: number) => void; onNewThread?: (index: number) => void }
  let capturedFlowHandlers: FlowHandlers | undefined
  let capturedFlow: Array<Record<string, unknown>> = []
  let capturedPanelHeight: number | undefined
  let capturedHasErrorBanner = false
  let renderErrorBanner = true
  const textModel = { connected: true }
  let capturedTail: React.ReactNode = null
  let mockConnectionFailure: { ok: false; code: string; diagnostic: string } | null = null
  return {
    say,
    createLane,
    projectImages,
    addAsset,
    getNextStep: () => capturedNextStep,
    setNextStep: (node: React.ReactNode) => { capturedNextStep = node },
    openFeedbackFor,
    withProjectAction,
    workspace,
    owner,
    storeState,
    textModel,
    getTail: () => capturedTail,
    setTail: (tail: React.ReactNode) => { capturedTail = tail },
    getSubmit: () => capturedSubmit,
    setSubmit: (fn: ((choice?: 'primary' | 'secondary') => void) | undefined) => { capturedSubmit = fn },
    getFlowHandlers: () => capturedFlowHandlers,
    setFlowHandlers: (handlers: FlowHandlers | undefined) => { capturedFlowHandlers = handlers },
    getFlow: () => capturedFlow,
    setFlow: (flow: Array<Record<string, unknown>>) => { capturedFlow = flow },
    getPanelHeight: () => capturedPanelHeight,
    setPanelHeight: (height: number | undefined) => { capturedPanelHeight = height },
    getHasErrorBanner: () => capturedHasErrorBanner,
    setHasErrorBanner: (has: boolean) => { capturedHasErrorBanner = has },
    getRenderErrorBanner: () => renderErrorBanner,
    setRenderErrorBanner: (enabled: boolean) => { renderErrorBanner = enabled },
    getConnectionFailure: () => mockConnectionFailure,
    setConnectionFailure: (failure: { ok: false; code: string; diagnostic: string } | null) => { mockConnectionFailure = failure },
    setParts: (parts: LaneWorkspaceProjection['active']['parts']) => { activeParts = parts },
  }
})

vi.mock('./lane/laneClient', () => ({
  laneClient: {
    subscribe: () => () => undefined,
    workspace: () => hoisted.workspace,
    projection: () => hoisted.workspace.active,
    lanes: () => hoisted.workspace.lanes,
    context: () => hoisted.owner,
    conversation: () => ({ workspaceId: 'workspace-a', laneName: 'main', sessionId: 'session-main' }),
    prepareInput: async () => ({ workspaceId: 'workspace-a', laneName: 'main', sessionId: 'session-main' }),
    say: hoisted.say,
    createLane: hoisted.createLane,
    abort: vi.fn(async () => ({ ok: true })),
    retryOpen: vi.fn(async () => false),
    connectionFailure: () => null,
  },
}))

vi.mock('../workbenchStore', () => ({
  useWorkbenchStore: Object.assign(
    (selector: (state: typeof hoisted.storeState) => unknown) => selector(hoisted.storeState),
    {
      subscribe: () => () => undefined,
      getState: () => hoisted.storeState,
      setState: (patch: Partial<typeof hoisted.storeState> | ((state: typeof hoisted.storeState) => Partial<typeof hoisted.storeState>)) =>
        Object.assign(hoisted.storeState, typeof patch === 'function' ? patch(hoisted.storeState) : patch),
    },
  ),
}))

vi.mock('../generationCanvas/store/generationCanvasStore', () => {
  const canvasState = { persistRevision: 1, nodes: [], edges: [], selectedNodeIds: [] }
  return {
    useGenerationCanvasStore: Object.assign(
      (selector: (state: typeof canvasState) => unknown) => selector(canvasState),
      { getState: () => canvasState },
    ),
  }
})

vi.mock('../../ui/community/FeedbackButton', () => ({
  openFeedbackFor: hoisted.openFeedbackFor,
}))

vi.mock('../project/projectCanvasReadSurface', () => ({
  withProjectAction: hoisted.withProjectAction,
}))

vi.mock('../project/useOpenProjectId', () => ({
  useOpenProjectId: () => 'proj-feedback-1',
}))

vi.mock('../library/useHasTextModel', () => ({
  useHasTextModel: () => ({ hasTextModel: hoisted.textModel.connected }),
}))

vi.mock('./v4/useAgentPanelV4Data', () => ({
  useAgentPanelV4Data: () => ({
    snapshot: hoisted.workspace,
    connectionFailure: hoisted.getConnectionFailure(),
    running: false,
    flow: hoisted.getFlow(),
    queue: [],
    context: {},
    skills: [],
    skillLabel: (key: string) => key,
    selectedModel: null,
    modelLabel: 'GPT',
    thinking: undefined,
    activeThreadId: 'main',
    primaryPending: undefined,
    slot: undefined,
    spend: { pending: false, slot: undefined, body: undefined, primary: vi.fn(), discard: vi.fn() },
    plan: { unchecked: new Set(), kept: [], collapsed: false, toggleRow: vi.fn(), toggleCollapsed: vi.fn() },
    selectModel: vi.fn(),
    loadOlder: undefined,
  }),
}))

let composer: { openPopover?: string | null; onTogglePopover?: (name: 'skill') => void } | undefined
vi.mock('./v4/AgentPanelV4Panel', () => ({
  AgentPanelV4Panel: (props: {
    height?: number
    composer?: typeof composer & { onSubmit?: (choice?: 'primary' | 'secondary') => void }
    errorBanner?: React.ReactNode
    flowHandlers?: { onErrorAction?: (index: number) => void }
    flowTail?: React.ReactNode
    empty?: React.ReactNode
    nextStep?: React.ReactNode
  }) => {
    hoisted.setNextStep(props.nextStep ?? null)
    hoisted.setTail(hoisted.getFlow().length ? props.flowTail : props.empty)
    composer = props.composer
    hoisted.setSubmit(props.composer?.onSubmit)
    hoisted.setFlowHandlers(props.flowHandlers)
    hoisted.setPanelHeight(props.height)
    hoisted.setHasErrorBanner(Boolean(props.errorBanner))
    return hoisted.getRenderErrorBanner() ? (props.errorBanner ?? null) : null
  },
}))

vi.mock('./resident/TimelineAgentReceiptEffect', () => ({ TimelineAgentReceiptEffect: () => null }))
vi.mock('./resident/timelineAgentSurface', () => ({ useTimelineAgentEditHighlight: () => null, useEditingCard: () => undefined }))
vi.mock('./resident/useAgentReferenceMentions', () => ({
  useAgentReferenceMentions: () => ({
    editorRef: { current: null },
    onReady: vi.fn(),
    onChange: vi.fn(),
    addReference: vi.fn(),
    references: [],
    mentionSearch: vi.fn(),
    onMentionSelect: vi.fn(),
    hiddenAttachmentIds: new Set<string>(),
  }),
}))
vi.mock('./composer/useComposerAttachments', () => ({
  useComposerAttachments: () => ({
    composerEntry: {},
    dropTarget: {},
    removeAttachment: vi.fn(),
    addAsset: hoisted.addAsset,
  }),
}))
vi.mock('../assets/useAssetPool', () => ({
  useAssetPool: () => ({ projectAssets: hoisted.projectImages }),
}))
vi.mock('./resident/ResidentComposerContext', () => ({
  useResidentComposerContext: () => [],
  captureResidentSendContext: () => ({
    activeDocumentId: 'doc-1',
    documentState: { revision: 1, contentHash: 'fnv1a-1' },
    context: { target: { kind: 'canvas', nodeIds: [] } },
  }),
}))
vi.mock('./followStoryboardWriting', () => ({ useFollowStoryboardWriting: () => undefined }))
vi.mock('./v4/useDirectorPatchNotices', () => ({ useDirectorPatchNotices: (flow: unknown) => flow }))
vi.mock('../generationCanvas/nodes/director/panels/shotStrip/useShotFocusTag', () => ({ useShotFocusTag: () => null }))
vi.mock('./resident/useShotVerifyFeedback', () => ({ useShotVerifyFeedback: () => null }))
vi.mock('../promptLibrary/usePromptLibrary', () => ({ usePromptLibrary: () => ({ items: [], loading: false }) }))
vi.mock('../promptLibrary/useUserPrompts', () => ({ useUserPrompts: () => ({ items: [], loading: false }) }))
vi.mock('./v4/agentPanelV4ModelRows', () => ({ buildV4ModelRows: () => [], selectedChatModelIcon: () => undefined }))
vi.mock('../../design', () => ({ DesignModal: () => null }))
vi.mock('../../design/actions', () => ({
  WorkbenchButton: ({ children, onClick, ...rest }: Record<string, unknown>) =>
    React.createElement('button', { type: 'button', onClick, ...rest }, children as React.ReactNode),
  WorkbenchIconButton: ({ children, onClick, label, ...rest }: Record<string, unknown>) =>
    React.createElement('button', { type: 'button', 'aria-label': label, onClick, ...rest }, children as React.ReactNode),
}))

import ProjectAgentResidentShell from './ProjectAgentResidentShell'
import { useResidentComposerFocusStore } from './residentComposerFocus'

beforeAll(async () => {
  await i18n.changeLanguage('zh-CN')
})

type NodeTree = { type: string; props: Record<string, unknown> }

let renderer: ReturnType<typeof createReactTestRenderer> | undefined

beforeEach(() => {
  vi.stubGlobal('document', new EventTarget())
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('requestAnimationFrame', () => 0)
  vi.stubGlobal('cancelAnimationFrame', () => undefined)
  hoisted.say.mockReset()
  hoisted.createLane.mockClear()
  hoisted.openFeedbackFor.mockReset()
  hoisted.withProjectAction.mockClear()
  hoisted.storeState.setProjectAgentDraft.mockClear()
  hoisted.storeState.projectAgentDraft = '帮我做一个镜头'
  hoisted.storeState.projectAgentAdmissionId = null
  hoisted.setParts([])
  hoisted.setSubmit(undefined)
  hoisted.setFlowHandlers(undefined)
  hoisted.setFlow([])
  hoisted.setPanelHeight(undefined)
  hoisted.setHasErrorBanner(false)
  hoisted.setRenderErrorBanner(true)
  hoisted.setConnectionFailure(null)
  hoisted.textModel.connected = true
  hoisted.storeState.projectAgentRecoveredDrafts = []
  useResidentComposerFocusStore.setState({ request: null })
})

afterEach(() => {
  renderer?.close()
  renderer = undefined
  vi.unstubAllGlobals()
})

describe('P0-2: ProjectAgentResidentShell preserves real LaneCommandFailure in V4ErrorBar and wires projectId to feedback', () => {
  it.each([{ isComposing: true }, { keyCode: 229 }])('keeps / open for IME Escape %o until normal Escape', nativeEvent => {
    vi.stubGlobal('HTMLInputElement', class {})
    let shell: NodeTree | undefined
    renderer = createReactTestRenderer<NodeTree>({
      createInstance(type, props) {
        const node = { type, props }
        if (props.id === 'project-agent-resident') shell = node
        return node
      },
    })
    renderer.render(React.createElement(ProjectAgentResidentShell, { surface: 'generation' }))
    composer!.onTogglePopover!('skill')
    renderer.flushPassiveEffects()
    expect(composer?.openPopover).toBe('skill')
    const escape = (event: KeyboardEventInit) => {
      const capture = shell!.props.onKeyDownCapture as (e: unknown) => void
      capture({ key: 'Escape', nativeEvent: event })
      renderer!.flushPassiveEffects()
    }
    escape(nativeEvent)
    expect(composer?.openPopover).toBe('skill')
    escape({})
    expect(composer?.openPopover).toBeNull()
  })

  it.each([
    ['输入框空着：没答上的那句带过去，等他自己按发送', '', '把结尾改短一点'],
    ['输入框里正写着别的：不动它', '我正写着的', null],
  ])('对话太长，点「新对话」：开一段新的，旧的不删；%s', async (_case, draft, carried) => {
    hoisted.storeState.projectAgentDraft = draft
    hoisted.setParts([{ sequence: 0, entrySeq: 0, contentIndex: 0, kind: 'user', text: '把结尾改短一点' }])
    hoisted.setFlow([
      { kind: 'user', text: '第一句' },
      { kind: 'user', text: '把结尾改短一点' },
      { kind: 'error', reason: 'x', fault: { kind: 'context-overflow' } },
    ])
    renderer = createReactTestRenderer()
    renderer.render(React.createElement(ProjectAgentResidentShell, { surface: 'generation' }))
    renderer.flushPassiveEffects()
    hoisted.getFlowHandlers()!.onNewThread!(2)
    await vi.waitFor(() => expect(hoisted.createLane).toHaveBeenCalledTimes(1))
    expect(hoisted.say, '不替他发').not.toHaveBeenCalled()
    if (carried) await vi.waitFor(() => expect(hoisted.storeState.setProjectAgentDraft).toHaveBeenCalledWith(carried))
    else expect(hoisted.storeState.setProjectAgentDraft).not.toHaveBeenCalled()
  })

  it('renders the true localized lane error & lane.* identity in V4ErrorBar (never unknown generation failure) and sends real projectId to openFeedbackFor', async () => {
    hoisted.say.mockResolvedValue({
      ok: false,
      code: 'agent_lane_invalid_command',
      diagnostic: 'agent_lane_invalid_command',
    })

    const nodes = new Set<NodeTree>()
    const testRenderer = createReactTestRenderer<NodeTree>({
      createInstance: (type, props) => {
        const node: NodeTree = { type, props }
        nodes.add(node)
        return node
      },
      commitUpdate: (instance, props) => {
        instance.props = props
      },
    })
    renderer = testRenderer

    testRenderer.render(React.createElement(ProjectAgentResidentShell, { surface: 'generation' }))
    testRenderer.flushPassiveEffects()
    expect(hoisted.getSubmit()).toBeTypeOf('function')

    // 触发真实发送失败（模拟 NF-1213-0001 / NF-1213-0002 的 agent_lane_invalid_command）
    const heightBeforeError = hoisted.getPanelHeight()
    expect(heightBeforeError).toBe(620)
    hoisted.getSubmit()!('primary')
    await vi.waitFor(() => {
      testRenderer.flushPassiveEffects()
      const hasErrorBar = [...nodes].some((node) => node.props['data-v4-block'] === 'errorbar')
      expect(hasErrorBar).toBe(true)
    })

    // UI-3 契约：错误卡必须通过 errorBanner 槽位渲染在 AgentPanelV4Panel 内部，不再减 20px 高度。
    expect(hoisted.getHasErrorBanner()).toBe(true)
    expect(hoisted.getPanelHeight()).toBe(heightBeforeError)
    expect([...nodes].filter((node) => node.props['data-agent-error'] === 'true')).toHaveLength(1)

    // 检查 V4ErrorBar 渲染的摘要与技术详情：绝不洗成 unknown / 生成失败。
    const paragraphs = [...nodes]
      .filter((node) => node.type === 'p')
      .map((node) => String(node.props.children ?? ''))
    expect(paragraphs).toContain(zhAgentLaneError.agent_lane_invalid_command)
    const unknownReason = i18n.t('generationCommon.observability.error.unknown.reason')
    const maskedTurnFailed = i18n.t('agentPanelV4.errorTurnFailed', { reason: unknownReason })
    expect(paragraphs).not.toContain(maskedTurnFailed)
    for (const text of paragraphs) {
      expect(text).not.toContain(unknownReason)
    }

    // 点反馈按钮：必须通过 withProjectAction 把真实 projectId、surface='agent'、lane.* problem 与真实 summary 传给 openFeedbackFor。
    const feedbackButton = [...nodes].find((node) => Boolean(node.props['data-v4-feedback']))
    expect(feedbackButton).toBeDefined()
    ;(feedbackButton!.props.onClick as () => void)()

    expect(hoisted.openFeedbackFor).toHaveBeenCalledOnce()
    expect(hoisted.openFeedbackFor).toHaveBeenCalledWith(expect.objectContaining({
      projectId: 'proj-feedback-1',
      surface: 'agent',
      stage: 'generation',
      summary: zhAgentLaneError.agent_lane_invalid_command,
      errorKind: 'lane.agent_lane_invalid_command',
      problem: { class: 'ours', code: 'lane.agent_lane_invalid_command' },
      laneName: 'main',
    }))

    // UI-3 可选关闭钮：普通发送错误可手动关闭清除错误卡。
    const dismissButton = [...nodes].find((node) => node.props['data-v4-error-dismiss'] === 'true')
    expect(dismissButton).toBeDefined()
    ;(dismissButton!.props.onClick as () => void)()
    await vi.waitFor(() => {
      testRenderer.flushPassiveEffects()
      expect(hoisted.getHasErrorBanner()).toBe(false)
    })
  })

  it('UI-3: never mounts data-agent-error outside AgentPanelV4Panel and omits dismiss on connectionFailure', () => {
    hoisted.setConnectionFailure({
      ok: false,
      code: 'agent_lane_closed',
      diagnostic: 'lane closed unexpectedly',
    })
    hoisted.setRenderErrorBanner(false)

    const outsideNodes = new Set<NodeTree>()
    const probeRenderer = createReactTestRenderer<NodeTree>({
      createInstance: (type, props) => {
        const node: NodeTree = { type, props }
        outsideNodes.add(node)
        return node
      },
      commitUpdate: (instance, props) => {
        instance.props = props
      },
    })
    renderer = probeRenderer

    probeRenderer.render(React.createElement(ProjectAgentResidentShell, { surface: 'creation' }))
    probeRenderer.flushPassiveEffects()

    // 若 errorBanner 未被 AgentPanelV4Panel 渲染，外层壳绝不能自行挂出 data-agent-error。
    expect(hoisted.getHasErrorBanner()).toBe(true)
    expect(hoisted.getPanelHeight()).toBe(620)
    expect([...outsideNodes].some((node) => node.props['data-agent-error'] === 'true')).toBe(false)
    probeRenderer.close()

    hoisted.setRenderErrorBanner(true)
    const nodes = new Set<NodeTree>()
    const testRenderer = createReactTestRenderer<NodeTree>({
      createInstance: (type, props) => {
        const node: NodeTree = { type, props }
        nodes.add(node)
        return node
      },
      commitUpdate: (instance, props) => {
        instance.props = props
      },
    })
    renderer = testRenderer

    testRenderer.render(React.createElement(ProjectAgentResidentShell, { surface: 'creation' }))
    testRenderer.flushPassiveEffects()

    expect(hoisted.getHasErrorBanner()).toBe(true)
    expect(hoisted.getPanelHeight()).toBe(620)
    expect([...nodes].filter((node) => node.props['data-agent-error'] === 'true')).toHaveLength(1)
    expect([...nodes].find((node) => node.props['data-v4-error-dismiss'] === 'true')).toBeUndefined()
  })

  it('retries panel error banner immediately when draft is non-empty', async () => {
    hoisted.say
      .mockResolvedValueOnce({ ok: false, code: 'agent_lane_invalid_command', diagnostic: 'agent_lane_invalid_command' })
      .mockResolvedValueOnce({ ok: true })
    const nodes = new Set<NodeTree>()
    const testRenderer = createReactTestRenderer<NodeTree>({
      createInstance: (type, props) => {
        const node: NodeTree = { type, props }
        nodes.add(node)
        return node
      },
      commitUpdate: (instance, props) => {
        instance.props = props
      },
    })
    renderer = testRenderer

    testRenderer.render(React.createElement(ProjectAgentResidentShell, { surface: 'generation' }))
    testRenderer.flushPassiveEffects()
    hoisted.getSubmit()!('primary')
    await vi.waitFor(() => {
      testRenderer.flushPassiveEffects()
      expect([...nodes].some((node) => node.props['data-v4-failure-primary'] === 'retry')).toBe(true)
    })

    const retryButton = [...nodes].find((node) => node.props['data-v4-failure-primary'] === 'retry')!
    ;(retryButton.props.onClick as () => void)()
    await vi.waitFor(() => {
      expect(hoisted.say).toHaveBeenCalledTimes(2)
    })
    expect(hoisted.say.mock.calls[1]?.[0]).toBe('帮我做一个镜头')
  })

  it('clears panel error banner and focuses composer when retry is clicked with an empty draft', async () => {
    hoisted.say.mockResolvedValueOnce({ ok: false, code: 'agent_lane_invalid_command', diagnostic: 'agent_lane_invalid_command' })
    const nodes = new Set<NodeTree>()
    const testRenderer = createReactTestRenderer<NodeTree>({
      createInstance: (type, props) => {
        const node: NodeTree = { type, props }
        nodes.add(node)
        return node
      },
      commitUpdate: (instance, props) => {
        instance.props = props
      },
    })
    renderer = testRenderer

    testRenderer.render(React.createElement(ProjectAgentResidentShell, { surface: 'generation' }))
    testRenderer.flushPassiveEffects()
    hoisted.getSubmit()!('primary')
    await vi.waitFor(() => {
      testRenderer.flushPassiveEffects()
      expect(hoisted.getHasErrorBanner()).toBe(true)
    })

    hoisted.storeState.projectAgentDraft = '   '
    testRenderer.render(React.createElement(ProjectAgentResidentShell, { surface: 'generation' }))
    testRenderer.flushPassiveEffects()
    const emptyDraftRetry = [...nodes].find((node) => node.props['data-v4-failure-primary'] === 'retry')!
    ;(emptyDraftRetry.props.onClick as () => void)()
    await vi.waitFor(() => {
      testRenderer.flushPassiveEffects()
      expect(hoisted.getHasErrorBanner()).toBe(false)
    })
    expect(hoisted.say).toHaveBeenCalledTimes(1)
    expect(useResidentComposerFocusStore.getState().request).not.toBeNull()
  })

  it('replays failed flow turn via retryFromEntryId when turnId exists, and falls back to restoring draft without turnId', async () => {
    hoisted.say.mockResolvedValue({ ok: true })
    hoisted.setFlow([
      { kind: 'user', text: '生成第一镜' },
      { kind: 'error', reason: '失败', turnId: 'entry-turn-1' },
    ])
    const testRenderer = createReactTestRenderer<NodeTree>({
      createInstance: (type, props) => ({ type, props }),
      commitUpdate: (instance, props) => {
        instance.props = props
      },
    })
    renderer = testRenderer

    testRenderer.render(React.createElement(ProjectAgentResidentShell, { surface: 'generation' }))
    testRenderer.flushPassiveEffects()
    hoisted.getFlowHandlers()!.onErrorAction!(1)
    await vi.waitFor(() => {
      expect(hoisted.say).toHaveBeenCalledOnce()
    })
    expect(hoisted.say.mock.calls[0]?.[0]).toBe(i18n.t('agentPanelV4.retry'))
    expect(hoisted.say.mock.calls[0]?.[2]).toMatchObject({ retryFromEntryId: 'entry-turn-1' })
    expect(hoisted.storeState.setProjectAgentDraft).not.toHaveBeenCalled()

    hoisted.setFlow([
      { kind: 'user', text: '生成第二镜' },
      { kind: 'error', reason: '失败' },
    ])
    testRenderer.render(React.createElement(ProjectAgentResidentShell, { surface: 'generation' }))
    testRenderer.flushPassiveEffects()
    hoisted.getFlowHandlers()!.onErrorAction!(1)
    await vi.waitFor(() => {
      testRenderer.flushPassiveEffects()
      expect(hoisted.storeState.setProjectAgentDraft).toHaveBeenCalledWith('生成第二镜')
    })
    expect(hoisted.say).toHaveBeenCalledOnce()
    expect(useResidentComposerFocusStore.getState().request).not.toBeNull()
  })
})

describe('没连模型时他按了发送', () => {
  const mount = () => {
    renderer = createReactTestRenderer<NodeTree>({ createInstance: (type, props) => ({ type, props }), commitUpdate: (instance, props) => { instance.props = props } })
    return () => { renderer!.render(React.createElement(ProjectAgentResidentShell, { surface: 'generation' })); renderer!.flushPassiveEffects() }
  }
  const said = () => renderToStaticMarkup(React.createElement(React.Fragment, null, hoisted.getTail()))

  it('不发、不弹红的：他的话照气泡留在对话里；连上的那一刻替他发一次', async () => {
    hoisted.say.mockResolvedValue({ ok: true })
    hoisted.textModel.connected = false
    const draw = mount()
    draw()
    hoisted.getSubmit()!('primary')
    draw()
    expect(hoisted.say).not.toHaveBeenCalled()
    expect(hoisted.getHasErrorBanner()).toBe(false)
    expect(hoisted.storeState.projectAgentDraft).toBe('')
    expect(said()).toContain('帮我做一个镜头')

    hoisted.textModel.connected = true
    draw()
    await vi.waitFor(() => expect(hoisted.say).toHaveBeenCalledOnce())
    expect(JSON.stringify(hoisted.say.mock.calls[0])).toContain('帮我做一个镜头')
    expect(hoisted.storeState.projectAgentRecoveredDrafts).toEqual([])
    draw()
    expect(hoisted.say).toHaveBeenCalledOnce()
  })

  it('连着模型：照旧直接发，不留气泡', async () => {
    hoisted.say.mockResolvedValue({ ok: true })
    mount()()
    hoisted.getSubmit()!('primary')
    await vi.waitFor(() => expect(hoisted.say).toHaveBeenCalledOnce())
    expect(hoisted.storeState.projectAgentRecoveredDrafts).toEqual([])
  })
})

describe('下一步卡上的「用这 N 张图写稿」', () => {
  it('N 张图跟着这句话一起发出去，框里已经打的字也带上，发完框是空的', async () => {
    const images = ['a', 'b', 'c'].map((id) => ({ id, name: `${id}.png`, kind: 'image', renderUrl: `nomi-local://${id}`, origin: { source: 'project', projectId: 'proj-feedback-1' } }))
    hoisted.projectImages.splice(0, Infinity, ...images as unknown as { assetId: string }[])
    hoisted.storeState.projectAgentDraft = '要温暖一点'
    hoisted.storeState.setProjectAgentDraft.mockImplementation(((draft: string) => { hoisted.storeState.projectAgentDraft = draft }) as never)
    hoisted.say.mockResolvedValue({ ok: true } as Awaited<ReturnType<LaneClient['say']>>)
    renderer = createReactTestRenderer()
    renderer.render(React.createElement(ProjectAgentResidentShell, { surface: 'creation' }))
    renderer.flushPassiveEffects()
    const card = hoisted.getNextStep() as React.ReactElement<{ primary: { label: string; onClick: () => void } }>
    expect(card.props.primary.label).toBe('用这 3 张图写稿')
    await React.act(async () => {
      card.props.primary.onClick()
      for (let turn = 0; turn < 20; turn++) await Promise.resolve()
    })
    expect(hoisted.say).toHaveBeenCalledTimes(1)
    const [text, , context] = hoisted.say.mock.calls[0]!
    expect(context?.attachments?.map((claim) => claim.assetId)).toEqual(['a', 'b', 'c'])
    expect(text).toBe('用这 3 张图写一份短片稿子，写到文稿里\n要温暖一点')
    expect(hoisted.storeState.projectAgentDraft).toBe('')
    hoisted.projectImages.splice(0)
    hoisted.storeState.projectAgentAttachments = []
  })
})
