const { app } = module.require('electron')
const { createWriteStream } = module.require('node:fs')

// 只在 T2 已启用网络观察时旁记时序；与网络账本同钟，不改写账本、不注册 webRequest。
const ledger = process.env.NOMI_WALK_NET_LOG
const trace = ledger && process.env.NOMI_E2E === '1' && process.env.NOMI_TEST_NETWORK_GUARD === '1'
  ? createWriteStream(`${ledger}.spellcheck.jsonl`, { flags: 'wx', mode: 0o600 })
  : null
const sessionIds = new WeakMap()
let nextId = 0
function note(sessionId, event, details = {}) {
  if (trace?.writable) trace.write(`${JSON.stringify({ at: new Date().toISOString(), sessionId, event, ...details })}\n`)
}

app.on('session-created', (session) => {
  const id = ++nextId
  sessionIds.set(session, id)
  if (trace) {
    const dictionaries = new Map()
    for (const kind of ['download-begin', 'download-failure', 'download-success', 'initialized']) {
      session.on(`spellcheck-dictionary-${kind}`, (_event, language) => {
        if (!dictionaries.has(language)) dictionaries.set(language, dictionaries.size + 1)
        note(id, kind, { dictionaryId: dictionaries.get(language) })
      })
    }
    note(id, 'session-created')
  }
  // 保留原 T2 的首窗前设置。只在设置后读值，不提前触发拼写检查。
  session.setSpellCheckerEnabled(false)
  if (trace) note(id, 'configured', { enabled: session.isSpellCheckerEnabled(), persistent: session.isPersistent() })
})

if (trace) {
  trace.once('error', () => console.warn('T2 spellcheck trace unavailable'))
  app.on('web-contents-created', (_event, contents) => {
    note(sessionIds.get(contents.session) ?? null, 'web-contents-created', { type: contents.getType() })
  })
  app.once('will-quit', () => {
    note(null, 'will-quit')
    trace.end()
  })
}
