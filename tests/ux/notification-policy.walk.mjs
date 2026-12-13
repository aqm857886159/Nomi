// Real Electron settings/task journey. "before" runs the previously built baseline;
// "after" requires a fresh production build, and asserts the intended policy.
import fs from 'node:fs'
import path from 'node:path'
import { launchNomiApp } from './_launchApp.mjs'
import { expect } from '@playwright/test'
import { proveProbe, expectAbsent } from './_assert.mjs'
import { closeSettings, newProjectEntry, openSettings } from './_shell.mjs'
import { uiText } from './full-walk/invariants.mjs'

const phase = process.env.NOTIFICATION_POLICY_PHASE || 'after'
const output = path.resolve('.tmp/toast-policy-evidence')
// 更新弹窗按角色 + 名字找（名字是标题一句，带这次假更新的版本号）。
const updateDialog = (page) => page.getByRole('dialog', { name: /0\.99\.0/ })
fs.mkdirSync(output, { recursive: true })
const { app, win } = await launchNomiApp({
  name: `notification-policy-${phase}`, settleMs: 0,
  initialLocalStorage: { 'nomi:splash:v1': 'seen', 'nomi:journey-tour:v1': 'seen', 'nomi-color-scheme': 'light', '__nomiE2E': '1' },
})
try {
  await win.waitForLoadState('domcontentloaded')
  // Settings Option C (PR #1846) 默认页签切为「通用」，项目默认位置与「检查目录」位于「文件」页签。
  await openSettings(win, { tab: 'file', label: '打开设置 › 文件检查目录' })
  for (let index = 0; index < 5; index++) {
    // 按钮名从语言表按键取（不在走查里抄一份，文案改了这里跟着走）。
    await win.getByRole('button', { name: uiText('zh-CN', 'settings.file.projectLocationCheck'), exact: true }).click()
    await expect(win.locator('[data-project-location-check-feedback]')).toHaveAttribute('data-feedback-state', 'success')
  }
  if (phase === 'after') {
    const folderProof = await proveProbe(win.locator('[data-project-location-check-feedback]'), '文件夹检查结果真实显示在按钮旁')
    await expectAbsent(win.locator('.mantine-Notification-root'), { provenBy: folderProof, message: '文件夹结果不重复弹全局提示' })
  }
  else await expect(win.locator('.mantine-Notification-root').first(), 'baseline must reproduce duplicate global feedback').toBeVisible()
  const globalToasts = await win.locator('.mantine-Notification-root').count()
  await win.screenshot({ path: path.join(output, `${phase}-directory-check.png`) })
  await closeSettings(win, '关闭设置回到项目库')
  await newProjectEntry(win).click()
  await expect(win.locator('[data-task-center-trigger]')).toBeVisible()
  await app.evaluate(({ BrowserWindow }) => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send('nomi:update:event', { type: 'available', version: '0.99.0', notes: [], sizeBytes: null, releaseUrl: null })
    }
  })
  if (phase === 'after') {
    await expect(win.locator('[data-update-badge]')).toBeVisible()
    const badgeProof = await proveProbe(win.locator('[data-update-badge]'), '更新事件已投影到真实宿主角标')
    await expectAbsent(updateDialog(win), { provenBy: badgeProof, message: '未请求更新详情时不主动弹窗' })
    await win.screenshot({ path: path.join(output, `${phase}-update-available.png`) })
    await win.locator('[data-update-badge]').click()
    await expect(updateDialog(win)).toBeVisible()
    const dialogProof = await proveProbe(updateDialog(win), '用户点击角标后更新弹窗确实出现')
    await win.screenshot({ path: path.join(output, `${phase}-update-requested.png`) })
    await updateDialog(win).getByRole('button', { name: /关闭|Close/ }).click()
    await app.evaluate(({ BrowserWindow }) => {
      for (const window of BrowserWindow.getAllWindows()) window.webContents.send('nomi:update:event', { type: 'downloaded', version: '0.99.0' })
    })
    await expect(win.locator('[data-update-badge]')).toBeVisible()
    await expectAbsent(updateDialog(win), { provenBy: dialogProof, message: '用户关闭后下载完成不重新弹窗' })
  } else {
    await expect(updateDialog(win)).toBeVisible()
    await win.screenshot({ path: path.join(output, `${phase}-update-available.png`) })
  }
  console.log(JSON.stringify({ phase, folderChecks: 5, globalToasts, update: phase === 'after' ? 'explicit-only' : 'automatic-modal' }))
} finally {
  await app.close()
}
