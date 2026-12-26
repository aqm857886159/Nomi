// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Editor } from '@tiptap/react'
import { desktopOnlyAction } from '../../siteDemo/kit/desktopOnly'
import i18n from '../../i18n'
import PromptEditor, { type PromptEditorProps } from './PromptEditor'
import { useAgentSlashMenu } from '../ai/resident/agentSlashMenu'
import type { ComposerPopover } from '../ai/v4/agentPanelV4Types'
import type { SkillListItemDto } from '../api/skillApi'
import { AgentPanelV4Composer, V4SkillPopover } from '../ai/v4/AgentPanelV4Composer'
import type { LibraryPrompt } from '../api/promptLibraryApi'
import { AiRewriteBar } from '../creation/aiRewrite/AiRewriteBar'
import { NodePromptOptimizer } from '../generationCanvas/nodes/NodePromptOptimizer'
import { canvasSlashMenu, useNodePromptRewrite } from '../generationCanvas/nodes/nodePromptRewrite'
import { NodePromptToolCluster } from '../generationCanvas/nodes/NodePromptToolCluster'
import { pickCanvasNode } from '../generationCanvas/store/canvasPickMode'
import NodeGenerationComposer from '../generationCanvas/nodes/NodeGenerationComposer'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import type { MentionSuggestionItem } from './AssetMentionSuggestionList'
import { runRewriteModel } from '../creation/aiRewrite/rewriteModel'
import { TooltipProvider } from '../../design'

vi.mock('../creation/aiRewrite/rewriteModel', () => ({ runRewriteModel: vi.fn() }))
vi.mock('../generationCanvas/nodes/NodeParameterControls', () => ({
  default: ({ footer }: { footer?: { tools: React.ReactNode } }) => footer
    ? <NodePromptToolCluster ariaLabel="Tools">{footer.tools}</NodePromptToolCluster> : null,
}))
const model = vi.mocked(runRewriteModel)

let root: Root
let editor: Editor
let draft: string
const pick = vi.fn()
const submit = vi.fn()
const rows = [
  { id: 'skill:night', section: 'Skills', name: 'Night', desc: 'Night scenes' },
  { id: 'skill:day', section: 'Skills', name: 'Day', desc: 'Day scenes' },
]
const menu = () => document.querySelector('[data-board="slash.kernel.panel"]')
const active = () => menu()?.querySelector('[aria-selected=true]')?.textContent
const type = async (text: string) => act(async () => { editor.view.dispatch(editor.state.tr.insertText(text)) })
const press = async (key: string, isComposing = false) => act(async () => {
  editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, isComposing }))
})

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList
  Range.prototype.getBoundingClientRect = () => new DOMRect()
  const el = document.createElement('div')
  document.body.append(el)
  root = createRoot(el)
  draft = '开头结尾'
  model.mockReset()
  pick.mockReset()
  submit.mockReset()
  await i18n.changeLanguage('zh-CN')
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const manage = vi.fn()
function Agent({ owner, ready }: { owner: PromptEditorProps['owner']; ready(editor: Editor): void }) {
  const [popover, setPopover] = React.useState<ComposerPopover | null>(null)
  const source = useAgentSlashMenu({
    popover, setPopover, onSelectSkill: pick, onSelectPrompt: pick,
    skills: rows.map(row => ({
      name: row.name.toLowerCase(), origin: 'builtin', description: row.desc, stageLabels: [],
      curation: { kind: 'skill', title: { 'zh-CN': row.name, en: row.name }, summary: { 'zh-CN': row.desc, en: row.desc } },
    } as unknown as SkillListItemDto)),
    promptItems: [], userPromptItems: [], selectedPromptId: null, activeSkillKey: null,
    getDraft: owner.getSnapshot, clearSlashDraft: () => { throw Error('whole draft cleared') }, focusComposer: vi.fn(),
  })
  return <AgentPanelV4Composer draft={{ ...owner, write(next, previous, mapping) { owner.write(next, previous, mapping); source.handleDraftWrite(next) } }}
    onEditorReady={ready} onSubmit={submit} openPopover={popover} onTogglePopover={source.togglePopover}
    onPopoverKeyDown={source.handleComposerKeyDown}
    popover={popover === 'skill' && <V4SkillPopover rows={source.commandRows} loading={false} autoFocus={false}
      pickerRef={source.pickerRef} onSelect={source.selectRow} onClose={source.dismissPopover} onManage={manage} />}
    mentionSearch={() => [{ key: 'cat', label: 'Cat', url: 'local:cat', group: 'current' }]} onMentionSelect={() => 1} />
}

