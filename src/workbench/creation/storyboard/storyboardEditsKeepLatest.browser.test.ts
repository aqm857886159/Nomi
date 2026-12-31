import { resolve } from 'node:path'
import postcss from 'postcss'
import tailwindcss from 'tailwindcss'
import tailwindConfig from '../../../../tailwind.config'
import { chromium, type Browser, type Page } from 'playwright'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { StoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import { bundleProduct, openProductPage } from '../../../design/productPage.testkit'

/**
 * 连着改两下，两下都在：真分镜页 + 真 store，在 chromium 里点真按钮。
 *
 * 用户碰到的样子：提示词里打 @ 选一张图，字里有它、参考那一排没有、存盘也没有——生成时模型收不到，钱花了人物对不上。
 * 一次 @ 就是连着两改（先加参考、再改字），第二改拿的是画面上那份旧方案，整份盖回去把参考冲掉了。
 * 「同一口气点两下」用一次 evaluate 里连着触发来造：两下之间画面来不及重画，和 @ 那一下是同一种情形。
 */

const HARNESS = `
import React from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { MantineProvider } from '@mantine/core'
import './src/i18n'
import StoryboardPlanEditor from './src/workbench/creation/storyboard/StoryboardPlanEditor'
import { useWorkbenchStore } from './src/workbench/workbenchStore'
import { useGenerationCanvasStore } from './src/workbench/generationCanvas/store/generationCanvasStore'
import { TooltipProvider } from './src/design/tooltip'

const PICTURE = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="16"/>')
const picture = (id) => ({ id, kind: 'image', title: id, categoryId: 'shots', position: { x: 0, y: 0 }, status: 'success', result: { id: 'r-' + id, type: 'image', url: PICTURE + '#' + id, createdAt: 1 }, meta: {} })
window.urlOf = (id) => PICTURE + '#' + id
window.plan = () => useWorkbenchStore.getState().storyboardDesignsByDocumentId.doc[0].plan
let root = null
/** done = 已经出过图的那几镜。 */
window.open_ = async (plan, done = []) => {
  root?.unmount()
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [...['陈默', '雨夜', '便利店'].map(picture), ...done.map(shotId => ({ ...picture('done-' + shotId), meta: { storyboardDesignId: 'design', shotId } }))], edges: [], groups: [], selectedNodeIds: [] })
  useWorkbenchStore.setState({
    workbenchDocuments: [{ id: 'doc', version: 1, title: '', contentJson: { type: 'doc', content: [] }, updatedAt: 1 }],
    activeDocumentId: 'doc', activeStoryboardId: 'design', workspaceMode: 'storyboard',
    storyboardDesignsByDocumentId: { doc: [{ id: 'design', documentId: 'doc', title: plan.title, plan, committed: false, status: 'draft', sourceDocumentUpdatedAt: 1, createdAt: 1, updatedAt: 1 }] },
  })
  document.body.innerHTML = ''
  const host = document.createElement('div')
  host.style.cssText = 'width:1200px;height:900px;display:flex;flex-direction:column'
  document.body.appendChild(host)
  root = createRoot(host)
  flushSync(() => root.render(React.createElement(MantineProvider, null, React.createElement(TooltipProvider, null, React.createElement(StoryboardPlanEditor, { projectId: 'p' })))))
}
`

const MODELS = `
export * from ${JSON.stringify(resolve('src/config/useModelOptions.ts'))}
const image = [{ value: 'nano-banana', label: 'Nano Banana', vendor: 'kie', vendorName: 'kie', modelKey: 'nano-banana', kind: 'image', meta: { archetypeId: 'nano-banana' } }]
export const useModelOptionsState = (kind) => ({ options: kind === 'image' ? image : [], loading: false, error: null })
`
type Build = {
  onResolve: (options: { filter: RegExp }, run: (args: { importer: string }) => { path: string; namespace: string } | undefined) => void
  onLoad: (options: { filter: RegExp; namespace: string }, run: () => { contents: string; loader: 'js'; resolveDir: string }) => void
}
/** 只换掉「有哪些模型可选」这一处，其余全是产品代码。 */
const fixedModels = {
  name: 'fixed-models',
  setup(build: Build) {
    build.onResolve({ filter: /config\/useModelOptions$/ }, () => ({ path: 'models', namespace: 'fixed-models' }))
    build.onLoad({ filter: /.*/, namespace: 'fixed-models' }, () => ({ contents: MODELS, loader: 'js', resolveDir: process.cwd() }))
  },
}

const PLAN: StoryboardPlan = {
  title: '雨夜', anchors: [], shots: [
    { index: 1, shotId: 'a', shotKind: 'image', durationSec: 3, anchorIds: [], modelKey: 'nano-banana', modelVendor: 'kie', modeId: 'edit', prompt: '第一镜' },
    { index: 2, shotId: 'b', shotKind: 'image', durationSec: 3, anchorIds: [], modelKey: 'nano-banana', modelVendor: 'kie', modeId: 't2i', prompt: '第二镜' },
  ],
}

let browser: Browser
let page: Page
const plan = () => page.evaluate('window.plan()') as Promise<StoryboardPlan>
const urlOf = (id: string) => page.evaluate(`window.urlOf(${JSON.stringify(id)})`) as Promise<string>
const open = (value: StoryboardPlan = PLAN, done: readonly string[] = []) => page.evaluate(`window.open_(${JSON.stringify(value)}, ${JSON.stringify(done)})`)
const row = (index: number) => page.locator(`[data-storyboard-row="${index}"]`)

beforeAll(async () => {
  const script = await bundleProduct(HARNESS, { plugins: [fixedModels] })
  browser = await chromium.launch()
  page = await browser.newPage({ viewport: { width: 1280, height: 960 } })
  page.setDefaultTimeout(5000)
  await openProductPage(page, { scripts: [script] })
}, 60_000)
afterAll(async () => { await browser?.close() })
beforeEach(() => open())

describe('分镜表：连着改两下，两下都在', () => {
  it('@ 选三张图：字里三枚，参考那一排也是三张', async () => {
    const names = ['陈默', '雨夜', '便利店']
    for (const name of names) {
      await row(1).locator('[contenteditable="true"]').click()
      await page.keyboard.press('End')
      await page.keyboard.type(` @${name}`)
      await page.locator('[data-mention-item^="shot-result:"]', { hasText: name }).waitFor()
      await page.keyboard.press('Enter')
    }
    const shot = (await plan()).shots[0]!
    const urls = await Promise.all(names.map(urlOf))
    for (const url of urls) expect(shot.prompt).toContain(encodeURIComponent(url))
    expect(shot.referenceBindings?.image_ref?.map(binding => binding.url)).toEqual(urls)
    expect(await row(1).locator('[data-storyboard-ref-thumb]').count()).toBe(3)
  })

  it('文生图的镜头加参考图：模式切过去，图也在', async () => {
    await row(2).locator('[data-storyboard-ref-add="switch-mode"]').click()
    await page.locator('[data-testid="asset-picker"]').getByRole('button', { name: '陈默' }).click()
    const shot = (await plan()).shots[1]!
    expect(shot.modeId).toBe('edit')
    expect(shot.referenceBindings?.image_ref).toHaveLength(1)
  })

  it('不悬停也能用 Tab 找到行间加号，回车只插入一镜', async ({ onTestFinished }) => {
    // 此用例需要真实的隐藏和焦点样式。其他编辑用例复用这个页面，结束时移除。
    const css = await postcss([tailwindcss({ ...tailwindConfig, content: ['src/workbench/creation/storyboard/StoryboardShotTable.tsx'], safelist: [] })])
      .process('@tailwind base; @tailwind utilities;', { from: undefined })
    const style = await page.addStyleTag({ content: css.css })
    onTestFinished(() => style.evaluate(node => { node.parentNode?.removeChild(node) }))
    const insert = page.locator('[data-storyboard-insert-line="2"] button')
    const visible = () => insert.evaluate(button => button.matches(':focus') && getComputedStyle(button).opacity === '1')
    await page.mouse.move(0, 0)
    expect(await insert.evaluate(button => getComputedStyle(button).pointerEvents)).toBe('none')
    await insert.focus()
    expect(await visible()).toBe(true)
    await page.keyboard.press('Shift+Tab')
    expect(await visible()).toBe(false)
    await page.keyboard.press('Tab')
    expect(await visible()).toBe(true)
    await page.keyboard.press('Enter')
    expect((await plan()).shots.map(shot => shot.prompt)).toEqual(['第一镜', '', '第二镜'])
  })

  it('插一镜马上把第一镜往下移：镜头插进来了，也移过去了', async () => {
    await page.evaluate(() => {
      document.querySelector<HTMLElement>('[data-storyboard-insert-line="2"] button')!.click()
      document.querySelector('[data-storyboard-row="1"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true }))
    })
    const shots = (await plan()).shots
    expect(shots).toHaveLength(3)
    expect(shots.map(shot => shot.prompt)).toEqual(['', '第一镜', '第二镜'])
  })

  it('复制一镜马上改标题：两样都在', async () => {
    await row(1).locator('[data-storyboard-row-menu-trigger]').click()
    await page.evaluate(() => {
      const title = document.querySelector<HTMLInputElement>('[data-storyboard-editor="true"] input:not([type="checkbox"])')!
      document.querySelectorAll<HTMLElement>('[data-storyboard-row-menu="1"] button')[1]!.click()
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title, '新名字')
      title.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const saved = await plan()
    expect(saved.title).toBe('新名字')
    expect(saved.shots.map(shot => shot.prompt)).toEqual(['第一镜', '第一镜', '第二镜'])
  })
})

describe('分镜表：移出分场', () => {
  it('选「未分场」，这一镜就不在那一场里了', async () => {
    await open({ ...PLAN, scenes: [{ id: 's1', title: '第一场' }], shots: PLAN.shots.map(shot => ({ ...shot, sceneId: 's1' })) })
    await row(2).locator('[data-storyboard-row-menu-trigger]').click()
    // 菜单：插一镜、复制、第一场、未分场
    await page.locator('[data-storyboard-row-menu="2"] button').nth(3).click()
    const saved = await plan()
    expect(saved.shots.map(shot => shot.sceneId ?? null)).toEqual(['s1', null])
  })
})

describe('分镜表：字里多一枚图，参考里跟着多一张；少一枚就少一张', () => {
  const inReferences = async () => ((await plan()).shots[0]!.referenceBindings?.image_ref ?? []).map(binding => [binding.url, binding.name])
  const inWords = () => row(1).locator('[data-storyboard-mention-chip]').count()
  const putCaretAtEnd = async () => {
    await row(1).locator('[contenteditable="true"]').click()
    await page.keyboard.press('ControlOrMeta+End')
    await page.keyboard.press('End')
  }
  /** 把别的镜头里带图的一段字粘进第一镜。走合成事件，不碰这台电脑的剪贴板。 */
  const paste = async (words: string, ...names: string[]) => {
    await putCaretAtEnd()
    const pictures = (await Promise.all(names.map(urlOf))).map(url => `<span data-asset-mention="" data-kind="image" data-url="${url.replace(/"/g, '&quot;')}"></span>`)
    await row(1).locator('[contenteditable="true"]').evaluate((box, html) => {
      const data = new DataTransfer()
      data.setData('text/html', html)
      box.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
    }, `<p>${words}${pictures.join('')}</p>`)
  }

  it('粘贴带图的字：图进参考；撤回一次，字和参考一起回去', async () => {
    await paste('跟着', '雨夜')
    expect(await inReferences()).toEqual([[await urlOf('雨夜'), '雨夜']])
    expect(await inWords()).toBe(1)
    await page.keyboard.press('ControlOrMeta+z')
    expect(await inReferences()).toEqual([])
    expect((await plan()).shots[0]!.prompt).toBe('第一镜')
  })

  it('删掉一枚图再撤销：参考里那张也回来', async () => {
    const url = await urlOf('陈默')
    await open({ ...PLAN, shots: [{ ...PLAN.shots[0]!, prompt: `跟着@[asset:${encodeURIComponent(url)}]`, referenceBindings: { image_ref: [{ url, name: '陈默' }] } }, PLAN.shots[1]!] })
    await putCaretAtEnd()
    await page.keyboard.press('Backspace')
    expect(await inWords()).toBe(0)
    expect(await inReferences()).toEqual([])
    await page.keyboard.press('ControlOrMeta+z')
    expect(await inWords()).toBe(1)
    expect(await inReferences()).toEqual([[url, '陈默']])
  })

  const textToImage = { ...PLAN, shots: [{ ...PLAN.shots[0]!, modeId: 't2i' }, PLAN.shots[1]!] }
  const said = () => row(1).locator('[role="alert"]')

  it('文生图的镜头里粘一张图：换成改图，图进参考；撤回一次，字、图、方式一起回去', async () => {
    await open(textToImage)
    await paste('跟着', '雨夜')
    expect((await plan()).shots[0]!.modeId).toBe('edit')
    expect(await inReferences()).toEqual([[await urlOf('雨夜'), '雨夜']])
    expect(await inWords()).toBe(1)
    await page.keyboard.press('ControlOrMeta+z')
    expect((await plan()).shots[0]).toMatchObject({ prompt: '第一镜', modeId: 't2i', referenceBindings: { image_ref: [] } })
  })

  it('文生图的镜头里 @ 选一张图：一样换成改图', async () => {
    await open(textToImage)
    await putCaretAtEnd()
    await page.keyboard.type(' @雨夜')
    await page.locator('[data-mention-item^="shot-result:"]', { hasText: '雨夜' }).waitFor()
    await page.keyboard.press('Enter')
    expect((await plan()).shots[0]!.modeId).toBe('edit')
    expect(await inReferences()).toEqual([[await urlOf('雨夜'), '雨夜']])
  })

  it('他自己选的改图：图拿走了，方式不动', async () => {
    await paste('跟着', '雨夜')
    await page.keyboard.press('ControlOrMeta+z')
    expect((await plan()).shots[0]!.modeId).toBe('edit')
  })

  it('出过图的文生图镜头：不换方式，图不留在字里，说一句为什么；再打字就收起来', async () => {
    await open(textToImage, ['a'])
    await paste('跟着', '雨夜')
    const shot = (await plan()).shots[0]!
    expect([shot.prompt, shot.modeId, shot.referenceBindings]).toEqual(['第一镜跟着', 't2i', undefined])
    await said().filter({ hasText: '雨夜' }).waitFor()
    await page.keyboard.type('走')
    await said().waitFor({ state: 'detached' })
    await page.keyboard.press('ControlOrMeta+z')
    await page.keyboard.press('ControlOrMeta+z')
    expect((await plan()).shots[0]!.prompt).toBe('第一镜')
  })

  it('参考满了：粘贴和点「+」说的是同一句', async () => {
    const full = Array.from({ length: 10 }, (_, index) => ({ url: `https://example.com/${index}.png` }))
    const packed = { ...PLAN, shots: [{ ...PLAN.shots[0]!, referenceBindings: { image_ref: full } }, PLAN.shots[1]!] }
    await open(packed)
    await row(1).locator('[data-storyboard-ref-add]').click()
    await page.locator('[data-testid="asset-picker"]').getByRole('button', { name: '雨夜' }).click()
    const byButton = await said().innerText()
    await open(packed)
    await paste('', '雨夜')
    expect(await said().innerText()).toBe(byButton)
    expect(await inWords()).toBe(0)
    expect(await inReferences()).toHaveLength(10)
  })

  it('老项目里字里有、参考里没有的图：打开不动，改别的字也不动', async () => {
    const prompt = `@[asset:${encodeURIComponent(await urlOf('陈默'))}] 走进来`
    const old = { ...PLAN, shots: [{ ...PLAN.shots[0]!, prompt }, PLAN.shots[1]!] }
    await open(old)
    await row(1).locator('[data-storyboard-mention-chip]').waitFor()
    expect((await plan()).shots[0]).toEqual(old.shots[0])
    await putCaretAtEnd()
    await page.keyboard.type('了')
    const shot = (await plan()).shots[0]!
    expect(shot.prompt).toBe(`${prompt}了`)
    expect(shot.referenceBindings).toBeUndefined()
  })
})
