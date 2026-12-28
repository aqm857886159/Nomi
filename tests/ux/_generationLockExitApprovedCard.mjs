import { confirmLockExitSpend } from './_generationLockExitHosting.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { expect } from '@playwright/test'
import { expectHittable, expectOverlayReachable, waitForVisualQuiescence } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { readProject } from './agent-runtime-walk-support.mjs'
import { openStoryboardEditor } from './_creationResourceTree.mjs'
import { canvasFitView, closeRailDrawer, collapseAgentPanel, switchGenerationView, switchWorkspace } from './_shell.mjs'
import { prepareLockExitStoryboard } from './_generationLockExitSteps.mjs'
import { uiText, uiTextWith } from './full-walk/invariants.mjs'

export async function expectCssColor(locator, property, value) {
  const colors = await locator.evaluate((element, { property, value }) => {
    const probe = document.createElement('div'); probe.style.setProperty(property, value); element.append(probe)
    const expected = getComputedStyle(probe).getPropertyValue(property), actual = getComputedStyle(element).getPropertyValue(property)
    probe.remove()
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1
    const context = canvas.getContext('2d')
    const rgba = color => { context.clearRect(0, 0, 1, 1); context.fillStyle = color; context.fillRect(0, 0, 1, 1); return Array.from(context.getImageData(0, 0, 1, 1).data) }
    return { actual: rgba(actual), expected: rgba(expected) }
  }, { property, value })
  assert.deepEqual(colors.actual, colors.expected, `${property}: ${value}`)
}

export function expectToken(locator, property, token) { return expectCssColor(locator, property, `var(--${token})`) }

