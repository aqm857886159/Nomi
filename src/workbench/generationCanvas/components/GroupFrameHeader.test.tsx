// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { createGenerationNode } from '../model/graphOps'
import { GroupFrameHeader } from './GroupFrameHeader'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
it.each(['zh-CN', 'en'])('exposes an explicit retry for idle results that the group would check (%s)', async locale => {
  await i18n.changeLanguage(locale)
  const nodes = Array.from({ length: 12 }, (_, i) => ({
    ...createGenerationNode({ id: String(i), kind: 'image' }),
    status: i < 7 ? 'idle' as const : 'error' as const,
    result: { id: String(i), url: 'local', type: 'image' as const, createdAt: 1 },
    error: i < 7 ? undefined : '429 Too Many Requests',
  }))
  useGenerationCanvasStore.setState({ nodes, edges: [] })
  const el = document.createElement('div')
  const root = createRoot(el)
  try {
    await act(async () => root.render(<GroupFrameHeader groupId="group" name="G" storyboard memberCount={12}
      memberNodeIds={nodes.map(node => node.id)} readOnly={false} editing={false} connectable={false}
      previewCount={null} onGenerate={vi.fn()} onEditingChange={vi.fn()} onRename={vi.fn()} onDescribe={vi.fn()} />))
    // 12 张都有原图，其中 5 张重做失败但原图仍在：有图就算完成，重做失败不减完成数，同时保留 5 个重试入口。
    expect(el.querySelector('[data-batch-counts]')?.textContent).toBe(locale === 'en' ? 'Done 12 · Retry 5 failed' : '已完成 12 · 重试失败的 5 个')
    expect(el.querySelector('[data-frame-generate-all]')?.textContent).toBe(i18n.t('generationCommon.canvas.group.generateAll'))
    await act(async () => useGenerationCanvasStore.setState({ nodes: nodes.map(n => ({ ...n, status: 'success' })) }))
    expect(el.querySelector('[data-batch-counts]')?.textContent).toBe(locale === 'en' ? 'Done 12' : '已完成 12')
    // 再加一格没有图又失败的真失败卡：不算完成（仍是 12），但计入失败数（6）。
    const withEmptyFailure = [
      ...nodes,
      { ...createGenerationNode({ id: '12', kind: 'image' }), status: 'error' as const, error: '429 Too Many Requests' },
    ]
    await act(async () => {
      useGenerationCanvasStore.setState({ nodes: withEmptyFailure, edges: [] })
      root.render(<GroupFrameHeader groupId="group" name="G" storyboard memberCount={withEmptyFailure.length}
        memberNodeIds={withEmptyFailure.map(node => node.id)} readOnly={false} editing={false} connectable={false}
        previewCount={null} onGenerate={vi.fn()} onEditingChange={vi.fn()} onRename={vi.fn()} onDescribe={vi.fn()} />)
    })
    expect(el.querySelector('[data-batch-counts]')?.textContent).toBe(locale === 'en' ? 'Done 12 · Retry 6 failed' : '已完成 12 · 重试失败的 6 个')
  } finally { await act(async () => root.unmount()) }
})
