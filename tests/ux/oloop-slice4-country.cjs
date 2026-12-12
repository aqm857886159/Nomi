// 仅由隔离走查的 mainRequire 在启动前固定系统地区。界面语言和地区策略仍由应用解析。
'use strict'
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Electron 入口前以 CommonJS 加载
const { app } = require('electron')
app.getLocaleCountryCode = () => 'CN'
