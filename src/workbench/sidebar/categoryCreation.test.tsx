// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openModalInputLayer } from '../../design/modalInputLayer'
import i18n from '../../i18n'
import { ShellRail } from '../../ui/app-shell/shell/ShellRail'
import { useShellLayoutStore } from '../../ui/app-shell/shell/shellLayoutStore'
import { BUILTIN_CATEGORIES } from '../project/projectCategories'
import { useWorkbenchStore } from '../workbenchStore'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'

let root: Root
const catalog = () => document.querySelector<HTMLButtonElement>('[data-shell-rail-item="catalog"]')!
const panel = () => document.querySelector<HTMLElement>('[data-shell-drawer="catalog"]')
const add = () => panel()!.querySelector<HTMLButtonElement>('header button')!
const field = () => panel()?.querySelector<HTMLInputElement>('nav input')
const click = async (button: HTMLElement) => act(async () => { button.click() })
const key = async (value: string, isComposing = false) => act(async () => {
  field()!.dispatchEvent(new KeyboardEvent('keydown', { key: value, isComposing, bubbles: true, cancelable: true }))
})
const state = () => {
  const { categories, activeCategoryId, persistRevision } = useWorkbenchStore.getState()
  const canvas = useGenerationCanvasStore.getState()
  return { categories, activeCategoryId, persistRevision, groups: canvas.groups, canvasRevision: canvas.persistRevision }
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  await i18n.changeLanguage('zh-CN')
  useShellLayoutStore.setState({ railCollapsed: false })
  useWorkbenchStore.setState({ categories: [...BUILTIN_CATEGORIES], activeCategoryId: 'shots', workspaceMode: 'generation' })
  useGenerationCanvasStore.setState({ nodes: [], groups: [] })
  root = createRoot(document.body.appendChild(document.createElement('div')))
  await act(async () => { root.render(<MantineProvider env="test"><ShellRail projectId="draft" /></MantineProvider>) })
  await click(catalog())
  await act(async () => { await vi.dynamicImportSettled() })
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

it('上层在捕获阶段关闭后，同一次 Escape 留在抽屉，下一次才关闭抽屉', async () => {
  const original = panel()
  expect(original).toBeTruthy()
  const modal = openModalInputLayer()
  const escape = async () => act(async () => {
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  })
  try {
    // 与 modalInputLayer.test.ts 的 Mantine 捕获期卸载用例相同，这里让真实 ShellRail 接冒泡。
    window.addEventListener('keydown', modal.close, { once: true, capture: true })
    await escape()
    expect(modal.isTop()).toBe(false)
    expect(panel()).toBe(original)
    await escape()
    expect(panel()).toBeNull()
  } finally {
    window.removeEventListener('keydown', modal.close, true)
    modal.close()
  }
})

it('目录加号只打开命名，Esc 留在抽屉，重开不重放，确认才增加一组', async () => {
  const before = state()
  await click(add())
  expect(field()).toBeTruthy()
  await key('Escape')
  expect(state()).toEqual(before)
  expect(panel()).toBeTruthy()
  expect(field()).toBeFalsy()
  for (let i = 0; i < 2; i++) {
    await click(catalog())
    await click(catalog())
    expect(field()).toBeFalsy()
    expect(state()).toEqual(before)
  }
  await click(add())
  field()!.value = '   '
  await key('Enter')
  expect(state()).toEqual(before)
  field()!.value = '  尾声  '
  await key('Enter', true)
  expect(state()).toEqual(before)
  await key('Enter')
  expect(state().categories).toHaveLength(before.categories.length + 1)
  expect(state().categories.at(-1)?.name).toBe('尾声')
  expect(state().activeCategoryId).toBe(state().categories.at(-1)?.id)
  expect(state().persistRevision).toBe(before.persistRevision + 1)
})

it('折叠分类里开始建子组不换画布，失焦与 Esc 均不写，确认才落到选定分类', async () => {
  const before = state()
  const start = async () => {
    const parent = [...panel()!.querySelectorAll('nav button')].find(el =>
      el.textContent?.includes(i18n.t('libraries.sidebar.builtinCategory.cast')))!
    await act(async () => {
      parent.dispatchEvent(new MouseEvent('contextmenu', { button: 2, bubbles: true, cancelable: true }))
    })
    await click(document.querySelector<HTMLElement>('[role="menuitem"]')!)
    expect(field()).toBeTruthy()
    expect(state()).toEqual(before)
  }
  await start()
  await key('Escape')
  expect(state()).toEqual(before)
  expect(panel()).toBeTruthy()
  await start()
  field()!.value = '不应保留'
  await act(async () => { field()!.focus(); field()!.blur() })
  expect(field()).toBeFalsy()
  expect(state()).toEqual(before)
  await start()
  field()!.value = '主角'
  await key('Enter')
  expect(state().groups).toMatchObject([{ name: '主角', categoryId: 'cast' }])
  expect(state().activeCategoryId).toBe('cast')
})
