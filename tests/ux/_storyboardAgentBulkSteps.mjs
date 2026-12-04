import { uiText } from './full-walk/invariants.mjs'
import { expect } from './_assert.mjs'
import { stationTimeout } from './_station-budget.mjs'
import { require as tsxRequire } from 'tsx/cjs/api'
import { collapseAgentPanel, ensureAgentPanelOpen } from './_shell.mjs'
import { chooseAssistantModel, COMPOSER_INPUT, COMPOSER_PERMISSION, escapeForRegExp, permissionTier, readProject, STORYBOARD_PANEL, waitForV4TurnIdle } from './agent-runtime-walk-support.mjs'

const { stableShotId } = tsxRequire('../../electron/shared/storyboard/storyboardSubjectIdentity.ts', import.meta.url)

// One journey for the real brain and its local rehearsal; neither path authorizes generation.
export async function runStoryboardAgentBulk({ walk, modelLabels, beforeSend }) {
  const running = await walk.start({ first: true })
  const { win } = running
  const rendererErrors = []
  win.on('console', message => { if (message.type() === 'error') rendererErrors.push(message.text()) })
  await running.app.evaluate(({ ipcMain }) => {
    const channel = 'nomi:agent-lane:command'
    const original = ipcMain._invokeHandlers.get(channel)
    globalThis.__storyboardAdmissionDiagnostics = []
    ipcMain.removeHandler(channel)
    ipcMain.handle(channel, async (event, command) => {
      const result = await original(event, command)
      if (!result.ok) {
        const diagnostic = { kind: command.kind, code: result.code, diagnostic: result.diagnostic,
          documentId: command.context?.documentId, target: command.context?.target,
          preconditions: command.context?.preconditions, storyboardTarget: command.context?.storyboardTarget }
        globalThis.__storyboardAdmissionDiagnostics.push(diagnostic)
        console.error('storyboard admission rejected', JSON.stringify(diagnostic))
      }
      return result
    })
  })
  const { projectId } = await walk.newProject()
  // Paid walks populate the authorized catalog labels during newProject.
  const { brainLabel, imageLabel } = modelLabels()
  expect(brainLabel, 'The storyboard brain must have a display label').toBeTruthy()
  expect(imageLabel, 'The storyboard image model must have a display label').toBeTruthy()
  const rail = win.locator('[data-shell-rail-item="docs"][aria-pressed="false"]')
  if (await rail.isVisible()) await rail.click()
  await win.locator('[data-add-storyboard]').first().click()
  const editor = win.locator('[data-storyboard-editor]:visible')
  await expect(editor).toBeVisible()
  const planTitle = 'Selected storyboard edit rehearsal'
  await editor.getByRole('textbox', { name: uiText('zh-CN', 'storyboardEditor.titleAria'), exact: true }).fill(planTitle)
  await editor.getByRole('button', { name: uiText('zh-CN', 'storyboardEditor.addShot'), exact: true }).click()
  // 选模型按**整名**认：以前用 /GPT Image 2/ 前缀匹配 + .first()，目录里同名前缀的「GPT Image 2.6 Flare」排在前面就点成了它，
  // 后两行点到的又是别的东西，落盘成 [image, image, video]（2026-12-05 免费演练）。整名只在菜单的名字那一格上比，
  // 不在折叠区就先点「更多」展开；点完核对芯片上显示的就是这个名字（前面可以有一个单字符的供应商头像，后面跟「 · 」的参数段，或者到头）。
  const exactImageLabel = new RegExp(`^${escapeForRegExp(imageLabel)}$`)
  const chipShowsImage = new RegExp(`^(?:\\S )?${escapeForRegExp(imageLabel)}( ·|$)`)
  for (const index of [1, 2, 3]) {
    const row = editor.locator(`[data-storyboard-row="${index}"]`)
    await row.locator('[data-prompt-box] [contenteditable="true"]').fill(`Bulk edit shot ${index}`)
    const chip = row.getByRole('button', { name: uiText('zh-CN', 'generationCommon.parameters.model'), exact: true })
    await chip.click()
    const menu = win.locator('[data-nomi-select-dropdown]:visible').first()
    await expect(menu).toBeVisible()
    const option = menu.getByRole('option').filter({ has: win.locator('[data-nomi-select-option-label]', { hasText: exactImageLabel }) }).first()
    const more = menu.getByRole('button', { name: uiText('zh-CN', 'onboardingProviders.modelControls.more'), exact: true })
    if (!(await option.isVisible().catch(() => false)) && await more.isVisible().catch(() => false)) await more.click()
    await option.click()
    await expect.poll(async () => (await chip.innerText()).replace(/\s+/g, ' ').trim(), { message: `Row ${index} must show the authorized image model "${imageLabel}" after picking it` }).toMatch(chipShowsImage)
    // 上一行的菜单收干净了再开下一行的：收起动画里它还盖在新菜单上，点选项会被它的选项拦住（2026-12-05 免费走查）。
    await menu.waitFor({ state: 'hidden', timeout: stationTimeout({ operations: 1 }) })
  }
  for (const index of [1, 2, 3]) await editor.locator(`input[data-storyboard-select="${index}"]`).check()
  const readPlan = async () => {
    const record = await readProject(win, projectId)
    return Object.values(record.payload.storyboardDesignsByDocumentId).flat().find(design => design.plan.title === planTitle)
  }
  await expect.poll(async () => (await readPlan())?.plan.shots.map(shot => shot.shotKind), { message: 'All three image choices must reach the persisted plan before handoff' }).toEqual(['image', 'image', 'image'])
  const before = await readPlan()
  const shotIds = before.plan.shots.map(stableShotId)
  await collapseAgentPanel(win, 'Before selected storyboard handoff')
  await editor.locator('[data-storyboard-agent-handoff="selection"]').click()
  await ensureAgentPanelOpen(win, '分镜交接面板')
  const panel = win.locator(STORYBOARD_PANEL)
  await expect(panel.locator(COMPOSER_INPUT)).toBeFocused()
  const panelBefore = await panel.boundingBox()
  await editor.locator('[data-storyboard-agent-handoff="selection"]').click()
  expect(await panel.boundingBox(), 'An already open Agent panel must keep its position and size').toEqual(panelBefore)
  await expect(panel.locator(COMPOSER_INPUT)).toBeFocused()
  await chooseAssistantModel(win, brainLabel, STORYBOARD_PANEL)
  await panel.locator(COMPOSER_PERMISSION).click()
  await panel.locator(permissionTier('request')).click()
  await beforeSend?.({ design: before, shotIds, win })
  const input = panel.locator(COMPOSER_INPUT)
  await input.fill('把选中的这三镜全部换成视频，全部改成竖屏 9:16。只改当前这份分镜方案，不生成，不新建方案。')
  await win.evaluate(() => {
    window.__storyboardInputProbe = { users: [] }
    window.__storyboardInputProbe.dispose = window.nomiDesktop.agentLane.onProjection(projection => {
      window.__storyboardInputProbe.users = (projection.active?.parts ?? [])
        .filter(part => part.kind === 'user')
        .map(part => ({ storyboardTarget: part.storyboardTarget }))
    })
  })
  await input.press('Enter')
  try {
    await expect.poll(() => win.evaluate(() => window.__storyboardInputProbe.users.length),
      { message: 'The main-process lane must receive the selected-shot input' }).toBeGreaterThan(0)
  } finally {
    walk.report.admissionDiagnostics = { rendererErrors, mainLog: running.mainLogTail(),
      rejected: await running.app.evaluate(() => globalThis.__storyboardAdmissionDiagnostics) }
  }
  const received = await win.evaluate(() => {
    window.__storyboardInputProbe.dispose()
    return window.__storyboardInputProbe.users.at(-1)
  })
  walk.report.storyboardInput = received
  expect(received.storyboardTarget, 'The lane must receive the current design and exactly the selected shots')
    .toMatchObject({ designId: before.id, shotIds })
  await waitForV4TurnIdle(win, { panel: STORYBOARD_PANEL })
  await expect.poll(async () => {
    const current = await readPlan()
    return current.id === before.id && current.plan.shots.every(shot => shot.shotKind === 'video' && (shot.params?.aspect_ratio ?? current.plan.aspectRatio) === '9:16')
  }, { message: 'The selected original storyboard must actually change to video and portrait' }).toBe(true)
  const after = await readPlan()
  expect(after.plan.shots.map(stableShotId)).toEqual(shotIds)
  expect(walk.fixture.images).toHaveLength(0)
  expect(walk.fixture.videos).toHaveLength(0)
  await walk.snap('storyboard-agent-bulk-edited-without-generation')
  walk.report.storyboardBulk = { selected: 3, originalPlanChanged: true, mediaPosts: 0 }
}
