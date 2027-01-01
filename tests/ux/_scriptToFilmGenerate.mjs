// 从贴剧本到导出 MP4 付费走查：批量报价弹窗只读审核、同一批又问一次时照真人再点（软件的毛病，修好就删）与首帧/视频生成等待。
import { clickOrFail, expect, expectAbsent, expectVisible, proveProbe } from './_assert.mjs'
import { SPEND_DIALOG } from './_paidRun.mjs'
import {
  IMAGE_MODEL, MAX_ANCHOR_IMAGES, MAX_IMAGES, MAX_SHOT_IMAGES, MAX_VIDEOS,
  assertWithinBudget, parsePrintedPriceToUsd,
} from './_scriptToFilmPricing.mjs'
import { scrollStoryboardToRow } from './_scriptToFilmStoryboard.mjs'
import { stationTimeout } from './_station-budget.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const IDLE_ABORT_MS = 25_000

/** 读取 SpendConfirmDialog 的 PlanRows 清单（绝不点击任何勾选框），区分参考卡行与镜头行。 */
async function readPlanDialogRows(dialog) {
  const container = dialog.locator('[data-v4-block="plan-rows"]').first()
  if (!(await container.count())) return []
  return container.evaluate((el) => {
    const rows = []
    let currentGroup = ''
    for (const child of el.children) {
      if (child.getAttribute('data-v4-block') === 'plan-group') {
        currentGroup = (child.textContent ?? '').replace(/\s+/g, ' ').trim()
        continue
      }
      const input = child.querySelector('input[type="checkbox"]')
      if (!input) continue
      const label = (input.getAttribute('aria-label') || child.textContent || '').replace(/\s+/g, ' ').trim()
      const aside = (child.querySelector('[data-v4-block="plan-aside"]')?.textContent ?? '').replace(/\s+/g, ' ').trim()
      const shotMatch = /(?:镜|Shot)\s*(\d+)/i.exec(label)
      const isAnchorGroup = /参考卡|reference\s*card/i.test(currentGroup)
      const isShotGroup = /镜头|shots?/i.test(currentGroup)
      const kind = isAnchorGroup ? 'anchor' : (isShotGroup || shotMatch ? 'shot' : 'anchor')
      rows.push({
        kind, group: currentGroup, label,
        shotIndex: shotMatch ? Number(shotMatch[1]) : null,
        checked: Boolean(input.checked), disabled: Boolean(input.disabled), aside,
      })
    }
    return rows
  })
}

/**
 * 在 SpendConfirmDialog 里：默认勾着什么留什么，一个都不动；只读参考卡/镜头行数与总价。
 * 任一项不合要求立即点「取消」并报错，一分钱不花；全部合规才点确认钮。
 */
