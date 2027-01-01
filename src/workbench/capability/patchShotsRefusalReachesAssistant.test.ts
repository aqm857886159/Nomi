// 目标（创作者视角）：外部助手替他改一镜，把方式、参数、取值或模型名写错了，它读到的就是哪一格、能选哪几个，
// 照着改一次就对——而不是一句「参数不合法」，来回猜。
// 走真的一整条：主进程发请求 → 窗口落方案的事务 → 回执过桥 → 本机连接 → 交给外部助手的那段字。清单在哪一段丢了这里都会红。
import { afterAll, beforeEach, expect, it, vi } from 'vitest'

// 主进程只在第一次时挂监听：挂上的监听记在自己的表里，不靠替身的调用记录（每条用例前会清）。
const { listeners } = vi.hoisted(() => ({ listeners: new Map<string, (event: unknown, payload: unknown) => void>() }))
vi.mock('electron', () => ({ ipcMain: { on: (name: string, listener: (event: unknown, payload: unknown) => void) => { listeners.set(name, listener) } } }))
vi.mock('../../../electron/ipcSenderGuard', () => ({ assertTrustedSender: () => undefined, assertTrustedFireAndForget: () => true }))

import { CAPABILITY_APPLY_READY_CHANNEL, CAPABILITY_APPLY_REPLY_CHANNEL, requestRenderer, setRendererTarget } from '../../../electron/capabilityCore/rendererBridge'
import { rpcErrorFromPayload, rpcErrorWirePayload } from '../../../electron/capabilityCore/mcpRpcError'
import { buildToolErrorOutcome } from '../../../electron/capabilityCore/mcpToolErrorResults'
import { settleCapabilityApply } from '../../../electron/shared/capabilityApplyReply'
import type { ModelOption } from '../../config/models'
import type { PlanShot } from '../generationCanvas/agent/storyboardPlan'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { createProjectSessionTestHarness } from '../project/projectSessionTestHarness'
import { setActiveWorkbenchProjectSaveTarget } from '../project/workbenchProjectSession'
import { useWorkbenchStore } from '../workbenchStore'
import { handleCapabilityApply } from './capabilityApplyHandler'

const option = (value: string, vendor: string, kind: 'image' | 'video', archetypeId: string) =>
  ({ value, modelKey: value, label: value, vendor, kind, meta: { archetypeId } }) as ModelOption
vi.mock('../generationCanvas/agent/availableModels', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../generationCanvas/agent/availableModels')>()
  return { ...actual, listAvailableModelsForAgent: async () => actual.buildAgentModelEntries([option('bytedance/seedance-2', 'kie', 'video', 'seedance-2')]) }
})

// 回执落在主进程的盘上，这里没有桌面桥：换成一直成功的替身，落方案的事务照旧走真的。
vi.mock('../generationCanvas/agent/proposalUndo', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../generationCanvas/agent/proposalUndo')>()),
  createProposalReceiptCoordinator: () => ({ prepare: async () => true, commit: async () => true, abort: async () => undefined, disposition: async () => 'committed' as const }),
}))

const PROJECT = 'project-refusal'
const SHOT: PlanShot = { index: 1, shotId: 'a', shotKind: 'video', durationSec: 5, anchorIds: [], prompt: '跟拍',
  modelKey: 'bytedance/seedance-2', modelVendor: 'kie', modeId: 't2v', params: { resolution: '480p' } }
const plan = () => useWorkbenchStore.getState().storyboardDesignsByDocumentId['doc-1']![0]!.plan

/** 主窗口的替身：收到请求就交给真的渲染层处理器，回执照真的那样只剩普通字段再送回来。 */
const PAGE = 'http://127.0.0.1:5273/index.html'
const target = {
  id: 7, isDestroyed: () => false, mainFrame: { routingId: 1 }, getURL: () => PAGE,
  send(_channel: string, message: { id: number; op: string; payload: unknown }) {
    void settleCapabilityApply(() => handleCapabilityApply(message.op, message.payload)).then((reply) => {
      emit(CAPABILITY_APPLY_REPLY_CHANNEL, { id: message.id, ...structuredClone(reply) })
    })
  },
}
function emit(channel: string, payload: unknown) {
  const listener = listeners.get(channel)!
  listener({ sender: target, senderFrame: { routingId: 1, url: PAGE } }, payload)
}

const session = createProjectSessionTestHarness()
afterAll(() => { setRendererTarget(null); setActiveWorkbenchProjectSaveTarget(null); session.dispose() })
beforeEach(async () => {
  await session.open(PROJECT)
  setActiveWorkbenchProjectSaveTarget({ projectId: PROJECT, canPersist: () => true } as never)
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
  useWorkbenchStore.getState().hydrateWorkbenchDocuments([{ id: 'doc-1', version: 1, title: '', contentJson: { type: 'doc', content: [] }, updatedAt: 1 }], 'doc-1')
  useWorkbenchStore.getState().hydrateStoryboardDesigns({ 'doc-1': [{ id: 'd', documentId: 'doc-1', title: '雨夜', plan: { title: '雨夜', anchors: [], shots: [SHOT] },
    committed: false, status: 'draft', sourceDocumentUpdatedAt: 1, createdAt: 1, updatedAt: 1 }] })
  setRendererTarget(target as never)
})

it.each([
  ['方式写错', { modeId: 'text' }, /shots\.0\.modeId.*t2v/],
  ['没有这个参数', { params: { cfg_scale: 7 } }, /shots\.0\.params\.cfg_scale.*resolution/],
  ['取值不在可选里', { params: { resolution: '9000p' } }, /shots\.0\.params\.resolution.*480p/],
  ['模型名对、供应商写错', { modelKey: 'bytedance/seedance-2', modelVendor: 'nobody' }, /shots\.0\.modelKey.*bytedance\/seedance-2@kie/],
  ['没有相近的模型名，指去哪儿查', { modelKey: 'no-such-model', modelVendor: 'kie' }, /shots\.0\.modelKey.*nomi_read \(target=models\)/],
])('外部助手写错一格，读到能选哪几个：%s', async (_name, patch, says) => {
  const before = structuredClone(plan())
  const sent = requestRenderer('canvas.write', { projectId: PROJECT, input: { operation: 'patch_shots', select: { kind: 'indexes', indexes: [1] }, patch } }, 5_000)
    .catch((error: unknown) => error)
  emit(CAPABILITY_APPLY_READY_CHANNEL, { ready: true })
  const received = rpcErrorFromPayload({ error: rpcErrorWirePayload(await sent) }, 500)
  for (const locale of ['zh-CN', 'en'] as const) {
    const { text } = buildToolErrorOutcome('nomi_canvas_edit', received, locale)
    expect(text).toMatch(says)
    expect(text).not.toContain('(root)')
  }
  expect(plan()).toEqual(before)
})
