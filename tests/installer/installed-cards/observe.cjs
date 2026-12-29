'use strict'
/* global module */
const process = module.require('node:process')
// Alongside scripts/walkthrough-network-guard.cjs. No changes to project reads, saves or model results.
const assert = module.require('node:assert/strict')
const { app, clipboard } = module.require('electron')
const fs = module.require('node:fs')
const path = module.require('node:path')
const env = process.env
assert(env.NOMI_E2E === '1' && env.NOMI_E2E_ALLOW_MULTI_INSTANCE === '1' && !env.NOMI_WALK_FOREGROUND_OK)
assert(env.NOMI_E2E_SYNTHETIC_CREDENTIAL_STORAGE === '1' && env.NOMI_TEST_NETWORK_GUARD === '1')
assert(!env.NOMI_WALK_ALLOW_ORIGINS && !env.NOMI_TEST_NETWORK_FIXTURE_ORIGINS && !env.NOMI_SPEND_OK)
assert(env.NOMI_E2E_PRODUCTION_FIXTURE === '0' && !env.NOMI_E2E_FIXTURE_BASE_URL && env.NOMI_MCP_HTTP_PORT === '0')
assert(!env.NOMI_TEST_NETWORK_REDIRECTS && !env.NOMI_E2E_PACKAGED_FIXTURE && !env.NOMI_WALK_NET_BODIES)
assert(app.isPackaged && !env.NOMI_LAB_TRUSTED_PRIVATE_ORIGINS)
assert.equal(env.NOMI_INTAKE_ENDPOINT, '')
assert.equal(env.NOMI_INTAKE_TOKEN, '')
assert(!Object.keys(env).some(name=>name!=='NOMI_INTAKE_TOKEN' && /^(GITHUB_|ACTIONS_|GH_)|(?:TOKEN|SECRET|API_KEY)$/i.test(name)))
const file = env.NOMI_CARDS_LIFECYCLE
assert(path.basename(file)==='lifecycle.jsonl')
const tmp = fs.realpathSync(path.join(path.dirname(file), 'tmp'))
assert.equal(fs.realpathSync(env.TEMP),tmp)
for (const key of ['NOMI_PROJECTS_DIR','NOMI_SETTINGS_DIR','NOMI_CAPABILITY_DIR','NOMI_ELECTRON_USER_DATA_DIR','NOMI_HOST_CONFIG_ROOT']) {
  assert(fs.realpathSync(env[key]).startsWith(tmp + path.sep), key)
}
const note = (event, data = {}) => fs.appendFileSync(file, JSON.stringify({ event, pid:process.pid, ...data }) + '\n')
const deny = () => { note('clipboard-blocked'); throw Error('No native clipboard access during the isolated release check') }
for (const key of ['write','writeText','writeImage','writeBuffer','writeHTML','writeBookmark','writeRTF',
  'clear','read','readText','readImage','readBuffer','readHTML','readBookmark','readRTF','availableFormats','has','readFindText','writeFindText']) {
  if (typeof clipboard[key] === 'function') Object.defineProperty(clipboard, key, { value:deny, configurable:false })
}
assert(clipboard.readText === deny && clipboard.writeText === deny)
note('isolated')
app.on('browser-window-focus', () => note('foreground'))
app.on('will-quit', () => {
  const violations = globalThis.__nomiQuietWalk.events.filter(e => /^(shell|dialog)\./.test(e.type)).map(e => e.type)
  if (violations.length) note('unexpected-dialog', { violations })
})
app.on('quit', (_, code) => note('quit', { code }))
