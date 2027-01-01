// @vitest-environment jsdom
import React, { act } from 'react'
import { HeadlessMantineProvider } from '@mantine/core'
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
import { NodePromptAssistNotice } from '../generationCanvas/nodes/NodePromptAssistNotice'
import { NodePromptOptimizer } from '../generationCanvas/nodes/NodePromptOptimizer'
import { canvasSlashMenu, useNodePromptAssist } from '../generationCanvas/nodes/nodePromptRewrite'
import { NodePromptToolCluster } from '../generationCanvas/nodes/NodePromptToolCluster'
import { pickCanvasNode } from '../generationCanvas/store/canvasPickMode'
import NodeGenerationComposer from '../generationCanvas/nodes/NodeGenerationComposer'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { resetSendCostUnitForTest, setSendCostUnit } from '../generationCanvas/spend/sendCostUnitStore'
import type { MentionSuggestionItem } from './AssetMentionSuggestionList'
import { runRewriteModel } from '../creation/aiRewrite/rewriteModel'
import { TooltipProvider } from '../../design'

vi.mock('../creation/aiRewrite/rewriteModel', () => ({ runRewriteModel: vi.fn() }))
vi.mock('../api/promptLibraryApi', async original => ({
  ...await original<typeof import('../api/promptLibraryApi')>(), getTextBrain: async () => ({ vendor: 'apimart', modelKey: 'gemini-4-neon' }),
}))
vi.mock('../generationCanvas/nodes/NodeParameterControls', () => ({
  default: ({ footer, onOpenMentions }: { footer?: { tools: React.ReactNode }; onOpenMentions?: () => void }) => footer
    ? <NodePromptToolCluster ariaLabel="Tools">{footer.tools}</NodePromptToolCluster>
    : onOpenMentions ? <button data-reference-entry="true" onClick={onOpenMentions} /> : null,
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
  })
  return <AgentPanelV4Composer draft={{ ...owner, write(next, previous, mapping) { owner.write(next, previous, mapping) } }}
    onEditorReady={ready} onSubmit={submit} openPopover={popover} onTogglePopover={source.togglePopover}
    onPopoverKeyDown={source.handleComposerKeyDown}
    popover={popover === 'skill' && <V4SkillPopover rows={source.commandRows} loading={false}
      pickerRef={source.pickerRef} onSelect={source.selectRow} onManage={manage} />}
    mentionSearch={() => [{ key: 'cat', label: 'Cat', url: 'local:cat', group: 'current' }]} onMentionSelect={() => 1} />
}

