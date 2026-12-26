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
})
