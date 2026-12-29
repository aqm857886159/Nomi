import i18n from '../../../i18n'
import { GenerationWaitingSurface } from './GenerationWaitingSurface'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement, type ComponentProps } from 'react'
import { chromium } from 'playwright'
import { describe, expect, it } from 'vitest'
import { bundleProduct, openProductPage } from '../../../design/productPage.testkit'
import { PointerFaceArt } from '../../ai/pointer/NodePointer'
import { nodePointerFace } from '../../ai/pointer/nodePointerFace'
import { generationFeedback } from '../../observability/generationFeedback'
import { generationFeedbackClockNow } from '../../observability/useGenerationFeedback'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { NodeGeneratingOverlay } from './NodeGeneratingOverlay'
import { NodeGenerationStatus } from './NodeGenerationStatus'

describe('waiting surface accessible name', () => {
  const render = (props: ComponentProps<typeof GenerationWaitingSurface>) =>
    renderToStaticMarkup(createElement(GenerationWaitingSurface, props))

  it('prefers the trimmed status without changing the visible pill and clears progress on completion', () => {
    const props = { statusLabel: '  生成中  ', label: '导入', previewLabel: '预览帧', previewUrl: 'blob:preview' }
    const html = render(props)
    expect(html).toContain('aria-label="生成中"')
    expect(html).toMatch(/<span data-process-label[^>]*>导入<\/span>/)
    expect(render({ ...props, completed: true })).not.toMatch(/role="progressbar"|aria-label=/)
  })

  it('falls back to the pill, an available preview, then queued for missing or blank status', () => {
    const queued = i18n.t('generationCommon.observability.progress.queued')
    for (const statusLabel of [undefined, '   ']) {
      const props = { statusLabel, previewLabel: ' 预览帧 ', previewUrl: 'blob:preview' }
      expect(render({ ...props, label: ' 导入 ' })).toContain('aria-label="导入"')
      expect(render({ ...props, label: ' ' })).toContain('aria-label="预览帧"')
      expect(render({ ...props, previewLabel: ' ' })).toContain(`aria-label="${queued}"`)
      expect(render({ statusLabel, previewLabel: '预览帧' })).toContain(`aria-label="${queued}"`)
    }
  })

  it.each(['waiting', 'still-generating'] as const)('shows one neutral status for %s', phase => {
    const now = generationFeedbackClockNow()
    const node: GenerationCanvasNode = {
      id: 'slow', kind: 'image', title: 'Shot', position: { x: 0, y: 0 }, status: 'running',
      progress: { heartbeat: { phase, updatedAt: now }, updatedAt: now },
      runs: [{ id: 'run', status: 'running', startedAt: now - 42000, updatedAt: now }],
    }
    const status = renderToStaticMarkup(createElement(NodeGenerationStatus, { node }))
    const overlay = renderToStaticMarkup(createElement(NodeGeneratingOverlay, { node, reportFeedback: () => {} }))
    expect(status.match(/data-generation-message/g)).toHaveLength(1)
    expect(status).toContain(generationFeedback(node, now)!.message)
    expect(status).not.toMatch(/bg-nomi-warning|bg-nomi-danger/)
    expect(overlay).not.toMatch(/data-process-label|data-process-timing-hint|data-process-progress/)
  })

  it('keeps the overlay and both pointer sizes in sync with one node’s status through success', () => {
    const now = generationFeedbackClockNow()
    const base: GenerationCanvasNode = { id: 'waiting', kind: 'image', title: 'Shot', position: { x: 0, y: 0 } }
    for (const phase of ['queued', 'generating', 'finalizing', 'success'] as const) {
      const node: GenerationCanvasNode = phase === 'success'
        ? { ...base, status: 'success', result: { id: 'saved', type: 'image', url: 'blob:saved', previewState: 'source', createdAt: now } }
        : { ...base, status: phase === 'queued' ? 'queued' : 'running', progress: { heartbeat: { phase, updatedAt: now - 3000 }, updatedAt: now - 3000 } }
      const feedback = generationFeedback(node, now)
      const face = nodePointerFace({ node, feedback, canvasReady: true })
      const model = {
        node, face, name: node.title, title: node.title, shotText: null, status: feedback?.message ?? null,
        summary: () => [], aspect: 1, portrait: false,
      }
      const status = renderToStaticMarkup(createElement(NodeGenerationStatus, { node }))
      const surfaces = {
        overlay: renderToStaticMarkup(createElement(NodeGeneratingOverlay, { node, reportFeedback: () => {} })),
        thumb: renderToStaticMarkup(createElement(PointerFaceArt, { model, size: 'thumb', located: false })),
        card: renderToStaticMarkup(createElement(PointerFaceArt, { model, size: 'card', located: false })),
      }
      if (phase === 'success') {
        expect(feedback).toBeNull()
        expect(face.kind).toBe('result')
        expect(status).toBe('')
        for (const html of Object.values(surfaces)) expect(html).not.toMatch(/role="progressbar"|aria-label=/)
        continue
      }
      expect(feedback?.phase).toBe(phase)
      expect(status.match(/<span data-generation-message[^>]*>([^<]*)<\/span>/)?.[1]).toBe(feedback!.message)
      for (const [surface, html] of Object.entries(surfaces)) {
        const progressbar = html.match(/<div [^>]*role="progressbar"[^>]*>/)?.[0]
        expect(progressbar, `${phase} ${surface}`).toContain(`aria-label="${feedback!.message}"`)
      }
    }
  })
})