async function mount(canvas = false) {
  const owner = { id: 'fixed', getSnapshot: () => draft, subscribe: () => () => {}, write: (next: string) => { draft = next } }
  const ready = (instance: Editor) => { editor = instance }
  const slashMenu: NonNullable<PromptEditorProps['slashMenu']> = {
    host: 'canvas',
    rows: query => rows.filter(row => row.name.toLowerCase().includes(query.toLowerCase())),
    onSelect: pick,
  }
  await act(async () => {
    root.render(<TooltipProvider>{canvas
      ? <PromptEditor owner={owner} onReady={ready} slashMenu={slashMenu} />
      : <Agent owner={owner} ready={ready} />
    }</TooltipProvider>)
  })
  await act(async () => { await vi.waitFor(() => expect(editor?.isInitialized && !editor.isDestroyed).toBe(true)) })
  await act(async () => { editor.commands.setTextSelection(3); editor.view.focus() })
}

it.each([
  { from: 4, to: 4 },
  { from: 2, to: 5 },
])('keeps the mounted PromptEditor draft and selection $from–$to while relabeling the composer', async ({ from, to }) => {
  await mount()
  await type('雨')
  await act(async () => { editor.commands.setTextSelection({ from, to }) })
  const input = editor.view.dom
  expect(input.getAttribute('aria-label')).toBe(i18n.t('agentPanelV4.message', { lng: 'zh-CN' }))

  for (const locale of ['en', 'zh-CN'] as const) {
    await act(async () => { await i18n.changeLanguage(locale) })
    expect(document.querySelector('.tiptap.ProseMirror[data-v4-control="input"]')).toBe(input)
    expect(input.getAttribute('contenteditable')).toBe('true')
    expect(input.getAttribute('aria-label')).toBe(i18n.t('agentPanelV4.message', { lng: locale }))
    expect(input.getAttribute('aria-multiline')).toBe('true')
    expect(input.textContent).toBe('开头雨结尾')
    expect(draft).toBe('开头雨结尾')
    expect(editor.state.selection).toMatchObject({ from, to })
    expect(document.getSelection()).toMatchObject({ anchorOffset: from - 1, focusOffset: to - 1 })
  }
})

