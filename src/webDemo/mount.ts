import '@fontsource-variable/inter/wght.css'
import '@fontsource-variable/fraunces/wght.css'
import '@mantine/core/styles.css'
import '@mantine/notifications/styles.css'
import '../styles/index.css'
import { createElement, type MouseEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { warmModelCatalog } from '../config/modelCatalogCache'
import i18n from '../i18n'
import { machineHold } from '../ui/app-shell/shell/agentFormStore'
import { EMPTY_LANE_WORKSPACE, laneClient } from '../workbench/ai/lane/laneClient'
import { useGenerationViewStore } from '../workbench/generation/list/generationViewStore'
import { priceRequest } from '../workbench/generationCanvas/spend/useNodePricePreview'
import { useGenerationCanvasStore } from '../workbench/generationCanvas/store/generationCanvasStore'
import { PREVIEW_EXPORT_EVENT } from '../workbench/preview/previewExportRequest'
import { useWorkbenchStore } from '../workbench/workbenchStore'
import { createDemoBridge } from './bridge'
import { loadMedia } from './media'
import { estimate, type PublicPrices } from './pricing'
import { openSample } from './project'
import { createReplay, type Recording } from './replay'
import { createSample, quoteNodeId } from './sample'
import { createTour, type BlockedAction, type Locale } from './tour'
import { Workbench } from './Workbench'

type Report = (event: string, detail?: unknown) => void

export async function mountWebDemo(locale: Locale, prices: PublicPrices, report: Report, recording?: Recording) {
  await i18n.changeLanguage(locale)
  const sample = createSample(locale, await loadMedia())
  const canvas = useGenerationCanvasStore.getState

  function gate(action: BlockedAction, nodeId?: string) {
    const graph = canvas()
    const node = action === 'generate' && graph.nodes.find(row => row.id === nodeId)
    const price = node ? estimate(prices, priceRequest(node, graph)) : null
    report('blocked', {
      action, price, shot: node ? node.shotIndex : undefined,
      unavailable: node && !price ? (locale === 'en' ? 'No public price for this model' : '这个模型没有公开价') : undefined,
    })
  }

  const replay = createReplay(EMPTY_LANE_WORKSPACE, locale, gate, recording)
  const { desktop, block } = createDemoBridge(sample, replay.bridge,
    async request => estimate(prices, request)?.quote ?? null, gate)
  Object.defineProperty(window, 'nomiDesktop', { value: desktop })
  await warmModelCatalog()
  const binding = await openSample(sample)
  laneClient.connect(desktop.agentLane)
  await laneClient.open(binding)

  const tour = createTour(({ id, mode }) => {
    useWorkbenchStore.getState().setWorkspaceMode(mode)
    if (mode === 'preview') useWorkbenchStore.getState().setTimelinePanelCollapsed(false)
    if (mode === 'generation') {
      useWorkbenchStore.getState().setActiveCategoryId('shots')
      useGenerationViewStore.getState().setView('canvas')
      useGenerationViewStore.getState().setInspectorKey(null)
      if (id === 'price') canvas().selectNode(quoteNodeId)
      else canvas().clearSelection()
    }
    machineHold(mode, id === 'agent' ? 'open' : 'collapsed')
    if (id === 'agent') {
      report('replay', { scene: id, available: replay.play(id) })
    }
    report('step', id)
  }, action => block(action, quoteNodeId))

  // Capture includes React portals. No settings host, task runner or export service is installed.
  function captureClick(event: MouseEvent) {
    const target = event.target
    if (!(target instanceof Element)) return
    const button = target.closest('button, [role="menuitem"], a[href]')
    if (!button) return
    let action: BlockedAction | 'split'
    if (button.matches('[data-document-storyboard]')) action = 'split'
    else if (button.matches('[data-shell-export], [data-testid="clip-node-export"]')) action = 'export'
    else if (button.matches('[data-composer-action="generate"], [data-text-composer="send"], [data-storyboard-batch], [data-section-generate], [data-frame-generate-all]')) action = 'generate'
    else if (button.matches('[data-v4-send-intent="send"]')) action = 'agent'
    else if (button.matches('[data-menu-item="quick-layer-split"], [data-menu-item="quick-upscale"], [data-menu-item="quick-outpaint"], [data-toolbar-action="trim"]')
      || button.getAttribute('aria-label') === i18n.t('generationCommon.imageToolbar.removeBackground')) action = 'edit'
    else if (button.matches('a[href]')) action = 'project'
    else return
    event.preventDefault()
    event.stopPropagation()
    if (action === 'split') {
      report('replay', { scene: 'split', available: replay.play('split') })
      tour.go('storyboard')
    } else if (action === 'generate' && button.closest('[data-composer-host="canvas"]')) {
      block(action, button.closest('[data-node-id]')?.getAttribute('data-node-id') ?? canvas().selectedNodeIds[0])
    } else block(action)
  }
  window.addEventListener(PREVIEW_EXPORT_EVENT, event => {
    event.stopImmediatePropagation()
    block('export')
  }, true)
  window.addEventListener('nomi-open-browser', () => block('project'))

  tour.go('script')
  const root = createRoot(document.getElementById('root')!)
  await new Promise<void>(ready => {
    root.render(createElement(Workbench, { title: sample.words.title, block, ready, captureClick }))
  })
  return tour
}