describe('waiting surface idle drawing', () => {
  it('12 real waiting surfaces produce zero canvas draws during a pending second', async () => {
    const script = await bundleProduct(`
      import React from 'react'; import { createRoot } from 'react-dom/client';
      import { GenerationWaitingSurface } from './src/workbench/generationCanvas/nodes/GenerationWaitingSurface';
      let draws = 0;
      for (const proto of [CanvasRenderingContext2D.prototype, WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype]) {
        for (const name of ['drawImage', 'drawArrays', 'drawElements']) {
          const real = proto[name]; if (!real) continue;
          proto[name] = function(...args) { draws++; return real.apply(this, args); };
        }
      }
      window.idleDraws = () => draws;
      createRoot(document.getElementById('root')).render(<>{Array.from({length:12}, (_, key) =>
        <div key={key} style={{position:'relative',width:120,height:90}}><GenerationWaitingSurface previewLabel="" percent={42}/></div>)}</>);
    `, { nodeEnv: 'production' })
    console.log('WAITING_PROBE bundle ready')
    const browser = await chromium.launch({ args: process.platform === 'darwin' ? ['--use-angle=metal'] : [] })
    try {
      console.log('WAITING_PROBE browser ready')
      const page = await browser.newPage({ reducedMotion: 'no-preference' })
      page.on('pageerror', error => console.error('WAITING_PROBE renderer', error.message))
      console.log('WAITING_PROBE page ready')
      await openProductPage(page, { scripts: [script], styles: [':root{--nomi-ink:#000;--nomi-paper:#fff;--nomi-ink-05:#eee;--nomi-accent:#57f;--nomi-accent-soft:#aaf}'] })
      console.log('WAITING_PROBE mounted script')
      await page.waitForFunction(() => document.querySelectorAll('[data-generation-waiting]').length === 12)
      const samples = await page.evaluate(async () => {
        const draws = () => (window as unknown as { idleDraws: () => number }).idleDraws()
        const before = draws()
        await new Promise(resolve => setTimeout(resolve, 1100)) // measurement window, not a readiness sleep
        return { draws: draws() - before, static: document.querySelectorAll('[data-process-static-grid]').length }
      })
      console.log('WAITING_IDLE', JSON.stringify({ k: 12, seconds: 1.1, ...samples }))
      expect(samples.draws).toBe(0)
      expect(samples.static).toBe(12)
    } finally { await browser.close() }
  })
})

it('labels pending work without inventing percentages and drops progress semantics on completion', () => {
  const render = (percent?: number, completed = false, label?: string, previewLabel = '', previewUrl?: string) =>
    renderToStaticMarkup(createElement(GenerationWaitingSurface, { previewLabel, previewUrl, label, percent, completed }))
  const queued = i18n.t('generationCommon.observability.progress.queued')
  for (const value of [undefined, Number.NaN, Infinity]) {
    const waiting = render(value)
    expect(waiting).toContain('role="progressbar"')
    expect(waiting).toContain(`aria-label="${queued}"`)
    expect(waiting).toContain('aria-busy="true"')
    expect(waiting).toContain('aria-valuemin="0"')
    expect(waiting).toContain('aria-valuemax="100"')
    expect(waiting).not.toMatch(/aria-valuenow|data-process-progress/)
  }
  const withoutPreview = render(undefined, false, undefined, '预览帧', undefined)
  expect(withoutPreview).toContain(`aria-label="${queued}"`)
  expect(withoutPreview).not.toContain('aria-label="预览帧"')
  expect(render(undefined, false, undefined, '预览帧', 'blob:preview')).toContain('aria-label="预览帧"')
  expect(render(0)).toContain('aria-valuenow="0"')
  const known = render(51.7, false, '导入')
  expect(known).toContain('aria-label="导入"')
  expect(known).toContain('aria-valuenow="52"')
  expect(known).toContain('data-process-progress')
  expect(render(100, true)).not.toMatch(/progressbar|aria-busy|aria-valuenow|data-process-progress/)
})
