import path from 'node:path'
import { launchNomiApp, repoRoot } from './_launchApp.mjs'
import { clickOrFail, DEFAULT_TIMEOUT_MS, expect, screenshotSettled } from './_assert.mjs'
import { AGENT_PANEL, backToLibrary, createBlankProject, ensureAgentPanelOpen } from './_shell.mjs'
import { walkEvidenceDir } from './_walkEvidence.mjs'
import { uiText } from './full-walk/invariants.mjs'
import { HISTORY_BUTTON, newConversation, THREAD_DELETED, THREAD_MENU, THREAD_ROW, threadRow } from './agent-runtime-walk-support.mjs'
import { readLaneTranscripts } from './agent-lane-observer.mjs'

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
    await createBlankProject(win)
    await ensureAgentPanelOpen(win)
    const project = await win.evaluate(async () => {
      const url = new URL(location.href)
      const id = url.searchParams.get('projectId') ?? new URLSearchParams(url.hash.split('?')[1]).get('projectId')
      return (await window.nomiDesktop.projects.listAsync()).find(item => item.id === id)
    })
    expect(path.relative(session.projectsDir, project.rootPath).startsWith('..')).toBe(false)
    const transcripts = () => readLaneTranscripts(project.rootPath)
    await newConversation(win, AGENT_PANEL)
    await expect.poll(() => transcripts().length, { timeout: DEFAULT_TIMEOUT_MS }).toBe(2)
    const keep = transcripts().find(row => row.laneName === 'main')
    const target = transcripts().find(row => row.laneName !== 'main')
    expect(keep.sessionId).not.toBe(target.sessionId)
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
      const menu = win.getByRole('menu').and(win.locator(THREAD_MENU))
      await expect(menu).toBeVisible()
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
      await shot('switched')
    } else {
      await expect.poll(() => child.exitCode ?? child.signalCode, { timeout: DEFAULT_TIMEOUT_MS }).toBe(0)
    }
    expect(ids()).toEqual([keep.sessionId])
    console.log(JSON.stringify({ boundary, elapsed, out, survivingSession: keep.sessionId }))
  } finally {
    await session.close()
  }
}
