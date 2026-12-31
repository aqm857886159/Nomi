// 只在隔离走查中暂停已发来的导出请求。放行后仍由原处理器鉴权、预检、建任务、回传结果。
'use strict'
/* eslint-disable @typescript-eslint/no-require-imports -- mainRequire 在主进程入口前以 CommonJS 加载走查仪表 */
const { ipcMain } = require('electron')
const fs = require('node:fs')
const { setTimeout: delay } = require('node:timers/promises')

const gate = process.env.NOMI_WALK_EXPORT_GATE
if (!gate || process.env.NOMI_E2E !== '1') throw new Error('Missing isolated export gate')
const handle = ipcMain.handle.bind(ipcMain)
ipcMain.handle = (channel, handler) => handle(channel, channel !== 'nomi:exports:start-job' ? handler : async (...args) => {
  if (fs.existsSync(gate)) {
    fs.writeFileSync(`${gate}.seen`, '')
    while (fs.existsSync(gate)) await delay(200)
  }
  return handler(...args)
})
