// 从贴剧本到导出 MP4 付费走查：创作页核对助手、贴剧本拆镜与分镜表模型/首帧配置。
import fs from 'node:fs'
import path from 'node:path'

import { clickOrFail, expect, expectVisible } from './_assert.mjs'
import { IMAGE_MODEL, UMBRELLA_SCRIPT, VIDEO_MODEL } from './_scriptToFilmPricing.mjs'
import { collapseAgentPanel, expandModelMenuMore } from './_shell.mjs'
import { stationTimeout } from './_station-budget.mjs'
import {
  APPROVAL_CARD, COMPOSER, COMPOSER_INPUT, COMPOSER_MODEL, COMPOSER_SEND, CREATION_PANEL,
  DOCUMENT, INTERVENTION_CONFIRM, STORYBOARD_PANEL, chooseAssistantModel, closeSpendCard,
} from './agent-runtime-walk-support.mjs'
import { refuseCommandCard } from './_commandCard.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** 确认创作页右侧助手模型是 DeepSeek V4 Pro；如果真实资料里先前选过别的，经界面切回它并如实记录。 */
export async function ensureDeepSeekAssistant(win, expectedLabel) {
  const trigger = win.locator(`${CREATION_PANEL} ${COMPOSER_MODEL}`).first()
  await expectVisible(trigger, '创作页助手模型选择器')
  const shown = (await trigger.innerText()).replace(/\s+/g, ' ').trim()
  if (shown.includes(expectedLabel)) {
    return { how: '默认就是', label: shown }
  }
  await chooseAssistantModel(win, expectedLabel, CREATION_PANEL)
  const after = (await trigger.innerText()).replace(/\s+/g, ' ').trim()
  expect(after, `已切到 ${expectedLabel}`).toContain(expectedLabel)
  return { how: '界面点选', before: shown, label: after }
}

/** 步骤 1-2：贴三镜雨伞店剧本，点右上「拆成镜头」，等助手拆完并打开分镜表。 */
export async function pasteScriptAndSplit({ win, projectRoot, recordStep, snap }) {
  const editor = win.locator(DOCUMENT).first()
  await expectVisible(editor, '创作页正文编辑区')
  // 空稿正中摆着引导视频卡，照 _creationAiRewriteSteps.mjs 点首行 <p> 聚焦再贴入。
  await clickOrFail(editor.locator('p').first(), '创作页正文首行')
  await expect(editor, '创作页正文编辑区已聚焦').toBeFocused()
  const lines = UMBRELLA_SCRIPT.split('\n')
  for (const [index, line] of lines.entries()) {
    if (index > 0) await win.keyboard.press('Enter')
    await win.keyboard.insertText(line)
  }
  const splitBtn = win.locator('button[data-document-storyboard]').first()
  await expect(splitBtn, '贴完剧本后「拆整篇」按钮可点').toBeEnabled()
  const splitLabel = (await splitBtn.innerText()).replace(/\s+/g, ' ').trim() || '拆整篇'
  const shot1 = await snap('01-creation-script')
  recordStep('1. 创作页贴三镜雨伞店剧本', '新建项目 / 正文输入', shot1, { scriptChars: UMBRELLA_SCRIPT.length })

  await clickOrFail(splitBtn, `点击「${splitLabel}」`)

  const storyboard = win.locator('[data-storyboard-editor="true"]').first()
  const running = win.locator(`${CREATION_PANEL} ${COMPOSER}[data-mode="running"], ${STORYBOARD_PANEL} ${COMPOSER}[data-mode="running"]`).first()
  const intervention = win.locator(`${CREATION_PANEL} ${APPROVAL_CARD}, ${STORYBOARD_PANEL} ${APPROVAL_CARD}`).first()
  let answeredQuestion = false
  const deadline = Date.now() + stationTimeout({ turns: 4 })
  let sawRunningOrBoard = false
  while (Date.now() < deadline) {
    if (win.isClosed()) throw new Error('拆镜头等待期间窗口已关闭')
    if (await intervention.isVisible().catch(() => false)) {
      const kind = await intervention.getAttribute('data-kind').catch(() => null)
      if (kind === 'question' && !answeredQuestion) {
        answeredQuestion = true
        const input = win.locator(`${CREATION_PANEL} ${COMPOSER_INPUT}, ${STORYBOARD_PANEL} ${COMPOSER_INPUT}`).first()
        await input.fill('就按剧本里的三个镜头拆成视频分镜，先只起草，别生成。')
        await clickOrFail(win.locator(`${CREATION_PANEL} ${COMPOSER_SEND}, ${STORYBOARD_PANEL} ${COMPOSER_SEND}`).first(), '回复助手反问')
      } else if (kind === 'spend') {
        await closeSpendCard(intervention, '拆镜阶段绝不点助手报价卡')
      } else if (kind && !await refuseCommandCard(intervention)) {
        await clickOrFail(intervention.locator(INTERVENTION_CONFIRM), `确认助手 ${kind}`)
      }
    }
    const isRunning = await running.isVisible().catch(() => false)
    const hasBoard = await storyboard.isVisible().catch(() => false)
    if (isRunning || hasBoard) sawRunningOrBoard = true
    if (sawRunningOrBoard && hasBoard && !isRunning) {
      const rowCount = Number(await win.locator('[data-storyboard-rows="true"]').first().getAttribute('data-storyboard-row-count').catch(() => '0'))
      if (rowCount > 0) break
    }
    await sleep(500)
  }

  await expectVisible(storyboard, '拆镜头后分镜编辑器打开')
  await collapseAgentPanel(win, '收起右侧助手面板，露出完整分镜表')
  const rowCountAttr = await win.locator('[data-storyboard-rows="true"]').first().getAttribute('data-storyboard-row-count')
  const splitShotCount = Number(rowCountAttr)
  if (!Number.isFinite(splitShotCount) || splitShotCount < 1) {
    throw new Error(`拆镜头后分镜表里没有镜头（rowCount=${rowCountAttr}）`)
  }
  const readNonEmptyPrompts = () => {
    try {
      const persisted = JSON.parse(fs.readFileSync(path.join(projectRoot, '.nomi', 'project.json'), 'utf8'))
      const designs = Object.values(persisted?.payload?.storyboardDesignsByDocumentId ?? {}).flat()
      const activeDesign = designs.at(-1)
      return (activeDesign?.plan?.shots ?? []).filter((shot) => String(shot?.prompt ?? '').trim().length > 0).length
    } catch {
      return 0
    }
  }
  await expect.poll(readNonEmptyPrompts, {
    timeout: stationTimeout({ operations: 2 }),
    message: `拆镜头结束后分镜表里仍是空白起手式（共 ${splitShotCount} 行，0 行有提示词）`,
  }).toBeGreaterThan(0)
  const nonEmptyPrompts = readNonEmptyPrompts()
  const shot2 = await snap('02-storyboard-split')
  recordStep('2. 点「拆整篇」拆出分镜', splitLabel, shot2, {
    splitShotCount,
    nonEmptyPrompts,
    matchedExpectedThree: splitShotCount === 3,
    answeredQuestion,
  })
  return { splitShotCount, splitLabel }
}

