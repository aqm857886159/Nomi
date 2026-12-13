import React from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../i18n'
import i18n from '../../i18n'
import { zhAgentLaneError } from '../../i18n/locales/agentLaneError'
import { createReactTestRenderer } from './v4/testReactRenderer'
import type { LaneWorkspaceProjection } from '../../../electron/shared/agentLane/laneContracts'

const hoisted = vi.hoisted(() => {
  const say = vi.fn()
  const openFeedbackFor = vi.fn()
  const withProjectAction = vi.fn((run: (project: { binding: { projectId: string } }) => unknown) =>
    run({ binding: { projectId: 'proj-feedback-1' } }))
  const workspace: LaneWorkspaceProjection = {
    workspaceId: 'workspace-a',
    lanes: [{ laneName: 'main', sessionId: 'session-main', createdAt: 1, updatedAt: 1 }],
    active: {
      lane: 'main',
      sessionId: 'session-main',
      running: false,
      parts: [],
      queues: [],
      usage: {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        totalTokens: 0,
        reasoningTokens: { state: 'unknown' },
        cost: { state: 'unknown' },
      },
      thinking: { level: 'off', supportedLevels: ['off'] },
      history: { loaded: 0, hasMore: false },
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
    timeline: null,
    activeDocumentId: 'doc-1',
    storyboardDesignsByDocumentId: {},
    activeStoryboardId: null,
    workbenchDocuments: [{ id: 'doc-1', title: 'Doc', updatedAt: 1, contentJson: { type: 'doc', content: [] } }],
    creationAiModeId: 'default',
    setWorkspaceMode: vi.fn(),
  }
  let capturedSubmit: ((choice?: 'primary' | 'secondary') => void) | undefined
  return { say, openFeedbackFor, withProjectAction, workspace, owner, storeState, getSubmit: () => capturedSubmit, setSubmit: (fn: ((choice?: 'primary' | 'secondary') => void) | undefined) => { capturedSubmit = fn } }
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

vi.mock('../generationCanvas/store/generationCanvasStore', () => ({
  useGenerationCanvasStore: {
    getState: () => ({ persistRevision: 1, nodes: [], selectedNodeIds: [] }),
  },
}))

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
  useHasTextModel: () => ({ hasTextModel: true }),
}))

vi.mock('./v4/useAgentPanelV4Data', () => ({
  useAgentPanelV4Data: () => ({
    snapshot: hoisted.workspace,
    connectionFailure: null,
    running: false,
    flow: [],
    queue: [],
    context: {},
    skills: [],
    skillLabel: (key: string) => key,
    selectedModel: null,
    modelLabel: 'GPT',
    thinking: undefined,
    activeThreadId: 'main',
    primaryPending: undefined,
    pendingRecords: [],
    slot: undefined,
    spend: { pending: false, slot: undefined, body: undefined, primary: vi.fn(), discard: vi.fn() },
    plan: { unchecked: new Set(), kept: [], collapsed: false, toggleRow: vi.fn(), toggleCollapsed: vi.fn() },
    selectModel: vi.fn(),
    loadOlder: undefined,
  }),
}))

vi.mock('./v4/AgentPanelV4Panel', () => ({
  AgentPanelV4Panel: (props: { composer?: { onSubmit?: (choice?: 'primary' | 'secondary') => void }; errorBanner?: React.ReactNode }) => {
    hoisted.setSubmit(props.composer?.onSubmit)
    return props.errorBanner ?? null
  },
}))

vi.mock('./resident/TimelineAgentReceiptEffect', () => ({ TimelineAgentReceiptEffect: () => null }))
vi.mock('./resident/timelineAgentSurface', () => ({ useTimelinePlanPreview: () => null }))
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
  COMPOSER_ATTACHMENT_ACCEPT: '',
  useComposerAttachments: () => ({
    inputRef: { current: null },
    onInputChange: vi.fn(),
    removeAttachment: vi.fn(),
  }),
}))
vi.mock('./resident/ResidentComposerContext', () => ({
  useResidentComposerContext: () => [],
  captureResidentSendContext: () => ({
    activeDocumentId: 'doc-1',
    documentState: { revision: 1, contentHash: 'fnv1a-1' },
    context: { target: { kind: 'canvas', nodeIds: [] } },
  }),
}))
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
  WorkbenchIconButton: ({ children, onClick, ...rest }: Record<string, unknown>) =>
    React.createElement('button', { type: 'button', onClick, ...rest }, children as React.ReactNode),
}))

import ProjectAgentResidentShell from './ProjectAgentResidentShell'

beforeAll(async () => {
  await i18n.changeLanguage('zh-CN')
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
})

type NodeTree = { type: string; props: Record<string, unknown>; children: Array<NodeTree | string> }

function collectText(node: NodeTree | string): string {
  if (typeof node === 'string') return node
  return node.children.map(collectText).join('')
}

function findNode(node: NodeTree | string, predicate: (item: NodeTree) => boolean): NodeTree | undefined {
  if (typeof node === 'string') return undefined
  if (predicate(node)) return node
  for (const child of node.children) {
    const hit = findNode(child, predicate)
    if (hit) return hit
  }
  return undefined
}

let renderer: ReturnType<typeof createReactTestRenderer> | undefined

beforeEach(() => {
  hoisted.say.mockReset()
  hoisted.openFeedbackFor.mockReset()
  hoisted.withProjectAction.mockClear()
  hoisted.storeState.projectAgentDraft = '帮我做一个镜头'
  hoisted.storeState.projectAgentAdmissionId = null
  hoisted.setSubmit(undefined)
})

afterEach(() => {
  renderer?.close()
  renderer = undefined
})

describe('P0-2: ProjectAgentResidentShell preserves real LaneCommandFailure in V4ErrorBar and wires projectId to feedback', () => {
  it('renders the true localized lane error & lane.* identity in V4ErrorBar (never unknown generation failure) and sends real projectId to openFeedbackFor', async () => {
    hoisted.say.mockResolvedValue({
      ok: false,
      code: 'agent_lane_invalid_command',
      diagnostic: 'agent_lane_invalid_command',
    })

    const rootNode: NodeTree = { type: 'root', props: {}, children: [] }
    const nodes = new Set<NodeTree>()
    const testRenderer = createReactTestRenderer<NodeTree>({
      createInstance: (type, props) => {
        const node: NodeTree = { type, props, children: [] }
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
    hoisted.getSubmit()!('primary')
    await vi.waitFor(() => {
      testRenderer.flushPassiveEffects()
      const hasErrorBar = [...nodes].some((node) => node.props['data-v4-block'] === 'errorbar')
      expect(hasErrorBar).toBe(true)
    })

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
    // 防止未用 helper 告警
    expect(collectText(rootNode)).toBe('')
    expect(findNode(rootNode, () => false)).toBeUndefined()
  })
})
