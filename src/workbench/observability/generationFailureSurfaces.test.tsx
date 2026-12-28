import { encodeStructuredErrorMessage } from '../../../electron/vendor/vendorHttp'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import * as taxonomy from '../../../electron/shared/observability/errorTaxonomy'
import { narrateErrorActionLabel } from './narrate'
import { GENERATION_REASONS, actionsOfKind } from '../../../electron/shared/observability/errorTaxonomy'
import { generationFailureActions } from './generationFailureActions'
import { offersPaidRerun } from '../../../electron/shared/generationFailureCopy'
import { NodeFailureReport } from '../generationCanvas/nodes/NodeErrorReport'
import { ListCardMedia } from '../generation/list/GenerationListParts'
import { GenerationListCardView } from '../generation/list/GenerationListCard'
import { GenerationListDetail, DetailRail } from '../generation/list/GenerationListDetail'
import { deriveGenerationList } from '../generation/list/generationListModel'
import { GenerationStatusBar } from '../generationCanvas/nodes/GenerationStatusBar'
import { NodeGenerationStatus } from '../generationCanvas/nodes/NodeGenerationStatus'
import { buildCatalogTaskRequest } from '../generationCanvas/runner/catalogTaskActions'
import { generationFeedback } from './generationFeedback'
import { TaskRow } from '../taskCenter/TaskCenterRow'
import { buildTaskCenterView } from '../taskCenter/taskCenterEntries'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useGenerationQueueStore } from '../generationCanvas/runner/generationQueueStore'
import type { StoryboardPlan } from '../generationCanvas/agent/storyboardPlan'
import { createGenerationNode } from '../generationCanvas/model/graphOps'
import { deriveAnchorCardRuntimes, deriveShotRowExec } from '../creation/storyboard/exec/storyboardRowStatus'
import StoryboardAnchorRow from '../creation/storyboard/anchorZone/StoryboardAnchorRow'
import StoryboardFrameActions from '../creation/storyboard/shotRow/StoryboardFrameActions'
import StoryboardShotFrame from '../creation/storyboard/shotRow/StoryboardShotFrame'

vi.mock('../generationCanvas/nodes/LazyNodeGenerationComposer', () => ({ default: () => <div data-composer-probe /> }))
const noop = () => {}
const plan: StoryboardPlan = {
  title: 'fixture',
  anchors: [{ id: 'a', name: 'role', kind: 'character', carrier: 'visual', description: 'role' }],
  shots: [{ shotId: 's', index: 1, shotKind: 'image', durationSec: 5, anchorIds: [], prompt: 'fixture' }],
}
const render = (element: React.ReactNode) => renderToStaticMarkup(<MantineProvider>{element}</MantineProvider>)
beforeEach(async () => { await i18n.changeLanguage('en'); useGenerationQueueStore.setState({ entries: [], batches: {} }) })
afterEach(() => vi.restoreAllMocks())

