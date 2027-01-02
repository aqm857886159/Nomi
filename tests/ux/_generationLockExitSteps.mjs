import { draftShotIdsOf, operationIdOf, scriptTurn } from './full-walk/brain.mjs'
import { clickOrFail, expectAbsent, proveProbe, waitForVisualQuiescence } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { canvasFitView, collapseAgentPanel, switchGenerationView, switchWorkspace } from './_shell.mjs'
import { findCanvasBlankPoint, waitForCanvasViewportSettled } from './_canvasHit.mjs'
import { GROUP_FRAME_SELECTOR, groupFrameGenerateAll } from './_groupFrame.mjs'
import { groupGenerateButton } from './_groupGenerate.mjs'
import { openStoryboardEditor } from './_creationResourceTree.mjs'
import { chooseAssistantModel, sendCreation, readProject, openCanvas, CREATION_PANEL } from './agent-runtime-walk-support.mjs'
import { uiText } from './full-walk/invariants.mjs'
import { confirmLockExitSpend, LOCK_EXIT_JOURNEY_CONDITIONS } from './_generationLockExitHosting.mjs'
import { FIXTURE_TEXT_MODEL_LABEL } from './agent-runtime-fixture.mjs'

export const LOCK_EXIT_BUILD_MARKERS = ['nomi:tasks:canvas-open-runs', 'generationCommon.spend.resend.title.', 'storyboard-batch-shot-ownership-v2-']
export const LOCK_EXIT_SCRIPT = '清晨，林薇在旧书店找到一封信。她走到窗边，最后把信放在桌上。'
const dialog = '[data-spend-confirm-dialog]'
const timeout = stationTimeout({ turns: 1 })

export function lockExitFixtureInput(project, fixture) {
  return { projectId: project.projectId, fixture, textLabel: FIXTURE_TEXT_MODEL_LABEL }
}

async function readLockExitProject(page, projectId) {
  assert.ok(typeof projectId === 'string' && projectId.trim(), 'projectId 必须是非空字符串')
  const record = await readProject(page, projectId)
  assert.ok(record, `项目不存在：${projectId}`)
  assert.equal(record.id, projectId, '项目 ID 不匹配')
  return record
}

function lockExitDraft(anchorIds) {
  return ['林薇在旧书店找到一封信', '林薇走到旧书店窗边', '林薇把信放在旧书店的桌上']
    .map(prompt => ({ title: prompt, prompt, anchorIds }))
}

