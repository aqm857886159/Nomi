import path from 'node:path'
import { launchNomiApp, repoRoot } from './_launchApp.mjs'
import { clickOrFail, DEFAULT_TIMEOUT_MS, expect, screenshotSettled } from './_assert.mjs'
import { AGENT_PANEL, backToLibrary, createBlankProject, ensureAgentPanelOpen, openFirstFilm } from './_shell.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
import { uiText } from './full-walk/invariants.mjs'
import { HISTORY_BUTTON, newConversation, THREAD_DELETED, THREAD_MENU, THREAD_ROW, USER_BUBBLE, threadRow } from './agent-runtime-walk-support.mjs'
import { laneMessages, readLaneTranscripts } from './agent-lane-observer.mjs'

// The normal E2E launcher skips close confirmation. Exercise the production
// handshake for both native close and app.quit(), with no model or network call.
export async function walkLaneDeleteBoundary(boundary) {
  const out = walkEvidenceDir({ configured: process.env.NOMI_WALK_OUT })
  const session = await launchNomiApp({
    name: 'lane-delete-' + boundary,
    mainRequire: boundary === 'workspace-switch' ? [] : [path.join(repoRoot, 'tests/ux/_realCloseConfirmation.cjs')],
    env: { NOMI_DISABLE_AUTO_UPDATE: '1' },
    initialLocalStorage: {
      'nomi:locale:v1': 'zh-CN', 'nomi:splash:v1': 'seen',
      'nomi:journey-tour:v1': 'seen', 'nomi:canvas-gesture-hint:v1': 'seen',
    },
  })
  const { app, win } = session
  const child = app.process()
  const label = key => uiText('zh-CN', key)
  const shot = name => screenshotSettled(win, { path: path.join(out, boundary + '-' + name + '.png') })
  try {
    // 空白对话点新建会复用。随包片子自带一段普通对话，不调模型也能从真实历史开始。
    // 截图会等有限动画结束。用系统减弱动效模式避开 5 秒撤销进度条，保留真实删单计时。
    await win.emulateMedia({ reducedMotion: 'reduce' })
    await openFirstFilm(win)
    await ensureAgentPanelOpen(win)
    const activeProject = () => win.evaluate(async () => {
      const url = new URL(location.href)
      const id = url.searchParams.get('projectId') ?? new URLSearchParams(url.hash.split('?')[1]).get('projectId')
      return (await window.nomiDesktop.projects.listAsync()).find(item => item.id === id)
    })
    const project = await activeProject()
    expect(path.relative(session.projectsDir, project.rootPath).startsWith('..')).toBe(false)
    const transcripts = () => readLaneTranscripts(project.rootPath)
    // 随包片子可能选中了标题卡，属性和对话共用右栏。先用真实返回入口露出气泡。
    const bubble = win.locator(AGENT_PANEL).locator(USER_BUBBLE).last()
    const back = win.getByRole('button', { name: label('timelinePreview.previewInspector.close'), exact: true })
    await expect(back.or(bubble).filter({ visible: true }).first()).toBeVisible()
    if (await back.isVisible()) await clickOrFail(back, '回到随包片子的原对话')
    await expect(bubble).toBeVisible()
    const prior = transcripts()
    expect(prior).toHaveLength(1)
    const [keep] = prior
    expect(laneMessages(keep).length).toBeGreaterThan(0)
    await newConversation(win, AGENT_PANEL)
    await expect.poll(() => transcripts().length, { timeout: DEFAULT_TIMEOUT_MS }).toBe(2)
    const pair = transcripts()
    expect(pair.map(row => row.sessionId)).toContain(keep.sessionId)
    const target = pair.find(row => row.sessionId !== keep.sessionId)
    expect(target?.sessionId).toBeTruthy()
    expect(target.laneName).not.toBe(keep.laneName)
    expect(laneMessages(target)).toEqual([])
    await clickOrFail(win.locator(AGENT_PANEL + ' ' + HISTORY_BUTTON), 'Open conversation list')
    const rows = win.locator(THREAD_ROW)
    await expect(rows).toHaveCount(2)
    const row = win.locator(threadRow(target.laneName))
    const remove = row.getByRole('button', { name: label('agentResident.removeThread'), exact: true })
    const undo = win.locator(THREAD_DELETED).getByRole('button', { name: label('common.undo'), exact: true })
    const selected = row.locator('[aria-current="true"]')
    await expect(row).toHaveCount(1)
    await expect(selected).toBeVisible()
    await shot('before')
    if (boundary === 'workspace-switch') {
      const entries = rows.or(win.locator(THREAD_DELETED))
      const laneOrder = () => entries.evaluateAll(items => items.map(item => item.dataset.agentThreadRow))
      const menu = win.getByRole('dialog', { name: label('agentResident.threads'), exact: true }).and(win.locator(THREAD_MENU))
      await expect(menu).toBeVisible()
      // 悬停在某行会把时间让给删除钮。两次读可见文字前都让指针离开会话行。
      const add = menu.getByRole('button', { name: label('agentResident.newThread'), exact: true })
      await add.hover({ timeout: DEFAULT_TIMEOUT_MS })
      const originalMenu = await menu.innerText()
      const lanes = await laneOrder()
      const order = await rows.allTextContents()
      await clickOrFail(remove, 'Delete active conversation')
      await expect(rows).toHaveCount(1)
      await expect(rows.locator('[aria-current="true"]')).toBeVisible()
      await clickOrFail(undo, 'Restore active conversation')
      await expect(rows).toHaveCount(2)
      await expect(selected).toBeVisible()
      expect(await rows.allTextContents(), '撤回来的那条还在原来的位置').toEqual(order)
      await expect(undo).toBeHidden()
      await add.hover({ timeout: DEFAULT_TIMEOUT_MS })
      await expect(menu, '撤回后列表与删除前一致，没有残留占位').toHaveText(originalMenu, { useInnerText: true })
      expect(await laneOrder()).toEqual(lanes)
      expect(transcripts()).toHaveLength(2)
    }

    const start = performance.now()
    await clickOrFail(remove, 'Start delayed deletion')
    await expect(rows).toHaveCount(1)
    await expect(undo).toBeVisible()
    expect(transcripts().map(item => item.sessionId)).toContain(target.sessionId)
    await shot('pending')
    expect(await undo.isVisible(), '必须在撤销仍可用时触发退出或切换').toBe(true)
    expect(transcripts().map(item => item.sessionId)).toContain(target.sessionId)
    if (boundary === 'workspace-switch') {
      await backToLibrary(win)
    } else {
      if (boundary === 'app-quit') await app.evaluate(({ app }) => app.quit())
      else await (await app.browserWindow(win)).evaluate(window => window.close())
      const dialog = win.getByRole('dialog', { name: label('studio.closeTitle'), exact: true })
      await clickOrFail(dialog.getByRole('button', { name: label('common.close'), exact: true }), 'Confirm ' + boundary)
    }
    const ids = () => transcripts().map(item => item.sessionId)
    await expect.poll(ids).toEqual([keep.sessionId])
    const elapsed = performance.now() - start
    expect(elapsed, 'A timer-only implementation must fail this walk').toBeLessThan(5000)
    if (boundary === 'workspace-switch') {
      await createBlankProject(win, 'Enter a different workspace')
      const switched = await activeProject()
      expect(switched?.id).toBeTruthy()
      expect(switched.id, '新建后必须已进入另一个项目').not.toBe(project.id)
      await shot('switched')
    } else {
      await expect.poll(() => child.exitCode ?? child.signalCode, { timeout: DEFAULT_TIMEOUT_MS }).toBe(0)
    }
    expect(ids()).toEqual([keep.sessionId])
    expect(laneMessages(transcripts()[0])).toEqual(laneMessages(keep))
    console.log(JSON.stringify({ boundary, elapsed, out, survivingSession: keep.sessionId }))
  } finally {
    await session.close()
  }
}