describe('published generation error-kind matrix × all five failure surfaces', () => {
  it.each(['zh-CN', 'en'])('shows the missing prompt on the canvas node in %s', async locale => {
    await i18n.changeLanguage(locale)
    const node = { ...createGenerationNode({ id: 'empty-prompt', kind: 'image' }), meta: { modelVendor: 'kie', modelKey: 'sd' } }
    let failure: unknown
    try {
      buildCatalogTaskRequest(node)
    } catch (error) {
      failure = error
    }
    if (!(failure instanceof Error)) throw new Error('Expected a missing prompt error')
    const html = render(<NodeGenerationStatus node={{ ...node, status: 'error', error: failure.message }} />)
    expect(html).toContain(i18n.t('generationCommon.runner.promptRequired'))
    expect(html).not.toContain(i18n.t('generationCommon.runner.promptRequired', { lng: locale === 'en' ? 'zh-CN' : 'en' }))
  })

  it.each(GENERATION_REASONS)('%s has one reason/retry answer and no dead end', (kind) => {
    const raw = 'Error invoking remote method: fixture'
    const decide = taxonomy.decideProblem
    vi.spyOn(taxonomy, 'decideProblem').mockImplementation(facts => ({
      ...decide(facts), kind, raw, ...taxonomy.failureCopyOf(kind), ...actionsOfKind(kind),
    }))
    const node = { ...createGenerationNode({ id: 'surface-node', kind: 'image' }), status: 'error' as const, error: raw, meta: { storyboardDesignId: 'd', shotId: 's' }, runs: [{ id: 'canvas-record', status: 'error' as const, startedAt: 1, updatedAt: 1 }] }
    const anchor = { ...node, id: 'anchor-node', meta: { storyboardDesignId: 'd', anchorId: 'a' } }
    const exec = deriveShotRowExec({ plan, shot: plan.shots[0], designId: 'd', nodes: [node], mode: null })
    const runtime = deriveAnchorCardRuntimes({ plan, designId: 'd', nodes: [anchor] })[0]
    const store = useGenerationCanvasStore.getState()
    store.restoreSnapshot({ nodes: [node], edges: [], groups: [], selectedNodeIds: [] })
    const server = useGenerationCanvasStore.getInitialState()
    const saved = server.nodes
    server.nodes = useGenerationCanvasStore.getState().nodes
    try {
      const model = deriveGenerationList({ nodes: [node], edges: [], groups: [], designsByDocumentId: {}, imageModelOptions: [], videoModelOptions: [] })
      const surfaces = [
        render(<NodeFailureReport node={node} onFeedback={noop} />),
        render(<GenerationListDetail card={model.sections[0].cards[0]} onBack={noop} />),
        render(<ListCardMedia node={node} kind="image" height={200} />),
        render(<><StoryboardShotFrame shot={plan.shots[0]} exec={exec} aspect="16:9" box={{ width: 136, height: 77 }} /><StoryboardFrameActions exec={exec} variants={[]} onGenerate={noop} /></>),
        render(<StoryboardAnchorRow runtime={runtime} aspect="16:9" onUpdate={() => null} onChangeKind={noop} onRemove={noop} onGenerate={noop} onRegenerate={noop} onToggleFrozen={noop} />),
      ]
      const decision = generationFailureActions(raw, node.runs[0])
      expect(decision.kind).toBe(kind)
      const escapedReason = renderToStaticMarkup(<span>{decision.reason}</span>).slice(6, -7)
      for (const [index, html] of surfaces.entries()) {
        expect(html, `surface ${index} reason`).toContain(escapedReason)
        if (index === 2) { expect(html).not.toContain('<button'); continue }
        expect(html, `surface ${index} action`).toContain('<button')
        if (index < 2) expect(html).toContain(decision.primary === 'release-regenerate' ? 'role="status"' : 'role="alert"')
        if (index >= 3) expect(html).toContain('data-storyboard-failure-actions')
        if (index >= 3 && decision.primary === 'reconcile') expect(html).toContain(renderToStaticMarkup(<span>{narrateErrorActionLabel('reconcile', 'primary')}</span>).slice(6, -7))
        if (decision.secondary === 'release-regenerate') expect(html).toContain(renderToStaticMarkup(<span>{i18n.t('generationCommon.observability.action.releaseRegenerate.alt')}</span>).slice(6, -7))
        const retry = index >= 3 ? 'data-storyboard-retry-state=' : decision.primary === 'retry' ? `</svg>${i18n.t('generationCommon.observability.action.retry.main')}</button>` : `>${narrateErrorActionLabel('retry', 'secondary', decision.actionContext ? { context: decision.actionContext } : undefined)}<`
        expect(html.includes(retry), `surface ${index} retry`).toBe(offersPaidRerun(decision))
      }
    } finally { server.nodes = saved }
  })

  it.each(['zh-CN', 'en'])('renders one coherent refusal on the node in %s', async locale => {
    await i18n.changeLanguage(locale)
    const error = '你的请求未通过内容安全审核，请调整提示词或输入素材。'
    const node = { ...createGenerationNode({ id: 'policy', kind: 'image' }), status: 'error' as const, error }
    const html = render(<NodeFailureReport node={node} onFeedback={noop} />)
    const messages = 'generationCommon.observability.error'
    expect(html).toContain(i18n.t(`${messages}.contentPolicy.requestReason`))
    expect(html).toContain(i18n.t(`${messages}.contentPolicy.requestHint`))
    expect(html).not.toContain(i18n.t(`${messages}.unknown.hint`))
  })

  it('脚本报错：分镜行给「打开脚本」，旁边是「重试」不是「仍要重试」', () => {
    const node = { ...createGenerationNode({ id: 'script-node', kind: 'image' }), status: 'error' as const, error: 'NOMI_ERR::custom-script-failed?%7B%22subject%22%3A%22boom%22%7D:: boom', meta: { storyboardDesignId: 'd', shotId: 's', modelKey: 'relay-image', modelVendor: 'my-relay' } }
    const exec = deriveShotRowExec({ plan, shot: plan.shots[0], designId: 'd', nodes: [node], mode: null })
    const html = render(<StoryboardFrameActions exec={exec} variants={[]} onGenerate={noop} />)
    expect(html).toContain(i18n.t('generationCommon.observability.action.openScript.main'))
    expect(html).toContain('data-storyboard-retry-state=')
    expect(html).not.toContain(i18n.t('generationCommon.observability.action.retry.alt'))
  })

  it('E3: rejected/failed row retry becomes clickable again when its action settles', () => {
    const node = { ...createGenerationNode({ id: 'retry-node', kind: 'image' }), status: 'error' as const, error: '429 rate limit', meta: { storyboardDesignId: 'd', shotId: 's' } }
    const exec = deriveShotRowExec({ plan, shot: plan.shots[0], designId: 'd', nodes: [node], mode: null })
    const row = (busy: boolean) => render(<StoryboardFrameActions exec={exec} variants={[]} onGenerate={noop} actionBusy={busy} />)
    expect(row(true)).toContain('data-storyboard-retry-state="busy"')
    expect(row(true)).toContain('disabled=""')
    expect(row(false)).toContain('data-storyboard-retry-state="idle"')
    expect(row(false)).not.toContain('disabled=""')
  })
})