async function reviewAndConfirmBatchDialog({
  win, snap, budgetState, rates,
  expectedShots, maxShots, maxAnchors, maxTotal,
  snapLabel, stageLabel, expectRowText,
}) {
  const dialog = win.locator(SPEND_DIALOG).last()
  await expectVisible(dialog, `${stageLabel}：弹出花钱确认卡`)

  const costBox = dialog.locator('[data-batch-plan-cost]').first()
  await expectVisible(costBox, `${stageLabel}：确认卡报价区域`)
  await expect.poll(async () => (await costBox.innerText()).trim().length, {
    timeout: stationTimeout({ operations: 2 }),
    message: `${stageLabel}：确认卡迟迟没印出报价`,
  }).toBeGreaterThan(0)

  const planRows = await readPlanDialogRows(dialog)
  const checkedShots = planRows.filter((r) => r.kind === 'shot' && r.checked)
  const uncheckedShots = planRows.filter((r) => r.kind === 'shot' && !r.checked)
  const checkedAnchors = planRows.filter((r) => r.kind === 'anchor' && r.checked)
  const uncheckedAnchors = planRows.filter((r) => r.kind === 'anchor' && !r.checked)
  const totalChecked = checkedShots.length + checkedAnchors.length

  const unknownBadgeCount = await dialog.locator('[data-batch-plan-cost-unknown]').count()
  const costText = (await costBox.innerText()).replace(/\s+/g, ' ').trim()
  const dialogText = (await dialog.innerText()).replace(/\s+/g, ' ').trim()
  const snapFile = await snap(snapLabel)

  const cancelAndThrow = async (reason) => {
    await clickOrFail(dialog.locator('[data-spend-confirm-action="cancel"]').first(), `${stageLabel}：拦截后点取消`).catch(() => {})
    throw new Error(`${stageLabel}：${reason}（已点取消、未发起生成）`)
  }

  if (unknownBadgeCount > 0) await cancelAndThrow(`确认卡出现「价未知」提示（${costText}）`)
  if (planRows.length > 0) {
    if (totalChecked === 0) await cancelAndThrow('弹窗里默认没有勾中任何项')
    if (checkedShots.length < expectedShots) {
      const skippedDesc = uncheckedShots.map((r) => `${r.label}${r.aside ? `（${r.aside}）` : ''}`).join('；') || '无'
      await cancelAndThrow(`弹窗里默认勾着的镜头只有 ${checkedShots.length} 个（预期 ${expectedShots} 个），未勾镜头：${skippedDesc}`)
    }
    if (checkedShots.length > maxShots) await cancelAndThrow(`弹窗里默认勾着的镜头有 ${checkedShots.length} 个，超过上限 ${maxShots} 个`)
    if (checkedAnchors.length > maxAnchors) await cancelAndThrow(`弹窗里默认勾着的参考卡有 ${checkedAnchors.length} 张，超过上限 ${maxAnchors} 张`)
    if (totalChecked > maxTotal) await cancelAndThrow(`弹窗里默认勾着 ${totalChecked} 项（参考卡 ${checkedAnchors.length} + 镜头 ${checkedShots.length}），超过上限 ${maxTotal} 项`)
  }

  let parsed
  try {
    parsed = parsePrintedPriceToUsd(costText, rates, stageLabel)
    assertWithinBudget(budgetState, parsed.usd, stageLabel)
    if (expectRowText && !expectRowText.test(dialogText)) {
      throw new Error(`确认卡上核对不到预期模型/参数（${expectRowText}），实际：「${dialogText.slice(0, 300)}」`)
    }
  } catch (error) {
    await clickOrFail(dialog.locator('[data-spend-confirm-action="cancel"]').first(), `${stageLabel}：拦截后点取消`).catch(() => {})
    throw error
  }

  const confirmBtn = dialog.locator('[data-spend-confirm-action="confirm"]').first()
  if (await confirmBtn.isDisabled()) await cancelAndThrow('确认按钮处于禁用状态')
  const confirmLabel = (await confirmBtn.innerText()).replace(/\s+/g, ' ').trim()
  await clickOrFail(confirmBtn, `${stageLabel}：点击「${confirmLabel}」`, { noWaitAfter: true })
  await expect(dialog, `${stageLabel}：点确认后花钱确认卡收起`).toBeHidden({ timeout: stationTimeout({ operations: 2 }) })
  budgetState.spentUsd += parsed.usd
  return { confirmLabel, costText, quotedUsd: parsed.usd, checkedShots, uncheckedShots, checkedAnchors, uncheckedAnchors, totalChecked, dialogText, snapFile }
}

/**
 * 镜头绑着参考卡时，软件会为刚点过头的同样几镜再要一次点头（软件的毛病，在修；修好那份改动把这个函数一起删掉）。
 * 照真人做：还是那几镜、价不比刚才高才点；一批只认一次，再弹就照「意外弹窗」当场停。
 */
function askAgainOnce() {
  let used = false
  return async ({ win, snap, rates, confirmed, recordStep, snapLabel, expectRowText }) => {
    if (used || !(await win.locator(SPEND_DIALOG).last().isVisible().catch(() => false))) return false
    used = true
    const count = confirmed.checkedShots.length
    const again = await reviewAndConfirmBatchDialog({
      win, snap, rates, expectRowText, snapLabel,
      budgetState: { spentUsd: 0, capUsd: confirmed.quotedUsd },
      expectedShots: count, maxShots: count, maxAnchors: 0, maxTotal: count,
      stageLabel: '同样几镜又弹的确认卡',
    })
    recordStep('同样几镜，软件又要了一次点头', again.confirmLabel, again.snapFile, {
      askedAgainForSameShots: true, printedPrice: again.costText, shots: again.checkedShots.map((r) => r.label),
    })
    return true
  }
}

