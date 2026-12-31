// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import '../../i18n'
import { TestAssets } from './CustomCallTestLabel'
import { TemplateDetailBlock } from './ComfyuiTemplateLibrary'

it('reveals every cached asset and collapses to four', () => {
  const host = document.createElement('div')
  const root = createRoot(host)
  act(() => root.render(<TestAssets assets={['a','b','c','d','e','f']} />))
  const button = host.querySelector('button')!
  expect(button.textContent).toContain('2')
  expect(host.querySelectorAll('span')).toHaveLength(4)
  act(() => button.click())
  expect(host.querySelectorAll('span')).toHaveLength(6)
  act(() => button.click())
  expect(host.querySelectorAll('span')).toHaveLength(4)
  act(() => root.unmount())
})

it.each([[4,0],[0,6],[4,6],[3,5]])('lists all %i unknown nodes and %i files on overflow', (nodes, files) => {
  const host = document.createElement('div')
  const root = createRoot(host)
  const detail = {
    apiText: '', uiWorkflowText: '', enumOptions: [], serverReachable: true,
    unknownNodeTypes: Array.from({ length: nodes }, (_, i) => 'Node' + i),
    missingEnumValues: Array.from({ length: files }, (_, i) => ({ classType: 'Loader', inputKey: 'model', value: 'file' + i })),
  }
  const entry = { name: '', title: '', description: '', group: '', groupType: '', tags: [], tutorialUrl: '', thumbnailUrl: '' }
  act(() => root.render(<TemplateDetailBlock entry={entry} detail={detail} busy={false} onEnable={vi.fn()} />))
  const summary = host.querySelector('summary')
  if (nodes > 3 || files > 5) {
    expect(summary?.textContent).toContain(String(nodes))
    expect(summary?.textContent).toContain(String(files))
    summary!.click()
    expect(host.querySelector('details')?.open).toBe(true)
    expect(host.querySelectorAll('li')).toHaveLength(nodes + files)
  } else expect(summary).toBeNull()
  act(() => root.unmount())
})