/** Shared real UI sequence; the supplier alone differs between rehearsal and paid mode. */
export async function generationLockExitJourney(input) {
  const design = await prepareLockExitStoryboard(input)
  let { page } = input
  const { projectId, proxy, locale = 'zh-CN', screenshotDir, restart } = input
  const text = key => uiText(locale, key)
  const report = { locale, journeyConditions: LOCK_EXIT_JOURNEY_CONDITIONS, hostingDisclosure: 0, observations: { batchConfirmations: [], hostingConsents: [], referenceRequests: [] }, stages: [], heartbeat: [], screenshots: [], simulated: ['concurrency refusal', 'discarding an accepted reply'] }
  let pending = false
  const timer = setInterval(async () => {
    if (pending) return
    pending = true
    const began = Date.now()
    try { await page.evaluate(() => document.readyState); report.heartbeat.push(Date.now() - began) }
    catch { /* Restart closes the previous page. */ } finally { pending = false }
  }, 1000)
  const shot = async name => {
    await waitForVisualQuiescence(page)
    fs.mkdirSync(screenshotDir, { recursive: true })
    const file = path.join(screenshotDir, `${locale}-scene-${name}.png`)
    await page.screenshot({ path: file }); report.screenshots.push(file)
  }
  const state = async () => (await readProject(page, projectId)).payload.generationCanvas.nodes
  const confirm = (context = 'generation', until) => confirmLockExitSpend(page, report, { context, until, shot })
  const canvas = async id => {
    await switchWorkspace(page, 'generation'); await switchGenerationView(page, 'canvas'); await collapseAgentPanel(page)
    // Selection is preparation; every spending/recovery action below is a real UI click.
    await page.waitForFunction(() => Boolean(window.__nomiCanvasStore))
    if (id) await page.evaluate(id => window.__nomiCanvasStore.getState().selectNode(id), id)
    await canvasFitView(page)
    if (id) {
      await page.evaluate(id => window.dispatchEvent(new CustomEvent('nomi-focus-generation-node', { detail: { nodeId: id } })), id)
      await expect(page.locator(`[data-node-id="${id}"]`).first()).toBeVisible()
      await waitForCanvasViewportSettled(page, { holdMs: 400 })
    }
  }
  const list = async id => {
    await switchWorkspace(page, 'generation'); await switchGenerationView(page, 'list'); await collapseAgentPanel(page)
    if (await page.locator('[data-list-detail-back]').isVisible()) await page.locator('[data-list-detail-back]').click()
    // 点卡面左上角打开详情，避开失败卡底部居中的「重试」按钮（BulkResultInline 板）
    if (id) await page.locator(`[data-list-card="${id}"] [data-list-open-detail]`).click({ position: { x: 24, y: 24 } })
  }
  const submit = async (expectCard = false) => { await page.locator('[data-composer-host="canvas"] [data-bar-segment="generate"]').first().click(); if (expectCard) await expect(page.locator(dialog)).toBeVisible() }
  const settled = async ids => expect.poll(async () => (await state()).filter(n => ids.includes(n.id) && ['success', 'error', 'recoverable'].includes(n.status)).length, { timeout }).toBe(ids.length)
  const success = async id => confirm('single-recovery', async () => (await state()).find(n => n.id === id)?.status === 'success')
  try {
    await openStoryboardEditor(page, design.id); await collapseAgentPanel(page)
    // 「服务商正忙」会自己排队重发，不算失败；要一次不再重发的拒绝，就给普通 429。
    // 发出顺序是两张资产、再三镜：第一镜收下后丢掉回执，第三镜被拒。
    proxy.setLimit(5); proxy.rateLimitNextImages(1, { after: 4 })
    // Assets are forwarded normally; discard the first shot reply, including in the paid run.
    proxy.dropNextReplyMatching('@image')
    const batchButton = page.locator('[data-storyboard-batch]')
    const batchProof = await proveProbe(batchButton, 'Batch generate button is present before all shots have results')
    await batchButton.click(); await expect(page.locator(dialog)).toBeVisible(); await shot('storyboard-confirm'); await confirm('batch-storyboard')
    let batchNodes
    await expect.poll(async () => {
      batchNodes = (await state()).filter(n => n.meta?.storyboardDesignId === design.id)
      return batchNodes.length > 0 && batchNodes.every(n => n.result || n.status === 'error')
        && (batchNodes.length >= 5 || await page.locator('[data-place-storyboard]').isEnabled())
    }, { timeout }).toBe(true)
    assert.ok(!batchNodes.some(n => /Storyboard target changed|storyboard_content_conflict|generation_input_changed/.test(n.error ?? '')), 'A4: automatic references must not invalidate the admitted storyboard')
    assert.equal(batchNodes.length, 5, 'A4: batch ended before dispatching all three shots')
    const bound = (await state()).filter(n => n.meta?.storyboardDesignId === design.id)
    const shotNodes = bound.filter(n => n.meta?.shotId)
    assert.ok(shotNodes.every(n => /@\[asset:/.test(n.prompt)), 'The editor plan and canvas nodes retain visible asset mentions')
    const row = node => page.locator(`[data-storyboard-row="${design.plan.shots.find(s => s.shotId === node.meta.shotId).index}"]`)
    const quota = bound.find(n => n.status === 'error' && /429|concurrency/.test(n.error ?? ''))
    const unknown = bound.find(n => n.status === 'error' && n.id !== quota?.id)
    assert.ok(quota && unknown, 'First batch must contain both refusal and discarded reply')
    report.firstBatch = structuredClone(proxy.records)
    const sent = proxy.records.filter(r => r.forwarded && r.referenceCount > 0)
    assert.equal(sent.length, 2); assert.ok(sent.every(r => /@image\d/.test(r.prompt) && r.referenceCount > 0), 'A4: @ and generated references reach HTTP')
    await shot('storyboard-errors')
    const firstRetry = proxy.records.length
    await page.locator('[data-storyboard-scroll]').evaluate(element => { element.scrollTop = element.scrollHeight })
    await row(quota).locator('[data-storyboard-retry-state]').first().click()
    await success(quota.id)
    assert.equal(proxy.records.length, firstRetry + 1)
    await page.locator('[data-storyboard-scroll]').evaluate(element => { element.scrollTop = 0 })
    await row(unknown).getByRole('button', { name: text('generationCommon.observability.action.releaseRegenerate.alt'), exact: true }).click()
    await shot('storyboard-release')
    await success(unknown.id)
    assert.equal(proxy.records.length, firstRetry + 2)
    await shot('storyboard-all-results'); report.stages.push('storyboard')
    for (const node of bound) assert.equal((await state()).find(n => n.id === node.id)?.status, 'success')
    await expect(page.locator('[data-place-storyboard]')).toBeEnabled()
    // All shots already have results: the header primary button switches from remaining-only batch to the next step ("Cut into one").
    await expectAbsent(batchButton, { provenBy: batchProof, message: 'All shots already have results: batch button is replaced by next-step cut button' })
    await expect(page.locator('[data-storyboard-next="cut"]')).toBeEnabled()
    await expect(page.locator('[data-storyboard-next="cut"]')).toContainText(text('agentPanelV4.nextCutHeader'))

    await canvas()
    const blank = await findCanvasBlankPoint(page); assert.ok(blank)
    await page.mouse.click(blank.x, blank.y); await page.keyboard.press('Meta+a'); await page.keyboard.press('Meta+g')
    // 编组后框就是选中的，整组生成点组工具条「生成整组」（_groupGenerate.mjs 的主人），和创作者编完组接着点的是同一颗。
    // 不先点空白取消选中再去点框头：12-17 夜跑 Linux 上框没取消掉，贴进框内的组工具条压住框头，点击超时。
    await expect(groupFrameGenerateAll(page.locator(GROUP_FRAME_SELECTOR).first())).toBeVisible()
    const generateGroup = () => clickOrFail(groupGenerateButton(page), '组工具条「生成整组」')
    await generateGroup(); await expect(page.locator(dialog)).toBeVisible()
    const checks = page.locator(`${dialog} [data-v4-block="plan-rows"] input[type="checkbox"]`)
    assert.equal(await checks.count(), 5, 'All five cards from the storyboard appear in the group confirmation')
    assert.deepEqual(shotNodes.slice(0, 2).map(node => node.meta.shotId), design.plan.shots.slice(0, 2).map(shot => shot.shotId))
    const selectTwoShots = async () => {
      await expect(page.locator(dialog)).toBeVisible()
      await expect(checks.first()).toBeVisible()
      const labels = await checks.evaluateAll(inputs => inputs.map(input => input.getAttribute('aria-label')))
      report.batchSelectionLabels = labels
      const firstShot = labels.length - design.plan.shots.length
      assert.ok(firstShot === 0 || firstShot === design.plan.anchors.length)
      assert.deepEqual(labels.slice(0, firstShot), design.plan.anchors.slice(0, firstShot).map(anchor => anchor.name))
      for (let index = 0; index < labels.length; index++) await checks.nth(index).setChecked(index === firstShot || index === firstShot + 1)
      assert.equal(await checks.evaluateAll(inputs => inputs.filter(input => input.checked).length), 2)
    }
    await shot('canvas-cancel-confirm'); const beforeCancel = proxy.records.length
    await page.locator(`${dialog} [data-spend-confirm-action="cancel"]`).click(); assert.equal(proxy.records.length, beforeCancel)
    proxy.rateLimitNextImages(1, { after: 1 }); proxy.dropNextReply()
    await generateGroup()
    await selectTwoShots()
    await confirm('batch-canvas'); await expect.poll(async () => (await state()).filter(n => shotNodes.slice(0, 2).some(s => s.id === n.id) && n.status === 'error').length, { timeout }).toBe(2); await settled(shotNodes.slice(0, 2).map(n => n.id))
    let current = await state()
    const quota2 = shotNodes.find(n => /429|concurrency/.test(current.find(c => c.id === n.id)?.error ?? ''))
    const unknown2 = shotNodes.find(n => n.id !== quota2?.id && current.find(c => c.id === n.id)?.status === 'error')
    assert.ok(quota2 && unknown2)
    const beforeCanvasRetry = proxy.records.length
    await canvas(quota2.id); await shot('canvas-quota')
    await page.getByRole('button', { name: text('generationCommon.observability.action.retry.main'), exact: true }).first().click(); await success(quota2.id); assert.equal(proxy.records.length, beforeCanvasRetry + 1)
    await canvas(unknown2.id); const beforeRefused = proxy.records.length
    const runsBefore = (await state()).find(n => n.id === unknown2.id).runs.length
    await submit(true); await expect(page.locator('[data-spend-confirm-dialog]:visible')).toBeVisible(); assert.equal((await state()).find(n => n.id === unknown2.id).runs.length, runsBefore)
    assert.equal(proxy.records.length, beforeRefused); await shot('canvas-refused')
    const originalId = (await state()).find(n => n.id === unknown2.id).runs[0].id
    await success(unknown2.id)
    assert.equal(proxy.records.length, beforeRefused + 1)
    assert.ok((await state()).find(n => n.id === unknown2.id).runs.some(r => r.id === originalId), 'F12: the original Run history remains; asking permission creates no refused Run')
    await shot('canvas-released'); report.stages.push('canvas')

    await list(); await expect(page.locator('[data-list-card]')).toHaveCount(3)
    proxy.rateLimitNextImages(1, { after: 1 }); proxy.dropNextReply()
    await page.locator('[data-section-generate]').first().click(); await expect(page.locator(dialog)).toBeVisible()
    await selectTwoShots()
    await shot('list-confirm'); await confirm('batch-list'); await expect.poll(async () => (await state()).filter(n => shotNodes.slice(0, 2).some(s => s.id === n.id) && n.status === 'error').length, { timeout }).toBe(2); await settled(shotNodes.slice(0, 2).map(n => n.id))
    current = await state()
    const quota3 = shotNodes.find(n => /429|concurrency/.test(current.find(c => c.id === n.id)?.error ?? ''))
    const unknown3 = shotNodes.find(n => n.id !== quota3?.id && current.find(c => c.id === n.id)?.status === 'error')
    assert.ok(quota3 && unknown3)
    const beforeListRetry = proxy.records.length
    const detail = node => page.locator(`[data-list-detail][data-node-id="${node.id}"]`)
    await list(quota3.id)
    await expect(detail(quota3)).toBeVisible()
    await shot('list-quota')
    assert.ok(!(await detail(quota3).innerText()).includes('Error invoking remote method'))
    // 这镜有旧图，失败提示和重试在预览下方。只点同镜头的重试。
    const failed = '[data-node-below-failure-strip="true"]'
    await detail(quota3).locator(failed).getByRole('button', { name: text('generationCommon.observability.action.retry.main'), exact: true }).click()
    await success(quota3.id)
    assert.equal(proxy.records.length, beforeListRetry + 1)
    await list(unknown3.id)
    await expect(detail(unknown3)).toBeVisible()
    await shot('list-unknown'); report.stages.push('list')
    const pending = async () => {
      const node = (await state()).find(n => n.id === unknown3.id)
      assert.equal(node?.meta?.shotId, unknown3.meta.shotId)
      assert.equal(node.status, 'error')
      return node
    }
    const previous = (await pending()).runs[0].id
    assert.ok(previous)

    page = await restart()
    const releaseLabel = text('generationCommon.observability.action.releaseRegenerate.alt')
    const resendEntry = async surface => {
      const node = await pending()
      assert.equal(node.runs[0].id, previous)
      const host = surface === 'storyboard' ? row(node)
        : surface === 'list' ? detail(node) : page.locator(`[data-node-id="${node.id}"][data-selected="true"]`)
      if (surface !== 'storyboard') await expect(host).toHaveAttribute('data-node-id', node.id)
      if (surface === 'storyboard' || !node.result?.url) {
        return host.getByRole('button', { name: releaseLabel, exact: true })
      }
      // 旧图留在预览时，从同镜头的生成框进重发确认。
      await expect(host.locator(failed)).toBeVisible()
      const composer = host.locator(`[data-composer-host="${surface === 'list' ? 'inline' : 'canvas'}"]`)
      return composer.getByRole('button', { name: text('generationCommon.composer.regenerate'), exact: true })
    }
    for (const surface of ['canvas', 'list', 'storyboard']) {
      if (surface === 'canvas') await canvas(unknown3.id)
      else if (surface === 'list') await list(unknown3.id)
      else await openStoryboardEditor(page, design.id)
      await expect(await resendEntry(surface)).toBeVisible()
      await shot(`restart-${surface}`)
    }
    await list(unknown3.id)
    const beforeRelease = proxy.records.length
    await (await resendEntry('list')).click()
    await expect(page.locator(dialog)).toContainText(text('generationCommon.spend.resend.unknown'))
    await expect(page.locator(dialog).getByRole('button', { name: releaseLabel, exact: true })).toBeVisible()
    await shot(`release-${report.stages.length}`)
    assert.equal(proxy.records.length, beforeRelease)
    assert.equal((await pending()).runs[0].id, previous)
    await confirm('restart-release')
    await success(unknown3.id)
    assert.equal(proxy.records.length, beforeRelease + 1)
    assert.ok((await state()).find(n => n.id === unknown3.id).runs.some(run => run.id === previous))
    await shot('restart-released'); report.stages.push('restart')
    report.observations.referenceRequests = proxy.records.filter(record => record.referenceCount > 0).map(record => ({ sequence: record.sequence, at: record.at, hostingConsentBeforeRequest: report.observations.hostingConsents.some(consent => consent.at <= record.at) }))
    report.imagesForwarded = proxy.records.filter(r => r.forwarded).length
    assert.ok(report.imagesForwarded <= 14)
    report.maxUnresponsiveMs = Math.max(0, ...report.heartbeat)
    report.overTwoSeconds = report.heartbeat.filter(ms => ms > 2000)
    return report
  } catch (error) {
    console.error('LOCK_EXIT_STAGE_FAILURE', error.message)
    error.report = report; throw error
  } finally { clearInterval(timer); console.log('LOCK_EXIT_HEARTBEAT', JSON.stringify({ maxMs: Math.max(0, ...report.heartbeat), samples: report.heartbeat.length })) }
}

/** Mounted-editor A4 slice: serial assets expose whole-plan comparison regressions. */
export async function a4LockExitJourney(input) {
  const { page, projectId, proxy, locale, screenshotDir } = input
  const screenshots = []
  const shot = async name => { await waitForVisualQuiescence(page); fs.mkdirSync(screenshotDir, { recursive: true }); const file = path.join(screenshotDir, `${locale}-a4-${name}.png`); await page.screenshot({ path: file }); screenshots.push(file) }
  const design = await prepareLockExitStoryboard(input)
  await openCanvas(page)
  await page.waitForFunction(() => typeof window.__nomiSetBatchConcurrency === 'function')
  await openStoryboardEditor(page, design.id); await collapseAgentPanel(page)
  await page.evaluate(() => window.__nomiSetBatchConcurrency(1))
  proxy.setLimit(5)
  await page.locator('[data-storyboard-batch]').click(); await expect(page.locator(dialog)).toBeVisible()
  await expect(page.locator(dialog)).toHaveCount(1)
  await shot('confirm')
  await confirmLockExitSpend(page, {}, { context: 'batch-a4', shot })
  let batchNodes, assetsSeen = false
  await expect.poll(async () => {
    batchNodes = (await readProject(page, projectId)).payload.generationCanvas.nodes
    if (!assetsSeen && batchNodes.filter(n => n.meta?.anchorId && n.result).length === 2) { assetsSeen = true; await shot('assets'); await page.locator('[data-storyboard-scroll]').evaluate(e => { e.scrollTop = e.scrollHeight }); await shot('shot-references') }
    return batchNodes.length > 0 && batchNodes.every(n => n.result || n.status === 'error')
      && (batchNodes.length >= 5 || await page.locator('[data-place-storyboard]').isEnabled())
  }, { timeout }).toBe(true)
  assert.equal(batchNodes.filter(n => n.result).length, 5, 'A4: mounted-editor batch ended before five images')
  assert.equal(proxy.records.length, 5)
  assert.ok(proxy.records.slice(2).every(r => /@image\d/.test(r.prompt) && r.referenceCount > 0), 'A4: shot HTTP requests contain mentions and generated references')
  await shot('all-results')
  return { checks: { mountedEditor: true, assetsBeforeShots: true, allFiveHttp: true }, screenshots, requests: structuredClone(proxy.records) }
}

export async function prepareLockExitStoryboard({ page, projectId, model, textLabel, fixture }) {
  await readLockExitProject(page, projectId)
  await chooseAssistantModel(page, textLabel, CREATION_PANEL)
  const chosen = `${model.modelKey}@${model.vendorKey}`
  const turn = fixture && scriptTurn(fixture, { label: 'lock-exit-draft', marker: '旧书店', steps: [
    { name: 'add_anchors', args: { model: chosen, anchors: [
      { title: '林薇', kind: 'character', prompt: '林薇，短发，灰色外套' },
      { title: '旧书店', kind: 'scene', prompt: '旧书店，木桌和窗户' },
    ] } },
    { name: 'add_shots', args: ({ previous }) => {
      const anchorIds = draftShotIdsOf(previous)
      const operationId = operationIdOf(previous)
      assert.ok(operationId)
      assert.equal(anchorIds.length, 2)
      return { operationId, media: 'image', model: chosen, shots: lockExitDraft(anchorIds) }
    } },
    { text: '分镜方案已起草，请打开分镜表确认后生成。' },
  ] })
  await sendCreation(page, `${LOCK_EXIT_SCRIPT} 请只起草分镜方案，不要生成。需要林薇和旧书店两张视觉资产卡，三个镜头都用图片模型 ${model.modelKey}，提示词明确写出资产名，每镜 anchorIds 复用这两张参考卡的 id。`)
  if (turn) await turn.done
  let design
  await expect.poll(async () => {
    const record = await readLockExitProject(page, projectId)
    design = Object.values(record.payload?.storyboardDesignsByDocumentId ?? {}).flat().at(-1)
    return design?.plan?.shots?.length
  }, { timeout }).toBe(3)
  assert.equal(design.plan.anchors.length, 2)
  return design
}