/** 轮询等待期间检查异常：意外弹窗、分镜报错条、参考卡失败当场停；提示条只记下来，不为它停。 */
async function assertNoGenerationAnomaly(win, snap, stageLabel, seenToasts) {
  const unexpectedDialog = win.locator(`${SPEND_DIALOG}:visible, [data-anchor-checkpoint-card]:visible, [role="dialog"]:visible, [role="alertdialog"]:visible`).first()
  if (await unexpectedDialog.isVisible().catch(() => false)) {
    const text = (await unexpectedDialog.innerText().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 300)
    const errSnap = await snap('err-unexpected-dialog').catch(() => null)
    throw new Error(`${stageLabel}：等待期间意外弹出新弹窗（「${text}」，截图：${errSnap ?? '无'}），当场停止`)
  }
  const feedback = win.locator('[data-storyboard-action-feedback]:visible').first()
  if (await feedback.isVisible().catch(() => false)) {
    const text = (await feedback.innerText().catch(() => '')).replace(/\s+/g, ' ').trim()
    const errSnap = await snap('err-storyboard-feedback').catch(() => null)
    throw new Error(`${stageLabel}：分镜页出现报错提示（「${text}」，截图：${errSnap ?? '无'}），当场停止`)
  }
  const failedAnchorFace = win.locator('[data-anchor-face="failed"]:visible, [data-anchor-face="recoverable"]:visible').first()
  if (await failedAnchorFace.isVisible().catch(() => false)) {
    const face = await failedAnchorFace.getAttribute('data-anchor-face').catch(() => 'failed')
    const reason = (await failedAnchorFace.innerText().catch(() => '')).replace(/\s+/g, ' ').trim()
    const errSnap = await snap('err-anchor-failed').catch(() => null)
    throw new Error(`${stageLabel}：参考卡处于异常态 ${face}（「${reason}」，截图：${errSnap ?? '无'}），当场停止`)
  }
  const badToast = await win.evaluate(() => {
    for (const node of document.querySelectorAll('[data-toast-message]')) {
      const rect = node.getBoundingClientRect()
      if (rect.width === 0 && rect.height === 0) continue
      const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim()
      if (!text) continue
      const root = node.closest('[data-notification-reason], [role="alert"], .mantine-Notification-root')
      const reason = root?.getAttribute('data-notification-reason') ?? ''
      const style = root?.getAttribute('style') ?? ''
      const isDangerOrWarn = /--nomi-danger|--nomi-warning/i.test(style)
        || /fail|error|missing|stopped|empty|denied|reject/i.test(reason)
        || /失败|出错|错误|没生成成功|没有发出|未发出|缺参考|被拒|中止|failed|error/i.test(text)
      if (isDangerOrWarn) return { text, reason }
    }
    return null
  }).catch(() => null)
  if (badToast && !seenToasts.has(badToast.text)) {
    seenToasts.add(badToast.text)
    const toastSnap = await snap('warn-toast').catch(() => null)
    console.log(`[script-to-film] ${stageLabel}：界面提示「${badToast.text}」（reason=${badToast.reason || 'none'}，截图：${toastSnap ?? '无'}），记下继续等`)
  }
}

async function readAnchorCardStates(win) {
  return win.evaluate(() => {
    const chips = Array.from(document.querySelectorAll('[data-storyboard-anchor-chip]'))
    if (chips.length > 0) {
      return chips.map((el) => {
        const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim()
        const id = el.getAttribute('data-storyboard-anchor-chip') ?? ''
        const hasImg = Boolean(el.querySelector('img'))
        const isDanger = Boolean(el.querySelector('.text-workbench-danger'))
        const status = isDanger || /失败|Failed/i.test(text) ? 'failed'
          : /可找回|Recoverable/i.test(text) ? 'recoverable'
            : /生成中|Generating/i.test(text) ? 'generating'
              : hasImg || /已生成|Generated/i.test(text) ? 'done'
                : 'ready'
        return { id, text, status }
      })
    }
    return Array.from(document.querySelectorAll('[data-storyboard-anchor-row]')).map((el) => {
      const id = el.getAttribute('data-storyboard-anchor-row') ?? ''
      const face = el.querySelector('[data-anchor-face]')?.getAttribute('data-anchor-face') ?? 'empty'
      const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)
      return { id, text, status: face === 'done' || face === 'locked' ? 'done' : face === 'empty' ? 'ready' : face }
    })
  })
}