async function mount(canvas = false) {
  const owner = { id: 'fixed', getSnapshot: () => draft, subscribe: () => () => {}, write: (next: string) => { draft = next } }
  const ready = (instance: Editor) => { editor = instance }
  const slashMenu: NonNullable<PromptEditorProps['slashMenu']> = {
    host: 'canvas',
    rows: query => rows.filter(row => row.name.toLowerCase().includes(query.toLowerCase())),
    onSelect: pick,
    onCommand: pick,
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

it('技能钮开菜单、关菜单都不往框里写字，开着打的字关掉后原样留下', async () => {
  await mount()
  const click = async () => act(async () => {
    const button = document.querySelector<HTMLButtonElement>('[data-v4-control="skill"]')!
    button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    button.click()
  })

  await click()
  expect([editor.getText(), Boolean(menu())]).toEqual(['开头结尾', true])
  await press('Escape')
  expect([editor.getText(), Boolean(menu())]).toEqual(['开头结尾', false])
  await click()
  expect([editor.getText(), Boolean(menu())]).toEqual(['开头结尾', true])
  await click()
  expect([editor.getText(), Boolean(menu())]).toEqual(['开头结尾', false])

  await click()
  await type('ni')
  expect(active()).toContain('Night')
  await press('Escape')
  expect([editor.getText(), draft]).toEqual(['开头ni结尾', '开头ni结尾'])

  await click()
  await act(async () => { editor.commands.setTextSelection(1) })
  expect([editor.getText(), Boolean(menu())]).toEqual(['开头ni结尾', false])

  await act(async () => { editor.commands.setContent(''); editor.view.focus() })
  await click()
  await type('n')
  await act(async () => { editor.commands.deleteRange({ from: 1, to: 2 }) })
  expect([editor.getText(), Boolean(menu()?.querySelector('[role=option]'))]).toEqual(['', true])
  await type('ni')
  await press('Enter')
  expect([editor.getText(), pick.mock.calls.length]).toEqual(['', 1])
})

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
    const item: MentionSuggestionItem = { key: 'cat', label: 'Cat', displayLabel: 'Shot 07 · Cat', url: 'local:cat', group: 'library' }
    const upload = { addFiles: vi.fn() }
    const render = (mentionSearch: PromptEditorProps['mentionSearch']) =>
      root.render(<HeadlessMantineProvider><PromptEditor owner={owner} onReady={instance => { editor = instance }} mentionSearch={mentionSearch} mentionUpload={upload} /></HeadlessMantineProvider>)
    let finish!: (items: MentionSuggestionItem[]) => void
    await act(async () => render(() => new Promise(resolve => { finish = resolve })))
    await act(async () => { await vi.waitFor(() => expect(editor?.isInitialized && !editor.isDestroyed).toBe(true)) })
    await type('@ca')
    const refreshed = vi.fn(async () => [item])
    await act(async () => render(refreshed))
    expect(refreshed).toHaveBeenCalledWith('ca')
    expect(active()).toContain('Shot 07 · Cat')
    const option = menu()?.querySelector('[aria-selected=true]')
    expect(option?.getAttribute('aria-label')).toBe(item.displayLabel)
    expect(option?.getAttribute('title')).toBe(item.displayLabel)
    await act(async () => finish([]))
    expect(active()).toContain('Cat')
    await act(async () => render(() => []))
    expect(menu()?.querySelector('[role=status]')?.textContent).toBe(i18n.t('assetLibrary.mentionEmpty'))
    expect(menu()?.textContent).toContain(i18n.t('assetLibrary.mentionUpload'))
    const picker = menu()!.querySelector<HTMLInputElement>('input[type="file"]')!
    expect(picker.multiple).toBe(false)
    const file = new File(['cat'], 'cat.png', { type: 'image/png' })
    Object.defineProperty(picker, 'files', { value: [file] })
    act(() => { picker.dispatchEvent(new Event('change', { bubbles: true })) })
    expect(upload.addFiles).toHaveBeenCalledWith([file])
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

  it('the Skill button opens at the caret without typing, and mouse selection leaves the text as it was', async () => {
    await mount()
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-v4-control=skill]')!.click() })
    expect(draft).toBe('开头结尾')
    await act(async () => { menu()!.querySelector<HTMLButtonElement>('[role=option]')!.click() })
    expect(pick).toHaveBeenCalledOnce()
    expect(draft).toBe('开头结尾')
    expect(document.activeElement).toBe(editor.view.dom)
  })

  it('keeps selected text when opening Skill and dismisses through the library footer', async () => {
    await mount()
    await act(async () => { editor.commands.setTextSelection({ from: 1, to: 3 }) })
    await click(document.querySelector('[data-v4-control=skill]'))
    expect(draft).toBe('开头结尾')
    expect(active()).toContain('Night')
    await click(board('slash.agent.footer'))
    expect(manage).toHaveBeenCalledOnce()
    expect(menu()).toBeNull()
    await click(document.querySelector('[data-v4-control=skill]'))
    expect(active()).toContain('Night')
    await press('Enter')
    expect(draft).toBe('开头结尾')
    expect(submit).not.toHaveBeenCalled()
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
        slashMenu={{ host: 'canvas', rows: () => library, onSelect: pick, onCommand: pick }} />)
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

let shot = ''
function Canvas({ connected }: { connected: boolean }) {
  const [current, setCurrent] = React.useState<Editor | null>(null)
  const assist = useNodePromptAssist({ editor: current, nodeId: 'node', enabled: true, isVideo: false, getDraft: () => draft, shot: () => shot })
  return <TooltipProvider>
    <PromptEditor
      owner={{ id: 'fixed', subscribe: () => () => {}, getSnapshot: () => draft, write: next => { draft = next } }}
      onReady={instance => { editor = instance; setCurrent(instance) }}
      placeholder={i18n.t('generationCommon.slash.hint')}
      slashMenu={canvasSlashMenu({ items: [prompt], hasTextModel: connected, editor: current, assist, getDraft: () => draft, onPrompt: pick })}
    />
    <NodePromptAssistNotice assist={assist} />
    <NodePromptOptimizer assist={assist} />
  </TooltipProvider>
}

async function canvas(text: string, connected = true) {
  draft = text
  shot = ''
  await act(async () => { root.render(<Canvas connected={connected} />) })
  await act(async () => { await vi.waitFor(() => expect(editor?.isInitialized && !editor.isDestroyed).toBe(true)) })
  await act(async () => { editor.commands.setTextSelection(1 + text.length); editor.view.focus() })
}
const board = (id: string) => document.querySelector<HTMLElement>('[data-board="' + id + '"]')
const notice = (why: string) => document.querySelector<HTMLElement>('[data-board="write.notice"][data-notice="' + why + '"]')
const click = async (element: HTMLElement | null) => act(async () => { element!.click() })
const written = () => vi.waitFor(() => { expect(board('write.words')).toBeTruthy(); return board('write.words')!.textContent })
const asked = () => model.mock.calls.map(([call]) => [call.original, call.requirement.instruction])

describe('PromptAssistInline and canvas slash commands', () => {
  it.each([['/assist', 'en'], ['/帮写', 'zh-CN'], ['/帮写', 'en']])('picking %s in %s puts the command in the box and calls nothing', async (query, locale) => {
    await i18n.changeLanguage(locale)
    await canvas('rain')
    await type(query)
    expect(board('slash.canvas.tool-assist')).toBeTruthy()
    expect(board('slash.empty-match')).toBeNull()
    await press('Enter')
    expect(board('write.command')?.textContent).toBe('/' + i18n.t('generationCommon.slash.assistCommand') + ' ')
    expect(document.querySelector('[data-command-hint]')?.getAttribute('data-command-hint')).toBe(i18n.t('generationCommon.optimizer.commandHint'))
    expect(draft).toBe('rain')
    expect(model).not.toHaveBeenCalled()
  })

  it.each(['zh-CN', 'en'])('site demo explains that writing needs the desktop app in %s', async locale => {
    await i18n.changeLanguage(locale)
    await canvas('rain')
    expect(desktopOnlyAction(board('write.n'))).toMatchObject({ why: 'local' })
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

  it.each(['zh-CN', 'en'])('without a model: the list says so, one press says so and links to it in %s', async locale => {
    await i18n.changeLanguage(locale)
    await canvas('rain', false)
    await type('/zzzz')
    expect(board('slash.empty-match')?.textContent).toBe(i18n.t('libraries.prompt.noMatch'))
    expect(board('slash.canvas.tool-assist')?.textContent).toContain(i18n.t('generationCommon.slash.connectFirst'))
    await press('Enter')
    expect(draft).toBe('rain/zzzz')
    await press('Escape')
    expect(board('write.n')?.getAttribute('aria-label')).toBe(i18n.t('generationCommon.optimizer.aria'))
    model.mockResolvedValueOnce({ ok: false, aborted: false, reason: i18n.t('creationAi.rewrite.noTextModel'), code: 'no-text-model' })
    await click(board('write.n'))
    expect(notice('no-text-model')?.textContent).toContain(i18n.t('creationAi.rewrite.noTextModel'))
    expect(notice('no-text-model')?.querySelector('button')?.textContent).toBe(i18n.t('creationAi.noTextModel.settings'))
    await press('Escape')
    expect(notice('no-text-model')).toBeNull()
    expect(draft).toBe('rain/zzzz')
  })

  it('one press writes on: grey after his words, Tab takes it, one undo returns his words', async () => {
    await canvas('rain')
    model.mockResolvedValueOnce({ ok: false, aborted: false, reason: 'offline' }).mockResolvedValueOnce({ ok: true, text: ' at night.' })
    await click(board('write.n'))
    expect(notice('failed')?.textContent).toContain('offline')
    await click(board('write.n'))
    expect(asked()).toEqual([['rain', ''], ['rain', '']])
    expect(notice('failed')).toBeNull()
    expect(await written()).toContain(' at night.')
    expect(draft).toBe('rain')
    await press('Tab')
    expect(draft).toBe('rain at night.')
    expect(board('write.words')).toBeNull()
    await act(async () => { editor.commands.undo() })
    expect(draft).toBe('rain')
  })

  it.each(['Escape', 'typing'])('grey words nobody took are gone after %s', async how => {
    await canvas('rain')
    model.mockResolvedValueOnce({ ok: true, text: ' at night.' })
    await click(board('write.n'))
    await written()
    if (how === 'typing') await type('y'); else await press('Escape')
    expect(board('write.words')).toBeNull()
    expect(draft).toBe(how === 'typing' ? 'rainy' : 'rain')
  })

  it('a requirement runs on Enter only, never lands in the prompt, and Tab takes the marked change', async () => {
    await canvas('rain')
    await type('/')
    await press('Enter')
    await type('换成黄昏')
    expect(document.querySelector('[data-command-hint]')).toBeNull()
    expect(draft).toBe('rain')
    expect(menu()).toBeNull()
    await press('Enter', true)
    expect(model).not.toHaveBeenCalled()
    model.mockResolvedValueOnce({ ok: true, text: 'dusk' })
    await press('Enter')
    expect(asked()).toEqual([['rain', '换成黄昏']])
    expect(board('write.command')).toBeNull()
    expect(board('assist.diff')?.querySelector('.nomi-ai-rewrite-del')?.textContent).toBe('rain')
    expect(board('assist.diff')?.querySelector('[data-rewrite-add]')?.textContent).toBe('dusk')
    expect(document.querySelectorAll('[data-rewrite-action]')).toHaveLength(1)
    expect(draft).toBe('rain')
    await press('Tab')
    expect(draft).toBe('dusk')
    expect(board('assist.diff')).toBeNull()
  })

  it('Esc drops the command and leaves the rest; an empty command is the same as pressing N', async () => {
    await canvas('rain')
    await type('/')
    await press('Enter')
    await type('fog')
    await press('Escape')
    expect(board('write.command')).toBeNull()
    expect(editor.getText()).toBe('rain')
    await type('/')
    await press('Enter')
    model.mockResolvedValueOnce({ ok: true, text: ' at night.' })
    await press('Enter')
    expect(asked()).toEqual([['rain', '']])
    expect(await written()).toContain(' at night.')
  })

  it('an empty box: nothing to go on asks for a line; with the shot from the storyboard it just writes', async () => {
    await canvas('')
    await click(board('write.n'))
    expect(board('write.command')).toBeTruthy()
    expect(model).not.toHaveBeenCalled()
    await press('Escape')
    shot = '林夏推门进来'
    model.mockResolvedValueOnce({ ok: true, text: '/night/day' })
    await click(board('write.n'))
    expect(model.mock.calls[0]![0].requirement.shot).toBe(shot)
    await written()
    await press('Tab')
    expect(draft).toBe('/night/day')
    expect(menu()).toBeNull()
  })

  it.for(['zh-CN', 'en'])('pointing at N says about how much this press costs, and that a press on waiting grey words writes again in %s', async (locale, { signal }) => {
    await i18n.changeLanguage(locale)
    const price = { kind: 'rough', mediaKind: 'text', origin: 'snapshot', basis: 'official-token', sourceReason: 'token', source: 't', asOf: '2026-12-23',
      unit: 'usd', usd: 0.04, credits: 0.4, creditsConversionAsOf: '2026-12-01' }
    const ask = vi.fn(async (_request: unknown): Promise<unknown> => price)
    vi.stubGlobal('nomiDesktop', { onboarding: { vendorPricePreview: ask } })
    const point = async (into: boolean) => act(async () => {
      board('write.n')!.dispatchEvent(new MouseEvent(into ? 'pointerover' : 'pointerout', { bubbles: true, relatedTarget: document.body }))
      if (into) board('write.n')!.dispatchEvent(new MouseEvent('pointermove', { bubbles: true }))
      else board('write.n')!.dispatchEvent(new MouseEvent('pointerleave'))
    })
    // 等到对上为止；这一条自己超时就停手，继续轮询已卸载的编辑器会干扰后面的用例。
    const until = async (check: () => void): Promise<void> => {
      await act(async () => { await new Promise(resolve => setTimeout(resolve)) })
      try { check() } catch (mismatch) {
        if (signal.aborted) throw mismatch
        await until(check)
      }
    }
    const tip = (key: 'aria' | 'again', cost = '') => until(() => {
      expect(document.querySelector('[role=tooltip]')?.textContent).toBe(i18n.t(`generationCommon.optimizer.${key}`) + cost)
    })
    const about = (amount: string) => ' · ' + i18n.t('generationCommon.composer.sendCost.amount.about', { amount })
    const cost = about(i18n.t('generationCommon.composer.sendCost.amount.credits', { value: '0.4' }))
    await canvas('rain')
    expect(ask).not.toHaveBeenCalled()
    await point(true)
    await tip('aria', cost)
    // 问的就是点下去会发的那一份，报读的名字不带钱数。
    expect(ask.mock.calls[0]![0]).toMatchObject({ vendorKey: 'apimart', request: { kind: 'prompt_refine', prompt: expect.stringContaining('rain'), extras: { modelKey: 'gemini-4-neon' } } })
    expect(board('write.n')?.getAttribute('aria-label')).toBe(i18n.t('generationCommon.optimizer.aria'))
    await point(false)
    model.mockResolvedValueOnce({ ok: true, text: ' at night.' })
    await click(board('write.n'))
    await written()
    await point(true)
    await tip('again', cost)
    // 发送键那边选了人民币，这里跟着换。
    await act(async () => { setSendCostUnit('cny') })
    await tip('again', about('¥0.27'))
    await act(async () => { resetSendCostUnitForTest() })
    // 鼠标停在 N 上不动：收下、打「/帮写 …」、红绿标出来，再点都要花钱，约多少一直在；新价回来以前留着上一个数。
    await press('Tab')
    await tip('aria', cost)
    await type('/')
    await press('Enter')
    await type('dusk')
    await tip('aria', cost)
    model.mockResolvedValueOnce({ ok: true, text: 'dusk' })
    let answer!: (next: unknown) => void
    ask.mockImplementation(() => new Promise(resolve => { answer = resolve }))
    ask.mockClear()
    await press('Enter')
    expect(board('assist.diff')).toBeTruthy()
    expect(document.querySelector('[role=tooltip]')?.textContent).toBe(i18n.t('generationCommon.optimizer.aria') + cost)
    await until(() => { expect(ask).toHaveBeenCalled() })
    expect(document.querySelector('[role=tooltip]')?.textContent).toBe(i18n.t('generationCommon.optimizer.aria') + cost)
    await act(async () => answer({ ...price, usd: 0.05, credits: 0.5 }))
    await tip('aria', cost.replace('0.4', '0.5'))
    await press('Tab')
    await point(false)
    // 没有价钱资料：只说做什么，不写「价未知」。
    ask.mockResolvedValue(null)
    await type('y')
    await point(true)
    await until(() => { expect(JSON.stringify(ask.mock.lastCall)).toContain('dusky') })
    await tip('aria')
    expect(model).toHaveBeenCalledTimes(2)
  })

  it('pressing N again while it writes stops it', async () => {
    await canvas('rain')
    model.mockImplementationOnce(() => new Promise(() => {}))
    await click(board('write.n'))
    expect(board('assist.pending')).toBeTruthy()
    expect(board('write.n')?.getAttribute('aria-label')).toBe(i18n.t('generationCommon.optimizer.running'))
    await click(board('write.n'))
    expect(model.mock.calls[0]![0].signal.aborted).toBe(true)
    expect(board('assist.pending')).toBeNull()
  })

  it('disarms a running request on user edit and ignores a late completion', async () => {
    await canvas('rain')
    let finish!: () => void
    model.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ ok: true, text: 'late' }) }))
    await click(board('write.n'))
    expect(board('assist.pending')).toBeTruthy()
    await type(' today')
    await act(async () => finish())
    expect(model.mock.calls[0]![0].signal.aborted).toBe(true)
    expect(notice('stale')?.textContent).toContain(i18n.t('generationCommon.optimizer.stale'))
    expect(board('write.words')).toBeNull()
    expect(draft).toBe('rain today')
  })
})

describe('canvas @ references', () => {
  const store = useGenerationCanvasStore
  const plus = () => document.querySelector<HTMLElement>('[data-reference-entry]')
  const open = () => click(plus())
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

  it('opens from the one +, highlights on hover and arrows, clears on leave, close and unmount', async () => {
    await composer()
    expect(document.querySelectorAll('[data-reference-entry]')).toHaveLength(1)
    expect(board('slash.placeholder-hint')?.getAttribute('data-placeholder')).not.toContain('@')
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

  it('点 + 又关掉，框里什么都不留；自己打的 @ 照旧留着', async () => {
    await composer('雨夜')
    await open()
    expect(menu()).toBeTruthy()
    await press('Escape')
    expect(menu()).toBeNull()
    expect(editor.getText()).toBe('雨夜')
    await act(async () => { editor.commands.undo() })
    expect(editor.getText()).toBe('雨夜')
    await type('@')
    await press('Escape')
    expect(editor.getText()).toBe('雨夜@')
  })
})