it('E4: list card and narrow rail show queued from the real queue, never draft/not generated', () => {
  const node = { ...createGenerationNode({ id: 'queued-surface', kind: 'image' }), prompt: 'queue fixture' }
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [node], edges: [], groups: [], selectedNodeIds: [] })
  useGenerationQueueStore.getState().enqueueBatch([[node.id]], 'fixture-project')
  const model = deriveGenerationList({ nodes: [node], edges: [], groups: [], designsByDocumentId: {}, imageModelOptions: [], videoModelOptions: [] })
  const serverCanvas = useGenerationCanvasStore.getInitialState(), serverQueue = useGenerationQueueStore.getInitialState()
  const savedNodes = serverCanvas.nodes, savedEntries = serverQueue.entries
  serverCanvas.nodes = [node]; serverQueue.entries = useGenerationQueueStore.getState().entries
  try {
    const card = model.sections[0].cards[0]
    const html = render(<GenerationListCardView card={card} defaultAspect={null} modelLabel={() => ''} onSelect={noop} onOpenInCanvas={noop} />)
    expect(html).toContain(i18n.t('generationCommon.observability.progress.queued'))
    expect(html).not.toContain('data-list-card-kind="draft"')
    expect(html).not.toContain(i18n.t('generationList.notGenerated'))
    const rail = render(<DetailRail sections={model.sections} activeKey={card.key} onSelect={noop} />)
    expect(rail).toContain(i18n.t('generationCommon.observability.progress.queued'))
    expect(rail).not.toContain(i18n.t('generationList.notGenerated'))
  } finally { serverCanvas.nodes = savedNodes; serverQueue.entries = savedEntries }
})

it('E5: a real in-flight refusal in the shot action bar offers task viewing and never retry', () => {
  const error = encodeStructuredErrorMessage({ code: 'node_generation_in_flight', reason: 'in_flight' }, 'active')
  const node = { ...createGenerationNode({ id: 'in-flight-node', kind: 'image' }), status: 'error' as const, error, meta: { storyboardDesignId: 'd', shotId: 's' } }
  const exec = deriveShotRowExec({ plan, shot: plan.shots[0], designId: 'd', nodes: [node], mode: null })
  const html = render(<StoryboardShotFrame shot={plan.shots[0]} exec={exec} aspect="9:16" box={{width:135,height:240}} />)
  expect(html).not.toContain('data-storyboard-retry-state')
  expect(html).toContain(i18n.t('generationCommon.observability.action.reconcile.main'))
})

it('E7: an anchor with retained media still exposes free retrieval when the latest run is recoverable', () => {
  const node = { ...createGenerationNode({ id: 'retained-anchor', kind: 'image' }), status: 'recoverable' as const,
    meta: { storyboardDesignId: 'd', anchorId: 'a' }, result: { id: 'old-image', type: 'image' as const, url: 'https://fixture.invalid/old.png', createdAt: 1 } }
  const runtime = deriveAnchorCardRuntimes({ plan, designId: 'd', nodes: [node] })[0]
  const html = render(<StoryboardAnchorRow runtime={runtime} aspect="16:9" onUpdate={() => null} onChangeKind={noop} onRemove={noop} onGenerate={noop} onRegenerate={noop} onToggleFrozen={noop} onRecover={noop} />)
  expect(html).toContain('data-anchor-face="recoverable"')
  expect(html).toContain(i18n.t('generationCommon.production.runAction.retry-retrieval'))
})


