import { test } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { expect } from '@playwright/test'
import { chromium } from 'playwright'
import { assertTailwindApplied, freshTailwindCss } from './_freshTailwindCss.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'
import { expectAbsent, proveProbe } from './_assert.mjs'
import { useBrowserFixture } from './_browserFixture.mjs'

freshTailwindCss()
const HARNESS = 'tests/ux/fixtures/original-storyboard-editor-harness.html'
const fixture = useBrowserFixture({ entries: [HARNESS], browserType: chromium })
for (const locale of ['zh-CN', 'en']) test(`per-shot controls ${locale}`, async () => {
  const text = key => uiText(locale, key)
  const page = await fixture.browser.newPage({ viewport: { width: 1100, height: 720 } })
  try {
    await page.goto(fixture.url(HARNESS, `?locale=${locale}&switch`))
    await page.addStyleTag({ content: freshTailwindCss() })
    await page.addStyleTag({ url: '/src/styles/index.css' })
    await assertTailwindApplied(page, 'storyboard-only-what-works.test.mjs')
    await expect(page.locator('[data-storyboard-editor]')).toBeVisible()
    const editor = page.locator('[data-storyboard-editor]')
    const editorProof = await proveProbe(editor, 'Original storyboard editor and its control scope')
    await expectAbsent(editor.getByRole('button', { name: /并发|concurrency/i }), {
      provenBy: editorProof, message: '分镜编辑器不提供并发按钮',
    })
    expect(await editor.locator(':scope > *').evaluateAll(elements => elements.map(element => element.tagName)), 'board:StoryboardOnlyWhatWorks/removed.strips').toEqual(['HEADER', 'DIV', 'FOOTER'])
    await expect(page.locator('[data-storyboard-aspect-default]'), 'board:StoryboardOnlyWhatWorks/heading.film').toBeVisible()
    await expectAbsent(page.locator('[data-storyboard-selection-toolbar]'), { provenBy: editorProof })
    await page.getByRole('checkbox', { name: uiTextWith(locale, 'storyboardEditor.selection.rowAria', { index: 1 }), exact: true }).check()
    const toolbar = page.locator('[data-storyboard-selection-toolbar]')
    await expect(toolbar.getByRole('button'), 'board:StoryboardOnlyWhatWorks/selection.actions').toHaveCount(4)
    const toolbarBox = await toolbar.boundingBox()
    expect(toolbarBox.x).toBeGreaterThanOrEqual(0)
    expect(toolbarBox.x + toolbarBox.width).toBeLessThanOrEqual(1100)
    expect(toolbarBox.y + toolbarBox.height).toBeLessThanOrEqual(720)
    const tableBox = await page.locator('[data-storyboard-rows]').boundingBox()
    expect(Math.abs(toolbarBox.x + toolbarBox.width / 2 - tableBox.x - tableBox.width / 2)).toBeLessThan(1)
    const footerProof = await proveProbe(page.locator('[data-storyboard-plan-footer]'), 'Storyboard footer is mounted')
    await expectAbsent(page.locator('[data-storyboard-agent-handoff="footer"]'), { provenBy: footerProof })
    await toolbar.getByRole('button', { name: text('storyboardEditor.selection.clear') }).click()
    const model = page.locator('[data-storyboard-composer-bar="true"]').getByRole('button', { name: text('generationCommon.parameters.model'), exact: true })
    const imageSummary = await page.locator('[data-parameter-summary]').innerText()
    await model.click()
    // 第一行是「默认模型」：它现在是一行带品牌图和一句「跟随设置里的默认 · 现在是 X」的选项，所以量名字在不在，不量整行文字相等。
    await expect(page.getByRole('option').first(), 'board:StoryboardOnlyWhatWorks/row.model').toContainText(text('storyboardEditor.defaultModel'))
    await expect(page.getByText(text('storyboardEditor.imageModels'), { exact: true })).toBeVisible()
    await expect(page.getByText(text('storyboardEditor.videoModels'), { exact: true })).toBeVisible()
    fs.mkdirSync(path.resolve('tests/ux/shots/storyboard-only-what-works'), { recursive: true })
    await page.screenshot({ path: path.resolve(`tests/ux/shots/storyboard-only-what-works/${locale}-model-menu.png`), fullPage: true })
    await page.getByRole('option', { name: /Fixture 视频/ }).click()
    const shot = () => page.evaluate(() => Object.values(window.originalStoryboard.plans()).flat()[0].plan.shots[0])
    expect((await shot()).shotKind).toBe('video')
    expect((await shot()).modelKey).toBe('pf-video')
    await expect(page.locator('[data-storyboard-composer-params="video"] [data-parameter-summary]')).toBeVisible()
    expect(await page.locator('[data-parameter-summary]').innerText()).not.toBe(imageSummary)
    await model.click()
    await expect(page.getByRole('option').first()).toContainText(text('storyboardEditor.defaultModel'))
    await page.getByRole('option').first().click()
    expect((await shot()).shotKind).toBe('video')
    await page.locator('[data-storyboard-row-menu-trigger="1"]').click()
    const menuProof = await proveProbe(page.locator('[data-storyboard-row-menu="1"]'), 'The real row menu is open')
    await expectAbsent(page.locator('[data-storyboard-row-menu="1"]').getByRole('button', { name: locale === 'en' ? 'Skip once' : '本次跳过', exact: true }), { provenBy: menuProof })
    await expectAbsent(page.locator('[data-storyboard-row-menu="1"]').getByRole('switch', { name: text('storyboardEditor.keyframeFirst') }), { provenBy: menuProof })
    await page.keyboard.press('Escape')
    const toggle = page.locator('[data-storyboard-film-first-frame]').getByRole('switch', { name: text('storyboardEditor.filmFirstFrame') })
    const before = await shot()
    await toggle.check()
    await page.locator('[data-storyboard-row="1"] [data-shot-frame-item="frame-1"]').click()
    const prompt = page.getByRole('textbox', { name: uiTextWith(locale, 'storyboardEditor.frames.framePromptAria', { index: 1, position: 1 }) })
    await prompt.fill('saved keyframe prompt')
    await toggle.uncheck()
    const after = await shot()
    expect(after.modelKey).toBe(before.modelKey)
    expect(after.params).toEqual(before.params)
    expect(after.frames ?? []).toHaveLength(0)
    expect(after.inactiveFirstFrameDraft, 'board:StoryboardOnlyWhatWorks/row.keyframe-toggle').toMatchObject({ prompt: 'saved keyframe prompt' })
    const folder = path.resolve('tests/ux/shots/storyboard-only-what-works')
    fs.mkdirSync(folder, { recursive: true })
    for (const scheme of ['light', 'dark']) {
      await page.evaluate(scheme => document.documentElement.setAttribute('data-mantine-color-scheme', scheme), scheme)
      await page.screenshot({ path: path.join(folder, `${locale}-${scheme}-minimum.png`), fullPage: true })
    }
  } finally { await page.close() }
})

