// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { MantineProvider } from '@mantine/core'
import i18n from '../../../i18n'
import { createGenerationNode } from '../../generationCanvas/model/graphOps'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { confirmAndRunNode } from '../../generationCanvas/runner/generationRunController'
import { GenerationListCardView } from './GenerationListCard'
import { GenerationListSectionHeader } from './GenerationListSectionHeader'
import type { GenerationListCard } from './generationListModel'

vi.mock('../../generationCanvas/runner/generationRunController', async original => ({
  ...await original<typeof import('../../generationCanvas/runner/generationRunController')>(),
  confirmAndRunNode: vi.fn(async () => 'started'),
}))
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
vi.stubGlobal('matchMedia', (media: string) => ({ media, matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
afterEach(() => vi.clearAllMocks())

it.each(['zh-CN', 'en'])('updates a live section and keeps retry and detail independent in %s', async locale => {
  await i18n.changeLanguage(locale)
  const zh = locale === 'zh-CN'
  const nodes = ['a', 'b', 'c'].map(id => ({
    ...createGenerationNode({ id, kind: 'image' }),
    status: id === 'c' ? 'error' as const : 'success' as const,
    error: id === 'c' ? '429 Too Many Requests' : undefined,
  }))
  useGenerationCanvasStore.setState({ nodes, edges: [] })
  const cards: GenerationListCard[] = nodes.map((node, i) => ({
    key: node.id, nodeId: node.id, variant: 'generation', storyboardShotNumber: i + 1,
    title: node.id, storyboardScope: null, referenceNodeIds: [], status: i === 2 ? 'failed' : 'done',
  }))
  const select = vi.fn()
  const el = document.createElement('div')
  const root = createRoot(el)
  try {
    await act(async () => root.render(<MantineProvider env="test">
      <GenerationListSectionHeader section={{ key: 'storyboard:d', kind: 'storyboard', title: 'Plan', groupId: null,
        storyboard: { designId: 'd', documentId: 'doc' }, cards, anchors: [], unreferencedAssetIds: [] }}
        collapsed={false} onToggle={vi.fn()} onOpenAnchor={vi.fn()} />
      <GenerationListCardView card={cards[2]} modelLabel={() => ''} defaultAspect={null} onSelect={select} onOpenInCanvas={vi.fn()} />
    </MantineProvider>))
    const counts = () => el.querySelector('[data-batch-counts]')?.textContent
    expect(counts()).toBe(zh ? '已完成 2 · 失败 1' : 'Done 2 · 1 failed')
    expect(el.querySelector('[data-section-header]')?.textContent).not.toContain(zh ? '已生成' : 'generated')
    const retry = el.querySelector<HTMLButtonElement>('[data-list-retry]')!
    const details = el.querySelector<HTMLButtonElement>('[data-list-open-detail]')!
    expect(retry.parentElement).toBe(details.parentElement)
    expect(el.querySelector('article[role=button],button button')).toBeNull()
    retry.click()
    expect(confirmAndRunNode).toHaveBeenCalledWith('c', { initiator: 'user' })
    expect(select).not.toHaveBeenCalled()
    details.click()
    expect(select).toHaveBeenCalledOnce()
    await act(async () => useGenerationCanvasStore.setState({ nodes: nodes.map(n => n.id === 'c'
      ? { ...n, error: 'NOMI_ERR::submission-unknown::The provider did not confirm this submission' } : n) }))
    expect(el.querySelector('[data-list-retry], [data-batch-retry]')).toBeNull()
    await act(async () => useGenerationCanvasStore.setState({ nodes: nodes.map(n => ({ ...n, status: 'success' })) }))
    expect(counts()).toBe(zh ? '已完成 3' : 'Done 3')
  } finally {
    await act(async () => root.unmount())
  }
})