it.each([['running', 'generating'], ['error', 'failed'], ['recoverable', 'recoverable']] as const)(
  'E9: the narrow rail keeps the current %s state even when an earlier result exists', (status, label) => {
    const node = { ...createGenerationNode({ id: 'current-rail-state', kind: 'image' }), status,
      error: status === 'error' ? '429 rate limit' : undefined,
      result: { id: 'previous-result', type: 'image' as const, url: 'https://fixture.invalid/previous.png', createdAt: 1 } }
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [node], edges: [], groups: [], selectedNodeIds: [] })
    const model = deriveGenerationList({ nodes: [node], edges: [], groups: [], designsByDocumentId: {}, imageModelOptions: [], videoModelOptions: [] })
    const server = useGenerationCanvasStore.getInitialState(), saved = server.nodes
    server.nodes = [node]
    try {
      const rail = render(<DetailRail sections={model.sections} activeKey={node.id} onSelect={noop} />)
      expect(rail).toContain(i18n.t(`shotTable.status.${label}`))
      expect(rail).not.toContain(i18n.t('generationList.notGenerated'))
    } finally { server.nodes = saved }
  },
)

it.each(['zh-CN','en'])('G3: %s slow storyboard offers free retrieval before paid resend and task center', async locale => {
 await i18n.changeLanguage(locale)
 const node={...createGenerationNode({id:'waiting',kind:'image'}),status:'recoverable' as const,meta:{storyboardDesignId:'d',anchorId:'a'}}
 const runtime=deriveAnchorCardRuntimes({plan,designId:'d',nodes:[node]})[0]
 const html=render(<StoryboardAnchorRow runtime={runtime} aspect="9:16" onUpdate={() => null} onChangeKind={noop} onRemove={noop} onGenerate={noop} onRegenerate={noop} onToggleFrozen={noop} onRecover={noop} />)
 const labels=Array.from(html.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g),match=>match[1].replace(/<[^>]*>/g,'').trim())
 const free=labels.indexOf(i18n.t('generationCommon.production.runAction.retry-retrieval')),paid=labels.indexOf(i18n.t('generationCommon.observability.action.releaseRegenerate.main')),view=labels.indexOf(i18n.t('generationCommon.observability.action.reconcile.main'))
 expect(free).toBeGreaterThan(-1);expect(paid).toBeGreaterThan(free);expect(view).toBeGreaterThan(paid);expect(html).toContain('bg-nomi-ink');expect(html).not.toContain('border-workbench-danger')
})

it('Shot 06 legacy [vendor-error:{...}] never leaks into GenerationStatusBar, TaskCenterRow, or NodeErrorCard', async () => {
  await i18n.changeLanguage('zh-CN')
  const raw =
    '[vendor-error:{"provider":"apimart","code":"1301","status":400,"message":"内容安全审核拒绝：画面描述含违规敏感元素"}] 内容安全审核拒绝：画面描述含违规敏感元素'
  const node = {
    ...createGenerationNode({ id: 'shot-06', kind: 'image', title: 'Shot 06' }),
    status: 'error' as const,
    error: raw,
    runs: [{ id: 'run-shot-06', status: 'error' as const, error: raw, startedAt: 1000, updatedAt: 2000, completedAt: 2000 }],
  }
  const feedback = generationFeedback(node, 3000)!
  const statusBarHtml = render(<GenerationStatusBar feedback={feedback} />)
  const nodeErrorCardHtml = render(<NodeFailureReport node={node} onFeedback={noop} />)
  const taskView = buildTaskCenterView({
    entries: [{ id: 'b:shot-06', batchId: 'b', nodeId: 'shot-06', waveIndex: 0, state: 'error', error: raw, enqueuedAt: 900, startedAt: 1000, endedAt: 2000 }],
    batches: { b: { id: 'b', projectId: 'p', createdAt: 900, total: 1, cancelRequested: false, paused: false, consecutiveFailures: 1 } },
    nodes: [node],
    fallbackTitle: 'Shot',
    now: 3000,
  })
  const taskRowHtml = render(<TaskRow row={taskView.rows[0]!} now={3000} />)

  for (const [surface, markup] of [
    ['GenerationStatusBar', statusBarHtml],
    ['TaskCenterRow', taskRowHtml],
    ['NodeErrorCard', nodeErrorCardHtml],
  ] as const) {
    expect(markup, `${surface} must not leak [vendor-error:`).not.toContain('[vendor-error:')
    expect(markup, `${surface} must not leak raw JSON provider`).not.toContain('"provider":"apimart"')
    expect(markup, `${surface} shows human-readable moderation reason`).toContain(i18n.t('generationCommon.observability.error.contentPolicy.requestReason'))
  }
  expect(nodeErrorCardHtml).not.toContain('内容安全审核拒绝：画面描述含违规敏感元素')
  expect(nodeErrorCardHtml).toContain('aria-expanded="false"')
})
