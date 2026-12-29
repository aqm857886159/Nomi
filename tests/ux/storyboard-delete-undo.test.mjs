// Real original editor in Chromium; persistence/host ports are controlled, not Electron acceptance.
import { test } from 'vitest'
import { expect } from '@playwright/test'
import { chromium } from 'playwright'
import { assertTailwindApplied, freshTailwindCss } from './_freshTailwindCss.mjs'
import { useBrowserFixture } from './_browserFixture.mjs'

// 现编一次 Tailwind（收集阶段做完，不占用例自己的超时），后面各用例复用。
freshTailwindCss()
const HARNESS = 'tests/ux/fixtures/original-storyboard-editor-harness.html'
// Build and mount the real fixture under setup's existing budget. Scenario timeouts measure interactions.
const fixture = useBrowserFixture({ entries: [HARNESS], browserType: chromium, ready: '[data-storyboard-editor]' })
for (const scenario of ['redo', 'consumed', 'hidden', 'later-edit', 'outside', 'input', 'ordinary', 'immediate', 'generated-immediate']) test(`storyboard deletion Undo: ${scenario}`, async () => {
  const page = await fixture.browser.newPage({ viewport: { width: 1280, height: 1000 } })
  page.setDefaultTimeout(5000)
  try {
    await page.goto(fixture.url(HARNESS, `?undo=true${scenario === 'generated-immediate' ? '&confirm=true' : ''}`))
    await page.addStyleTag({ content: freshTailwindCss() })
    await assertTailwindApplied(page, 'storyboard-delete-undo.test.mjs')
    const editor = page.locator('[data-storyboard-editor]')
    await expect(editor).toBeVisible()
    await editor.getByRole('button', { name: '添加镜头', exact: true }).click()
    await expect(editor.locator('[data-storyboard-row]')).toHaveCount(2)
    const row = editor.locator('[data-storyboard-row="1"]')
    await row.getByRole('button', { name: '镜头操作', exact: true }).last().click()
    await page.locator('[data-storyboard-row-menu="1"]').getByRole('button', { name: '删除', exact: true }).click()
    if (scenario === 'generated-immediate') await page.getByRole('dialog').getByRole('button', { name: '删除镜头', exact: true }).click()
    await expect(editor.locator('[data-storyboard-row]')).toHaveCount(1)
    const remaining = editor.locator('[data-storyboard-row="1"]')
    if (scenario === 'later-edit') await editor.locator('header input').fill('Keep later title')
    if (!['immediate', 'generated-immediate'].includes(scenario)) await remaining.focus()
    if (scenario === 'consumed') await remaining.evaluate(el => el.addEventListener('keydown', event => { if (event.key.toLowerCase() === 'z') event.preventDefault() }))
    if (scenario === 'outside') await page.getByRole('button', { name: 'Outside editor', exact: true }).focus()
    if (scenario === 'input') await editor.locator('header input').focus()
    if (scenario === 'hidden') await page.getByRole('button', { name: 'Canvas sibling', exact: true }).click()
    await page.keyboard.press(scenario === 'redo' ? 'Meta+Shift+z' : 'Meta+z')
    if (['redo', 'consumed', 'hidden', 'outside', 'input'].includes(scenario)) {
      await expect(editor.locator('[data-storyboard-row]')).toHaveCount(1)
    } else if (scenario === 'later-edit') {
      // 统一撤销栈按先后顺序退：第一次 ⌘Z 先退回后做的标题修改，第二次 ⌘Z 再退回更早的删镜。
      await expect(editor.locator('[data-storyboard-row]')).toHaveCount(1)
      await expect(editor.locator('header input')).not.toHaveValue('Keep later title')
      await page.keyboard.press('Meta+z')
      await expect(editor.locator('[data-storyboard-row]')).toHaveCount(2)
    } else {
      await expect(editor.locator('[data-storyboard-row]')).toHaveCount(2)
    }
  } finally { await page.close() }
})

test('delayed delete confirmation cannot delete after the editor target changed', async () => {
  const page = await fixture.browser.newPage({ viewport: { width: 1280, height: 1000 } })
  page.setDefaultTimeout(5000)
  try {
    await page.goto(fixture.url(HARNESS, '?undo=true&confirm=true'))
    await page.addStyleTag({ content: freshTailwindCss() })
    await assertTailwindApplied(page, 'storyboard-delete-undo.test.mjs')
    const editor = page.locator('[data-storyboard-editor]')
    const row = editor.locator('[data-storyboard-row="1"]')
    await row.getByRole('button', { name: '镜头操作', exact: true }).last().click()
    await page.locator('[data-storyboard-row-menu="1"]').getByRole('button', { name: '删除', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    // A background author edit is controlled; the deletion and confirmation remain original UI.
    await editor.locator('header input').evaluate(input => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      setter.call(input, 'Newer target')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await expect(editor.locator('header input')).toHaveValue('Newer target')
    await dialog.getByRole('button', { name: '删除镜头', exact: true }).click()
    await expect(editor.locator('[data-storyboard-row]')).toHaveCount(1)
    await expect(editor.locator('[data-storyboard-action-feedback]')).toBeVisible()
  } finally { await page.close() }
})