describe('PromptSlashMenu on live editors', () => {
  it('explains why a composer without a menu binding cannot insert a slash', async () => {
    await act(async () => {
      root.render(<TooltipProvider><AgentPanelV4Composer onSubmit={submit} /></TooltipProvider>)
    })
    const trigger = document.querySelector<HTMLButtonElement>('[data-v4-control=skill]')!
    expect(trigger.disabled).toBe(true)
    expect(trigger.parentElement?.title).toBeTruthy()
  })

  it('keeps the canvas editor, caret and undo history across readOnly changes', async () => {
    const node = { id: 'shot', kind: 'image' as const, title: 'shot', position: { x: 0, y: 0 }, prompt: draft }
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [node], edges: [], groups: [], selectedNodeIds: [node.id] })
    const render = async (readOnly: boolean) => act(async () => {
      root.render(<TooltipProvider><NodeGenerationComposer host="inline" node={node} readOnly={readOnly}
        visualSize={{ width: 340, height: 192 }} onFeedback={vi.fn()} /></TooltipProvider>)
    })
    const current = () => document.querySelector<HTMLElement & { editor: Editor }>('[data-node-composer-prompt] .ProseMirror')!.editor
    await render(false)
    editor = current()
    await act(async () => { editor.commands.setTextSelection(3) })
    await type('雨')
    expect(editor.getText()).toBe('开头雨结尾')
    await render(true)
    expect(current() === editor).toBe(true)
    expect(editor.isEditable).toBe(false)
    await render(false)
    expect(current() === editor).toBe(true)
    expect(editor.isEditable).toBe(true)
    expect(editor.state.selection.from).toBe(4)
    await act(async () => { editor.commands.undo() })
    expect(editor.getText()).toBe('开头结尾')
  })

  it('refreshes an open @ when assets arrive and ignores the previous search finishing late', async () => {
    const owner = { id: 'fixed', getSnapshot: () => draft, subscribe: () => () => {}, write: (next: string) => { draft = next } }
    const item: MentionSuggestionItem = { key: 'cat', label: 'Cat', url: 'local:cat', group: 'library' }
    const upload = { openFilePicker: vi.fn(), inputRef: React.createRef<HTMLInputElement>(), onInputChange: vi.fn(), isDragging: false }
    const render = (mentionSearch: PromptEditorProps['mentionSearch']) =>
      root.render(<PromptEditor owner={owner} onReady={instance => { editor = instance }} mentionSearch={mentionSearch} mentionUpload={upload} />)
    let finish!: (items: MentionSuggestionItem[]) => void
    await act(async () => render(() => new Promise(resolve => { finish = resolve })))
    await act(async () => { await vi.waitFor(() => expect(editor?.isInitialized && !editor.isDestroyed).toBe(true)) })
    await type('@ca')
    const refreshed = vi.fn(async () => [item])
    await act(async () => render(refreshed))
    expect(refreshed).toHaveBeenCalledWith('ca')
    expect(active()).toContain('Cat')
    await act(async () => finish([]))
    expect(active()).toContain('Cat')
    await act(async () => render(() => []))
    expect(menu()?.querySelector('[role=status]')?.textContent).toBe(i18n.t('assetLibrary.mentionEmpty'))
    expect(menu()?.textContent).toContain(i18n.t('assetLibrary.mentionUpload'))
    act(() => render(() => [item]))
    expect(active()).toContain('Cat')
  })

  it('filters in the middle, wraps, ignores composing Enter and selects a chip without sending', async () => {
    await mount()
    await type('/')
    expect(active()).toContain('Night')
    await press('ArrowUp')
    expect(active()).toContain('Day')
    await press('ArrowDown')
    expect(active()).toContain('Night')
    await type('da')
    expect(menu()?.querySelectorAll('[role=option]')).toHaveLength(1)
    expect(active()).toContain('Day')
    expect(editor.view.dom.getAttribute('aria-activedescendant')).toBe(menu()?.querySelector('[role=option]')?.id)
    await press('Enter', true)
    expect(pick).not.toHaveBeenCalled()
    await press('Enter')
    expect(pick).toHaveBeenCalledExactlyOnceWith('day')
    expect(submit).not.toHaveBeenCalled()
    expect(draft).toBe('开头结尾')
    expect(menu()).toBeNull()
    await press('Enter')
    expect(submit).toHaveBeenCalledOnce()
  })

  it.each(['Escape', 'Tab', 'outside'])('dismisses on %s without removing user text or reopening on continued input', async key => {
    await mount(true)
    await type('/da')
    expect(menu()).toBeTruthy()
    if (key === 'outside') await act(async () => { document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })) })
    else await press(key)
    expect(menu()).toBeNull()
    await type('y')
    expect(menu()).toBeNull()
    expect(draft).toBe('开头/day结尾')
    expect(pick).not.toHaveBeenCalled()
  })

  it('the Skill button inserts / at the caret, then mouse selection preserves surrounding text', async () => {
    await mount()
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-v4-control=skill]')!.click() })
    expect(draft).toBe('开头/结尾')
    await act(async () => { menu()!.querySelector<HTMLButtonElement>('[role=option]')!.click() })
    expect(pick).toHaveBeenCalledOnce()
    expect(draft).toBe('开头结尾')
    expect(document.activeElement).toBe(editor.view.dom)
  })

  it('keeps selected text when opening Skill and dismisses through the library footer', async () => {
    await mount()
    await act(async () => { editor.commands.setTextSelection({ from: 1, to: 3 }) })
    await click(document.querySelector('[data-v4-control=skill]'))
    expect(draft).toBe('开头/结尾')
    expect(active()).toContain('Night')
    await click(board('slash.agent.footer'))
    expect(manage).toHaveBeenCalledOnce()
    expect(menu()).toBeNull()
    expect(draft).toBe('开头/结尾')
    await click(document.querySelector('[data-v4-control=skill]'))
    expect(active()).toContain('Night')
    await press('Enter')
    expect(draft).toBe('开头/结尾')
  })

  it('leaves pasted and restored slash text alone', async () => {
    await mount()
    await act(async () => { editor.view.dispatch(editor.state.tr.insertText('/day').setMeta('paste', true)) })
    expect(menu()).toBeNull()
    expect(draft).toBe('开头/day结尾')
    await act(async () => { editor.commands.setTextSelection(2); editor.commands.setTextSelection(7) })
    expect(menu()).toBeNull()
  })

  it('keeps a large library windowed, with keyboard access to the last row and local thumbnails only', async () => {
    const owner = { id: 'fixed', getSnapshot: () => draft, subscribe: () => () => {}, write: (next: string) => { draft = next } }
    const library = Array.from({ length: 615 }, (_, i) => ({
      id: String(i), name: 'Preset ' + i, desc: 'Scene', section: 'Presets', cover: 'https://example.test/poster.png',
    }))
    // jsdom has no layout. TanStack measures the viewport and its rows separately.
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(300)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(39)
    await act(async () => {
      root.render(<PromptEditor owner={owner} onReady={instance => { editor = instance }}
        slashMenu={{ host: 'canvas', rows: () => library, onSelect: pick }} />)
    })
    await act(async () => { await vi.waitFor(() => expect(editor?.isInitialized && !editor.isDestroyed).toBe(true)) })
    await type('/')
    expect(active()).toContain('Preset 0')
    expect(menu()!.querySelectorAll('[role=option]').length).toBeLessThan(30)
    expect(menu()!.querySelector('img,video')).toBeNull()
    await press('ArrowUp')
    expect(active()).toContain('Preset 614')
    await press('Enter')
    expect(pick).toHaveBeenCalledExactlyOnceWith(library[614])
  })

  it('guards empty results, and @ takes over without either Enter sending the message', async () => {
    await mount()
    await type('/zzz')
    expect(menu()?.textContent).toContain('没有匹配')
    await press('Enter')
    expect(draft).toBe('开头/zzz结尾')
    await type('@')
    expect(document.querySelectorAll('[data-board="slash.kernel.panel"]')).toHaveLength(1)
    expect(active()).toContain('Cat')
    await press('Enter')
    expect(draft).toContain('@[asset:')
    expect(submit).not.toHaveBeenCalled()
    expect(pick).not.toHaveBeenCalled()
  })

  it.each(['zh-CN', 'en'])('localizes menu hint, action and stale result in %s', async locale => {
    await i18n.changeLanguage(locale)
    expect(i18n.t('generationCommon.optimizer.aria')).toMatch(locale === 'zh-CN' ? /Nomi.*帮写/ : /Write.*Nomi/)
    expect(i18n.t('generationCommon.optimizer.stale')).toMatch(locale === 'zh-CN' ? /原文.*改过/ : /prompt changed/)
    expect(i18n.t('generationCommon.slash.hint')).toMatch(/@.*\//)
  })
})

