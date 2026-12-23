import React, { type JSX } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AgentPanelV4Panel } from './ai/v4/AgentPanelV4Panel'
import { describe, expect, it } from 'vitest'
import { WorkspacePanelFrameContext, useWorkspacePanelFrame, workspacePanelFrame, workspacePanelHeader } from './WorkspacePanelFrame'

// 介入槽的写口在生产里是必填（R28）。测试里显式给一份空壳，表示「这一格不验行为」。
const NO_HANDLERS = { onPlanToggle: () => undefined, onCollapsePlan: () => undefined }

function Probe(): JSX.Element {
  return React.createElement('section', { 'data-enabled': useWorkspacePanelFrame(), className: workspacePanelFrame }, React.createElement('header', { className: workspacePanelHeader }))
}
describe('creation workspace frame boundary', () => {
  it('does not enable creation geometry for standalone or other workspace consumers', () => {
    expect(renderToStaticMarkup(React.createElement(Probe))).toContain('data-enabled="false"')
  })
  it('shares the approved frame and header for all descendants of the creation host', () => {
    const html = renderToStaticMarkup(React.createElement(WorkspacePanelFrameContext.Provider, { value: true }, React.createElement(Probe), React.createElement(Probe), React.createElement(Probe)))
    expect(html.match(/data-enabled="true"/g)).toHaveLength(3)
    expect(workspacePanelFrame).toContain('rounded-panel bg-nomi-paper ring-1 ring-nomi-line-soft')
    expect(workspacePanelFrame).toContain('shadow-none')
    expect(workspacePanelHeader).toContain('h-[52px] px-3 py-0')
  })
})

it('keeps the real Agent body identical and uses the 52px header inside and outside creation', () => {
  const panel = React.createElement(AgentPanelV4Panel, { slotHandlers: NO_HANDLERS, flow: [], context: {} })
  const original = renderToStaticMarkup(panel)
  const creation = renderToStaticMarkup(React.createElement(WorkspacePanelFrameContext.Provider, { value: true }, panel))
  for (const html of [original, creation]) {
    const header = html.match(/<header\b[^>]*>/)?.[0]
    expect(header).toContain('h-[52px]')
  }
  expect(creation.split('</header>')[1]).toBe(original.split('</header>')[1])
})
