import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptyStoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import { useWorkbenchStore } from '../../workbenchStore'
import { chooseAgentPlacement, collapseAgent, shownForm, useAgentFormStore } from '../../../ui/app-shell/shell/agentFormStore'
import { useAgentFormViewStore } from '../../../ui/app-shell/shell/agentFormViewStore'
import { useNodePointerStore } from './nodePointerStore'
import { returnToChat } from './revealNodeFromChat'
import { revealStoryboardFromChat } from './revealStoryboardFromChat'

const state = () => useWorkbenchStore.getState()
const blank = (id: string) => ({ id, version: 1 as const, title: id, updatedAt: 1, contentJson: { type: 'doc', content: [] } })
const go = () => revealStoryboardFromChat({ designId: 'op-1', documentId: 'doc', label: '护手霜' })
const saved = () => useAgentFormStore.getState().bySurface.storyboard

function reset(): void {
  useAgentFormViewStore.setState(useAgentFormViewStore.getInitialState(), true)
  useAgentFormStore.setState(useAgentFormStore.getInitialState(), true)
  useNodePointerStore.setState({ locatedNodeId: null, returnTo: null })
}

beforeEach(() => {
  reset()
  state().hydrateWorkbenchDocuments([blank('doc'), blank('other')], 'other')
  state().hydrateStoryboardDesigns({ doc: [{ id: 'op-1', documentId: 'doc', title: '护手霜', plan: { ...createEmptyStoryboardPlan(), title: '护手霜' }, committed: false, status: 'draft', sourceDocumentUpdatedAt: 1, createdAt: 1, updatedAt: 1 }] })
  state().setActiveDocumentId('other')
})
afterEach(() => { vi.unstubAllGlobals(); reset() })

describe('点一下对话里那条分镜 = 左边就是那一份', () => {
  it.each(['creation', 'generation', 'preview'] as const)('他在 %s 页、开着别的原稿：到那份分镜，对话跟过去', (page) => {
    chooseAgentPlacement(page, 'dock')
    state().setWorkspaceMode(page)
    go()
    expect([state().workspaceMode, state().activeDocumentId, state().activeStoryboardId]).toEqual(['storyboard', 'doc', 'op-1'])
    expect(shownForm('storyboard')).not.toBe('collapsed')
    expect(useNodePointerStore.getState().returnTo).toBeNull()
  })

  it('对话浮在镜头上面：先让开，「回到对话」一下就回来；他存的摆法不动', () => {
    vi.stubGlobal('window', { requestAnimationFrame: () => 0 })
    chooseAgentPlacement('storyboard', 'float')
    const before = saved()
    state().setWorkspaceMode('creation')
    go()
    expect(shownForm('storyboard')).toBe('collapsed')
    expect(useNodePointerStore.getState().returnTo).toEqual({ surface: 'storyboard', nodeId: 'op-1', label: '护手霜' })
    expect(saved()).toEqual(before)
    returnToChat()
    expect(shownForm('storyboard')).toBe('float')
    expect(state().activeStoryboardId).toBe('op-1')
  })

  it('他在原来那页把对话收着：过去也不替他打开', () => {
    collapseAgent('creation')
    collapseAgent('storyboard')
    state().setWorkspaceMode('creation')
    go()
    expect(shownForm('storyboard')).toBe('collapsed')
    expect(useNodePointerStore.getState().returnTo).toBeNull()
  })
})