function extractCheckedShotIndices(checkedShots, fallbackCount) {
  const parsed = checkedShots.map((row) => row.shotIndex).filter((n) => Number.isInteger(n) && n >= 1)
  if (parsed.length === checkedShots.length && parsed.length > 0) return parsed
  return Array.from({ length: checkedShots.length || fallbackCount }, (_, idx) => idx + 1)
}

/** 步骤 3b：点「先出首帧 N 张」，不动默认勾选，按弹窗里真勾着的参考卡+首帧条数等待落地。 */
export async function generateFirstFrames({ win, snap, budgetState, rates, targetCount, recordStep, seenToasts }) {
  const batchBtn = win.locator('[data-storyboard-editor="true"] [data-storyboard-batch="true"]').first()
  await expectVisible(batchBtn, '分镜顶部「先出首帧」批量按钮')
  const batchLabel = (await batchBtn.innerText()).replace(/\s+/g, ' ').trim()
  if (!/先出首帧|first frame/i.test(batchLabel)) {
    throw new Error(`顶部批量钮不是「先出首帧」，实际写着「${batchLabel}」`)
  }
  await clickOrFail(batchBtn, `点击「${batchLabel}」`)

  const expectImageRow = new RegExp(IMAGE_MODEL.labelZh.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const confirmed = await reviewAndConfirmBatchDialog({
    win, snap, budgetState, rates,
    expectedShots: targetCount, maxShots: MAX_SHOT_IMAGES, maxAnchors: MAX_ANCHOR_IMAGES, maxTotal: MAX_IMAGES,
    snapLabel: '04-first-frames-confirm', stageLabel: '生成首帧图（含默认参考卡）', expectRowText: expectImageRow,
  })
  const checkedShotIndices = extractCheckedShotIndices(confirmed.checkedShots, targetCount)
  const expectedAnchorNames = confirmed.checkedAnchors.map((r) => r.label)
  recordStep('3b. 确认报价并生成首帧图', `${batchLabel} → ${confirmed.confirmLabel}`, confirmed.snapFile, {
    printedPrice: confirmed.costText,
    quotedUsd: Number(confirmed.quotedUsd.toFixed(4)),
    cumulativeUsd: Number(budgetState.spentUsd.toFixed(4)),
    checkedAnchorCount: confirmed.checkedAnchors.length,
    checkedAnchors: expectedAnchorNames,
    checkedShotCount: confirmed.checkedShots.length,
    checkedShots: confirmed.checkedShots.map((r) => r.label),
    totalImagesSubmitted: confirmed.totalChecked,
  })

  const deadline = Date.now() + stationTimeout({ turns: 6 })
  let idleSince = null
  const askedAgain = askAgainOnce()
  while (Date.now() < deadline) {
    if (await askedAgain({ win, snap, rates, confirmed, recordStep, snapLabel: '05-first-frames-asked-again', expectRowText: expectImageRow })) idleSince = null
    await assertNoGenerationAnomaly(win, snap, '等待首帧图/参考卡生成', seenToasts)

    const anchorStates = await readAnchorCardStates(win)
    const trackedAnchors = expectedAnchorNames.length > 0 ? anchorStates.filter((a) => expectedAnchorNames.some((name) => a.text.includes(name))) : []
    const failedAnchor = anchorStates.find((a) => a.status === 'failed' || a.status === 'recoverable')
    if (failedAnchor) {
      const errSnap = await snap('err-anchor-chip-failed').catch(() => null)
      throw new Error(`参考卡「${failedAnchor.text}」状态异常（${failedAnchor.status}，截图：${errSnap ?? '无'}），当场停止`)
    }

    const shotStatuses = []
    for (const shotIndex of checkedShotIndices) {
      const row = await scrollStoryboardToRow(win, shotIndex)
      const status = await row.locator('[data-shot-frame-position="1"]').first().getAttribute('data-shot-frame-status')
      if (status === 'failed' || status === 'recoverable') {
        const errSnap = await snap(`err-shot-${shotIndex}-frame-failed`).catch(() => null)
        throw new Error(`镜 ${shotIndex} 首帧图生成异常（${status}，截图：${errSnap ?? '无'}），当场停止`)
      }
      shotStatuses.push({ shotIndex, status })
    }

    const anchorsDone = trackedAnchors.length >= expectedAnchorNames.length && trackedAnchors.every((a) => a.status === 'done')
    if (anchorsDone && shotStatuses.every((s) => s.status === 'done' || s.status === 'locked')) break

    const anyRunning = shotStatuses.some((s) => s.status === 'generating' || s.status === 'queued' || s.status === 'running')
      || anchorStates.some((a) => a.status === 'generating')
    if (anyRunning) idleSince = null
    else {
      if (idleSince === null) idleSince = Date.now()
      if (Date.now() - idleSince >= IDLE_ABORT_MS) {
        const errSnap = await snap('err-first-frames-idle-stuck').catch(() => null)
        throw new Error(`等待首帧图生成卡住：连续 ${Math.round(IDLE_ABORT_MS / 1000)}s 无任何任务在跑，但仍有未完成项（镜头：${JSON.stringify(shotStatuses)}，参考卡：${JSON.stringify(trackedAnchors)}，截图：${errSnap ?? '无'}），当场停止`)
      }
    }
    await sleep(1000)
  }

  for (const shotIndex of checkedShotIndices) {
    const row = await scrollStoryboardToRow(win, shotIndex)
    await expect(row.locator('[data-shot-frame-position="1"]').first(), `镜 ${shotIndex} 首帧图已生成`).toHaveAttribute('data-shot-frame-status', 'done')
  }
  await win.locator('[data-storyboard-scroll="true"]').first().evaluate((el) => { el.scrollTop = 0 })
  const doneSnap = await snap('05-first-frames-done')
  recordStep('3c. 首帧图（含参考卡）全部落地', '（等待出图完成）', doneSnap, {
    anchorsLanded: confirmed.checkedAnchors.length,
    shotFramesLanded: checkedShotIndices.length,
    imagesLanded: confirmed.totalChecked,
  })
  return { totalImagesSubmitted: confirmed.totalChecked, anchorCount: confirmed.checkedAnchors.length, shotFrameCount: checkedShotIndices.length, checkedShotIndices }
}

/** 出完的镜头：真改过词的那一镜说「这次用的是改之前的词」，改回去就不说；没人动过的几镜一直不说。 */
async function onlyEditedShotSaysOldWords(win, shotIndices) {
  const noticeIn = async (shotIndex) => (await scrollStoryboardToRow(win, shotIndex)).locator('[data-prompt-changed-notice]')
  const edited = shotIndices.at(-1)
  const added = '，慢一点'
  const notice = await noticeIn(edited)
  const box = (await scrollStoryboardToRow(win, edited)).locator('[contenteditable="true"]').last()
  await clickOrFail(box, `镜 ${edited} 的提示词框`)
  await win.keyboard.press('ControlOrMeta+End')
  await win.keyboard.type(added)
  const provenBy = await proveProbe(notice, `镜 ${edited} 出完以后改了词`)
  for (let i = 0; i < added.length; i += 1) await win.keyboard.press('Backspace')
  await box.evaluate((el) => el.blur())
  for (const shotIndex of shotIndices) {
    await expectAbsent(await noticeIn(shotIndex), { provenBy, message: `镜 ${shotIndex} 的词和出片时一样，不该说用的是改之前的词` })
  }
}

/** 步骤 4：读每镜「生成」键上的约价，再点「生成剩余 N 镜」，不动默认勾选，按弹窗里真勾着的条数等待视频落地。 */
export async function generateVideos({ win, snap, budgetState, rates, targetCount, minSeconds, recordStep, seenToasts }) {
  const rowButtonQuotes = []
  for (let i = 1; i <= targetCount; i += 1) {
    const row = await scrollStoryboardToRow(win, i)
    const genBtn = row.locator(`[data-storyboard-composer-bar="true"] button[aria-label="生成镜 ${i}"]`).first()
    await expectVisible(genBtn, `镜 ${i} 底栏「生成」钮`)
    const text = (await genBtn.innerText()).replace(/\s+/g, ' ').trim()
    const parsed = parsePrintedPriceToUsd(text, rates, `镜 ${i} 视频「生成」键`)
    rowButtonQuotes.push({ shotIndex: i, buttonText: text, usd: Number(parsed.usd.toFixed(4)) })
  }

  await win.locator('[data-storyboard-scroll="true"]').first().evaluate((el) => { el.scrollTop = 0 })
  const batchBtn = win.locator('[data-storyboard-editor="true"] [data-storyboard-batch="true"]').first()
  await expectVisible(batchBtn, '分镜顶部「生成剩余」批量按钮')
  const batchLabel = (await batchBtn.innerText()).replace(/\s+/g, ' ').trim()
  await clickOrFail(batchBtn, `点击「${batchLabel}」`)

  const expectVideoRow = new RegExp(`Seedance 2\\.0 Mini.*480p.*${minSeconds ?? 4}`)
  const confirmed = await reviewAndConfirmBatchDialog({
    win, snap, budgetState, rates,
    expectedShots: targetCount, maxShots: MAX_VIDEOS, maxAnchors: 0, maxTotal: MAX_VIDEOS,
    snapLabel: '06-videos-confirm', stageLabel: `生成 ${targetCount} 条视频`, expectRowText: expectVideoRow,
  })
  const checkedShotIndices = extractCheckedShotIndices(confirmed.checkedShots, targetCount)
  recordStep('4a. 确认报价并生成三镜视频', `${batchLabel} → ${confirmed.confirmLabel}`, confirmed.snapFile, {
    rowButtonQuotes,
    printedPrice: confirmed.costText,
    quotedUsd: Number(confirmed.quotedUsd.toFixed(4)),
    cumulativeUsd: Number(budgetState.spentUsd.toFixed(4)),
    checkedAnchorCount: confirmed.checkedAnchors.length,
    checkedShotCount: confirmed.checkedShots.length,
    checkedShots: confirmed.checkedShots.map((r) => r.label),
    totalVideosSubmitted: checkedShotIndices.length,
  })

  const deadline = Date.now() + stationTimeout({ turns: 10 })
  let idleSince = null
  const askedAgain = askAgainOnce()
  while (Date.now() < deadline) {
    if (await askedAgain({ win, snap, rates, confirmed, recordStep, snapLabel: '06-videos-asked-again', expectRowText: expectVideoRow })) idleSince = null
    await assertNoGenerationAnomaly(win, snap, '等待视频生成', seenToasts)

    const statuses = []
    for (const shotIndex of checkedShotIndices) {
      const row = await scrollStoryboardToRow(win, shotIndex)
      const status = await row.locator('[data-storyboard-frame]').first().getAttribute('data-storyboard-frame')
      if (status === 'failed' || status === 'recoverable' || status === 'missing-required') {
        const errSnap = await snap(`err-shot-${shotIndex}-video-failed`).catch(() => null)
        throw new Error(`镜 ${shotIndex} 视频生成异常（${status}，截图：${errSnap ?? '无'}），当场停止`)
      }
      statuses.push({ shotIndex, status })
    }
    if (statuses.every((s) => s.status === 'done' || s.status === 'locked')) break

    const anyRunning = statuses.some((s) => s.status === 'generating' || s.status === 'queued' || s.status === 'running')
    if (anyRunning) idleSince = null
    else {
      if (idleSince === null) idleSince = Date.now()
      if (Date.now() - idleSince >= IDLE_ABORT_MS) {
        const errSnap = await snap('err-videos-idle-stuck').catch(() => null)
        throw new Error(`等待视频生成卡住：连续 ${Math.round(IDLE_ABORT_MS / 1000)}s 无任何视频任务在跑，但仍有未完成镜（${JSON.stringify(statuses)}，截图：${errSnap ?? '无'}），当场停止`)
      }
    }
    await sleep(1500)
  }

  for (const shotIndex of checkedShotIndices) {
    const row = await scrollStoryboardToRow(win, shotIndex)
    await expect(row.locator('[data-storyboard-frame]').first(), `镜 ${shotIndex} 视频已落地`).toHaveAttribute('data-storyboard-frame', 'done')
  }
  await onlyEditedShotSaysOldWords(win, checkedShotIndices)
  await win.locator('[data-storyboard-scroll="true"]').first().evaluate((el) => { el.scrollTop = 0 })
  const doneSnap = await snap('07-videos-done')
  recordStep('4b. 三镜视频全部落地', '（等待出片完成）', doneSnap, { videosLanded: checkedShotIndices.length })
  return { totalVideosSubmitted: checkedShotIndices.length, checkedShotIndices }
}
