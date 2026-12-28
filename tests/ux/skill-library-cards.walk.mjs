import fs from 'node:fs'
import path from 'node:path'
import { launchNomiApp } from './_launchApp.mjs'
import { expect, expectAbsent, proveProbe } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { COMPOSER_SKILL, COMPOSER_INPUT, agentSlashMenu, clearComposerText } from './agent-runtime-walk-support.mjs'
import { newProjectEntry, openRailDrawer, setAppLanguage } from './_shell.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
const output = walkEvidenceDir()
const run = await launchNomiApp({ name: 'skill-library-cards', settleMs: 0,
  env: process.env.NOMI_SKILL_UI_DEV_URL ? { NOMI_RENDERER_URL: process.env.NOMI_SKILL_UI_DEV_URL, VITE_DEV_SERVER_URL: process.env.NOMI_SKILL_UI_DEV_URL } : {},
  initialLocalStorage: { 'nomi-color-scheme': 'light', 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen' },
})
// 技能库 / 提示词库 2026-10-24 改版：技能库只列技能（类型筛选删了，Q1），首页每组露一行——用搜索找到要的那张；
// 效果住在提示词库，「用到节点」删了（Q4），效果经提示词库「放上画布」新建节点。
const page = run.win
page.setDefaultTimeout(stationTimeout({ operations: 2 }))
try {
  const window = await run.app.browserWindow(page)
  await window.evaluate(w => w.setBounds({ x: 0, y: 0, width: 1680, height: 980 }))
  await newProjectEntry(page).click()
  const skillButton = page.locator(COMPOSER_SKILL).first()
  await skillButton.click()
  const picker = await agentSlashMenu(page)
  await picker.locator('[data-v4-skill-footer="true"]').click()
  const gallery = page.locator('[data-skill-drop-zone]')
  await proveProbe(gallery.locator('[data-skill-card]'), '真实技能卡片已加载')
  await gallery.locator('input[type="search"]').fill('跨镜一致性')
  const multi = gallery.locator('[data-skill-card="skill:director-consistency"]')
  await multi.scrollIntoViewIfNeeded()
  await expect(multi.locator('img')).toBeVisible()
  await expect.poll(() => multi.locator('img').evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true)
  await page.screenshot({ path: path.join(output, '01-library.png') })
  await multi.click()
  const detail = page.getByRole('dialog', { name: '跨镜一致性', exact: true })
  await expect(detail.getByRole('heading', { name: '跨镜一致性', exact: true })).toBeVisible()
  await expect(detail.getByRole('heading', { name: '一、一致性的六个维度', exact: true })).toBeVisible()
  await expect(detail).not.toContainText('metadata:')
  await page.screenshot({ path: path.join(output, '02-detail.png') })
  await detail.getByRole('button', { name: '放进对话', exact: true }).click()
  const firstChip = page.locator('[data-v4-chip="skill"]').first()
  await expect(firstChip).toContainText('跨镜一致性')
  const firstChipProof = await proveProbe(firstChip, '已挂载「跨镜一致性」技能芯片')
  await firstChip.getByRole('button').click()
  await expectAbsent(page.locator('[data-v4-chip="skill"]'), { provenBy: firstChipProof, message: '移除后才允许放入下一个技能' })
  // 入仓的第三方技能「Seedance 2 官方提示词优化」：中英界面各走一遍——技能库搜得到（名字随界面语言）、详情里带出处与许可、放进对话后芯片挂上。
  // 选这条而不是 lane-live-skills：这条本来就走「技能库 → 详情 → 放进对话」，且是唯一量到真实内置技能卡的那条；lane-live 走的是导入用户技能。
  const intake = { 'zh-CN': { search: 'Seedance 2 官方提示词优化', title: 'Seedance 2 官方提示词优化', add: '放进对话' }, en: { search: 'Seedance 2 Official Prompt Guide', title: 'Seedance 2 Official Prompt Guide', add: 'Add to chat' } }
  // 先英后中：做完界面回到中文，后面的步骤都按中文文案找东西。
  for (const locale of ['en', 'zh-CN']) {
    await setAppLanguage(page, locale)
    const text = intake[locale]
    await page.locator(COMPOSER_SKILL).first().click()
    await picker.locator('[data-v4-skill-footer="true"]').click()
    const library = page.locator('[data-skill-drop-zone]')
    await proveProbe(library.locator('[data-skill-card]'), '真实技能卡片已加载')
    await library.locator('input[type="search"]').fill(text.search)
    const card = library.locator('[data-skill-card="skill:seedance-2-prompt-guide"]')
    await card.scrollIntoViewIfNeeded()
    await expect(card, `${locale}：技能库里搜不到「${text.title}」`).toBeVisible()
    await expect.poll(async () => (await card.boundingBox())?.x ?? -1, { message: `${locale}：技能库抽屉没滑到位` }).toBeGreaterThan(60)
    await expect(card).toContainText(text.title)
    await expect.poll(() => card.locator('img').evaluate(img => img.complete && img.naturalWidth > 0), { message: `${locale}：封面没出来` }).toBe(true)
    await page.screenshot({ path: path.join(output, `07-seedance-library.${locale}.png`) })
    await card.click()
    const seedance = page.getByRole('dialog', { name: text.title, exact: true })
    await expect(seedance.getByRole('heading', { name: text.title, exact: true })).toBeVisible()
    await expect(seedance).toContainText('Apache-2.0')
    await expect(seedance).not.toContainText('metadata:')
    await page.screenshot({ path: path.join(output, `07b-seedance-detail.${locale}.png`) })
    await seedance.getByRole('button', { name: text.add, exact: true }).click()
    const seedanceChip = page.locator('[data-v4-chip="skill"]').filter({ hasText: text.title }).first()
    await expect(seedanceChip, `${locale}：放进对话后芯片没挂上「${text.title}」`).toBeVisible()
    await page.screenshot({ path: path.join(output, `08-seedance-attached.${locale}.png`) })
    const seedanceChipProof = await proveProbe(seedanceChip, `${locale}：已挂载 Seedance 技能芯片`)
    await seedanceChip.getByRole('button').click()
    await expectAbsent(page.locator('[data-v4-chip="skill"]'), { provenBy: seedanceChipProof, message: `${locale}：移除已挂技能芯片以供下一项使用` })
  }
  await page.locator(COMPOSER_SKILL).first().click()
  const selectedPicker = await agentSlashMenu(page)
  const input = page.locator(COMPOSER_INPUT + ':focus')
  const skills = selectedPicker.locator('[data-v4-command^="skill:"]')
  const promptsInMenu = selectedPicker.locator('[data-v4-command^="prompt:"]')
  const skillProof = await proveProbe(skills, '技能列表显示技能')
  await page.keyboard.insertText('人物三视图')
  await expect(selectedPicker.locator('[data-v4-command="prompt:effect-character-three-view"]')).toBeVisible()
  const promptProof = await proveProbe(promptsInMenu, '搜索提示词有结果')
  await expectAbsent(skills, { provenBy: skillProof })
  await clearComposerText(input)
  await page.keyboard.insertText('/director-consistency')
  const row = selectedPicker.locator('[data-v4-command="skill:director-consistency"]')
  await expect(row).toBeVisible()
  await expectAbsent(promptsInMenu, { provenBy: promptProof })
  await row.hover()
  await expect(row).toHaveAttribute('aria-selected', 'true')
  await expect(row.locator('img[data-skill-media="image"]')).toBeVisible()
  await page.screenshot({ path: path.join(output, '03-composer-preview.png') })
  await page.keyboard.press('Escape')
  await clearComposerText(input)
  const prompts = await openRailDrawer(page, 'prompts', '左栏「提示词」')
  await prompts.locator('input[type="search"]').fill('人物三视图')
  await prompts.locator('[data-prompt-card="effect-character-three-view"] button').first().click()
  await page.locator('[data-prompt-preview="effect-character-three-view"] [data-prompt-detail-add]').click()
  // 「已填」不再有自己的标记（生成框只在空节点时出推荐那一行）：新节点带着效果正文、推荐行不出现，就是放上去了。
  const editor = page.locator('.generation-canvas-v2-node__composer [contenteditable="true"]').first()
  await expect(editor, '放上画布后新节点没带上效果正文').not.toHaveText('')
  await expectAbsent(page.locator('[data-node-effect-chips="empty"]'), {
    provenBy: await proveProbe(editor, '生成框已有正文'), message: '有正文时不该出空节点推荐',
  })
  await clearComposerText(editor)
  await expect(page.locator('[data-node-effect-chips="empty"] [data-effect-chip]')).toHaveCount(4)
  const chipsProof = await proveProbe(page.locator('[data-effect-chip]'), '空节点四个常用效果')
  await page.screenshot({ path: path.join(output, '04-node-empty.png') })
  // 对齐 UxU3CrossPage.board.json `u3.composer.prompt-presets` 与 PR-W2-9 `NodeEffectChips` 锚定契约：
  // 必须直接量到真实 `.generation-canvas-v2-node__composer-card`（零回退），同时锁死右边缘对齐（align="end"）与上方弹出（side="top", gap=8）。
  const composer = page.locator('.generation-canvas-v2-node__composer').first()
  const composerCard = composer.locator('.generation-canvas-v2-node__composer-card').first()
  await page.locator('[data-effect-more]').click()
  await expect(page.getByTestId('node-effect-menu')).toBeVisible()
  const anchorRect = await composerCard.boundingBox()
  const menuRect = await page.getByTestId('node-effect-menu').boundingBox()
  expect(anchorRect, 'Composer card anchor must have a real boundingBox').not.toBeNull()
  expect(menuRect, 'Effect menu must have a real boundingBox').not.toBeNull()
  const initialVerticalGap = anchorRect.y - (menuRect.y + menuRect.height)
  expect(Math.abs((menuRect.x + menuRect.width) - (anchorRect.x + anchorRect.width)), 'Effect menu must remain right-aligned to its composer card anchor').toBeLessThan(16)
  expect(initialVerticalGap, 'Effect menu must stay strictly separated above the composer card (gap > 0)').toBeGreaterThanOrEqual(4)
  expect(Math.abs(initialVerticalGap - 8), 'Effect menu must keep gap=8 above its composer card anchor').toBeLessThanOrEqual(4)
  await page.keyboard.press('Escape')
  await composer.evaluate(element => { element.style.translate = '37px 19px' })
  await page.locator('[data-effect-more]').click()
  await expect.poll(async () => {
    const anchor = await composerCard.boundingBox()
    const menu = await page.getByTestId('node-effect-menu').boundingBox()
    if (!anchor || !menu) return Infinity
    const verticalGap = anchor.y - (menu.y + menu.height)
    if (verticalGap < 4) return Infinity
    return Math.max(
      Math.abs((menu.x + menu.width) - (anchor.x + anchor.width)),
      Math.abs(verticalGap - 8),
    )
  }, { message: 'Additional transformed ancestry must preserve both horizontal align="end" and vertical side="top" gap=8' }).toBeLessThanOrEqual(4)
  await page.keyboard.press('Escape')
  await composer.evaluate(element => { element.style.translate = '' })
  await page.locator('[data-effect-more]').click()
  await page.screenshot({ path: path.join(output, '05-node-more.png') })
  await page.getByTestId('node-effect-menu').getByText('人物三视图', { exact: true }).click()
  await expect(editor).toContainText('三格人物等高')
  await expectAbsent(page.locator('[data-effect-chip]'), { provenBy: chipsProof })
  await page.screenshot({ path: path.join(output, '06-node-filled.png') })
  await page.getByRole('button', { name: '撤销', exact: true }).last().click()
  await expect(editor).toHaveText('')
  await expect(page.locator('[data-effect-chip]')).toHaveCount(4)
  fs.writeFileSync(path.join(output, 'journey.json'), JSON.stringify({ passed: true, paidCalls: 0, tasks: ['search and add skill to chat', 'filter and preview picker', 'add effect to canvas from prompt library, apply effect and undo', 'find the ingested Seedance 2 skill in zh and en, add to chat'] }, null, 2) + '\n')
} catch (error) {
  console.error(error)
  await page.screenshot({ path: path.join(output, 'FAIL.png') }).catch(captureError => console.error(captureError))
  throw error
} finally { await run.close() }