const prompt = {
  id: 'fog', prompt: 'fog\nrain', title: 'Morning fog', mediaType: 'image', mediaUrl: '', origin: 'user',
  promptType: 'image', tags: [], source: '', sourceId: 'user', sourceUrl: '', referenceImages: [{ url: 'local:rain' }],
} satisfies LibraryPrompt

function Canvas({ connected }: { connected: boolean }) {
  const [current, setCurrent] = React.useState<Editor | null>(null)
  const rewrite = useNodePromptRewrite(current, 'node', true)
  return <TooltipProvider>
    <PromptEditor
      owner={{ id: 'fixed', subscribe: () => () => {}, getSnapshot: () => draft, write: next => { draft = next } }}
      onReady={instance => { editor = instance; setCurrent(instance) }}
      placeholder={i18n.t('generationCommon.slash.hint')}
      slashMenu={canvasSlashMenu({ items: [prompt], hasTextModel: connected, rewrite, isVideo: false, getDraft: () => draft, onPrompt: pick })}
    />
    <AiRewriteBar editor={current} rewrite={rewrite} hasTextModel={connected} />
    <NodePromptOptimizer rewrite={rewrite} isVideo={false} />
  </TooltipProvider>
}

async function canvas(text: string, connected = true) {
  draft = text
  await act(async () => { root.render(<Canvas connected={connected} />) })
  await act(async () => { await vi.waitFor(() => expect(editor?.isInitialized && !editor.isDestroyed).toBe(true)) })
  await act(async () => { editor.commands.setTextSelection(1 + text.length); editor.view.focus() })
}
const board = (id: string) => document.querySelector<HTMLElement>('[data-board="' + id + '"]')
const barKey = async (key: string) => act(async () => {
  board('assist.bar')!.querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
})
const click = async (element: HTMLElement | null) => act(async () => { element!.click() })

