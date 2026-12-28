// C66–C68: isolated real Electron, prompt-driven tools, computed hierarchy and focus.
import fs from 'node:fs/promises'
import path from 'node:path'
import { expect, applyColorSchemeForShot, screenshotSettled, waitForVisualQuiescence } from './_assert.mjs'
import { measureDisclosureHierarchy } from './_feel.mjs'
import { FIXTURE_TEXT_MODEL_LABEL, flattenRequestText } from './agent-runtime-fixture.mjs'
import { createRuntimeWalk, chooseAssistantModel, sendCreation, recorded, hasToolResult, waitForV4TurnIdle, CREATION_PANEL, DOCUMENT } from './agent-runtime-walk-support.mjs'

const walk = await createRuntimeWalk('agent-process-tone')
// 截图和走查报告同一个证据目录（walkEvidenceDir 给的；要点名就设 NOMI_WALK_OUT，这个启动器不收 --out）。
const out = walk.outputDir
let failure
try {
  const { win } = await walk.start({ first: true })
  await walk.newProject()
  await win.locator(DOCUMENT).fill('清晨，女孩推开窗户，看见远处的山。')
  await chooseAssistantModel(win, FIXTURE_TEXT_MODEL_LABEL)
  await win.keyboard.press('Escape')
  await win.locator(DOCUMENT).click()
  const ask = '请读取两次文稿并核对'
  const calls = ['tone-read-1', 'tone-read-2', 'tone-fail-1']
  const first = walk.fixture.expectText({ label: 'first read', match: body => flattenRequestText(body).includes(ask) && !hasToolResult(body, calls[0]), reply: { type: 'tool', id: calls[0], name: 'read_full_text', args: {} } })
  walk.fixture.expectText({ label: 'second read', match: body => hasToolResult(body, calls[0]) && !hasToolResult(body, calls[1]), reply: { type: 'tool', id: calls[1], name: 'read_full_text', args: {} } })
  walk.fixture.expectText({ label: 'failed ungrouped write for expandable receipt tone', match: body => hasToolResult(body, calls[1]) && !hasToolResult(body, calls[2]), reply: { type: 'tool', id: calls[2], name: 'write_script', args: { where: 'end' } } })
  const done = walk.fixture.expectText({ label: 'comparison', match: body => hasToolResult(body, calls[2]), reply: { type: 'text', text: '已核对，两次读取的文稿一致。' } })
  await sendCreation(win, ask)
  await recorded(first.received, 'first document read')
  await recorded(done.received, 'comparison')
  await waitForV4TurnIdle(win, { panel: CREATION_PANEL, settledBy: win.getByText('已核对，两次读取的文稿一致。', { exact: true }) })
  const processRow = win.locator('[data-v4-block="process"]')
  await expect(processRow).toHaveCount(1)
  const summary = processRow.locator(':scope > summary')
  const evidence = {}
  for (const scheme of ['light', 'dark']) {
    await applyColorSchemeForShot(win, scheme)
    if (await processRow.evaluate(el => el.open)) await summary.click()
    await screenshotSettled(win, { path: path.join(out, `${scheme}-collapsed.png`) })
    await summary.click()
    const groupRow = processRow.locator('[data-v4-block="tool-group"]')
    if (!await groupRow.evaluate(el => el.open)) await groupRow.locator(':scope > summary').click()
    // 2026-10+ 失败工具收据保留 <details><summary>，成功收据为紧凑单行（无 <summary>）。
    const receipt = processRow.locator('details[data-v4-block="tool"] > summary').first()
    if (await receipt.evaluate(el => el.parentElement.open)) await receipt.click()
    // 展开会把摘要从 ink-40 过渡到 ink-60。等点击引起的过渡结束，再比较同一帧的文字层级。
    await waitForVisualQuiescence(win)
    const hierarchy = await measureDisclosureHierarchy(processRow, { exclude: 'svg, .text-nomi-success, .text-nomi-danger, .text-nomi-accent, [data-process-elapsed], [data-v4-block="errorbar"], [data-v4-block="tool-error"]' })
    console.log(scheme, 'hierarchy', JSON.stringify(hierarchy))
    expect(hierarchy.violations, 'C66: children must not be darker or bolder than summary').toEqual([])
    if (!await receipt.evaluate(el => el.parentElement.open)) await receipt.click()
    await screenshotSettled(win, { path: path.join(out, `${scheme}-expanded.png`) })
    expect(await summary.innerText()).not.toContain('0 次重试')
    const focuses = []
    for (const target of [summary, processRow.locator('[data-v4-block="tool-group"] > summary'), receipt]) {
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
      const group = processRow.locator('[data-v4-block="tool-group"]')
      if (!await group.evaluate(el => el.open)) await group.locator(':scope > summary').click()
    }
    evidence[scheme] = { hierarchy, focuses }
  }
  // Independent entry: ungrouped expandable failure receipt body ([data-v4-markdown]).
  await win.locator(DOCUMENT).fill('# 核对标题\n\n**重点**\n\n```js\nconst scene = "山"\n```')
  const formatAsk = '请再核对文稿并记录一次未命中修改'
  const formatRead = walk.fixture.expectText({ label: 'formatted ungrouped failure receipt', match: body => flattenRequestText(body).includes(formatAsk) && !hasToolResult(body, 'tone-format'), reply: { type: 'tool', id: 'tone-format', name: 'write_script', args: { where: 'replace', content: 'y' } } })
  const formatDone = walk.fixture.expectText({ label: 'format answer', match: body => hasToolResult(body, 'tone-format'), reply: { type: 'text', text: '格式核对完成。' } })
  await sendCreation(win, formatAsk)
  await recorded(formatRead.received, 'formatted document read')
  await recorded(formatDone.received, 'format answer')
  await waitForV4TurnIdle(win, { panel: CREATION_PANEL, settledBy: win.getByText('格式核对完成。', { exact: true }) })
  const formatted = win.locator('[data-v4-block="process"]').last()
  if (!await formatted.evaluate(el => el.open)) await formatted.locator(':scope > summary').click()
  const formattedReceipt = formatted.locator('details[data-v4-block="tool"]')
  if (!await formattedReceipt.evaluate(el => el.open)) await formattedReceipt.locator(':scope > summary').click()
  await expect(formattedReceipt.locator('[data-v4-markdown]').last()).not.toBeEmpty()
  for (const scheme of ['light', 'dark']) {
    await applyColorSchemeForShot(win, scheme)
    const hierarchy = await measureDisclosureHierarchy(formatted, { exclude: 'svg, .text-nomi-success, .text-nomi-danger, .text-nomi-accent, [data-process-elapsed], [data-v4-block="errorbar"], [data-v4-block="tool-error"]' })
    expect(hierarchy.violations, 'C66 includes Markdown/detail body in ungrouped expandable receipts').toEqual([])
    evidence[scheme].formatted = hierarchy
  }
  walk.fixture.assertClean()
  await fs.writeFile(path.join(out, 'receipt.json'), JSON.stringify({ paidCalls: 0, toolCalls: 4, completedTurns: 2, evidence }, null, 2))
} catch (error) { failure = error } finally { await walk.finish(failure) }
