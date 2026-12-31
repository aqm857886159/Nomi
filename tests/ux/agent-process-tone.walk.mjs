// C66–C68: isolated real Electron, prompt-driven tools, computed hierarchy and focus.
import fs from 'node:fs/promises'
import path from 'node:path'
import { expect, applyColorSchemeForShot, screenshotSettled, waitForVisualQuiescence } from './_assert.mjs'
import { measureDisclosureHierarchy } from './_feel.mjs'
import { uiText } from './full-walk/invariants.mjs'
import { FIXTURE_TEXT_MODEL_LABEL, flattenRequestText } from './agent-runtime-fixture.mjs'
import { laneMessages, readLaneTranscripts } from './agent-lane-observer.mjs'
import { createRuntimeWalk, chooseAssistantModel, sendCreation, recorded, hasToolResult, waitForV4TurnIdle, CREATION_PANEL, DOCUMENT, PROCESS, TOOL_GROUP, FAILED_TOOL, TOOL_ERROR, TOOL_RECEIPT, openProcess } from './agent-runtime-walk-support.mjs'

const walk = await createRuntimeWalk('agent-process-tone')
// 截图和走查报告同一个证据目录（walkEvidenceDir 给的；要点名就设 NOMI_WALK_OUT，这个启动器不收 --out）。
const out = walk.outputDir
let failure
try {
  const { win } = await walk.start({ first: true })
  const { projectRoot } = await walk.newProject()
  await win.locator(DOCUMENT).fill('清晨，女孩推开窗户，看见远处的山。')
  await chooseAssistantModel(win, FIXTURE_TEXT_MODEL_LABEL)
  await win.keyboard.press('Escape')
  await win.locator(DOCUMENT).click()
  // 末次失败直接写原因。前一次被拒且后来重试过的写入仍保留可展开的字段明细。
  const missingText = { name: 'write_script', args: { where: 'end' } }
  const wrongPosition = { name: 'write_script', args: { where: 'replace', content: 'y' } }
  const read = { name: 'read_script', args: { scope: 'full' } }
  const calls = []
  const panel = win.locator(CREATION_PANEL)
  async function checkTurn(ask, answer, steps) {
    const ids = steps.map((_, index) => `tone-${calls.length + index}`)
    steps.forEach((step, index) => {
      const id = ids[index]
      calls.push({ toolCallId: id, toolName: step.name, isError: step !== read })
      walk.fixture.expectText({
        label: id,
        match: body => (index ? hasToolResult(body, ids[index - 1]) : flattenRequestText(body).includes(ask)) && !hasToolResult(body, id),
        reply: { type: 'tool', id, ...step },
      })
    })
    const done = walk.fixture.expectText({ label: answer, match: body => hasToolResult(body, ids.at(-1)), reply: { type: 'text', text: answer } })
    await sendCreation(win, ask)
    await recorded(done.received, answer)
    await waitForV4TurnIdle(win, { panel: CREATION_PANEL, settledBy: panel.getByText(answer, { exact: true }) })
    const messages = readLaneTranscripts(projectRoot).flatMap(laneMessages)
    const results = messages.filter(message => message.role === 'toolResult' && message.toolCallId.startsWith('tone-'))
    expect(results).toMatchObject(calls)
  }
  const earlierWrite = row => row.locator(`details${TOOL_RECEIPT}[data-status="output-error"]`)
  // 行内失败的唯一动作单验。原因、字段明细和 Markdown 正文仍按 C66 比颜色和字重。
  const retryButton = `${FAILED_TOOL} > button`
  async function measureProcess(row) {
    const retry = row.locator(retryButton)
    await expect(retry).toHaveCount(1)
    await expect(retry).toHaveRole('button')
    await expect(retry).toHaveAccessibleName(uiText('zh-CN', 'agentPanelV4.retry'))
    await expect(retry).toBeVisible()
    await expect(retry).toBeEnabled()
    const hierarchy = await measureDisclosureHierarchy(row, {
      exclude: `svg, .text-nomi-success, .text-nomi-danger, .text-nomi-accent, [data-process-elapsed], [data-v4-block="errorbar"], ${retryButton}`,
    })
    const reason = await row.locator(FAILED_TOOL).locator(TOOL_ERROR).textContent()
    expect(hierarchy.rows.map(item => item.text), '失败原因须参与 C66 层级检查').toContain(reason.trim().slice(0, 80))
    return hierarchy
  }
  async function checkFailures(row) {
    await expect(earlierWrite(row)).toHaveCount(1)
    const reason = row.locator(FAILED_TOOL).locator(TOOL_ERROR)
    await expect(reason).toBeVisible()
    await expect(reason).toHaveText(/\S/)
  }
  await checkTurn('请读取两次文稿并核对', '已核对，两次读取的文稿一致。', [missingText, read, read, wrongPosition])
  const processRow = panel.locator(PROCESS)
  await expect(processRow).toHaveCount(1)
  const summary = processRow.locator(':scope > summary')
  const evidence = {}
  for (const scheme of ['light', 'dark']) {
    await applyColorSchemeForShot(win, scheme)
    if (await processRow.evaluate(el => el.open)) await summary.click()
    await screenshotSettled(win, { path: path.join(out, `${scheme}-collapsed.png`) })
    await summary.click()
    const groupRow = processRow.locator(TOOL_GROUP)
    await expect(groupRow).toHaveAttribute('data-count', '2')
    await expect(groupRow).toHaveAttribute('data-status', 'output-available')
    if (!await groupRow.evaluate(el => el.open)) await groupRow.locator(':scope > summary').click()
    await checkFailures(processRow)
    const receipt = earlierWrite(processRow).locator(':scope > summary')
    if (await receipt.evaluate(el => el.parentElement.open)) await receipt.click()
    // 展开会把摘要从 ink-40 过渡到 ink-60。等点击引起的过渡结束，再比较同一帧的文字层级。
    await waitForVisualQuiescence(win)
    const hierarchy = await measureProcess(processRow)
    console.log(scheme, 'hierarchy', JSON.stringify(hierarchy))
    expect(hierarchy.violations, 'C66: children must not be darker or bolder than summary').toEqual([])
    if (!await receipt.evaluate(el => el.parentElement.open)) await receipt.click()
    await screenshotSettled(win, { path: path.join(out, `${scheme}-expanded.png`) })
    expect(await summary.innerText()).not.toContain('0 次重试')
    const focuses = []
    for (const target of [summary, groupRow.locator(':scope > summary'), receipt]) {
      await target.click()
      const mouse = await target.evaluate(el => ({ visible: el.matches(':focus-visible'), color: getComputedStyle(el).outlineColor, style: getComputedStyle(el).outlineStyle }))
      expect(mouse.visible, 'C67 mouse must not show focus ring').toBe(false)
      expect(mouse.style).toBe('none')
      if (target === summary) await screenshotSettled(win, { path: path.join(out, `${scheme}-mouse.png`) })
      await win.keyboard.press('Shift+Tab')
      await win.keyboard.press('Tab')
      await expect(target).toBeFocused()
      const keyboard = await target.evaluate(el => {
        const css = getComputedStyle(el)
        const probe = document.createElement('span')
        probe.style.color = 'var(--nomi-ink)'
        el.append(probe)
        const ink = getComputedStyle(probe).color
        probe.remove()
        const toRgba = (color) => {
          const c = document.createElement('canvas')
          c.width = c.height = 1
          const ctx = c.getContext('2d')
          ctx.clearRect(0, 0, 1, 1)
          ctx.fillStyle = color
          ctx.fillRect(0, 0, 1, 1)
          return [...ctx.getImageData(0, 0, 1, 1).data]
        }
        return { visible: el.matches(':focus-visible'), width: css.outlineWidth, color: css.outlineColor, ink, colorRgba: toRgba(css.outlineColor), inkRgba: toRgba(ink) }
      })
      expect(keyboard.visible).toBe(true)
      expect(keyboard.width).toBe('2px')
      expect(keyboard.colorRgba).toEqual(keyboard.inkRgba)
      if (target === summary) await screenshotSettled(win, { path: path.join(out, `${scheme}-tab.png`) })
      focuses.push({ mouse, keyboard })
      // Ensure descendants stay available for the next summary probe.
      if (!await processRow.evaluate(el => el.open)) await summary.click()
      if (!await groupRow.evaluate(el => el.open)) await groupRow.locator(':scope > summary').click()
    }
    evidence[scheme] = { hierarchy, focuses }
  }
  // Independent entry: ungrouped expandable failure receipt body ([data-v4-markdown]).
  await win.locator(DOCUMENT).fill('# 核对标题\n\n**重点**\n\n```js\nconst scene = "山"\n```')
  await checkTurn('请再核对文稿并记录一次未命中修改', '格式核对完成。', [wrongPosition, read, missingText])
  await expect(panel.locator(PROCESS)).toHaveCount(2)
  const formatted = panel.locator(PROCESS).last()
  await openProcess(formatted)
  await checkFailures(formatted)
  const formattedReceipt = earlierWrite(formatted)
  if (!await formattedReceipt.evaluate(el => el.open)) await formattedReceipt.locator(':scope > summary').click()
  // 正文必须真的展开，不能让 summary 里同名的 Markdown 标记替它过关。
  const body = formattedReceipt.locator(':scope > div [data-v4-markdown]')
  await expect(body).toBeVisible()
  await expect(body).not.toBeEmpty()
  for (const scheme of ['light', 'dark']) {
    await applyColorSchemeForShot(win, scheme)
    await waitForVisualQuiescence(win)
    const hierarchy = await measureProcess(formatted)
    expect(hierarchy.violations, 'C66 includes Markdown/detail body in ungrouped expandable receipts').toEqual([])
    evidence[scheme].formatted = hierarchy
  }
  walk.fixture.assertClean()
  await fs.writeFile(path.join(out, 'receipt.json'), JSON.stringify({ paidCalls: 0, toolCalls: calls.length, completedTurns: 2, evidence }, null, 2))
} catch (error) { failure = error } finally { await walk.finish(failure) }
