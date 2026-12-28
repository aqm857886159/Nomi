// @vitest-environment jsdom
// 节点没选中时底栏（模型下拉住在那里）没挂载：失败卡上的「换个模型」要先选中节点、再把下拉点开。
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { NodeErrorReport } from './NodeErrorReport'

let host: HTMLDivElement
let root: Root

beforeEach(async () => {
  await i18n.changeLanguage('zh-CN')
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('CSS', { escape: (value: string) => value }) // jsdom 没有 CSS.escape
  host = document.body.appendChild(document.createElement('div'))
  host.setAttribute('data-node-id', 'n1')
  root = createRoot(host.appendChild(document.createElement('div')))
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('失败卡「换个模型」', () => {
  it('节点没选中也打开模型选择', async () => {
    const opened = vi.fn()
    vi.spyOn(useGenerationCanvasStore.getState(), 'selectNode').mockImplementation(() => {
      const trigger = document.createElement('button')
      trigger.setAttribute('aria-label', i18n.t('generationCommon.parameters.model'))
      trigger.scrollIntoView = () => undefined
      trigger.addEventListener('click', opened)
      host.appendChild(trigger)
    })
    await act(async () => root.render(<MantineProvider env="test">
      <NodeErrorReport nodeId="n1" message="Mundane malfunction" onRetry={vi.fn()} />
    </MantineProvider>))
    const button = [...host.querySelectorAll('button')].find((candidate) => candidate.textContent?.includes(i18n.t('generationCommon.observability.action.switchModel.main')))!
    await act(async () => { button.click(); await new Promise((resolve) => setTimeout(resolve, 200)) })
    expect(opened).toHaveBeenCalledTimes(1)
  })

  it('列表详情和隐藏画布有同一节点时，只打开详情里的模型下拉，不重试', async () => {
    const select = vi.spyOn(useGenerationCanvasStore.getState(), 'selectNode').mockImplementation(() => undefined)
    const retry = vi.fn()
    const addPicker = (parent: HTMLElement) => {
      const trigger = parent.appendChild(document.createElement('button'))
      trigger.setAttribute('aria-label', i18n.t('generationCommon.parameters.model'))
      trigger.scrollIntoView = () => undefined
      const opened = vi.fn()
      trigger.addEventListener('click', opened)
      return { trigger, opened }
    }
    const stage = document.createElement('section')
    stage.className = 'generation-canvas-v2__stage'
    stage.setAttribute('inert', '')
    const card = stage.appendChild(document.createElement('article'))
    card.dataset.nodeId = 'n1'
    // 留有布局矩形的后台画布仍可能满足旧的相交判据。
    stage.getBoundingClientRect = () => new DOMRect(0, 0, 800, 600)
    card.getBoundingClientRect = () => new DOMRect(10, 10, 200, 120)
    const canvas = addPicker(card)
    host.before(stage)
    try {
      host.setAttribute('data-list-detail', '')
      const composer = host.appendChild(document.createElement('div'))
      composer.setAttribute('data-inspector-composer', '')
      const detail = addPicker(composer)
      await act(async () => root.render(<MantineProvider env="test">
        <NodeErrorReport nodeId="n1" message="Mundane malfunction" onRetry={retry} />
      </MantineProvider>))
      const label = i18n.t('generationCommon.observability.action.switchModel.main')
      const action = [...host.querySelectorAll('button')].find(button => button.textContent?.includes(label))!
      await act(async () => { action.click() })
      expect(detail.opened).toHaveBeenCalledTimes(1)
      expect(document.activeElement).toBe(detail.trigger)
      expect(canvas.opened).not.toHaveBeenCalled()
      expect(select).not.toHaveBeenCalled()
      expect(retry).not.toHaveBeenCalled()
    } finally {
      stage.remove()
    }
  })
})
