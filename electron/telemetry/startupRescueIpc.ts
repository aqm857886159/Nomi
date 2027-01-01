// 「这次是换方式打开的」给界面看的那几条通道。事实只在 `sessionExit`，渲染层重建也读同一份。
import { ipcMain } from 'electron'
import { assertTrustedSender } from '../ipcSenderGuard'
import { requestQuit } from '../quitTeardown'
import { currentStartupRescue, dismissStartupRescue, startupRescueLogsAsked } from './sessionExit'

export function registerStartupRescueIpc(deps: { isBusyForRestart: (senderId: number) => boolean }): void {
  ipcMain.handle('nomi:startup-rescue:get', (event) => { assertTrustedSender(event); return currentStartupRescue() })
  ipcMain.handle('nomi:startup-rescue:dismiss', (event) => { assertTrustedSender(event); dismissStartupRescue() })
  ipcMain.handle('nomi:startup-rescue:logs-asked', (event) => { assertTrustedSender(event); startupRescueLogsAsked() })
  // 换方式进去过这件事已经记下了（画面出来就记），重开的这一次自然照正常方式开。
  // 带 reopen 的退出不再问要不要关，所以先问装更新用的那一份「有没有活在跑」。
  ipcMain.handle('nomi:startup-rescue:reopen-normally', (event) => {
    assertTrustedSender(event)
    if (deps.isBusyForRestart(event.sender.id)) return { ok: false }
    requestQuit({ reopen: true })
    return { ok: true }
  })
}