/** 滚动分镜表让第 n 镜行可见。 */
export async function scrollStoryboardToRow(win, index) {
  const target = win.locator(`[data-storyboard-editor="true"] [data-storyboard-row="${index}"]`).first()
  if (await target.isVisible().catch(() => false)) {
    await target.scrollIntoViewIfNeeded()
    return target
  }
  const scroller = win.locator('[data-storyboard-scroll="true"]').first()
  const maxScroll = await scroller.evaluate((el) => el.scrollHeight)
  for (let top = 0; top <= maxScroll; top += 280) {
    await scroller.evaluate((el, y) => { el.scrollTop = y }, top)
    await sleep(80)
    if (await target.isVisible().catch(() => false)) break
  }
  await expectVisible(target, `滚入分镜第 ${index} 镜`)
  await target.scrollIntoViewIfNeeded()
  return target
}

/** 在指定镜行的底栏模型下拉里选定目标模型（如 Seedance 2.0 Mini）。 */
async function pickRowModel(win, row, labelText) {
  const bar = row.locator('[data-storyboard-composer-bar="true"]').first()
  const trigger = bar.getByRole('button', { name: /^(模型|Model)/ }).first()
  await expectVisible(trigger, '镜行模型按钮')
  const current = (await trigger.innerText()).replace(/\s+/g, ' ').trim()
  if (current.includes(labelText)) return current
  await clickOrFail(trigger, `打开镜行模型菜单（选 ${labelText}）`)
  const menu = win.locator('[data-nomi-select-dropdown]:visible').first()
  await expectVisible(menu, '镜行模型下拉菜单')
  const exactPattern = new RegExp(`^${labelText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)
  const option = menu.getByRole('option').filter({
    has: win.locator('[data-nomi-select-option-label]', { hasText: exactPattern }),
  }).first()
  if (!(await option.isVisible().catch(() => false))) {
    await expandModelMenuMore(win, '展开更多模型')
  }
  await clickOrFail(option, `模型菜单「${labelText}」`)
  await expect(menu, '选完模型后菜单收起').toBeHidden()
  await expect(trigger, `镜行模型已切到「${labelText}」`).toContainText(labelText)
  return (await trigger.innerText()).replace(/\s+/g, ' ').trim()
}

/** 在指定镜行的参数面板里把清晰度调到 480p、时长调到最短档（按 Home）。 */
async function configureRowVideoParams(win, row, shotIndex) {
  const bar = row.locator('[data-storyboard-composer-bar="true"]').first()
  const summary = bar.locator('[data-parameter-summary]').first()
  await expectVisible(summary, `镜 ${shotIndex} 参数汇总按钮`)
  await clickOrFail(summary, `打开镜 ${shotIndex} 参数面板`)
  const panel = win.locator('[data-agent-parameter-panel]:visible').first()
  await expectVisible(panel, `镜 ${shotIndex} 参数面板`)

  const resControl = panel.locator('[data-agent-parameter-control="resolution"]').first()
  await expectVisible(resControl, `镜 ${shotIndex} 清晰度控件`)
  const res480 = resControl.getByRole('radio', { name: /^480p$/i }).or(resControl.getByRole('button', { name: /^480p$/i })).first()
  await clickOrFail(res480, `镜 ${shotIndex} 清晰度 480p`)

  const durControl = panel.locator('[data-agent-parameter-control="duration"]').first()
  await expectVisible(durControl, `镜 ${shotIndex} 时长控件`)
  let minSeconds
  const slider = durControl.locator('[role="slider"]').first()
  if (await slider.count()) {
    minSeconds = Number(await slider.getAttribute('aria-valuemin'))
    await slider.focus()
    await win.keyboard.press('Home')
    await expect(slider, `镜 ${shotIndex} 时长到最短档 ${minSeconds}s`).toHaveAttribute('aria-valuenow', String(minSeconds))
  } else {
    const firstChoice = durControl.locator('[role="radio"], button').first()
    await clickOrFail(firstChoice, `镜 ${shotIndex} 时长最短档`)
    minSeconds = Number.parseFloat((await firstChoice.innerText()).trim())
  }

  await win.keyboard.press('Escape')
  await expect(panel, `关镜 ${shotIndex} 参数面板`).toBeHidden()
  const summaryAfter = (await summary.innerText()).replace(/\s+/g, ' ').trim()
  return { minSeconds, summaryAfter }
}

/** 步骤 3a：给前 N 镜（最多 3 镜）配置 Seedance 2.0 Mini · 480p · 最短时长，并开启「先出首帧」确认首帧图片模型。 */
export async function configureStoryboardShots({ win, targetCount, recordStep, snap }) {
  const shotConfigs = []
  for (let i = 1; i <= targetCount; i += 1) {
    const row = await scrollStoryboardToRow(win, i)
    const modelText = await pickRowModel(win, row, VIDEO_MODEL.labelZh)
    const params = await configureRowVideoParams(win, row, i)
    shotConfigs.push({ shotIndex: i, modelText, ...params })
  }

  await win.locator('[data-storyboard-scroll="true"]').first().evaluate((el) => { el.scrollTop = 0 })
  const firstFrameWrap = win.locator('[data-storyboard-film-first-frame="true"]').first()
  await expectVisible(firstFrameWrap, '分镜表头「先出首帧」开关')
  const toggleInput = firstFrameWrap.locator('input[type="checkbox"]').first()
  let toggledFirstFrame = false
  if (!(await toggleInput.isChecked())) {
    await clickOrFail(firstFrameWrap, '打开「先出首帧」开关')
    await expect(toggleInput, '「先出首帧」开关已开启').toBeChecked()
    toggledFirstFrame = true
  }

  const frameModels = []
  for (let i = 1; i <= targetCount; i += 1) {
    const row = await scrollStoryboardToRow(win, i)
    const firstTile = row.locator('[data-shot-frame-position="1"]').first()
    await expectVisible(firstTile, `镜 ${i} 首帧画面格`)
    await clickOrFail(firstTile, `选中镜 ${i} 首帧`)
    const frameBar = row.locator('[data-shot-frame-composer-bar="true"]').first()
    await expectVisible(frameBar, `镜 ${i} 首帧编辑底栏`)
    const modelTrigger = frameBar.locator('[data-shot-frame-model-slot="true"] button').first()
    let shownImageModel = (await modelTrigger.innerText()).replace(/\s+/g, ' ').trim()
    if (!shownImageModel.includes(IMAGE_MODEL.labelZh)) {
      await clickOrFail(modelTrigger, `打开镜 ${i} 首帧图片模型菜单`)
      const menu = win.locator('[data-nomi-select-dropdown]:visible').first()
      await expectVisible(menu, '首帧图片模型菜单')
      const opt = menu.getByRole('option').filter({ hasText: IMAGE_MODEL.labelZh }).first()
      if (!(await opt.isVisible().catch(() => false))) {
        await expandModelMenuMore(win, '展开更多图片模型')
      }
      await clickOrFail(opt, `选择首帧图片模型「${IMAGE_MODEL.labelZh}」`)
      shownImageModel = (await modelTrigger.innerText()).replace(/\s+/g, ' ').trim()
    }
    frameModels.push({ shotIndex: i, imageModel: shownImageModel })
    await clickOrFail(row.locator('[data-shot-frame-video="true"]').first(), `镜 ${i} 切回「视频」`)
  }

  await win.locator('[data-storyboard-scroll="true"]').first().evaluate((el) => { el.scrollTop = 0 })
  const shot3 = await snap('03-configured-shots')
  recordStep('3a. 配置首帧开关与视频模型参数（Seedance 2.0 Mini · 480p · 最短时长）', '模型下拉 / 参数汇总 / 先出首帧', shot3, {
    toggledFirstFrame, shotConfigs, frameModels,
  })
  return { shotConfigs, frameModels }
}
