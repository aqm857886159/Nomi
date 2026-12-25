// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { TooltipProvider } from '../../../design'
import type { SkillListItemDto } from '../../api/skillApi'
import { notifySkillLibraryChanged } from '../../skillLibrary/skillLibraryChanged'
import { AiRewriteBar } from './AiRewriteBar'
import { useAiRewrite, type AiRewrite } from './aiRewriteBinding'
import { runRewriteModel } from './rewriteModel'
import { AiRewriteExtension } from './rewriteSession'

vi.mock('./rewriteModel', () => ({ runRewriteModel: vi.fn() }))

const list = vi.fn<() => Promise<SkillListItemDto[]>>()
const skill = (name: string, origin: SkillListItemDto['origin'], rewriteInPlace?: boolean): SkillListItemDto => ({
  directoryName: name, name, label: name, origin, rewriteInPlace, body: '---\nname: ' + name + '\n---\nUse short sentences.',
  isPlaybook: false, description: null, author: null, stageLabels: [], neededProviders: ['text'],
  manifestError: null, packageVersion: '1', contentHash: 'hash',
})

let editor: Editor
let root: Root
let rewrite: AiRewrite
function Host() {
  rewrite = useAiRewrite(editor, 'document')
  return <TooltipProvider><AiRewriteBar editor={editor} rewrite={rewrite} /></TooltipProvider>
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('nomiDesktop', { skill: { list } })
  list.mockReset().mockResolvedValue([
    skill('Dialogue', 'builtin', true), skill('Review', 'builtin', false),
    skill('My review', 'user'), skill('My style', 'user', true),
  ])
  vi.mocked(runRewriteModel).mockReset().mockResolvedValue({ ok: true, text: 'After' })
  const element = document.body.appendChild(document.createElement('div'))
  editor = new Editor({ element, extensions: [StarterKit, AiRewriteExtension], content: '<p>Keep Before here</p>' })
  editor.commands.setTextSelection({ from: 6, to: 12 })
  root = createRoot(document.body.appendChild(document.createElement('div')))
  await act(async () => root.render(<Host />))
  await act(async () => { rewrite.controller!.open() })
})

afterEach(async () => {
  await act(async () => root.unmount())
  editor.destroy()
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const trigger = () => document.querySelector<HTMLButtonElement>('.workbench-ai-rewrite-bar [aria-haspopup="menu"]')
const press = (target: Element, key: string) => act(async () => {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
})

describe('AiRewriteBar writing skills', () => {
  it.each(['zh-CN', 'en'])('keeps legacy user skills and hides opted-out skills in a count-free %s menu', async (locale) => {
    await act(async () => { await i18n.changeLanguage(locale) })
    const title = i18n.t('creationAi.rewrite.writingSkills', { lng: locale })
    const button = trigger()!
    expect(button?.textContent).toBe(title)
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(document.body.textContent).not.toContain('My style')
    await act(async () => button.focus())
    await press(button, 'ArrowDown')
    const menu = document.querySelector('[role="menu"]')!
    expect(menu.getAttribute('aria-label')).toBe(title)
    expect(Array.from(menu.querySelectorAll('[role="menuitem"]'), item => item.textContent)).toEqual(['Dialogue', 'My review', 'My style'])
    await press(menu, 'Escape')
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(rewrite.session?.status).toBe('menu')
    expect(runRewriteModel).not.toHaveBeenCalled()
  })

  it('submits the chosen method once and accepts only the rewritten selection with Enter', async () => {
    const button = trigger()!
    await act(async () => button.focus())
    await press(button, 'Enter')
    const item = document.querySelector<HTMLElement>('[data-menu-item="My style"]')!
    await act(async () => item.focus())
    await press(item, 'Enter')
    expect(runRewriteModel).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      original: 'Before',
      requirement: expect.objectContaining({
        text: 'My style', skill: { key: 'My style', title: 'My style', body: 'Use short sentences.' },
      }),
    }))
    expect(editor.getText()).toBe('Keep Before here')
    const input = document.querySelector('.workbench-ai-rewrite-bar input')!
    expect(document.activeElement).toBe(input)
    await press(input, 'Enter')
    expect(editor.getText()).toBe('Keep After here')
  })

  it('hides the trigger after opt-out even when an older catalog arrives late', async () => {
    expect(trigger()).toBeTruthy()
    let resolveOld!: (items: SkillListItemDto[]) => void
    list.mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve }))
    await act(async () => notifySkillLibraryChanged())
    expect(trigger()).toBeNull()
    list.mockResolvedValue([skill('Notes', 'user', false)])
    await act(async () => notifySkillLibraryChanged())
    await act(async () => resolveOld([skill('Notes', 'user', true)]))
    expect(trigger()).toBeNull()
    expect(document.querySelector('.workbench-ai-rewrite-bar input')).toBeTruthy()
  })
})
