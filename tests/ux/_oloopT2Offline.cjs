const { app } = module.require('electron')

// 仅 T2 隔离会话。首窗前关掉拼写检查，避免空资料首次下载词典，所有网络尝试仍由原闸记账。
app.on('session-created', (session) => session.setSpellCheckerEnabled(false))