for (const locale of ['zh-CN', 'en']) test(`keyframe toggle preserves authored video settings ${locale}`, async () => {
  const page = await fixture.browser.newPage({ viewport: { width: 1100, height: 720 } })
  try {
    await page.goto(fixture.url(HARNESS, `?locale=${locale}&switch&media=video`))
    await page.addStyleTag({ content: freshTailwindCss() })
    await page.addStyleTag({ url: '/src/styles/index.css' })
    const shot = () => page.evaluate(() => Object.values(window.originalStoryboard.plans()).flat()[0].plan.shots[0])
    await expect(page.locator('[data-storyboard-row="1"]')).toBeVisible()
    const before = await shot()
    expect(before.modelKey).toBe('pf-video')
    // 夹具写的是 durationSec 5 加 params.duration 5：视频镜头的时长只住 durationSec，方案进 store 时收掉 params 里那份（2026-11-17）。
    expect(before.durationSec).toBe(5)
    expect(before.params).toEqual({ resolution: '720p' })
    const filmToggle = page.locator('[data-storyboard-film-first-frame]').getByRole('switch', { name: uiText(locale, 'storyboardEditor.filmFirstFrame') })
    await filmToggle.check()
    await page.locator('[data-storyboard-row="1"] [data-shot-frame-item="frame-1"]').click()
    await page.getByRole('textbox', { name: uiTextWith(locale, 'storyboardEditor.frames.framePromptAria', { index: 1, position: 1 }) }).fill('authored keyframe')
    await filmToggle.uncheck()
    const after = await shot()
    expect(after.modelKey).toBe(before.modelKey)
    expect(after.modelVendor).toBe(before.modelVendor)
    expect(after.durationSec).toBe(before.durationSec)
    expect(after.params).toEqual(before.params)
    expect(after.frames ?? []).toHaveLength(0)
    expect(after.inactiveFirstFrameDraft).toMatchObject({ prompt: 'authored keyframe' })
  } finally { await page.close() }
})

for (const locale of ['zh-CN', 'en']) for (const scheme of ['light', 'dark']) test(`last row clears selection toolbar ${locale} ${scheme}`, async () => {
  const page = await fixture.browser.newPage({ viewport: { width: 1100, height: 720 } })
  try {
    await page.goto(fixture.url(HARNESS, `?locale=${locale}&many`))
    await page.addStyleTag({ content: freshTailwindCss() })
    await page.addStyleTag({ url: '/src/styles/index.css' })
    await page.evaluate(scheme => document.documentElement.setAttribute('data-mantine-color-scheme', scheme), scheme)
    const editor = page.locator('[data-storyboard-editor]')
    await editor.locator('input[data-storyboard-select="3"]').check()
    await editor.locator('[data-storyboard-scroll]').evaluate(element => { element.scrollTop = element.scrollHeight })
    const summary = editor.locator('[data-storyboard-row="3"] [data-parameter-summary]')
    await expect(summary).toBeVisible()
    const rowBox = await editor.locator('[data-storyboard-row="3"]').boundingBox()
    const toolbarBox = await editor.locator('[data-storyboard-selection-toolbar]').boundingBox()
    const folder = path.resolve('tests/ux/shots/storyboard-only-what-works')
    fs.mkdirSync(folder, { recursive: true })
    await page.screenshot({ path: path.join(folder, `${locale}-${scheme}-scroll-clearance.png`) })
    const clearance = await editor.locator('[data-storyboard-scroll]').evaluate(element => Number.parseFloat(getComputedStyle(element).scrollPaddingBottom))
    expect(clearance, 'The scroll tail must reserve at least the actual toolbar height').toBeGreaterThanOrEqual(toolbarBox.height)
    expect(rowBox.y + rowBox.height, 'The entire final shot must scroll fully above the sticky actions').toBeLessThanOrEqual(toolbarBox.y)
  } finally { await page.close() }
})