describe('PromptAssistInline and canvas slash commands', () => {
  it.each([['/assist', 'en'], ['/帮写', 'zh-CN'], ['/帮写', 'en']])('opens a direct %s match in %s without a no-results notice', async (query, locale) => {
    await i18n.changeLanguage(locale)
    await canvas('rain')
    await type(query)
    expect(board('slash.canvas.tool-assist')).toBeTruthy()
    expect(board('slash.empty-match')).toBeNull()
    await press('Enter')
    expect(board('assist.bar')).toBeTruthy()
  })

  it.each(['zh-CN', 'en'])('site demo intercepts only the inline submit for %s', async locale => {
    await i18n.changeLanguage(locale)
    await canvas('rain')
    expect(desktopOnlyAction(board('assist.trigger'))).toBeNull()
    await click(board('assist.trigger'))
    const send = board('assist.bar')!.querySelector('button')!
    expect(send.getAttribute('aria-label')).toBe(i18n.t('creationAi.rewrite.send'))
    expect(desktopOnlyAction(send.querySelector('svg'))).toMatchObject({ why: 'local' })
  })

  it('inserts a matching local preset in place, even without a model, and undoes it once', async () => {
    await canvas('开头结尾', false)
    await act(async () => { editor.commands.setTextSelection(3) })
    await type('/')
    expect(menu()?.querySelectorAll('[aria-disabled=true]')).toHaveLength(2)
    expect(active()).toContain(prompt.title)
    await type('morning fog')
    await press('Enter')
    expect(draft).toBe('开头fog\nrain结尾')
    expect(pick).toHaveBeenCalledExactlyOnceWith(prompt)
    expect(model).not.toHaveBeenCalled()
    await act(async () => { editor.commands.undo() })
    expect(draft).toBe('开头/morning fog结尾')
    expect(menu()).toBeNull()
  })

  it.each(['zh-CN', 'en'])('shows both tools, fallback, and the localized model link in %s', async locale => {
    await i18n.changeLanguage(locale)
    await canvas('rain', false)
    await type('/zzzz')
    expect(board('slash.empty-match')?.textContent).toBe(i18n.t('libraries.prompt.noMatch'))
    expect(board('slash.canvas.tool-assist')?.textContent).toContain(i18n.t('generationCommon.slash.connectFirst'))
    await press('Enter')
    expect(draft).toBe('rain/zzzz')
    await press('Escape')
    expect(board('assist.trigger')?.getAttribute('aria-label')).toBe(i18n.t('generationCommon.optimizer.aria'))
    await click(board('assist.trigger'))
    expect(board('assist.no-text-model')?.textContent).toContain(i18n.t('creationAi.rewrite.noTextModel'))
    await barKey('Enter')
    expect(model).not.toHaveBeenCalled()
    await barKey('Escape')
    expect(board('assist.bar')).toBeNull()
    expect(draft).toBe('rain/zzzz')
  })

  it('only sends on explicit input, retries a failure and previews before Enter commits', async () => {
    await canvas('rain')
    await type('/')
    await press('Enter')
    expect(draft).toBe('rain')
    expect(document.activeElement).toBe(board('assist.bar')?.querySelector('input'))
    expect(model).not.toHaveBeenCalled()
    model.mockResolvedValueOnce({ ok: false, aborted: false, reason: 'offline' })
      .mockResolvedValueOnce({ ok: true, text: 'fog' })
    await barKey('Enter')
    expect(board('assist.failed')?.textContent).toContain('offline')
    expect(draft).toBe('rain')
    await click(board('assist.bar')!.querySelector('button'))
    expect(model).toHaveBeenCalledTimes(2)
    expect(board('assist.diff')?.querySelector('.nomi-ai-rewrite-del')?.textContent).toBe('rain')
    expect(board('assist.diff')?.querySelector('[data-rewrite-add]')?.textContent).toBe('fog')
    expect(board('assist.accept-discard')?.querySelectorAll('button')).toHaveLength(2)
    expect(draft).toBe('rain')
    await barKey('Enter')
    expect(draft).toBe('fog')
    expect(board('assist.bar')).toBeNull()
    await act(async () => { editor.commands.undo() })
    expect(draft).toBe('rain')
  })

  it('allows an idea over an empty prompt and never treats the accepted text as a new command', async () => {
    await canvas('')
    await click(board('assist.trigger'))
    const input = board('assist.empty-prompt-idea')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'night')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    model.mockResolvedValueOnce({ ok: true, text: '/night/day' })
    await barKey('Enter')
    expect(board('assist.diff')?.querySelector('[data-rewrite-add]')?.textContent).toBe('/night/day')
    expect(draft).toBe('')
    await barKey('Enter')
    expect(draft).toBe('/night/day')
    expect(menu()).toBeNull()
  })

  it('rejects blank submissions, displays unchanged, and cancels a result without a write', async () => {
    await canvas('')
    await click(board('assist.trigger'))
    expect(board('assist.empty-prompt-idea')).toBeTruthy()
    await barKey('Enter')
    expect(model).not.toHaveBeenCalled()
    await barKey('Escape')
    await type('rain')
    await click(board('assist.trigger'))
    model.mockResolvedValueOnce({ ok: false, aborted: false, reason: 'same', code: 'unchanged' })
      .mockResolvedValueOnce({ ok: true, text: 'fog' })
    await barKey('Enter')
    expect(board('assist.unchanged')).toBeTruthy()
    expect(board('assist.accept-discard')).toBeNull()
    await barKey('Enter')
    await click(document.querySelector('[data-rewrite-action=discard]'))
    expect(draft).toBe('rain')
    expect(board('assist.diff')).toBeNull()
    expect(board('assist.bar')).toBeNull()
  })

  it('disarms a running request on user edit and ignores a late completion', async () => {
    await canvas('rain')
    let finish!: () => void
    model.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ ok: true, text: 'late' }) }))
    await click(board('assist.trigger'))
    await barKey('Enter')
    expect(board('assist.pending')).toBeTruthy()
    await type(' today')
    await act(async () => finish())
    expect(model.mock.calls[0]![0].signal.aborted).toBe(true)
    expect(board('assist.stale')?.textContent).toBe(i18n.t('generationCommon.optimizer.stale'))
    expect(board('assist.accept-discard')).toBeNull()
    expect(draft).toBe('rain today')
  })
})

