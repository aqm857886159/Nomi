// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { useWorkbenchStore } from '../workbenchStore'
import type { SkillGalleryEntry } from './skillGallery'
import { SkillLibraryContent } from './SkillLibraryPanel'

const actions = vi.hoisted(() => ({ open: vi.fn(), used: vi.fn(), importPackage: vi.fn() }))
vi.mock('../../ui/app-shell/shell/agentFormStore', async original => ({
  ...await original<typeof import('../../ui/app-shell/shell/agentFormStore')>(), openAgent: actions.open,
}))
vi.mock('../library/libraryDiscovery', async original => ({
  ...await original<typeof import('../library/libraryDiscovery')>(), markLibraryUsed: actions.used,
}))
vi.mock('./useWorkbenchSkills', () => ({
  useWorkbenchSkills: () => ({ items: ['sky', 'river'].map(name => ({ origin: 'user', name, directoryName: name, neededProviders: [] })), importPackage: actions.importPackage }),
}))
// jsdom 没有虚拟列表的可见高度。保留真实卡片、抽屉的选择与提交、工作台草稿写口。
vi.mock('../library/LibrarySectionList', () => ({
  LibrarySectionList: ({ views, renderItem }: {
    views: { items: SkillGalleryEntry[] }[]
    renderItem: (item: SkillGalleryEntry) => React.ReactNode
  }) => <>{views.flatMap(view => view.items).map(item => <div key={item.id}>{renderItem(item)}</div>)}</>,
}))
vi.mock('./SkillDetail', () => ({
  SkillDetail: ({ onAddToChat, addToChatBlockedReason }: { onAddToChat: () => void; addToChatBlockedReason?: string }) =>
    <button data-add disabled={Boolean(addToChatBlockedReason)} title={addToChatBlockedReason} onClick={onAddToChat} />,
}))

function drawer() {
  const container = document.createElement('div')
  const root = createRoot(container)
  act(() => root.render(<SkillLibraryContent host="drawer" toolbarHost={null} />))
  return {
    select: (name: string) => act(() => { container.querySelector<HTMLButtonElement>('[data-skill-card="skill:' + name + '"]')!.click() }),
    add: () => container.querySelector<HTMLButtonElement>('[data-add]')!,
    importFile: (file: File) => act(async () => {
      const input = container.querySelector<HTMLInputElement>('input[type="file"]')!
      Object.defineProperty(input, 'files', { value: [file], configurable: true })
      input.dispatchEvent(new Event('change', { bubbles: true }))
      await vi.waitFor(() => expect(actions.importPackage).toHaveBeenCalled())
    }),
    text: () => container.textContent ?? '',
    close: () => act(() => root.unmount()),
  }
}

it('从分镜放进对话不会切正文或换掉草稿', () => {
  const state = useWorkbenchStore.getState
  const before = state()
  actions.open.mockClear()
  useWorkbenchStore.setState({ workspaceMode: 'storyboard', activeStoryboardId: 'table', projectAgentDraft: '镜头 3', creationActiveSkill: null })
  const ui = drawer()
  try {
    ui.select('sky')
    act(() => ui.add().click())
    expect(state()).toMatchObject({ workspaceMode: 'storyboard', activeStoryboardId: 'table', projectAgentDraft: '镜头 3', creationActiveSkill: { key: 'sky' } })
    expect(actions.open).toHaveBeenCalledWith('storyboard')
  } finally {
    ui.close()
    useWorkbenchStore.setState(before, true)
  }
})

it('另一项已有占用时不覆盖，不记使用。原项移除后才允许放入', () => {
  const state = useWorkbenchStore.getState
  const before = state()
  actions.used.mockClear()
  useWorkbenchStore.setState({ workspaceMode: 'generation', creationActiveSkill: { key: 'sky', contentHash: 'pinned' } })
  const revision = state().projectAgentDraftRevision
  const ui = drawer()
  try {
    ui.select('river')
    const add = ui.add()
    act(() => add.click())
    expect(state().creationActiveSkill).toEqual({ key: 'sky', contentHash: 'pinned' })
    expect(state().projectAgentDraftRevision).toBe(revision)
    expect(actions.used).not.toHaveBeenCalled()
    expect(add.disabled).toBe(true)
    expect(add.title).toBeTruthy()
    act(() => state().setCreationActiveSkill(null))
    expect(ui.add().disabled).toBe(false)
    act(() => ui.add().click())
    expect(state().creationActiveSkill).toEqual({ key: 'river' })
    expect(actions.used).toHaveBeenCalledWith('skill', 'river')
    expect(state().workspaceMode).toBe('generation')
  } finally {
    ui.close()
    useWorkbenchStore.setState(before, true)
  }
})

it('导入的技能带脚本时回执说清楚，不带就不提', async () => {
  const file = Object.assign(new File([], 'SKILL.md'), { text: async () => '---\nname: kit\ndescription: d\n---\n\n# body' }) // jsdom 的 File 没有 text()
  for (const [scriptCount, shown] of [[2, true], [0, false]] as const) {
    actions.importPackage.mockReset().mockReturnValue({ ok: true, skillName: 'kit', scriptCount })
    const ui = drawer()
    try {
      await ui.importFile(file)
      expect(ui.text().includes('助手用它时可能会运行')).toBe(shown)
    } finally { ui.close() }
  }
})