/** Real discarded reply and accepted slow task; only the supplier is a fixture. */
export async function approvedUnknownResultCardJourney(input) {
  const { page, projectId, proxy, fixture, locale, screenshotDir } = input
  const t = key => uiText(locale, key), report = { checks: {}, screenshots: [], requestsBeforeDecision: [] }
  const nodes = async () => (await readProject(page, projectId)).payload.generationCanvas.nodes
  const shot = async name => { await waitForVisualQuiescence(page); fs.mkdirSync(screenshotDir, { recursive: true }); const file = path.join(screenshotDir, `${name}.png`); await page.screenshot({ path: file }); report.screenshots.push(file) }
  const setTheme = async dark => page.evaluate(dark => { document.documentElement.classList.toggle('dark', dark); document.documentElement.dataset.theme = dark ? 'dark' : 'light'; document.documentElement.dataset.nomiColorScheme = dark ? 'dark' : 'light'; document.documentElement.style.colorScheme = dark ? 'dark' : 'light'; document.documentElement.setAttribute('data-mantine-color-scheme', dark ? 'dark' : 'light') }, dark)
  let design
  const canvas = async id => { await switchWorkspace(page, 'generation'); await switchGenerationView(page, 'canvas'); await collapseAgentPanel(page); await page.waitForFunction(() => Boolean(window.__nomiCanvasStore)); await page.evaluate(id => window.__nomiCanvasStore.getState().selectNode(id), id); await canvasFitView(page); await page.evaluate(id => window.dispatchEvent(new CustomEvent('nomi-focus-generation-node', { detail: { nodeId: id } })), id); return page.locator(`[data-node-id="${id}"]`).first() }
  const list = async id => { await switchWorkspace(page, 'generation'); await switchGenerationView(page, 'list'); await collapseAgentPanel(page); if (await page.locator('[data-list-detail-back]').isVisible()) await page.locator('[data-list-detail-back]').click(); const node = (await nodes()).find(n => n.id === id); await page.locator(node.meta.anchorId ? `[data-list-anchor="${design.id}:${node.meta.anchorId}"], [data-list-unreferenced-asset="${id}"]` : `[data-list-card="${id}"]`).first().click(); return page.locator('[data-list-detail-preview]') }
  const storyboard = async id => { await openStoryboardEditor(page, design.id); await closeRailDrawer(page, 'docs'); await collapseAgentPanel(page); if (await page.locator('[data-storyboard-anchors]').getAttribute('data-storyboard-anchors-expanded') !== 'true') await page.locator('[data-storyboard-anchors-toggle]').click(); const node = (await nodes()).find(n => n.id === id); const row = page.locator(`[data-storyboard-anchor-row="${node.meta.anchorId}"]`); await row.scrollIntoViewIfNeeded(); return row.locator('[data-anchor-face]') }
  const dialog = page.locator('[data-spend-confirm-dialog]')
  const checkDialog = async state => {
    // board:UnknownResultCard/confirm.card — real shell, icon, width and exclusive decision.
    await expect(dialog).toHaveCount(1); await expect(dialog).toBeVisible(); assert.equal(Math.round((await dialog.boundingBox()).width), 380); await expect(dialog.locator('svg').first()).toBeVisible()
    // board:UnknownResultCard/confirm.title
    await expect(dialog).toContainText(t('generationCommon.spend.resend.title.image'))
    // board:UnknownResultCard/confirm.body.restart / board:UnknownResultCard/confirm.body.waiting
    const body = dialog.locator('p').filter({ hasText: t(`generationCommon.spend.resend.${state}`) }).first()
    assert.equal(await body.textContent(), t(`generationCommon.spend.resend.${state}`)); assert.equal(await body.evaluate(e => getComputedStyle(e).whiteSpace), 'pre-line')
    await page.mouse.move(0, 0)
    // board:UnknownResultCard/confirm.resend — default semantic ink, never danger.
    await expectToken(dialog.locator('[data-spend-confirm-action="confirm"]'), 'background-color', 'nomi-ink')
    await expect(dialog.locator('[data-spend-confirm-action="confirm"]')).toHaveText(t('generationCommon.observability.action.releaseRegenerate.main'))
  }
  try {
    design = await prepareLockExitStoryboard(input); await openStoryboardEditor(page, design.id); await page.locator('[data-place-storyboard]').click(); await expect.poll(async () => (await nodes()).length).toBe(5)
    const assets = (await nodes()).filter(n => n.meta?.anchorId), unknown = assets[0], waiting = assets[1]
    await canvas(unknown.id); proxy.dropNextReply(); await page.locator('[data-composer-host="canvas"] [data-bar-segment="generate"]').click()
    await expect.poll(async () => (await nodes()).find(n => n.id === unknown.id)?.status, { timeout: stationTimeout({ operations: 5 }) }).toBe('error')
    for (const [name, open] of [['Storyboard', storyboard], ['Canvas', canvas], ['List', list]]) {
      const surface = await open(unknown.id)
      const card = name === 'Storyboard'
        ? surface
        : surface.getByRole('status', { name: t('generationCommon.observability.error.submissionUnknown.reason'), exact: true })
      // board:UnknownResultCard/restart.card / board:UnknownResultCard/restart.storyboard-cell
      await expectToken(card, 'background-color', 'nomi-paper'); await expectToken(card, 'border-top-color', 'nomi-line')
      await expectToken(card.locator('svg').first(), 'color', 'nomi-warning-ink')
      // board:UnknownResultCard/restart.title
      await expect(card).toContainText(t('generationCommon.observability.error.submissionUnknown.reason'))
      // board:UnknownResultCard/restart.resend / board:UnknownResultCard/restart.view-task
      const resend = card.getByRole('button', { name: t('generationCommon.observability.action.releaseRegenerate.main'), exact: true }); await expectToken(resend, 'background-color', 'nomi-ink'); await expect(resend.locator('svg')).toBeVisible(); if (name === 'Storyboard') await expect(card.getByRole('button', { name: t('generationCommon.observability.action.reconcile.main'), exact: true })).toBeVisible()
      if (name !== 'Storyboard') {
        // board:UnknownResultCard/restart.footer / board:UnknownResultCard/restart.view-task / board:UnknownResultCard/restart.dismiss
        // 2026-12-06 起（RetiredModels 板 supersedes，用户原话「下架老模型样张的 a–d 四项； 没问题 可以的」）：底栏一行、整排在卡内；
        // 「查看任务」（次动作）与三颗各自要么直接可见（且在卡内），要么在「⋯」菜单里——一颗都不能凭空消失。窄画布卡上四颗都进「⋯」。
        const dismiss = card.getByRole('button', { name: t('generationCommon.error.dismiss'), exact: true })
        await expect(dismiss).toBeVisible()
        if (name === 'Canvas') {
          // 点击菜单前检查。Playwright 会自动滚动祖先，点击后再量会把上沿被裁的情况藏掉。
          await waitForVisualQuiescence(page)
          await expectOverlayReachable(card, '从分镜返回后，失败卡整张在画布内')
          await expectHittable(dismiss, '失败卡右上角的关闭按钮')
        }
        const cardBox = await card.boundingBox(), footer = card.locator('[data-board="retired.fail-footer-overflow"]'), footerBox = await footer.boundingBox()
        assert.ok(footerBox.height <= 40, `failure footer stays on one line (height ${footerBox.height})`)
        assert.ok(footerBox.x >= cardBox.x && footerBox.x + footerBox.width <= cardBox.x + cardBox.width + 0.5 && footerBox.y + footerBox.height <= cardBox.y + cardBox.height + 0.5, 'failure footer stays inside the card')
        const folded = []
        for (const key of ['generationCommon.observability.action.reconcile.main', 'generationCommon.error.copyDetails', 'generationCommon.error.feedback', 'generationCommon.error.technicalDetails']) {
          const button = footer.getByRole('button', { name: t(key), exact: true })
          if (!(await button.isVisible())) { folded.push(t(key)); continue }
          const box = await button.boundingBox(); assert.ok(box.x + box.width <= cardBox.x + cardBox.width + 0.5 && Math.abs(box.y + box.height / 2 - (footerBox.y + footerBox.height / 2)) <= 2, `${t(key)} sits on the footer line inside the card`)
        }
        if (folded.length) {
          await footer.locator('[data-overflow-trigger]').click(); const menu = page.getByTestId('nomi-overflow-menu'); await expect(menu).toBeVisible()
          for (const name of folded) await expect(menu.getByText(name, { exact: true })).toBeVisible()
          await page.keyboard.press('Escape'); await expect(menu).not.toBeVisible()
        } else assert.equal(await footer.locator('[data-overflow-trigger]').isVisible(), false, 'no ⋯ when everything fits')
        const dismissBox = await dismiss.boundingBox(); assert.ok(cardBox.x + cardBox.width - dismissBox.x - dismissBox.width <= 20, 'dismiss stays at the existing top-right edge')
      }
      // board:UnknownResultCard/pill.no-duplicate
      if (name === 'Canvas') assert.equal((await surface.locator('[data-node-inline-status]').innerText()).trim(), '')
      if (locale === 'zh-CN') await shot(`Restart${name}`)
      const before = JSON.stringify((await nodes()).find(n => n.id === unknown.id)), posts = proxy.records.length
      await resend.click(); await checkDialog('unknown'); if (locale === 'zh-CN') await shot(`Confirm${name}`)
      if (locale === 'en' && name === 'List') await shot('EnLightList')
      // board:UnknownResultCard/confirm.cancel — every dismissal is no dispatch and no mutation.
      for (const action of ['cancel', 'close', 'escape', 'backdrop']) {
        if (action === 'escape') await page.keyboard.press('Escape')
        else if (action === 'backdrop') await page.mouse.click(2, 2)
        // 关闭键是外壳给的（Mantine 的 Modal.CloseButton），按角色 + 名字点；取消在卡里，仍认它自己的锚点。
        else if (action === 'close') await dialog.getByRole('button', { name: t('common.close'), exact: true }).click()
        else await dialog.locator(`[data-spend-confirm-action="${action}"]`).click()
        await expect(dialog).not.toBeVisible(); assert.equal(proxy.records.length, posts); assert.equal(JSON.stringify((await nodes()).find(n => n.id === unknown.id)), before)
        if (action !== 'backdrop') { await resend.click(); await checkDialog('unknown') }
      }
      report.checks[name] = true
    }
    await setTheme(true)
    if (locale === 'en') { await canvas(unknown.id); await shot('EnDarkCanvas'); const face = await storyboard(unknown.id); await face.getByRole('button', { name: t('generationCommon.observability.action.releaseRegenerate.main'), exact: true }).click(); await checkDialog('unknown'); await shot('EnDarkConfirm'); await dialog.locator('[data-spend-confirm-action="cancel"]').click() }
    else { await storyboard(unknown.id); await shot('ZhDarkStoryboard') }
    await setTheme(false)
    fixture.holdTasks(true); await canvas(waiting.id); await page.locator('[data-composer-host="canvas"] [data-bar-segment="generate"]').click()
    await expect.poll(async () => (await nodes()).find(n => n.id === waiting.id)?.status, { timeout: stationTimeout({ turns: 1 }) }).toBe('recoverable')
    const face = await storyboard(waiting.id)
    // board:UnknownResultCard/waiting.storyboard-cell / board:UnknownResultCard/waiting.resend
    const labels = await face.getByRole('button').allTextContents(); assert.deepEqual(labels, [t('generationCommon.production.runAction.retry-retrieval'), t('generationCommon.observability.action.releaseRegenerate.main'), t('generationCommon.observability.action.reconcile.main')]); await expectToken(face.getByRole('button').first(), 'background-color', 'nomi-ink'); await expectToken(face.getByRole('button').nth(1), 'border-top-color', 'nomi-line')
    assert.ok(await face.evaluate(e => e.scrollWidth <= e.clientWidth + 1 && e.scrollHeight <= e.clientHeight + 1), '135x240 cell must contain all actions')
    if (locale === 'zh-CN') await shot('WaitingStoryboard')
    const surface = await canvas(waiting.id)
    // board:UnknownResultCard/waiting.card / board:UnknownResultCard/arrow.opens-card
    await expect(surface.getByRole('button', { name: t('generationCommon.production.runAction.retry-retrieval'), exact: true })).toBeVisible()
    const postsBeforeResend = proxy.records.length
    await page.locator('[data-composer-host="canvas"] [data-bar-segment="generate"]').click()
    await checkDialog('unretrieved')
    if (locale === 'zh-CN') await shot('WaitingCanvasConfirm')
    await dialog.locator('[data-spend-confirm-action="cancel"]').click()
    await expect(dialog).not.toBeVisible()
    assert.equal(proxy.records.length, postsBeforeResend, 'cancel must not dispatch a second request')
    // board:UnknownResultCard/waiting.retrieve — genuine free query, no extra POST.
    const posts = proxy.records.length; fixture.holdTasks(false); await surface.getByRole('button', { name: t('generationCommon.production.runAction.retry-retrieval'), exact: true }).click(); await expect.poll(async () => (await nodes()).find(n => n.id === waiting.id)?.status, { timeout: stationTimeout({ operations: 5 }) }).toBe('success'); assert.equal(proxy.records.length, posts)
    // board:UnknownResultCard/other-failures.red — real provider refusal remains a failure.
    await expect.poll(async () => (await nodes()).find(n => n.id === waiting.id)?.status, { timeout: stationTimeout({ operations: 5 }) }).toBe('success')
    const ordinary = (await nodes()).find(n => n.id === waiting.id); proxy.setLimit(0); await canvas(ordinary.id); await page.locator('[data-composer-host="canvas"] [data-bar-segment="generate"]').click(); await confirmLockExitSpend(page, report, { shot, until: async () => (await nodes()).find(n => n.id === ordinary.id)?.status === 'error' }); await expect.poll(async () => (await nodes()).find(n => n.id === ordinary.id)?.status, { timeout: stationTimeout({ operations: 5 }) }).toBe('error'); await expect(page.locator(`[data-node-id="${ordinary.id}"] [role="alert"]`)).toBeVisible()
    await storyboard(unknown.id)
    // board:UnknownResultCard/notice.skipped
    // 「生成整组」的真入口：组里一张上一次还没结束（主进程还开着，不上卡、确认后算「跳过」），一张刚失败的（默认勾上）；确认后报「跳过了 1 张」。
    // 一组全是上一次还没结束的，「生成整组」置灰、悬停说原因，到不了这句（修前 / 修后对照图另交）。
    const noticeText = [
      uiTextWith(locale, 'generationCommon.batchPlan.failed', { count: 1, tail: '' }),
      uiTextWith(locale, 'generationCommon.batchPlan.openRunsSkipped', { count: 1 }),
    ].join(' · ')
    const noticeStartedAt = Date.now()
    assert.equal(await page.evaluate(ids => window.__nomiRunGroupGenerate(ids), [unknown.id, waiting.id]), 'started')
    // 同一家、同一个模型、同一个价已经批过一次的，这一批不再弹卡（11-13 拍板）；弹了就照常确认。
    // 先取得这批「查看结果」旁的实文，再逐字核对。文案不符要立刻报实值，不能等到整轮超时。
    const batchNotice = page.locator('[data-toast-action]').and(page.getByRole('button', {
      name: t('generationCommon.batchPlan.viewResults'), exact: true,
    })).locator('..').locator('[data-toast-message]:visible')
    await confirmLockExitSpend(page, report, {
      context: 'batch-notice',
      until: async () => {
        const texts = await batchNotice.allTextContents()
        if (!texts.length) return false
        assert.equal(texts.length, 1)
        report.noticeText = texts[0]
        return true
      },
    })
    assert.equal(report.noticeText, noticeText)
    report.noticeVisibleMs = Date.now() - noticeStartedAt
    if (locale === 'zh-CN') await shot('NoticeStoryboard')
    report.checks.completed = true; return report
  } catch (error) { error.report = report; throw error }
}
