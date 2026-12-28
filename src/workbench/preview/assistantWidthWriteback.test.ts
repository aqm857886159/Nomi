import { createLayoutHistory } from '../history/historyMiddleware'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../ui/notificationPolicy', () => ({ notify: vi.fn() }))

import { handleCapabilityApply } from '../capability/capabilityApplyHandler'
import { readCurrentWorkbenchProjectPayload, restoreWorkbenchProjectPayload } from '../project/workbenchProjectSession'
import { useWorkbenchStore } from '../workbenchStore'
import { EDITING_PANEL_DEFAULTS } from './panelLayout'

/**
 * 「窗口一窄，Agent 面板宽被写成 300，拉回来还是 300」（用户 2026-11-07；方向检查
 * docs/engineering/direction-checks/2026-11-08-workbench-shell-width-writeback.md）。
 *
 * 旧测试量的是纯函数 clampAssistantWidth（函数确实不改没超限的宽），会写存档的是 store 的写入口——尺子量错了层。
 * 这里换成写口普查：把窗口设成 700，按根因合同 doors 清单把会经过写入咽喉 clampEditingPanelLayout 的入口逐个调一遍，
 * 读 store 里的 assistantWidth 与 persistRevision。
 * 窗口大小只影响显示（Grid 让步，assistantDockColumns）；只有人亲手拖时，拖到哪由那一栏自己按视口收上限（AssistantPane）。
 */
const STORED = 450
const NARROW_WINDOW = 700

function seed(): number {
  useWorkbenchStore.setState({
    editingPanelLayout: { ...EDITING_PANEL_DEFAULTS, assistantWidth: STORED },
    editingPanelHistory: createLayoutHistory(),
    projectAgentDockCollapsed: false,
  })
  return useWorkbenchStore.getState().persistRevision
}

describe('窄窗下每个写入口都不把窗口大小写进 Agent 面板宽', () => {
  beforeEach(() => {
    vi.stubGlobal('window', { innerWidth: NARROW_WINDOW, dispatchEvent: vi.fn() })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('Agent layout.write（只改别的栏）：面板宽原样，落盘游标只因那一栏动', async () => {
    const before = seed()
    await handleCapabilityApply('layout.write', { layout: { sourceWidth: 260 } })
    const state = useWorkbenchStore.getState()
    expect(state.editingPanelLayout.assistantWidth).toBe(STORED)
    expect(state.editingPanelLayout.sourceWidth).toBe(260)
    expect(state.persistRevision).toBe(before + 1)
  })

  it('Agent layout.write 给的面板宽：只夹静态界 300–600，不按窗口钳', async () => {
    seed()
    await handleCapabilityApply('layout.write', { layout: { assistantWidth: 520 } })
    expect(useWorkbenchStore.getState().editingPanelLayout.assistantWidth).toBe(520)
    await handleCapabilityApply('layout.write', { layout: { assistantWidth: 900 } })
    expect(useWorkbenchStore.getState().editingPanelLayout.assistantWidth).toBe(600)
  })

  it('打开项目还原：存的 450 在窄窗里读回来还是 450，落盘物里的布局一个字节不变', () => {
    seed()
    const savedLayout = { ...EDITING_PANEL_DEFAULTS, assistantWidth: STORED }
    const saved = { ...readCurrentWorkbenchProjectPayload(), editingPanelLayout: savedLayout }
    useWorkbenchStore.setState({ editingPanelLayout: EDITING_PANEL_DEFAULTS })
    restoreWorkbenchProjectPayload(saved)
    expect(useWorkbenchStore.getState().editingPanelLayout.assistantWidth).toBe(STORED)
    expect(JSON.stringify(readCurrentWorkbenchProjectPayload().editingPanelLayout)).toBe(JSON.stringify(savedLayout))
  })

  it('剪辑页开合片库：面板宽原样', () => {
    seed()
    useWorkbenchStore.getState().showEditingPanel('source', false)
    expect(useWorkbenchStore.getState().editingPanelLayout.assistantWidth).toBe(STORED)
  })

  it('剪辑页拖片库 / 时间轴、换布局：面板宽原样', () => {
    const before = seed()
    useWorkbenchStore.getState().syncEditingPanelSize({ sourceWidth: 300 })
    useWorkbenchStore.getState().syncEditingPanelSize({ timelineHeight: 240 })
    useWorkbenchStore.getState().setEditingPanelPreset('focus')
    const state = useWorkbenchStore.getState()
    expect(state.editingPanelLayout.assistantWidth).toBe(STORED)
    expect(state.persistRevision).toBeGreaterThan(before)
    // 什么都没变的同步：不 bump（窗口来回拖不让项目变脏）。
    const settled = state.persistRevision
    useWorkbenchStore.getState().syncEditingPanelSize({ sourceWidth: state.editingPanelLayout.sourceWidth })
    expect(useWorkbenchStore.getState().persistRevision).toBe(settled)
  })
})

describe('结构：写面板宽的咽喉不读窗口，窗口宽只影响显示', () => {
  const read = (rel: string) => fs.readFileSync(path.resolve(__dirname, rel), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')

  it.each(['./panelLayout.ts', './editingPanelLayoutSlice.ts'])('%s 里没有 window.innerWidth / clampAssistantWidth', (rel) => {
    const source = read(rel)
    expect(source).not.toMatch(/\bwindow\s*\.\s*innerWidth\b/)
    expect(source).not.toContain('clampAssistantWidth')
  })

  it('外壳组合根不监听窗口去改面板宽', () => {
    const source = read('../WorkbenchShell.tsx')
    expect(source).not.toContain('assistantWidthMaxFor')
    expect(source).not.toContain('syncEditingPanelSize')
  })

  it.each([
    '../creation/CreationWorkspace.tsx',
    '../creation/storyboard/StoryboardWorkspace.tsx',
    '../generation/GenerationWorkspace.tsx',
  ])('%s 的停靠两列出自唯一出处 assistantDockColumns*，不再自己拼「1fr + 存的宽」', (rel) => {
    const source = read(rel)
    expect(source).toMatch(/assistantDockColumns(Animated)?\(/)
    expect(source).not.toMatch(/gridTemplateColumns:[^\n]*minmax\(0,\s*1fr\)\s+(\$\{|var\()/)
    expect(source).not.toMatch(/grid-cols-\[minmax\(0,1fr\)_/)
  })
})