describe('canvas @ references', () => {
  const store = useGenerationCanvasStore
  const link = () => board('mention.link')
  const open = () => click(board('mention.trigger'))
  const highlighted = () => document.querySelector('[data-mention-hover-highlight]')?.getAttribute('data-mention-source')
  async function composer(prompt = '') {
    vi.stubGlobal('CSS', { escape: (value: string) => value })
    const shot = { id: 'shot', kind: 'image' as const, title: 'shot', position: { x: 500, y: 0 }, prompt, categoryId: 'shots' as const }
    const nodes = ['Rain', '小张'].map((title, i) => ({
      ...shot, title, id: 'src' + i, position: { x: i * 50, y: 0 },
      result: { id: 'r' + i, type: 'image' as const, url: 'nomi-local://asset/' + i + '.png', createdAt: 1 },
    }))
    store.getState().restoreSnapshot({ nodes: [shot, ...nodes], edges: [], groups: [], selectedNodeIds: [shot.id] })
    function Composer() {
      const node = store(state => state.nodes.find(n => n.id === shot.id)!)
      return <TooltipProvider><NodeGenerationComposer host="inline" node={node}
        visualSize={{ width: 340, height: 192 }} onFeedback={vi.fn()} /></TooltipProvider>
    }
    for (const source of nodes) {
      const wrapper = document.createElement('div')
      wrapper.dataset.mentionSource = source.id
      document.body.append(wrapper)
    }
    await act(async () => root.render(<Composer />))
    editor = document.querySelector<HTMLElement & { editor: Editor }>('[data-node-composer-prompt] .ProseMirror')!.editor
    await act(async () => { await vi.waitFor(() => expect(editor.isInitialized).toBe(true)) })
    await act(async () => { editor.commands.focus('end') })
  }

  it('opens with the permanent button, highlights on hover and arrows, clears on leave, close and unmount', async () => {
    await composer()
    expect(board('mention.trigger')?.classList.contains('size-7')).toBe(true)
    expect(board('slash.placeholder-hint')?.getAttribute('data-placeholder')).not.toContain('@')
    expect(link()).toBeNull()
    await open()
    expect(menu()?.textContent).toContain('推荐')
    expect(menu()?.textContent).not.toContain('连上')
    expect(board('mention.actions')?.textContent).toContain(i18n.t('assetLibrary.mentionUpload'))
    expect(highlighted()).toBe('src1')
    await press('ArrowDown')
    expect(highlighted()).toBe('src0')
    const first = menu()!.querySelector('[role=option]')!
    await act(async () => { first.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    expect(highlighted()).toBe('src1')
    await act(async () => { first.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })) })
    expect(highlighted()).toBeUndefined()
    await press('ArrowDown')
    expect(highlighted()).toBe('src0')
    await press('Escape')
    expect(highlighted()).toBeUndefined()
    await open()
    expect(highlighted()).toBeTruthy()
    await act(async () => root.render(null))
    expect(highlighted()).toBeUndefined()
  })

  it('keeps IME text when the mouse opens @ and routes upload through the file input', async () => {
    await composer()
    await act(async () => {
      editor.view.dom.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
      editor.view.dispatch(editor.state.tr.insertText('林薇'))
      editor.view.dom.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '林薇' }))
    })
    await open()
    const input = document.querySelector<HTMLInputElement>('input[type=file]')!
    const choose = vi.spyOn(input, 'click')
    await click(board('mention.actions')!.querySelectorAll('button')[1]!)
    expect(choose).toHaveBeenCalledTimes(1)
    expect(editor.getText()).toBe('林薇')
    expect(menu()).toBeNull()
    expect(store.getState().edges).toHaveLength(0)
  })

  it('picks a source via the canvas layer and consumes the trigger', async () => {
    await composer()
    await open()
    await click(board('mention.actions')!.querySelector('button'))
    expect(menu()).toBeNull()
    await act(async () => { expect(pickCanvasNode('src0')).toBe(true) })
    expect(store.getState().edges).toMatchObject([{ source: 'src0', target: 'shot' }])
    expect(store.getState().nodes.find(n => n.id === 'shot')?.prompt).toMatch(/^@\[asset:/)
  })

  it.each(['zh-CN', 'en'])('only shows a matching count until the click lands in %s', async locale => {
    await i18n.changeLanguage(locale)
    await composer()
    await type('小张 Rain')
    expect(document.querySelector('[data-auto-link-count]')?.textContent).toBe('2')
    expect(link()?.getAttribute('aria-label')).toBe(i18n.t('assetLibrary.mentionAutoLink', { count: 2 }))
    expect(store.getState().edges).toHaveLength(0)
    await click(link())
    expect(link()).toBeNull()
    expect(board('mention.trigger')).toBeTruthy()
    expect(store.getState().edges).toHaveLength(2)
    expect(store.getState().nodes.find(n => n.id === 'shot')?.prompt?.match(/@\[asset:/g)).toHaveLength(2)
    expect(editor.getJSON().content?.[0]?.content?.filter(item => item.type === 'assetMention')).toHaveLength(2)
  })
})
