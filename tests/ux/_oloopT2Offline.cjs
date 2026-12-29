const { app } = module.require('electron')

// 新会话即使关闭拼写检查，首窗仍可能请求 Hunspell 词典。只给词典指定本轮回环地址。
const intake = new URL(process.env.NOMI_INTAKE_ENDPOINT)
if (process.env.NOMI_E2E !== '1' || process.env.NOMI_TEST_NETWORK_GUARD !== '1'
  || intake.protocol !== 'http:' || intake.hostname !== '127.0.0.1' || !intake.port
  || intake.origin !== process.env.NOMI_INTAKE_ENDPOINT) {
  throw new Error('T2 requires its guarded loopback intake')
}
app.on('session-created', (session) => {
  session.setSpellCheckerDictionaryDownloadURL(new URL('/t2-hunspell/', intake).href)
  session.setSpellCheckerEnabled(false)
})
